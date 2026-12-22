import 'package:decimal/decimal.dart';

import '../../features/sales/data/models/pricing.dart';
import '../helpers/money.dart';
import 'basket_models.dart';

export 'basket_models.dart';

/// Prices a basket with no network, to the same centime as `POST /pricing/preview`
/// (phase 47). A port of `priceBasket` in `packages/shared/src/basket-pricing.ts`, which
/// the golden vectors in `test/fixtures/pricing-vectors.json` keep honest.
///
/// Money and quantities are [Decimal], never `double`. Throws [BasketPricingException]
/// where the API would answer an error.
PricingPreview priceBasket(BasketInput input) {
  final products = {for (final p in input.products) p.id: p};
  final typed = [
    for (final l in input.lines)
      _SnapInput(l.productId, l.unitId, l.qty, l.discountPct ?? Decimal.zero),
  ];
  final base = _snapshot(
    products,
    typed,
    input.priceLevelId,
    input.assujettiTva,
  );
  // The API fills the free product from the bought one when a promotion leaves it empty.
  final rules = input.promotions;
  PricingPreview finish(List<_Snap> lines, List<int> inputIndex) {
    final totals = _totalLines(lines, input.assujettiTva);
    return PricingPreview(
      assujettiTva: input.assujettiTva,
      totalHt: Money.round2(totals.ht),
      totalTva: Money.round2(totals.tva),
      totalTtc: Money.round2(totals.ht + totals.tva),
      lines: [
        for (var i = 0; i < lines.length; i++) lines[i].toLine(inputIndex[i]),
      ],
    );
  }

  if (input.lines.isEmpty || !input.promotionsEnabled || rules.isEmpty) {
    return finish(base, [for (var i = 0; i < base.length; i++) i]);
  }

  final freePrices = _freeUnitPrices(products, rules, input.priceLevelId);
  final applied = [
    for (final l in base)
      _pick(
        rules,
        _PromoLine(
          l.productId,
          products[l.productId]?.brandId,
          products[l.productId]?.categoryId,
          l.qtyBase,
          Money.round2(l.qty * l.unitPriceHt),
        ),
        input,
        freePrices,
      ),
  ];

  final freeInputs = <_FreeInput>[];
  for (var i = 0; i < base.length; i++) {
    final a = applied[i];
    if (a == null) continue;
    final line = base[i];
    line.promotionId = a.rule.id;
    line.promotionName = a.rule.name;
    if (!a.rule.isFreeUnits &&
        a.discountPct != null &&
        a.discountPct! > Decimal.zero) {
      // A typed remise of 0 (the default) takes the promotion's; another one stays as typed.
      final typedPct = typed[i].discountPct;
      if (typedPct == Decimal.zero || typedPct == a.discountPct) {
        line.discountPct = a.discountPct!;
      }
      continue;
    }
    final given = a.freeQty ?? Decimal.zero;
    final freeUnitId = a.rule.freeUnitId;
    if (given > Decimal.zero && freeUnitId != null) {
      freeInputs.add(
        _FreeInput(
          i,
          a.rule,
          _SnapInput(
            a.rule.freeProductId ?? a.rule.buyProductId ?? line.productId,
            freeUnitId,
            given,
            Decimal.zero,
            unitPriceHt: Decimal.zero,
          ),
        ),
      );
    }
  }

  final free = freeInputs.isEmpty
      ? null
      : _snapshot(
          products,
          [for (final f in freeInputs) f.line],
          input.priceLevelId,
          input.assujettiTva,
        );
  final lines = <_Snap>[];
  final inputIndex = <int>[];
  for (var i = 0; i < base.length; i++) {
    lines.add(base[i]);
    inputIndex.add(i);
    final paidPosition = lines.length;
    for (var k = 0; k < freeInputs.length; k++) {
      final f = freeInputs[k];
      if (f.after != i || free == null) continue;
      final freeLine = free[k]
        ..isFree = true
        ..promotionId = f.rule.id
        ..promotionName = f.rule.name
        ..freeOfPosition = paidPosition;
      lines.add(freeLine);
      inputIndex.add(i);
    }
  }
  for (var i = 0; i < lines.length; i++) {
    lines[i].position = i + 1;
  }
  return finish(lines, inputIndex);
}

// ------------------------------------------------------------------ snapshot

class _SnapInput {
  const _SnapInput(
    this.productId,
    this.unitId,
    this.qty,
    this.discountPct, {
    this.unitPriceHt,
  });
  final String productId;
  final String unitId;
  final Decimal qty;
  final Decimal discountPct;
  final Decimal? unitPriceHt;
}

