import '../../../core/models/paginated.dart';
import '../../../core/network/api_client.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/api_result.dart';
import '../../../core/network/idempotency_key.dart';
import '../../catalog/data/models/product.dart';
import 'load_request_models.dart';

/// Loading requests (`/load-requests`). Quantities only, never a cost.
class LoadRequestsRepository {
  LoadRequestsRepository(this._api);

  final ApiClient _api;

  static const _path = '/load-requests';

  Future<ApiResult<LoadRequestMine>> mine() => _api.get(
    '$_path/mine',
    decode: (json) => LoadRequestMine.fromJson(json.asMap),
  );

  Future<ApiResult<Paginated<RequestProduct>>> products({
    String? search,
    String? barcode,
    String? cursor,
    int limit = 30,
  }) => _api.get(
    '$_path/products',
    query: {
      'q': (search == null || search.trim().isEmpty) ? null : search.trim(),
      'barcode': barcode,
      'cursor': cursor,
      'limit': limit,
    },
    decode: (json) => Paginated.fromJson(json.asMap, RequestProduct.fromJson),
  );

  /// The product with its scanned unit; NOT_FOUND like the catalogue.
  Future<ApiResult<(RequestProduct, BarcodeMatch)>> productByBarcode(
    String code,
  ) async {
    final result = await products(barcode: code);
    switch (result) {
      case Failure(:final error):
        return ApiResult.failure(error);
      case Success(:final data):
        for (final p in data.items) {
          for (final u in p.product.units) {
            if (u.barcode == code) {
              return ApiResult.success((
                p,
                BarcodeMatch(product: p.product, unit: u),
              ));
            }
          }
        }
        return const ApiResult.failure(
          ApiError(kind: ApiErrorKind.server, code: 'NOT_FOUND'),
        );
    }
  }

  Future<ApiResult<LoadRequestItem>> create(
    Map<String, dynamic> body, {
    required IdempotencyKey key,
  }) => _api.post(_path, data: body, idempotencyKey: key, decode: _item);

  Future<ApiResult<LoadRequestItem>> update(
    String id,
    Map<String, dynamic> body,
  ) => _api.put('$_path/$id', data: body, decode: _item);

  Future<ApiResult<LoadRequestItem>> cancel(
    String id, {
    required IdempotencyKey key,
  }) => _api.post('$_path/$id/cancel', idempotencyKey: key, decode: _item);

  /// Every pending request in reach, oldest first.
  Future<ApiResult<List<LoadRequestSummary>>> pending() async {
    final out = <LoadRequestSummary>[];
    String? cursor;
    do {
      final r = await _api.get(
        _path,
        query: {'status': 'PENDING', 'cursor': cursor, 'limit': 100},
        decode: (json) =>
            Paginated.fromJson(json.asMap, LoadRequestSummary.fromJson),
      );
      switch (r) {
        case Failure(:final error):
          return ApiResult.failure(error);
        case Success(:final data):
          out.addAll(data.items);
          cursor = data.hasMore ? data.nextCursor : null;
      }
    } while (cursor != null);
    return ApiResult.success(out);
  }

  /// Accepted, refused and cancelled, newest first.
  Future<ApiResult<Paginated<LoadRequestSummary>>> handled({String? cursor}) =>
      _api.get(
        _path,
        query: {'status': 'HANDLED', 'cursor': cursor, 'limit': 20},
        decode: (json) =>
            Paginated.fromJson(json.asMap, LoadRequestSummary.fromJson),
      );

  Future<ApiResult<int>> count() =>
      _api.get('$_path/count', decode: (json) => json.asMap['pending'] as int);

  /// Codes of the units counted with decimals.
  Future<ApiResult<Set<String>>> decimalUnits() => _api.get(
    '/units',
    decode: (json) => {
      for (final u in json.asList)
        if (u.asMap['allowsDecimal'] == true) u.asMap['code'] as String,
    },
  );

  Future<ApiResult<LoadRequestDetail>> get(String id) =>
      _api.get('$_path/$id', decode: _detail);

  Future<ApiResult<LoadRequestAnswer>> accept(
    String id,
    Map<String, dynamic> body, {
    required IdempotencyKey key,
  }) => _api.post(
    '$_path/$id/accept',
    data: body,
    idempotencyKey: key,
    decode: (json) => LoadRequestAnswer.fromJson(json.asMap),
  );

  Future<ApiResult<LoadRequestDetail>> refuse(
    String id,
    Map<String, dynamic> body, {
    required IdempotencyKey key,
  }) => _api.post(
    '$_path/$id/refuse',
    data: body,
    idempotencyKey: key,
    decode: _detail,
  );

  static LoadRequestItem _item(Object? json) =>
      LoadRequestItem.fromJson(json.asMap);

  static LoadRequestDetail _detail(Object? json) =>
      LoadRequestDetail.fromJson(json.asMap);
}
