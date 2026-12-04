import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/components/widgets/kpi_card.dart';
import '../../../core/components/widgets/list_skeleton.dart';
import '../../../core/components/widgets/load_state_view.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/design/design.dart';
import '../../../core/helpers/algiers_day.dart';
import '../../../core/localization/tr.dart';
import '../../../core/network/api_result.dart';
import '../../../core/paging/load_cubit.dart';
import '../../../core/session/session_cubit.dart';
import '../../main_screen/ui/widgets/custom_bottom_navigation.dart';
import '../../routes/data/route_days.dart';
import '../../stats/data/post_models.dart';
import '../../stats/data/stats_models.dart';
import '../../stats/data/stats_repository.dart';
import '../../today/logic/field_home.dart';
import '../../today/ui/field_home_widgets.dart';
import '../data/leads_repository.dart';
import '../logic/lead_logic.dart';
import 'lead_widgets.dart';
import 'post_label.dart';
import 'member_actions_screen.dart';
import 'route_day_edit_screen.dart';

/// A member's page for his superviseur or chef de zone (phase 40g):
/// "Chiffres" (`GET /stats/members/:id`: his KPI cards with their states,
/// then the table per product) and "Tournées" (`GET /users/:id/routes`: the
/// date strip of the field home, each day's stops with their chips, read
/// only). The app bar's back arrow returns to the screen that opened it.
/// The superviseur also gets his actions on the member (task 05): a button
/// in the app bar, and "Modifier ce jour" on today or a later day.
class MemberScreen extends StatelessWidget {
  const MemberScreen({
    super.key,
    required this.userId,
    this.period,
    this.initialTab = 0,
  });

  final String userId;

  /// `YYYY-MM` of the home that opened it; the current month when null.
  final String? period;

  /// 0 = Chiffres, 1 = Tournées.
  final int initialTab;

