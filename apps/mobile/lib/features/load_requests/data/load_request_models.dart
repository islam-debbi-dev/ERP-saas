import 'package:decimal/decimal.dart';

import '../../../core/models/product_unit.dart';
import '../../catalog/data/models/product.dart';
import '../../stock_transfers/data/transfer_models.dart';

/// `LoadRequestStatus` of the API.
class LoadRequestStatus {
  LoadRequestStatus._();

  static const pending = 'PENDING';
  static const accepted = 'ACCEPTED';
  static const refused = 'REFUSED';
  static const cancelled = 'CANCELLED';
}

DateTime _date(Object? v) => DateTime.parse(v! as String);
DateTime? _dateOrNull(Object? v) => v == null ? null : _date(v);
Decimal _qty(Object? v) => Decimal.parse(v! as String);
Map<String, dynamic> _map(Object? v) => v! as Map<String, dynamic>;
List<Map<String, dynamic>> _maps(Object? v) => [
  for (final e in v as List<dynamic>? ?? const []) _map(e),
];

/// `{ id, name, code }` of a truck, or `{ id, name }` of a dépôt.
class LoadRequestPlace {
  const LoadRequestPlace({required this.id, required this.name, this.code});

  final String id;
  final String name;
  final String? code;

  factory LoadRequestPlace.fromJson(Map<String, dynamic> json) =>
      LoadRequestPlace(
        id: json['id'] as String,
        name: json['name'] as String,
        code: json['code'] as String?,
      );
}

/// The chargement made by acceptance.
class LoadRequestTransfer {
  const LoadRequestTransfer({
    required this.id,
    required this.status,
    this.number,
  });

  final String id;
  final String? number;
  final String status;

  factory LoadRequestTransfer.fromJson(Map<String, dynamic> json) =>
      LoadRequestTransfer(
        id: json['id'] as String,
        number: json['number'] as String?,
        status: json['status'] as String,
      );

  static LoadRequestTransfer? orNull(Object? json) =>
      json == null ? null : LoadRequestTransfer.fromJson(_map(json));
}

/// One asked product, in the asked unit.
class LoadRequestLine {
  const LoadRequestLine({
    required this.productId,
    required this.reference,
    required this.designation,
    required this.unitId,
    required this.unitCode,
    required this.qty,
    this.loadedQty,
  });

  final String productId;
  final String reference;
  final String designation;
  final String unitId;
  final String unitCode;
  final Decimal qty;

  /// Null until accepted.
  final Decimal? loadedQty;

  bool get changed => loadedQty != null && loadedQty != qty;
  bool get notLoaded => loadedQty == Decimal.zero;

  factory LoadRequestLine.fromJson(Map<String, dynamic> json) =>
      LoadRequestLine(
        productId: json['productId'] as String,
        reference: json['reference'] as String,
        designation: json['designation'] as String,
        unitId: json['unitId'] as String,
        unitCode: json['unitCode'] as String,
        qty: _qty(json['qty']),
        loadedQty: json['loadedQty'] == null ? null : _qty(json['loadedQty']),
      );
}

/// A request as its requester sees it (`LoadRequestMineItemDto`).
class LoadRequestItem {
  const LoadRequestItem({
    required this.id,
    required this.status,
    required this.version,
    required this.createdAt,
    required this.updatedAt,
    this.note,
    this.refuseReason,
    this.decidedAt,
    this.cancelledAt,
    this.transfer,
    this.lines = const [],
  });

  final String id;
  final String status;
  final int version;
  final String? note;
  final String? refuseReason;
  final DateTime createdAt;
  final DateTime updatedAt;
  final DateTime? decidedAt;
  final DateTime? cancelledAt;
  final LoadRequestTransfer? transfer;
  final List<LoadRequestLine> lines;

  bool get isPending => status == LoadRequestStatus.pending;
  bool get isAccepted => status == LoadRequestStatus.accepted;
  bool get isRefused => status == LoadRequestStatus.refused;
  bool get transferCancelled => transfer?.status == TransferStatus.cancelled;

  factory LoadRequestItem.fromJson(Map<String, dynamic> json) =>
      LoadRequestItem(
        id: json['id'] as String,
        status: json['status'] as String,
        version: json['version'] as int,
        note: json['note'] as String?,
        refuseReason: json['refuseReason'] as String?,
        createdAt: _date(json['createdAt']),
        updatedAt: _date(json['updatedAt']),
        decidedAt: _dateOrNull(json['decidedAt']),
        cancelledAt: _dateOrNull(json['cancelledAt']),
        transfer: LoadRequestTransfer.orNull(json['transfer']),
        lines: [
          for (final l in _maps(json['lines'])) LoadRequestLine.fromJson(l),
        ],
      );
}

/// `GET /load-requests/mine`. Without a truck: nulls and nothing.
class LoadRequestMine {
  const LoadRequestMine({
    this.vehicle,
    this.warehouse,
    this.pending,
    this.recent = const [],
  });

  final LoadRequestPlace? vehicle;
  final LoadRequestPlace? warehouse;
  final LoadRequestItem? pending;

  /// The last 10 handled, newest first.
  final List<LoadRequestItem> recent;

  factory LoadRequestMine.fromJson(Map<String, dynamic> json) =>
      LoadRequestMine(
        vehicle: json['vehicle'] == null
            ? null
            : LoadRequestPlace.fromJson(_map(json['vehicle'])),
        warehouse: json['warehouse'] == null
            ? null
            : LoadRequestPlace.fromJson(_map(json['warehouse'])),
        pending: json['pending'] == null
            ? null
            : LoadRequestItem.fromJson(_map(json['pending'])),
        recent: [
          for (final r in _maps(json['recent'])) LoadRequestItem.fromJson(r),
        ],
      );
}

