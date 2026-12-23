/**
 * Prices a basket in memory, the way `PricingService.priceLines` does on the server
 * (phase 47, offline mode): list price at the client's level, one promotion per line, free
 * units as a separate line right after the paid one. The calculation itself is the real one
 * (`applyPromotions`, `computeTotals`, the money and quantity helpers); this file only
 * replaces the database reads by the data passed in. The Dart engine of the phone is checked
 * against the vectors this function produces (`scripts/pricing-vectors.ts`).
 */
import { ErrorCode } from './errors';
import { computeTotals } from './documents';
import { money, toMoneyString } from './money';
import {
  applyPromotions,
  type PromotionLine,
  type PromotionRule,
  PromotionType,
} from './promotions';
import { isWholeQuantity, qty, toBase, toQtyString } from './quantity';
import { normalizeDecimal } from './schemas/common';

export interface BasketUnit {
  unitId: string;
  unitCode: string;
  unitName: string | null;
  factorToBase: string;
  prices: { priceLevelId: string; priceHt: string }[];
}

export interface BasketProduct {
  id: string;
  designation: string;
  brandId: string | null;
  categoryId: string | null;
  tvaRate: string;
  /** Whether the base unit takes fractions (kg). Omitted = true. */
  allowsDecimal?: boolean;
  units: BasketUnit[];
}

export interface BasketLine {
  productId: string;
  unitId: string;
  qty: string;
  discountPct?: string;
}

export interface BasketInput {
  day: string;
  clientId: string | null;
  priceLevelId: string | null;
  sectorId: string | null;
  assujettiTva: boolean;
  promotionsEnabled: boolean;
  products: BasketProduct[];
  promotions: PromotionRule[];
  lines: BasketLine[];
}

/** Same shape as `PricedLineDto` of `POST /pricing/preview`. */
export interface BasketPricedLine {
  position: number;
  productId: string;
  unitId: string;
  designation: string;
  unitCode: string;
  unitName: string | null;
  qty: string;
  qtyBase: string;
  factorToBase: string;
  listPriceHt: string | null;
  unitPriceHt: string;
  discountPct: string;
  tvaRate: string;
  lineHt: string;
  isFree: boolean;
  promotion: { id: string; name: string } | null;
  freeOfPosition: number | null;
  inputIndex: number;
}

export interface BasketPreview {
  assujettiTva: boolean;
  lines: BasketPricedLine[];
  totalHt: string;
  totalTva: string;
  totalTtc: string;
}

/** The errors the API would throw while pricing. */
export type BasketErrorCode =
  typeof ErrorCode.INVALID_PRODUCT_UNITS | typeof ErrorCode.PRICE_MISSING;

export interface BasketError {
  code: BasketErrorCode;
  /** `unit_not_on_product` or `whole_quantity_required` for INVALID_PRODUCT_UNITS. */
  rule: string | null;
  productId: string;
  unitId: string;
}

export type BasketResult = { ok: true; preview: BasketPreview } | { ok: false; error: BasketError };

interface Snap {
  position: number;
  productId: string;
  unitId: string;
  designation: string;
  unitCode: string;
  unitName: string | null;
  qty: string;
  qtyBase: string;
  factorToBase: string;
  listPriceHt: string | null;
  unitPriceHt: string;
  discountPct: string;
  tvaRate: string;
  lineHt: string;
  isFree: boolean;
  promotionId: string | null;
  promotionName: string | null;
  freeOfPosition: number | null;
}

interface SnapInput {
  productId: string;
  unitId: string;
  qty: string;
  unitPriceHt?: string;
  discountPct: string;
}

class BasketFailure extends Error {
  constructor(readonly error: BasketError) {
    super(error.code);
  }
}

