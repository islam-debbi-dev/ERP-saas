import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';

import '../../../core/components/widgets/list_skeleton.dart';
import '../../../core/components/widgets/text_prompt.dart';
import '../../../core/design/design.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/helpers/money.dart';
import '../../../core/localization/tr.dart';
import '../../../core/network/error_messages.dart';
import '../../../core/network/money_action.dart';
import '../../auth/ui/widgets/form_error_banner.dart';
import '../../sales/ui/widgets/qty_stepper.dart';
import '../../stock_transfers/data/transfer_models.dart';
import '../../stock_transfers/ui/transfer_result_view.dart';
import '../data/load_request_models.dart';
import '../data/load_requests_repository.dart';
import '../logic/load_request_decision_cubit.dart';
import '../logic/pending_requests_cubit.dart';
import 'load_request_line.dart';
import 'load_request_widgets.dart';

/// The magasinier's answer to one request.
class RequestDecisionScreen extends StatelessWidget {
  const RequestDecisionScreen({
    super.key,
    required this.requestId,
    required this.basePath,
  });

  final String requestId;

  /// The chargements list the request was opened from.
  final String basePath;

  @override
  Widget build(BuildContext context) => BlocProvider(
    create: (_) => LoadRequestDecisionCubit(
      getIt<LoadRequestsRepository>(),
      requestId: requestId,
      onDecided: getIt<PendingRequestsCubit>().refreshList,
    )..load(),
    child: _Screen(basePath: basePath),
  );
}

class _Screen extends StatelessWidget {
  const _Screen({required this.basePath});

  final String basePath;

  @override
  Widget build(BuildContext context) {
    return BlocConsumer<LoadRequestDecisionCubit, LoadRequestDecisionState>(
      listenWhen: (a, b) =>
          (a.accepted == null && b.accepted != null) ||
          (!a.refused && b.refused),
      listener: (context, s) {
        final number = s.accepted?.request.transfer?.number;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              s.refused
                  ? context.tr('load_requests.refused_done')
                  : [
                      context.tr('load_requests.accepted'),
                      if (number != null) Money.ltr(number),
                    ].join(' · '),
            ),
          ),
        );
      },
      builder: (context, s) {
        final cubit = context.read<LoadRequestDecisionCubit>();
        final request = s.request;
        final open = request != null && request.isPending && !s.notPending;
        final dirty =
            open &&
            request.lines.any((l) => s.quantities[l.productId] != l.qty);
        return PopScope(
          canPop: !dirty && !(open && s.locked),
          onPopInvokedWithResult: (didPop, _) async {
            if (didPop) return;
            if (await _confirmLeave(context) && context.mounted) {
              Navigator.of(context).pop();
            }
          },
          child: Scaffold(
            appBar: AppBar(title: Text(context.tr('load_requests.title'))),
            body: request != null
                ? _Body(state: s, open: open, basePath: basePath)
                : s.loadError != null
                ? AppErrorState(
                    title: context.tr('common.load_failed'),
                    message: apiErrorText(context, s.loadError!),
                    retryLabel: context.tr('common.retry'),
                    onRetry: cubit.load,
                  )
                : const ListSkeleton(rows: 4, rowHeight: 96),
            bottomNavigationBar: open ? _ActionBar(state: s) : null,
          ),
        );
      },
    );
  }
}

Future<bool> _confirmLeave(BuildContext context) async =>
    await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(c.tr('transfer.leave_title')),
        content: Text(c.tr('transfer.leave_message')),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(c).pop(false),
            child: Text(c.tr('transfer.stay')),
          ),
          TextButton(
            onPressed: () => Navigator.of(c).pop(true),
            child: Text(c.tr('transfer.leave')),
          ),
        ],
      ),
    ) ??
    false;

class _Body extends StatelessWidget {
  const _Body({
    required this.state,
    required this.open,
    required this.basePath,
  });

  final LoadRequestDecisionState state;
  final bool open;
  final String basePath;

