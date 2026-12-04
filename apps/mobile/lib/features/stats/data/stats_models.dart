import 'package:decimal/decimal.dart';
import 'package:equatable/equatable.dart';

import 'post_models.dart';

/// The figures of phase 40e and 40f as the API sends them
/// (`packages/shared/src/schemas/{kpi-stats,objectives-stats}.ts`). The API
/// computes every sum, percent, prevision and state; the app parses the
/// strings into [Decimal] (never `double`) and only draws them.

Decimal _d(Object? v) => Decimal.parse(v! as String);
Decimal? _dn(Object? v) => v == null ? null : Decimal.parse(v as String);
Map<String, dynamic> _map(Object? v) => v! as Map<String, dynamic>;
List<T> _list<T>(Object? v, T Function(Map<String, dynamic>) f) => [
  for (final e in (v as List<dynamic>? ?? const []))
    f(e as Map<String, dynamic>),
];

/// State of a figure: prevision against objectif (docs/domain.md, 40f).
enum KpiState {
  ahead('AHEAD'),
  onTrack('ON_TRACK'),
  late('LATE');

  const KpiState(this.api);
  final String api;

  /// Null for none, and for a value this app does not know yet: no state
  /// is drawn rather than a wrong one.
  static KpiState? parse(Object? v) {
    for (final s in values) {
      if (s.api == v) return s;
    }
    return null;
  }
}

/// The bar's fill, 0..1, from a percent of the API (display only: the
/// figure beside the bar is the API's own string).
double barFill(Decimal? percent) {
  if (percent == null || percent <= Decimal.zero) return 0;
  final hundred = Decimal.fromInt(100);
  if (percent >= hundred) return 1;
  return (percent / hundred).toDouble();
}

/// `KpiTrendDto`: the figure over the same days of last month.
class KpiTrend extends Equatable {
  const KpiTrend({
    required this.previous,
    required this.direction,
    this.percent,
    this.estimated = false,
  });

  final Decimal previous;

  /// Null when last month is 0 (or negative); the direction is still given.
  final Decimal? percent;

  /// `up`, `down` or `flat`.
  final String direction;
  final bool estimated;

  factory KpiTrend.fromJson(Map<String, dynamic> j) => KpiTrend(
    previous: _d(j['previous']),
    percent: _dn(j['percent']),
    direction: j['direction'] as String,
    estimated: j['estimated'] as bool? ?? false,
  );

  @override
  List<Object?> get props => [previous, percent, direction, estimated];
}

/// What a card without an objectif is measured against: the planned visits
/// or the clients of the univers.
class KpiOutOf extends Equatable {
  const KpiOutOf({required this.kind, required this.value});

  /// `planned` or `universe`.
  final String kind;
  final Decimal value;

  factory KpiOutOf.fromJson(Map<String, dynamic> j) =>
      KpiOutOf(kind: j['kind'] as String, value: _d(j['value']));

  @override
  List<Object?> get props => [kind, value];
}

/// `KpiCardDto`: one shape on every screen.
class KpiCardData extends Equatable {
  const KpiCardData({
    required this.measure,
    required this.unit,
    required this.value,
    this.estimated = false,
    this.objectif,
    this.outOf,
    this.percent,
    this.landing,
    this.landingPercent,
    this.state,
    this.trend,
    this.link,
  });

  /// `caTtc`, `caisses`, `nbBl`, `visitsDone`, `activeClients`.
  final String measure;

  /// `DA`, `QTY` or `COUNT`.
  final String unit;
  final Decimal value;
  final bool estimated;
  final Decimal? objectif;
  final KpiOutOf? outOf;

  /// Of the objectif, or of [outOf].
  final Decimal? percent;

  /// Prevision of the month's end (atterrissage).
  final Decimal? landing;
  final Decimal? landingPercent;
  final KpiState? state;
  final KpiTrend? trend;

  /// A web path: the app maps it to its own screens, never calls it.
  final String? link;

  factory KpiCardData.fromJson(Map<String, dynamic> j) => KpiCardData(
    measure: j['measure'] as String,
    unit: j['unit'] as String,
    value: _d(j['value']),
    estimated: j['estimated'] as bool? ?? false,
    objectif: _dn(j['objectif']),
    outOf: j['outOf'] == null ? null : KpiOutOf.fromJson(_map(j['outOf'])),
    percent: _dn(j['percent']),
    landing: _dn(j['landing']),
    landingPercent: _dn(j['landingPercent']),
    state: KpiState.parse(j['state']),
    trend: j['trend'] == null ? null : KpiTrend.fromJson(_map(j['trend'])),
    link: j['link'] as String?,
  );

