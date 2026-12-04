import 'package:equatable/equatable.dart';

import '../../../core/models/json_converters.dart';

/// Dated routes of phase 40c (`packages/shared/src/schemas/tournees.ts`):
/// `GET /me/routes`, `GET /users/:id/routes` and one day's stops. Every count
/// is the API's.

List<T> _list<T>(Object? v, T Function(Map<String, dynamic>) f) => [
  for (final e in (v as List<dynamic>? ?? const []))
    f(e as Map<String, dynamic>),
];

/// `RouteSegmentRef`: the canal of a route.
class SegmentRef extends Equatable {
  const SegmentRef({required this.id, required this.code, required this.name});

  final String id;
  final String code;
  final String name;

  static SegmentRef? fromJson(Object? v) {
    if (v == null) return null;
    final j = v as Map<String, dynamic>;
    return SegmentRef(
      id: j['id'] as String,
      code: j['code'] as String,
      name: j['name'] as String,
    );
  }

  @override
  List<Object?> get props => [id, code, name];
}

/// `MyRouteDayRouteDto`: one route of a date with its counts.
class RouteDayRoute extends Equatable {
  const RouteDayRoute({
    required this.id,
    required this.name,
    this.segment,
    this.planned = 0,
    this.visited = 0,
    this.productive = 0,
  });

  final String id;
  final String name;
  final SegmentRef? segment;
  final int planned;
  final int visited;

  /// Visited with a sale or a commande.
  final int productive;

  factory RouteDayRoute.fromJson(Map<String, dynamic> j) => RouteDayRoute(
    id: j['id'] as String,
    name: j['name'] as String,
    segment: SegmentRef.fromJson(j['segment']),
    planned: j['planned'] as int? ?? 0,
    visited: j['visited'] as int? ?? 0,
    productive: j['productive'] as int? ?? 0,
  );

  @override
  List<Object?> get props => [id, name, segment, planned, visited, productive];
}

/// `MyRouteDayDto`: a date a route runs. The day's counts count a client once
/// per truck, so they can be less than the sum of the routes.
class RouteDay extends Equatable {
  const RouteDay({
    required this.date,
    required this.weekday,
    this.planned = 0,
    this.visited = 0,
    this.productive = 0,
    this.routes = const [],
  });

  /// Algiers day, `YYYY-MM-DD`.
  final String date;
  final int weekday;
  final int planned;
  final int visited;
  final int productive;
  final List<RouteDayRoute> routes;

  factory RouteDay.fromJson(Map<String, dynamic> j) => RouteDay(
    date: j['date'] as String,
    weekday: j['weekday'] as int,
    planned: j['planned'] as int? ?? 0,
    visited: j['visited'] as int? ?? 0,
    productive: j['productive'] as int? ?? 0,
    routes: _list(j['routes'], RouteDayRoute.fromJson),
  );

  @override
  List<Object?> get props => [
    date,
    weekday,
    planned,
    visited,
    productive,
    routes,
  ];
}

/// `MyRouteDayPage`: newest first, only the dates with a route.
class RouteDayPage extends Equatable {
  const RouteDayPage({this.items = const [], this.nextCursor});

  final List<RouteDay> items;
  final String? nextCursor;

  factory RouteDayPage.fromJson(Map<String, dynamic> j) => RouteDayPage(
    items: _list(j['items'], RouteDay.fromJson),
    nextCursor: j['nextCursor'] as String?,
  );

  @override
  List<Object?> get props => [items, nextCursor];
}

/// `RouteDayClientRef`.
class DayStopClient extends Equatable {
  const DayStopClient({
    required this.id,
    required this.code,
    required this.name,
    this.commune,
    this.communeCode,
  });

  final String id;
  final String code;
  final String name;
  final String? commune;
  final int? communeCode;

  factory DayStopClient.fromJson(Map<String, dynamic> j) => DayStopClient(
    id: j['id'] as String,
    code: j['code'] as String,
    name: j['name'] as String,
    commune: j['commune'] as String?,
    communeCode: j['communeCode'] as int?,
  );

  @override
  List<Object?> get props => [id, code, name, commune, communeCode];
}

