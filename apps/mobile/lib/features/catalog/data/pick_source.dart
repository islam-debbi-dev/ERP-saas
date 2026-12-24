import 'package:decimal/decimal.dart';

import '../../../core/models/paginated.dart';
import '../../../core/network/api_result.dart';
import 'models/product.dart';
import 'repo/catalog_repository.dart';

/// Where the product picker reads its products and their stock.
abstract class PickSource {
  Future<ApiResult<Paginated<Product>>> page({String? search, String? cursor});

  Future<ApiResult<BarcodeMatch>> byBarcode(String code);

  /// A separate stock read, or null when there is none.
  Future<ApiResult<Map<String, Decimal>>>? stock();

  /// Base quantity that came with the product itself.
  Decimal? availableOf(String productId) => null;
}

/// The catalogue and the stock of one dépôt or truck.
class CatalogPickSource extends PickSource {
  CatalogPickSource(this._repo, this.warehouseId);

  final CatalogRepository _repo;
  final String? warehouseId;

  @override
  Future<ApiResult<Paginated<Product>>> page({
    String? search,
    String? cursor,
  }) =>
      _repo.products(search: search, warehouseId: warehouseId, cursor: cursor);

  @override
  Future<ApiResult<BarcodeMatch>> byBarcode(String code) =>
      _repo.byBarcode(code);

  @override
  Future<ApiResult<Map<String, Decimal>>>? stock() =>
      warehouseId == null ? null : _repo.stockOf(warehouseId!);
}
