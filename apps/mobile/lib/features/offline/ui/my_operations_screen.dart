import 'dart:async';

import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';

import '../../../core/components/widgets/amount_text.dart';
import '../../../core/design/design.dart';
import '../../../core/helpers/algiers_day.dart';
import '../../../core/localization/tr.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/error_messages.dart';
import '../../../core/offline/offline_db.dart';
import '../../../core/offline/offline_queue.dart';
import '../../../core/offline/offline_service.dart';
import 'day_card.dart';
import 'provisional_document_view.dart';

/// Opens "Mes opérations" over the tabs.
Future<void> openMyOperations(BuildContext context) => Navigator.of(
  context,
  rootNavigator: true,
).push(MaterialPageRoute<void>(builder: (_) => const MyOperationsScreen()));

/// The mark of an operation: waiting, sent or to check. Always with its word.
class OperationMark extends StatelessWidget {
  const OperationMark({super.key, required this.state});

  final OfflineOpState state;

  @override
  Widget build(BuildContext context) {
    final (icon, color) = switch (state) {
      OfflineOpState.waiting => (Icons.hourglass_top, AppColors.warning),
      OfflineOpState.sent => (Icons.check_circle, AppColors.success),
      OfflineOpState.refused => (Icons.warning_amber_rounded, AppColors.error),
    };
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(icon, size: 20, color: color),
        const SizedBox(width: AppSpacing.xs),
        Text(
          context.tr('offline.state_${state.name}'),
          style: Theme.of(context).textTheme.labelLarge?.copyWith(color: color),
        ),
      ],
    );
  }
}

/// The sales, versements and visits of this phone today, and every older one that
/// still needs something.
class MyOperationsScreen extends StatefulWidget {
  const MyOperationsScreen({super.key, this.queue});

  final OfflineQueue? queue;

  @override
  State<MyOperationsScreen> createState() => _MyOperationsScreenState();
}

class _MyOperationsScreenState extends State<MyOperationsScreen> {
  late final OfflineQueue? _queue =
      widget.queue ?? OfflineService.listenable()?.value;
  late final Stream<List<OfflineOp>>? _ops = _queue?.watchSince(
    AlgiersDay.startOf(AlgiersDay.of(_queue.clock.now())),
  );
  bool _sending = false;

  Future<void> _sendNow() async {
    setState(() => _sending = true);
    await _queue?.drain(force: true);
    if (mounted) setState(() => _sending = false);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('offline.title'))),
      body: Column(
        children: [
          const DayCard(),
          Expanded(child: _list()),
        ],
      ),
    );
  }

  Widget _list() => StreamBuilder<List<OfflineOp>>(
    stream: _ops,
    builder: (context, snapshot) {
      // Never "everything is sent" before the phone has read its queue.
      if (_ops != null && !snapshot.hasData) return const SizedBox.shrink();
      final ops = snapshot.data ?? const <OfflineOp>[];
      if (ops.isEmpty) {
        return AppEmptyState(
          icon: Icons.cloud_done_outlined,
          title: context.tr('offline.empty_title'),
          message: context.tr('offline.empty_message'),
        );
      }
      final waiting = ops.any((o) => o.state == OfflineOpState.waiting);
      return Column(
        children: [
          Expanded(
            child: ListView.separated(
              padding: const EdgeInsets.all(AppSpacing.lg),
              itemCount: ops.length,
              separatorBuilder: (_, _) => AppSpacing.gapSm,
              itemBuilder: (context, i) =>
                  _OperationCard(op: ops[i], queue: _queue!),
            ),
          ),
          if (waiting)
            SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.all(AppSpacing.lg),
                child: AppButton(
                  label: context.tr('offline.send_now'),
                  icon: Icons.cloud_upload_outlined,
                  loading: _sending,
                  onPressed: _sendNow,
                ),
              ),
            ),
        ],
      );
    },
  );
}

class _OperationCard extends StatelessWidget {
  const _OperationCard({required this.op, required this.queue});

  final OfflineOp op;
  final OfflineQueue queue;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final amount = op.amount;
    final refused = op.state == OfflineOpState.refused;
    return AppCard(
      // The bon again, to show it or print it.
      onTap: op.kind == OfflineKind.visit
          ? null
          : () => unawaited(
              Navigator.of(context).push(
                MaterialPageRoute<void>(
                  builder: (_) => ProvisionalDocumentView(op: op, queue: queue),
                ),
              ),
            ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  context.tr('offline.kind_${op.kind}'),
                  style: text.titleSmall,
                ),
              ),
              if (amount != null)
                AmountText(Decimal.parse(amount), style: text.titleSmall),
            ],
          ),
          AppSpacing.gapXs,
          Text(
            op.clientName ?? context.tr('sale.counter'),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
          Text(
            [
              op.resultNumber ?? op.ref,
              AlgiersDay.displayDateTime(
                DateTime.fromMillisecondsSinceEpoch(
                  op.capturedAtMs,
                  isUtc: true,
                ),
              ),
            ].join(' · '),
            style: text.bodySmall?.copyWith(color: context.textMuted),
          ),
          AppSpacing.gapSm,
          OperationMark(state: op.state),
          if (OfflineQueue.hasProblem(op)) ...[
            AppSpacing.gapSm,
            Text(context.tr('offline.problem_help')),
          ],
          if (refused) ...[
            AppSpacing.gapSm,
            Text(
              apiErrorText(
                context,
                ApiError(
                  kind: ApiErrorKind.server,
                  code: op.errorCode ?? '',
                  message: op.errorMessage ?? '',
                ),
              ),
            ),
            AppSpacing.gapXs,
            Text(
              context.tr(
                op.issued ? 'offline.refused_help' : 'offline.not_saved_help',
              ),
              style: text.bodySmall,
            ),
            Align(
              alignment: AlignmentDirectional.centerEnd,
              child: TextButton(
                style: TextButton.styleFrom(
                  minimumSize: const Size(64, AppSpacing.minTouch),
                ),
                onPressed: () => unawaited(
                  op.issued
                      ? queue.retryRefused(op.opId)
                      : queue.release(op.opId),
                ),
                child: Text(
                  context.tr(op.issued ? 'offline.resend' : 'offline.seen'),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