class _FreeInput {
  const _FreeInput(this.after, this.rule, this.line);
  final int after;
  final BasketPromotion rule;
  final _SnapInput line;
}

class _Snap {
  _Snap({
    required this.position,
    required this.productId,
    required this.unitId,
    required this.designation,
    required this.unitCode,
    required this.unitName,
    required this.qty,
    required this.qtyBase,
    required this.factorToBase,
    required this.listPriceHt,
    required this.unitPriceHt,
    required this.discountPct,
    required this.tvaRate,
  });

  int position;
  final String productId;
  final String unitId;
  final String designation;
  final String unitCode;
  final String? unitName;
  final Decimal qty;
  final Decimal qtyBase;
  final Decimal factorToBase;
  final Decimal? listPriceHt;
  final Decimal unitPriceHt;
  Decimal discountPct;
  final Decimal tvaRate;
  Decimal lineHt = Decimal.zero;
  bool isFree = false;
  String? promotionId;
  String? promotionName;
  int? freeOfPosition;

  PricedLine toLine(int inputIndex) => PricedLine(
    position: position,
    productId: productId,
    unitId: unitId,
    designation: designation,
    unitCode: unitCode,
    unitName: unitName,
    qty: Qty.round3(qty),
    factorToBase: factorToBase,
    listPriceHt: listPriceHt == null ? null : Money.round2(listPriceHt!),
    unitPriceHt: Money.round2(unitPriceHt),
    discountPct: discountPct,
    tvaRate: tvaRate,
    lineHt: Money.round2(lineHt),
    isFree: isFree,
    promotion: promotionId != null && promotionName != null
        ? NamedPromo(promotionId!, promotionName!)
        : null,
    freeOfPosition: freeOfPosition,
    inputIndex: inputIndex,
  );
}

/// `snapshotSaleLines` without the database: list price, unit factor, TVA, line HT.
List<_Snap> _snapshot(
  Map<String, BasketProduct> products,
  List<_SnapInput> input,
  String? priceLevelId,
  bool assujettiTva,
) {
  // The API converts every line first and rejects an unknown unit there.
  final converted = <(BasketProduct, BasketUnit, Decimal)>[];
  for (final l in input) {
    final product = products[l.productId];
    final unit = product?.unitOf(l.unitId);
    if (product == null || unit == null) {
      throw BasketPricingException(
        'INVALID_PRODUCT_UNITS',
        rule: 'unit_not_on_product',
        productId: l.productId,
        unitId: l.unitId,
      );
    }
    final qtyBase = unit.toBase(l.qty);
    if (!product.allowsDecimal && !qtyBase.isInteger) {
      throw BasketPricingException(
        'INVALID_PRODUCT_UNITS',
        rule: 'whole_quantity_required',
        productId: l.productId,
        unitId: l.unitId,
      );
    }
    converted.add((product, unit, qtyBase));
  }
  final snap = <_Snap>[];
  for (var i = 0; i < input.length; i++) {
    final l = input[i];
    final (product, unit, qtyBase) = converted[i];
    final listPrice = unit.priceAt(priceLevelId);
    final price = l.unitPriceHt ?? listPrice;
    if (price == null) {
      throw BasketPricingException(
        'PRICE_MISSING',
        productId: l.productId,
        unitId: l.unitId,
      );
    }
    snap.add(
      _Snap(
        position: i + 1,
        productId: l.productId,
        unitId: l.unitId,
        designation: product.designation,
        unitCode: unit.unitCode,
        unitName: unit.unitName,
        qty: l.qty,
        qtyBase: qtyBase,
        factorToBase: unit.factorToBase,
        listPriceHt: listPrice,
        unitPriceHt: price,
        discountPct: l.discountPct,
        tvaRate: product.tvaRate,
      ),
    );
  }
  _totalLines(snap, assujettiTva);
  return snap;
}

final _centi = Decimal.parse('0.01');
final _hundred = Decimal.fromInt(100);

/// `computeTotals`: line HT rounded to 2 decimals, TVA per rate on the summed HT.
({Decimal ht, Decimal tva}) _totalLines(List<_Snap> lines, bool assujettiTva) {
  var ht = Decimal.zero;
  final byRate = <Decimal, Decimal>{};
  for (final s in lines) {
    s.lineHt = Money.round2(
      s.qty * s.unitPriceHt * (_hundred - s.discountPct) * _centi,
    );
    ht += s.lineHt;
    byRate[s.tvaRate] = (byRate[s.tvaRate] ?? Decimal.zero) + s.lineHt;
  }
  var tva = Decimal.zero;
  if (assujettiTva) {
    for (final e in byRate.entries) {
      tva += Money.round2(e.value * e.key * _centi);
    }
  }
  return (ht: ht, tva: tva);
}

