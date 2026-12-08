import { base32Decode, base32Encode, hotp, newTotpSecret, totp, verifyTotp } from './totp';

// RFC 6238 appendix B, SHA-1 key "12345678901234567890" (the 8-digit vectors, last 6 digits).
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));
const VECTORS: [number, string][] = [
  [59, '287082'],
  [1111111109, '081804'],
  [1111111111, '050471'],
  [1234567890, '005924'],
  [2000000000, '279037'],
  [20000000000, '353130'],
];

describe('TOTP (RFC 6238)', () => {
  it.each(VECTORS)('at %i s the code is %s', (seconds, code) => {
    expect(totp(RFC_SECRET, new Date(seconds * 1000))).toBe(code);
  });

  it('matches the RFC 4226 HOTP vectors', () => {
    const secret = Buffer.from('12345678901234567890');
    expect([0, 1, 2, 9].map((c) => hotp(secret, c))).toEqual([
      '755224',
      '287082',
      '359152',
      '520489',
    ]);
  });

  it('accepts one step of drift either way, not two, and says which step matched', () => {
    const at = new Date(1111111111 * 1000);
    const step = Math.floor(1111111111 / 30);
    const check = (offsetMs: number) =>
      verifyTotp(RFC_SECRET, totp(RFC_SECRET, new Date(at.getTime() + offsetMs)), at);
    expect(check(-30_000)).toBe(step - 1);
    expect(check(0)).toBe(step);
    expect(check(30_000)).toBe(step + 1);
    expect(check(-90_000)).toBeNull();
    expect(verifyTotp(RFC_SECRET, 'abcdef', at)).toBeNull();
    expect(verifyTotp(RFC_SECRET, '12345', at)).toBeNull();
  });

  it('base32 round-trips and new secrets are 160 bits', () => {
    const buf = Buffer.from('any bytes ÿ\u0000', 'latin1');
    expect(base32Decode(base32Encode(buf))).toEqual(buf);
    expect(base32Decode(newTotpSecret())).toHaveLength(20);
  });
});
