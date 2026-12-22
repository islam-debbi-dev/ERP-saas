import { afterEach, describe, expect, it } from 'vitest';
import { referralCode } from './referral';

afterEach(() => window.sessionStorage.clear());

describe('referralCode', () => {
  it('keeps the code of the URL and gives it back after a reload', () => {
    expect(referralCode('ABC234')).toBe('ABC234');
    expect(referralCode(null)).toBe('ABC234');
  });

  it('is null when there never was one', () => {
    expect(referralCode(null)).toBeNull();
    expect(referralCode('  ')).toBeNull();
  });
});
