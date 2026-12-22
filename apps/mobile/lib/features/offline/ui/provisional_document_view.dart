import 'dart:convert';

import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';

import '../../../core/components/widgets/amount_text.dart';
import '../../../core/design/design.dart';
import '../../../core/helpers/algiers_day.dart';
import '../../../core/localization/tr.dart';
import '../../../core/offline/offline_db.dart';
import '../../../core/offline/offline_queue.dart';
import '../../../core/offline/offline_service.dart';
import 'my_operations_screen.dart';

/// A sale or a versement kept on the phone: its `HL-` reference and amount. Follows
/// the operation, so the real number shows as soon as it is sent.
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
    return Scaffold(
      appBar: AppBar(
        automaticallyImplyLeading: widget.onDone == null,
        title: Text(
          context.tr(sale ? 'offline.doc_sale' : 'offline.doc_payment'),
        ),
      ),
      bottomNavigationBar: widget.onDone == null
          ? null
          : SafeArea(
              child: Padding(
                padding: const EdgeInsets.all(AppSpacing.lg),
                child: AppButton(
                  label: context.tr('sale.done'),
                  onPressed: widget.onDone,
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
                Text(
                  op.ref,
                  textDirection: TextDirection.ltr,
                  style: text.titleLarge,
                ),
                if (op.resultNumber != null)
                  Text(
                    context.tr(
                      'offline.sent_as',
                      args: {'number': op.resultNumber!},
                    ),
                    style: text.titleMedium,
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
          if (sale) ...[
            AppSpacing.gapMd,
            for (final (key, label) in [
              ('paid', 'sale.paid_now'),
              ('rest', 'offline.rest'),
            ])
              if (figure(key) != null)
                Row(
                  children: [
                    Expanded(child: Text(context.tr(label))),
                    AmountText(figure(key)!, style: text.titleSmall),
                  ],
                ),
          ],
          AppSpacing.gapLg,
          Text(context.tr('offline.doc_notice'), style: text.titleSmall),
          if (op.state != OfflineOpState.sent) ...[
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
