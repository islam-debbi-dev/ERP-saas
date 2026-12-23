/**
 * Golden vectors for the phone's pricing engine (phase 47): baskets priced by the real
 * `priceBasket`, written to `apps/mobile/test/fixtures/pricing-vectors.json`. Deterministic:
 * a seeded generator, fixed ids, sorted keys, no clock.
 */
import {
  type BasketInput,
  type BasketLine,
  type BasketProduct,
  type BasketResult,
  priceBasket,
} from './basket-pricing';
import { type PromotionRule } from './promotions';

export interface PricingVector {
  name: string;
  input: BasketInput;
  expected: BasketResult;
}

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const L1 = id(1);
const L2 = id(2);
const S1 = id(11);
const S2 = id(12);
const C1 = id(21);
const C2 = id(22);
const C3 = id(23);
const B1 = id(31);
const B2 = id(32);
const K1 = id(41);
const K1A = id(42);
const K2 = id(43);
const U_PCE = id(51);
const U_C6 = id(52);
const U_C24 = id(53);
const U_KG = id(54);
const U_HKG = id(55);
const P = (n: number) => id(100 + n);

const unit = (
  unitId: string,
  unitCode: string,
  unitName: string | null,
  factorToBase: string,
  gros: string | null,
  detail: string | null,
) => ({
  unitId,
  unitCode,
  unitName,
  factorToBase,
  prices: [
    ...(gros ? [{ priceLevelId: L1, priceHt: gros }] : []),
    ...(detail ? [{ priceLevelId: L2, priceHt: detail }] : []),
  ],
});

/** Counted products (P1 to P5, whole pieces) and weighed ones (P6 to P8). */
const CATALOG: BasketProduct[] = [
  {
    id: P(1),
    designation: 'Pates 500g',
    brandId: B1,
    categoryId: K1A,
    tvaRate: '9',
    allowsDecimal: false,
    units: [
      unit(U_PCE, 'PCE', 'Piece', '1', '45.50', '52.00'),
      unit(U_C6, 'CRT6', 'Carton 6', '6', '262.00', '300.00'),
      unit(U_C24, 'CRT24', 'Carton 24', '24', '1050.00', '1190.00'),
    ],
  },
  {
    id: P(2),
    designation: 'Huile 1L',
    brandId: B2,
    categoryId: K2,
    tvaRate: '19',
    allowsDecimal: false,
    units: [
      unit(U_PCE, 'PCE', 'Piece', '1', '210.35', '230.00'),
      unit(U_C6, 'CRT6', 'Carton 6', '6', '1240.00', '1350.00'),
    ],
  },
  {
    id: P(3),
    designation: 'Savon',
    brandId: B1,
    categoryId: K1,
    tvaRate: '19',
    allowsDecimal: false,
    units: [
      unit(U_PCE, 'PCE', 'Piece', '1', '33.33', '36.67'),
      unit(U_C24, 'CRT24', 'Carton 24', '24', '780.00', '850.00'),
    ],
  },
  {
    id: P(4),
    designation: 'Lait',
    brandId: B2,
    categoryId: K2,
    tvaRate: '0',
    allowsDecimal: false,
    units: [
      unit(U_PCE, 'PCE', 'Piece', '1', '95.00', '104.00'),
      unit(U_C6, 'CRT6', 'Carton 6', '6', '550.00', '600.00'),
    ],
  },
  {
    id: P(5),
    designation: 'Cafe',
    brandId: null,
    categoryId: null,
    tvaRate: '9',
    allowsDecimal: false,
    units: [unit(U_PCE, 'PCE', null, '1', '12.35', '14.99')],
  },
  {
    id: P(6),
    designation: 'Farine vrac',
    brandId: B1,
    categoryId: K1A,
    tvaRate: '0',
    allowsDecimal: true,
    units: [
      unit(U_KG, 'KG', 'Kilo', '1', '48.45', '55.55'),
      unit(U_HKG, 'HKG', 'Demi-kilo', '0.5', '24.25', null),
    ],
  },
  {
    id: P(7),
    designation: 'Sucre vrac',
    brandId: B2,
    categoryId: K1,
    tvaRate: '9',
    allowsDecimal: true,
    units: [
      unit(U_KG, 'KG', 'Kilo', '1', '81.15', '90.05'),
      unit(U_HKG, 'HKG', 'Demi-kilo', '0.5', '40.55', '45.00'),
    ],
  },
  {
    id: P(8),
    designation: 'Semoule 25kg',
    brandId: B1,
    categoryId: K2,
    tvaRate: '19',
    allowsDecimal: true,
    units: [
      unit(U_KG, 'KG', 'Kilo', '1', '60.99', null),
      unit(U_C24, 'SAC', 'Sac', '25', '1500.00', '1625.50'),
    ],
  },
];

