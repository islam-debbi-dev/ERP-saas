import 'package:decimal/decimal.dart';

import '../helpers/money.dart';

/// Input of the offline pricing engine (phase 47). The JSON shapes are the ones of
/// `packages/shared/src/basket-pricing.ts`; every number is a string.

/// The errors the API would throw while pricing a basket.
class BasketPricingException implements Exception {
  const BasketPricingException(
    this.code, {
    this.rule,
    this.productId,
    this.unitId,
  });

  /// `INVALID_PRODUCT_UNITS` or `PRICE_MISSING`, like the API's error codes.
  final String code;

  /// `unit_not_on_product` or `whole_quantity_required` for INVALID_PRODUCT_UNITS.
  final String? rule;
  final String? productId;
  final String? unitId;

  @override
  String toString() =>
      'BasketPricingException($code${rule == null ? '' : ', $rule'})';
}

class BasketUnitPrice {
  const BasketUnitPrice(this.priceLevelId, this.priceHt);
  final String priceLevelId;
  final Decimal priceHt;

  factory BasketUnitPrice.fromJson(Map<String, dynamic> json) =>
      BasketUnitPrice(
        json['priceLevelId'] as String,
        Money.parse(json['priceHt'] as String),
      );
}

class BasketUnit {
  const BasketUnit({
    required this.unitId,
    required this.unitCode,
    required this.factorToBase,
    this.unitName,
    this.prices = const [],
  });

  final String unitId;
  final String unitCode;
  final String? unitName;
  final Decimal factorToBase;
  final List<BasketUnitPrice> prices;

  /// [quantity] of this unit in the base unit, to 3 decimals.
  Decimal toBase(Decimal quantity) => Qty.round3(quantity * factorToBase);

  Decimal? priceAt(String? priceLevelId) {
    if (priceLevelId == null) return null;
    for (final p in prices) {
      if (p.priceLevelId == priceLevelId) return p.priceHt;
    }
    return null;
  }

  factory BasketUnit.fromJson(Map<String, dynamic> json) => BasketUnit(
    unitId: json['unitId'] as String,
    unitCode: json['unitCode'] as String,
    unitName: json['unitName'] as String?,
    factorToBase: Qty.parse(json['factorToBase'] as String),
    prices: [
      for (final p in json['prices'] as List<dynamic>)
        BasketUnitPrice.fromJson(p as Map<String, dynamic>),
    ],
  );
}

class BasketProduct {
  const BasketProduct({
    required this.id,
    required this.designation,
    required this.tvaRate,
    this.brandId,
    this.categoryId,
    this.allowsDecimal = true,
    this.units = const [],
  });

  final String id;
  final String designation;
  final String? brandId;
  final String? categoryId;
  final Decimal tvaRate;

  /// Whether the base unit takes fractions (kg); false for counted goods.
  final bool allowsDecimal;
  final List<BasketUnit> units;

  BasketUnit? unitOf(String unitId) {
    for (final u in units) {
      if (u.unitId == unitId) return u;
    }
    return null;
  }

  factory BasketProduct.fromJson(Map<String, dynamic> json) => BasketProduct(
    id: json['id'] as String,
    designation: json['designation'] as String,
    brandId: json['brandId'] as String?,
    categoryId: json['categoryId'] as String?,
    tvaRate: Money.parse(json['tvaRate'] as String),
    allowsDecimal: json['allowsDecimal'] as bool? ?? true,
    units: [
      for (final u in json['units'] as List<dynamic>)
        BasketUnit.fromJson(u as Map<String, dynamic>),
    ],
  );
}

class BasketLine {
  const BasketLine({
    required this.productId,
    required this.unitId,
    required this.qty,
    this.discountPct,
  });

  final String productId;
  final String unitId;
  final Decimal qty;

  /// The remise typed by the user; null = 0.
  final Decimal? discountPct;

  factory BasketLine.fromJson(Map<String, dynamic> json) => BasketLine(
    productId: json['productId'] as String,
    unitId: json['unitId'] as String,
    qty: Qty.parse(json['qty'] as String),
    discountPct: Money.parseOrNull(json['discountPct'] as String?),
  );
}

