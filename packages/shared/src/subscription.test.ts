import { describe, expect, it } from 'vitest';
import {
  addMonths,
  daysUntil,
  effectiveSubscriptionStatus,
  extendPeriod,
  graceEndsAt,
  prorataAmount,
  remainingPeriod,
} from './subscription';

const DAY = 24 * 3600 * 1000;
const start = new Date('2026-11-01T10:00:00.000Z');
const trialEnd = new Date(start.getTime() + 30 * DAY);
const at = (days: number) => new Date(start.getTime() + days * DAY);
const trial = { status: 'TRIAL' as const, isFree: false, currentPeriodEnd: trialEnd };

describe('effectiveSubscriptionStatus', () => {
  it('stays in the stored status until the period end, included', () => {
    expect(effectiveSubscriptionStatus(trial, at(0))).toBe('TRIAL');
    expect(effectiveSubscriptionStatus(trial, at(30))).toBe('TRIAL');
    expect(effectiveSubscriptionStatus({ ...trial, status: 'ACTIVE' }, at(29))).toBe('ACTIVE');
  });

  it('is PAST_DUE for the 7 grace days, then SUSPENDED', () => {
    expect(effectiveSubscriptionStatus(trial, new Date(trialEnd.getTime() + 1))).toBe('PAST_DUE');
    expect(effectiveSubscriptionStatus(trial, at(31))).toBe('PAST_DUE');
    expect(effectiveSubscriptionStatus(trial, at(37))).toBe('PAST_DUE');
    expect(effectiveSubscriptionStatus(trial, new Date(at(37).getTime() + 1))).toBe('SUSPENDED');
    expect(effectiveSubscriptionStatus(trial, at(400))).toBe('SUSPENDED');
  });

  it('never suspends a free tenant', () => {
    expect(effectiveSubscriptionStatus({ ...trial, isFree: true }, at(400))).toBe('ACTIVE');
  });

  it('graceEndsAt is 7 days after the period end', () => {
    expect(graceEndsAt(trialEnd).toISOString()).toBe(at(37).toISOString());
  });
});

describe('daysUntil', () => {
  it('rounds up and never goes below zero', () => {
    expect(daysUntil(trialEnd, at(0))).toBe(30);
    expect(daysUntil(trialEnd, new Date(at(29).getTime() + 1))).toBe(1);
    expect(daysUntil(trialEnd, at(31))).toBe(0);
  });
});

describe('addMonths / extendPeriod', () => {
  it('clamps to the end of a shorter month', () => {
    expect(addMonths(new Date('2027-01-31T12:00:00Z'), 1).toISOString()).toBe(
      '2027-02-28T12:00:00.000Z',
    );
    expect(addMonths(new Date('2028-01-31T12:00:00Z'), 1).toISOString()).toBe(
      '2028-02-29T12:00:00.000Z',
    );
    expect(addMonths(new Date('2026-11-15T00:00:00Z'), 12).toISOString()).toBe(
      '2027-11-15T00:00:00.000Z',
    );
  });

  it('extends from the period end when paid early', () => {
    const { from, to } = extendPeriod(trialEnd, 1, at(10));
    expect(from).toEqual(trialEnd);
    expect(to).toEqual(addMonths(trialEnd, 1));
  });

  it('extends from now when paid late', () => {
    const now = at(45);
    const { from, to } = extendPeriod(trialEnd, 3, now);
    expect(from).toEqual(now);
    expect(to).toEqual(addMonths(now, 3));
  });
});

describe('remainingPeriod', () => {
  const d = (s: string) => new Date(s);
  it('splits into months and leftover days', () => {
    expect(remainingPeriod(d('2026-12-10T10:00:00Z'), d('2027-05-17T10:00:00Z'))).toEqual({
      months: 5,
      days: 7,
    });
  });
  it('clamps at month end: from 31 Jan', () => {
    // 31 Jan + 1 month = 28 Feb (2027), then 1 day to 1 Mar.
    expect(remainingPeriod(d('2027-01-31T10:00:00Z'), d('2027-03-01T10:00:00Z'))).toEqual({
      months: 1,
      days: 1,
    });
  });
  it('is zero on the last day and after the period', () => {
    expect(remainingPeriod(d('2027-01-10T08:00:00Z'), d('2027-01-10T20:00:00Z'))).toEqual({
      months: 0,
      days: 0,
    });
    expect(remainingPeriod(d('2027-02-01T08:00:00Z'), d('2027-01-10T20:00:00Z'))).toEqual({
      months: 0,
      days: 0,
    });
  });
  it('uses the Algiers day: 23:30 UTC is already the next day', () => {
    // 23:30 UTC on 9 Jan = 00:30 on 10 Jan in Algiers: no day left before 10 Jan.
    expect(remainingPeriod(d('2027-01-09T23:30:00Z'), d('2027-01-10T10:00:00Z'))).toEqual({
      months: 0,
      days: 0,
    });
    expect(remainingPeriod(d('2027-01-09T22:30:00Z'), d('2027-01-10T10:00:00Z'))).toEqual({
      months: 0,
      days: 1,
    });
  });
});

describe('prorataAmount', () => {
  const now = new Date('2026-12-10T10:00:00Z');
  const oldY = '18000.00';
  const newY = '36000.00';
  it('bills months only under 10 leftover days: 5 months 7 days = 7 500', () => {
    expect(prorataAmount(oldY, newY, now, new Date('2027-05-17T10:00:00Z')).amount).toBe('7500.00');
  });
  it('9 days is under the threshold, 10 days is billed', () => {
    const nine = prorataAmount(oldY, newY, now, new Date('2027-03-19T10:00:00Z'));
    expect(nine).toMatchObject({ months: 3, days: 9, amount: '4500.00' });
    const ten = prorataAmount(oldY, newY, now, new Date('2027-03-20T10:00:00Z'));
    expect(ten).toMatchObject({ months: 3, days: 10, amount: '5000.00' });
  });
  it('5 months 15 days = 8 250', () => {
    expect(prorataAmount(oldY, newY, now, new Date('2027-05-25T10:00:00Z')).amount).toBe('8250.00');
  });
  it('10 months exactly = 15 000 for one truck at 18 000 a year', () => {
    expect(prorataAmount(oldY, newY, now, new Date('2027-10-10T10:00:00Z'))).toEqual({
      months: 10,
      days: 0,
      amount: '15000.00',
    });
  });
  it('is 0 when the period ended, on its last day, or the price goes down or stays', () => {
    expect(prorataAmount(oldY, newY, now, new Date('2026-12-01T10:00:00Z')).amount).toBe('0.00');
    expect(prorataAmount(oldY, newY, now, new Date('2026-12-10T20:00:00Z')).amount).toBe('0.00');
    expect(prorataAmount(newY, oldY, now, new Date('2027-10-10T10:00:00Z')).amount).toBe('0.00');
    expect(prorataAmount(oldY, oldY, now, new Date('2027-10-10T10:00:00Z')).amount).toBe('0.00');
  });
  it('rounds half-up to 2 decimals', () => {
    // delta 100 over 0 months 11 days: 100 / 12 / 30 x 11 = 3.0555... -> 3.06
    expect(prorataAmount('0', '100', now, new Date('2026-12-21T10:00:00Z')).amount).toBe('3.06');
  });
});
