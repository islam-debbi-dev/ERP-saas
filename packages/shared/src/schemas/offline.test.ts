import { describe, expect, it } from 'vitest';
import { offlineInputSchema, offlineRef, offlineSaleLineSchema } from './offline';

const deviceId = '7f3b0a52-6a0e-4c3e-9b5d-0d6c1f0c9a11';
const capturedAt = '2026-12-22T16:05:00.000Z';

describe('offline schemas (phase 47)', () => {
  it('writes the ref a phone prints', () => {
    expect(offlineRef('A3F9', 42)).toBe('HL-A3F9-000042');
  });

  it('accepts a ref that carries its own number, and no other', () => {
    const input = { deviceId, seq: 42, ref: offlineRef('A3F9', 42), capturedAt };
    expect(offlineInputSchema.safeParse(input).success).toBe(true);
    for (const bad of [
      { ...input, seq: 43 },
      { ...input, seq: 0, ref: 'HL-A3F9-000000' },
      { ...input, ref: 'HL-a3f9-000042' },
      { ...input, ref: 'BL-2026-000042' },
      { ...input, capturedAt: 'hier' },
    ]) {
      expect(offlineInputSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('refuses a free line with a price, or without the line it comes from', () => {
    const line = {
      productId: deviceId,
      unitId: deviceId,
      qty: '1',
      factorToBase: '24',
      unitPriceHt: '0',
      discountPct: '0',
      tvaRate: '19',
      isFree: true,
      freeOfPosition: 1,
    };
    expect(offlineSaleLineSchema.safeParse(line).success).toBe(true);
    expect(offlineSaleLineSchema.safeParse({ ...line, unitPriceHt: '10' }).success).toBe(false);
    expect(offlineSaleLineSchema.safeParse({ ...line, freeOfPosition: null }).success).toBe(false);
  });
});
