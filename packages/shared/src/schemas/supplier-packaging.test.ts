import { describe, expect, it } from 'vitest';
import { createPurchaseSchema, updatePurchaseSchema } from './purchases';
import {
  purchasePackagingSchema,
  supplierPackagingMovementSchema,
  supplierPackagingQuerySchema,
} from './supplier-packaging';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

describe('purchase packaging', () => {
  const ok = (qty: number) => purchasePackagingSchema.safeParse([{ packagingTypeId: A, qty }]);

  it('takes whole counts from 1 to 100 000', () => {
    expect(ok(1).success).toBe(true);
    expect(ok(100_000).success).toBe(true);
    for (const bad of [0, -1, 1.5, 100_001]) expect(ok(bad).success).toBe(false);
  });

  it('refuses a type twice and more than 20 rows', () => {
    expect(
      purchasePackagingSchema.safeParse([
        { packagingTypeId: A, qty: 1 },
        { packagingTypeId: A, qty: 2 },
      ]).success,
    ).toBe(false);
    const rows = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        packagingTypeId: `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`,
        qty: 1,
      }));
    expect(purchasePackagingSchema.safeParse(rows(20)).success).toBe(true);
    expect(purchasePackagingSchema.safeParse(rows(21)).success).toBe(false);
  });

  it('stays omitted on a BR that does not send it (create and update)', () => {
    const br = { supplierId: B, documentDate: '2026-12-26', lines: [] };
    expect(createPurchaseSchema.parse(br)).not.toHaveProperty('packagingReceived');
    expect(updatePurchaseSchema.parse({ ...br, version: 1 })).not.toHaveProperty(
      'packagingReceived',
    );
    expect(createPurchaseSchema.parse({ ...br, packagingReceived: [] }).packagingReceived).toEqual(
      [],
    );
  });
});

describe('supplier packaging movement', () => {
  const parse = (type: string, qty: number, note?: string) =>
    supplierPackagingMovementSchema.safeParse({
      supplierId: A,
      packagingTypeId: B,
      type,
      qty,
      ...(note === undefined ? {} : { note }),
    });

  it('RETURN and OPENING are counts above 0', () => {
    for (const type of ['RETURN', 'OPENING']) {
      expect(parse(type, 3).success).toBe(true);
      expect(parse(type, 0).success).toBe(false);
      expect(parse(type, -3).success).toBe(false);
      expect(parse(type, 1.5).success).toBe(false);
    }
  });

  it('ADJUST is signed, not 0, and needs a note', () => {
    expect(parse('ADJUST', -3, 'counted again').success).toBe(true);
    expect(parse('ADJUST', 3, 'counted again').success).toBe(true);
    expect(parse('ADJUST', 0, 'x').success).toBe(false);
    expect(parse('ADJUST', 2).success).toBe(false);
    expect(parse('ADJUST', 2, '   ').success).toBe(false);
  });

  it('refuses the types only the system posts', () => {
    for (const type of ['RECEIPT', 'REVERSAL']) expect(parse(type, 1).success).toBe(false);
  });

  it('pages by 50, at most 100', () => {
    expect(supplierPackagingQuerySchema.parse({}).limit).toBe(50);
    expect(supplierPackagingQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
  });
});