/// `DayStopStatus` of packages/shared/src/enums.ts.
class DayStopStatus {
  DayStopStatus._();

  static const notVisited = 'NOT_VISITED';
  static const visitedSale = 'VISITED_SALE';
  static const visitedOrder = 'VISITED_ORDER';
  static const visitedNoSale = 'VISITED_NO_SALE';
}

/// `RouteDayStopDto`: a stop of a day, in order. A removed stop has the
/// template's position and no status.
class DayStop extends Equatable {
  const DayStop({
    required this.client,
    this.position,
    this.status,
    this.reason,
    this.paymentOnly = false,
    this.added = false,
    this.offPlan = false,
  });

  /// 1-based; null off plan.
  final int? position;
  final DayStopClient client;

  /// One of [DayStopStatus]; null on a removed stop.
  final String? status;

  /// NO_SALE reason only.
  final String? reason;
  final bool paymentOnly;
  final bool added;
  final bool offPlan;

  factory DayStop.fromJson(Map<String, dynamic> j) => DayStop(
    position: j['position'] as int?,
    client: DayStopClient.fromJson(j['client'] as Map<String, dynamic>),
    status: j['status'] as String?,
    reason: j['reason'] as String?,
    paymentOnly: j['paymentOnly'] as bool? ?? false,
    added: j['added'] as bool? ?? false,
    offPlan: j['offPlan'] as bool? ?? false,
  );

  @override
  List<Object?> get props => [
    position,
    client,
    status,
    reason,
    paymentOnly,
    added,
    offPlan,
  ];
}

/// The route of a day view.
class DayRoute extends Equatable {
  const DayRoute({
    required this.id,
    required this.name,
    this.segment,
    this.vehicle,
    this.seller,
  });

  final String id;
  final String name;
  final SegmentRef? segment;
  final VehicleRef? vehicle;
  final UserRef? seller;

  factory DayRoute.fromJson(Map<String, dynamic> j) => DayRoute(
    id: j['id'] as String,
    name: j['name'] as String,
    segment: SegmentRef.fromJson(j['segment']),
    vehicle: j['vehicle'] == null
        ? null
        : VehicleRef.fromJson(j['vehicle'] as Map<String, dynamic>),
    seller: j['seller'] == null
        ? null
        : UserRef.fromJson(j['seller'] as Map<String, dynamic>),
  );

  @override
  List<Object?> get props => [id, name, segment, vehicle?.id, seller?.id];
}

/// `RouteDayViewDto`: one day of one route (`GET /me/routes/:id/days/:date`,
/// `GET /routes/:id/days/:date`). [editable] is false for a seller and on a
/// past day: the screen is then read only.
class RouteDayView extends Equatable {
  const RouteDayView({
    required this.date,
    required this.weekday,
    required this.route,
    this.runs = true,
    this.editable = false,
    this.planned = 0,
    this.visited = 0,
    this.productive = 0,
    this.stops = const [],
    this.removed = const [],
    this.offPlan = const [],
  });

  final String date;
  final int weekday;
  final DayRoute route;
  final bool runs;
  final bool editable;
  final int planned;
  final int visited;
  final int productive;
  final List<DayStop> stops;
  final List<DayStop> removed;
  final List<DayStop> offPlan;

  factory RouteDayView.fromJson(Map<String, dynamic> j) => RouteDayView(
    date: j['date'] as String,
    weekday: j['weekday'] as int,
    route: DayRoute.fromJson(j['route'] as Map<String, dynamic>),
    runs: j['runs'] as bool? ?? true,
    editable: j['editable'] as bool? ?? false,
    planned: j['planned'] as int? ?? 0,
    visited: j['visited'] as int? ?? 0,
    productive: j['productive'] as int? ?? 0,
    stops: _list(j['stops'], DayStop.fromJson),
    removed: _list(j['removed'], DayStop.fromJson),
    offPlan: _list(j['offPlan'], DayStop.fromJson),
  );

  @override
  List<Object?> get props => [
    date,
    weekday,
    route,
    runs,
    editable,
    planned,
    visited,
    productive,
    stops,
    removed,
    offPlan,
  ];
}
