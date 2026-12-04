import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/components/widgets/amount_text.dart';
import '../../../core/components/widgets/list_skeleton.dart';
import '../../../core/components/widgets/load_state_view.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/design/design.dart';
import '../../../core/helpers/algiers_day.dart';
import '../../../core/localization/tr.dart';
import '../../../core/map/map_list_toggle.dart';
import '../../../core/models/erp_codes.dart';
import '../../../core/paging/load_cubit.dart';
import '../../../core/router/tab_badges.dart';
import '../../../core/session/session_cubit.dart';
import '../../orders/data/models/order.dart';
import '../data/day_deliveries.dart' as day_api;
import '../data/deliveries_repository.dart';
import '../logic/delivery_groups.dart';
import 'deliveries_map.dart';
import '../../main_screen/ui/widgets/custom_bottom_navigation.dart';

/// "Livraisons": the confirmed orders put on the livreur or on the truck he
/// drives, grouped by client: today's stops first in route order, then the
/// other clients. The count goes on the tab's badge. With GEO_CHECK a
/// Liste / Carte toggle shows the same clients on a map.
class DeliveriesScreen extends StatelessWidget {
  const DeliveriesScreen({
    super.key,
    required this.tabPath,
    this.onOpenOrder,
    this.onOpenClient,
  });

  /// The tab's path, the key of its badge.
  final String tabPath;

  /// Opens an order to deliver it; the list reloads when it comes back.
  final Future<Object?> Function(BuildContext context, OrderSummary order)?
  onOpenOrder;

  /// The map sheet's "Ouvrir la fiche".
  final Future<Object?> Function(BuildContext context, String clientId)?
  onOpenClient;

  @override
  Widget build(BuildContext context) {
    final user = context.read<SessionCubit>().state.user;
    final withRoute = user?.hasFeature(Feature.tournees) ?? false;
    return BlocProvider(
      create: (_) => LoadCubit<DeliveriesBoard>(
        () => getIt<DeliveriesRepository>().board(withRoute: withRoute),
      )..load(),
      child:
          BlocListener<LoadCubit<DeliveriesBoard>, LoadState<DeliveriesBoard>>(
            listenWhen: (_, s) => s.data != null && !s.loading,
            listener: (_, s) => TabBadges.of(tabPath).value = s.data!.count,
            child: Scaffold(
              appBar: AppBar(title: Text(context.tr('delivery.title'))),
              body: _Body(
                onOpenOrder: onOpenOrder,
                onOpenClient: onOpenClient,
                withMap: user?.hasFeature(Feature.geoCheck) ?? false,
              ),
            ),
          ),
    );
  }
}

class _Body extends StatefulWidget {
  const _Body({this.onOpenOrder, this.onOpenClient, this.withMap = false});

  final Future<Object?> Function(BuildContext context, OrderSummary order)?
  onOpenOrder;
  final Future<Object?> Function(BuildContext context, String clientId)?
  onOpenClient;
  final bool withMap;

  @override
  State<_Body> createState() => _BodyState();
}

class _BodyState extends State<_Body> {
  ListOrMap _view = ListOrMap.list;
  bool _mapBuilt = false;

  Future<void> _openOrder(OrderSummary order) async {
    final cubit = context.read<LoadCubit<DeliveriesBoard>>();
    await widget.onOpenOrder!(context, order);
    await cubit.load();
  }

  Future<void> _openClient(String id) async {
    final cubit = context.read<LoadCubit<DeliveriesBoard>>();
    await widget.onOpenClient!(context, id);
    await cubit.load();
  }

