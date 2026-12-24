import 'package:dio/dio.dart';
import 'package:orvynt_starter/core/models/auth_user.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/core/session/session_cubit.dart';
import 'package:orvynt_starter/core/session/session_state.dart';
import 'package:orvynt_starter/features/auth/data/repo/auth_repository.dart';
import 'package:orvynt_starter/features/load_requests/data/load_requests_repository.dart';

import '../../helpers/fake_adapter.dart';

typedef Json = Map<String, dynamic>;

class FakeApi {
  FakeApi(FakeReply Function(RequestOptions o) handler)
    : adapter = FakeAdapter(handler);

  final FakeAdapter adapter;

  late final ApiClient client = ApiClient(
    dio: Dio(BaseOptions(baseUrl: 'http://api.test'))
      ..httpClientAdapter = adapter,
  );
  late final LoadRequestsRepository repo = LoadRequestsRepository(client);

  List<SentRequest> of(String path, [String? method]) => [
    for (final r in adapter.sent)
      if (r.path == path && (method == null || r.method == method)) r,
  ];
}

class TestSession extends SessionCubit {
  TestSession([AuthUser? user]) : super(AuthRepository(ApiClient(dio: Dio()))) {
    become(user);
  }

  void become(AuthUser? user) => emit(
    user == null ? const SessionState.signedOut() : SessionState.signedIn(user),
  );
}

AuthUser person({
  String id = 'u1',
  String role = Role.seller,
  List<String> permissions = const [Permission.loadRequest],
  List<String> features = const [Feature.mobileApp, Feature.warehouses],
}) => AuthUser(
  id: id,
  fullName: id,
  role: role,
  tenantId: 't',
  tenantName: 'Grossiste Demo',
  edition: 'DISTRIBUTION',
  permissions: permissions,
  features: features,
);

Json lineJson(
  String productId, {
  String qty = '10.000',
  String unitId = 'u-crt',
  String? loaded,
}) => {
  'productId': productId,
  'reference': 'REF-$productId',
  'designation': 'Product $productId',
  'unitId': unitId,
  'unitCode': unitId == 'u-crt' ? 'CRT' : 'PCE',
  'qty': qty,
  'loadedQty': loaded,
};

Json itemJson(
  String id, {
  String status = 'PENDING',
  int version = 1,
  String? note,
  String createdAt = '2026-12-20T08:00:00.000Z',
  String? decidedAt,
  List<Json>? lines,
}) => {
  'id': id,
  'status': status,
  'version': version,
  'note': note,
  'refuseReason': null,
  'createdAt': createdAt,
  'updatedAt': decidedAt ?? createdAt,
  'decidedAt': decidedAt,
  'cancelledAt': null,
  'transfer': null,
  'lines': lines ?? [lineJson('a')],
};

Json mineJson({Json? pending, List<Json> recent = const []}) => {
  'vehicle': {'id': 'v1', 'name': 'Camion 1', 'code': null},
  'warehouse': {'id': 'd1', 'name': 'Depot'},
  'pending': pending,
  'recent': recent,
};

/// Carton of 24 (whole) and piece.
Json productJson(String id, {String available = '240.000'}) => {
  'id': id,
  'reference': 'REF-$id',
  'designation': 'Product $id',
  'baseUnitCode': 'PCE',
  'units': [
    {
      'unitId': 'u-pce',
      'code': 'PCE',
      'factorToBase': '1.000',
      'barcode': 'B-$id',
      'allowsDecimal': false,
      'isDefaultSale': false,
    },
    {
      'unitId': 'u-crt',
      'code': 'CRT',
      'factorToBase': '24.000',
      'barcode': 'C-$id',
      'allowsDecimal': false,
      'isDefaultSale': true,
    },
  ],
  'available': available,
};

Json page(List<Json> items, [String? next]) => {
  'items': items,
  'nextCursor': next,
};

Json detailJson({
  int version = 1,
  String status = 'PENDING',
  List<Json>? lines,
}) => {
  'id': 'r1',
  'status': status,
  'truck': {'id': 'v1', 'name': 'Camion 1', 'code': null},
  'requester': {'id': 'u1', 'fullName': 'Karim'},
  'createdAt': '2026-12-20T08:00:00.000Z',
  'updatedAt': '2026-12-20T08:00:00.000Z',
  'version': version,
  'decidedAt': null,
  'warehouse': {'id': 'd1', 'name': 'Depot'},
  'note': null,
  'refuseReason': null,
  'cancelledAt': null,
  'transfer': null,
  'lines': lines ?? [detailLine('a'), detailLine('b', qty: '5.000')],
};

Json detailLine(
  String id, {
  String qty = '10.000',
  String available = '100.000',
  String factor = '24.000',
  String unitId = 'u-crt',
}) => {
  ...lineJson(id, qty: qty, unitId: unitId),
  'factorToBase': factor,
  'available': available,
};

const lost = FakeReply.fail(DioExceptionType.receiveTimeout);

FakeReply refused(String code, [Json? details]) => FakeReply(409, {
  'code': code,
  'message': code,
  if (details != null) 'details': details,
});
