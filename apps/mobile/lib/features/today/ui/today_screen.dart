import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/components/widgets/amount_text.dart';
import '../../../core/components/widgets/list_skeleton.dart';
import '../../../core/components/widgets/load_state_view.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/design/design.dart';
import '../../../core/localization/tr.dart';
import '../../../core/map/map_list_toggle.dart';
import '../../../core/models/erp_codes.dart';
import '../../../core/paging/load_cubit.dart';
import '../../../core/session/session_cubit.dart';
import '../data/models/today.dart';
import '../data/field_home_repository.dart';
import '../logic/field_home.dart';
import '../logic/field_home_cubit.dart';
import 'field_home_widgets.dart';
import 'today_map.dart';
import '../../main_screen/ui/widgets/custom_bottom_navigation.dart';

/// "Aujourd'hui": the seller's truck and today's stops in route order, with
/// each client's balance and whether he was visited. Tapping a stop opens the
/// client ([onOpenClient]). With GEO_CHECK a Liste / Carte toggle shows the
/// same day on a map.
class TodayScreen extends StatelessWidget {
  const TodayScreen({
    super.key,
    this.onOpenClient,
    this.onOpenClients,
    this.onOpenClientId,
  });

  /// Opens the client of a stop; the day reloads when it comes back.
  final Future<Object?> Function(BuildContext context, TodayStop stop)?
  onOpenClient;

  /// Opens a client of the map's "Clients" layer (not a stop of today).
  final Future<Object?> Function(BuildContext context, String clientId)?
  onOpenClientId;

  /// Without TOURNEES there is no tournée: the empty state points here.
  final VoidCallback? onOpenClients;

  @override
  Widget build(BuildContext context) {
    final user = context.watch<SessionCubit>().state.user;
    final hasTournees = user?.hasFeature(Feature.tournees) ?? false;
    final withMonth = user?.hasFeature(Feature.distributionStats) ?? false;
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('today.title'))),
      body: hasTournees
          ? BlocProvider<LoadCubit<FieldHome>>(
              create: (_) => FieldHomeCubit(
                getIt<FieldHomeRepository>(),
                withMonth: withMonth,
              )..load(),
              child: _TodayBody(
                onOpenClient: onOpenClient,
                onOpenClientId: onOpenClientId,
                withMap: user?.hasFeature(Feature.geoCheck) ?? false,
                prevendeur: user?.role == Role.prevendeur,
              ),
            )
          : AppEmptyState(
              icon: Icons.route_outlined,
              title: context.tr('today.no_tournees_title'),
              message: context.tr('today.no_tournees_message'),
              actionLabel: context.tr('today.open_clients'),
              onAction: onOpenClients,
            ),
    );
  }
}

class _TodayBody extends StatefulWidget {
  const _TodayBody({
    this.onOpenClient,
    this.onOpenClientId,
    this.withMap = false,
    this.prevendeur = false,
  });

  final Future<Object?> Function(BuildContext context, TodayStop stop)?
  onOpenClient;
  final Future<Object?> Function(BuildContext context, String clientId)?
  onOpenClientId;

  /// GEO_CHECK: the Liste / Carte toggle shows (today only).
  final bool withMap;

  /// No truck, commandes instead of Nb BL.
  final bool prevendeur;

  @override
  State<_TodayBody> createState() => _TodayBodyState();
}

class _TodayBodyState extends State<_TodayBody> {
  ListOrMap _view = ListOrMap.list;

  /// The map is built the first time it is shown, then kept (as the list).
  bool _mapBuilt = false;

  /// The date picked on the strip; null = the API's today.
  String? _picked;

  /// Other dates' stops already read (perf P4); cleared on pull to refresh.
  final _stops = DayStopsCache();

  Future<void> _refresh() {
    _stops.clear();
    return context.read<LoadCubit<FieldHome>>().load();
  }

  Future<void> _openStop(TodayStop stop) async {
    final open = widget.onOpenClient;
    if (open == null) return;
    final cubit = context.read<LoadCubit<FieldHome>>() as FieldHomeCubit;
    await open(context, stop);
    await cubit.afterVisit();
  }

  Future<void> _openClient(String id) async {
    final open = widget.onOpenClientId;
    if (open == null) return;
    final cubit = context.read<LoadCubit<FieldHome>>() as FieldHomeCubit;
    await open(context, id);
    await cubit.afterVisit();
  }

