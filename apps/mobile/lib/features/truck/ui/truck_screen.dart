import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';

import '../../../core/components/widgets/amount_text.dart';
import '../../../core/components/widgets/list_skeleton.dart';
import '../../../core/components/widgets/load_state_view.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/design/design.dart';
import '../../../core/helpers/algiers_day.dart';
import '../../../core/helpers/money.dart';
import '../../../core/localization/tr.dart';
import '../../../core/models/erp_codes.dart';
import '../../../core/paging/load_cubit.dart';
import '../../../core/session/session_cubit.dart';
import '../data/models/me_day.dart';
import '../data/truck_repository.dart';
import '../logic/truck_day_cubit.dart';
import '../../load_requests/logic/my_load_requests_cubit.dart';
import '../../load_requests/ui/load_request_card.dart';
import '../../load_requests/ui/load_request_widgets.dart';
import '../../load_requests/ui/on_view.dart';
import '../../main_screen/ui/widgets/custom_bottom_navigation.dart';

/// "Mon camion" (vendeur, livreur): the loading request, the truck, the day's
/// session, the cash to hand over, what is on the truck and today's
/// chargements / déchargements. Quantities only, never a cost.
class TruckScreen extends StatelessWidget {
  const TruckScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final user = context.watch<SessionCubit>().state.user;
    final hasTournees = user?.hasFeature(Feature.tournees) ?? false;
    final canRequest =
        (user?.can(Permission.loadRequest) ?? false) &&
        (user?.hasFeature(Feature.warehouses) ?? false);
    final path = truckPathFor(user?.role);
    final card = canRequest ? LoadRequestCard(basePath: path) : null;
    final app = canRequest ? getIt<MyLoadRequestsCubit>() : null;

    final Widget body;
    if (!hasTournees) {
      final empty = AppEmptyState(
        icon: Icons.local_shipping_outlined,
        title: context.tr('today.no_tournees_title'),
        message: context.tr('truck.no_tournees'),
      );
      body = card == null
          ? empty
          : RefreshIndicator(
              onRefresh: app!.refresh,
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: _listPadding(context),
                children: [card, empty],
              ),
            );
    } else {
      body = BlocProvider(
        create: (_) => TruckDayCubit(getIt<TruckRepository>())..load(),
        child: BlocBuilder<TruckDayCubit, LoadState<MeDay>>(
          builder: (context, state) {
            final truck = context.read<TruckDayCubit>();
            final load = truck.load;
            if (card == null) {
              return LoadStateView<MeDay>(
                state: state,
                onRetry: load,
                skeleton: const ListSkeleton(rows: 5, rowHeight: 88),
                builder: (context, day) => RefreshIndicator(
                  onRefresh: load,
                  child: _TruckBody(day: day),
                ),
              );
            }
            // The card stays first, in the same list, while the day loads.
            return BlocListener<MyLoadRequestsCubit, MyLoadRequestsState>(
              bloc: app,
              listenWhen: (a, b) => b.truckVersion > a.truckVersion,
              // The cubit of the requests asks for the download itself.
              listener: (_, _) => truck.reload(),
              child: RefreshIndicator(
                onRefresh: () => Future.wait([load(), app!.refresh()]),
                child: _TruckBody(
                  day: state.data,
                  card: card,
                  placeholder: state.data != null
                      ? null
                      : LoadStateView<MeDay>(
                          state: state,
                          onRetry: load,
                          skeleton: const AppSkeleton(height: 240),
                          builder: (_, _) => const SizedBox.shrink(),
                        ),
                ),
              ),
            );
          },
        ),
      );
    }
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('truck.title'))),
      body: app == null
          ? body
          : OnView(
              shows: (location) => location == path,
              onChanged: (visible) {
                app.visible(visible);
                // Back on view: read at once.
                if (visible) app.refresh();
              },
              child: body,
            ),
    );
  }
}

EdgeInsetsGeometry _listPadding(BuildContext context) =>
    EdgeInsetsDirectional.fromSTEB(
      AppSpacing.lg,
      AppSpacing.md,
      AppSpacing.lg,
      CustomBottomNavigation.listEnd(context),
    );

/// Where a granted seller / livreur opens the chargement screens.
String? loadsPathFor(String? role) => switch (role) {
  Role.seller => '/seller/truck/loads',
  Role.livreur => '/livreur/truck/loads',
  _ => null,
};

