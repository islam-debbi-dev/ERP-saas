import 'package:equatable/equatable.dart';

import '../../routes/data/route_days.dart';
import '../../stats/data/post_models.dart';
import '../../team/data/team_members.dart';

/// What the superviseur's four actions read (phase 40g task 05): field zones
/// and a member's zone history (40b), the linked truck of a pré-vendeur
/// (40d), the changes of one route day (40c) and the targets grid (40e).
/// Every figure stays the API's string.

List<T> _list<T>(Object? v, T Function(Map<String, dynamic>) f) => [
  for (final e in (v as List<dynamic>? ?? const []))
    f(e as Map<String, dynamic>),
];

/// `ZoneDto` (the fields the app shows): a zone the lead is responsible for.
class FieldZone extends Equatable {
  const FieldZone({
    required this.id,
    required this.name,
    required this.kind,
    this.parentZoneName,
  });

  final String id;
  final String name;

  /// AREA or CITY.
  final String kind;
  final String? parentZoneName;

  factory FieldZone.fromJson(Map<String, dynamic> j) => FieldZone(
    id: j['id'] as String,
    name: j['name'] as String,
    kind: j['kind'] as String,
    parentZoneName: j['parentZoneName'] as String?,
  );

  @override
  List<Object?> get props => [id, name, kind, parentZoneName];
}

/// `SellerZoneAssignmentDto`: where a member works from [validFrom].
class ZoneAssignment extends Equatable {
  const ZoneAssignment({
    required this.id,
    required this.validFrom,
    this.zoneId,
    this.zoneName,
    this.zoneDeleted = false,
    this.communeCodes = const [],
    this.validTo,
    this.assignedBy,
  });

  final String id;

  /// Null when he was given a list of communes, not a zone.
  final String? zoneId;
  final String? zoneName;
  final bool zoneDeleted;
  final List<int> communeCodes;

  /// ISO instants; [validTo] null on the current one.
  final String validFrom;
  final String? validTo;

  /// Full name of who made the move.
  final String? assignedBy;

  factory ZoneAssignment.fromJson(Map<String, dynamic> j) {
    final zone = j['zone'] as Map<String, dynamic>?;
    final by = j['assignedBy'] as Map<String, dynamic>?;
    return ZoneAssignment(
      id: j['id'] as String,
      zoneId: zone?['id'] as String?,
      zoneName: zone?['name'] as String?,
      zoneDeleted: zone?['deleted'] as bool? ?? false,
      communeCodes: [
        for (final c in (j['communeCodes'] as List<dynamic>? ?? const []))
          c as int,
      ],
      validFrom: j['validFrom'] as String,
      validTo: j['validTo'] as String?,
      assignedBy: by?['fullName'] as String?,
    );
  }

  @override
  List<Object?> get props => [
    id,
    zoneId,
    zoneName,
    zoneDeleted,
    communeCodes,
    validFrom,
    validTo,
    assignedBy,
  ];
}

/// `SellerZoneAssignmentPage`: the current one and the history, newest
/// first (the current one included).
class ZoneHistory extends Equatable {
  const ZoneHistory({this.current, this.items = const []});

  final ZoneAssignment? current;
  final List<ZoneAssignment> items;

  factory ZoneHistory.fromJson(Map<String, dynamic> j) => ZoneHistory(
    current: j['current'] == null
        ? null
        : ZoneAssignment.fromJson(j['current'] as Map<String, dynamic>),
    items: _list(j['items'], ZoneAssignment.fromJson),
  );

  @override
  List<Object?> get props => [current, items];
}

/// `LinkedVehicleDto`: the pré-vendeur and his truck after a change.
class LinkedTruckResult extends Equatable {
  const LinkedTruckResult({required this.userId, this.vehicle});

  final String userId;
  final LinkedVehicle? vehicle;

  factory LinkedTruckResult.fromJson(Map<String, dynamic> j) =>
      LinkedTruckResult(
        userId: j['userId'] as String,
        vehicle: LinkedVehicle.fromJson(j['linkedVehicle']),
      );

  @override
  List<Object?> get props => [userId, vehicle];
}

/// `RouteDayAction` of packages/shared/src/enums.ts.
class RouteDayAction {
  RouteDayAction._();

  static const add = 'ADD';
  static const remove = 'REMOVE';
}

/// `RouteDayOverrideDto`: one change of a day.
class DayOverride extends Equatable {
  const DayOverride({
    required this.clientId,
    required this.clientName,
    required this.action,
    this.position,
  });

  final String clientId;
  final String clientName;

  /// One of [RouteDayAction].
  final String action;

  /// ADD only: the template position it goes before; null = at the end.
  final int? position;

  factory DayOverride.fromJson(Map<String, dynamic> j) {
    final c = j['client'] as Map<String, dynamic>;
    return DayOverride(
      clientId: c['id'] as String,
      clientName: c['name'] as String,
      action: j['action'] as String,
      position: j['position'] as int?,
    );
  }

  @override
  List<Object?> get props => [clientId, clientName, action, position];
}

/// `RouteDayOverridesDto`: the changes of one day, as the API applies them.
class DayOverrides extends Equatable {
  const DayOverrides({
    required this.date,
    this.runs = true,
    this.editable = false,
    this.overrides = const [],
  });

