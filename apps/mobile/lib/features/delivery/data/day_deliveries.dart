import 'package:decimal/decimal.dart';
import 'package:equatable/equatable.dart';

import '../../../core/models/json_converters.dart';
import '../../../core/network/api_client.dart';
import '../../../core/network/api_result.dart';
import '../../today/data/models/today.dart';

/// `GET /me/deliveries?date=` (phase 40d, `MeDeliveriesDto`): what the
/// livreur delivers on one date, grouped by pré-vendeur in route order. The
/// counts and totals are the API's.
class DayDeliveries extends Equatable {
  const DayDeliveries({
    required this.date,
    required this.orderCount,
    required this.deliveredCount,
    required this.totalTtc,
    this.groups = const [],
  });

  final String date;
  final int orderCount;
  final int deliveredCount;

  /// Sum of the commandes (what was ordered).
  final Decimal totalTtc;
  final List<DeliveryGroup> groups;

  factory DayDeliveries.fromJson(Map<String, dynamic> j) => DayDeliveries(
    date: j['date'] as String,
    orderCount: j['orderCount'] as int,
    deliveredCount: j['deliveredCount'] as int,
    totalTtc: Decimal.parse(j['totalTtc'] as String),
    groups: [
      for (final g in j['groups'] as List<dynamic>)
        DeliveryGroup.fromJson(g as Map<String, dynamic>),
    ],
  );

  @override
  List<Object?> get props => [
    date,
    orderCount,
    deliveredCount,
    totalTtc,
    groups,
  ];
}

/// `MeDeliveriesGroupDto`: the late ones first, then one group per
/// pré-vendeur, the others (null [preVendeur]), the undated ones last.
class DeliveryGroup extends Equatable {
  const DeliveryGroup({
    required this.orderCount,
    required this.totalTtc,
    this.preVendeur,
    this.late = false,
    this.undated = false,
    this.orders = const [],
  });

  final UserRef? preVendeur;
  final bool late;
  final bool undated;
  final int orderCount;
  final Decimal totalTtc;
  final List<DeliveryOrder> orders;

  factory DeliveryGroup.fromJson(Map<String, dynamic> j) => DeliveryGroup(
    preVendeur: j['preVendeur'] == null
        ? null
        : UserRef.fromJson(j['preVendeur'] as Map<String, dynamic>),
    late: j['late'] as bool? ?? false,
    undated: j['undated'] as bool? ?? false,
    orderCount: j['orderCount'] as int,
    totalTtc: Decimal.parse(j['totalTtc'] as String),
    orders: [
      for (final o in j['orders'] as List<dynamic>)
        DeliveryOrder.fromJson(o as Map<String, dynamic>),
    ],
  );

  @override
  List<Object?> get props => [
    preVendeur?.id,
    late,
    undated,
    orderCount,
    totalTtc,
    orders,
  ];
}

/// `MeDeliveryOrderDto`.
class DeliveryOrder extends Equatable {
  const DeliveryOrder({
    required this.id,
    required this.status,
    required this.client,
    required this.totalTtc,
    this.number,
    this.position,
    this.requestedDate,
    this.seller,
    this.lineCount = 0,
    this.deliveredAt,
    this.saleId,
  });

  final String id;
  final String? number;

  /// `CONFIRMED` or `DELIVERED`.
  final String status;

  /// Rank in the pré-vendeur's route of the day it was confirmed; null =
  /// not on it.
  final int? position;
  final String? requestedDate;
  final UserRef? seller;
  final StopClient client;
  final Decimal totalTtc;
  final int lineCount;
  final DateTime? deliveredAt;

  /// The BL, once delivered.
  final String? saleId;

  bool get delivered => status == 'DELIVERED';

  factory DeliveryOrder.fromJson(Map<String, dynamic> j) => DeliveryOrder(
    id: j['id'] as String,
    number: j['number'] as String?,
    status: j['status'] as String,
    position: j['position'] as int?,
    requestedDate: j['requestedDate'] as String?,
    seller: j['seller'] == null
        ? null
        : UserRef.fromJson(j['seller'] as Map<String, dynamic>),
    client: StopClient.fromJson(j['client'] as Map<String, dynamic>),
    totalTtc: Decimal.parse(j['totalTtc'] as String),
    lineCount: j['lineCount'] as int? ?? 0,
    deliveredAt: j['deliveredAt'] == null
        ? null
        : DateTime.parse(j['deliveredAt'] as String),
    saleId: (j['sale'] as Map<String, dynamic>?)?['id'] as String?,
  );

  @override
  List<Object?> get props => [
    id,
    number,
    status,
    position,
    requestedDate,
    seller?.id,
    client.id,
    totalTtc,
    lineCount,
    deliveredAt,
    saleId,
  ];
}

/// The livreur's day (`@Roles LIVREUR, SELLER`).
class DayDeliveriesRepository {
  DayDeliveriesRepository(this._api);

  final ApiClient _api;

  /// [date] omitted = today on the API's clock.
  Future<ApiResult<DayDeliveries>> day({String? date}) => _api.get(
    '/me/deliveries',
    query: {'date': date},
    decode: (json) => DayDeliveries.fromJson(json.asMap),
  );
}
