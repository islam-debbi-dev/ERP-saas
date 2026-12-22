import { signupAllowed } from './signup-code';

describe('signupAllowed', () => {
  it('is open when no code is configured', () => {
    expect(signupAllowed(undefined, undefined)).toBe(true);
    expect(signupAllowed(undefined, 'anything')).toBe(true);
  });

  it('needs the exact code when one is configured', () => {
    const code = 'debvora-2026-secret';
    expect(signupAllowed(code, undefined)).toBe(false);
    expect(signupAllowed(code, '')).toBe(false);
    expect(signupAllowed(code, 'debvora-2026-Secret')).toBe(false);
    expect(signupAllowed(code, 'debvora-2026-secret')).toBe(true);
    expect(signupAllowed(code, '  debvora-2026-secret ')).toBe(true);
  });
});