const OLD = '2026-01-01T08:00:00.000Z';
const NEW = '2026-03-01T08:00:00.000Z';

function rule(
  r: Partial<PromotionRule> & Pick<PromotionRule, 'id' | 'name' | 'type'>,
): PromotionRule {
  return {
    priority: 1,
    createdAt: OLD,
    validFrom: '2026-06-01',
    validTo: '2026-06-30',
    active: true,
    clientScope: 'ALL',
    priceLevelId: null,
    sectorId: null,
    clientIds: [],
    buyProductId: null,
    buyQtyBase: null,
    freeProductId: null,
    freeUnitId: null,
    freeQty: null,
    repeatable: false,
    target: null,
    productIds: [],
    brandId: null,
    categoryIds: [],
    discountPct: null,
    minQtyBase: null,
    ...r,
  };
}

const R = (n: number) => id(200 + n);
const free = (n: number, name: string, extra: Partial<PromotionRule>) =>
  rule({ id: R(n), name, type: 'FREE_UNITS', ...extra });
const pct = (n: number, name: string, extra: Partial<PromotionRule>) =>
  rule({ id: R(n), name, type: 'PERCENT_DISCOUNT', ...extra });

const POOL: PromotionRule[] = [
  free(1, '10+1 pates', {
    buyProductId: P(1),
    buyQtyBase: '10',
    freeUnitId: U_PCE,
    freeQty: '1',
    repeatable: true,
  }),
  free(2, 'Carton pates, huile offerte', {
    buyProductId: P(1),
    buyQtyBase: '24',
    freeProductId: P(2),
    freeUnitId: U_PCE,
    freeQty: '2',
    priority: 2,
  }),
  pct(3, 'Remise savon et lait 10', {
    target: 'PRODUCTS',
    productIds: [P(3), P(4)],
    discountPct: '10',
    minQtyBase: '6',
  }),
  pct(4, 'Marque 1 5%', { target: 'BRAND', brandId: B1, discountPct: '5', createdAt: NEW }),
  pct(5, 'Famille 1 12.5%', {
    target: 'CATEGORY',
    categoryIds: [K1, K1A],
    discountPct: '12.5',
    priority: 2,
  }),
  pct(6, 'Marque 1 5% ancienne', { target: 'BRAND', brandId: B1, discountPct: '5' }),
  pct(7, 'Cafe niveau detail', {
    target: 'PRODUCTS',
    productIds: [P(5)],
    discountPct: '15',
    clientScope: 'PRICE_LEVEL',
    priceLevelId: L2,
  }),
  pct(8, 'Farine secteur 1', {
    target: 'PRODUCTS',
    productIds: [P(6)],
    discountPct: '7.5',
    clientScope: 'SECTOR',
    sectorId: S1,
  }),
  free(9, 'Sucre 2.5 kg + 0.5', {
    buyProductId: P(7),
    buyQtyBase: '2.5',
    freeUnitId: U_KG,
    freeQty: '0.5',
    repeatable: true,
  }),
  pct(10, 'Pates gratuites client 1', {
    target: 'PRODUCTS',
    productIds: [P(1)],
    discountPct: '100',
    clientScope: 'CLIENTS',
    clientIds: [C1],
    priority: 3,
  }),
  pct(11, 'Expiree', {
    target: 'PRODUCTS',
    productIds: [P(2)],
    discountPct: '20',
    validFrom: '2026-05-01',
    validTo: '2026-05-31',
  }),
  pct(12, 'Inactive', {
    target: 'PRODUCTS',
    productIds: [P(2)],
    discountPct: '20',
    active: false,
  }),
  pct(13, 'Pas encore', {
    target: 'PRODUCTS',
    productIds: [P(2)],
    discountPct: '20',
    validFrom: '2026-07-01',
    validTo: '2026-07-31',
  }),
  free(14, '10+1 pates, semoule offerte', {
    buyProductId: P(1),
    buyQtyBase: '10',
    freeProductId: P(8),
    freeUnitId: U_KG,
    freeQty: '1.5',
    repeatable: true,
  }),
  pct(15, 'Cafe 15 a', {
    target: 'PRODUCTS',
    productIds: [P(5)],
    discountPct: '15',
    createdAt: NEW,
  }),
  pct(16, 'Cafe 15 b', { target: 'PRODUCTS', productIds: [P(5)], discountPct: '15' }),
  pct(17, 'Cafe 15 c', { target: 'PRODUCTS', productIds: [P(5)], discountPct: '15' }),
  free(18, 'Lait 6+1 une fois', {
    buyProductId: P(4),
    buyQtyBase: '6',
    freeUnitId: U_PCE,
    freeQty: '1',
    clientScope: 'CLIENTS',
    clientIds: [C2, C3],
  }),
  pct(19, 'Semoule sac 4%', {
    target: 'PRODUCTS',
    productIds: [P(8)],
    discountPct: '4',
    minQtyBase: '25',
  }),
];

