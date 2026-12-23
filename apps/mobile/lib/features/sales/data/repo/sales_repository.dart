import 'dart:convert';

import 'package:decimal/decimal.dart';

import '../../../../core/helpers/shared_pref_helper.dart';
import '../../../../core/models/paginated.dart';
import '../../../../core/network/api_client.dart';
import '../../../../core/network/api_result.dart';
import '../../../../core/network/idempotency_key.dart';
import '../models/pricing.dart';
import '../models/sale.dart';
import '../models/sale_summary.dart';

/// Sales of the field: price preview, van sale, my sales, packaging types,
/// and the tenant's free discount ceiling.
class SalesRepository {
  SalesRepository(this._api);

  final ApiClient _api;

  Future<ApiResult<PricingPreview>> preview({
    required String? clientId,
    required List<Map<String, dynamic>> lines,
  }) => _api.post(
    '/pricing/preview',
    data: {'clientId': clientId, 'lines': lines},
    decode: (json) => PricingPreview.fromJson(json.asMap),
  );

  /// `POST /sales/quick` (@Idempotent): draft + validation in one call.
  Future<ApiResult<SaleResult>> quickSale(
    Map<String, dynamic> body,
    IdempotencyKey key,
  ) => _api.post(
    '/sales/quick',
    data: body,
    idempotencyKey: key,
    decode: (json) => SaleResult.fromJson(json.asMap),
  );

  Future<ApiResult<Sale>> get(String id) =>
      _api.get('/sales/$id', decode: (json) => Sale.fromJson(json.asMap));

  /// The user's sales (the API scopes a seller to his own), newest first.
  Future<ApiResult<Paginated<SaleSummary>>> list({
    String? cursor,
    String? clientId,
  }) => _api.get(
    '/sales',
    query: {'cursor': cursor, 'clientId': clientId, 'limit': 30},
    decode: (json) => Paginated.fromJson(json.asMap, SaleSummary.fromJson),
  );

  /// The kinds of packaging of [tenantId]. Without an answer, the last ones this phone
  /// read, so returned crates can be entered without a connection; null when it never
  /// read them.
  Future<List<PackagingType>?> packagingTypes(String tenantId) async {
    final key = 'packaging_types_$tenantId';
    final result = await _api.get(
      '/packaging-types',
      decode: (json) => [
        for (final p in json.asList) PackagingType.fromJson(p.asMap),
      ],
    );
    if (result case Success(:final data)) {
      await SharedPrefHelper.writeData(key, jsonEncode(data));
      return data;
    }
    final kept = await SharedPrefHelper.readData(key);
    if (kept == null) return null;
    return [
      for (final p in jsonDecode(kept) as List<dynamic>)
        PackagingType.fromJson(p as Map<String, dynamic>),
    ];
  }

  /// `maxDiscountPct` of the tenant: the remise anyone may give.
  Future<ApiResult<Decimal>> maxDiscountPct() => _api.get(
    '/tenant/settings',
    decode: (json) =>
        Decimal.parse(json.asMap['maxDiscountPct'] as String? ?? '0'),
  );
}
