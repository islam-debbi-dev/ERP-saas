import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (s: string): Buffer => createHash('sha256').update(s, 'utf8').digest();

/**
 * Company sign-up gate. With no SIGNUP_CODE configured sign-up is open (dev, e2e);
 * otherwise the given code must match, compared in constant time.
 */
export function signupAllowed(expected: string | undefined, given: string | undefined): boolean {
  if (!expected) return true;
  if (!given) return false;
  return timingSafeEqual(digest(expected), digest(given.trim()));
}