  @override
  Widget build(BuildContext context) {
    final cubit = context.read<LoadCubit<DeliveriesBoard>>();
    final content =
        BlocBuilder<LoadCubit<DeliveriesBoard>, LoadState<DeliveriesBoard>>(
          builder: (context, state) => LoadStateView<DeliveriesBoard>(
            state: state,
            onRetry: cubit.load,
            skeleton: const ListSkeleton(),
            builder: (context, board) => IndexedStack(
              index: _view == ListOrMap.list ? 0 : 1,
              sizing: StackFit.expand,
              children: [
                _DeliveriesList(
                  board: board,
                  onRefresh: cubit.load,
                  onOpenOrder: widget.onOpenOrder == null ? null : _openOrder,
                ),
                if (_mapBuilt)
                  DeliveriesMap(
                    board: board,
                    onRefresh: cubit.load,
                    onOpenOrder: widget.onOpenOrder == null ? null : _openOrder,
                    onOpenClient: widget.onOpenClient == null
                        ? null
                        : _openClient,
                  )
                else
                  const SizedBox.shrink(),
              ],
            ),
          ),
        );
    if (!widget.withMap) return content;
    return Column(
      children: [
        MapListToggle(
          value: _view,
          onChanged: (v) => setState(() {
            _view = v;
            if (v == ListOrMap.map) _mapBuilt = true;
          }),
        ),
        Expanded(child: content),
      ],
    );
  }
}

class _DeliveriesList extends StatelessWidget {
  const _DeliveriesList({
    required this.board,
    required this.onRefresh,
    this.onOpenOrder,
  });

  final DeliveriesBoard board;
  final Future<void> Function() onRefresh;
  final Future<void> Function(OrderSummary order)? onOpenOrder;

  @override
  Widget build(BuildContext context) {
    final day = board.day;
    if (day != null && (day.groups.isNotEmpty || !board.isEmpty)) {
      return RefreshIndicator(
        onRefresh: onRefresh,
        child: DayDeliveriesList(
          board: board,
          day: day,
          onOpenOrder: onOpenOrder,
        ),
      );
    }
    return _byClient(context);
  }

  Widget _byClient(BuildContext context) => RefreshIndicator(
    onRefresh: onRefresh,
    child: board.isEmpty
        ? ListView(
            padding: const EdgeInsets.only(top: AppSpacing.xxl),
            children: [
              AppEmptyState(
                icon: Icons.inventory_2_outlined,
                title: context.tr('delivery.empty_title'),
                message: context.tr('delivery.empty_message'),
              ),
            ],
          )
        : ListView(
            padding: EdgeInsetsDirectional.fromSTEB(
              AppSpacing.lg,
              AppSpacing.md,
              AppSpacing.lg,
              CustomBottomNavigation.listEnd(context),
            ),
            children: [
              for (final g in board.groups) ...[
                DeliveryGroupHeader(group: g),
                for (final o in g.orders) ...[
                  DeliveryTile(
                    order: o,
                    onTap: onOpenOrder == null ? null : () => onOpenOrder!(o),
                  ),
                  AppSpacing.gapSm,
                ],
                AppSpacing.gapSm,
              ],
            ],
          ),
  );
}

/// The client of a group, with his stop number in today's tournée.
class DeliveryGroupHeader extends StatelessWidget {
  const DeliveryGroupHeader({
    super.key,
    required this.group,
    this.showStop = true,
  });

  final DeliveryGroup group;

  /// The tournée stop / "hors tournée" label (the livreur's list); the
  /// supervisor's list has no route order.
  final bool showStop;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpacing.sm),
      child: Row(
        children: [
          CircleAvatar(
            radius: 14,
            backgroundColor: group.onRoute
                ? scheme.primary.withValues(alpha: 0.12)
                : context.fieldBorder,
            child: group.onRoute
                ? Text(
                    '${group.stop}',
                    style: text.labelMedium?.copyWith(color: scheme.primary),
                  )
                : Icon(
                    Icons.storefront_outlined,
                    size: 16,
                    color: context.textMuted,
                  ),
          ),
          AppSpacing.gapSm,
          Expanded(
            child: Text(
              group.clientName,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: text.titleSmall,
            ),
          ),
          if (showStop) ...[
            AppSpacing.gapSm,
            Text(
              group.onRoute
                  ? context.tr('delivery.stop', args: {'n': group.stop!})
                  : context.tr('delivery.off_route'),
              style: text.bodySmall?.copyWith(color: context.textMuted),
            ),
          ],
        ],
      ),
    );
  }
}

/// One order to deliver: number, requested date, lines, TTC, short stock.
class DeliveryTile extends StatelessWidget {
  const DeliveryTile({super.key, required this.order, this.onTap, this.detail});

  final OrderSummary order;
  final VoidCallback? onTap;

