import { z } from 'zod';
import { CURRENCIES } from '../landed-cost';
import { parseDA } from '../money';
import { WILAYA_MAX, WILAYA_MIN } from '../wilayas';

/** C0 controls and DEL. PostgreSQL refuses U+0000 in text; none of them belongs in a search. */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/**
 * The free-text `search` of a list: trimmed, at most `max` characters, no control character.
 * Without the last rule a NUL byte reaches Postgres and comes back as a 500 (REPORT-35, A-2).
 */
export const searchText = (max = 100) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((v) => !CONTROL_CHARS.test(v), 'invalid_characters');

/**
 * A number sent in a query string, written as JavaScript prints one: `36.75`, `-3`, `1e-7`
 * (a longitude a few centimetres from Greenwich, which crosses Algeria).
 * `z.coerce.number()` is `Number(v)`, which reads `''` and `' '` as 0 and takes `0x24`:
 * an empty `lat=&lng=` was the position 0°N 0°E (REPORT-35, A-6).
 */
export const decimalQuery = z
  .string()
  .regex(/^-?(?:\d{1,20}(?:\.\d{0,20})?|\.\d{1,20})(?:[eE][-+]?\d{1,3})?$/, 'invalid_number')
  .transform(Number);

/**
 * A real calendar day, `YYYY-MM-DD`, from 2000 to 2099. A looser check lets `2026-13-01` or
 * year 0 reach `periods.ts` and Postgres, which both throw: a 500 (REPORT-37, H1).
 */
export const isoDay = z.iso
  .date({ error: 'invalid_date' })
  .refine((v) => v >= '2000-01-01' && v <= '2099-12-31', 'invalid_date');

/** A month `YYYY-MM` of the statistics, same years as `isoDay`: year 0 was a 500 too. */
export const isoMonth = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, 'invalid_month');

/**
 * Both ends of a range are days. Zod still runs a refinement after a field failed, so every
 * refinement on a range asks this first: it must never throw.
 */
export const areDays = (from: unknown, to: unknown): boolean =>
  isoDay.safeParse(from).success && isoDay.safeParse(to).success;

/** A currency code of `CURRENCIES` (phase 22). */
export const currencyCode = z.enum(CURRENCIES);

/** DZD per 1 unit of a currency (the bank domiciliation rate), > 0, at most 6 decimals. */
export const exchangeRateString = z
  .string()
  .refine((v) => {
    const parsed = parseDA(v);
    return parsed !== null && parsed.gt(0) && parsed.decimalPlaces() <= 6 && parsed.lt(1_000_000);
  }, 'invalid_rate')
  .transform((v) => normalizeDecimal(v));

/**
 * The largest amount a request may carry: 9 999 999 999,99 DA. The columns are
 * `Decimal(14,2)` (twelve digits before the comma), and a total or a balance is computed from
 * what is sent: an amount that just fits its own column overflowed the next one and answered
 * 500 (audit 01 #2; audit 02, B-4). Two digits of room are left for those sums. No grossiste
 * writes a ten-billion-dinar line; the API filter still answers 400 if a sum overflows.
 */
export const MAX_MONEY = '9999999999.99';
/** The largest quantity a request may carry (`Decimal(14,3)`), with the same room. */
export const MAX_QUANTITY = '99999999.999';

type Parsed = NonNullable<ReturnType<typeof parseDA>>;
/** True when an amount, a price or a cost (signed or not) is within `MAX_MONEY`. */
export const fitsMoney = (v: Parsed): boolean => v.abs().lte(MAX_MONEY);
/** True when a quantity (signed or not) is within `MAX_QUANTITY`. */
export const fitsQuantity = (v: Parsed): boolean => v.abs().lte(MAX_QUANTITY);

/** A non-negative money amount sent as a string (`"1500.00"`, `"1 500,00"`), max 2 decimals. */
export const amountString = z.string().refine((v) => {
  const parsed = parseDA(v);
  return (
    parsed !== null && !parsed.isNegative() && parsed.decimalPlaces() <= 2 && fitsMoney(parsed)
  );
}, 'invalid_amount');

/** A rate in percent, 0 to 100, at most `decimals` decimals. */
export const percentString = (decimals: number) =>
  z.string().refine((v) => {
    const parsed = parseDA(v);
    return (
      parsed !== null &&
      !parsed.isNegative() &&
      parsed.lte(100) &&
      parsed.decimalPlaces() <= decimals
    );
  }, 'invalid_rate');

/** A quantity as a string, at most 3 decimals; `positive` refuses 0. */
export const quantityString = (opts: { positive: boolean }) =>
  z.string().refine((v) => {
    const parsed = parseDA(v);
    if (parsed === null || parsed.isNegative() || parsed.decimalPlaces() > 3) return false;
    if (!fitsQuantity(parsed)) return false;
    return opts.positive ? parsed.gt(0) : true;
  }, 'invalid_quantity');

/**
 * Normalizes a decimal string (`"1 500,5"` → `"1500.5"`), as the `.transform()` after a
 * `.refine()`. zod runs a transform even when the refine before it failed, so a value that
 * is not a number is given back as it is: the refine has already recorded the issue, and
 * throwing here turned a validation error into a 500 (`factorToBase: ""`, audit 02, B-4).
 */
export function normalizeDecimal(value: string): string {
  return parseDA(value)?.toString() ?? value;
}

/** `wilayaCodes` of a query string (`28,5` or a repeated key): wilaya numbers, at most 100 (phase 41b). */
export const wilayaCodesQuery = z
  .preprocess(
    (v) => {
      if (v === undefined || v === '') return undefined;
      if (typeof v !== 'string' && !Array.isArray(v)) return v;
      const parts: unknown[] = Array.isArray(v) ? v : v.split(',');
      const texts = parts.map((p) => (typeof p === 'string' ? p.trim() : p));
      return texts.filter((p) => p !== '');
    },
    // The cap counts the values sent, before duplicates go: 101 values are refused even if
    // they are all the same wilaya, so the limit means something.
    z
      .array(z.coerce.number().int().min(WILAYA_MIN).max(WILAYA_MAX))
      .max(100)
      .transform((codes) => [...new Set(codes)])
      .optional(),
  )
  .optional();