// ---------------------------------------------------------------- promotions

class _PromoLine {
  const _PromoLine(
    this.productId,
    this.brandId,
    this.categoryId,
    this.qtyBase,
    this.grossHt,
  );
  final String productId;
  final String? brandId;
  final String? categoryId;
  final Decimal qtyBase;
  final Decimal grossHt;
}

class _Applied {
  const _Applied(this.rule, this.freeQty, this.discountPct, this.benefit);
  final BasketPromotion rule;
  final Decimal? freeQty;
  final Decimal? discountPct;
  final Decimal benefit;
}

/// List price of one free unit at the level, by promotion (breaks a tie on benefit).
Map<String, Decimal?> _freeUnitPrices(
  Map<String, BasketProduct> products,
  List<BasketPromotion> rules,
  String? priceLevelId,
) {
  if (priceLevelId == null) return const {};
  return {
    for (final r in rules)
      if (r.isFreeUnits && r.freeUnitId != null)
        r.id: products[r.freeProductId ?? r.buyProductId]
            ?.unitOf(r.freeUnitId!)
            ?.priceAt(priceLevelId),
  };
}

bool _covers(BasketPromotion r, BasketInput ctx) {
  switch (r.clientScope) {
    case 'ALL':
      return true;
    case 'PRICE_LEVEL':
      return r.priceLevelId != null && r.priceLevelId == ctx.priceLevelId;
    case 'SECTOR':
      return r.sectorId != null && r.sectorId == ctx.sectorId;
    case 'CLIENTS':
      return ctx.clientId != null && r.clientIds.contains(ctx.clientId);
  }
  return false;
}

Decimal _freeQtyFor(BasketPromotion r, Decimal qtyBase) {
  final buy = r.buyQtyBase;
  final give = r.freeQty;
  if (buy == null || give == null || buy <= Decimal.zero) return Decimal.zero;
  if (qtyBase < buy) return Decimal.zero;
  // An exact rational quotient, so the floor never depends on a rounded division.
  final times = r.repeatable
      ? Decimal.fromBigInt((qtyBase / buy).floor())
      : Decimal.one;
  return Qty.round3(times * give);
}

_Applied? _evaluate(
  BasketPromotion r,
  _PromoLine line,
  BasketInput ctx,
  Map<String, Decimal?> freePrices,
) {
  final live =
      r.active &&
      r.validFrom.compareTo(ctx.day) <= 0 &&
      ctx.day.compareTo(r.validTo) <= 0;
  if (!live || !_covers(r, ctx)) return null;
  if (r.isFreeUnits) {
    if (r.buyProductId != line.productId) return null;
    final free = _freeQtyFor(r, line.qtyBase);
    if (free <= Decimal.zero) return null;
    final price = freePrices[r.id];
    return _Applied(r, free, null, price == null ? Decimal.zero : price * free);
  }
  final pct = r.discountPct;
  if (pct == null || pct <= Decimal.zero) return null;
  final targeted =
      (r.target == 'PRODUCTS' && r.productIds.contains(line.productId)) ||
      (r.target == 'BRAND' && r.brandId != null && r.brandId == line.brandId) ||
      (r.target == 'CATEGORY' &&
          line.categoryId != null &&
          r.categoryIds.contains(line.categoryId));
  if (!targeted) return null;
  final min = r.minQtyBase;
  if (min != null && line.qtyBase < min) return null;
  return _Applied(r, null, pct, line.grossHt * pct * _centi);
}

/// Highest priority, then best for the client, then the oldest promotion, then by id.
int _compare(_Applied a, _Applied b) {
  if (a.rule.priority != b.rule.priority) {
    return b.rule.priority - a.rule.priority;
  }
  final benefit = b.benefit.compareTo(a.benefit);
  if (benefit != 0) return benefit;
  if (a.rule.createdAt != b.rule.createdAt) {
    return a.rule.createdAt.compareTo(b.rule.createdAt) < 0 ? -1 : 1;
  }
  return a.rule.id.compareTo(b.rule.id).sign;
}

_Applied? _pick(
  List<BasketPromotion> rules,
  _PromoLine line,
  BasketInput ctx,
  Map<String, Decimal?> freePrices,
) {
  final candidates = [
    for (final r in rules) ?_evaluate(r, line, ctx, freePrices),
  ]..sort(_compare);
  return candidates.isEmpty ? null : candidates.first;
}
