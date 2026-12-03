import { describe, expect, it } from 'vitest';
import { money } from './money';
import {
  kpiState,
  kpiTrend,
  landing,
  objectiveLine,
  sameDaysOfLastMonth,
} from './distribution-stats';
import { targetCellInputSchema } from './schemas/targets-grid';
import { companyRemaining } from './targets-split';

/** Independent QA of phase 40f: the pure rules at their edges. */
describe('QA 40f: pure rules', () => {
  it('state at 94.99, 95.00, 104.99 and 105.00 %, for small, large and whole objectifs', () => {
    for (const target of ['1', '100', '12345.67', '999999999999.99']) {
      const at = (percent: string) => kpiState(money(target).times(percent).div(100), target);
      expect([target, at('94.99'), at('95'), at('104.99'), at('105')]).toEqual([
        target,
        'LATE',
        'ON_TRACK',
        'ON_TRACK',
        'AHEAD',
      ]);
    }
  });

  it('a negative prévision is late; a negative objectif has no state', () => {
    expect(kpiState('-2856.00', '100')).toBe('LATE');
    expect(kpiState('100', '-1')).toBeNull();
  });

  it('a negative month forecasts itself, never less', () => {
    expect(landing('-100', '8', '16', 2)!.value).toBe('-100.00');
    expect(landing('-100', '8', '16', 2, '50')!.value).toBe('50.00');
  });

  it('a trend to or from a negative figure has a direction and no absurd percent', () => {
    expect(kpiTrend('-50.00', '100.00')).toMatchObject({ percent: '-150.0', direction: 'down' });
    expect(kpiTrend('100.00', '-50.00')).toMatchObject({ percent: null, direction: 'up' });
    expect(kpiTrend('-50.00', '-50.00')).toMatchObject({ percent: null, direction: 'flat' });
  });

  it('the same days of last month over a leap February and a 31st', () => {
    expect(sameDaysOfLastMonth('2028-03-01', '2028-03-30')).toEqual({
      from: '2028-02-01',
      to: '2028-02-29',
    });
    expect(sameDaysOfLastMonth('2028-03-01', '2028-03-01')).toEqual({
      from: '2028-02-01',
      to: '2028-02-01',
    });
  });

  it('the objective line never goes down and ends on the objectif, whatever the days off', () => {
    const days = Array.from({ length: 31 }, (_, i) => `2027-01-${String(i + 1).padStart(2, '0')}`);
    for (const off of [[1], [31], [1, 8, 15, 22, 29], [29, 30, 31]]) {
      const worked = (d: string) => !off.includes(Number(d.slice(8)));
      const line = objectiveLine('1000.01', days, worked)!;
      expect(line.at(-1)).toBe('1000.01');
      line.forEach((v, i) => {
        if (i === 0) return expect(v === '0.00').toBe(!worked(days[0]!));
        const before = money(line[i - 1]!);
        expect(money(v).gte(before)).toBe(true);
        expect(money(v).eq(before)).toBe(!worked(days[i]!));
      });
    }
  });

  it('NB_BL takes whole numbers on the total only', () => {
    const ok = (value: string | null, scope: object | null = null) =>
      targetCellInputSchema.safeParse({ company: true, metric: 'NB_BL', scope, value }).success;
    expect([ok('0'), ok('999999999999'), ok(null)]).toEqual([true, true, true]);
    for (const bad of ['1.0', '1.5', '-1', '1e3', '', ' ', '1 000', '1000000000000', 'NaN']) {
      expect([bad, ok(bad)]).toEqual([bad, false]);
    }
    const id = '6aa73d21-69bf-4412-8cbd-fb562afcfc99';
    for (const scope of [{ productId: id }, { categoryId: id }, { brandId: id }]) {
      expect([ok('5', scope), ok(null, scope)]).toEqual([false, false]);
    }
  });

  it('a cell has exactly one subject', () => {
    const id = '6aa73d21-69bf-4412-8cbd-fb562afcfc99';
    const ok = (subject: object) =>
      targetCellInputSchema.safeParse({ ...subject, metric: 'CAISSES', value: '1' }).success;
    expect([ok({}), ok({ company: false }), ok({ company: true, teamManagerId: id })]).toEqual([
      false,
      false,
      false,
    ]);
    expect(ok({ company: true })).toBe(true);
  });

  it('the reste of the company is negative when the teams are above it, no row counted twice', () => {
    const rows = [
      { id: 'chef', under: null, value: '600' },
      { id: 'a', under: 'chef', value: '500' },
      { id: 'c', under: null, value: '500' },
    ];
    expect(companyRemaining('1000', rows, 3)).toBe('-100.000');
    expect(companyRemaining('1000', [{ ...rows[0]!, value: '0' }, rows[1]!], 3)).toBe('1000.000');
    expect(companyRemaining(null, rows, 3)).toBeNull();
  });
});
