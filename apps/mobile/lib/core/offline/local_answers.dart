import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

import 'package:decimal/decimal.dart';
import 'package:flutter/foundation.dart';

import '../../features/sales/data/models/pricing.dart';
import '../geo/geo_distance.dart';
import '../helpers/algiers_day.dart';
import '../helpers/money.dart';
import '../network/api_error.dart';
import '../network/api_result.dart';
import '../pricing/basket_pricer.dart';
import 'day_store.dart';
import 'local_figures.dart';
import 'offline_queue.dart';

/// Answers the reads a vendeur needs from the downloaded day, in the API's own shapes,
/// when the connection does not answer. Screens and repositories stay as they are.
///
/// With a connection the API answers, as today. After [wait] without an answer the
/// phone does, and goes on doing so for [pause] before it tries the network again.
class LocalAnswers {
  LocalAnswers(
    this._store,
    this._queue, {
    required this.noLink,
    this.onTruckMoved,
    this.wait = const Duration(seconds: 4),
    this.pause = const Duration(minutes: 1),
  });

  final DayStore _store;
  final OfflineQueue _queue;

  /// The phone knows it has no network at all.
  final bool Function() noLink;

  /// The API shows a chargement the downloaded day does not have.
  final VoidCallback? onTruckMoved;
  final Duration wait;
  final Duration pause;

  /// The last answer came from the phone: screens say how old it is.
  final ValueNotifier<bool> serving = ValueNotifier(false);
  DateTime? _badUntil;

  /// When the API last answered one of these reads or the service's own question.
  late DateTime goodAt = _queue.clock.device();

  bool get _linkBad =>
      noLink() ||
      (_badUntil != null && _queue.clock.device().isBefore(_badUntil!));

  /// The API answered something.
  void linkIsGood() {
    _badUntil = null;
    goodAt = _queue.clock.device();
    serving.value = false;
  }

  /// Nothing answers: the strip shows without waiting for a screen to read something,
  /// and the next reads do not wait for the network.
  void linkIsBad() {
    if (_store.current == null) return;
    _badUntil = _queue.clock.device().add(pause);
    serving.value = true;
  }

  /// A read the phone cannot answer, on a screen that can do without it: it fails soon
  /// when the link is bad, instead of holding the screen until the network gives up.
  Future<ApiResult<T>> optional<T>(Future<ApiResult<T>> Function() online) {
    final done = Completer<ApiResult<T>>();
    Timer? timer;
    void give(ApiResult<T> r) {
      timer?.cancel();
      if (!done.isCompleted) done.complete(r);
    }

    void giveUp() => give(Failure(ApiError.local(ApiErrorKind.timeout)));
    timer = _linkBad
        ? Timer(wait ~/ 2, giveUp)
        // Slow is not lost: only a link found bad meanwhile ends the wait.
        : Timer.periodic(wait, (_) {
            if (_linkBad) giveUp();
          });
    online().then(
      give,
      onError: (Object e, StackTrace s) {
        timer?.cancel();
        if (!done.isCompleted) done.completeError(e, s);
      },
    );
    return done.future;
  }

  static final _gets = RegExp(
    r'^(/me/today|/me/day|/me/routes|/clients|/clients/[0-9a-f-]{36}'
    r'|/products|/products/by-barcode/.+|/stock|/tenant/settings)$',
  );

  /// The only two POST that write nothing.
  static const _reads = {'/pricing/preview', '/clients/nearby'};

  bool covers(String method, String path) =>
      _store.current != null &&
      (method == 'GET' ? _gets.hasMatch(path) : _reads.contains(path));

  /// With [mayDownload], a truck that differs from the downloaded day calls
  /// [onTruckMoved].
  Future<ApiResult<Object?>> through(
    String path,
    Json query,
    Object? body,
    Future<ApiResult<Object?>> Function() online, {
    bool mayDownload = true,
  }) async {
    if (_linkBad) {
      final local = await _answer(path, query, body);
      return local ?? await online();
    }
    final sent = online();
    final first = await sent.timeout(
      wait,
      onTimeout: () => Failure(ApiError.local(ApiErrorKind.timeout)),
    );
    final answered = switch (first) {
      Success() => true,
      Failure(:final error) =>
        error.fromApi || error.kind == ApiErrorKind.cancelled,
    };
    if (answered) {
      linkIsGood();
      if (mayDownload && path == '/me/day' && first is Success<Object?>) {
        _compare(first.data);
      }
      return first;
    }
    _badUntil = _queue.clock.device().add(pause);
    return await _answer(path, query, body) ?? await sent;
  }