/** mulberry32: a small seeded generator, enough for test data. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CLIENTS = [
  { clientId: C1, priceLevelId: L1, sectorId: S1 },
  { clientId: C2, priceLevelId: L2, sectorId: S1 },
  { clientId: C3, priceLevelId: L2, sectorId: S2 },
  { clientId: null, priceLevelId: L1, sectorId: null },
  { clientId: null, priceLevelId: null, sectorId: null },
];
const DAYS = ['2026-06-15', '2026-06-15', '2026-06-01', '2026-06-30', '2026-05-31', '2026-07-01'];
const WHOLE_QTY = ['1', '2', '3', '5', '6', '10', '11', '12', '20', '24', '25', '30', '48', '100'];
const FRAC_QTY = ['0.5', '1', '1.5', '2.5', '3', '5', '7.25', '0.125', '10.333', '12.5', '25'];
const DISCOUNTS = [undefined, undefined, '0', '5', '10', '12.5', '15', '7.5', '33.33', '100'];

const poolOf = (...ns: number[]) => ns.map((n) => POOL[n - 1] as PromotionRule);

function make(
  name: string,
  partial: Partial<BasketInput> & Pick<BasketInput, 'lines'>,
): PricingVector {
  const used = new Set<string>(partial.lines.map((l) => l.productId));
  const promotions = partial.promotions ?? [];
  for (const r of promotions) {
    if (r.freeProductId) used.add(r.freeProductId);
    if (r.buyProductId) used.add(r.buyProductId);
  }
  const input: BasketInput = {
    day: '2026-06-15',
    clientId: C1,
    priceLevelId: L1,
    sectorId: S1,
    assujettiTva: true,
    promotionsEnabled: true,
    products: CATALOG.filter((p) => used.has(p.id)),
    promotions,
    ...partial,
  };
  return { name, input, expected: priceBasket(input) };
}

const line = (p: number, unitId: string, qty: string, discountPct?: string): BasketLine =>
  discountPct === undefined
    ? { productId: P(p), unitId, qty }
    : { productId: P(p), unitId, qty, discountPct };

/** Hand-written cases: one per rule of the engine, so a regression names itself. */
function handmade(): PricingVector[] {
  const all = [...POOL];
  const v: PricingVector[] = [];
  const add = (name: string, p: Partial<BasketInput> & Pick<BasketInput, 'lines'>) =>
    v.push(make(name, { promotions: all, ...p }));
  add('free units repeatable, same product', {
    clientId: C3,
    priceLevelId: L2,
    sectorId: S2,
    lines: [line(1, U_PCE, '25')],
  });
  add('free units not repeatable, other product', {
    promotions: poolOf(2),
    lines: [line(1, U_C24, '2')],
  });
  add('free units below the buy quantity', { promotions: poolOf(1), lines: [line(1, U_PCE, '9')] });
  add('free units repeatable exact multiple', {
    promotions: poolOf(1),
    lines: [line(1, U_PCE, '30')],
  });
  add('free units decimal', { promotions: poolOf(9), lines: [line(7, U_KG, '8.3')] });
  add('free units tie on benefit then age', {
    promotions: poolOf(1, 14),
    lines: [line(1, U_PCE, '10')],
  });
  add('free units tie broken by priority', {
    promotions: poolOf(1, 2),
    lines: [line(1, U_C24, '1')],
  });
  add('percent by product with min quantity met', {
    promotions: poolOf(3),
    lines: [line(3, U_PCE, '6')],
  });
  add('percent by product below min quantity', {
    promotions: poolOf(3),
    lines: [line(3, U_PCE, '5')],
  });
  add('percent by brand', { promotions: poolOf(4), lines: [line(3, U_PCE, '3')] });
  add('percent by category with sub category', {
    promotions: poolOf(5),
    lines: [line(6, U_KG, '3.3'), line(7, U_KG, '1')],
  });
  add('percent tie same benefit older wins', {
    promotions: poolOf(4, 6),
    lines: [line(3, U_PCE, '3')],
  });
  add('percent tie three equal rules, id decides', {
    promotions: poolOf(15, 16, 17),
    lines: [line(5, U_PCE, '4')],
  });
  add('scope price level yes', {
    clientId: C2,
    priceLevelId: L2,
    promotions: poolOf(7),
    lines: [line(5, U_PCE, '4')],
  });
  add('scope price level no', { promotions: poolOf(7), lines: [line(5, U_PCE, '4')] });
  add('scope sector yes', { promotions: poolOf(8), lines: [line(6, U_KG, '4')] });
  add('scope sector no', {
    clientId: C3,
    priceLevelId: L2,
    sectorId: S2,
    promotions: poolOf(8),
    lines: [line(6, U_KG, '4')],
  });
  add('scope clients, 100 percent', { promotions: poolOf(10), lines: [line(1, U_PCE, '3')] });
  add('scope clients, no client', {
    clientId: null,
    sectorId: null,
    promotions: poolOf(10),
    lines: [line(1, U_PCE, '3')],
  });
  add('expired inactive and future promotions', {
    promotions: poolOf(11, 12, 13),
    lines: [line(2, U_PCE, '3')],
  });
  add('promotion first day', {
    day: '2026-06-01',
    promotions: poolOf(4),
    lines: [line(3, U_PCE, '2')],
  });
  add('promotion last day', {
    day: '2026-06-30',
    promotions: poolOf(4),
    lines: [line(3, U_PCE, '2')],
  });
  add('day after the promotion', {
    day: '2026-07-01',
    promotions: poolOf(4),
    lines: [line(3, U_PCE, '2')],
  });
  add('module off', { promotionsEnabled: false, lines: [line(1, U_PCE, '25')] });
  for (const typed of ['0', '5', '12.5', '100'])
    add(`typed remise ${typed} against a 5 percent promotion`, {
      promotions: poolOf(4),
      lines: [line(3, U_PCE, '3', typed)],
    });
  add('typed remise equal to a 12.5 promotion', {
    promotions: poolOf(5),
    lines: [line(7, U_KG, '2', '12.5')],
  });
  add('no TVA regime', {
    assujettiTva: false,
    lines: [line(1, U_PCE, '25'), line(2, U_PCE, '3'), line(4, U_PCE, '3')],
  });
  add('TVA 0 9 19 mixed', {
    promotions: [],
    lines: [line(4, U_PCE, '3'), line(1, U_PCE, '3'), line(2, U_PCE, '3'), line(3, U_PCE, '1')],
  });
  add('half centime rounding on a line', {
    promotions: [],
    lines: [line(7, U_HKG, '1', '12.5'), line(3, U_PCE, '1', '33.33'), line(5, U_PCE, '1', '5')],
  });
  add('half centime rounding on TVA', {
    promotions: [],
    lines: [line(5, U_PCE, '1'), line(5, U_PCE, '3'), line(1, U_PCE, '1')],
  });
  add('unit factor 0.5 and 24 and 6', {
    lines: [line(7, U_HKG, '3'), line(1, U_C24, '1'), line(2, U_C6, '2')],
  });
  add('error unit not on product', { lines: [line(5, U_C6, '1')] });
  add('error unknown product', { lines: [line(99, U_PCE, '1')] });
  add('error fraction on a counted product', { lines: [line(1, U_PCE, '2.5')] });
  add('error no price at the level', {
    clientId: C2,
    priceLevelId: L2,
    lines: [line(8, U_KG, '1')],
  });
  add('error no price level', {
    clientId: null,
    priceLevelId: null,
    sectorId: null,
    lines: [line(1, U_PCE, '1')],
  });
  add('same product twice is judged line by line', {
    promotions: poolOf(1),
    lines: [line(1, U_PCE, '6'), line(1, U_PCE, '6')],
  });
  add('free line after its paid line, two promotions', {
    promotions: poolOf(1, 9),
    lines: [line(1, U_PCE, '20'), line(5, U_PCE, '1'), line(7, U_KG, '5')],
  });
  add('empty basket', { lines: [] });
  return v;
}