  @override
  Widget build(BuildContext context) {
    final month = period ?? LeadMonth.of(AlgiersDay.of());
    final lead = canActOnMembers(context.watch<SessionCubit>().state.user);
    return BlocProvider(
      create: (_) => LoadCubit<MemberStats>(
        () => getIt<StatsRepository>().member(userId, month),
      )..load(),
      child: DefaultTabController(
        length: 2,
        initialIndex: initialTab,
        child: BlocBuilder<LoadCubit<MemberStats>, LoadState<MemberStats>>(
          builder: (context, state) {
            final cubit = context.read<LoadCubit<MemberStats>>();
            final data = state.data;
            return Scaffold(
              appBar: AppBar(
                title: Text(
                  data?.member.fullName ?? context.tr('lead.member_title'),
                ),
                actions: [
                  if (lead)
                    IconButton(
                      key: const Key('member-actions'),
                      tooltip: context.tr('action.open'),
                      constraints: const BoxConstraints(
                        minWidth: 48,
                        minHeight: 48,
                      ),
                      icon: const Icon(Icons.tune),
                      onPressed: () => openMemberActions(
                        context,
                        userId,
                        period: month,
                        today: data?.calendar.today,
                      ),
                    ),
                ],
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
                    canEdit: lead,
                    // The API's day: the figures' one, or /me/today's when
                    // the figures failed.
                    today: data?.calendar.today,
                    figuresFailed:
                        data == null && !state.loading && state.error != null,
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
        if (!s.holds.isEmpty) ...[
          AppSpacing.gapMd,
          _Holds(holds: s.holds, member: s.member.fullName),
        ],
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
/// ahead), today first, and the stops of the chosen day. Read only: the
/// superviseur ([canEdit]) changes today or a later day in task 05's screen,
/// opened by "Modifier ce jour"; a past day has no such button.
class _MemberRoutes extends StatefulWidget {
  const _MemberRoutes({
    required this.userId,
    required this.today,
    required this.figuresFailed,
    this.canEdit = false,
  });

  final String userId;

  /// The API's day from the figures; null until they load or when they
  /// failed ([figuresFailed]: then `/me/today` gives it).
  final String? today;
  final bool figuresFailed;
  final bool canEdit;

  @override
  State<_MemberRoutes> createState() => _MemberRoutesState();
}

class _MemberRoutesState extends State<_MemberRoutes>
    with AutomaticKeepAliveClientMixin {
  /// The date picked on the strip; null = the API's today.
  String? _selected;

  /// Bumped after a day edit: the day's stops are read again.
  int _edits = 0;

  /// The dates' stops already read (perf P4); cleared after a day edit.
  final _stops = DayStopsCache();

  Future<void> _editDay(String routeId, String date) async {
    await Navigator.of(context, rootNavigator: true).push(
      MaterialPageRoute<void>(
        builder: (_) => RouteDayEditScreen(routeId: routeId, date: date),
      ),
    );
    if (mounted) {
      setState(() {
        _stops.clear();
        _edits++;
      });
    }
  }

  @override
  bool get wantKeepAlive => true;

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final repo = getIt<LeadsRepository>();
    final known = widget.today;
    // The figures still loading: their day comes with them (one read of the
    // routes, on the right day).
    if (known == null && !widget.figuresFailed) return const ListSkeleton();
    return BlocProvider(
      key: ValueKey(known),
      create: (_) => LoadCubit<_MemberDays>(
        () => _MemberDays.load(repo, widget.userId, known),
      )..load(),
      child: BlocBuilder<LoadCubit<_MemberDays>, LoadState<_MemberDays>>(
        builder: (context, state) => LoadStateView<_MemberDays>(
          state: state,
          onRetry: context.read<LoadCubit<_MemberDays>>().load,
          skeleton: const ListSkeleton(),
          builder: (context, member) {
            final days = stripDays(member.today, member.items);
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
                if (widget.canEdit && strip.kind != DayKind.past)
                  for (final r in strip.day?.routes ?? const <RouteDayRoute>[])
                    Padding(
                      padding: const EdgeInsetsDirectional.fromSTEB(
                        AppSpacing.lg,
                        AppSpacing.xs,
                        AppSpacing.lg,
                        0,
                      ),
                      child: AppButton(
                        key: Key('edit-day-${r.id}-${strip.date}'),
                        label: (strip.day?.routes.length ?? 0) > 1
                            ? '${context.tr('action.day_edit')} · ${r.name}'
                            : context.tr('action.day_edit'),
                        icon: Icons.edit_calendar_outlined,
                        variant: AppButtonVariant.outline,
                        onPressed: () => _editDay(r.id, strip.date),
                      ),
                    ),
                Expanded(
                  child: DayStopsView(
                    key: ValueKey('${strip.date}-$_edits'),
                    strip: strip,
                    loader: repo.stopsOf,
                    cache: _stops,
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

/// A member's route days and the API's day they were read around.
class _MemberDays {
  const _MemberDays(this.today, this.items);

  final String today;
  final List<RouteDay> items;

  /// [known] is the figures' day; without it `/me/today` gives it, and the
  /// phone's Algiers day only when that fails too (the day edit screen
  /// reads `editable` from the API, and the API refuses a past day).
  static Future<ApiResult<_MemberDays>> load(
    LeadsRepository repo,
    String userId,
    String? known,
  ) async {
    var today = known;
    if (today == null) {
      final r = await repo.apiDay();
      today = r is Success<String> ? r.data : AlgiersDay.of();
    }
    final days = await repo.memberDays(userId, today);
    return switch (days) {
      Success(:final data) => Success(_MemberDays(today, data)),
      Failure(:final error) => Failure(error),
    };
  }
}

/// The post(s) and the truck he holds now (phase 41b `holds`), each as a
/// PostLabel; the page itself stays the person's.
class _Holds extends StatelessWidget {
  const _Holds({required this.holds, required this.member});

  final MemberHolds holds;
  final String member;

  @override
  Widget build(BuildContext context) => Column(
    key: const Key('member-holds'),
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Text(context.tr('post.holds_title'), style: AppTextStyles.h3),
      for (final p in holds.posts) ...[
        AppSpacing.gapSm,
        AppCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                context.tr(
                  p.kind == 'AREA'
                      ? 'post.holds_post_area'
                      : 'post.holds_post_city',
                ),
                style: AppTextStyles.body.copyWith(color: context.textMuted),
              ),
              PostLabel(carrier: p.carrier, holder: p.holder ?? member),
            ],
          ),
        ),
      ],
      if (holds.truck != null) ...[
        AppSpacing.gapSm,
        AppCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                context.tr('post.holds_truck'),
                style: AppTextStyles.body.copyWith(color: context.textMuted),
              ),
              PostLabel(
                carrier: holds.truck!,
                holder: holds.truck!.holder ?? member,
              ),
            ],
          ),
        ),
      ],
    ],
  );
}
