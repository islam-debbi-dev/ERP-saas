import {
  LOCK_MINUTES,
  LOGIN_ATTEMPTS_PER_WINDOW,
  LOGIN_WINDOW_MS,
  LoginLimiter,
  MAX_FAILED_LOGINS,
} from './login-limiter';

describe('LoginLimiter', () => {
  it('allows the limit, refuses the next one, and resets with the window', () => {
    const limiter = new LoginLimiter();
    const t0 = 1_000_000;
    for (let i = 0; i < LOGIN_ATTEMPTS_PER_WINDOW; i++) {
      expect(limiter.hit(['ip:1'], t0 + i)).toBe(true);
    }
    expect(limiter.hit(['ip:1'], t0 + 100)).toBe(false);
    expect(limiter.retryAfter(['ip:1'], t0 + 100)).toBe(60);
    expect(limiter.hit(['ip:1'], t0 + LOGIN_WINDOW_MS)).toBe(true);
  });

  it('refuses when any key is over, and counts keys separately', () => {
    const limiter = new LoginLimiter();
    for (let i = 0; i < LOGIN_ATTEMPTS_PER_WINDOW; i++) limiter.hit(['ip:1', `id:${i}`], 0);
    expect(limiter.hit(['ip:2', 'id:0'], 1)).toBe(true);
    expect(limiter.hit(['ip:1', 'id:new'], 1)).toBe(false);
  });

  it('locks one account for one address after five failures, for 15 minutes', () => {
    const limiter = new LoginLimiter();
    const lock = LOCK_MINUTES * 60_000;
    for (let i = 1; i < MAX_FAILED_LOGINS; i++) {
      expect(limiter.fail('u1', 'a', i)).toEqual({ failures: i, lockedUntil: null });
    }
    expect(limiter.fail('u1', 'a', 10).lockedUntil).toEqual(new Date(10 + lock));
    expect(limiter.isLocked('u1', 'a', 11)).toBe(true);
    expect(limiter.isLocked('u1', 'b', 11)).toBe(false);
    expect(limiter.isLocked('u2', 'a', 11)).toBe(false);
    expect(limiter.lockedUntil('u1', 11)).toEqual(new Date(10 + lock));
    expect(limiter.isLocked('u1', 'a', 10 + lock)).toBe(false);
    expect(limiter.lockedUntil('u1', 10 + lock)).toBeNull();
  });

  it('starts over after a right password, a new password, or 15 quiet minutes', () => {
    const limiter = new LoginLimiter();
    limiter.fail('u1', 'a', 0);
    limiter.clear('u1', 'a');
    expect(limiter.fail('u1', 'a', 1).failures).toBe(1);
    limiter.unlock('u1');
    expect(limiter.fail('u1', 'a', 2).failures).toBe(1);
    expect(limiter.fail('u1', 'a', 2 + LOCK_MINUTES * 60_000).failures).toBe(1);
  });

  it('forgets the expired addresses of one account tried from many addresses', () => {
    const limiter = new LoginLimiter();
    const lock = LOCK_MINUTES * 60_000;
    for (let i = 0; i <= 10_000; i++) limiter.fail('u1', `a${i}`, 0);
    limiter.fail('u1', 'late', lock + 1);
    // Reads the private map: the sweep has no other visible effect.
    const failures = (limiter as unknown as { failures: Map<string, Map<string, unknown>> })
      .failures;
    expect(failures.get('u1')?.size).toBe(1);
  });
});
