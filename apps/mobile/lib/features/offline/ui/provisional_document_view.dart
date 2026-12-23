import 'dart:convert';

import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';

import '../../../core/components/widgets/amount_text.dart';
import '../../../core/design/design.dart';
import '../../../core/helpers/algiers_day.dart';
import '../../../core/helpers/money.dart';
import '../../../core/localization/tr.dart';
import '../../../core/offline/offline_db.dart';
import '../../../core/offline/offline_queue.dart';
import '../../../core/offline/offline_service.dart';
import '../../printing/data/provisional_ticket.dart';
import '../../printing/data/ticket_print_service.dart';
import '../../printing/ui/ticket_print_button.dart';
import 'my_operations_screen.dart';

/// The bon (or reçu) provisoire of an operation kept on the phone, as it was given to
/// the client. Follows the operation: the real number shows as soon as it is sent.
class ProvisionalDocumentView extends StatefulWidget {
  const ProvisionalDocumentView({
    super.key,
    required this.op,
    this.onDone,
    this.queue,
  });

  final OfflineOp op;
  final VoidCallback? onDone;
  final OfflineQueue? queue;

  @override
  State<ProvisionalDocumentView> createState() =>
      _ProvisionalDocumentViewState();
}

class _ProvisionalDocumentViewState extends State<ProvisionalDocumentView> {
  late final _live = (widget.queue ?? OfflineService.listenable()?.value)
      ?.watch(widget.op.opId);

  @override
  Widget build(BuildContext context) => StreamBuilder<OfflineOp?>(
    stream: _live,
    initialData: widget.op,
    builder: (context, snapshot) => _page(context, snapshot.data ?? widget.op),
  );

  Widget _page(BuildContext context, OfflineOp op) {
    final text = Theme.of(context).textTheme;
    final sale = op.kind == OfflineKind.sale;
    final bon = jsonDecode(op.display) as Map<String, dynamic>;
    Decimal? figure(String key) =>
        bon[key] == null ? null : Decimal.parse(bon[key] as String);
    final ticket = TicketPrintService.available ? ticketOfOperation(op) : null;
    final muted = text.bodySmall?.copyWith(color: context.textMuted);
    return Scaffold(
      appBar: AppBar(
        automaticallyImplyLeading: widget.onDone == null,
        title: Text(
          // No longer provisional once the API gave the number.
          context.tr(
            op.resultNumber != null
                ? 'offline.kind_${op.kind}'
                : sale
                ? 'offline.doc_sale'
                : 'offline.doc_payment',
          ),
        ),
      ),
      bottomNavigationBar: widget.onDone == null && ticket == null
          ? null
          : SafeArea(
              child: Padding(
                padding: const EdgeInsets.all(AppSpacing.lg),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (ticket != null) TicketPrintButton(document: ticket),
                    if (ticket != null && widget.onDone != null)
                      AppSpacing.gapMd,
                    if (widget.onDone != null)
                      AppButton(
                        label: context.tr('sale.done'),
                        onPressed: widget.onDone,
                      ),
                  ],
                ),
              ),
            ),
      body: ListView(
        padding: const EdgeInsets.all(AppSpacing.lg),
        children: [
          AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                OperationMark(state: op.state),
                AppSpacing.gapSm,
                // Once sent the real number takes the place of the reference.
                Text(
                  op.resultNumber ?? op.ref,
                  textDirection: TextDirection.ltr,
                  style: text.titleLarge,
                ),
                if (op.resultNumber != null)
                  Text(
                    context.tr(
                      sale ? 'offline.was_sale' : 'offline.was_payment',
                      args: {'ref': Money.ltr(op.ref)},
                    ),
                    style: muted,
                  ),
                AppSpacing.gapSm,
                Text(
                  [
                    op.clientName ?? context.tr('sale.counter'),
                    AlgiersDay.displayDateTime(
                      DateTime.fromMillisecondsSinceEpoch(
                        op.capturedAtMs,
                        isUtc: true,
                      ),
                    ),
                  ].join(' · '),
                  style: text.bodyMedium?.copyWith(color: context.textMuted),
                ),
                if (op.amount != null) ...[
                  AppSpacing.gapSm,
                  AmountText(
                    Decimal.parse(op.amount!),
                    style: text.headlineMedium,
                  ),
                ],
              ],
            ),
          ),
          if (bon['company'] != null) ...[
            AppSpacing.gapMd,
            Text(bon['company'] as String, style: text.titleSmall),
            for (final line in [
              bon['address'],
              bon['phone'],
              (bon['ids'] as List<dynamic>).join(' · '),
              [?bon['seller'], ?bon['truck']].join(' · '),
            ])
              if (line is String && line.isNotEmpty)
                Text(Money.isolated(line), style: muted),
          ],
          if (sale) ...[
            AppSpacing.gapMd,
            for (final l in (bon['lines'] as List<dynamic>? ?? const []))
              _Line(l as Map<String, dynamic>),
            const Divider(),
            for (final (key, label) in const [
              ('totalHt', 'sale.total_ht'),
              ('totalTva', 'sale.total_tva'),
              ('totalTtc', 'sale.total_ttc'),
              ('paid', 'sale.paid'),
              ('rest', 'offline.rest'),
              ('change', 'sale.change'),
            ])
              if (figure(key) case final value?
                  when key != 'change' || value > Decimal.zero)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: AppSpacing.xs),
                  child: Row(
                    children: [
                      Expanded(child: Text(context.tr(label))),
                      AmountText(value, style: text.titleSmall),
                    ],
                  ),
                ),
          ],
          AppSpacing.gapLg,
          if (op.state != OfflineOpState.sent) ...[
            Text(context.tr('offline.doc_notice'), style: text.titleSmall),
            AppSpacing.gapSm,
            Text(context.tr('offline.kept_message')),
            AppSpacing.gapSm,
            Text(context.tr('offline.no_edit'), style: text.bodySmall),
          ],
        ],
      ),
    );
  }
}

/// One line of the bon, free units and remise named.
class _Line extends StatelessWidget {
  const _Line(this.line);

  final Map<String, dynamic> line;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    Decimal value(String key) => Decimal.parse(line[key] as String);
    final free = line['isFree'] == true;
    final discount = value('discountPct');
    final qty = Qty.withUnit(value('qty'), line['unit'] as String);
    final detail = [
      if (free)
        context.tr('sale.free_qty', args: {'qty': qty})
      else
        '$qty × ${Money.format(value('unitPriceHt'))}',
      if (discount > Decimal.zero)
        '${context.tr('sale.discount')} ${Money.ltr('$discount %')}',
      if (line['promotion'] case final String promotion)
        Money.isolated(promotion),
    ].join(' · ');
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.xs),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(line['designation'] as String, style: text.titleSmall),
                Text(
                  detail,
                  style: text.bodySmall?.copyWith(color: context.textMuted),
                ),
              ],
            ),
          ),
          AppSpacing.gapSm,
          AmountText(value('lineHt'), style: text.titleSmall),
        ],
      ),
    );
  }
}
