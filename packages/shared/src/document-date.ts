import { addDays } from './periods';

export const BACKDATE_REASON_MIN = 3;
export const BACKDATE_REASON_MAX = 255;

/** What the date of a sale may be at validation (phase 45, F2). */
export type DocumentDateCheck =
  | { ok: true; backdated: false }
  /** Yesterday, same year, with a reason: `reason` is the trimmed text to store. */
  | { ok: true; backdated: true; reason: string }
  | { ok: false; code: 'DOCUMENT_DATE_NOT_ALLOWED' | 'BACKDATE_REASON_REQUIRED' };

/**
 * The date rule of a validated sale, one place for the API and the web. `today` is the
 * Algiers day of the server clock. Today is always fine. Yesterday is fine in the same
 * calendar year and only with a reason of 3 to 255 characters. Anything else (older,
 * future, or yesterday in the previous year) is refused.
 */
export function checkDocumentDate(input: {
  documentDate: string;
  today: string;
  reason?: string | null;
}): DocumentDateCheck {
  const { documentDate, today } = input;
  if (documentDate === today) return { ok: true, backdated: false };
  const yesterday = addDays(today, -1);
  if (documentDate !== yesterday || yesterday.slice(0, 4) !== today.slice(0, 4)) {
    return { ok: false, code: 'DOCUMENT_DATE_NOT_ALLOWED' };
  }
  const reason = (input.reason ?? '').trim();
  if (reason.length < BACKDATE_REASON_MIN || reason.length > BACKDATE_REASON_MAX) {
    return { ok: false, code: 'BACKDATE_REASON_REQUIRED' };
  }
  return { ok: true, backdated: true, reason };
}
