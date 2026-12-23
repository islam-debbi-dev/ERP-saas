import 'dart:convert';

import 'package:decimal/decimal.dart';

import '../geo/geo_distance.dart';
import '../geo/geo_fix.dart';
import '../helpers/money.dart';
import '../models/erp_codes.dart';
import '../network/api_error.dart';
import 'day_store.dart';
import 'local_figures.dart';
import 'offline_db.dart';
import 'offline_queue.dart';

/// What the phone checks itself before it gives a bon without the API's answer: the
/// refusals the vendeur can still act on, while the client is in front of him. The
/// codes are the API's own. Figures come from the downloaded day.
class OfflineRules {
  const OfflineRules(this._store, this._queue, {required this.can});

  final DayStore _store;
  final OfflineQueue _queue;

  /// A permission of the signed-in user.
  final bool Function(String permission) can;

  /// Who gives the bon, kept with it: the company, the vendeur, the truck.
  Json documentHead(String? truckId) {
    final day = _store.current;
    if (day == null) return const {};
    final s = day.settings;
    final truck = day.myDay?['vehicle'] as Json?;
    return {
      'company': s['raisonSociale'] ?? s['name'],
      'address': s['adresse'],
      'phone': s['telephone'],
      'ids': [
        for (final (label, key) in const [
          ('RC', 'rc'),
          ('NIF', 'nif'),
          ('NIS', 'nis'),
          ('AI', 'ai'),
        ])
          if ((s[key] as String? ?? '').isNotEmpty) '$label ${s[key]}',
      ],
      'seller': (s['user'] as Json?)?['fullName'],
      if (truck != null && (truckId == null || truckId == truck['id']))
        'truck': '${truck['code']} ${truck['name']}',
    };
  }

  /// The reason the sale [op] may not be issued, or null.
  Future<ApiError?> whyNotSale(
    OfflineOp op, {
    required Decimal ttc,
    required Decimal paid,
    required GeoFix? fix,
  }) async {
    final kept = paid > ttc ? ttc : paid;
    if (op.clientId == null && kept < ttc) {
      return _refusal('CLIENT_REQUIRED_FOR_CREDIT');
    }
    final day = _store.current;
    if (day == null || !_store.usable) return _refusal(OfflineCode.dayMissing);
    final figures = await LocalFigures.read(day, _queue, exceptOpId: op.opId);
    final body = jsonDecode(op.body) as Json;
    return _overDiscount(day, body) ??
        _shortStock(day, figures, body) ??
        _overLimit(day, figures, op.clientId, ttc - kept) ??
        whyNotPosition(op, fix: fix);
  }

  /// A remise above the company's ceiling, unless a promotion gives it.
  ApiError? _overDiscount(LocalDay day, Json body) {
    if (can(Permission.discountAboveX)) return null;
    final ceiling = Decimal.parse(day.settings['maxDiscountPct'] as String);
    final lines = ((body['offline'] as Json)['lines'] as List<dynamic>)
        .cast<Json>();
    final over = lines.any(
      (l) =>
          l['promotionId'] == null &&
          Decimal.parse(l['discountPct'] as String) > ceiling,
    );
    return over ? _refusal('PRICE_OVERRIDE_FORBIDDEN') : null;
  }

  ApiError? _shortStock(LocalDay day, LocalFigures figures, Json body) {
    if (day.settings['negativeStockMode'] != 'BLOCK') return null;
    final truck = (day.myDay?['vehicle'] as Json?)?['id'];
    final from = body['warehouseId'];
    // Another dépôt's stock is not on the phone: the server flags it.
    if (truck == null || (from != null && from != truck)) return null;
    final left = figures.truckStock();
    for (final e in LocalFigures.baseQuantities(body).entries) {
      final available = left[e.key] ?? Decimal.zero;
      if (e.value > available) {
        return _refusal('STOCK_INSUFFICIENT', {
          'productId': e.key,
          'available': Qty.toApi(available),
          'requested': Qty.toApi(e.value),
        });
      }
    }
    return null;
  }

  ApiError? _overLimit(
    LocalDay day,
    LocalFigures figures,
    String? clientId,
    Decimal onCredit,
  ) {
    final client = day.clientById[clientId];
    final limit = Money.parseOrNull(client?['creditLimit'] as String?);
    if (client == null ||
        limit == null ||
        onCredit <= Decimal.zero ||
        day.settings['creditLimitMode'] != 'BLOCK') {
      return null;
    }
    final balance = figures.balanceOf(client);
    final projected = balance + onCredit;
    if (projected <= limit) return null;
    return _refusal('CREDIT_LIMIT_EXCEEDED', {
      'balance': Money.toApi(balance),
      'limit': Money.toApi(limit),
      'projected': Money.toApi(projected),
    });
  }

  /// The position rules of `GeoCheckService`, on the phone: GPS needs no network.
  ApiError? whyNotPosition(OfflineOp op, {required GeoFix? fix}) {
    final day = _store.current;
    final s = day?.settings;
    if (day == null ||
        s == null ||
        op.clientId == null ||
        s['geoCheckEnabled'] != true ||
        s['geoCheckMode'] == 'OFF') {
      return null;
    }
    final free = can(Permission.geoOverride);
    if (fix == null && s['geoPositionRequired'] == true && !free) {
      return _refusal('GEO_POSITION_REQUIRED');
    }
    final status = _status(day, op.clientId!, fix);
    if (s['geoCheckMode'] == 'BLOCK' && !free) {
      if (status == 'FAR') return _refusal('GEO_TOO_FAR');
      if (status == 'MOCKED') return _refusal('GEO_MOCKED');
    }
    if (status == 'OK' || status == 'NO_CLIENT_GPS') return null;
    final geo = (jsonDecode(op.body) as Json)['geo'];
    final note = geo is Map ? geo['note'] as String? : null;
    return note == null || note.isEmpty
        ? _refusal(OfflineQueue.noteRequired, {'status': status})
        : null;
  }

  /// `evaluateGeo` of `packages/shared/src/geo.ts`.
  static String _status(LocalDay day, String clientId, GeoFix? fix) {
    if (fix == null) return 'NO_SIGNAL';
    if (fix.isMocked) return 'MOCKED';
    final s = day.settings;
    if (fix.accuracyM > (s['geoMaxAccuracyM'] as num)) return 'LOW_ACCURACY';
    final at = day.clientById[clientId]?['location'] as Json?;
    if (at == null) return 'NO_CLIENT_GPS';
    final distance = distanceM(
      fix.lat,
      fix.lng,
      (at['lat'] as num).toDouble(),
      (at['lng'] as num).toDouble(),
    ).round();
    return distance <= (s['geoRadiusM'] as num) + fix.accuracyM ? 'OK' : 'FAR';
  }

  static ApiError _refusal(String code, [Json? details]) => ApiError(
    kind: ApiErrorKind.server,
    code: code,
    details: details,
    apiCode: false,
  );
}
