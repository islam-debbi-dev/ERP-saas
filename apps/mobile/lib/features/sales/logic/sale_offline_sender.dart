import 'package:decimal/decimal.dart';

import '../../../core/geo/geo_fix.dart';
import '../../../core/helpers/algiers_day.dart';
import '../../../core/helpers/money.dart';
import '../../../core/network/api_error.dart';
import '../../../core/offline/offline_form.dart';
import '../../../core/offline/offline_queue.dart';
import '../../../core/offline/offline_rules.dart';
import '../data/models/pricing.dart';
import '../data/models/sale.dart';
import '../data/models/sale_summary.dart';
import 'basket.dart';
import 'sale_basket_cubit.dart';

/// A van sale through the phone's queue (phase 47).
class SaleOfflineSender {
  SaleOfflineSender(this._queue, this._rules);

  final OfflineQueue _queue;
  final OfflineRules _rules;
  OfflineTicket _ticket = OfflineTicket();

  /// The next sale of the same form.
  void startNew() => _ticket = OfflineTicket();

  Future<OfflineFormEnd<SaleResult>> submit({
    required Map<String, dynamic> body,
    required SaleBasketState state,
    required GeoFix? geo,
    required Future<String?> Function(ApiError error) askGeoNote,
  }) async {
    final preview = state.preview!;
    final outcome = await _queue.submit(
      _ticket,
      () => OfflineDraft(
        kind: OfflineKind.sale,
        path: '/sales/quick',
        body: body,
        offline: bonJson(preview, state.lines),
        clientId: state.client?.id,
        clientName: state.client?.name,
        amount: Money.toApi(preview.totalTtc),
        display: {
          ..._rules.documentHead(body['warehouseId'] as String?),
          ...displayJson(preview, state),
        },
      ),
      whyNotIssue: (op) => _rules.whyNotSale(
        op,
        ttc: preview.totalTtc,
        paid: state.paidOrZero,
        fix: geo,
      ),
      askGeoNote: askGeoNote,
    );
    return formEnd(
      outcome,
      decode: (json) => SaleResult.fromJson(json! as Map<String, dynamic>),
      provisional: (op) => _provisional(op.opId, op.capturedAtMs, state),
    );
  }

  /// The bon as it was priced: what the API compares with, and keeps.
  static Map<String, dynamic> bonJson(
    PricingPreview preview,
    List<BasketLine> basket,
  ) => {
    'expectedTtc': Money.toApi(preview.totalTtc),
    'assujettiTva': preview.assujettiTva,
    'lines': [
      for (final l in preview.lines)
        {
          'productId': l.productId,
          'unitId': l.unitId,
          'qty': Qty.toApi(l.qty),
          'factorToBase':
              (l.factorToBase ?? basket[l.inputIndex].unit.factorToBase)
                  .toString(),
          'unitPriceHt': Money.toApi(l.unitPriceHt),
          'discountPct': l.discountPct.toString(),
          'tvaRate': l.tvaRate.toString(),
          'isFree': l.isFree,
          'promotionId': l.promotion?.id,
          'promotionName': l.promotion?.name,
          'freeOfPosition': l.freeOfPosition,
        },
    ],
  };

  /// What the bon provisoire shows.
  static Map<String, dynamic> displayJson(
    PricingPreview preview,
    SaleBasketState state,
  ) {
    final paid = state.paidOrZero;
    final ttc = preview.totalTtc;
    final kept = paid > ttc ? ttc : paid;
    return {
      'lines': [
        for (final l in preview.lines)
          {
            'designation': l.designation,
            'unit': l.unitLabel,
            'qty': l.qty.toString(),
            'unitPriceHt': l.unitPriceHt.toString(),
            'discountPct': l.discountPct.toString(),
            'lineHt': l.lineHt.toString(),
            'isFree': l.isFree,
            'promotion': l.promotion?.name,
          },
      ],
      'totalHt': preview.totalHt.toString(),
      'totalTva': preview.totalTva.toString(),
      'totalTtc': ttc.toString(),
      'paid': kept.toString(),
      'rest': (ttc - kept).toString(),
      'change': (paid - kept).toString(),
      'mode': state.mode.api,
    };
  }

  SaleResult _provisional(String opId, int capturedAtMs, SaleBasketState s) {
    final p = s.preview!;
    final paid = s.paidOrZero;
    final kept = paid > p.totalTtc ? p.totalTtc : paid;
    return SaleResult(
      change: paid - kept,
      sale: Sale(
        // The visit that follows points to it; the queue puts the real id.
        id: OfflineQueue.localId(opId),
        type: 'BL',
        status: 'VALIDATED',
        client: s.client == null
            ? null
            : SaleClientRef(
                id: s.client!.id,
                code: s.client!.code,
                name: s.client!.name,
              ),
        documentDate: AlgiersDay.of(
          DateTime.fromMillisecondsSinceEpoch(capturedAtMs, isUtc: true),
        ),
        totalHt: p.totalHt,
        totalTva: p.totalTva,
        totalTtc: p.totalTtc,
        timbre: Decimal.zero,
        paidAmount: kept,
        paymentMode: s.mode.api,
      ),
    );
  }
}