  void _compare(Object? online) {
    if (online is! Json || online['transfers'] is! List) return;
    if (jsonEncode(online['transfers']) !=
        jsonEncode(_store.current?.myDay?['transfers'])) {
      onTruckMoved?.call();
    }
  }

  Future<ApiResult<Object?>?> _answer(
    String path,
    Json query,
    Object? body,
  ) async {
    final day = _store.current;
    if (day == null) return null;
    final figures = await LocalFigures.read(day, _queue);
    final ApiResult<Object?>? out;
    try {
      out = switch (path) {
        '/me/today' => _ok(_today(day, figures)),
        '/me/day' => _ok(_myDay(day, figures)),
        '/me/routes' => _ok(_routes(day, query)),
        '/clients' => _ok(_clients(day, figures, query)),
        '/clients/nearby' => _ok(_nearby(day, figures, body! as Json)),
        '/products' => _ok(_products(day, query)),
        '/stock' => _ok(_stock(day, figures, query)),
        '/tenant/settings' => _ok(day.settings),
        '/pricing/preview' => _ok(_preview(day, body! as Json)),
        _ when path.startsWith('/products/by-barcode/') => _barcode(
          day,
          Uri.decodeComponent(path.split('/').last),
        ),
        _ => _client(day, figures, path.split('/').last),
      };
    } on BasketPricingException catch (e) {
      serving.value = true;
      return Failure(
        ApiError(
          kind: ApiErrorKind.server,
          code: e.code,
          details: {'productId': e.productId, 'unitId': e.unitId},
          apiCode: false,
        ),
      );
    }
    if (out != null) serving.value = true;
    return out;
  }

  static ApiResult<Object?>? _ok(Object? json) =>
      json == null ? null : Success(json);

  static ApiResult<Object?> _refuse(String code) => Failure(
    ApiError(
      kind: ApiErrorKind.server,
      code: code,
      statusCode: 404,
      apiCode: false,
    ),
  );

  String get _dayNow => AlgiersDay.of(_queue.clock.now());

  // --------------------------------------------------------------- the day

  Object? _today(LocalDay day, LocalFigures figures) {
    final today = day.today;
    // Yesterday's tournée is not today's.
    if (today == null || today['day'] != _dayNow) return null;
    final stops = [
      for (final s in (today['stops'] as List<dynamic>).cast<Json>())
        _stop(day, figures, s),
    ];
    return {
      ...today,
      'stops': stops,
      'visited': stops.where((s) => s['visitedToday'] == true).length,
    };
  }

  Json _stop(LocalDay day, LocalFigures figures, Json stop) {
    final id = (stop['client'] as Json)['id'] as String;
    final row = day.clientById[id];
    String? made(String kind) {
      final op = figures.lastOf(kind, id);
      return op == null ? null : op.resultId ?? OfflineQueue.localId(op.opId);
    }

    final docs = {...?stop['today'] as Json?};
    return {
      ...stop,
      if (row != null) 'balance': Money.toApi(figures.balanceOf(row)),
      'visitedToday':
          stop['visitedToday'] == true || made(OfflineKind.visit) != null,
      'today': {
        ...docs,
        'saleId': made(OfflineKind.sale) ?? docs['saleId'],
        'paymentId': made(OfflineKind.payment) ?? docs['paymentId'],
      },
    };
  }