  final String date;
  final bool runs;
  final bool editable;
  final List<DayOverride> overrides;

  factory DayOverrides.fromJson(Map<String, dynamic> j) => DayOverrides(
    date: j['date'] as String,
    runs: j['runs'] as bool? ?? true,
    editable: j['editable'] as bool? ?? false,
    overrides: _list(j['overrides'], DayOverride.fromJson),
  );

  @override
  List<Object?> get props => [date, runs, editable, overrides];
}

/// `RouteDayCandidatesDto`: the clients the lead may add to this day.
class DayCandidates extends Equatable {
  const DayCandidates({this.items = const []});

  final List<DayStopClient> items;

  factory DayCandidates.fromJson(Map<String, dynamic> j) =>
      DayCandidates(items: _list(j['items'], DayStopClient.fromJson));

  @override
  List<Object?> get props => [items];
}

/// `TargetCellDto`: decimal strings, null when none is set.
class TargetCell extends Equatable {
  const TargetCell({this.caisses, this.da, this.nbBl});

  final String? caisses;
  final String? da;
  final String? nbBl;

  factory TargetCell.fromJson(Map<String, dynamic> j) => TargetCell(
    caisses: j['caisses'] as String?,
    da: j['da'] as String?,
    nbBl: j['nbBl'] as String?,
  );

  @override
  List<Object?> get props => [caisses, da, nbBl];
}

/// `TargetCarrierDto` (`VEHICLE` or `ZONE`) as a [PostCarrier]; the holder is
/// the row's person, set by the screen.
PostCarrier? _carrierOn(Object? v) {
  if (v is! Map<String, dynamic>) return null;
  return PostCarrier(
    kind: v['kind'] == 'VEHICLE' ? 'vehicle' : 'post',
    id: v['id'] as String?,
    label: v['label'] as String? ?? '',
  );
}

Map<String, TargetCell> _cells(Object? v) => {
  for (final e in (v as Map<String, dynamic>? ?? const {}).entries)
    e.key: TargetCell.fromJson(e.value as Map<String, dynamic>),
};

/// `TargetsColumnKind`.
class TargetsColumnKind {
  TargetsColumnKind._();

  static const total = 'TOTAL';
  static const family = 'FAMILY';
  static const product = 'PRODUCT';
}

/// `TargetsColumnDto`: the whole figure, a family or a product.
class TargetsColumn extends Equatable {
  const TargetsColumn({
    required this.key,
    required this.kind,
    required this.label,
    this.scope,
    this.parentKey,
  });

  final String key;

  /// One of [TargetsColumnKind].
  final String kind;
  final String label;

  /// `{productId}`, `{categoryId}` or `{brandId}`; null on the total.
  final Map<String, dynamic>? scope;

  /// A family's parent family, or a product's family.
  final String? parentKey;

  factory TargetsColumn.fromJson(Map<String, dynamic> j) => TargetsColumn(
    key: j['key'] as String,
    kind: j['kind'] as String,
    label: j['label'] as String? ?? '',
    scope: j['scope'] as Map<String, dynamic>?,
    parentKey: j['parentKey'] as String?,
  );

  @override
  List<Object?> get props => [key, kind, label, scope, parentKey];
}

/// `TargetsRowDto`: one person (or a lead's team when [team]).
class TargetsRow extends Equatable {
  const TargetsRow({
    required this.id,
    required this.fullName,
    required this.role,
    this.team = false,
    this.on,
    this.cells = const {},
  });

  final String id;
  final String fullName;
  final String role;
  final bool team;

  /// Phase 41a: the truck (seller line) or post (team line) the cells are
  /// written on; null when the person has none.
  final PostCarrier? on;

  /// Only the columns that hold a value.
  final Map<String, TargetCell> cells;

  factory TargetsRow.fromJson(Map<String, dynamic> j) => TargetsRow(
    id: j['id'] as String,
    fullName: j['fullName'] as String,
    role: j['role'] as String,
    team: j['team'] as bool? ?? false,
    on: _carrierOn(j['on']),
    cells: _cells(j['cells']),
  );

  @override
  List<Object?> get props => [id, fullName, role, team, on, cells];
}

/// `TargetsGridDto` of `GET /targets?period=`.
class TargetsGrid extends Equatable {
  const TargetsGrid({
    required this.period,
    this.canEdit = false,
    this.columns = const [],
    this.rows = const [],
    this.received,
    this.remaining,
  });

  final String period;
  final bool canEdit;
  final List<TargetsColumn> columns;
  final List<TargetsRow> rows;

  /// "Objectif reçu" per column; null when the lead received none.
  final Map<String, TargetCell>? received;

  /// "Reste à répartir" per column, computed by the API.
  final Map<String, TargetCell>? remaining;

  factory TargetsGrid.fromJson(Map<String, dynamic> j) => TargetsGrid(
    period: j['period'] as String,
    canEdit: j['canEdit'] as bool? ?? false,
    columns: _list(j['columns'], TargetsColumn.fromJson),
    rows: _list(j['rows'], TargetsRow.fromJson),
    received: j['received'] == null ? null : _cells(j['received']),
    remaining: j['remaining'] == null ? null : _cells(j['remaining']),
  );

  @override
  List<Object?> get props => [
    period,
    canEdit,
    columns,
    rows,
    received,
    remaining,
  ];
}
