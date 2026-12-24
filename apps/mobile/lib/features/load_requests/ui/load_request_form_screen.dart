import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/components/widgets/list_skeleton.dart';
import '../../../core/design/design.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/helpers/money.dart';
import '../../../core/localization/tr.dart';
import '../../../core/models/product_unit.dart';
import '../../../core/network/error_messages.dart';
import '../../../core/network/money_action.dart';
import '../../auth/ui/widgets/form_error_banner.dart';
import '../../catalog/data/models/product.dart';
import '../../catalog/ui/product_picker_screen.dart';
import '../../sales/ui/widgets/qty_stepper.dart';
import '../data/load_request_pick_source.dart';
import '../data/load_requests_repository.dart';
import '../logic/load_request_form_cubit.dart';
import '../logic/my_load_requests_cubit.dart';
import 'load_request_widgets.dart';
import 'load_requests_screen.dart';

/// A new request, or the pending one being edited ([edit]).
class LoadRequestFormScreen extends StatelessWidget {
  const LoadRequestFormScreen({super.key, this.edit = false});

  final bool edit;

  @override
  Widget build(BuildContext context) {
    if (!edit) return const _Provided();
    return _Editing();
  }
}

/// Waits for the pending request, then keeps the form on it whatever the
/// server says afterwards.
class _Editing extends StatefulWidget {
  @override
  State<_Editing> createState() => _EditingState();
}

class _EditingState extends State<_Editing> {
  Widget? _form;

  @override
  Widget build(BuildContext context) {
    final form = _form;
    if (form != null) return form;
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('load_requests.edit_title'))),
      body: MineView(
        builder: (context, mine) {
          final pending = mine.pending;
          if (pending == null) {
            return MessageBody(
              icon: Icons.task_alt,
              text: context.tr('load_requests.handled'),
              actionLabel: context.tr('load_requests.back_truck'),
              onAction: () => Navigator.of(context).pop(),
            );
          }
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (!mounted || _form != null) return;
            setState(
              () => _form = _Provided(
                cubit: () => LoadRequestFormCubit(
                  getIt<LoadRequestsRepository>(),
                  getIt<MyLoadRequestsCubit>(),
                  editing: pending,
                )..load(),
              ),
            );
          });
          return const ListSkeleton(rows: 4, rowHeight: 72);
        },
      ),
    );
  }
}

class _Provided extends StatelessWidget {
  const _Provided({this.cubit});

  final LoadRequestFormCubit Function()? cubit;

  @override
  Widget build(BuildContext context) => BlocProvider(
    create: (_) =>
        cubit?.call() ??
        LoadRequestFormCubit(
          getIt<LoadRequestsRepository>(),
          getIt<MyLoadRequestsCubit>(),
        ),
    child: const _FormView(),
  );
}

class _FormView extends StatelessWidget {
  const _FormView();

  @override
  Widget build(BuildContext context) {
    return BlocConsumer<LoadRequestFormCubit, LoadRequestFormState>(
      listenWhen: (a, b) => a.saved == null && b.saved != null,
      listener: (context, s) {
        final edit = context.read<LoadRequestFormCubit>().isEdit;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              context.tr(edit ? 'load_requests.saved' : 'load_requests.sent'),
            ),
          ),
        );
        Navigator.of(context).pop();
      },
      builder: (context, s) {
        final cubit = context.read<LoadRequestFormCubit>();
        return PopScope(
          canPop: !cubit.dirty || _handled(s),
          onPopInvokedWithResult: (didPop, _) async {
            if (didPop) return;
            if (await _confirmLeave(context) && context.mounted) {
              Navigator.of(context).pop();
            }
          },
          child: Scaffold(
            appBar: AppBar(
              title: Text(
                context.tr(
                  cubit.isEdit
                      ? 'load_requests.edit_title'
                      : 'load_requests.title',
                ),
              ),
            ),
            body: s.loadError != null
                ? AppErrorState(
                    title: context.tr('common.load_failed'),
                    message: apiErrorText(context, s.loadError!),
                    retryLabel: context.tr('common.retry'),
                    onRetry: cubit.load,
                  )
                : _Body(state: s),
            bottomNavigationBar: s.loadError != null
                ? null
                : _ActionBar(state: s),
          ),
        );
      },
    );
  }
}