  @override
  List<Object?> get props => [
    measure,
    unit,
    value,
    estimated,
    objectif,
    outOf,
    percent,
    landing,
    landingPercent,
    state,
    trend,
    link,
  ];
}

/// `ObjectivesCalendarDto`: working days of the month.
class StatsCalendar extends Equatable {
  const StatsCalendar({
    required this.period,
    required this.workingDays,
    required this.elapsed,
    required this.left,
    required this.today,
  });

  final String period;
  final int workingDays;
  final int elapsed;
  final int left;
  final String today;

  factory StatsCalendar.fromJson(Map<String, dynamic> j) => StatsCalendar(
    period: j['period'] as String,
    workingDays: j['workingDays'] as int,
    elapsed: j['elapsed'] as int,
    left: j['left'] as int,
    today: j['today'] as String,
  );

  @override
  List<Object?> get props => [period, workingDays, elapsed, left, today];
}

/// `HomeTargetDto`: the % of a person (DA objectif, else caisses).
class HomeTarget extends Equatable {
  const HomeTarget({
    this.basis,
    this.objectif,
    this.realisation,
    this.percent,
    this.landing,
    this.landingPercent,
    this.state,
  });

  /// `CA_TTC`, `CAISSES`, or null without an objectif.
  final String? basis;
  final Decimal? objectif;
  final Decimal? realisation;
  final Decimal? percent;
  final Decimal? landing;
  final Decimal? landingPercent;
  final KpiState? state;

  factory HomeTarget.fromJson(Map<String, dynamic> j) => HomeTarget(
    basis: j['basis'] as String?,
    objectif: _dn(j['objectif']),
    realisation: _dn(j['realisation']),
    percent: _dn(j['percent']),
    landing: _dn(j['landing']),
    landingPercent: _dn(j['landingPercent']),
    state: KpiState.parse(j['state']),
  );

  @override
  List<Object?> get props => [
    basis,
    objectif,
    realisation,
    percent,
    landing,
    landingPercent,
    state,
  ];
}

/// `HomeProductDto`: a product of a member card, with its objectif.
class HomeProduct extends Equatable {
  const HomeProduct({
    required this.id,
    required this.basis,
    required this.objectif,
    required this.realisation,
    this.label,
    this.percent,
  });

  final String id;
  final String? label;
  final String basis;
  final Decimal objectif;
  final Decimal realisation;
  final Decimal? percent;

  factory HomeProduct.fromJson(Map<String, dynamic> j) => HomeProduct(
    id: j['id'] as String,
    label: j['label'] as String?,
    basis: j['basis'] as String,
    objectif: _d(j['objectif']),
    realisation: _d(j['realisation']),
    percent: _dn(j['percent']),
  );

  @override
  List<Object?> get props => [id, label, basis, objectif, realisation, percent];
}

/// `HomePersonDto` / `HomeMemberDto`: a member card of the team home, a line
/// of the chef de zone's ranking, the head of a member page.
class HomePerson extends Equatable {
  const HomePerson({
    required this.fullName,
    required this.kind,
    required this.target,
    required this.visitsDone,
    required this.visitsPlanned,
    required this.activeClients,
    required this.universe,
    required this.nbBl,
    required this.daysWorked,
    this.id,
    this.role,
    this.visitsEstimated = false,
    this.link,
    this.topProducts = const [],
    this.moreProducts = false,
    this.carrier,
  });

  final String? id;
  final String fullName;
  final String? role;

  /// `member`, `team` or `area`.
  final String kind;
  final HomeTarget target;
  final Decimal visitsDone;
  final Decimal visitsPlanned;
  final bool visitsEstimated;
  final Decimal activeClients;
  final Decimal universe;
  final Decimal nbBl;
  final Decimal daysWorked;
  final String? link;

  /// Phase 41b: the truck or post the row is about; null on an older API.
  final PostCarrier? carrier;

  /// Member cards only (empty on a ranking line).
  final List<HomeProduct> topProducts;
  final bool moreProducts;