/** `snapshotSaleLines` without the database: list price, unit factor, TVA, line HT. */
function snapshot(
  products: ReadonlyMap<string, BasketProduct>,
  input: readonly SnapInput[],
  priceLevelId: string | null,
  assujettiTva: boolean,
): Snap[] {
  // `toBaseLines` runs first, over every line, and is the one that rejects an unknown unit.
  const converted = input.map((l) => {
    const product = products.get(l.productId);
    const unit = product?.units.find((u) => u.unitId === l.unitId);
    if (!product || !unit) {
      throw new BasketFailure({
        code: ErrorCode.INVALID_PRODUCT_UNITS,
        rule: 'unit_not_on_product',
        productId: l.productId,
        unitId: l.unitId,
      });
    }
    const qtyBase = toBase(l.qty, unit.factorToBase);
    if (product.allowsDecimal === false && !isWholeQuantity(qtyBase)) {
      throw new BasketFailure({
        code: ErrorCode.INVALID_PRODUCT_UNITS,
        rule: 'whole_quantity_required',
        productId: l.productId,
        unitId: l.unitId,
      });
    }
    return { product, unit, qtyBase: qtyBase.toString() };
  });
  const snap = input.map((l, i): Snap => {
    const c = converted[i];
    if (!c) throw new RangeError('unreachable: one conversion per line');
    const listPrice =
      priceLevelId === null
        ? null
        : (c.unit.prices.find((p) => p.priceLevelId === priceLevelId)?.priceHt ?? null);
    const price = l.unitPriceHt ?? listPrice;
    if (price === null) {
      throw new BasketFailure({
        code: ErrorCode.PRICE_MISSING,
        rule: null,
        productId: l.productId,
        unitId: l.unitId,
      });
    }
    return {
      position: i + 1,
      productId: l.productId,
      unitId: l.unitId,
      designation: c.product.designation,
      unitCode: c.unit.unitCode,
      unitName: c.unit.unitName,
      qty: l.qty,
      qtyBase: c.qtyBase,
      factorToBase: qty(c.unit.factorToBase).toString(),
      listPriceHt: listPrice,
      unitPriceHt: money(price).toString(),
      discountPct: money(l.discountPct).toString(),
      tvaRate: money(c.product.tvaRate).toString(),
      lineHt: '0',
      isFree: false,
      promotionId: null,
      promotionName: null,
      freeOfPosition: null,
    };
  });
  totalLines(snap, assujettiTva);
  return snap;
}

function totalLines(lines: Snap[], assujettiTva: boolean) {
  const totals = computeTotals(
    lines.map((s) => ({
      qty: s.qty,
      unitPrice: s.unitPriceHt,
      tvaRate: s.tvaRate,
      discountPct: s.discountPct,
    })),
    assujettiTva,
  );
  lines.forEach((s, i) => {
    s.lineHt = totals.lines[i]?.lineHt.toString() ?? '0';
  });
  return totals;
}

/** List price of one free unit at the level, by promotion (breaks a tie on benefit). */
function freeUnitPrices(
  products: ReadonlyMap<string, BasketProduct>,
  rules: readonly PromotionRule[],
  priceLevelId: string | null,
): Record<string, string | null> {
  const free = rules.filter((r) => r.type === PromotionType.FREE_UNITS && r.freeUnitId);
  if (free.length === 0 || !priceLevelId) return {};
  return Object.fromEntries(
    free.map((r) => {
      const unit = products
        .get(r.freeProductId ?? '')
        ?.units.find((u) => u.unitId === r.freeUnitId);
      const price = unit?.prices.find((p) => p.priceLevelId === priceLevelId)?.priceHt;
      return [r.id, price === undefined ? null : money(price).toString()];
    }),
  );
}

function out(l: Snap, inputIndex: number): BasketPricedLine {
  return {
    position: l.position,
    productId: l.productId,
    unitId: l.unitId,
    designation: l.designation,
    unitCode: l.unitCode,
    unitName: l.unitName,
    qty: toQtyString(l.qty),
    qtyBase: toQtyString(l.qtyBase),
    factorToBase: l.factorToBase,
    listPriceHt: l.listPriceHt === null ? null : toMoneyString(l.listPriceHt),
    unitPriceHt: toMoneyString(l.unitPriceHt),
    discountPct: l.discountPct,
    tvaRate: l.tvaRate,
    lineHt: toMoneyString(l.lineHt),
    isFree: l.isFree,
    promotion:
      l.promotionId && l.promotionName ? { id: l.promotionId, name: l.promotionName } : null,
    freeOfPosition: l.freeOfPosition,
    inputIndex,
  };
}

