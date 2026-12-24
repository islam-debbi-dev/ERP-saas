import 'package:flutter/material.dart';

import '../../../core/design/design.dart';
import '../../../core/helpers/algiers_day.dart';
import '../../../core/helpers/money.dart';
import '../../../core/localization/tr.dart';
import '../../stock_transfers/data/transfer_models.dart';
import '../data/load_request_models.dart';
import 'load_request_widgets.dart';

/// Status, dates, TR number, reason and note of one request.
class RequestHeadCard extends StatelessWidget {
  const RequestHeadCard({
    super.key,
    required this.status,
    required this.createdAt,
    this.handledAt,
    this.transfer,
    this.reason,
    this.note,
    this.above = const [],
    this.below = const [],
  });

  final String status;
  final DateTime createdAt;
  final DateTime? handledAt;
  final LoadRequestTransfer? transfer;
  final String? reason;
  final String? note;

  /// Who asked, for the magasinier.
  final List<Widget> above;
  final List<Widget> below;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final muted = text.bodySmall?.copyWith(color: context.textMuted);
    final (icon, key, color) = requestStatusLook(status);
    final handled = handledAt;
    final number = transfer?.number;
    final reason = this.reason;
    final note = this.note;
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ...above,
          ToneLine(
            icon: icon,
            text: context.tr(key),
            color: toneText(context, color),
            style: text.titleMedium,
          ),
          AppSpacing.gapXs,
          Text(
            context.tr(
              'load_requests.sent_at',
              args: {'date': Money.ltr(AlgiersDay.displayDateTime(createdAt))},
            ),
            style: muted,
          ),
          if (handled != null)
            Text(
              context.tr(
                'load_requests.handled_at',
                args: {'date': Money.ltr(AlgiersDay.displayDateTime(handled))},
              ),
              style: muted,
            ),
          if (transfer?.status == TransferStatus.cancelled) ...[
            AppSpacing.gapSm,
            ToneLine(
              icon: Icons.block,
              text: context.tr('load_requests.transfer_cancelled'),
              color: toneText(context, AppColors.error),
            ),
          ],
          if (number != null) ...[
            AppSpacing.gapSm,
            Text(context.tr('load_requests.loading_number'), style: muted),
            // On the reading side, though the number itself runs left to right.
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: Text(Money.ltr(number), style: text.titleSmall),
            ),
          ],
          if (reason != null) ...[
            AppSpacing.gapSm,
            Text(
              context.tr('load_requests.reason', args: {'reason': reason}),
              style: text.bodyMedium,
            ),
          ],
          if (note != null) ...[
            AppSpacing.gapSm,
            Text(context.tr('load_requests.note_label'), style: muted),
            Text(note, style: text.bodyMedium),
          ],
          ...below,
        ],
      ),
    );
  }
}

/// One line of a handled request: asked, then loaded.
class RequestLineCard extends StatelessWidget {
  const RequestLineCard({super.key, required this.line});

  final LoadRequestLine line;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final warning = toneText(context, AppColors.warning);
    final loaded = line.loadedQty;
    Widget figure(String key, String value, [Color? color]) => Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          context.tr(key),
          style: text.bodySmall?.copyWith(color: context.textMuted),
        ),
        Text(value, style: text.titleSmall?.copyWith(color: color)),
      ],
    );
    return AppCard(
      color: line.changed ? AppColors.warning.withValues(alpha: 0.12) : null,
      padding: const EdgeInsets.all(AppSpacing.md),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(line.designation, style: text.titleSmall),
          Text(
            line.reference,
            style: text.bodySmall?.copyWith(color: context.textMuted),
          ),
          AppSpacing.gapXs,
          Wrap(
            spacing: AppSpacing.lg,
            runSpacing: AppSpacing.xs,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              figure(
                'load_requests.asked',
                Qty.withUnit(line.qty, line.unitCode),
              ),
              if (loaded != null) ...[
                // Mirrored by itself in Arabic.
                Icon(Icons.arrow_forward, size: 20, color: context.textMuted),
                figure(
                  'load_requests.loaded_label',
                  Qty.withUnit(loaded, line.unitCode),
                  line.changed ? warning : null,
                ),
              ],
            ],
          ),
          if (line.changed) ...[
            AppSpacing.gapXs,
            ToneLine(
              icon: line.notLoaded ? Icons.block : Icons.edit_outlined,
              text: context.tr(
                line.notLoaded
                    ? 'load_requests.not_loaded'
                    : 'load_requests.line_changed',
              ),
              color: warning,
              style: text.bodySmall,
            ),
          ],
        ],
      ),
    );
  }
}