  factory HomePerson.fromJson(Map<String, dynamic> j) => HomePerson(
    id: j['id'] as String?,
    fullName: j['fullName'] as String,
    role: j['role'] as String?,
    kind: j['kind'] as String,
    target: HomeTarget.fromJson(_map(j['target'])),
    visitsDone: _d(j['visitsDone']),
    visitsPlanned: _d(j['visitsPlanned']),
    visitsEstimated: j['visitsEstimated'] as bool? ?? false,
    activeClients: _d(j['activeClients']),
    universe: _d(j['universe']),
    nbBl: _d(j['nbBl']),
    daysWorked: _d(j['daysWorked']),
    link: j['link'] as String?,
    topProducts: _list(j['topProducts'], HomeProduct.fromJson),
    moreProducts: j['moreProducts'] as bool? ?? false,
    carrier: PostCarrier.fromJson(j['carrier']),
  );

  @override
  List<Object?> get props => [
    id,
    fullName,
    role,
    kind,
    carrier,
    target,
    visitsDone,
    visitsPlanned,
    visitsEstimated,
    activeClients,
    universe,
    nbBl,
    daysWorked,
    link,
    topProducts,
    moreProducts,
  ];
}

/// `HomeCounterDto`: a count and its web link (mapped to an app screen).
class HomeCounter extends Equatable {
  const HomeCounter({required this.count, required this.link});

  final int count;
  final String link;

  static HomeCounter? fromJson(Object? v) {
    if (v == null) return null;
    final j = _map(v);
    return HomeCounter(count: j['count'] as int, link: j['link'] as String);
  }

  @override
  List<Object?> get props => [count, link];
}

/// `HomeCommuneDto`: CA TTC of the month against the same days of last
/// month, its level and its map point (none = list only).
class HomeCommune extends Equatable {
  const HomeCommune({
    required this.current,
    required this.previous,
    this.code,
    this.label,
    this.percent,
    this.level,
    this.lat,
    this.lng,
  });

  final int? code;
  final String? label;
  final Decimal current;
  final Decimal previous;
  final Decimal? percent;

  /// `ABOVE`, `NEAR`, `BELOW`, or null when last month is 0.
  final String? level;
  final double? lat;
  final double? lng;

  bool get hasPoint => lat != null && lng != null;

  factory HomeCommune.fromJson(Map<String, dynamic> j) {
    final point = j['point'] as Map<String, dynamic>?;
    return HomeCommune(
      code: j['code'] as int?,
      label: j['label'] as String?,
      current: _d(j['current']),
      previous: _d(j['previous']),
      percent: _dn(j['percent']),
      level: j['level'] as String?,
      lat: (point?['lat'] as num?)?.toDouble(),
      lng: (point?['lng'] as num?)?.toDouble(),
    );
  }

  @override
  List<Object?> get props => [
    code,
    label,
    current,
    previous,
    percent,
    level,
    lat,
    lng,
  ];
}

/// Whose figures: `{ id, fullName, role }`.
class StatsSubject extends Equatable {
  const StatsSubject({
    required this.id,
    required this.fullName,
    required this.role,
  });

  final String id;
  final String fullName;
  final String role;

  static StatsSubject? fromJson(Object? v) {
    if (v == null) return null;
    final j = _map(v);
    return StatsSubject(
      id: j['id'] as String,
      fullName: j['fullName'] as String,
      role: j['role'] as String,
    );
  }

  @override
  List<Object?> get props => [id, fullName, role];
}

/// `GET /stats/home`: the superviseur's team home (`kind` team: [members],
/// [ordersToAssign], [clientsWithoutCommune]) or the chef de zone's area home
/// (`kind` area: [ranking], [communes], [mapAvailable]).
class StatsHome extends Equatable {
  const StatsHome({
    required this.period,
    required this.calendar,
    required this.kind,
    this.subject,
    this.targetsAvailable = false,
    this.strip = const [],
    this.members = const [],
    this.ordersToAssign,
    this.clientsWithoutCommune,
    this.ranking = const [],
    this.communes = const [],
    this.mapAvailable = false,
  });

  final String period;
  final StatsSubject? subject;
  final StatsCalendar calendar;
  final bool targetsAvailable;
  final List<KpiCardData> strip;

  /// `team` or `area`.
  final String kind;

