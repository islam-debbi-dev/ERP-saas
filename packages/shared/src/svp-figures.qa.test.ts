import { describe, expect, it } from 'vitest';
import { caissesOf, partCaisses } from './caisses';
import {
  achievementPercent,
  activationRate,
  coverageRate,
  landing,
  perWorkedDay,
  remainingPerDay,
  successRateSvp,
} from './distribution-stats';
import { money } from './money';
import { addDays } from './periods';
import { remainingToSplit } from './targets-split';
import {
  isCompanyWorkingDay,
  nextWorkingDay,
  workingDaysElapsed,
  workingDaysLeft,
  workingDaysOfMonth,
} from './work-calendar';

/**
 * Phase 40e, independent QA of the pure SVP helpers: the calendar edges, the forecast
 * floor, the reste à faire and the caisses shares. February 2027: Mondays 1, 8, 15, 22;
 * Fridays 5, 12, 19, 26 (off by default); 24 working days. April 2027 ends on a Friday.
 */
describe('SVP QA: the calendar of a month', () => {
  const both = (today: string, rules = {}) => ({
    month: workingDaysOfMonth(today, rules),
    elapsed: workingDaysElapsed(today, rules),
    left: workingDaysLeft(today, rules),
  });

  it('today on the Friday off: neither elapsed nor left, and the two still add up', () => {
    expect(both('2027-02-12')).toEqual({ month: 24, elapsed: 10, left: 14 });
  });

  it('today on a holiday: neither elapsed nor left', () => {
    const rules = { holidays: ['2027-02-22'] };
    expect(both('2027-02-22', rules)).toEqual({ month: 23, elapsed: 18, left: 5 });
  });

  it('today the 1st: nothing elapsed, the whole month left', () => {
    expect(both('2027-02-01')).toEqual({ month: 24, elapsed: 0, left: 24 });
  });

  it('today the last working day: one day left (today)', () => {
    expect(both('2027-02-28')).toEqual({ month: 24, elapsed: 23, left: 1 });
    // April 2027 ends on Friday the 30th: Thursday the 29th is the last working day.
    expect(both('2027-04-29')).toEqual({ month: 25, elapsed: 24, left: 1 });
    expect(both('2027-04-30')).toEqual({ month: 25, elapsed: 25, left: 0 });
  });

  it('a holiday typed on the Friday off is counted once', () => {
    expect(workingDaysOfMonth('2027-02-01', { holidays: ['2027-02-19'] })).toBe(24);
    expect(workingDaysOfMonth('2027-02-01', { holidays: ['2027-02-19', '2027-02-22'] })).toBe(23);
    // The same holiday typed twice is one day.
    expect(workingDaysOfMonth('2027-02-01', { holidays: ['2027-02-22', '2027-02-22'] })).toBe(23);
  });

  it('elapsed plus left is the month on every day of the month, Friday and holidays included', () => {
    const rules = { weeklyOffDays: [5, 6], holidays: ['2027-02-01', '2027-02-14', '2027-02-26'] };
    const month = workingDaysOfMonth('2027-02-01', rules);
    for (let day = '2027-02-01'; day <= '2027-02-28'; day = addDays(day, 1)) {
      expect(workingDaysElapsed(day, rules) + workingDaysLeft(day, rules)).toBe(month);
    }
  });

  it('reads the off days of today for the whole month: a change mid month rewrites the past days too', () => {
    // There is no history of the calendar: Saturday made off on the 15th also takes the
    // Saturdays 6 and 13 out of the days already elapsed (documented in the QA report).
    const before = workingDaysElapsed('2027-02-15', { weeklyOffDays: [5] });
    const after = workingDaysElapsed('2027-02-15', { weeklyOffDays: [5, 6] });
    expect(before - after).toBe(2);
  });

  it('nextWorkingDay throws on a calendar whose only working day is a year of holidays', () => {
    // Only Sunday is worked, and every Sunday of the next 60 weeks is a holiday.
    const holidays: string[] = [];
    for (let day = '2027-02-07', i = 0; i < 60; i++, day = addDays(day, 7)) holidays.push(day);
    const rules = { weeklyOffDays: [1, 2, 3, 4, 5, 6], holidays };
    expect(isCompanyWorkingDay('2027-02-07', rules)).toBe(false);
    expect(() => nextWorkingDay('2027-02-06', rules)).toThrow();
    // One Sunday freed: that Sunday is the answer.
    expect(nextWorkingDay('2027-02-06', { ...rules, holidays: holidays.slice(1) })).toBe(
      '2027-02-07',
    );
  });
});

