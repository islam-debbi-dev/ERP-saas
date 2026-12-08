import { Injectable } from '@nestjs/common';

/** Attempts allowed per key (IP, identifier) in one window. */
export const LOGIN_ATTEMPTS_PER_WINDOW = 10;
export const LOGIN_WINDOW_MS = 60_000;
/** Above this many keys, expired windows are swept before adding one. */
const SWEEP_ABOVE = 10_000;
/** Wrong passwords in a row before a lock, and for how long. */
export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;
const LOCK_MS = LOCK_MINUTES * 60_000;

interface Window {
  start: number;
  count: number;
}

/** Wrong passwords of one account from one address. */
interface Failures {
  count: number;
  lockedUntil: number | null;
  /** Forgotten after this: 15 minutes after the last failure, or when the lock ends. */
  expiresAt: number;
}

/**
 * Counters in memory: enough for one API process (the MVP runs one). With several instances,
 * or after a restart, each one counts on its own.
 *
 * Two of them: a fixed window per key (an address), and the wrong passwords per account and
 * address. The account lock holds for that address only, so nobody can lock a user out of
 * his account from somewhere else (audit 02, B-8).
 */
@Injectable()
export class LoginLimiter {
  private readonly windows = new Map<string, Window>();
  /** Account id, then address. */
  private readonly failures = new Map<string, Map<string, Failures>>();

  /** Counts one attempt for each key; false when any of them is over the limit. */
  hit(keys: string[], now = Date.now()): boolean {
    if (this.windows.size > SWEEP_ABOVE) this.sweep(now);
    let allowed = true;
    for (const key of keys) {
      const w = this.windows.get(key);
      if (!w || now - w.start >= LOGIN_WINDOW_MS) {
        this.windows.set(key, { start: now, count: 1 });
        continue;
      }
      w.count += 1;
      if (w.count > LOGIN_ATTEMPTS_PER_WINDOW) allowed = false;
    }
    return allowed;
  }

  /** Seconds until the oldest of these windows resets (for Retry-After). */
  retryAfter(keys: string[], now = Date.now()): number {
    const ends = keys
      .map((k) => this.windows.get(k))
      .filter((w): w is Window => w !== undefined)
      .map((w) => w.start + LOGIN_WINDOW_MS - now);
    return Math.max(1, Math.ceil(Math.max(0, ...ends) / 1000));
  }

  isLocked(accountId: string, address: string, now = Date.now()): boolean {
    return (this.failures.get(accountId)?.get(address)?.lockedUntil ?? 0) > now;
  }

  /** Counts one wrong password; the fifth locks this account for this address. */
  fail(
    accountId: string,
    address: string,
    now = Date.now(),
  ): { failures: number; lockedUntil: Date | null } {
    if (this.failures.size > SWEEP_ABOVE) this.sweepFailures(now);
    const byAddress = this.failures.get(accountId) ?? new Map<string, Failures>();
    this.failures.set(accountId, byAddress);
    // One account tried from many addresses must not grow without end either.
    if (byAddress.size > SWEEP_ABOVE) {
      for (const [a, f] of byAddress) if (f.expiresAt <= now) byAddress.delete(a);
    }
    const previous = byAddress.get(address);
    const count = (previous && previous.expiresAt > now ? previous.count : 0) + 1;
    const lockedUntil = count >= MAX_FAILED_LOGINS ? now + LOCK_MS : null;
    byAddress.set(address, {
      // A lock uses up the count: after it, five more attempts.
      count: lockedUntil ? 0 : count,
      lockedUntil,
      expiresAt: now + LOCK_MS,
    });
    return { failures: count, lockedUntil: lockedUntil ? new Date(lockedUntil) : null };
  }

  /** After a right password from this address. */
  clear(accountId: string, address: string): void {
    this.failures.get(accountId)?.delete(address);
  }

  /** After a new password: every address starts over. */
  unlock(accountId: string): void {
    this.failures.delete(accountId);
  }

  /** The latest lock still running on this account, from any address (the users screen). */
  lockedUntil(accountId: string, now = Date.now()): Date | null {
    const ends = [...(this.failures.get(accountId)?.values() ?? [])].map((f) => f.lockedUntil ?? 0);
    const latest = Math.max(0, ...ends);
    return latest > now ? new Date(latest) : null;
  }

  private sweepFailures(now: number): void {
    for (const [accountId, byAddress] of this.failures) {
      for (const [address, f] of byAddress) {
        if (f.expiresAt <= now) byAddress.delete(address);
      }
      if (byAddress.size === 0) this.failures.delete(accountId);
    }
  }

  private sweep(now: number): void {
    for (const [key, w] of this.windows) {
      if (now - w.start >= LOGIN_WINDOW_MS) this.windows.delete(key);
    }
  }
}
