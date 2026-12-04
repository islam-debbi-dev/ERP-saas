import 'package:decimal/decimal.dart';

import '../data/action_models.dart';

// ─────────────────────────── one day of a route ───────────────────────────

/// What the lead does to one client of a day.
enum DayEditKind { add, remove, restore }

Map<String, Object?> _override(DayOverride o) => {
  'clientId': o.clientId,
  'action': o.action,
  'position': o.position,
};

/// The body of `PUT /routes/:id/days/:date/overrides` after one change, as
/// the web 40c editor builds it (`applyDayEdit` of packages/shared): taking
/// off a client added for the day deletes its ADD, putting back a stop taken
/// off deletes its REMOVE, anything else is a new change (an ADD at the end
/// of the day). `base` is the list read before: the API refuses the save
/// with ROUTE_STOPS_CHANGED when someone changed the day since. The API
/// checks every rule again; the app only builds the list.
Map<String, Object?> dayEditBody(
  List<DayOverride> read,
  String clientId,
  DayEditKind kind,
) {
  final others = [
    for (final o in read)
      if (o.clientId != clientId) _override(o),
  ];
  final undo = others.length < read.length;
  return {
    'overrides': [
      ...others,
      if (!undo)
        {
          'clientId': clientId,
          'action': kind == DayEditKind.remove
              ? RouteDayAction.remove
              : RouteDayAction.add,
          'position': null,
        },
    ],
    'base': [for (final o in read) _override(o)],
  };
}

// ───────────────────────────── member targets ─────────────────────────────

/// The three figures of the targets grid.
enum TargetFigure {
  /// CA TTC in DA, 2 decimals.
  da('CA_TTC', 2),

  /// Caisses, 3 decimals.
  caisses('CAISSES', 3),

  /// Nb BL, a whole number (total only).
  nbBl('NB_BL', 0);

  const TargetFigure(this.metric, this.decimals);

  final String metric;
  final int decimals;

  String? of(TargetCell? c) => switch (this) {
    TargetFigure.da => c?.da,
    TargetFigure.caisses => c?.caisses,
    TargetFigure.nbBl => c?.nbBl,
  };
}

/// The figures the app edits on a column: the whole figure in DA, caisses
/// and Nb BL; a family or a product in caisses (plan 40g, decision 3). DA per
/// family or product stays on the web grid.
List<TargetFigure> figuresOf(String kind) => kind == TargetsColumnKind.total
    ? const [TargetFigure.da, TargetFigure.caisses, TargetFigure.nbBl]
    : const [TargetFigure.caisses];

/// The member's own row (never a team row), or null when the grid does not
/// hold him (not in the lead's team).
TargetsRow? memberRow(TargetsGrid grid, String userId) {
  for (final r in grid.rows) {
    if (r.id == userId && !r.team) return r;
  }
  return null;
}

/// A column with what sits under it.
class TargetsNode {
  TargetsNode(this.column);

  final TargetsColumn column;
  final List<TargetsNode> children = [];
}

/// The total column, then the families (and loose products) with what sits
/// under them, in the API's order.
class TargetsTree {
  const TargetsTree({this.total, this.roots = const []});

  final TargetsColumn? total;
  final List<TargetsNode> roots;
}

TargetsTree targetsTree(List<TargetsColumn> columns) {
  final nodes = <String, TargetsNode>{
    for (final c in columns)
      if (c.kind != TargetsColumnKind.total) c.key: TargetsNode(c),
  };
  final roots = <TargetsNode>[];
  for (final n in nodes.values) {
    final parent = n.column.parentKey == null
        ? null
        : nodes[n.column.parentKey];
    (parent?.children ?? roots).add(n);
  }
  TargetsColumn? total;
  for (final c in columns) {
    if (c.kind == TargetsColumnKind.total) total ??= c;
  }
  return TargetsTree(total: total, roots: roots);
}

/// The key of one typed value: column and figure.
String targetKey(String column, TargetFigure fig) => '$column|${fig.name}';

/// A typed value as the API wants it: no spaces, a dot for the decimals.
String cleanTarget(String v) =>
    v.trim().replaceAll(RegExp(r'\s'), '').replaceAll(',', '.');

final _formats = {
  TargetFigure.da: RegExp(r'^\d{1,12}(\.\d{1,2})?$'),
  TargetFigure.caisses: RegExp(r'^\d{1,12}(\.\d{1,3})?$'),
  TargetFigure.nbBl: RegExp(r'^\d{1,12}$'),
};

/// The API's formats (packages/shared targets-grid.ts); empty clears.
bool isValidTarget(TargetFigure fig, String v) {
  final c = cleanTarget(v);
  return c.isEmpty || _formats[fig]!.hasMatch(c);
}

TargetFigure _figure(String key) =>
    TargetFigure.values.byName(key.substring(key.lastIndexOf('|') + 1));

/// What the server holds for the member's cell.
String? savedTarget(TargetsRow row, String column, TargetFigure fig) =>
    fig.of(row.cells[column]);

bool _same(String a, String b) {
  if (a.isEmpty || b.isEmpty) return a == b;
  return Decimal.parse(a) == Decimal.parse(b);
}

/// True when a typed value does not fit its figure: the save waits.
bool hasInvalidTargets(Map<String, String> edits) =>
    edits.entries.any((e) => !isValidTarget(_figure(e.key), e.value));

/// The cells of `PUT /targets` for the member: only the valid typed values
/// that differ from what is saved (a value of the same number is not sent;
/// an emptied cell is sent as null, which clears it).
List<Map<String, Object?>> changedTargetCells(
  TargetsGrid grid,
  String userId,
  Map<String, String> edits,
) {
  final row = memberRow(grid, userId);
  if (row == null) return const [];
  final columns = {for (final c in grid.columns) c.key: c};
  final out = <Map<String, Object?>>[];
  for (final c in grid.columns) {
    for (final fig in figuresOf(c.kind)) {
      final typed = edits[targetKey(c.key, fig)];
      if (typed == null || !isValidTarget(fig, typed)) continue;
      final next = cleanTarget(typed);
      final was = savedTarget(row, c.key, fig) ?? '';
      if (_same(next, was)) continue;
      out.add({
        'userId': userId,
        'metric': fig.metric,
        'scope': columns[c.key]!.scope,
        'value': next.isEmpty ? null : next,
      });
    }
  }
  return out;
}
