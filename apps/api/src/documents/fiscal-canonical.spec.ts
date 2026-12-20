import { canonicalAmount, canonicalString, fiscalHash, GENESIS_HASH } from './fiscal-canonical';

/** The example of docs/fiscal/dossier-technique.md: anyone can recompute it with shasum. */
const LINE_1 = {
  tenantId: '3f2b8c1e-5a47-4d0e-9c1b-7a6e2d4f8b10',
  docType: 'BL',
  year: 2026,
  seq: 1,
  kind: 'SALE_VALIDATED',
  refId: '9d1c6a52-0b3e-4f7a-8e21-5c4d7b9a1e33',
  number: 'BL-2026-000001',
  documentDate: '2026-12-20',
  businessDay: '2026-12-20',
  clientId: 'c0a8e7b4-2d65-4a19-b3f0-6e8d1a2c9f47',
  totalHt: '1000.00',
  totalTva: '190.00',
  totalTtc: '1190.00',
  timbre: '0.00',
  amount: null,
  paymentMode: null,
  softwareVersion: '1.4.0',
  createdAt: new Date('2026-12-20T09:15:30.123Z'),
} as const;

const CANONICAL_1 =
  '3f2b8c1e-5a47-4d0e-9c1b-7a6e2d4f8b10|BL|2026|1|SALE_VALIDATED|9d1c6a52-0b3e-4f7a-8e21-5c4d7b9a1e33|BL-2026-000001|2026-12-20|2026-12-20|c0a8e7b4-2d65-4a19-b3f0-6e8d1a2c9f47|1000.00|190.00|1190.00|0.00|||0|1.4.0|2026-12-20T09:15:30.123Z';
const HASH_1 = '795001d6072b50b92116885264e714611628f9e1e0b2ba45b52e6d4bcf3e9883';
const HASH_2 = 'acdc9f4e3905310923b426cbc0090e6b27a9ab25b9545cfcf69825902097a70b';

describe('fiscal canonical string and hash', () => {
  it('builds the documented canonical string', () => {
    expect(canonicalString(LINE_1)).toBe(CANONICAL_1);
  });

  it('first line: sha256 of 64 zeros, a pipe and the canonical string', () => {
    expect(GENESIS_HASH).toBe('0'.repeat(64));
    expect(fiscalHash(GENESIS_HASH, LINE_1)).toBe(HASH_1);
  });

  it('chains: line 2 hashes line 1 hash, then its own canonical string', () => {
    const line2 = {
      ...LINE_1,
      seq: 2,
      refId: '1e7f4b90-6c2d-4a85-9d03-8b5a3c6e2f71',
      number: 'BL-2026-000002',
      documentDate: '2026-12-19',
      clientId: null,
      totalHt: '250.50',
      totalTva: '47.60',
      totalTtc: '298.10',
      createdAt: new Date('2026-12-20T09:16:02.007Z'),
    };
    expect(canonicalString(line2)).toBe(
      '3f2b8c1e-5a47-4d0e-9c1b-7a6e2d4f8b10|BL|2026|2|SALE_VALIDATED|1e7f4b90-6c2d-4a85-9d03-8b5a3c6e2f71|BL-2026-000002|2026-12-19|2026-12-20||250.50|47.60|298.10|0.00|||0|1.4.0|2026-12-20T09:16:02.007Z',
    );
    expect(fiscalHash(HASH_1, line2)).toBe(HASH_2);
    expect(fiscalHash(GENESIS_HASH, line2)).not.toBe(HASH_2);
  });

  it('amounts: two decimals, sign kept, zero never negative', () => {
    expect(canonicalAmount('12')).toBe('12.00');
    expect(canonicalAmount('-1190')).toBe('-1190.00');
    expect(canonicalAmount('-0')).toBe('0.00');
    expect(canonicalAmount('-0.00')).toBe('0.00');
    expect(canonicalAmount(null)).toBe('');
    expect(canonicalAmount(undefined)).toBe('');
  });

  it('a Date day is read in UTC, a string is cut to 10 characters', () => {
    const a = canonicalString({ ...LINE_1, documentDate: new Date('2026-12-20T00:00:00.000Z') });
    const b = canonicalString({ ...LINE_1, documentDate: '2026-12-20T00:00:00.000Z' });
    expect(a).toBe(CANONICAL_1);
    expect(b).toBe(CANONICAL_1);
  });

  it('groupedFromBls is 1 for a facture made from BLs, else 0', () => {
    expect(canonicalString({ ...LINE_1, groupedFromBls: true })).toBe(
      CANONICAL_1.replace('|0.00|||0|1.4.0|', '|0.00|||1|1.4.0|'),
    );
    expect(canonicalString({ ...LINE_1, groupedFromBls: false })).toBe(CANONICAL_1);
    expect(canonicalString({ ...LINE_1, groupedFromBls: null })).toBe(CANONICAL_1);
  });

  it('a payment line: amount and mode filled, totals empty', () => {
    const s = canonicalString({
      ...LINE_1,
      docType: 'VER',
      kind: 'PAYMENT',
      totalHt: null,
      totalTva: null,
      totalTtc: null,
      timbre: null,
      amount: '-500',
      paymentMode: 'CHEQUE',
    });
    expect(s).toContain('|||||-500.00|CHEQUE|0|1.4.0|');
  });
});