/// A row of the magasinier's list.
class LoadRequestSummary {
  const LoadRequestSummary({
    required this.id,
    required this.status,
    required this.truck,
    required this.requesterName,
    required this.createdAt,
    required this.updatedAt,
    required this.version,
    required this.lineCount,
    this.decidedAt,
  });

  final String id;
  final String status;
  final LoadRequestPlace truck;
  final String requesterName;
  final DateTime createdAt;
  final DateTime updatedAt;
  final int version;
  final int lineCount;
  final DateTime? decidedAt;

  factory LoadRequestSummary.fromJson(Map<String, dynamic> json) =>
      LoadRequestSummary(
        id: json['id'] as String,
        status: json['status'] as String,
        truck: LoadRequestPlace.fromJson(_map(json['truck'])),
        requesterName: _map(json['requester'])['fullName'] as String,
        createdAt: _date(json['createdAt']),
        updatedAt: _date(json['updatedAt']),
        version: json['version'] as int,
        lineCount: json['lineCount'] as int,
        decidedAt: _dateOrNull(json['decidedAt']),
      );
}

/// A line of the magasinier's detail, with what the dépôt has now.
class LoadRequestDetailLine extends LoadRequestLine {
  const LoadRequestDetailLine({
    required super.productId,
    required super.reference,
    required super.designation,
    required super.unitId,
    required super.unitCode,
    required super.qty,
    super.loadedQty,
    required this.factorToBase,
    required this.available,
  });

  final Decimal factorToBase;

  /// In the base unit.
  final Decimal available;

  factory LoadRequestDetailLine.fromJson(Map<String, dynamic> json) {
    final line = LoadRequestLine.fromJson(json);
    return LoadRequestDetailLine(
      productId: line.productId,
      reference: line.reference,
      designation: line.designation,
      unitId: line.unitId,
      unitCode: line.unitCode,
      qty: line.qty,
      loadedQty: line.loadedQty,
      factorToBase: _qty(json['factorToBase']),
      available: _qty(json['available']),
    );
  }
}

/// `GET /load-requests/:id`.
class LoadRequestDetail {
  const LoadRequestDetail({
    required this.id,
    required this.status,
    required this.truck,
    required this.requesterName,
    required this.warehouse,
    required this.version,
    required this.createdAt,
    required this.updatedAt,
    this.decidedAt,
    this.cancelledAt,
    this.note,
    this.refuseReason,
    this.transfer,
    this.lines = const [],
  });

  final String id;
  final String status;
  final LoadRequestPlace truck;
  final String requesterName;
  final LoadRequestPlace warehouse;
  final int version;
  final DateTime createdAt;
  final DateTime updatedAt;
  final DateTime? decidedAt;
  final DateTime? cancelledAt;
  final String? note;
  final String? refuseReason;
  final LoadRequestTransfer? transfer;
  final List<LoadRequestDetailLine> lines;

  bool get isPending => status == LoadRequestStatus.pending;
  bool get transferCancelled => transfer?.status == TransferStatus.cancelled;

  factory LoadRequestDetail.fromJson(Map<String, dynamic> json) =>
      LoadRequestDetail(
        id: json['id'] as String,
        status: json['status'] as String,
        truck: LoadRequestPlace.fromJson(_map(json['truck'])),
        requesterName: _map(json['requester'])['fullName'] as String,
        warehouse: LoadRequestPlace.fromJson(_map(json['warehouse'])),
        version: json['version'] as int,
        createdAt: _date(json['createdAt']),
        updatedAt: _date(json['updatedAt']),
        decidedAt: _dateOrNull(json['decidedAt']),
        cancelledAt: _dateOrNull(json['cancelledAt']),
        note: json['note'] as String?,
        refuseReason: json['refuseReason'] as String?,
        transfer: LoadRequestTransfer.orNull(json['transfer']),
        lines: [
          for (final l in _maps(json['lines']))
            LoadRequestDetailLine.fromJson(l),
        ],
      );
}

/// What accept answers: the request and the dépôts left negative (WARN).
class LoadRequestAnswer {
  const LoadRequestAnswer({required this.request, this.warnings = const []});

  final LoadRequestDetail request;
  final List<StockShortage> warnings;

  factory LoadRequestAnswer.fromJson(Map<String, dynamic> json) =>
      LoadRequestAnswer(
        request: LoadRequestDetail.fromJson(_map(json['request'])),
        warnings: [
          for (final w in _maps(json['warnings'])) StockShortage.fromJson(w),
        ],
      );
}

/// A product that can be asked for, as the picker's [Product] (no price).
class RequestProduct {
  const RequestProduct({required this.product, required this.available});

  final Product product;

  /// In the dépôt, in the base unit.
  final Decimal available;

  factory RequestProduct.fromJson(Map<String, dynamic> json) {
    final units = [
      for (final u in _maps(json['units']))
        ProductUnit(
          id: u['unitId'] as String,
          unitId: u['unitId'] as String,
          unitCode: u['code'] as String,
          factorToBase: _qty(u['factorToBase']),
          barcode: u['barcode'] as String?,
          allowsDecimal: u['allowsDecimal'] as bool,
          isDefaultSale: u['isDefaultSale'] as bool,
        ),
    ];
    final base = units.where((u) => u.factorToBase == Decimal.one);
    return RequestProduct(
      product: Product(
        id: json['id'] as String,
        reference: json['reference'] as String,
        designation: json['designation'] as String,
        baseUnitId: base.isEmpty ? '' : base.first.unitId,
        tvaRate: Decimal.zero,
        units: units,
      ),
      available: _qty(json['available']),
    );
  }
}
