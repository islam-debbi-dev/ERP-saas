import 'package:decimal/decimal.dart';

import '../../../core/models/paginated.dart';
import '../../../core/network/api_result.dart';
import '../../catalog/data/models/product.dart';
import '../../catalog/data/pick_source.dart';
import 'load_requests_repository.dart';

/// What can be asked for: the products carry the dépôt's quantity.
class LoadRequestPickSource extends PickSource {
  LoadRequestPickSource(this._repo);

  final LoadRequestsRepository _repo;
  final _available = <String, Decimal>{};

  @override
  Future<ApiResult<Paginated<Product>>> page({
    String? search,
    String? cursor,
  }) async {
    switch (await _repo.products(search: search, cursor: cursor)) {
      case Failure(:final error):
        return ApiResult.failure(error);
      case Success(:final data):
        for (final p in data.items) {
          _available[p.product.id] = p.available;
        }
        return ApiResult.success(
          Paginated(
            items: [for (final p in data.items) p.product],
            nextCursor: data.nextCursor,
          ),
        );
    }
  }

  @override
  Future<ApiResult<BarcodeMatch>> byBarcode(String code) async {
    switch (await _repo.productByBarcode(code)) {
      case Failure(:final error):
        return ApiResult.failure(error);
      case Success(data: (final product, final match)):
        _available[product.product.id] = product.available;
        return ApiResult.success(match);
    }
  }

  @override
  Future<ApiResult<Map<String, Decimal>>>? stock() => null;

  @override
  Decimal? availableOf(String productId) => _available[productId];
}
