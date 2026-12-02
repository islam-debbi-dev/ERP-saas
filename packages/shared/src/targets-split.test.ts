import { describe, expect, it } from 'vitest';
import { remainingToSplit } from './targets-split';

describe('remainingToSplit', () => {
  it('is the team target minus the sum of the members', () => {
    expect(remainingToSplit('100', ['30', '25.5', null], 3)).toBe('44.500');
  });
  it('may be negative when more is given than received', () => {
    expect(remainingToSplit('100', ['70', '40'], 3)).toBe('-10.000');
    expect(remainingToSplit('1000.00', ['600.50', '500'], 2)).toBe('-100.50');
  });
  it('is the whole target when no member has a value', () => {
    expect(remainingToSplit('12', [null, null], 3)).toBe('12.000');
    expect(remainingToSplit('12', [], 3)).toBe('12.000');
  });
  it('is null without a team target, even when members have values', () => {
    expect(remainingToSplit(null, ['5', '6'], 3)).toBeNull();
  });
  it('does not drift on decimals', () => {
    expect(remainingToSplit('0.3', ['0.1', '0.2'], 3)).toBe('0.000');
  });
});
