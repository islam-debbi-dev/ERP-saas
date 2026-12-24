import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';

import '../../../core/design/design.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/localization/tr.dart';
import '../../../core/network/error_messages.dart';
import '../../../core/network/money_action.dart';
import '../data/load_request_models.dart';
import '../data/load_requests_repository.dart';
import '../logic/load_request_form_cubit.dart';
import '../logic/my_load_requests_cubit.dart';
import 'load_request_widgets.dart';

/// The request of the truck, first on "Mon camion".
class LoadRequestCard extends StatefulWidget {
  const LoadRequestCard({super.key, required this.basePath});

  /// The tab's path.
  final String basePath;

  @override
  State<LoadRequestCard> createState() => _LoadRequestCardState();
}

class _LoadRequestCardState extends State<LoadRequestCard>
    with AutomaticKeepAliveClientMixin {
  /// One per request, kept so that a retry keeps its key.
  final _cancels = <String, LoadRequestFormCubit>{};

  /// Scrolled away, the card keeps its keys.
  @override
  bool get wantKeepAlive => true;

  @override
  void dispose() {
    for (final c in _cancels.values) {
      c.close();
    }
    super.dispose();
  }

  LoadRequestFormCubit _cancelOf(LoadRequestItem pending) =>
      _cancels.putIfAbsent(
        pending.id,
        () => LoadRequestFormCubit(
          getIt<LoadRequestsRepository>(),
          getIt<MyLoadRequestsCubit>(),
          editing: pending,
        ),
      );

  Future<void> _cancel(LoadRequestItem pending) async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(c.tr('load_requests.cancel_title')),
        content: Text(c.tr('load_requests.cancel_message')),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(c).pop(false),
            child: Text(c.tr('load_requests.cancel_keep')),
          ),
          TextButton(
            key: const Key('load-request-confirm-cancel'),
            onPressed: () => Navigator.of(c).pop(true),
            child: Text(c.tr('load_requests.cancel_confirm')),
          ),
        ],
      ),
    );
    if (sure != true || !mounted) return;
    final cubit = _cancelOf(pending);
    setState(() {});
    final messenger = ScaffoldMessenger.of(context);
    if (await cubit.cancel() || !mounted) return;
    final error = cubit.state.error;
    // Handled meanwhile: the card no longer shows it.
    if (error != null && cubit.state.serverItem != null) {
      messenger.showSnackBar(
        SnackBar(content: Text(apiErrorText(context, error))),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final app = getIt<MyLoadRequestsCubit>();
    return BlocBuilder<MyLoadRequestsCubit, MyLoadRequestsState>(
      bloc: app,
      builder: (context, s) => Padding(
        padding: const EdgeInsets.only(bottom: AppSpacing.md),
        child: _content(context, app, s),
      ),
    );
  }

  Widget _content(
    BuildContext context,
    MyLoadRequestsCubit app,
    MyLoadRequestsState s,
  ) {
    final text = Theme.of(context).textTheme;
    final mine = s.mine;
    if (mine == null) {
      final error = s.error;
      if (error == null) {
        return const AppSkeleton(height: 56, radius: AppRadius.md);
      }
      return AppCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              context.tr(
                error.isOffline
                    ? 'load_requests.offline'
                    : 'load_requests.load_failed',
              ),
              style: text.bodyMedium,
            ),
            AppSpacing.gapSm,
            AppButton(
              label: context.tr('common.retry'),
              icon: Icons.refresh,
              variant: AppButtonVariant.secondary,
              onPressed: s.loading ? null : app.refresh,
            ),
          ],
        ),
      );
    }
    final stale = s.stale
        ? Padding(
            padding: const EdgeInsets.only(top: AppSpacing.xs),
            child: ToneLine(
              icon: Icons.cloud_off_outlined,
              text: context.tr('load_requests.stale'),
              color: context.textMuted,
              style: text.bodySmall,
            ),
          )
        : null;
    if (mine.vehicle == null) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AppCard(
            child: ToneLine(
              icon: Icons.local_shipping_outlined,
              text: context.tr('load_requests.no_truck'),
              color: context.textMain,
            ),
          ),
          ?stale,
        ],
      );
    }
    final pending = mine.pending;
    final result = latestResult(mine, DateTime.now());
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (pending != null)
          _pending(context, pending)
        else
          ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 56),
            child: AppButton(
              key: const Key('load-request-new'),
              label: context.tr('load_requests.new'),
              icon: Icons.add_shopping_cart,
              onPressed: () => context.push('${widget.basePath}/request/new'),
            ),
          ),
        if (result != null) ...[AppSpacing.gapSm, _result(context, result)],
        ?stale,
        if (mine.recent.isNotEmpty)
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: TextButton.icon(
              key: const Key('load-request-mine'),
              style: TextButton.styleFrom(
                minimumSize: const Size(0, AppSpacing.minTouch),
              ),
              onPressed: () => context.push('${widget.basePath}/requests'),
              icon: const Icon(Icons.history),
              label: Text(context.tr('load_requests.mine')),
            ),
          ),
      ],
    );
  }

  Widget _pending(BuildContext context, LoadRequestItem pending) {
    final text = Theme.of(context).textTheme;
    final cubit = _cancels[pending.id];
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ToneLine(
            icon: Icons.hourglass_top_rounded,
            text: context.tr('load_requests.waiting'),
            color: toneText(context, AppColors.warning),
            style: text.titleMedium,
          ),
          AppSpacing.gapXs,
          Text(
            [
              context.trCount('truck.line_count', pending.lines.length),
              requestTime(context, pending.createdAt),
            ].join(' · '),
            style: text.bodyMedium?.copyWith(color: context.textMuted),
          ),
          AppSpacing.gapSm,
          if (cubit == null)
            _actions(context, pending, null)
          else
            BlocBuilder<LoadRequestFormCubit, LoadRequestFormState>(
              bloc: cubit,
              builder: (context, s) => _actions(context, pending, s),
            ),
        ],
      ),
    );
  }

  Widget _actions(
    BuildContext context,
    LoadRequestItem pending,
    LoadRequestFormState? s,
  ) {
    final text = Theme.of(context).textTheme;
    final busy = s?.busy ?? false;
    final check = s?.doubt == MoneyDoubt.check;
    final error = s?.error;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (error != null || check) ...[
          Text(
            check
                ? context.tr('load_requests.check_hint')
                : apiErrorText(context, error!),
            style: text.bodySmall?.copyWith(
              color: toneText(context, AppColors.error),
            ),
          ),
          AppSpacing.gapSm,
        ],
        if (check)
          AppButton(
            label: context.tr('load_requests.check'),
            icon: Icons.sync,
            variant: AppButtonVariant.secondary,
            onPressed: busy ? null : _cancels[pending.id]!.recheck,
          )
        else
          Row(
            children: [
              Expanded(
                child: AppButton(
                  key: const Key('load-request-edit'),
                  label: context.tr('load_requests.edit'),
                  icon: Icons.edit_outlined,
                  variant: AppButtonVariant.secondary,
                  onPressed: busy
                      ? null
                      : () => context.push('${widget.basePath}/request/edit'),
                ),
              ),
              AppSpacing.gapSm,
              Expanded(
                child: AppButton(
                  key: const Key('load-request-cancel'),
                  label: context.tr('load_requests.cancel'),
                  icon: Icons.close,
                  variant: AppButtonVariant.outline,
                  loading: busy,
                  onPressed: busy ? null : () => _cancel(pending),
                ),
              ),
            ],
          ),
      ],
    );
  }

  Widget _result(BuildContext context, LoadRequestItem r) {
    final text = Theme.of(context).textTheme;
    final cancelled = r.transferCancelled;
    final (icon, key, color) = cancelled
        ? (Icons.block, 'load_requests.transfer_cancelled', AppColors.error)
        : r.isAccepted
        ? (Icons.check_circle, 'load_requests.loaded', AppColors.success)
        : (Icons.cancel, 'load_requests.refused', AppColors.error);
    final reason = r.refuseReason;
    final changed = !cancelled && r.lines.any((l) => l.changed);
    return AppCard(
      key: const Key('load-request-result'),
      onTap: () => context.push('${widget.basePath}/requests/${r.id}'),
      padding: const EdgeInsets.all(AppSpacing.md),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                ToneLine(
                  icon: icon,
                  text: context.tr(key),
                  color: toneText(context, color),
                  style: text.titleSmall,
                ),
                if (changed) ...[
                  AppSpacing.gapXs,
                  ToneLine(
                    icon: Icons.edit_outlined,
                    text: context.tr('load_requests.qty_changed'),
                    color: toneText(context, AppColors.warning),
                    style: text.bodySmall,
                  ),
                ],
                if (r.isRefused && reason != null) ...[
                  AppSpacing.gapXs,
                  Text(
                    context.tr(
                      'load_requests.reason',
                      args: {'reason': reason},
                    ),
                    maxLines: 3,
                    overflow: TextOverflow.ellipsis,
                    style: text.bodySmall,
                  ),
                ],
              ],
            ),
          ),
          Icon(Icons.chevron_right_rounded, color: context.textMuted),
        ],
      ),
    );
  }
}
