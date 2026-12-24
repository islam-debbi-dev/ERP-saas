import { describe, expect, it } from 'vitest';
import {
  acceptLoadRequestSchema,
  createLoadRequestSchema,
  loadRequestListQuerySchema,
  loadRequestProductsQuerySchema,
  refuseLoadRequestSchema,
  updateLoadRequestSchema,
} from './load-requests';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const line = (n: number, qty = '2') => ({ productId: uuid(n), unitId: uuid(9000), qty });
const many = (n: number) => Array.from({ length: n }, (_, i) => line(i + 1));

describe('createLoadRequestSchema', () => {
  it('takes 1 to 300 lines and normalizes quantities', () => {
    expect(createLoadRequestSchema.parse({ lines: [line(1, '1 500,5')] }).lines[0]!.qty).toBe(
      '1500.5',
    );
    expect(createLoadRequestSchema.safeParse({ lines: many(300) }).success).toBe(true);
    expect(createLoadRequestSchema.safeParse({ lines: many(301) }).success).toBe(false);
    expect(createLoadRequestSchema.safeParse({ lines: [] }).success).toBe(false);
  });

  it('refuses a quantity that is not above 0 and a product twice', () => {
    for (const qty of ['0', '-1', '', 'abc', '1.0001']) {
      expect(createLoadRequestSchema.safeParse({ lines: [line(1, qty)] }).success).toBe(false);
    }
    expect(createLoadRequestSchema.safeParse({ lines: [line(1), line(1)] }).success).toBe(false);
  });

  it('never keeps a vehicle or a dépôt sent by the client', () => {
    const parsed = createLoadRequestSchema.parse({
      lines: [line(1)],
      vehicleId: uuid(1),
      fromWarehouseId: uuid(2),
    });
    expect(Object.keys(parsed)).toEqual(['lines']);
  });
});

describe('updateLoadRequestSchema', () => {
  it('needs the version', () => {
    expect(updateLoadRequestSchema.safeParse({ lines: [line(1)] }).success).toBe(false);
    expect(updateLoadRequestSchema.safeParse({ lines: [line(1)], version: 0 }).success).toBe(false);
    expect(updateLoadRequestSchema.safeParse({ lines: [line(1)], version: 1 }).success).toBe(true);
    expect(
      updateLoadRequestSchema.safeParse({ lines: [line(1), line(1)], version: 1 }).success,
    ).toBe(false);
  });
});

describe('acceptLoadRequestSchema', () => {
  const accept = (lines: unknown) => acceptLoadRequestSchema.safeParse({ version: 2, lines });

  it('takes 0 (not loaded) but no negative quantity and no product twice', () => {
    expect(accept([{ productId: uuid(1), qty: '0' }]).success).toBe(true);
    expect(accept([{ productId: uuid(1), qty: '-1' }]).success).toBe(false);
    expect(
      accept([
        { productId: uuid(1), qty: '1' },
        { productId: uuid(1), qty: '2' },
      ]).success,
    ).toBe(false);
    expect(accept([]).success).toBe(false);
  });
});

describe('refuseLoadRequestSchema', () => {
  it('takes no reason, an empty one or a short one', () => {
    for (const reason of [undefined, '', 'Rupture']) {
      expect(refuseLoadRequestSchema.safeParse({ version: 1, reason }).success).toBe(true);
    }
    expect(refuseLoadRequestSchema.safeParse({ version: 1, reason: 'x'.repeat(256) }).success).toBe(
      false,
    );
  });
});

describe('load request queries', () => {
  it('defaults to the pending ones and caps the page at 100', () => {
    expect(loadRequestListQuerySchema.parse({})).toEqual({ status: 'PENDING', limit: 50 });
    expect(loadRequestListQuerySchema.parse({ status: 'HANDLED', limit: '10' }).limit).toBe(10);
    expect(loadRequestListQuerySchema.safeParse({ status: 'ACCEPTED' }).success).toBe(false);
    expect(loadRequestListQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
  });

  it('refuses control characters in the product search', () => {
    expect(loadRequestProductsQuerySchema.safeParse({ q: 'a\u0000' }).success).toBe(false);
    expect(loadRequestProductsQuerySchema.safeParse({ barcode: '613000' }).success).toBe(true);
    expect(loadRequestProductsQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
  });
});