  @override
  Widget build(BuildContext context) {
    final s = state;
    final request = s.request!;
    final moved =
        open && (s.error?.code == 'LOAD_REQUEST_CHANGED' || !s.changes.isEmpty);
    final warnings = s.accepted?.warnings ?? const [];
    return ListView(
      // A new version or a final state is read from its top.
      key: ValueKey('$open/${request.version}'),
      padding: const EdgeInsets.all(AppSpacing.lg),
      children: [
        if (s.notPending) ...[
          _Banner(
            icon: Icons.info_outline,
            title: context.tr('load_requests.not_pending'),
          ),
          AppSpacing.gapMd,
        ],
        if (moved) ...[
          _Banner(
            icon: Icons.edit_notifications_outlined,
            title: context.tr('load_requests.changed_title'),
            body: context.tr('load_requests.changed_body'),
            lines: [
              for (final name in s.changes.removed)
                context.tr('load_requests.removed', args: {'name': name}),
            ],
          ),
          AppSpacing.gapMd,
        ],
        if (warnings.isNotEmpty) ...[
          NegativeStockCard(
            rows: [for (final w in warnings) _warning(request, w)],
          ),
          AppSpacing.gapMd,
        ],
        _head(context, request),
        AppSpacing.gapMd,
        for (final l in request.lines) ...[
          if (open) _EditLine(line: l, state: s) else RequestLineCard(line: l),
          AppSpacing.gapSm,
        ],
      ],
    );
  }

  /// In the asked unit, like the line.
  (String, String) _warning(LoadRequestDetail request, StockShortage warning) {
    for (final l in request.lines) {
      if (l.productId == warning.productId) {
        return (
          l.designation,
          Qty.withUnit(
            UnitConversion.fromBase(warning.after, l.factorToBase),
            l.unitCode,
          ),
        );
      }
    }
    return (warning.productId, Qty.format(warning.after));
  }

  Widget _head(BuildContext context, LoadRequestDetail r) {
    final text = Theme.of(context).textTheme;
    final truck = [?r.truck.code, r.truck.name].join(' · ');
    final who = [
      ToneLine(
        icon: Icons.local_shipping_outlined,
        text: Money.ltr(truck),
        color: context.textMain,
        style: text.titleMedium,
      ),
      AppSpacing.gapXs,
      ToneLine(
        icon: Icons.person_outline,
        text: '${r.requesterName} · ${requestTime(context, r.createdAt)}',
        color: context.textMuted,
      ),
    ];
    if (open) {
      return AppCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            ...who,
            if (r.note != null) ...[
              AppSpacing.gapSm,
              Text(
                context.tr('load_requests.note_label'),
                style: text.bodySmall?.copyWith(color: context.textMuted),
              ),
              Text(r.note!, style: text.bodyMedium),
            ],
          ],
        ),
      );
    }
    final transfer = r.transfer;
    return RequestHeadCard(
      status: r.status,
      createdAt: r.createdAt,
      handledAt: r.decidedAt ?? r.cancelledAt,
      transfer: transfer,
      reason: r.refuseReason,
      note: r.note,
      above: [...who, AppSpacing.gapMd],
      below: [
        if (transfer != null) ...[
          AppSpacing.gapMd,
          AppButton(
            key: const Key('open-transfer'),
            label: context.tr('load_requests.open_transfer'),
            icon: Icons.receipt_long_outlined,
            variant: AppButtonVariant.secondary,
            onPressed: () => context.push(
              '$basePath/requests/${r.id}/transfer/${transfer.id}',
            ),
          ),
        ],
      ],
    );
  }
}

/// A notice above the request.
class _Banner extends StatelessWidget {
  const _Banner({
    required this.icon,
    required this.title,
    this.body,
    this.lines = const [],
  });

  final IconData icon;
  final String title;
  final String? body;
  final List<String> lines;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Semantics(
      liveRegion: true,
      child: AppCard(
        color: AppColors.warning.withValues(alpha: 0.12),
        padding: const EdgeInsets.all(AppSpacing.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            ToneLine(
              icon: icon,
              text: title,
              color: toneText(context, AppColors.warning),
              style: text.titleSmall,
            ),
            if (body != null) ...[
              AppSpacing.gapXs,
              Text(body!, style: text.bodyMedium),
            ],
            for (final line in lines) ...[
              AppSpacing.gapXs,
              Text(line, style: text.bodyMedium),
            ],
          ],
        ),
      ),
    );
  }
}

/// One asked line, with the quantity to load.
class _EditLine extends StatelessWidget {
  const _EditLine({required this.line, required this.state});

  final LoadRequestDetailLine line;
  final LoadRequestDecisionState state;