/// A promotion as the engine needs it (`PromotionRule` of the shared package).
class BasketPromotion {
  const BasketPromotion({
    required this.id,
    required this.name,
    required this.type,
    required this.priority,
    required this.createdAt,
    required this.validFrom,
    required this.validTo,
    required this.active,
    required this.clientScope,
    this.priceLevelId,
    this.sectorId,
    this.clientIds = const [],
    this.buyProductId,
    this.buyQtyBase,
    this.freeProductId,
    this.freeUnitId,
    this.freeQty,
    this.repeatable = false,
    this.target,
    this.productIds = const [],
    this.brandId,
    this.categoryIds = const [],
    this.discountPct,
    this.minQtyBase,
  });

  final String id;
  final String name;

  /// `FREE_UNITS` or `PERCENT_DISCOUNT`.
  final String type;
  final int priority;

  /// ISO instant: the oldest wins the last tie.
  final String createdAt;

  /// Algiers days `YYYY-MM-DD`, both included.
  final String validFrom;
  final String validTo;
  final bool active;

  /// `ALL`, `PRICE_LEVEL`, `SECTOR` or `CLIENTS`.
  final String clientScope;
  final String? priceLevelId;
  final String? sectorId;
  final List<String> clientIds;
  final String? buyProductId;
  final Decimal? buyQtyBase;
  final String? freeProductId;
  final String? freeUnitId;
  final Decimal? freeQty;
  final bool repeatable;

  /// `PRODUCTS`, `BRAND` or `CATEGORY`.
  final String? target;
  final List<String> productIds;
  final String? brandId;
  final List<String> categoryIds;
  final Decimal? discountPct;
  final Decimal? minQtyBase;

  bool get isFreeUnits => type == 'FREE_UNITS';

  factory BasketPromotion.fromJson(Map<String, dynamic> json) {
    List<String> strings(String key) => [
      for (final v in (json[key] as List<dynamic>? ?? const [])) v as String,
    ];
    return BasketPromotion(
      id: json['id'] as String,
      name: json['name'] as String,
      type: json['type'] as String,
      priority: json['priority'] as int,
      createdAt: json['createdAt'] as String,
      validFrom: json['validFrom'] as String,
      validTo: json['validTo'] as String,
      active: json['active'] as bool,
      clientScope: json['clientScope'] as String,
      priceLevelId: json['priceLevelId'] as String?,
      sectorId: json['sectorId'] as String?,
      clientIds: strings('clientIds'),
      buyProductId: json['buyProductId'] as String?,
      buyQtyBase: Money.parseOrNull(json['buyQtyBase'] as String?),
      freeProductId: json['freeProductId'] as String?,
      freeUnitId: json['freeUnitId'] as String?,
      freeQty: Money.parseOrNull(json['freeQty'] as String?),
      repeatable: json['repeatable'] as bool? ?? false,
      target: json['target'] as String?,
      productIds: strings('productIds'),
      brandId: json['brandId'] as String?,
      categoryIds: strings('categoryIds'),
      discountPct: Money.parseOrNull(json['discountPct'] as String?),
      minQtyBase: Money.parseOrNull(json['minQtyBase'] as String?),
    );
  }
}

class BasketInput {
  const BasketInput({
    required this.day,
    required this.priceLevelId,
    required this.assujettiTva,
    required this.promotionsEnabled,
    required this.products,
    required this.promotions,
    required this.lines,
    this.clientId,
    this.sectorId,
  });

  /// The Algiers day the promotions apply (`YYYY-MM-DD`).
  final String day;
  final String? clientId;
  final String? priceLevelId;
  final String? sectorId;
  final bool assujettiTva;
  final bool promotionsEnabled;
  final List<BasketProduct> products;
  final List<BasketPromotion> promotions;
  final List<BasketLine> lines;

  factory BasketInput.fromJson(Map<String, dynamic> json) => BasketInput(
    day: json['day'] as String,
    clientId: json['clientId'] as String?,
    priceLevelId: json['priceLevelId'] as String?,
    sectorId: json['sectorId'] as String?,
    assujettiTva: json['assujettiTva'] as bool,
    promotionsEnabled: json['promotionsEnabled'] as bool,
    products: [
      for (final p in json['products'] as List<dynamic>)
        BasketProduct.fromJson(p as Map<String, dynamic>),
    ],
    promotions: [
      for (final p in json['promotions'] as List<dynamic>)
        BasketPromotion.fromJson(p as Map<String, dynamic>),
    ],
    lines: [
      for (final l in json['lines'] as List<dynamic>)
        BasketLine.fromJson(l as Map<String, dynamic>),
    ],
  );
}