class _TruckBody extends StatelessWidget {
  const _TruckBody({required this.day, this.card, this.placeholder});

  final MeDay? day;

  /// The loading request, first.
  final Widget? card;

  /// Shown under [card] until [day] is there.
  final Widget? placeholder;

  @override
  Widget build(BuildContext context) {
    final day = this.day;
    if (day == null) {
      return ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: _listPadding(context),
        children: [?card, ?placeholder],
      );
    }
    final text = Theme.of(context).textTheme;
    final user = context.watch<SessionCubit>().state.user;
    final canTransfer =
        (user?.can(Permission.stockTransfer) ?? false) &&
        (user?.hasFeature(Feature.warehouses) ?? false);
    final loadsPath = loadsPathFor(user?.role);
    final vehicle = day.vehicle;
    return ListView(
      padding: _listPadding(context),
      children: [
        ?card,
        AppCard(
          child: Row(
            children: [
              Icon(
                Icons.local_shipping_outlined,
                size: 32,
                color: vehicle == null
                    ? context.textFaint
                    : Theme.of(context).colorScheme.primary,
              ),
              AppSpacing.gapMd,
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      vehicle?.label ?? context.tr('today.no_truck'),
                      style: text.titleMedium,
                    ),
                    Text(
                      AlgiersDay.display(day.day),
                      style: text.bodySmall?.copyWith(color: context.textMuted),
                    ),
                    // Under the name: beside it, large text broke the truck
                    // name inside a word (M-12).
                    AppSpacing.gapXs,
                    _SessionChip(session: day.session),
                  ],
                ),
              ),
            ],
          ),
        ),
        AppSpacing.gapMd,
        _CashCard(day: day),
        AppSpacing.gapXl,
        AppSectionHeader(title: context.tr('truck.stock')),
        AppSpacing.gapSm,
        if (vehicle == null)
          Text(
            context.tr('truck.no_truck_stock'),
            style: text.bodyMedium?.copyWith(color: context.textMuted),
          )
        else if (day.stock.isEmpty)
          Text(
            context.tr('truck.empty'),
            style: text.bodyMedium?.copyWith(color: context.textMuted),
          )
        else
          AppCard(
            padding: const EdgeInsets.symmetric(
              horizontal: AppSpacing.md,
              vertical: AppSpacing.sm,
            ),
            child: Column(
              children: [
                for (final l in day.stock)
                  Padding(
                    padding: const EdgeInsets.symmetric(
                      vertical: AppSpacing.xs,
                    ),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            l.designation,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: text.bodyMedium,
                          ),
                        ),
                        AppSpacing.gapSm,
                        Text(
                          Qty.withUnit(l.qtyBase, l.unitCode),
                          style: text.titleSmall,
                        ),
                      ],
                    ),
                  ),
              ],
            ),
          ),
        AppSpacing.gapXl,
        AppSectionHeader(title: context.tr('truck.transfers')),
        AppSpacing.gapSm,
        if (day.transfers.isEmpty)
          Text(
            context.tr('truck.no_transfers'),
            style: text.bodyMedium?.copyWith(color: context.textMuted),
          )
        else
          for (final tr in day.transfers) ...[
            _TransferTile(transfer: tr),
            AppSpacing.gapSm,
          ],
        // Only with STOCK_TRANSFER granted by the owner (and the module):
        // the chargement screens of the magasinier, kept to his truck.
        if (canTransfer && loadsPath != null) ...[
          AppSpacing.gapMd,
          OutlinedButton.icon(
            key: const Key('my-truck-new-load'),
            style: OutlinedButton.styleFrom(
              minimumSize: const Size.fromHeight(AppSpacing.minTouch),
            ),
            onPressed: () async {
              final query = vehicle == null ? '' : '?truck=${vehicle.id}';
              await context.push('$loadsPath/new$query');
              if (context.mounted) {
                await context.read<LoadCubit<MeDay>>().load();
              }
            },
            icon: const Icon(Icons.move_to_inbox_outlined),
            label: Text(context.tr('transfer.new_load')),
          ),
          TextButton.icon(
            key: const Key('my-truck-loads'),
            style: TextButton.styleFrom(
              minimumSize: const Size.fromHeight(AppSpacing.minTouch),
            ),
            onPressed: () => context.push(
              vehicle == null ? loadsPath : '$loadsPath?truck=${vehicle.id}',
            ),
            icon: const Icon(Icons.list_alt_rounded),
            label: Text(context.tr('truck.all_loads')),
          ),
        ],
      ],
    );
  }
}

