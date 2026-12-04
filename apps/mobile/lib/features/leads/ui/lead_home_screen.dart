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
import '../../main_screen/ui/widgets/custom_bottom_navigation.dart';
import '../../stats/data/stats_models.dart';
import '../../stats/data/stats_repository.dart';
import '../logic/lead_logic.dart';
import 'lead_widgets.dart';

typedef OpenMember =
    void Function(BuildContext context, String userId, String period);

/// Accueil of the superviseur (`GET /stats/home` kind team) and of the chef
/// de zone (kind area), phase 40g: the web's 40f home in app form. The month
/// picker on top (current month first), then the strip of KPI cards full
/// width; the superviseur gets one card per member (the API's order, lowest
/// % first) then his counters; the chef de zone the ranking of his
/// superviseurs, then the communes on a map and in a list.
///
/// The `link` fields are web paths: they are mapped to app screens through
/// the callbacks ([mapLeadLink]), never called.
class LeadHomeScreen extends StatefulWidget {
  const LeadHomeScreen({
    super.key,
    this.initialPeriod,
    this.onOpenMember,
    this.onOpenOrdersToAssign,
    this.onOpenClientsWithoutCommune,
  });

  /// `YYYY-MM`; the current Algiers month when null.
  final String? initialPeriod;
  final OpenMember? onOpenMember;
  final void Function(BuildContext context)? onOpenOrdersToAssign;
  final void Function(BuildContext context)? onOpenClientsWithoutCommune;

  @override
  State<LeadHomeScreen> createState() => _LeadHomeScreenState();
}

class _LeadHomeScreenState extends State<LeadHomeScreen> {
  late String _period = widget.initialPeriod ?? LeadMonth.of(AlgiersDay.of());

  /// The current month: the API's own day once a home has loaded.
  late String _current = _period;

  /// The months already read (perf P9: /stats/home is one of the heaviest
  /// calls), kept for the life of the screen; pull to refresh reads again.
  final Map<String, StatsHome> _homes = {};

  Future<ApiResult<StatsHome>> _read(String period) async {
    final hit = _homes[period];
    if (hit != null) return Success(hit);
    final r = await getIt<StatsRepository>().home(period);
    if (r is Success<StatsHome>) _homes[period] = r.data;
    return r;
  }

