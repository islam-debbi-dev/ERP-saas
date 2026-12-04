import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/components/widgets/kpi_card.dart';
import '../../../core/components/widgets/list_skeleton.dart';
import '../../../core/components/widgets/load_state_view.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/design/design.dart';
import '../../../core/helpers/algiers_day.dart';
import '../../../core/localization/tr.dart';
import '../../../core/paging/load_cubit.dart';
import '../../main_screen/ui/widgets/custom_bottom_navigation.dart';
import '../../routes/data/route_days.dart';
import '../../stats/data/stats_models.dart';
import '../../stats/data/stats_repository.dart';
import '../../today/logic/field_home.dart';
import '../../today/ui/field_home_widgets.dart';
import '../data/leads_repository.dart';
import '../logic/lead_logic.dart';
import 'lead_widgets.dart';

/// A member's page for his superviseur or chef de zone (phase 40g):
/// "Chiffres" (`GET /stats/members/:id`: his KPI cards with their states,
/// then the table per product) and "Tournées" (`GET /users/:id/routes`: the
/// date strip of the field home, each day's stops with their chips, read
/// only). The app bar's back arrow returns to the screen that opened it.
class MemberScreen extends StatelessWidget {
  const MemberScreen({super.key, required this.userId, this.period});

  final String userId;

  /// `YYYY-MM` of the home that opened it; the current month when null.
  final String? period;

  @override
  Widget build(BuildContext context) {
    final month = period ?? LeadMonth.of(AlgiersDay.of());
    return BlocProvider(
      create: (_) => LoadCubit<MemberStats>(
        () => getIt<StatsRepository>().member(userId, month),
      )..load(),
      child: DefaultTabController(
        length: 2,
        child: BlocBuilder<LoadCubit<MemberStats>, LoadState<MemberStats>>(
          builder: (context, state) {
            final cubit = context.read<LoadCubit<MemberStats>>();
            final data = state.data;
            return Scaffold(
              appBar: AppBar(
                title: Text(
                  data?.member.fullName ?? context.tr('lead.member_title'),
                ),
                bottom: TabBar(
                  labelStyle: AppTextStyles.bodyLarge.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                  unselectedLabelStyle: AppTextStyles.bodyLarge,
                  tabs: [
                    Tab(
                      key: const Key('member-tab-figures'),
                      text: context.tr('lead.tab_figures'),
                    ),
                    Tab(
                      key: const Key('member-tab-routes'),
                      text: context.tr('lead.tab_routes'),
                    ),
                  ],
                ),
              ),
              body: TabBarView(
                children: [
                  LoadStateView<MemberStats>(
                    state: state,
                    onRetry: cubit.load,
                    skeleton: const ListSkeleton(),
                    builder: (context, m) => RefreshIndicator(
                      onRefresh: cubit.load,
                      child: _Figures(stats: m),
                    ),
                  ),
                  _MemberRoutes(
                    userId: userId,
                    // The API's day once the figures are in; the phone's
                    // Algiers day until then.
                    today: data?.calendar.today ?? AlgiersDay.of(),
                  ),
                ],
              ),
            );
          },
        ),
      ),
    );
  }
}

class _Figures extends StatelessWidget {
  const _Figures({required this.stats});

  final MemberStats stats;

  @override
  Widget build(BuildContext context) {
    final s = stats;
    return ListView(
      key: const Key('member-figures'),
      padding: EdgeInsetsDirectional.fromSTEB(
        AppSpacing.lg,
        AppSpacing.md,
        AppSpacing.lg,
        CustomBottomNavigation.listEnd(context),
      ),
      children: [
        Text(
          [
            if (s.member.role != null) context.tr('roles.${s.member.role}'),
            MonthPickerBar.label(context, s.period),
          ].join(' · '),
          style: AppTextStyles.bodyLarge.copyWith(color: context.textMuted),
        ),
        if (!s.targetsAvailable) ...[
          AppSpacing.gapMd,
          LeadNote(
            text: context.tr('lead.no_targets'),
            icon: Icons.flag_outlined,
          ),
        ],
        for (final c in s.cards) ...[AppSpacing.gapMd, KpiCard(card: c)],
        LeadSection(
          title: context.tr('lead.by_product'),
          children: [
            if (s.products.isEmpty)
              Text(
                context.tr('lead.no_product'),
                style: AppTextStyles.body.copyWith(color: context.textMuted),
              ),
            for (final p in s.products) ProductTableRow(row: p),
          ],
        ),
      ],
    );
  }
}

