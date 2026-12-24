import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';

import '../../../core/components/widgets/list_skeleton.dart';
import '../../../core/design/design.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/helpers/money.dart';
import '../../../core/localization/tr.dart';
import '../../../core/network/error_messages.dart';
import '../../../core/paging/paged_cubit.dart';
import '../data/load_request_models.dart';
import '../data/load_requests_repository.dart';
import '../logic/pending_requests_cubit.dart';
import 'load_request_widgets.dart';
import 'on_view.dart';

/// The two big sections of the Chargements screen.
class SectionSwitch extends StatelessWidget {
  const SectionSwitch({
    super.key,
    required this.pending,
    required this.requests,
    required this.onChanged,
  });

  final PendingRequestsCubit pending;
  final bool requests;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(
      horizontal: AppSpacing.lg,
      vertical: AppSpacing.xs,
    ),
    child: BlocBuilder<PendingRequestsCubit, PendingRequestsState>(
      bloc: pending,
      builder: (context, s) => SizedBox(
        width: double.infinity,
        child: SegmentedButton<bool>(
          showSelectedIcon: false,
          style: SegmentedButton.styleFrom(
            minimumSize: const Size(0, AppSpacing.minTouch),
          ),
          segments: [
            ButtonSegment(
              value: false,
              icon: const Icon(Icons.move_to_inbox_outlined),
              label: Text(
                context.tr('load_requests.tab_loads'),
                key: const Key('section-loads'),
              ),
            ),
            ButtonSegment(
              value: true,
              icon: const Icon(Icons.assignment_outlined),
              label: Row(
                key: const Key('section-requests'),
                mainAxisSize: MainAxisSize.min,
                children: [
                  Flexible(
                    child: Text(context.tr('load_requests.tab_requests')),
                  ),
                  if (s.count > 0) ...[
                    AppSpacing.gapXs,
                    Semantics(
                      label: context.trCount('load_requests.badge', s.count),
                      excludeSemantics: true,
                      child: Badge(label: Text('${s.count}')),
                    ),
                  ],
                ],
              ),
            ),
          ],
          selected: {requests},
          onSelectionChanged: (v) => onChanged(v.first),
        ),
      ),
    ),
  );
}

/// Pending requests (oldest first), then the handled ones.
class DemandsView extends StatefulWidget {
  const DemandsView({
    super.key,
    required this.basePath,
    required this.bottomPadding,
    required this.onReturn,
  });

  final String basePath;
  final double bottomPadding;

  /// Back from a request screen.
  final Future<void> Function() onReturn;

  @override
  State<DemandsView> createState() => _DemandsViewState();
}

class _DemandsViewState extends State<DemandsView> {
  final _pending = getIt<PendingRequestsCubit>();
  late final _handled = PagedCubit<LoadRequestSummary>(
    (cursor) => getIt<LoadRequestsRepository>().handled(cursor: cursor),
  )..refresh();

  @override
  void dispose() {
    _handled.close();
    super.dispose();
  }

  Future<void> _refresh() =>
      Future.wait([_pending.refreshList(), _handled.refresh()]);

  Future<void> _open(String id) async {
    await context.push('${widget.basePath}/requests/$id');
    if (!mounted) return;
    unawaited(_handled.refresh());
    await widget.onReturn();
  }

