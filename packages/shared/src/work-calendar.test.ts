import { describe, expect, it } from 'vitest';
import { nextWorkingDay } from './work-calendar';

// 2026-11-25 is a Wednesday, 2026-11-27 a Friday.
describe('nextWorkingDay', () => {
  it('is tomorrow on an ordinary day', () => {
    expect(nextWorkingDay('2026-11-25')).toBe('2026-11-26');
    expect(nextWorkingDay('2026-11-28')).toBe('2026-11-29');
  });

  it('skips Friday by default: Thursday gives Saturday', () => {
    expect(nextWorkingDay('2026-11-26')).toBe('2026-11-28');
  });

  it('gives Saturday from a Friday', () => {
    expect(nextWorkingDay('2026-11-27')).toBe('2026-11-28');
  });

  it('skips a holiday, also one right after the off day', () => {
    expect(nextWorkingDay('2026-11-25', { holidays: ['2026-11-26'] })).toBe('2026-11-28');
    expect(nextWorkingDay('2026-11-26', { holidays: ['2026-11-28'] })).toBe('2026-11-29');
  });

  it('counts a holiday on an off day once', () => {
    expect(nextWorkingDay('2026-11-26', { holidays: ['2026-11-27'] })).toBe('2026-11-28');
  });

  it('takes the off days given, in ISO weekdays', () => {
    // 5 and 6: Friday and Saturday off.
    expect(nextWorkingDay('2026-11-26', { weeklyOffDays: [5, 6] })).toBe('2026-11-29');
    // 7: Sunday off, Friday worked.
    expect(nextWorkingDay('2026-11-26', { weeklyOffDays: [7] })).toBe('2026-11-27');
    expect(nextWorkingDay('2026-11-28', { weeklyOffDays: [7] })).toBe('2026-11-30');
    expect(nextWorkingDay('2026-11-26', { weeklyOffDays: [] })).toBe('2026-11-27');
  });

  it('crosses the end of a month and of a year', () => {
    expect(nextWorkingDay('2026-11-30')).toBe('2026-12-01');
    // 2026-12-31 is a Thursday: the 1st of January is a Friday.
    expect(nextWorkingDay('2026-12-31')).toBe('2027-01-02');
    expect(nextWorkingDay('2028-02-28')).toBe('2028-02-29');
  });

  it('refuses a calendar without a working day', () => {
    expect(() => nextWorkingDay('2026-11-26', { weeklyOffDays: [1, 2, 3, 4, 5, 6, 7] })).toThrow();
  });
});
