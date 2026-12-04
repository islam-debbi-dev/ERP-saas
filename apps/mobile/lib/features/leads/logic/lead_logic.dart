import 'package:equatable/equatable.dart';

import '../../../core/models/erp_codes.dart';
import '../../assistant/logic/assistant_links.dart';
import '../../stats/data/stats_models.dart';
import '../data/lead_models.dart';

/// The month of the leads' homes (`YYYY-MM`, the API's `period`). The home
/// opens on the current month; the picker steps one month back or forward,
/// never past the current month (the web's picker, without future months:
/// they hold no figure yet).
class LeadMonth {
  LeadMonth._();

  static String of(String isoDay) => isoDay.substring(0, 7);

  static String _shift(String period, int by) {
    final y = int.parse(period.substring(0, 4));
    final m = int.parse(period.substring(5, 7)) - 1 + by;
    final year = y + (m < 0 ? (m - 11) ~/ 12 : m ~/ 12);
    final month = m % 12 + 1;
    return '${year.toString().padLeft(4, '0')}-${month.toString().padLeft(2, '0')}';
  }

  static String previous(String period) => _shift(period, -1);
  static String next(String period) => _shift(period, 1);

  /// Periods compare as text.
  static bool canGoNext(String period, String current) =>
      period.compareTo(current) < 0;

  /// `03` for the month's name (`lead.month_03`).
  static String monthNumber(String period) => period.substring(5, 7);
  static String year(String period) => period.substring(0, 4);

  /// The last day of [period], `YYYY-MM-DD` (the dashboard's `date` for a
  /// past month).
  static String lastDay(String period) {
    final y = int.parse(period.substring(0, 4));
    final m = int.parse(period.substring(5, 7));
    final day = DateTime.utc(y, m + 1, 0).day;
    return '$period-${day.toString().padLeft(2, '0')}';
  }
}

enum LeadLinkKind { ordersToAssign, clientsWithoutCommune, member }

/// An app screen for one of the web paths the API puts in `link` (note A4:
/// mapped, never called).
class LeadLink extends Equatable {
  const LeadLink(this.kind, {this.id});

  final LeadLinkKind kind;
  final String? id;

  @override
  List<Object?> get props => [kind, id];
}

/// `/commandes?aAssigner=1`, `/clients/sans-commune`, `/equipe/<id>?...`;
/// anything else (statistics pages) has no app screen: null.
LeadLink? mapLeadLink(String? link) {
  if (link == null) return null;
  final uri = Uri.tryParse(link);
  if (uri == null) return null;
  final seg = uri.pathSegments.where((s) => s.isNotEmpty).toList();
  if (seg.length == 1 && seg[0] == 'commandes') {
    return const LeadLink(LeadLinkKind.ordersToAssign);
  }
  if (seg.length == 2 && seg[0] == 'clients' && seg[1] == 'sans-commune') {
    return const LeadLink(LeadLinkKind.clientsWithoutCommune);
  }
  // The id becomes a router path and an API path: a UUID only, else no tap.
  if (seg.length == 2 && seg[0] == 'equipe') {
    return AssistantLinks.uuid.hasMatch(seg[1])
        ? LeadLink(LeadLinkKind.member, id: seg[1])
        : null;
  }
  return null;
}

/// The communes drawn on the map: those with a point. The others are in the
/// list only.
List<HomeCommune> communesOnMap(List<HomeCommune> communes) => [
  for (final c in communes)
    if (c.hasPoint) c,
];

/// A superviseur of the chef de zone with his sellers and pré-vendeurs (who
/// have a member page). [lead] is null for those directly under the chef.
class TeamGroup {
  const TeamGroup({required this.lead, required this.members});

  final TeamNode? lead;
  final List<TeamNode> members;
}

/// The roles with a member card (`GET /stats/home` members): sellers and
/// pré-vendeurs. The livreur has none.
const memberPageRoles = {Role.seller, Role.prevendeur};

bool _hasMemberPage(TeamNode n) => n.active && memberPageRoles.contains(n.role);

List<TeamNode> _membersUnder(TeamNode n) => [
  for (final m in n.members) ...[
    if (_hasMemberPage(m)) m,
    if (m.role != Role.supervisor) ..._membersUnder(m),
  ],
];

/// The tree of `GET /users/team` as the chef de zone's Equipe: each
/// superviseur under him (API order) with the members under that superviseur,
/// then those directly under the chef, if any. Livreurs, magasiniers and
/// inactive people have no member page and are left out.
List<TeamGroup> leadTeamGroups(List<TeamNode> tree, {required String selfId}) {
  final self =
      tree.where((n) => n.id == selfId).firstOrNull ?? tree.firstOrNull;
  if (self == null) return const [];
  final groups = <TeamGroup>[];
  final direct = <TeamNode>[];
  for (final n in self.members) {
    if (n.role == Role.supervisor) {
      if (n.active) groups.add(TeamGroup(lead: n, members: _membersUnder(n)));
    } else {
      if (_hasMemberPage(n)) direct.add(n);
      direct.addAll(_membersUnder(n));
    }
  }
  if (direct.isNotEmpty) groups.add(TeamGroup(lead: null, members: direct));
  return groups;
}
