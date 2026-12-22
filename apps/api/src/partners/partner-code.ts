import { randomInt } from 'node:crypto';

/** No 0/O, 1/I: a code read over the phone or typed from a screenshot stays unambiguous. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PARTNER_CODE_LENGTH = 6;

export function generatePartnerCode(): string {
  let code = '';
  for (let i = 0; i < PARTNER_CODE_LENGTH; i += 1) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}
