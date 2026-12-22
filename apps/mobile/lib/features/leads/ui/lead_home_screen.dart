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
import '../../stats/data/post_models.dart';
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

  /// Phase 41c: false = the rows are trucks and posts (the API default), true
  /// = the people (`by=person`). Kept for the life of the screen.
  bool _byPerson = false;

  String _key(String period) => '$period|${_byPerson ? 'person' : 'carrier'}';

  Future<ApiResult<StatsHome>> _read(String period) async {
    final k = _key(period);
    final hit = _homes[k];
    if (hit != null) return Success(hit);
    final r = await getIt<StatsRepository>().home(period, byPerson: _byPerson);
    if (r is Success<StatsHome>) _homes[k] = r.data;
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
        key: ValueKey(_key(_period)),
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
                Padding(
                  padding: const EdgeInsets.fromLTRB(
                    AppSpacing.lg,
                    0,
                    AppSpacing.lg,
                    AppSpacing.xs,
                  ),
                  child: CarrierSwitch(
                    byPerson: _byPerson,
                    onChanged: (v) => setState(() => _byPerson = v),
                  ),
                ),
                Expanded(
                  child: LoadStateView<StatsHome>(
                    state: state,
                    onRetry: cubit.load,
                    skeleton: const ListSkeleton(),
                    builder: (context, home) => RefreshIndicator(
                      onRefresh: () {
                        _homes.remove(_key(_period));
                        return cubit.load();
                      },
                      child: _HomeList(
                        home: home,
                        screen: widget,
                        current: _current,
                      ),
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
  const _HomeList({
    required this.home,
    required this.screen,
    required this.current,
  });

  final StatsHome home;
  final LeadHomeScreen screen;
  final String current;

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
          for (final (i, m) in h.members.indexed)
            PersonCard(
              // A row with no user (a vacant post, a truck) has no id and an
              // empty name: several of them must still get distinct keys.
              key: Key(
                m.id != null
                    ? 'person-${m.id}'
                    : 'person-${m.kind}-${m.carrier?.kind}-'
                          '${m.carrier?.id ?? m.carrier?.label}-$i',
              ),
              person: m,
              onTap: _opens(m.link) ? () => _open(context, m.link) : null,
            ),
        ],
      ),
      PostTopsSection(
        key: ValueKey('tops-${h.period}'),
        period: h.period,
        current: current,
        showSupervisorPosts: false,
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
      PostTopsSection(
        key: ValueKey('tops-${h.period}'),
        period: h.period,
        current: current,
        showSupervisorPosts: true,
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
        // Over the tab bar, like every full screen page (M-24).
        onPressed: () => Navigator.of(context, rootNavigator: true).push(
          MaterialPageRoute<void>(
            builder: (_) => CommuneMapScreen(communes: communes),
          ),
        ),
      ),
    ],
  );
}

/// Top camions (and, for the chef de zone, Top postes superviseur) of the
/// month, from the dashboard payload (phase 41b: no top clients for a lead).
/// Read apart from the home; when it fails or is empty the section is not
/// drawn (the home does not depend on it).
class PostTopsSection extends StatefulWidget {
  const PostTopsSection({
    super.key,
    required this.period,
    required this.current,
    required this.showSupervisorPosts,
  });

  final String period;

  /// The current month; any other [period] asks the dashboard "as of" its
  /// last day.
  final String current;
  final bool showSupervisorPosts;

  @override
  State<PostTopsSection> createState() => _PostTopsSectionState();
}

class _PostTopsSectionState extends State<PostTopsSection> {
  PostTops? _tops;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final asOf = widget.period == widget.current
        ? null
        : LeadMonth.lastDay(widget.period);
    final r = await getIt<StatsRepository>().postTops(asOf: asOf);
    if (!mounted) return;
    if (r is Success<PostTops>) setState(() => _tops = r.data);
  }

  @override
  Widget build(BuildContext context) {
    final t = _tops;
    if (t == null) return const SizedBox.shrink();
    final posts = widget.showSupervisorPosts ? t.supervisorPosts : const [];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (t.trucks.isNotEmpty)
          LeadSection(
            title: context.tr('post.top_trucks'),
            help: context.tr('post.top_help'),
            children: [
              for (var i = 0; i < t.trucks.length; i++)
                PostTopCard(
                  key: Key('top-truck-${t.trucks[i].id}'),
                  top: t.trucks[i],
                  kind: 'vehicle',
                  rank: i + 1,
                ),
            ],
          ),
        if (posts.isNotEmpty)
          LeadSection(
            title: context.tr('post.top_supervisor_posts'),
            help: context.tr('post.top_help'),
            children: [
              for (var i = 0; i < posts.length; i++)
                PostTopCard(
                  key: Key('top-post-${posts[i].id}'),
                  top: posts[i],
                  kind: 'post',
                  rank: i + 1,
                ),
            ],
          ),
      ],
    );
  }
}