  /// An extra line under the date (the supervisor's list: who delivers it).
  final String? detail;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final scheme = Theme.of(context).colorScheme;
    final date = order.requestedDate;
    final subtitle = [
      context.tr('delivery.line_count', args: {'count': order.lineCount}),
      date == null
          ? context.tr('order.no_date')
          : context.tr(
              'order.for_date',
              args: {'date': AlgiersDay.display(date)},
            ),
    ].join(' · ');
    return AppCard(
      onTap: onTap,
      padding: const EdgeInsets.all(AppSpacing.md),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: AppSpacing.minTouch),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    order.number ?? context.tr('order.no_number'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    textDirection: TextDirection.ltr,
                    style: text.titleSmall,
                  ),
                  const SizedBox(height: AppSpacing.xxs),
                  Text(
                    subtitle,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: text.bodySmall?.copyWith(color: context.textMuted),
                  ),
                  if (detail != null) ...[
                    const SizedBox(height: AppSpacing.xxs),
                    Text(
                      detail!,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: text.bodySmall?.copyWith(color: scheme.primary),
                    ),
                  ],
                  if (order.shortLines > 0) ...[
                    const SizedBox(height: AppSpacing.xxs),
                    Row(
                      children: [
                        Icon(
                          Icons.warning_amber_rounded,
                          size: 16,
                          color: scheme.error,
                        ),
                        const SizedBox(width: AppSpacing.xxs),
                        Flexible(
                          child: Text(
                            context.tr(
                              'delivery.short_lines',
                              args: {'count': order.shortLines},
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: text.bodySmall?.copyWith(
                              color: scheme.error,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ],
                ],
              ),
            ),
            AppSpacing.gapSm,
            AmountText(order.totalTtc, style: text.titleSmall),
            if (onTap != null)
              Icon(
                Directionality.of(context) == TextDirection.rtl
                    ? Icons.chevron_left_rounded
                    : Icons.chevron_right_rounded,
                color: context.textFaint,
              ),
          ],
        ),
      ),
    );
  }
}

/// Today's deliveries as `GET /me/deliveries` groups them (phase 40g): late
/// ones first, then one group per pré-vendeur with his clients in route
/// order, then the others and the undated ones. Each confirmed order keeps
/// its phase 39 tile (short stock, open to deliver); one delivered today
/// says so and opens nothing. Confirmed orders of another date follow under
/// "Autres commandes à livrer", grouped by client as before.
class DayDeliveriesList extends StatelessWidget {
  const DayDeliveriesList({
    super.key,
    required this.board,
    required this.day,
    this.onOpenOrder,
  });

  final DeliveriesBoard board;
  final day_api.DayDeliveries day;
  final Future<void> Function(OrderSummary order)? onOpenOrder;

  @override
  Widget build(BuildContext context) {
    final summaries = {
      for (final g in board.groups)
        for (final o in g.orders) o.id: o,
    };
    final inDay = {
      for (final g in day.groups)
        for (final o in g.orders) o.id,
    };
    final others = [
      for (final g in board.groups)
        if (g.orders.any((o) => !inDay.contains(o.id)))
          DeliveryGroup(
            clientId: g.clientId,
            clientName: g.clientName,
            stop: g.stop,
            orders: [
              for (final o in g.orders)
                if (!inDay.contains(o.id)) o,
            ],
          ),
    ];
    return ListView(
      key: const Key('deliveries-day'),
      padding: EdgeInsetsDirectional.fromSTEB(
        AppSpacing.lg,
        AppSpacing.md,
        AppSpacing.lg,
        CustomBottomNavigation.listEnd(context),
      ),
      children: [
        Text(
          context.tr(
            'delivery.day_summary',
            args: {'delivered': day.deliveredCount, 'count': day.orderCount},
          ),
          style: AppTextStyles.bodyLarge.copyWith(fontWeight: FontWeight.w600),
        ),
        for (var i = 0; i < day.groups.length; i++) ...[
          AppSpacing.gapLg,
          DeliveryDayGroupHeader(key: Key('dgroup-$i'), group: day.groups[i]),
          for (final o in day.groups[i].orders) ...[
            AppSpacing.gapSm,
            _DayOrderTile(
              key: Key('dorder-${o.id}'),
              order: o,
              summary: summaries[o.id],
              onOpenOrder: onOpenOrder,
            ),
          ],
        ],
        if (others.isNotEmpty) ...[
          AppSpacing.gapXl,
          Text(
            context.tr('delivery.others_title'),
            key: const Key('deliveries-others'),
            style: AppTextStyles.h3,
          ),
          AppSpacing.gapMd,
          for (final g in others) ...[
            DeliveryGroupHeader(group: g),
            for (final o in g.orders) ...[
              DeliveryTile(
                order: o,
                onTap: onOpenOrder == null ? null : () => onOpenOrder!(o),
              ),
              AppSpacing.gapSm,
            ],
            AppSpacing.gapSm,
          ],
        ],
      ],
    );
  }
}