  Future<void> _type(BuildContext context) async {
    final cubit = context.read<LoadRequestDecisionCubit>();
    final messenger = ScaffoldMessenger.of(context);
    final invalid = context.tr('load_requests.invalid_qty');
    final typed = await askText(
      context,
      title: line.designation,
      label: '${context.tr('load_requests.to_load')} (${line.unitCode})',
      maxLength: 12,
      keyboardType: TextInputType.numberWithOptions(
        decimal: state.decimalUnits.contains(line.unitCode),
      ),
    );
    if (typed == null) return;
    final qty = Money.parseInput(typed);
    if (qty == null || qty < Decimal.zero) {
      messenger.showSnackBar(SnackBar(content: Text(invalid)));
      return;
    }
    cubit.set(line.productId, qty);
  }

  @override
  Widget build(BuildContext context) {
    final cubit = context.read<LoadRequestDecisionCubit>();
    final text = Theme.of(context).textTheme;
    final muted = text.bodySmall?.copyWith(color: context.textMuted);
    final qty = state.quantities[line.productId] ?? line.qty;
    final enabled = !state.busy && !state.locked;
    final zero = qty == Decimal.zero;
    final over = UnitConversion.toBase(qty, line.factorToBase) > line.available;
    final short =
        state.error?.code == 'STOCK_INSUFFICIENT' &&
        state.error?.detail('productId') == line.productId;
    final was = state.changes.changed[line.productId];
    final added = state.changes.added.contains(line.productId);
    var available = UnitConversion.fromBase(line.available, line.factorToBase);
    // Never more than can really be loaded.
    if (UnitConversion.toBase(available, line.factorToBase) > line.available ||
        !state.decimalUnits.contains(line.unitCode)) {
      available = available.floor();
    }
    Widget tone(IconData icon, String words, Color color) => Padding(
      padding: const EdgeInsets.only(top: AppSpacing.xs),
      child: ToneLine(
        icon: icon,
        text: words,
        color: toneText(context, color),
        style: text.bodySmall,
      ),
    );
    return AppCard(
      key: ValueKey('line-${line.productId}'),
      color: short
          ? AppColors.error.withValues(alpha: 0.10)
          : (was != null || added)
          ? AppColors.warning.withValues(alpha: 0.12)
          : null,
      padding: const EdgeInsets.all(AppSpacing.md),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(line.designation, style: text.titleSmall),
          Text(line.reference, style: muted),
          AppSpacing.gapXs,
          Wrap(
            spacing: AppSpacing.lg,
            runSpacing: AppSpacing.xs,
            children: [
              Text(
                '${context.tr('load_requests.asked')} : '
                '${Qty.withUnit(line.qty, line.unitCode)}',
                style: text.bodyMedium,
              ),
              Text(
                '${context.tr('load_requests.available')} : '
                '${Qty.withUnit(available, line.unitCode)}',
                style: text.bodyMedium,
              ),
            ],
          ),
          if (was != null)
            tone(
              Icons.edit_outlined,
              '${context.tr('load_requests.was_changed')} '
              '${Qty.withUnit(was.qty, was.unitCode)}',
              AppColors.warning,
            ),
          if (added)
            tone(
              Icons.fiber_new_outlined,
              context.tr('load_requests.new_line'),
              AppColors.warning,
            ),
          AppSpacing.gapSm,
          Row(
            children: [
              Expanded(
                child: Text(
                  '${context.tr('load_requests.to_load')} (${line.unitCode})',
                  style: text.titleSmall,
                ),
              ),
              QtyStepper(
                label: Qty.format(qty),
                onDecrement: enabled
                    ? () => cubit.step(line.productId, -1)
                    : () {},
                onIncrement: enabled
                    ? () => cubit.step(line.productId, 1)
                    : null,
                onTapLabel: enabled ? () => _type(context) : null,
                decrementTooltip: context.tr('sale.less'),
                incrementTooltip: context.tr('sale.more'),
              ),
            ],
          ),
          if (zero)
            tone(
              Icons.block,
              context.tr('load_requests.not_loaded'),
              AppColors.warning,
            ),
          if (short)
            tone(
              Icons.error_outline,
              context.tr('transfer.short_line'),
              AppColors.error,
            ),
          if (over) ...[
            tone(
              Icons.warning_amber_rounded,
              context.tr('load_requests.over_available'),
              AppColors.warning,
            ),
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: TextButton.icon(
                style: TextButton.styleFrom(
                  minimumSize: const Size(0, AppSpacing.minTouch),
                ),
                onPressed: enabled
                    ? () => cubit.useAvailable(line.productId)
                    : null,
                icon: const Icon(Icons.south_west),
                label: Text(context.tr('load_requests.use_available')),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// Accept, refuse, or the one button that fits a failed send.
class _ActionBar extends StatelessWidget {
  const _ActionBar({required this.state});

  final LoadRequestDecisionState state;

  Future<void> _accept(BuildContext context) async {
    final cubit = context.read<LoadRequestDecisionCubit>();
    // A retry was already confirmed.
    if (!state.locked && !await _confirmAccept(context)) return;
    await cubit.accept();
  }

  Future<bool> _confirmAccept(BuildContext context) async {
    final request = state.request!;
    final loaded = state.quantities.values
        .where((q) => q > Decimal.zero)
        .length;
    final skipped = state.quantities.length - loaded;
    final truck = [?request.truck.code, request.truck.name].join(' · ');
    return await showDialog<bool>(
          context: context,
          builder: (c) => AlertDialog(
            scrollable: true,
            title: Text(c.tr('load_requests.accept_title')),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  c
                      .trCount('load_requests.accept_body', loaded)
                      .replaceAll(
                        '{truck}',
                        // The truck's name stays on one line.
                        Money.ltr(truck.replaceAll(' ', '\u00a0')),
                      ),
                ),
                if (skipped > 0) ...[
                  AppSpacing.gapSm,
                  Text(c.trCount('load_requests.accept_skipped', skipped)),
                ],
              ],
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.of(c).pop(false),
                child: Text(c.tr('common.cancel')),
              ),
              FilledButton(
                key: const Key('confirm-accept'),
                onPressed: () => Navigator.of(c).pop(true),
                child: Text(c.tr('load_requests.accept')),
              ),
            ],
          ),
        ) ??
        false;
  }

  Future<void> _refuse(BuildContext context) async {
    final cubit = context.read<LoadRequestDecisionCubit>();
    String? reason;
    if (!state.locked) {
      reason = await askText(
        context,
        title: context.tr('load_requests.refuse_title'),
        message: context.tr('load_requests.refuse_body'),
        label: context.tr('load_requests.refuse_reason'),
        minLength: 0,
        maxLength: 255,
        confirmLabel: context.tr('load_requests.refuse'),
      );
      if (reason == null) return;
    }
    await cubit.refuse(reason);
  }

  @override
  Widget build(BuildContext context) {
    final s = state;
    final cubit = context.read<LoadRequestDecisionCubit>();
    final check = s.doubt == MoneyDoubt.check;
    final error = s.error;
    final refusing = s.locked && cubit.refusing;
    final allZero = s.quantities.values.every((q) => q == Decimal.zero);
    final short = s.shortProduct;
    // The banner at the top says a change.
    final String? message = check
        ? context.tr('load_requests.check_hint')
        : short != null
        ? context.tr('load_requests.insufficient', args: {'name': short})
        : error != null && error.code != 'LOAD_REQUEST_CHANGED'
        ? [
            apiErrorText(context, error),
            if (s.locked) context.tr('load_requests.retry_safe'),
          ].join('\n')
        : null;
    Widget refuseButton(AppButtonVariant variant) => AppButton(
      key: const Key('refuse'),
      label: context.tr('load_requests.refuse'),
      icon: Icons.close,
      variant: variant,
      loading: refusing && s.busy,
      onPressed: s.canRefuse ? () => _refuse(context) : null,
    );
    return SafeArea(
      child: Container(
        padding: const EdgeInsets.symmetric(
          horizontal: AppSpacing.lg,
          vertical: AppSpacing.sm,
        ),
        decoration: BoxDecoration(
          color: Theme.of(context).scaffoldBackgroundColor,
          border: Border(top: BorderSide(color: context.fieldBorder)),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (message != null) ...[
              FormErrorBanner(message: message),
              AppSpacing.gapSm,
            ],
            if (allZero && !s.locked) ...[
              Text(
                context.tr('load_requests.all_zero'),
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodyMedium,
              ),
              AppSpacing.gapSm,
            ],
            if (check)
              AppButton(
                label: context.tr('load_requests.check'),
                icon: Icons.sync,
                loading: s.busy,
                onPressed: s.busy ? null : cubit.recheck,
              )
            else if (refusing)
              refuseButton(AppButtonVariant.primary)
            else ...[
              AppButton(
                key: const Key('accept'),
                label: context.tr('load_requests.accept'),
                icon: Icons.check,
                loading: s.busy,
                onPressed: s.canAccept ? () => _accept(context) : null,
              ),
              if (!s.locked) refuseButton(AppButtonVariant.text),
            ],
          ],
        ),
      ),
    );
  }
}
