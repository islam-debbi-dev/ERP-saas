import { describe, expect, it } from 'vitest';
import { checkDocumentDate } from './document-date';

describe('checkDocumentDate', () => {
  const today = '2026-12-20';
  it('accepts today, with or without a reason', () => {
    expect(checkDocumentDate({ documentDate: today, today })).toEqual({
      ok: true,
      backdated: false,
    });
    expect(checkDocumentDate({ documentDate: today, today, reason: 'x' }).ok).toBe(true);
  });
  it('asks for a reason of 3 to 255 characters for yesterday', () => {
    const yesterday = '2026-12-19';
    expect(checkDocumentDate({ documentDate: yesterday, today })).toEqual({
      ok: false,
      code: 'BACKDATE_REASON_REQUIRED',
    });
    expect(checkDocumentDate({ documentDate: yesterday, today, reason: ' ab ' }).ok).toBe(false);
    expect(checkDocumentDate({ documentDate: yesterday, today, reason: 'x'.repeat(256) }).ok).toBe(
      false,
    );
    expect(checkDocumentDate({ documentDate: yesterday, today, reason: '  panne  ' })).toEqual({
      ok: true,
      backdated: true,
      reason: 'panne',
    });
  });
  it('refuses older, future and cross-year dates', () => {
    const reason = 'une raison';
    for (const documentDate of ['2026-12-18', '2026-12-21', '2027-12-20']) {
      expect(checkDocumentDate({ documentDate, today, reason })).toEqual({
        ok: false,
        code: 'DOCUMENT_DATE_NOT_ALLOWED',
      });
    }
    expect(checkDocumentDate({ documentDate: '2026-12-31', today: '2027-01-01', reason })).toEqual({
      ok: false,
      code: 'DOCUMENT_DATE_NOT_ALLOWED',
    });
  });
});
