import { createHash, createHmac } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** TOTP code (RFC 6238, SHA-1, 6 digits, 30 s) for a base32 secret: the super-admin login. */
export function totp(secretBase32: string, at = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of secretBase32.replace(/=+$/, '').toUpperCase()) {
    value = (value << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const hmac = createHmac('sha1', Buffer.from(bytes)).update(msg).digest();
  const offset = hmac[hmac.length - 1]! & 0xf;
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/**
 * A code the API has not seen yet, for the super-admin login: a code works once (audit-02
 * B-10). The last step used is kept in a temp file (named from a hash of the secret), so
 * global setup and the specs, separate processes, do not collide. Takes the next step's code
 * when this one is used (the API allows one step ahead), and waits when that one is too.
 */
export async function freshTotp(secretBase32: string): Promise<string> {
  const id = createHash('sha256').update(secretBase32).digest('hex').slice(0, 16);
  const file = join(tmpdir(), `erp-e2e-totp-${id}`);
  const last = existsSync(file) ? Number(readFileSync(file, 'utf8')) : 0;
  const step = Math.max(Math.floor(Date.now() / 30_000), last + 1);
  writeFileSync(file, String(step));
  // The step must be at most one ahead of the clock when the API reads it.
  const wait = (step - 1) * 30_000 - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait + 200));
  return totp(secretBase32, step * 30_000);
}
