import { describe, expect, it } from 'vitest';
import { wilayaCodesQuery } from './common';

describe('wilayaCodesQuery', () => {
  it('reads the comma form and a repeated key, once each', () => {
    expect(wilayaCodesQuery.parse('28, 5,28,')).toEqual([28, 5]);
    expect(wilayaCodesQuery.parse(['28', '5', '28'])).toEqual([28, 5]);
    expect(wilayaCodesQuery.parse(undefined)).toBeUndefined();
    expect(wilayaCodesQuery.parse('')).toBeUndefined();
  });

  it('refuses 101 values, even when they are all the same wilaya', () => {
    expect(wilayaCodesQuery.safeParse(Array(101).fill('28').join(',')).success).toBe(false);
    expect(wilayaCodesQuery.safeParse(Array(101).fill('28')).success).toBe(false);
  });

  it('accepts 100 values', () => {
    expect(wilayaCodesQuery.parse(Array(100).fill('28').join(','))).toEqual([28]);
  });

  it('refuses numbers out of range and non numbers', () => {
    for (const bad of ['0', '70', '1.5', '-1', 'x']) {
      expect(wilayaCodesQuery.safeParse(bad).success).toBe(false);
    }
  });
});