  Object? _myDay(LocalDay day, LocalFigures figures) {
    final mine = day.myDay;
    if (mine == null || mine['day'] != _dayNow) return null;
    final stock = figures.truckStock();
    final listed = <String>{};
    final cash = figures.cash();
    final expected = mine['expected'] as Json;
    String plus(String key, Decimal more) =>
        Money.toApi(Decimal.parse(expected[key] as String) + more);
    return {
      ...mine,
      'expected': {
        ...expected,
        'fromSales': plus('fromSales', cash.fromSales),
        'fromVersements': plus('fromVersements', cash.fromVersements),
        'total': plus('total', cash.fromSales + cash.fromVersements),
      },
      'stock': [
        for (final l in (mine['stock'] as List<dynamic>).cast<Json>())
          if (listed.add(l['productId'] as String))
            {...l, 'qtyBase': Qty.toApi(stock[l['productId']]!)},
      ],
    };
  }

  Object? _routes(LocalDay day, Json query) {
    final page = day.day['routes'] as Json?;
    if (page == null) return null;
    final from = query['from'] as String;
    final to = query['to'] as String;
    return {
      'items': [
        for (final r in (page['items'] as List<dynamic>).cast<Json>())
          if ((r['date'] as String).compareTo(from) >= 0 &&
              (r['date'] as String).compareTo(to) <= 0)
            r,
      ],
      'nextCursor': null,
    };
  }

  // --------------------------------------------------------------- clients

  Json _withBalance(LocalFigures figures, Json client) {
    final balance = figures.balanceOf(client);
    final limit = Money.parseOrNull(client['creditLimit'] as String?);
    return {
      ...client,
      'balance': Money.toApi(balance),
      'overLimit': limit != null && balance > limit,
    };
  }

  static bool _has(Json row, List<String> keys, String needle) => keys.any(
    (k) => (row[k] as String?)?.toLowerCase().contains(needle) ?? false,
  );

  Iterable<Json> _foundClients(
    LocalDay day,
    LocalFigures figures,
    String? search,
    bool debtors,
  ) {
    final needle = search?.trim().toLowerCase() ?? '';
    return day.clients
        .where(
          (c) =>
              needle.isEmpty ||
              _has(c, const ['code', 'name', 'phone', 'phone2'], needle),
        )
        .map((c) => _withBalance(figures, c))
        .where(
          (c) =>
              !debtors || Decimal.parse(c['balance'] as String) > Decimal.zero,
        );
  }

  Object _clients(LocalDay day, LocalFigures figures, Json query) => _page(
    _foundClients(
      day,
      figures,
      query['search'] as String?,
      query['hasDebt'] == 'true',
    ),
    'name',
    query,
  );

  ApiResult<Object?> _client(LocalDay day, LocalFigures figures, String id) {
    final c = day.clientById[id];
    return c == null ? _refuse('NOT_FOUND') : Success(_withBalance(figures, c));
  }

  Object _nearby(LocalDay day, LocalFigures figures, Json body) {
    final lat = (body['lat'] as num).toDouble();
    final lng = (body['lng'] as num).toDouble();
    final radius = (body['radiusM'] as num).toInt();
    final found = <Json>[];
    for (final c in _foundClients(
      day,
      figures,
      body['search'] as String?,
      body['hasDebt'] == true,
    )) {
      final at = c['location'] as Json?;
      if (at == null || c['active'] == false) continue;
      final distance = distanceM(
        lat,
        lng,
        (at['lat'] as num).toDouble(),
        (at['lng'] as num).toDouble(),
      ).round();
      if (distance <= radius) found.add({...c, 'distanceM': distance});
    }
    found.sort(
      (a, b) => (a['distanceM'] as int).compareTo(b['distanceM'] as int),
    );
    return found.take((body['limit'] as num).toInt()).toList();
  }

  // --------------------------------------------------------------- catalogue

  Object _products(LocalDay day, Json query) {
    final needle = (query['search'] as String?)?.trim().toLowerCase() ?? '';
    final sells = query['warehouseId'] == null ? null : day.sells;
    return _page(
      day.products.where(
        (p) =>
            (sells == null || sells.contains(p['id'])) &&
            (needle.isEmpty ||
                _has(p, const ['reference', 'designation'], needle) ||
                _unitOf(p, needle) != null),
      ),
      'designation',
      query,
    );
  }