/// Someone handled it: nothing left to save.
bool _handled(LoadRequestFormState s) =>
    s.error?.code == 'LOAD_REQUEST_NOT_PENDING' ||
    (s.conflict && s.serverItem == null);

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
  const _Body({required this.state});

  final LoadRequestFormState state;

  @override
  Widget build(BuildContext context) {
    final s = state;
    final cubit = context.read<LoadRequestFormCubit>();
    final text = Theme.of(context).textTheme;
    final mine = getIt<MyLoadRequestsCubit>().state.mine;
    final truck = mine?.vehicle;
    final depot = mine?.warehouse;
    final enabled = !s.busy && !s.locked && !s.loading;
    return ListView(
      padding: const EdgeInsets.all(AppSpacing.lg),
      children: [
        if (truck != null)
          AppCard(
            padding: const EdgeInsets.all(AppSpacing.md),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                ToneLine(
                  icon: Icons.local_shipping_outlined,
                  text: Money.ltr([?truck.code, truck.name].join(' · ')),
                  color: context.textMain,
                ),
                if (depot != null) ...[
                  AppSpacing.gapXs,
                  ToneLine(
                    icon: Icons.warehouse_outlined,
                    text: depot.name,
                    color: context.textMuted,
                  ),
                ],
              ],
            ),
          ),
        AppSpacing.gapMd,
        OutlinedButton.icon(
          key: const Key('load-request-add'),
          style: OutlinedButton.styleFrom(
            minimumSize: const Size.fromHeight(AppSpacing.minTouch),
          ),
          onPressed: enabled ? () => _openPicker(context) : null,
          icon: const Icon(Icons.add),
          label: Text(context.tr('transfer.add_products')),
        ),
        AppSpacing.gapSm,
        if (s.lines.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: AppSpacing.md),
            child: Text(
              context.tr('load_requests.no_lines'),
              textAlign: TextAlign.center,
              style: text.bodyMedium?.copyWith(color: context.textMuted),
            ),
          )
        else
          Padding(
            padding: const EdgeInsets.only(bottom: AppSpacing.sm),
            child: Text(
              context.trCount('truck.line_count', s.lines.length),
              style: text.titleSmall,
            ),
          ),
        for (final l in s.lines)
          Padding(
            padding: const EdgeInsets.only(bottom: AppSpacing.sm),
            child: _LineTile(
              line: l,
              enabled: enabled,
              loading: s.loading,
              onTap: () => _editLine(context, l),
              onStep: (by) => cubit.step(l.productId, by),
              onRemove: () => cubit.remove(l.productId),
            ),
          ),
        AppSpacing.gapSm,
        TextFormField(
          key: ValueKey(cubit.editingVersion),
          initialValue: s.note,
          maxLength: 255,
          enabled: !s.busy && !s.locked,
          decoration: InputDecoration(
            labelText: context.tr('load_requests.note'),
          ),
          onChanged: cubit.setNote,
        ),
      ],
    );
  }

  Future<void> _openPicker(BuildContext context) {
    final cubit = context.read<LoadRequestFormCubit>();
    final source = LoadRequestPickSource(getIt<LoadRequestsRepository>());
    return Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => ProductPickerScreen(
          source: source,
          stockLabelKey: 'load_requests.at_depot',
          target: RequestPickTarget(cubit, source),
        ),
      ),
    );
  }

  Future<void> _editLine(BuildContext context, RequestLine line) async {
    final cubit = context.read<LoadRequestFormCubit>();
    final picked = await showModalBottomSheet<(ProductUnit, Decimal)>(
      context: context,
      useRootNavigator: true,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => AddProductSheet(
        product: line.product!,
        initialUnit: line.unit,
        initialQty: line.qty,
        leftBase: line.available,
        stockLabelKey: 'load_requests.at_depot',
        actionLabelKey: 'transfer.set_line',
        actionIcon: Icons.check,
      ),
    );
    if (picked != null) cubit.set(line.productId, picked.$1, picked.$2);
  }
}

/// The picker's target: lines of the request being typed.
class RequestPickTarget implements PickTarget {
  RequestPickTarget(this.cubit, this.source);

  final LoadRequestFormCubit cubit;
  final LoadRequestPickSource source;

  /// The picker shows what the dépôt has, not what is left after the request.
  @override
  Decimal takenBase(String productId) => Decimal.zero;

  @override
  void add(Product product, ProductUnit unit, Decimal qty) =>
      cubit.add(product, unit, qty, available: source.availableOf(product.id));

  @override
  String get addLabelKey => 'transfer.add_line';

  @override
  bool get allowsZero => false;

  @override
  Widget bottomBar(BuildContext context, VoidCallback done) =>
      BlocBuilder<LoadRequestFormCubit, LoadRequestFormState>(
        bloc: cubit,
        builder: (context, s) => Padding(
          padding: const EdgeInsets.symmetric(
            horizontal: AppSpacing.lg,
            vertical: AppSpacing.sm,
          ),
          child: AppButton(
            label: context.trCount('transfer.back_to_form', s.lines.length),
            icon: Icons.checklist_rtl,
            onPressed: done,
          ),
        ),
      );
}

class _LineTile extends StatelessWidget {
  const _LineTile({
    required this.line,
    required this.enabled,
    required this.loading,
    required this.onTap,
    required this.onStep,
    required this.onRemove,
  });