/// One product of the member's table: caisses then DA, each with objectif,
/// réalisé, % and reste à faire par jour (the web's columns, stacked to fit
/// a phone).
class ProductTableRow extends StatelessWidget {
  const ProductTableRow({super.key, required this.row});

  final ObjectiveRow row;

  @override
  Widget build(BuildContext context) => AppCard(
    key: Key('product-${row.id}'),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          row.label ?? context.tr('lead.no_name'),
          style: AppTextStyles.bodyLarge.copyWith(fontWeight: FontWeight.w700),
        ),
        _Side(title: context.tr('lead.caisses'), f: row.caisses, unit: 'QTY'),
        _Side(title: context.tr('lead.da'), f: row.da, unit: 'DA'),
      ],
    ),
  );
}

class _Side extends StatelessWidget {
  const _Side({required this.title, required this.f, required this.unit});

  final String title;
  final ObjectiveFigures f;
  final String unit;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: AppSpacing.sm),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          title,
          style: AppTextStyles.body.copyWith(
            fontWeight: FontWeight.w700,
            color: context.textMuted,
          ),
        ),
        if (f.objectif == null)
          Text(
            context.tr('home.no_product_objectif'),
            style: AppTextStyles.body.copyWith(color: context.textMuted),
          )
        else
          FigureRow(
            label: context.tr('lead.objectif'),
            value: KpiFormat.value(f.objectif!, unit),
          ),
        if (f.realisation != null)
          FigureRow(
            label: context.tr('lead.done'),
            value: KpiFormat.value(f.realisation!, unit),
          ),
        if (f.percent != null) ...[
          FigureRow(
            label: context.tr('lead.percent'),
            value: KpiFormat.percent(f.percent!),
            strong: true,
          ),
          KpiBar(percent: f.percent!, label: title),
        ],
        if (f.remainingPerDay != null)
          FigureRow(
            label: context.tr('lead.left_per_day'),
            value: KpiFormat.value(f.remainingPerDay!, unit),
          ),
      ],
    ),
  );
}

/// The member's dated routes: the field home's strip (7 days back, 7
/// ahead), today first, and the stops of the chosen day. Read only: a lead
/// changes a day in task 05's screen, not here.
class _MemberRoutes extends StatefulWidget {
  const _MemberRoutes({required this.userId, required this.today});

  final String userId;
  final String today;

  @override
  State<_MemberRoutes> createState() => _MemberRoutesState();
}

class _MemberRoutesState extends State<_MemberRoutes>
    with AutomaticKeepAliveClientMixin {
  late String _selected = widget.today;

  @override
  bool get wantKeepAlive => true;

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final repo = getIt<LeadsRepository>();
    return BlocProvider(
      key: ValueKey(widget.today),
      create: (_) => LoadCubit<List<RouteDay>>(
        () => repo.memberDays(widget.userId, widget.today),
      )..load(),
      child: BlocBuilder<LoadCubit<List<RouteDay>>, LoadState<List<RouteDay>>>(
        builder: (context, state) => LoadStateView<List<RouteDay>>(
          state: state,
          onRetry: context.read<LoadCubit<List<RouteDay>>>().load,
          skeleton: const ListSkeleton(),
          builder: (context, items) {
            final days = stripDays(widget.today, items);
            final strip = days.firstWhere(
              (d) => d.date == _selected,
              orElse: () => days.firstWhere((d) => d.kind == DayKind.today),
            );
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsetsDirectional.fromSTEB(
                    AppSpacing.lg,
                    AppSpacing.md,
                    AppSpacing.lg,
                    0,
                  ),
                  child: Text(
                    context.tr('lead.routes_help'),
                    style: AppTextStyles.body.copyWith(
                      color: context.textMuted,
                    ),
                  ),
                ),
                DateStripBar(
                  days: days,
                  selected: strip.date,
                  onPick: (d) => setState(() => _selected = d),
                ),
                Expanded(
                  child: DayStopsView(
                    key: ValueKey(strip.date),
                    strip: strip,
                    loader: repo.stopsOf,
                    noRouteMessageKey: 'lead.no_route_message',
                  ),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}
