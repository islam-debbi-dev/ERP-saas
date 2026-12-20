import { describe, expect, it } from 'vitest';
import { shortHash } from './fiscal';

describe('shortHash', () => {
  it('keeps the first 8 characters, the fingerprint printed on documents', () => {
    expect(shortHash('a89bf9e53bbe069ccb009c3746545af3')).toBe('a89bf9e5');
  });
  it('is empty for no hash', () => {
    expect(shortHash(null)).toBe('');
    expect(shortHash(undefined)).toBe('');
  });
});
