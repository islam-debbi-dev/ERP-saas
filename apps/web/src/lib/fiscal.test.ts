import { describe, expect, it } from 'vitest';
import type { FiscalVerifyStateDto } from '@erp/shared';
import { shortHash, VERIFY_POLL_MS, verifyRefetchInterval } from './fiscal';

describe('shortHash', () => {
  it('keeps the first 8 characters, the fingerprint printed on documents', () => {
    expect(shortHash('a89bf9e53bbe069ccb009c3746545af3')).toBe('a89bf9e5');
  });
  it('is empty for no hash', () => {
    expect(shortHash(null)).toBe('');
    expect(shortHash(undefined)).toBe('');
  });
});

describe('verifyRefetchInterval', () => {
  const running = { startedAt: '2026-12-20T10:00:00.000Z', elapsedMs: 1000, startedBy: null };
  it('polls every 2 s while a run is in progress', () => {
    expect(verifyRefetchInterval({ running, last: null } satisfies FiscalVerifyStateDto)).toBe(
      VERIFY_POLL_MS,
    );
    expect(VERIFY_POLL_MS).toBe(2000);
  });
  it('stops when nothing runs, and before the first answer', () => {
    expect(verifyRefetchInterval({ running: null, last: null })).toBe(false);
    expect(verifyRefetchInterval(undefined)).toBe(false);
  });
});