  @override
  Widget build(BuildContext context) {
    return BlocBuilder<LoadCubit<FieldHome>, LoadState<FieldHome>>(
      builder: (context, state) => LoadStateView<FieldHome>(
        state: state,
        onRetry: _refresh,
        skeleton: const ListSkeleton(),
        builder: (context, home) {
          final selected = _picked ?? home.day;
          final strip = stripDays(home.day, home.days);
          final isToday = selected == home.day;
          final Widget content;
          if (isToday) {
            content = IndexedStack(
              index: _view == ListOrMap.list ? 0 : 1,
              sizing: StackFit.expand,
              children: [
                _TodayList(
                  home: home,
                  prevendeur: widget.prevendeur,
                  onRefresh: _refresh,
                  onOpenStop: widget.onOpenClient == null ? null : _openStop,
                ),
                if (_mapBuilt)
                  TodayMap(
                    today: home.today,
                    onRefresh: _refresh,
                    onOpenStop: widget.onOpenClient == null ? null : _openStop,
                    onOpenClient: widget.onOpenClientId == null
                        ? null
                        : _openClient,
                  )
                else
                  const SizedBox.shrink(),
              ],
            );
          } else {
            content = DayStopsView(
              key: ValueKey(selected),
              strip: strip.firstWhere((d) => d.date == selected),
              cache: _stops,
              onOpenClient: widget.onOpenClientId == null ? null : _openClient,
            );
          }
          return Column(
            children: [
              DateStripBar(
                days: strip,
                selected: selected,
                onPick: (d) => setState(() => _picked = d),
              ),
              if (isToday && widget.withMap)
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
        },
      ),
    );
  }
}

class _TodayList extends StatelessWidget {
  const _TodayList({
    required this.home,
    required this.prevendeur,
    required this.onRefresh,
    this.onOpenStop,
  });

  final FieldHome home;
  final bool prevendeur;
  final Future<void> Function() onRefresh;
  final Future<void> Function(TodayStop stop)? onOpenStop;

  @override
  Widget build(BuildContext context) {
    final today = home.today;
    final month = home.month;
    return RefreshIndicator(
      onRefresh: onRefresh,
      child: ListView(
        key: const Key('home-list'),
        padding: EdgeInsetsDirectional.fromSTEB(
          AppSpacing.lg,
          AppSpacing.sm,
          AppSpacing.lg,
          CustomBottomNavigation.listEnd(context),
        ),
        children: [
          TodayHeader(today: today, showTruck: !prevendeur),
          if (home.daysFailed) ...[
            AppSpacing.gapMd,
            SectionFailed(onRetry: onRefresh),
          ],
          if (month != null) ...[
            AppSpacing.gapMd,
            MonthCard(
              month: month,
              prevendeur: prevendeur,
              todayRoute: home.todayRoute,
            ),
            if (month.products.isNotEmpty) ...[
              AppSpacing.gapMd,
              ProductsCard(products: month.products),
            ],
            if (home.monthAt != null) ...[
              AppSpacing.gapSm,
              MonthUpdatedAt(at: home.monthAt!),
            ],
          ] else if (home.monthFailed) ...[
            AppSpacing.gapMd,
            SectionFailed(onRetry: onRefresh),
          ],
          AppSpacing.gapLg,
          if (today.stops.isEmpty)
            Padding(
              padding: const EdgeInsets.only(top: AppSpacing.xl),
              child: AppEmptyState(
                icon: Icons.event_available_outlined,
                title: context.tr('today.no_stops_title'),
                message: context.tr('today.no_stops_message'),
              ),
            )
          else ...[
            Text(context.tr('home.stops_title'), style: AppTextStyles.h3),
            AppSpacing.gapSm,
            for (var i = 0; i < today.stops.length; i++) ...[
              StopTile(
                index: i + 1,
                stop: today.stops[i],
                onTap: onOpenStop == null
                    ? null
                    : () => onOpenStop!(today.stops[i]),
              ),
              AppSpacing.gapSm,
            ],
          ],
        ],
      ),
    );
  }
}

/// Today's route: the truck (vendeur only: a pré-vendeur has none), the
/// route names, their canal, the communes of today's stops and the visits
/// done of planned, all from `/me/today`.
class TodayHeader extends StatelessWidget {
  const TodayHeader({super.key, required this.today, this.showTruck = true});

  final Today today;
  final bool showTruck;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final vehicle = today.vehicle;
    final progress = today.planned == 0 ? 0.0 : today.visited / today.planned;
    final canals = today.canals;
    final communes = today.communes;
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (showTruck) ...[
            Row(
              key: const Key('today-truck'),
              children: [
                Icon(
                  Icons.local_shipping_outlined,
                  color: vehicle == null ? context.textFaint : scheme.primary,
                ),
                AppSpacing.gapSm,
                Expanded(
                  child: Text(
                    vehicle?.label ?? context.tr('today.no_truck'),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppTextStyles.bodyLarge.copyWith(
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
              ],
            ),
            AppSpacing.gapSm,
          ],
          if (today.routes.isNotEmpty) ...[
            Row(
              children: [
                Icon(Icons.route_outlined, color: context.textMain),
                AppSpacing.gapSm,
                Expanded(
                  child: Text(
                    today.routes.map((r) => r.name).join(' · '),
                    style: AppTextStyles.h3,
                  ),
                ),
              ],
            ),
            if (canals.isNotEmpty)
              _InfoLine(
                label: context.tr('home.canal'),
                value: canals.join(' · '),
              ),
            if (communes.isNotEmpty)
              _InfoLine(
                label: context.tr('home.communes'),
                value: communes.join(' · '),
              ),
          ],
          AppSpacing.gapMd,
          Text(
            context.tr(
              'today.progress',
              args: {'visited': today.visited, 'planned': today.planned},
            ),
            key: const Key('home-visits'),
            style: AppTextStyles.bodyLarge.copyWith(
              fontWeight: FontWeight.w600,
            ),
          ),
          AppSpacing.gapSm,
          ClipRRect(
            borderRadius: AppRadius.pillAll,
            child: LinearProgressIndicator(
              value: progress,
              minHeight: 8,
              backgroundColor: context.fieldBorder,
            ),
          ),
        ],
      ),
    );
  }
}

class _InfoLine extends StatelessWidget {
  const _InfoLine({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: AppSpacing.xs),
    child: Text.rich(
      TextSpan(
        children: [
          TextSpan(
            text: context.tr('home.label_value', args: {'label': label}),
            style: TextStyle(color: context.textMuted),
          ),
          TextSpan(
            text: value,
            style: const TextStyle(fontWeight: FontWeight.w600),
          ),
        ],
      ),
      style: AppTextStyles.body,
    ),
  );
}

/// One stop: order number, client, commune, balance, visited mark.
class StopTile extends StatelessWidget {
  const StopTile({
    super.key,
    required this.index,
    required this.stop,
    this.onTap,
  });