  void _setCurrent(StatsHome h) {
    final c = LeadMonth.of(h.calendar.today);
    if (c != _current) setState(() => _current = c);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('tabs.home'))),
      body: BlocProvider(
        key: ValueKey(_period),
        create: (_) {
          final period = _period;
          return LoadCubit<StatsHome>(() => _read(period))..load();
        },
        child: BlocConsumer<LoadCubit<StatsHome>, LoadState<StatsHome>>(
          listenWhen: (_, s) => s.data != null && !s.loading,
          listener: (_, s) => _setCurrent(s.data!),
          builder: (context, state) {
            final cubit = context.read<LoadCubit<StatsHome>>();
            return Column(
              children: [
                Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: AppSpacing.sm,
                  ),
                  child: MonthPickerBar(
                    period: _period,
                    current: _current,
                    onChange: (p) => setState(() => _period = p),
                  ),
                ),
                Expanded(
                  child: LoadStateView<StatsHome>(
                    state: state,
                    onRetry: cubit.load,
                    skeleton: const ListSkeleton(),
                    builder: (context, home) => RefreshIndicator(
                      onRefresh: () {
                        _homes.remove(_period);
                        return cubit.load();
                      },
                      child: _HomeList(home: home, screen: widget),
                    ),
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

class _HomeList extends StatelessWidget {
  const _HomeList({required this.home, required this.screen});

  final StatsHome home;
  final LeadHomeScreen screen;

  void _open(BuildContext context, String? link) {
    final target = mapLeadLink(link);
    switch (target?.kind) {
      case LeadLinkKind.member:
        screen.onOpenMember?.call(context, target!.id!, home.period);
      case LeadLinkKind.ordersToAssign:
        screen.onOpenOrdersToAssign?.call(context);
      case LeadLinkKind.clientsWithoutCommune:
        screen.onOpenClientsWithoutCommune?.call(context);
      case null:
        break;
    }
  }

  bool _opens(String? link) => switch (mapLeadLink(link)?.kind) {
    LeadLinkKind.member => screen.onOpenMember != null,
    LeadLinkKind.ordersToAssign => screen.onOpenOrdersToAssign != null,
    LeadLinkKind.clientsWithoutCommune =>
      screen.onOpenClientsWithoutCommune != null,
    null => false,
  };

  @override
  Widget build(BuildContext context) {
    final h = home;
    return ListView(
      key: const Key('lead-home-list'),
      padding: EdgeInsetsDirectional.fromSTEB(
        AppSpacing.lg,
        0,
        AppSpacing.lg,
        CustomBottomNavigation.listEnd(context),
      ),
      children: [
        if (!h.targetsAvailable)
          LeadNote(
            text: context.tr('lead.no_targets'),
            icon: Icons.flag_outlined,
          ),
        LeadSection(
          title: context.tr(h.isTeam ? 'lead.team_strip' : 'lead.area_strip'),
          children: [for (final c in h.strip) KpiCard(card: c)],
        ),
        if (h.isTeam) ..._team(context) else ..._area(context),
      ],
    );
  }

  List<Widget> _team(BuildContext context) {
    final h = home;
    final orders = h.ordersToAssign;
    final clients = h.clientsWithoutCommune;
    return [
      LeadSection(
        title: context.tr('lead.members'),
        help: context.tr('lead.members_help'),
        children: [
          if (h.members.isEmpty)
            AppEmptyState(
              icon: Icons.group_outlined,
              title: context.tr('lead.no_members'),
              message: context.tr('lead.no_members_help'),
            ),
          for (final m in h.members)
            PersonCard(
              key: Key('person-${m.id ?? m.fullName}'),
              person: m,
              onTap: _opens(m.link) ? () => _open(context, m.link) : null,
            ),
        ],
      ),
      if (orders != null || clients != null)
        LeadSection(
          title: context.tr('lead.to_do'),
          children: [
            if (orders != null)
              CounterCard(
                key: const Key('counter-ordersToAssign'),
                kind: 'orders_to_assign',
                counter: orders,
                onTap: _opens(orders.link)
                    ? () => _open(context, orders.link)
                    : null,
              ),
            if (clients != null)
              CounterCard(
                key: const Key('counter-clientsWithoutCommune'),
                kind: 'clients_without_commune',
                counter: clients,
                onTap: _opens(clients.link)
                    ? () => _open(context, clients.link)
                    : null,
              ),
          ],
        ),
    ];
  }

  List<Widget> _area(BuildContext context) {
    final h = home;
    final onMap = communesOnMap(h.communes);
    final listOnly = h.communes.length - onMap.length;
    return [
      LeadSection(
        title: context.tr('lead.ranking'),
        help: context.tr('lead.ranking_help'),
        children: [
          if (h.ranking.isEmpty)
            AppEmptyState(
              icon: Icons.emoji_events_outlined,
              title: context.tr('lead.no_members'),
              message: context.tr('lead.no_members_help'),
            ),
          for (final p in h.ranking)
            PersonCard(
              key: Key('ranking-${p.id ?? p.fullName}'),
              person: p,
              onTap: _opens(p.link) ? () => _open(context, p.link) : null,
            ),
        ],
      ),
      LeadSection(
        title: context.tr('lead.communes'),
        help: context.tr('lead.communes_help'),
        helpKey: const Key('communes-help'),
        children: [
          if (h.communes.isEmpty)
            AppEmptyState(
              icon: Icons.map_outlined,
              title: context.tr('lead.no_communes'),
              message: context.tr('lead.no_communes_help'),
            )
          else ...[
            if (!h.mapAvailable)
              LeadNote(
                key: const Key('map-unavailable'),
                text: context.tr('lead.map_unavailable'),
                icon: Icons.map_outlined,
              )
            else if (onMap.isEmpty)
              LeadNote(
                key: const Key('map-empty'),
                text: context.tr('lead.map_empty'),
                icon: Icons.map_outlined,
              )
            else ...[
              _MapCard(communes: onMap),
              if (listOnly > 0)
                LeadNote(
                  key: const Key('map-list-only'),
                  text: context.tr(
                    'lead.map_list_only',
                    args: {'count': listOnly},
                  ),
                ),
            ],
            for (final c in h.communes) CommuneRow(commune: c),
          ],
        ],
      ),
    ];
  }
}

/// The still map in the home, and a button to the full screen map.
class _MapCard extends StatelessWidget {
  const _MapCard({required this.communes});

  final List<HomeCommune> communes;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      SizedBox(
        key: const Key('commune-map'),
        height: 240,
        child: ClipRRect(
          borderRadius: AppRadius.lgAll,
          child: CommuneMap(communes: communes),
        ),
      ),
      const SizedBox(height: AppSpacing.sm),
      OutlinedButton.icon(
        key: const Key('map-open'),
        style: OutlinedButton.styleFrom(
          minimumSize: const Size.fromHeight(AppSpacing.minTouch),
        ),
        icon: const Icon(Icons.fullscreen),
        label: Text(
          context.tr('lead.map_open'),
          style: AppTextStyles.bodyLarge.copyWith(
            fontFamily: AppTextStyles.fontFamily,
            fontWeight: FontWeight.w700,
          ),
        ),
        onPressed: () => Navigator.of(context).push(
          MaterialPageRoute<void>(
            builder: (_) => CommuneMapScreen(communes: communes),
          ),
        ),
      ),
    ],
  );
}