function randomCases(count: number): PricingVector[] {
  const rnd = seeded(47);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)] as T;
  const out: PricingVector[] = [];
  for (let n = 0; n < count; n++) {
    // The client with no price level makes every basket fail: keep it rare.
    const who = pick(rnd() < 0.04 ? CLIENTS : CLIENTS.slice(0, 4));
    const promotions = POOL.filter(() => rnd() < 0.14);
    const lineCount = 1 + Math.floor(rnd() * rnd() * 11.99);
    const lines: BasketLine[] = [];
    for (let i = 0; i < lineCount; i++) {
      const product = pick(CATALOG);
      const u = pick(product.units);
      const counted = product.allowsDecimal === false;
      const d = pick(DISCOUNTS);
      lines.push({
        productId: product.id,
        unitId: u.unitId,
        qty: pick(counted ? WHOLE_QTY : FRAC_QTY),
        ...(d === undefined ? {} : { discountPct: d }),
      });
    }
    out.push(
      make(`random ${n + 1}`, {
        ...who,
        day: pick(DAYS),
        assujettiTva: rnd() < 0.75,
        promotionsEnabled: rnd() < 0.9,
        promotions,
        lines,
      }),
    );
  }
  return out;
}

export function buildVectors(): PricingVector[] {
  return [...handmade(), ...randomCases(205)];
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, sorted(v)]),
    );
  }
  return value;
}

/** The fixture file: one compact case per line, keys sorted. */
export function vectorsJson(): string {
  const cases = buildVectors().map((c) => `  ${JSON.stringify(sorted(c))}`);
  return `{"cases":[\n${cases.join(',\n')}\n],"version":1}\n`;
}