  bool get isTeam => kind == 'team';
  bool get isArea => kind == 'area';

  /// Team: lowest % first, without an objectif last (as the API sorts).
  final List<HomePerson> members;
  final HomeCounter? ordersToAssign;
  final HomeCounter? clientsWithoutCommune;

  /// Area: highest % first.
  final List<HomePerson> ranking;
  final List<HomeCommune> communes;
  final bool mapAvailable;

  factory StatsHome.fromJson(Map<String, dynamic> j) {
    final counters = j['counters'] as Map<String, dynamic>?;
    return StatsHome(
      period: j['period'] as String,
      subject: StatsSubject.fromJson(j['subject']),
      calendar: StatsCalendar.fromJson(_map(j['calendar'])),
      targetsAvailable: j['targetsAvailable'] as bool? ?? false,
      strip: _list(j['strip'], KpiCardData.fromJson),
      kind: j['kind'] as String,
      members: _list(j['members'], HomePerson.fromJson),
      ordersToAssign: HomeCounter.fromJson(counters?['ordersToAssign']),
      clientsWithoutCommune: HomeCounter.fromJson(
        counters?['clientsWithoutCommune'],
      ),
      ranking: _list(j['ranking'], HomePerson.fromJson),
      communes: _list(j['communes'], HomeCommune.fromJson),
      mapAvailable: j['mapAvailable'] as bool? ?? false,
    );
  }

  @override
  List<Object?> get props => [
    period,
    subject,
    calendar,
    targetsAvailable,
    strip,
    kind,
    members,
    ordersToAssign,
    clientsWithoutCommune,
    ranking,
    communes,
    mapAvailable,
  ];
}

/// One side (caisses or DA) of an objectives row (`ObjectiveFiguresDto`).
class ObjectiveFigures extends Equatable {
  const ObjectiveFigures({
    this.objectif,
    this.realisation,
    this.percent,
    this.perDay,
    this.remainingPerDay,
    this.landing,
    this.landingPercent,
    this.estimated = false,
  });

  final Decimal? objectif;
  final Decimal? realisation;
  final Decimal? percent;
  final Decimal? perDay;

  /// Reste à faire par jour.
  final Decimal? remainingPerDay;
  final Decimal? landing;
  final Decimal? landingPercent;
  final bool estimated;

  factory ObjectiveFigures.fromJson(Map<String, dynamic> j) => ObjectiveFigures(
    objectif: _dn(j['objectif']),
    realisation: _dn(j['realisation']),
    percent: _dn(j['percent']),
    perDay: _dn(j['perDay']),
    remainingPerDay: _dn(j['remainingPerDay']),
    landing: _dn(j['landing']),
    landingPercent: _dn(j['landingPercent']),
    estimated: j['estimated'] as bool? ?? false,
  );

  @override
  List<Object?> get props => [
    objectif,
    realisation,
    percent,
    perDay,
    remainingPerDay,
    landing,
    landingPercent,
    estimated,
  ];
}

/// A product or family row (`ObjectiveItemRowDto`).
class ObjectiveRow extends Equatable {
  const ObjectiveRow({
    required this.id,
    required this.caisses,
    required this.da,
    this.label,
    this.familyId,
    this.isSubFamily = false,
  });

  final String id;
  final String? label;
  final String? familyId;
  final bool isSubFamily;
  final ObjectiveFigures caisses;
  final ObjectiveFigures da;

  factory ObjectiveRow.fromJson(Map<String, dynamic> j) => ObjectiveRow(
    id: j['id'] as String,
    label: j['label'] as String?,
    familyId: j['familyId'] as String?,
    isSubFamily: j['isSubFamily'] as bool? ?? false,
    caisses: ObjectiveFigures.fromJson(_map(j['caisses'])),
    da: ObjectiveFigures.fromJson(_map(j['da'])),
  );

  @override
  List<Object?> get props => [id, label, familyId, isSubFamily, caisses, da];
}

/// The totals of `GET /stats/objectives` the app reads.
class ObjectivesTotals extends Equatable {
  const ObjectivesTotals({
    required this.nbBl,
    required this.visitsPlanned,
    required this.visitsDone,
    required this.visitsProductive,
    required this.caisses,
    required this.da,
    required this.factures,
    this.visitsEstimated = false,
    this.universe,
    this.activeClients,
    this.activationRate,
  });

