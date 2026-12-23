import { describe, expect, it } from 'vitest';
import { type BasketInput, priceBasket } from './basket-pricing';
import { ErrorCode } from './errors';
import { type PromotionRule } from './promotions';

const L = '00000000-0000-4000-8000-000000000001';
const U = '00000000-0000-4000-8000-000000000051';
const P1 = '00000000-0000-4000-8000-000000000101';
const P2 = '00000000-0000-4000-8000-000000000102';

const rule = (r: Partial<PromotionRule>): PromotionRule => ({
  id: 'r1',
  name: '10+1',
  type: 'FREE_UNITS',
  priority: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  validFrom: '2026-06-01',
  validTo: '2026-06-30',
  active: true,
  clientScope: 'ALL',
  priceLevelId: null,
  sectorId: null,
  clientIds: [],
  buyProductId: P1,
  buyQtyBase: '10',
  freeProductId: null,
  freeUnitId: U,
  freeQty: '1',
  repeatable: true,
  target: null,
  productIds: [],
  brandId: null,
  categoryIds: [],
  discountPct: null,
  minQtyBase: null,
  ...r,
});

const base = (over: Partial<BasketInput> = {}): BasketInput => ({
  day: '2026-06-15',
  clientId: null,
  priceLevelId: L,
  sectorId: null,
  assujettiTva: true,
  promotionsEnabled: true,
  products: [
    {
      id: P1,
      designation: 'A',
      brandId: null,
      categoryId: null,
      tvaRate: '19',
      units: [
        {
          unitId: U,
          unitCode: 'PCE',
          unitName: null,
          factorToBase: '1',
          prices: [{ priceLevelId: L, priceHt: '10.00' }],
        },
      ],
    },
  ],
  promotions: [],
  lines: [{ productId: P1, unitId: U, qty: '3' }],
  ...over,
});

describe('priceBasket', () => {
  it('prices a plain line with TVA', () => {
    const r = priceBasket(base());
    expect(r.ok && r.preview.totalHt).toBe('30.00');
    expect(r.ok && r.preview.totalTva).toBe('5.70');
    expect(r.ok && r.preview.totalTtc).toBe('35.70');
    expect(r.ok && r.preview.assujettiTva).toBe(true);
    expect(r.ok && r.preview.lines[0]?.factorToBase).toBe('1');
  });

  it('puts no TVA in the totals when the tenant is not assujetti', () => {
    const r = priceBasket(base({ assujettiTva: false }));
    expect(r.ok && r.preview.totalTva).toBe('0.00');
    expect(r.ok && r.preview.totalTtc).toBe('30.00');
  });

  it('adds the free line right after its paid line and renumbers', () => {
    const r = priceBasket(
      base({
        promotions: [rule({})],
        lines: [
          { productId: P1, unitId: U, qty: '25' },
          { productId: P1, unitId: U, qty: '1' },
        ],
      }),
    );
    if (!r.ok) throw new Error('expected a price');
    expect(
      r.preview.lines.map((l) => [l.position, l.isFree, l.inputIndex, l.freeOfPosition]),
    ).toEqual([
      [1, false, 0, null],
      [2, true, 0, 1],
      [3, false, 1, null],
    ]);
    expect(r.preview.lines[1]?.qty).toBe('2.000');
    expect(r.preview.lines[1]?.lineHt).toBe('0.00');
    expect(r.preview.lines[1]?.listPriceHt).toBe('10.00');
  });

  it('takes the promotion remise when none is typed, keeps a different typed one', () => {
    const pct = rule({
      type: 'PERCENT_DISCOUNT',
      target: 'PRODUCTS',
      productIds: [P1],
      discountPct: '10',
      buyProductId: null,
      buyQtyBase: null,
      freeUnitId: null,
      freeQty: null,
    });
    const a = priceBasket(base({ promotions: [pct] }));
    expect(a.ok && a.preview.lines[0]?.discountPct).toBe('10');
    expect(a.ok && a.preview.totalHt).toBe('27.00');
    const b = priceBasket(
      base({
        promotions: [pct],
        lines: [{ productId: P1, unitId: U, qty: '3', discountPct: '4' }],
      }),
    );
    expect(b.ok && b.preview.lines[0]?.discountPct).toBe('4');
    expect(b.ok && b.preview.lines[0]?.promotion?.id).toBe('r1');
  });

  it('ignores promotions when the module is off', () => {
    const r = priceBasket(
      base({
        promotionsEnabled: false,
        promotions: [rule({})],
        lines: [{ productId: P1, unitId: U, qty: '25' }],
      }),
    );
    expect(r.ok && r.preview.lines).toHaveLength(1);
  });

  it('returns the API error codes', () => {
    const e = (input: BasketInput) => {
      const r = priceBasket(input);
      return r.ok ? null : [r.error.code, r.error.rule];
    };
    expect(e(base({ lines: [{ productId: P2, unitId: U, qty: '1' }] }))).toEqual([
      ErrorCode.INVALID_PRODUCT_UNITS,
      'unit_not_on_product',
    ]);
    expect(e(base({ priceLevelId: null }))).toEqual([ErrorCode.PRICE_MISSING, null]);
    const counted = base();
    counted.products[0] = { ...counted.products[0]!, allowsDecimal: false };
    counted.lines = [{ productId: P1, unitId: U, qty: '1.5' }];
    expect(e(counted)).toEqual([ErrorCode.INVALID_PRODUCT_UNITS, 'whole_quantity_required']);
  });
});