/// A group of `/me/deliveries`: the pré-vendeur, "En retard" or "Sans
/// date", its count and total (the API's).
class DeliveryDayGroupHeader extends StatelessWidget {
  const DeliveryDayGroupHeader({super.key, required this.group});

  final day_api.DeliveryGroup group;

  @override
  Widget build(BuildContext context) {
    final g = group;
    final name = g.preVendeur?.fullName;
    final kind = g.late
        ? context.tr('delivery.group_late')
        : g.undated
        ? context.tr('delivery.group_undated')
        : null;
    final title = kind == null
        ? (name ?? context.tr('delivery.group_others'))
        : (name == null ? kind : '$kind · $name');
    final icon = g.late
        ? Icons.schedule
        : g.undated
        ? Icons.event_busy_outlined
        : name == null
        ? Icons.inventory_2_outlined
        : Icons.person_outline;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(
          icon,
          key: g.late ? const Key('dgroup-late') : null,
          color: g.late ? AppColors.error : context.textMain,
        ),
        AppSpacing.gapSm,
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                key: const Key('dgroup-title'),
                style: AppTextStyles.h3,
              ),
              Wrap(
                spacing: AppSpacing.sm,
                children: [
                  Text(
                    context.tr(
                      'delivery.group_count',
                      args: {'count': g.orderCount},
                    ),
                    style: AppTextStyles.body.copyWith(
                      color: context.textMuted,
                    ),
                  ),
                  AmountText(g.totalTtc, style: AppTextStyles.body),
                ],
              ),
            ],
          ),
        ),
      ],
    );
  }
}

/// An order of a group, its place in the pré-vendeur's route first.
class _DayOrderTile extends StatelessWidget {
  const _DayOrderTile({
    super.key,
    required this.order,
    this.summary,
    this.onOpenOrder,
  });

  final day_api.DeliveryOrder order;

  /// The phase 39 row of this order (confirmed, on the board); null for one
  /// delivered today.
  final OrderSummary? summary;
  final Future<void> Function(OrderSummary order)? onOpenOrder;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final o = order;
    final client = [
      o.client.name,
      if (o.client.commune != null && o.client.commune!.isNotEmpty)
        o.client.commune!,
    ].join(' · ');
    final s = summary;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: AppSpacing.md),
          child: CircleAvatar(
            radius: 16,
            backgroundColor: scheme.primary.withValues(alpha: 0.12),
            child: o.position == null
                ? Icon(Icons.more_horiz, size: 18, color: scheme.primary)
                : Text(
                    '${o.position}',
                    style: AppTextStyles.body.copyWith(
                      color: scheme.primary,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
          ),
        ),
        AppSpacing.gapSm,
        Expanded(
          child: s != null && !o.delivered
              ? DeliveryTile(
                  order: s,
                  detail: client,
                  onTap: onOpenOrder == null ? null : () => onOpenOrder!(s),
                )
              : AppCard(
                  padding: const EdgeInsets.all(AppSpacing.md),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        o.number ?? context.tr('order.no_number'),
                        textDirection: TextDirection.ltr,
                        style: AppTextStyles.body.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      Text(client, style: AppTextStyles.body),
                      if (o.delivered)
                        Row(
                          key: Key('delivered-${o.id}'),
                          children: [
                            const Icon(
                              Icons.check_circle_outline,
                              size: 18,
                              color: AppColors.success,
                            ),
                            const SizedBox(width: AppSpacing.xs),
                            Text(
                              context.tr('delivery.delivered'),
                              style: AppTextStyles.body.copyWith(
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ],
                        ),
                    ],
                  ),
                ),
        ),
      ],
    );
  }
}
