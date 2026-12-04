import { describe, expect, it } from 'vitest';
import { copyTargetsSchema, lineTarget, putTargetsSchema } from './targets-grid';

const USER = '11111111-1111-4111-8111-111111111111';
const PRODUCT = '22222222-2222-4222-8222-222222222222';

describe('putTargetsSchema', () => {
  const cell = (c: object) => putTargetsSchema.safeParse({ cells: [c] });

  it('accepts a member cell, a team cell, a scope and a clear', () => {
    expect(cell({ userId: USER, metric: 'CAISSES', value: '12.5' }).success).toBe(true);
    expect(cell({ teamManagerId: USER, metric: 'CA_TTC', value: '100000.50' }).success).toBe(true);
    expect(
      cell({ userId: USER, metric: 'CAISSES', scope: { productId: PRODUCT }, value: null }).success,
    ).toBe(true);
  });

  it('wants exactly one of userId, teamManagerId and company', () => {
    expect(cell({ metric: 'CAISSES', value: '1' }).success).toBe(false);
    expect(cell({ userId: USER, teamManagerId: USER, metric: 'CAISSES', value: '1' }).success).toBe(
      false,
    );
    expect(cell({ company: true, metric: 'CAISSES', value: '1' }).success).toBe(true);
    expect(cell({ company: true, userId: USER, metric: 'CAISSES', value: '1' }).success).toBe(
      false,
    );
    expect(cell({ company: false, metric: 'CAISSES', value: '1' }).success).toBe(false);
  });

  it('takes NB_BL as a whole number on the total only (phase 40f)', () => {
    expect(cell({ userId: USER, metric: 'NB_BL', value: '120' }).success).toBe(true);
    expect(cell({ company: true, metric: 'NB_BL', value: null }).success).toBe(true);
    expect(cell({ userId: USER, metric: 'NB_BL', value: '12.5' }).success).toBe(false);
    for (const scope of [{ productId: PRODUCT }, { categoryId: PRODUCT }, { brandId: PRODUCT }]) {
      expect(cell({ userId: USER, metric: 'NB_BL', scope, value: '1' }).success).toBe(false);
      expect(cell({ userId: USER, metric: 'NB_BL', scope, value: null }).success).toBe(false);
    }
  });

  it('keeps 3 decimals for caisses and 2 for DA', () => {
    expect(cell({ userId: USER, metric: 'CAISSES', value: '1.125' }).success).toBe(true);
    expect(cell({ userId: USER, metric: 'CAISSES', value: '1.1255' }).success).toBe(false);
    expect(cell({ userId: USER, metric: 'CA_TTC', value: '10.125' }).success).toBe(false);
    expect(cell({ userId: USER, metric: 'CA_TTC', value: '-1' }).success).toBe(false);
  });

  it('refuses a bonus figure and an empty list', () => {
    expect(cell({ userId: USER, metric: 'CA_HT', value: '1' }).success).toBe(false);
    expect(putTargetsSchema.safeParse({ cells: [] }).success).toBe(false);
  });
});

describe('copyTargetsSchema', () => {
  it('needs two different months', () => {
    expect(copyTargetsSchema.safeParse({ from: '2026-11', to: '2026-12' }).success).toBe(true);
    expect(copyTargetsSchema.safeParse({ from: '2026-12', to: '2026-12' }).success).toBe(false);
    expect(copyTargetsSchema.safeParse({ from: '2026-13', to: '2026-12' }).success).toBe(false);
  });
});

describe('lineTarget (phase 41a): the truck or post target first, else the person', () => {
  it('takes the truck or post value when there is one, even 0', () => {
    expect(lineTarget('12.000', '5.000')).toEqual({ value: '12.000', from: 'carrier' });
    expect(lineTarget('0.000', '5.000')).toEqual({ value: '0.000', from: 'carrier' });
  });

  it('falls back on the person value: a month that has only person targets reads as before', () => {
    expect(lineTarget(null, '5.000')).toEqual({ value: '5.000', from: 'person' });
    expect(lineTarget(undefined, '5.000')).toEqual({ value: '5.000', from: 'person' });
  });

  it('gives nothing when neither has a value', () => {
    expect(lineTarget(null, null)).toEqual({ value: null, from: null });
    expect(lineTarget(undefined, undefined)).toEqual({ value: null, from: null });
  });
});
