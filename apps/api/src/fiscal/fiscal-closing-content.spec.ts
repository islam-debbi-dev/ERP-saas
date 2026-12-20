import { GENESIS_HASH } from '../documents/fiscal-canonical';
import {
  buildContent,
  canonicalClosing,
  closingHash,
  type JournalGroup,
  stableJson,
  ZERO_GRAND_TOTAL,
} from './fiscal-closing-content';

const group = (
  g: Partial<JournalGroup> & Pick<JournalGroup, 'docType' | 'kind'>,
): JournalGroup => ({
  day: '2026-12-20',
  groupedFromBls: false,
  paymentMode: null,
  n: 1,
  ht: null,
  tva: null,
  ttc: null,
  timbre: null,
  amount: null,
  ...g,
});

describe('fiscal closing content', () => {
  const sale = (docType: string, grouped: boolean, ttc: string) =>
    group({
      docType,
      kind: 'SALE_VALIDATED',
      groupedFromBls: grouped,
      ht: ttc,
      tva: '0.00',
      ttc,
      timbre: '0.00',
    });

  it('counts a facture from BLs in FAC but leaves it, and its ANN, out of the grand total', () => {
    const content = buildContent(
      [
        sale('BL', false, '100.00'),
        sale('FAC', false, '50.00'),
        sale('FAC', true, '100.00'),
        group({
          docType: 'ANN',
          kind: 'CANCELLATION',
          groupedFromBls: true,
          ht: '-100.00',
          tva: '0.00',
          ttc: '-100.00',
          timbre: '0.00',
        }),
        group({
          docType: 'ANN',
          kind: 'CANCELLATION',
          ht: '-10.00',
          tva: '0.00',
          ttc: '-10.00',
          timbre: '0.00',
        }),
        group({ docType: 'AV', kind: 'RETURN', ht: '20.00', tva: '0.00', ttc: '20.00' }),
      ],
      [{ docType: 'BL', year: 2026, lastSeq: 1 }],
      { ht: '1000.00', tva: '0.00', ttc: '1000.00', timbre: '0.00' },
    );
    expect(content.totals['FAC']).toMatchObject({ count: 2, ttc: '150.00' });
    expect(content.totals['BL']).toMatchObject({ count: 1, ttc: '100.00' });
    expect(content.cancellationsTotal).toMatchObject({ count: 2, ttc: '-110.00' });
    expect(content.returnsTotal).toMatchObject({ count: 1, ttc: '20.00' });
    // 1000 + 100 + 50 - 10 - 20; the facture from BLs (100) and its ANN (-100) are out.
    expect(content.grandTotal.ttc).toBe('1120.00');
    expect(content.lastSeq).toEqual({ 'BL-2026': 1 });
  });

  it('payments by mode: PAYMENT positive, PAYMENT_BOUNCED negative', () => {
    const content = buildContent(
      [
        group({ docType: 'VER', kind: 'PAYMENT', paymentMode: 'CHEQUE', amount: '700.00' }),
        group({
          docType: 'VER',
          kind: 'PAYMENT_BOUNCED',
          paymentMode: 'CHEQUE',
          amount: '-700.00',
        }),
        group({ docType: 'VER', kind: 'PAYMENT', paymentMode: 'ESPECES', n: 2, amount: '350.50' }),
      ],
      [],
      ZERO_GRAND_TOTAL,
    );
    expect(content.paymentsByMode).toEqual({ CHEQUE: '0.00', ESPECES: '350.50' });
    expect(content.grandTotal).toEqual(ZERO_GRAND_TOTAL);
  });

  it('stable json: sorted keys, no spaces, amounts with two decimals', () => {
    expect(stableJson({ b: '1', a: { d: '2.5', c: 3 } })).toBe(
      '{"a":{"c":3,"d":"2.50"},"b":"1.00"}',
    );
  });

  it('the documented example: canonical string and hash, recomputable with shasum', () => {
    const content = buildContent(
      [
        group({
          docType: 'BL',
          kind: 'SALE_VALIDATED',
          n: 2,
          ht: '1250.50',
          tva: '237.60',
          ttc: '1488.10',
          timbre: '0.00',
        }),
      ],
      [{ docType: 'BL', year: 2026, lastSeq: 2 }],
      ZERO_GRAND_TOTAL,
    );
    const input = {
      tenantId: '3f2b8c1e-5a47-4d0e-9c1b-7a6e2d4f8b10',
      seq: 1,
      period: 'DAY',
      periodStart: '2026-12-20',
      periodEnd: '2026-12-20',
      createdAt: new Date('2026-12-22T00:10:05.000Z'),
      content,
    };
    expect(canonicalClosing(input)).toBe(
      '3f2b8c1e-5a47-4d0e-9c1b-7a6e2d4f8b10|1|DAY|2026-12-20|2026-12-20|2026-12-22T00:10:05.000Z|{"cancellationsTotal":{"amount":"0.00","count":0,"ht":"0.00","timbre":"0.00","ttc":"0.00","tva":"0.00"},"grandTotal":{"ht":"1250.50","timbre":"0.00","ttc":"1488.10","tva":"237.60"},"lastSeq":{"BL-2026":2},"paymentsByMode":{},"returnsTotal":{"count":0,"ht":"0.00","ttc":"0.00","tva":"0.00"},"totals":{"BL":{"count":2,"ht":"1250.50","timbre":"0.00","ttc":"1488.10","tva":"237.60"},"FAC":{"count":0,"ht":"0.00","timbre":"0.00","ttc":"0.00","tva":"0.00"}}}',
    );
    expect(closingHash(GENESIS_HASH, input)).toBe(
      'c3d90022fc1c49318f3c4ff64ecd4aceb43efc3061e4e2cebbe76c86b592a215',
    );
    expect(closingHash('a'.repeat(64), input)).not.toBe(closingHash(GENESIS_HASH, input));
  });
});
