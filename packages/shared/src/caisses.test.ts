import { describe, expect, it } from 'vitest';
import { caissesOf, partCaisses } from './caisses';

describe('caissesOf', () => {
  it('divides the base quantity by the factor of the caisse unit', () => {
    expect(caissesOf('48', '24')).toBe('2.000');
    expect(caissesOf('36', '24')).toBe('1.500');
  });

  it('keeps 3 decimals, half up', () => {
    expect(caissesOf('1', '24')).toBe('0.042');
    expect(caissesOf('1', '3')).toBe('0.333');
    expect(caissesOf('2', '3')).toBe('0.667');
    // 5 / 8000 = 0.000625: rounds up to 0.001.
    expect(caissesOf('5', '8000')).toBe('0.001');
  });

  it('is null without a caisse unit, and never divides by zero', () => {
    expect(caissesOf('48', null)).toBeNull();
    expect(caissesOf('48', '0')).toBeNull();
  });

  it('is zero for no quantity', () => {
    expect(caissesOf('0', '24')).toBe('0.000');
  });

  it('is exact on a factor with decimals', () => {
    expect(caissesOf('12', '0.5')).toBe('24.000');
  });
});

describe('partCaisses', () => {
  it('is pro rata of the quantity', () => {
    expect(partCaisses('2.000', '48', '12')).toBe('0.500');
    expect(partCaisses('2.000', '48', '48')).toBe('2.000');
    expect(partCaisses('1.000', '3', '1')).toBe('0.333');
  });

  it('is null when the sale line has none', () => {
    expect(partCaisses(null, '48', '12')).toBeNull();
  });

  it('is null for a line of no quantity', () => {
    expect(partCaisses('0.000', '0', '0')).toBeNull();
  });
});
