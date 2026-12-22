import 'package:flutter/material.dart';

import '../../../core/design/design.dart';
import '../../../core/helpers/algiers_day.dart';
import '../../../core/localization/tr.dart';
import '../../../core/offline/offline_db.dart';
import '../../../core/offline/offline_queue.dart';
import '../../../core/offline/offline_service.dart';
import '../../account/ui/widgets/more_tile.dart';
import 'my_operations_screen.dart';

/// Builds with the operations that still need something; [child] alone when the
/// offline mode was never on.
class _Pending extends StatefulWidget {
  const _Pending({super.key, required this.queue, required this.builder});

  final OfflineQueue queue;
  final Widget Function(BuildContext context, int waiting, int refused) builder;

  @override
  State<_Pending> createState() => _PendingState();
}

class _PendingState extends State<_Pending> {
  // Far in the future: only the operations that are not sent.
  late final _ops = widget.queue.watchSince(DateTime.utc(9999));

  @override
  Widget build(BuildContext context) => StreamBuilder<List<OfflineOp>>(
    stream: _ops,
    builder: (context, snapshot) {
      final ops = snapshot.data ?? const <OfflineOp>[];
      int count(OfflineOpState s) => ops.where((o) => o.state == s).length;
      return widget.builder(
        context,
        count(OfflineOpState.waiting),
        count(OfflineOpState.refused),
      );
    },
  );
}

/// Over the tabs: how many operations wait or must be checked, on every screen of
/// the shell. Takes no room when there is none.
class OfflineStrip extends StatelessWidget {
  const OfflineStrip({super.key, required this.child});

  final Widget child;

  /// From this hour the strip asks to send before the end of the day.
  static const eveningHour = 17;

  @override
  Widget build(BuildContext context) {
    final queue = OfflineService.listenable();
    if (queue == null) return child;
    return ValueListenableBuilder<OfflineQueue?>(
      valueListenable: queue,
      child: child,
      builder: (context, q, child) => q == null
          ? child!
          : _Pending(
              key: ObjectKey(q),
              queue: q,
              builder: (context, waiting, refused) => ListenableBuilder(
                listenable: Listenable.merge([
                  OfflineService.answers()?.serving,
                  OfflineService.dayChanges(),
                ]),
                builder: (context, _) {
                  final day = OfflineService.day();
                  final from = OfflineService.answers()?.serving.value ?? false
                      ? day?.label
                      : null;
                  final unprepared = day != null && !day.usable;
                  return waiting + refused == 0 && from == null && !unprepared
                      ? child!
                      : _withStrip(
                          context,
                          q,
                          waiting,
                          refused,
                          child!,
                          from: from,
                          unprepared: unprepared,
                        );
                },
              ),
            ),
    );
  }

  Widget _withStrip(
    BuildContext context,
    OfflineQueue q,
    int waiting,
    int refused,
    Widget child, {
    String? from,
    bool unprepared = false,
  }) {
    final evening = AlgiersDay.hourOf(q.clock.now()) >= eveningHour;
    final color = refused > 0 ? AppColors.error : AppColors.warning;
    final icon = refused > 0
        ? Icons.warning_amber_rounded
        : waiting > 0
        ? Icons.hourglass_top
        : unprepared
        ? Icons.download_for_offline_outlined
        : Icons.cloud_off_outlined;
    return Column(
      children: [
        Material(
          color: Color.alphaBlend(
            color.withValues(alpha: 0.16),
            Theme.of(context).scaffoldBackgroundColor,
          ),
          child: SafeArea(
            bottom: false,
            child: InkWell(
              onTap: () => openMyOperations(context),
              child: ConstrainedBox(
                constraints: const BoxConstraints(
                  minHeight: AppSpacing.minTouch,
                ),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: AppSpacing.lg,
                    vertical: AppSpacing.xs,
                  ),
                  child: Row(
                    children: [
                      Icon(icon, color: color),
                      const SizedBox(width: AppSpacing.sm),
                      Expanded(
                        child: Text(
                          [
                            if (waiting > 0)
                              context.tr(
                                evening
                                    ? 'offline.strip_evening'
                                    : 'offline.strip_waiting',
                                args: {'count': '$waiting'},
                              ),
                            if (refused > 0)
                              context.tr(
                                'offline.strip_refused',
                                args: {'count': '$refused'},
                              ),
                            if (unprepared)
                              context.tr('offline.day_missing')
                            else if (from != null)
                              context.tr(
                                'offline.strip_local',
                                args: {'time': from},
                              ),
                          ].join(' · '),
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      const Icon(Icons.chevron_right),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
        Expanded(
          child: MediaQuery.removePadding(
            context: context,
            removeTop: true,
            child: child,
          ),
        ),
      ],
    );
  }
}

/// "Mes opérations" in the Plus tab; nothing while the mode was never on.
class MyOperationsTile extends StatelessWidget {
  const MyOperationsTile({super.key});

  @override
  Widget build(BuildContext context) {
    final queue = OfflineService.listenable();
    if (queue == null) return const SizedBox.shrink();
    return ValueListenableBuilder<OfflineQueue?>(
      valueListenable: queue,
      builder: (context, q, _) => q == null
          ? const SizedBox.shrink()
          : MoreTile(
              labelKey: 'offline.title',
              icon: Icons.cloud_sync_outlined,
              onTap: () => openMyOperations(context),
            ),
    );
  }
}