  final int index;
  final TodayStop stop;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final scheme = Theme.of(context).colorScheme;
    final client = stop.client;
    final subtitle = [
      client.code,
      if (client.commune != null && client.commune!.isNotEmpty) client.commune!,
    ].join(' · ');
    return AppCard(
      onTap: onTap,
      padding: const EdgeInsets.symmetric(
        horizontal: AppSpacing.md,
        vertical: AppSpacing.md,
      ),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: AppSpacing.minTouch),
        child: LayoutBuilder(
          builder: (context, box) => Row(
            children: [
              CircleAvatar(
                radius: 16,
                backgroundColor: stop.visitedToday
                    ? AppColors.success
                    : scheme.primary.withValues(alpha: 0.12),
                child: stop.visitedToday
                    ? Icon(
                        Icons.check_rounded,
                        size: 18,
                        color: AppColors.white,
                        semanticLabel: context.tr('today.visited'),
                      )
                    : Text(
                        '$index',
                        style: text.labelLarge?.copyWith(color: scheme.primary),
                      ),
              ),
              AppSpacing.gapMd,
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      client.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: text.titleSmall,
                    ),
                    const SizedBox(height: AppSpacing.xxs),
                    Text(
                      subtitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: text.bodySmall?.copyWith(color: context.textMuted),
                    ),
                  ],
                ),
              ),
              AppSpacing.gapSm,
              // A very large balance (12 digits) scales down to fit, whole,
              // as the KPI card does; the name keeps the rest of the row.
              ConstrainedBox(
                constraints: BoxConstraints(maxWidth: box.maxWidth * 0.45),
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: AlignmentDirectional.centerEnd,
                  child: AmountText(
                    stop.balance,
                    colorBySign: true,
                    style: text.titleSmall,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
