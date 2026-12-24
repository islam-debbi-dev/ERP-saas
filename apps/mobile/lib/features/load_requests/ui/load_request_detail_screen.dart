import 'package:flutter/material.dart';

import '../../../core/design/design.dart';
import '../../../core/helpers/algiers_day.dart';
import '../../../core/helpers/money.dart';
import '../../../core/localization/tr.dart';
import '../data/load_request_models.dart';
import 'load_request_widgets.dart';
import 'load_requests_screen.dart';

/// One request, asked and loaded line by line.
class LoadRequestDetailScreen extends StatelessWidget {
  const LoadRequestDetailScreen({super.key, required this.requestId});

  final String requestId;

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(context.tr('load_requests.title'))),
    body: MineView(
      builder: (context, mine) {
        final item = [
          ?mine.pending,
          ...mine.recent,
        ].where((r) => r.id == requestId).firstOrNull;
        if (item == null) {
          return MessageBody(
            icon: Icons.search_off,
            text: context.tr('load_requests.not_found'),
          );
        }
        return ListView(
          padding: const EdgeInsets.all(AppSpacing.lg),
          children: [
            _Head(item: item),
            AppSpacing.gapMd,
            for (final l in item.lines) ...[_Line(line: l), AppSpacing.gapSm],
          ],
        );
      },
    ),
  );
}

class _Head extends StatelessWidget {
  const _Head({required this.item});

  final LoadRequestItem item;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final muted = text.bodySmall?.copyWith(color: context.textMuted);
    final (icon, key, color) = requestStatusLook(item.status);
    final handled = item.decidedAt ?? item.cancelledAt;
    final number = item.transfer?.number;
    final reason = item.refuseReason;
    final note = item.note;
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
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
              args: {
                'date': Money.ltr(AlgiersDay.displayDateTime(item.createdAt)),
              },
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
          if (item.transferCancelled) ...[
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
        ],
      ),
    );
  }
}

class _Line extends StatelessWidget {
  const _Line({required this.line});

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