  final RequestLine line;
  final bool enabled;
  final bool loading;
  final VoidCallback onTap;
  final void Function(int by) onStep;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final muted = text.bodySmall?.copyWith(color: context.textMuted);
    final l = line;
    final unit = l.unit;
    final product = l.product;
    final editable = enabled && product != null;
    return AppCard(
      onTap: editable ? onTap : null,
      color: l.missing ? AppColors.error.withValues(alpha: 0.08) : null,
      padding: const EdgeInsetsDirectional.fromSTEB(
        AppSpacing.md,
        AppSpacing.sm,
        AppSpacing.xs,
        AppSpacing.sm,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  l.designation,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: text.titleSmall,
                ),
              ),
              IconButton(
                tooltip: context.tr('transfer.remove_line'),
                onPressed: enabled ? onRemove : null,
                icon: const Icon(Icons.delete_outline),
              ),
            ],
          ),
          if (unit == null)
            Text(Qty.withUnit(l.qty, l.unitCode), style: muted)
          else
            Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(unit.label, style: text.bodyMedium),
                      if (unit.factorToBase != Decimal.one)
                        Text(
                          Qty.withUnit(
                            l.qtyBase,
                            product?.baseUnit?.unitCode ?? '',
                          ),
                          style: muted,
                        ),
                    ],
                  ),
                ),
                QtyStepper(
                  label: Qty.format(l.qty),
                  onDecrement: editable ? () => onStep(-1) : () {},
                  onIncrement: editable ? () => onStep(1) : null,
                  onTapLabel: editable ? onTap : null,
                  decrementTooltip: context.tr('sale.less'),
                  incrementTooltip: context.tr('sale.more'),
                ),
                AppSpacing.gapSm,
              ],
            ),
          if (l.available != null && product != null) ...[
            AppSpacing.gapXs,
            StockLabel(
              leftBase: l.available!,
              product: product,
              labelKey: 'load_requests.at_depot',
            ),
          ],
          if (l.overStock) ...[
            AppSpacing.gapXs,
            ToneLine(
              icon: Icons.warning_amber_rounded,
              text: context.tr('load_requests.over'),
              color: toneText(context, AppColors.warning),
              style: text.bodySmall,
            ),
          ],
          if (l.missing && !loading) ...[
            AppSpacing.gapXs,
            ToneLine(
              icon: Icons.error_outline,
              text: context.tr('load_requests.missing'),
              color: toneText(context, AppColors.error),
              style: text.bodySmall,
            ),
          ],
        ],
      ),
    );
  }
}

/// What went wrong, and the one button that fits the state.
class _ActionBar extends StatelessWidget {
  const _ActionBar({required this.state});

  final LoadRequestFormState state;

  @override
  Widget build(BuildContext context) {
    final s = state;
    final cubit = context.read<LoadRequestFormCubit>();
    final code = s.error?.code;
    final handled = _handled(s);
    final open = code == 'LOAD_REQUEST_ALREADY_OPEN';
    final check = s.doubt == MoneyDoubt.check;
    final String? message = handled
        ? context.tr('load_requests.handled')
        : s.conflict
        ? context.tr('load_requests.conflict')
        : check
        ? context.tr('load_requests.check_hint')
        : s.error == null
        ? null
        : [
            apiErrorText(context, s.error!),
            if (s.locked) context.tr('load_requests.retry_safe'),
          ].join('\n');

    final Widget button;
    if (handled) {
      button = AppButton(
        label: context.tr('load_requests.back_truck'),
        icon: Icons.local_shipping_outlined,
        onPressed: () => Navigator.of(context).pop(),
      );
    } else if (s.conflict) {
      button = AppButton(
        label: context.tr('load_requests.see_new'),
        icon: Icons.visibility_outlined,
        onPressed: cubit.takeServerVersion,
      );
    } else if (open && s.serverItem != null) {
      button = AppButton(
        label: context.tr('load_requests.open_pending'),
        icon: Icons.hourglass_top_rounded,
        onPressed: cubit.takeServerVersion,
      );
    } else if (check) {
      button = AppButton(
        label: context.tr('load_requests.check'),
        icon: Icons.sync,
        loading: s.busy,
        onPressed: s.busy ? null : cubit.recheck,
      );
    } else {
      button = AppButton(
        key: const Key('load-request-send'),
        label: context.tr(
          cubit.isEdit ? 'load_requests.save' : 'load_requests.send',
        ),
        icon: cubit.isEdit ? Icons.check : Icons.send_outlined,
        loading: s.busy,
        onPressed: s.canSend ? cubit.send : null,
      );
    }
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
          children: [
            if (message != null) ...[
              FormErrorBanner(message: message),
              AppSpacing.gapSm,
            ],
            button,
          ],
        ),
      ),
    );
  }
}
