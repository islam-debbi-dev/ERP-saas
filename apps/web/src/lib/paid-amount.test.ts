import { describe, expect, it } from 'vitest';
import { parsePaid } from './paid-amount';

describe('parsePaid', () => {
  it('treats an empty or blank field as 0', () => {
    expect(parsePaid('')?.toString()).toBe('0');
    expect(parsePaid('   ')?.toString()).toBe('0');
  });
  it('parses typed amounts', () => {
    expect(parsePaid('1 500,50')?.toString()).toBe('1500.5');
  });
  it('returns null for text that is not an amount', () => {
    expect(parsePaid('abc')).toBeNull();
    expect(parsePaid('1,2,3')).toBeNull();
  });
});