  @override
  Widget build(BuildContext context) => OnView(
    shows: (location) => location == widget.basePath,
    onChanged: _pending.listVisible,
    child: BlocBuilder<PendingRequestsCubit, PendingRequestsState>(
      bloc: _pending,
      builder: (context, s) {
        final items = s.items;
        final error = s.error;
        if (items == null) {
          if (error == null) return const ListSkeleton(rows: 4, rowHeight: 80);
          return AppErrorState(
            title: context.tr('common.load_failed'),
            message: apiErrorText(context, error),
            retryLabel: context.tr('common.retry'),
            onRetry: _refresh,
          );
        }
        return RefreshIndicator(
          onRefresh: _refresh,
          child:
              BlocBuilder<
                PagedCubit<LoadRequestSummary>,
                PagedState<LoadRequestSummary>
              >(
                bloc: _handled,
                builder: (context, handled) => ListView(
                  physics: const AlwaysScrollableScrollPhysics(),
                  padding: EdgeInsetsDirectional.fromSTEB(
                    AppSpacing.lg,
                    AppSpacing.sm,
                    AppSpacing.lg,
                    widget.bottomPadding,
                  ),
                  children: [
                    if (error != null)
                      Padding(
                        padding: const EdgeInsets.only(bottom: AppSpacing.sm),
                        child: ToneLine(
                          icon: Icons.cloud_off_outlined,
                          text: context.tr('load_requests.stale'),
                          color: context.textMuted,
                        ),
                      ),
                    if (items.isEmpty)
                      AppEmptyState(
                        icon: Icons.assignment_turned_in_outlined,
                        title: context.tr('load_requests.empty_pending_title'),
                        message: context.tr(
                          'load_requests.empty_pending_description',
                        ),
                      )
                    else ...[
                      _title('load_requests.pending_title'),
                      for (final r in items) _row(r),
                    ],
                    _title('load_requests.handled_title'),
                    ..._handledRows(handled),
                  ],
                ),
              ),
        );
      },
    ),
  );

  List<Widget> _handledRows(PagedState<LoadRequestSummary> s) {
    final muted = Theme.of(
      context,
    ).textTheme.bodyMedium?.copyWith(color: context.textMuted);
    if (s.isFirstLoad && s.error == null) {
      return const [AppSkeleton(height: 72, radius: AppRadius.md)];
    }
    final error = s.error;
    return [
      for (final r in s.items) _row(r),
      if (s.isEmpty)
        Text(context.tr('load_requests.empty_handled'), style: muted),
      if (error != null) ...[
        Text(apiErrorText(context, error), style: muted),
        AppSpacing.gapSm,
        AppButton(
          label: context.tr('common.retry'),
          icon: Icons.refresh,
          variant: AppButtonVariant.secondary,
          onPressed: s.items.isEmpty ? _handled.refresh : _handled.loadMore,
        ),
      ] else if (s.hasMore && s.items.isNotEmpty)
        AppButton(
          key: const Key('load-more'),
          label: context.tr('load_requests.load_more'),
          icon: Icons.expand_more,
          variant: AppButtonVariant.secondary,
          loading: s.loadingMore,
          onPressed: s.loadingMore ? null : _handled.loadMore,
        ),
    ];
  }

  Widget _title(String key) => Padding(
    padding: const EdgeInsets.symmetric(vertical: AppSpacing.sm),
    child: Text(
      context.tr(key),
      style: Theme.of(
        context,
      ).textTheme.titleSmall?.copyWith(color: context.textMuted),
    ),
  );

  Widget _row(LoadRequestSummary r) {
    final text = Theme.of(context).textTheme;
    final muted = text.bodySmall?.copyWith(color: context.textMuted);
    final pending = r.status == LoadRequestStatus.pending;
    final (icon, key, color) = requestStatusLook(r.status);
    final truck = [?r.truck.code, r.truck.name].join(' · ');
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.sm),
      child: AppCard(
        key: ValueKey('request-${r.id}'),
        onTap: () => _open(r.id),
        padding: const EdgeInsets.all(AppSpacing.md),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(Money.ltr(truck), style: text.titleSmall),
                  Text(r.requesterName, style: text.bodyMedium),
                  AppSpacing.gapXs,
                  Text(
                    [
                      requestTime(context, r.decidedAt ?? r.createdAt),
                      context.trCount('load_requests.line_count', r.lineCount),
                    ].join(' · '),
                    style: muted,
                  ),
                  if (!pending) ...[
                    AppSpacing.gapXs,
                    ToneLine(
                      icon: icon,
                      text: context.tr(key),
                      color: toneText(context, color),
                      style: text.bodySmall,
                    ),
                  ],
                ],
              ),
            ),
            Icon(Icons.chevron_right_rounded, color: context.textMuted),
          ],
        ),
      ),
    );
  }
}