  final Decimal nbBl;
  final Decimal visitsPlanned;
  final Decimal visitsDone;
  final Decimal visitsProductive;
  final bool visitsEstimated;
  final Decimal? universe;
  final Decimal? activeClients;
  final Decimal? activationRate;
  final ObjectiveFigures caisses;
  final ObjectiveFigures da;

  /// Nb BL against its objectif.
  final ObjectiveFigures factures;

  factory ObjectivesTotals.fromJson(Map<String, dynamic> j) => ObjectivesTotals(
    nbBl: _d(j['nbBl']),
    visitsPlanned: _d(j['visitsPlanned']),
    visitsDone: _d(j['visitsDone']),
    visitsProductive: _d(j['visitsProductive']),
    visitsEstimated: j['visitsEstimated'] as bool? ?? false,
    universe: _dn(j['universe']),
    activeClients: _dn(j['activeClients']),
    activationRate: _dn(j['activationRate']),
    caisses: ObjectiveFigures.fromJson(_map(j['caisses'])),
    da: ObjectiveFigures.fromJson(_map(j['da'])),
    factures: ObjectiveFigures.fromJson(_map(j['factures'])),
  );

  @override
  List<Object?> get props => [
    nbBl,
    visitsPlanned,
    visitsDone,
    visitsProductive,
    visitsEstimated,
    universe,
    activeClients,
    activationRate,
    caisses,
    da,
    factures,
  ];
}

/// `GET /stats/objectives?period=`: the month follow-up of the caller's
/// natural scope (a seller or pré-vendeur: himself). Canals and comparisons
/// are not read by the app.
class ObjectivesStats extends Equatable {
  const ObjectivesStats({
    required this.period,
    required this.scope,
    required this.calendar,
    required this.totals,
    this.subject,
    this.targetsAvailable = false,
    this.products = const [],
    this.families = const [],
  });

  final String period;
  final String scope;
  final StatsSubject? subject;
  final StatsCalendar calendar;

  /// False without the INCENTIVES module: every objectif and % is null.
  final bool targetsAvailable;
  final ObjectivesTotals totals;
  final List<ObjectiveRow> products;
  final List<ObjectiveRow> families;

  factory ObjectivesStats.fromJson(Map<String, dynamic> j) => ObjectivesStats(
    period: j['period'] as String,
    scope: j['scope'] as String,
    subject: StatsSubject.fromJson(j['subject']),
    calendar: StatsCalendar.fromJson(_map(j['calendar'])),
    targetsAvailable: j['targetsAvailable'] as bool? ?? false,
    totals: ObjectivesTotals.fromJson(_map(j['totals'])),
    products: _list(j['products'], ObjectiveRow.fromJson),
    families: _list(j['families'], ObjectiveRow.fromJson),
  );

  @override
  List<Object?> get props => [
    period,
    scope,
    subject,
    calendar,
    targetsAvailable,
    totals,
    products,
    families,
  ];
}

/// `GET /stats/members/:userId?period=`: a member page.
class MemberStats extends Equatable {
  const MemberStats({
    required this.period,
    required this.member,
    required this.calendar,
    this.holds = MemberHolds.none,
    this.targetsAvailable = false,
    this.cards = const [],
    this.products = const [],
    this.families = const [],
  });

  final String period;
  final HomePerson member;
  final StatsCalendar calendar;

  /// Phase 41b: the posts and the truck he holds now.
  final MemberHolds holds;
  final bool targetsAvailable;
  final List<KpiCardData> cards;
  final List<ObjectiveRow> products;
  final List<ObjectiveRow> families;

  factory MemberStats.fromJson(Map<String, dynamic> j) => MemberStats(
    period: j['period'] as String,
    member: HomePerson.fromJson(_map(j['member'])),
    calendar: StatsCalendar.fromJson(_map(j['calendar'])),
    holds: MemberHolds.fromJson(j['holds']),
    targetsAvailable: j['targetsAvailable'] as bool? ?? false,
    cards: _list(j['cards'], KpiCardData.fromJson),
    products: _list(j['products'], ObjectiveRow.fromJson),
    families: _list(j['families'], ObjectiveRow.fromJson),
  );

  @override
  List<Object?> get props => [
    period,
    member,
    calendar,
    holds,
    targetsAvailable,
    cards,
    products,
    families,
  ];
}