describe('SVP QA: forecast, reste à faire and rates', () => {
  it('forecasts the sales of today alone when nothing was sold before today', () => {
    // R = 0 up to yesterday, 5 caisses sold today: never below the 5 sold.
    expect(landing('0', '8', '16', 3, '5')).toEqual({ value: '5.000', estimated: true });
  });

  it('forecasts nothing when no working day has elapsed, even with sales today', () => {
    expect(landing('0', '0', '24', 3, '5')).toBeNull();
  });

  it('is the réalisation itself in a month over (no day left)', () => {
    expect(landing('12.5', '24', '0', 3, '12.5')).toEqual({ value: '12.500', estimated: true });
  });

  it('does not count today twice: today is in the days left, not in R', () => {
    // R 10 over 5 days, 5 days left (today included), 4 sold today: 10 + 2 x 5 = 20.
    expect(landing('10', '5', '5', 2, '14')).toEqual({ value: '20.00', estimated: true });
  });

  it('keeps the floor when more came back than was sold (a negative month)', () => {
    expect(landing('-10', '5', '5', 2, '-10')?.value).toBe('-10.00');
  });

  it('gives a reste à faire of 0 once the objectif is reached, null without objectif or day left', () => {
    expect(remainingPerDay('10', '12', '4', 3)).toBe('0.000');
    expect(remainingPerDay('10', '10', '4', 3)).toBe('0.000');
    expect(remainingPerDay(null, '1', '4', 3)).toBeNull();
    expect(remainingPerDay('10', '1', '0', 3)).toBeNull();
  });

  it('gives no %, no moyenne and no rate on a zero base, never 0 or NaN', () => {
    expect(achievementPercent('5', '0')).toBeNull();
    expect(perWorkedDay('5', '0')).toBeNull();
    expect(successRateSvp('3', '0')).toBeNull();
    expect(coverageRate('0', '0')).toBeNull();
    expect(activationRate('2', '0')).toBeNull();
    // A rate may pass 100 % (more BL than visits): it is not capped.
    expect(successRateSvp('3', '2')).toBe('150.0');
  });

  it('reste à répartir: positive, negative, and null without a team target', () => {
    expect(remainingToSplit('100.000', ['30.000', null, '20.000'], 3)).toBe('50.000');
    expect(remainingToSplit('10.00', ['30.00'], 2)).toBe('-20.00');
    expect(remainingToSplit(null, ['30.000'], 3)).toBeNull();
    expect(remainingToSplit('10.000', [], 3)).toBe('10.000');
  });
});

describe('SVP QA: caisses', () => {
  it('has no caisses with a zero or missing factor, never a division by zero', () => {
    expect(caissesOf('24', '0')).toBeNull();
    expect(caissesOf('24', null)).toBeNull();
    expect(caissesOf('6', '12')).toBe('0.500');
  });

  it('a free unit line counts its caisses like a paid one', () => {
    expect(caissesOf('12', '12')).toBe('1.000');
  });

  it('a return of the whole line gives back exactly the line', () => {
    expect(partCaisses('2.500', '30', '30')).toBe('2.500');
    expect(partCaisses(null, '30', '10')).toBeNull();
    expect(partCaisses('1.000', '0', '0')).toBeNull();
  });

  it('three partial returns of a third never give back more than the line', () => {
    const parts = ['1', '1', '1'].map((q) => partCaisses('1.000', '3', q)!);
    expect(money(parts[0]!).plus(parts[1]!).plus(parts[2]!).lte('1.000')).toBe(true);
  });

  it('six partial returns of one piece never give back more caisses than the sale line', () => {
    // Line: 6 pieces = 1.000 caisse. Six returns of 1 piece, each given what the earlier
    // ones took (cumulative share): the sum is the line and the last one closes it.
    let back = money(0);
    const parts: string[] = [];
    for (let i = 0; i < 6; i++) {
      const p = partCaisses('1.000', '6', '1', { qtyBase: String(i), caisses: back })!;
      parts.push(p);
      back = back.plus(p);
    }
    expect(back.toFixed(3)).toBe('1.000'); // was 1.002, each part rounded on its own
    expect(back.lte('1.000')).toBe(true);
    expect(parts).toEqual(['0.167', '0.166', '0.167', '0.167', '0.166', '0.167']);
  });
});