/** What `POST /pricing/preview` would answer for this basket, or the error it would give. */
export function priceBasket(input: BasketInput): BasketResult {
  try {
    return { ok: true, preview: price(input) };
  } catch (e) {
    if (e instanceof BasketFailure) return { ok: false, error: e.error };
    throw e;
  }
}

function price(input: BasketInput): BasketPreview {
  const products = new Map(input.products.map((p) => [p.id, p]));
  const typed: SnapInput[] = input.lines.map((l) => ({
    productId: l.productId,
    unitId: l.unitId,
    qty: normalizeDecimal(l.qty),
    discountPct: normalizeDecimal(l.discountPct ?? '0'),
  }));
  const base = snapshot(products, typed, input.priceLevelId, input.assujettiTva);
  // The API fills the free product from the bought one when a promotion leaves it empty.
  const rules = input.promotions.map((r) => ({
    ...r,
    freeProductId: r.freeProductId ?? r.buyProductId,
  }));
  const finish = (lines: Snap[], inputIndex: number[]): BasketPreview => {
    const totals = totalLines(lines, input.assujettiTva);
    return {
      assujettiTva: input.assujettiTva,
      lines: lines.map((l, i) => out(l, inputIndex[i] ?? 0)),
      totalHt: toMoneyString(totals.totalHt),
      totalTva: toMoneyString(totals.totalTva),
      totalTtc: toMoneyString(totals.totalTtc),
    };
  };
  const plain = () =>
    finish(
      base,
      base.map((_, i) => i),
    );
  if (input.lines.length === 0 || !input.promotionsEnabled || rules.length === 0) return plain();

  const applied = applyPromotions(
    rules,
    base.map((l): PromotionLine => {
      const p = products.get(l.productId);
      return {
        productId: l.productId,
        brandId: p?.brandId ?? null,
        categoryId: p?.categoryId ?? null,
        qtyBase: l.qtyBase,
        grossHt: money(l.qty).times(l.unitPriceHt).toDecimalPlaces(2).toString(),
      };
    }),
    {
      day: input.day,
      clientId: input.clientId,
      priceLevelId: input.priceLevelId,
      sectorId: input.sectorId,
      freeUnitPriceHt: freeUnitPrices(products, rules, input.priceLevelId),
    },
  );

  const freeInputs: { after: number; rule: PromotionRule; line: SnapInput }[] = [];
  base.forEach((line, i) => {
    const a = applied[i];
    const typedLine = typed[i];
    if (!a || !typedLine) return;
    line.promotionId = a.rule.id;
    line.promotionName = a.rule.name;
    if (a.rule.type === PromotionType.PERCENT_DISCOUNT && a.discountPct) {
      // A typed remise of 0 (the default) takes the promotion's; another one stays as typed.
      const typedPct = money(typedLine.discountPct);
      if (typedPct.isZero() || typedPct.eq(a.discountPct)) {
        line.discountPct = money(a.discountPct).toString();
      }
      return;
    }
    const given = a.freeQty ?? qty(0);
    if (given.gt(0) && a.rule.freeUnitId) {
      freeInputs.push({
        after: i,
        rule: a.rule,
        line: {
          productId: a.rule.freeProductId ?? line.productId,
          unitId: a.rule.freeUnitId,
          qty: given.toString(),
          unitPriceHt: '0',
          discountPct: '0',
        },
      });
    }
  });

  const free =
    freeInputs.length > 0
      ? snapshot(
          products,
          freeInputs.map((f) => f.line),
          input.priceLevelId,
          input.assujettiTva,
        )
      : null;
  const lines: Snap[] = [];
  const inputIndex: number[] = [];
  base.forEach((line, i) => {
    lines.push(line);
    inputIndex.push(i);
    const newPosition = lines.length;
    freeInputs.forEach((f, k) => {
      const freeLine = free?.[k];
      if (f.after !== i || !freeLine) return;
      lines.push({
        ...freeLine,
        // The client's price stays as the line's list price: the value of the gift.
        isFree: true,
        promotionId: f.rule.id,
        promotionName: f.rule.name,
        freeOfPosition: newPosition,
      });
      inputIndex.push(i);
    });
  });
  lines.forEach((l, i) => {
    l.position = i + 1;
  });
  return finish(lines, inputIndex);
}
