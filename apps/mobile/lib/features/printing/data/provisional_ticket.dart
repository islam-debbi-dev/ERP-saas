import 'dart:convert';

import 'package:decimal/decimal.dart';

import '../../../core/helpers/algiers_day.dart';
import '../../../core/offline/offline_db.dart';
import '../../../core/offline/offline_queue.dart';
import '../../../core/printing/ticket.dart';
import '../../payments/data/models/payment.dart';
import '../../sales/data/models/sale.dart';
import '../../sales/data/models/sale_summary.dart';
import 'bl_ticket.dart';
import 'receipt_ticket.dart';
import 'ticket_company.dart';
import 'ticket_document.dart';

/// The ticket of an operation of the phone's queue (phase 47): the numbered
/// document once the API gave it, the provisional one until then. Both come from
/// the phone alone, so they print without a connection. Null for a visit.
TicketDocument? ticketOfOperation(OfflineOp op) {
  if (op.kind != OfflineKind.sale && op.kind != OfflineKind.payment) {
    return null;
  }
  final answer = op.state == OfflineOpState.sent
      ? jsonDecode(op.resultBody ?? 'null')
      : null;
  if (answer is! Map<String, dynamic>) return ProvisionalTicket(op);
  return op.kind == OfflineKind.sale
      ? BlTicket(SaleResult.fromJson(answer).sale)
      : ReceiptTicket(Payment.fromJson(answer));
}

/// The bon (or reçu) provisoire as it was given to the client, on an 80 mm
/// ticket: the reference of the phone, never a BL number.
class ProvisionalTicket extends TicketDocument {
  const ProvisionalTicket(this.op);

  final OfflineOp op;

  @override
  String get key => 'offline:${op.opId}';

  static const _saleNotice =
      'Document provisoire. Le bon de livraison numéroté est établi à la '
      'synchronisation.';
  static const _paymentNotice =
      'Document provisoire. Le reçu numéroté est établi à la synchronisation.';

  @override
  Ticket build(TicketCompany company, {required bool duplicate}) {
    final bon = jsonDecode(op.display) as Map<String, dynamic>;
    final body = jsonDecode(op.body) as Map<String, dynamic>;
    final header = _companyOf(bon, company);
    final document = op.kind == OfflineKind.sale
        ? BlTicket(
            _sale(bon, body),
            provisional: TicketProvisional(
              notice: _saleNotice,
              at: _at,
              truck: bon['truck'] as String?,
            ),
          )
        : ReceiptTicket(
            _payment(bon, body),
            provisional: TicketProvisional(notice: _paymentNotice, at: _at),
          );
    return document.build(header, duplicate: duplicate);
  }

  DateTime get _at =>
      DateTime.fromMillisecondsSinceEpoch(op.capturedAtMs, isUtc: true);

  /// The company as the bon froze it; its footer is not on the bon.
  static TicketCompany _companyOf(
    Map<String, dynamic> bon,
    TicketCompany saved,
  ) => bon['company'] == null
      ? saved
      : TicketCompany(
          name: bon['company'] as String,
          address: bon['address'] as String?,
          phone: bon['phone'] as String?,
          tvaMention: saved.tvaMention,
          footer: saved.footer,
        );

  Sale _sale(Map<String, dynamic> bon, Map<String, dynamic> body) {
    // The same lines twice, in the same order: what the screen shows, and what
    // goes to the API (the only one with the TVA rate).
    final shown = (bon['lines'] as List<dynamic>).cast<Map<String, dynamic>>();
    final offline = body['offline'] as Map<String, dynamic>;
    final sent = (offline['lines'] as List<dynamic>)
        .cast<Map<String, dynamic>>();
    final seller = bon['seller'] as String?;
    return Sale(
      id: op.opId,
      type: 'BL',
      status: 'VALIDATED',
      number: op.ref,
      documentDate: AlgiersDay.of(_at),
      client: op.clientName == null
          ? null
          : SaleClientRef(
              id: op.clientId ?? '',
              code: '',
              name: op.clientName!,
            ),
      seller: seller == null ? null : SaleSeller(fullName: seller),
      note: body['note'] as String?,
      assujettiTva: offline['assujettiTva'] as bool,
      totalHt: _decimal(bon['totalHt']),
      totalTva: _decimal(bon['totalTva']),
      totalTtc: _decimal(bon['totalTtc']),
      timbre: Decimal.zero,
      paidAmount: _decimal(bon['paid']),
      lines: [
        for (final (i, l) in shown.indexed)
          SaleLine(
            id: '$i',
            position: i + 1,
            productId: sent[i]['productId'] as String,
            designation: l['designation'] as String,
            unitCode: l['unit'] as String,
            qty: _decimal(l['qty']),
            unitPriceHt: _decimal(l['unitPriceHt']),
            discountPct: _decimal(l['discountPct']),
            tvaRate: _decimal(sent[i]['tvaRate']),
            lineHt: _decimal(l['lineHt']),
            isFree: l['isFree'] == true,
            promotion: l['promotion'] == null
                ? null
                : SalePromotion(name: l['promotion'] as String),
          ),
      ],
    );
  }

  Payment _payment(Map<String, dynamic> bon, Map<String, dynamic> body) {
    final seller = bon['seller'] as String?;
    return Payment(
      id: op.opId,
      number: op.ref,
      amount: Decimal.parse(op.amount!),
      mode: bon['mode'] as String,
      status: 'VALID',
      receivedAt: _at,
      client: op.clientName == null
          ? null
          : PaymentClient(
              id: op.clientId ?? '',
              code: '',
              name: op.clientName!,
            ),
      reference: body['reference'] as String?,
      bank: body['bank'] as String?,
      dueDate: body['dueDate'] as String?,
      note: body['note'] as String?,
      receivedBy: seller == null ? null : PaymentReceiver(fullName: seller),
    );
  }

  static Decimal _decimal(Object? v) => Decimal.parse(v! as String);
}
