import { describe, expect, it } from 'vitest';
import {
  assignTenantPartnerSchema,
  cancelSubscriptionPaymentSchema,
  commissionOf,
  PARTNER_RATES,
  type PartnerEntryLike,
  partnerBalance,
  partnerQuantitiesSchema,
  partnerRecordPaymentSchema,
  recordRemittanceSchema,
  settlementBlock,
} from './partners';

describe('commissionOf', () => {
  it.each([
    ['117000', '10', '11700.00'],
    ['117000', '20', '23400.00'],
    ['7500', '10', '750.00'],
    ['8250.55', '20', '1650.11'],
    ['0', '10', '0.00'],
    ['0.05', '10', '0.01'],
    ['0.04', '10', '0.00'],
  ])('%s at %s%% is %s', (amount, rate, expected) => {
    expect(commissionOf(amount, rate)).toBe(expected);
  });

  it('default rates', () => {
    expect(PARTNER_RATES).toEqual({ APPORT: '10.00', APPORT_SUPPORT: '20.00' });
  });
});

describe('partnerBalance', () => {
  it('sums signed amounts', () => {
    expect(
      partnerBalance([{ amount: '117000.00' }, { amount: '-11700.00' }, { amount: '-50000.00' }]),
    ).toBe('55300.00');
    expect(partnerBalance([])).toBe('0.00');
    expect(partnerBalance([{ amount: '-11700.00' }])).toBe('-11700.00');
  });
});

const NOW = new Date('2026-12-22T10:00:00.000Z');
const at = (day: string) => new Date(`${day}T10:00:00.000Z`);
const collected = (id: string, day: string, amount: string): PartnerEntryLike => ({
  id,
  kind: 'COLLECTED',
  amount,
  createdAt: at(day),
});
const base = { maxBalance: '300000.00', settlementDays: 30, now: NOW };

describe('settlementBlock', () => {
  it('is open when the partner holds little and recently', () => {
    const entries = [collected('a', '2026-12-20', '100000.00')];
    expect(settlementBlock({ ...base, balance: partnerBalance(entries), entries })).toBeNull();
  });

  it('OVER_MAX when the balance is above the limit', () => {
    const entries = [collected('a', '2026-12-20', '300000.01')];
    expect(settlementBlock({ ...base, balance: '300000.01', entries })).toEqual({
      reason: 'OVER_MAX',
      since: null,
    });
    expect(settlementBlock({ ...base, balance: '300000.00', entries })).toBeNull();
  });

  it('OVERDUE only after settlementDays: exact boundary', () => {
    const on = [collected('a', '2026-11-22', '1000.00')]; // 30 days ago
    const after = [collected('a', '2026-11-21', '1000.00')]; // 31 days ago
    expect(settlementBlock({ ...base, balance: '1000.00', entries: on })).toBeNull();
    expect(settlementBlock({ ...base, balance: '1000.00', entries: after })).toEqual({
      reason: 'OVERDUE',
      since: '2026-11-21',
    });
  });

  it('uses Algiers days: 23:30 UTC is already the next day', () => {
    const entries: PartnerEntryLike[] = [
      {
        id: 'a',
        kind: 'COLLECTED',
        amount: '1000.00',
        createdAt: new Date('2026-11-21T23:30:00Z'),
      },
    ];
    // Algiers day 2026-11-22: 30 days ago, not overdue.
    expect(settlementBlock({ ...base, balance: '1000.00', entries })).toBeNull();
  });

  it('commissions and remittances cover the oldest collections first (FIFO)', () => {
    const entries: PartnerEntryLike[] = [
      collected('a', '2026-10-01', '1000.00'),
      collected('b', '2026-12-15', '5000.00'),
      { id: 'c', kind: 'COMMISSION', amount: '-100.00', createdAt: at('2026-10-01') },
      { id: 'd', kind: 'REMITTED', amount: '-900.00', createdAt: at('2026-12-01') },
    ];
    // Old collection fully covered (100 + 900); the recent one is open and recent.
    expect(settlementBlock({ ...base, balance: partnerBalance(entries), entries })).toBeNull();
    // Cover only 800: the old one stays open and is overdue.
    const short = entries.map((e) => (e.id === 'd' ? { ...e, amount: '-800.00' } : e));
    expect(settlementBlock({ ...base, balance: partnerBalance(short), entries: short })).toEqual({
      reason: 'OVERDUE',
      since: '2026-10-01',
    });
  });

  it('a reversed collection no longer counts', () => {
    const entries: PartnerEntryLike[] = [
      collected('a', '2026-10-01', '1000.00'),
      {
        id: 'r',
        kind: 'REVERSAL',
        amount: '-1000.00',
        createdAt: at('2026-10-02'),
        reversesId: 'a',
      },
      collected('b', '2026-12-20', '2000.00'),
    ];
    expect(settlementBlock({ ...base, balance: partnerBalance(entries), entries })).toBeNull();
  });

  it('a partner who is owed money is never blocked', () => {
    const entries: PartnerEntryLike[] = [
      collected('a', '2026-01-01', '1000.00'),
      { id: 'c', kind: 'COMMISSION', amount: '-5000.00', createdAt: at('2026-12-01') },
    ];
    expect(settlementBlock({ ...base, balance: '-4000.00', entries })).toBeNull();
  });
});

describe('schemas', () => {
  it('assign: default rate follows the role, a typed rate is kept and capped', () => {
    const id = '6f1c2c1e-0000-4000-8000-000000000001';
    expect(
      assignTenantPartnerSchema.parse({ partnerId: id, role: 'APPORT_SUPPORT' }).ratePercent,
    ).toBe('20.00');
    expect(
      assignTenantPartnerSchema.parse({ partnerId: id, role: 'APPORT', ratePercent: '12.5' })
        .ratePercent,
    ).toBe('12.50');
    expect(
      assignTenantPartnerSchema.safeParse({ partnerId: id, ratePercent: '50.01' }).success,
    ).toBe(false);
    expect(assignTenantPartnerSchema.parse({ partnerId: null }).partnerId).toBeNull();
  });

  it('remittance needs a positive amount and a method', () => {
    expect(recordRemittanceSchema.safeParse({ amount: '0', method: 'ESPECES' }).success).toBe(
      false,
    );
    expect(recordRemittanceSchema.parse({ amount: '5000', method: 'ESPECES' }).amount).toBe('5000');
  });

  it('cancel needs a reason', () => {
    expect(cancelSubscriptionPaymentSchema.safeParse({ reason: '' }).success).toBe(false);
    expect(cancelSubscriptionPaymentSchema.parse({ reason: 'Erreur de saisie' }).reason).toBe(
      'Erreur de saisie',
    );
  });

  it('partner schemas refuse an amount, a price or an edition', () => {
    expect(partnerRecordPaymentSchema.safeParse({ method: 'ESPECES', amount: '1' }).success).toBe(
      false,
    );
    expect(partnerQuantitiesSchema.safeParse({ vehicles: 6, customYearlyPrice: '1' }).success).toBe(
      false,
    );
    expect(partnerQuantitiesSchema.safeParse({ vehicles: 6 }).success).toBe(true);
  });
});