  static Json? _unitOf(Json product, String barcode) {
    for (final u in (product['units'] as List<dynamic>).cast<Json>()) {
      if ((u['barcode'] as String?)?.toLowerCase() == barcode) return u;
    }
    return null;
  }

  static ApiResult<Object?> _barcode(LocalDay day, String code) {
    final wanted = code.trim().toLowerCase();
    for (final p in day.products) {
      final unit = _unitOf(p, wanted);
      if (unit != null) return Success({'product': p, 'unit': unit});
    }
    return _refuse('NOT_FOUND');
  }

  /// Only the truck's stock is on the phone.
  static Object? _stock(LocalDay day, LocalFigures figures, Json query) {
    if (query['warehouseId'] != (day.myDay?['vehicle'] as Json?)?['id']) {
      return null;
    }
    return {
      'items': [
        for (final e in figures.truckStock().entries)
          {'productId': e.key, 'qtyBase': Qty.toApi(e.value)},
      ],
      'nextCursor': null,
    };
  }

  static Object _page(Iterable<Json> rows, String sortKey, Json query) {
    final sorted = rows.toList()
      ..sort((a, b) {
        final byName = (a[sortKey] as String).toLowerCase().compareTo(
          (b[sortKey] as String).toLowerCase(),
        );
        return byName != 0
            ? byName
            : (a['id'] as String).compareTo(b['id'] as String);
      });
    final after = query['cursor'];
    final start = after == null
        ? 0
        : sorted.indexWhere((r) => r['id'] == after) + 1;
    final end = math.min(start + (query['limit'] as int? ?? 50), sorted.length);
    return {
      'items': sorted.sublist(start, end),
      'nextCursor': end < sorted.length ? sorted[end - 1]['id'] : null,
    };
  }

  // --------------------------------------------------------------- prices

  Object _preview(LocalDay day, Json body) {
    final clientId = body['clientId'] as String?;
    final client = clientId == null ? null : day.clientById[clientId];
    final lines = [
      for (final l in (body['lines'] as List<dynamic>).cast<Json>())
        BasketLine.fromJson(l),
    ];
    final wanted = {
      for (final l in lines) l.productId,
      for (final p in day.promotions) ?p.freeProductId,
    };
    return previewJson(
      priceBasket(
        BasketInput(
          day: _dayNow,
          clientId: clientId,
          priceLevelId:
              client?['priceLevelId'] as String? ??
              day.settings['defaultPriceLevelId'] as String?,
          sectorId: (client?['sector'] as Json?)?['id'] as String?,
          assujettiTva: day.settings['assujettiTva'] as bool,
          promotionsEnabled: day.promotionsEnabled,
          products: [for (final id in wanted) ?day.basketProduct(id)],
          promotions: day.promotions,
          lines: lines,
        ),
      ),
    );
  }

  /// `PricingPreviewDto`, as the API writes it.
  static Json previewJson(PricingPreview p) => {
    'assujettiTva': p.assujettiTva,
    'totalHt': Money.toApi(p.totalHt),
    'totalTva': Money.toApi(p.totalTva),
    'totalTtc': Money.toApi(p.totalTtc),
    'lines': [
      for (final l in p.lines)
        {
          'position': l.position,
          'productId': l.productId,
          'unitId': l.unitId,
          'designation': l.designation,
          'unitCode': l.unitCode,
          'unitName': l.unitName,
          'qty': Qty.toApi(l.qty),
          'factorToBase': l.factorToBase?.toString(),
          'listPriceHt': l.listPriceHt == null
              ? null
              : Money.toApi(l.listPriceHt!),
          'unitPriceHt': Money.toApi(l.unitPriceHt),
          'discountPct': l.discountPct.toString(),
          'tvaRate': l.tvaRate.toString(),
          'lineHt': Money.toApi(l.lineHt),
          'isFree': l.isFree,
          'promotion': l.promotion == null
              ? null
              : {'id': l.promotion!.id, 'name': l.promotion!.name},
          'freeOfPosition': l.freeOfPosition,
          'inputIndex': l.inputIndex,
        },
    ],
  };
}
