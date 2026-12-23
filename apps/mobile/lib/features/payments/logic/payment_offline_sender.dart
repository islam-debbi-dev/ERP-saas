import '../../../core/geo/geo_fix.dart';
import '../../../core/helpers/money.dart';
import '../../../core/network/api_error.dart';
import '../../../core/offline/offline_form.dart';
import '../../../core/offline/offline_queue.dart';
import '../../../core/offline/offline_rules.dart';
import '../../sales/logic/basket.dart';
import '../data/models/payment.dart';
import 'versement_form.dart';

/// A versement through the phone's queue (phase 47).
class PaymentOfflineSender {
  PaymentOfflineSender(this._queue, this._rules, {required this.client});

  final OfflineQueue _queue;
  final OfflineRules _rules;
  final BasketClient client;
  final OfflineTicket _ticket = OfflineTicket();

  Future<OfflineFormEnd<Payment>> submit({
    required Map<String, dynamic> body,
    required VersementForm form,
    required GeoFix? geo,
    required Future<String?> Function(ApiError error) askGeoNote,
  }) async {
    final outcome = await _queue.submit(
      _ticket,
      () => OfflineDraft(
        kind: OfflineKind.payment,
        path: '/payments',
        body: body,
        clientId: client.id,
        clientName: client.name,
        amount: Money.toApi(form.amount!),
        display: {
          ..._rules.documentHead(null),
          'mode': form.mode.api,
          'reference': form.reference,
        },
      ),
      whyNotIssue: (op) async => _rules.whyNotPosition(op, fix: geo),
      askGeoNote: askGeoNote,
    );
    return formEnd(
      outcome,
      decode: (json) => Payment.fromJson(json! as Map<String, dynamic>),
      provisional: (op) => Payment(
        id: OfflineQueue.localId(op.opId),
        number: op.ref,
        amount: form.amount!,
        mode: form.mode.api,
        status: 'RECEIVED',
        receivedAt: DateTime.fromMillisecondsSinceEpoch(
          op.capturedAtMs,
          isUtc: true,
        ),
        client: PaymentClient(
          id: client.id,
          code: client.code,
          name: client.name,
        ),
      ),
    );
  }
}
