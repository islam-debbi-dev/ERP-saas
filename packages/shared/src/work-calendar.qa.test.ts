import { describe, expect, it } from 'vitest';
import { addDays, weekdayOf } from './periods';
import { nextWorkingDay } from './work-calendar';

/** Every day from 2026-01-01 over a bit more than two years (2028 is a leap year). */
const DAYS = Array.from({ length: 900 }, (_, i) => addDays('2026-01-01', i));
const FRIDAY = 5;
/** The formula the API applies to a later date typed on a draft. */
const onOrAfter = (day: string) => nextWorkingDay(addDays(day, -1));

describe('nextWorkingDay, QA of phase 40d', () => {
  it('is always the first later day that is not a Friday', () => {
    for (const day of DAYS) {
      const next = nextWorkingDay(day);
      expect([day, weekdayOf(next) !== FRIDAY]).toEqual([day, true]);
      const tomorrow = addDays(day, 1);
      expect([day, next]).toEqual([
        day,
        weekdayOf(tomorrow) === FRIDAY ? addDays(day, 2) : tomorrow,
      ]);
    }
  });

  it('keeps a typed working day exactly and moves a typed Friday to Saturday', () => {
    for (const day of DAYS) {
      expect([day, onOrAfter(day)]).toEqual([
        day,
        weekdayOf(day) === FRIDAY ? addDays(day, 1) : day,
      ]);
    }
  });

  it('crosses the end of a year, with 1 January on a Friday or not', () => {
    // 2026-12-31 is a Thursday, 2025-12-31 a Wednesday.
    expect(nextWorkingDay('2026-12-31')).toBe('2027-01-02');
    expect(nextWorkingDay('2025-12-31')).toBe('2026-01-01');
  });

  it('knows the 29th of February', () => {
    expect(nextWorkingDay('2028-02-28')).toBe('2028-02-29');
    expect(nextWorkingDay('2027-02-28')).toBe('2027-03-01');
  });

  it('walks over a chain of holidays and off days, in any order given', () => {
    const holidays = ['2026-12-06', '2026-12-03', '2026-12-05'];
    expect(nextWorkingDay('2026-12-02', { holidays })).toBe('2026-12-07');
  });

  it('works every day with no off day, and refuses a week with none', () => {
    expect(nextWorkingDay('2026-12-03', { weeklyOffDays: [] })).toBe('2026-12-04');
    expect(() => nextWorkingDay('2026-12-03', { weeklyOffDays: [1, 2, 3, 4, 5, 6, 7] })).toThrow();
  });

  it('reads Sunday as ISO 7', () => {
    // 2026-12-05 is a Saturday.
    expect(nextWorkingDay('2026-12-05', { weeklyOffDays: [7] })).toBe('2026-12-07');
  });
});