class _SessionChip extends StatelessWidget {
  const _SessionChip({this.session});

  final DaySession? session;

  @override
  Widget build(BuildContext context) {
    final s = session;
    final (key, color) = s == null
        ? ('truck.session_none', AppColors.textTertiary)
        : s.isOpen
        ? ('truck.session_open', AppColors.success)
        : ('truck.session_closed', AppColors.info);
    return Container(
      padding: const EdgeInsets.symmetric(
        horizontal: AppSpacing.sm + 2,
        vertical: AppSpacing.xs,
      ),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.14),
        borderRadius: AppRadius.pillAll,
      ),
      child: Text(
        context.tr(key),
        style: AppTextStyles.caption.copyWith(
          color: context.isDarkMode
              ? color
              : Color.lerp(color, AppColors.ink, 0.35),
          fontWeight: FontWeight.w700,
        ),
      ),
    );
  }
}

/// The cash the user must hand over (espèces only), and the écart once the
/// day is closed.
class _CashCard extends StatelessWidget {
  const _CashCard({required this.day});

  final MeDay day;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final s = day.session;
    Widget row(String key, Widget value, {TextStyle? style}) => Padding(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.xxs),
      child: Row(
        children: [
          Expanded(
            child: Text(context.tr(key), style: style ?? text.bodyMedium),
          ),
          value,
        ],
      ),
    );
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            context.tr('truck.expected_cash'),
            style: text.labelLarge?.copyWith(color: context.textMuted),
          ),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: AlignmentDirectional.centerStart,
            child: AmountText(day.expected.total, style: text.headlineMedium),
          ),
          AppSpacing.gapSm,
          row(
            // A livreur's cash comes from the BLs of his deliveries.
            context.read<SessionCubit>().state.user?.role == Role.livreur
                ? 'truck.from_deliveries'
                : 'truck.from_sales',
            AmountText(day.expected.fromSales, style: text.bodyMedium),
          ),
          row(
            'truck.from_versements',
            AmountText(day.expected.fromVersements, style: text.bodyMedium),
          ),
          if (s != null && !s.isOpen) ...[
            const Divider(),
            if (s.handedCash != null)
              row(
                'truck.handed',
                AmountText(s.handedCash!, style: text.bodyMedium),
              ),
            if (s.ecart != null)
              row(
                'truck.ecart',
                AmountText(
                  s.ecart!,
                  style: text.titleSmall?.copyWith(
                    color: s.ecart! < Decimal.zero
                        ? AppColors.error
                        : context.textMain,
                  ),
                ),
              ),
          ],
          AppSpacing.gapXs,
          Text(
            context.tr('truck.cash_note'),
            style: AppTextStyles.caption.copyWith(color: context.textMuted),
          ),
        ],
      ),
    );
  }
}

class _TransferTile extends StatelessWidget {
  const _TransferTile({required this.transfer});

  final DayTransfer transfer;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final t = transfer;
    return AppCard(
      padding: EdgeInsets.zero,
      child: Theme(
        data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
        child: ExpansionTile(
          leading: Icon(
            t.isLoad ? Icons.move_to_inbox_outlined : Icons.outbox_outlined,
            color: t.isLoad ? AppColors.success : AppColors.info,
          ),
          title: Text(
            context.tr(t.isLoad ? 'truck.load' : 'truck.unload'),
            style: text.titleSmall,
          ),
          subtitle: Text(
            [
              t.number ?? '—',
              AlgiersDay.time(t.validatedAt),
              context.trCount('truck.line_count', t.lines.length),
            ].join(' · '),
            style: text.bodySmall?.copyWith(color: context.textMuted),
          ),
          childrenPadding: const EdgeInsets.fromLTRB(
            AppSpacing.lg,
            0,
            AppSpacing.lg,
            AppSpacing.md,
          ),
          children: [
            for (final l in t.lines)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: AppSpacing.xxs),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(l.designation, style: text.bodyMedium),
                    ),
                    Text(
                      Qty.withUnit(l.qty, l.unitCode),
                      style: text.titleSmall,
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}
