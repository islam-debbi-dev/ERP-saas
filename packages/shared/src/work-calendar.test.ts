import { describe, expect, it } from 'vitest';
import {
  isoWeekdayOf,
  isCompanyWorkingDay,
  nextWorkingDay,
  offDaysOn,
  workingDaysElapsed,
  workingDaysElapsedSince,
  workingDaysLeft,
  workingDaysOfMonth,
} from './work-calendar';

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

// November 2026: the 1st is a Sunday, Fridays are the 6th, 13th, 20th and 27th.
describe('isoWeekdayOf', () => {
  it('turns a route weekday into an ISO weekday', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(isoWeekdayOf)).toEqual([7, 1, 2, 3, 4, 5, 6]);
  });
});

describe('isCompanyWorkingDay', () => {
  it('is false on the default off day and true on the others', () => {
    expect(isCompanyWorkingDay('2026-11-27')).toBe(false);
    expect(isCompanyWorkingDay('2026-11-28')).toBe(true);
    expect(isCompanyWorkingDay('2026-11-29')).toBe(true);
  });

  it('follows the off days and the holidays given', () => {
    expect(isCompanyWorkingDay('2026-11-27', { weeklyOffDays: [7] })).toBe(true);
    expect(isCompanyWorkingDay('2026-11-29', { weeklyOffDays: [7] })).toBe(false);
    expect(isCompanyWorkingDay('2026-11-25', { holidays: ['2026-11-25'] })).toBe(false);
  });
});

describe('working days of a month', () => {
  it('counts November 2026 with Friday off: 30 days, 4 Fridays', () => {
    expect(workingDaysOfMonth('2026-11-15')).toBe(26);
    expect(workingDaysOfMonth('2026-11-01')).toBe(26);
  });

  it('takes holidays off, a holiday on an off day once', () => {
    expect(workingDaysOfMonth('2026-11-15', { holidays: ['2026-11-25'] })).toBe(25);
    expect(workingDaysOfMonth('2026-11-15', { holidays: ['2026-11-27'] })).toBe(26);
    expect(workingDaysOfMonth('2026-11-15', { holidays: ['2026-11-25', '2026-11-25'] })).toBe(25);
  });

  it('ignores a holiday of another month', () => {
    expect(workingDaysOfMonth('2026-11-15', { holidays: ['2026-12-01', '2026-10-31'] })).toBe(26);
  });

  it('handles a 29 February and the end of a year', () => {
    // February 2028: 29 days, Fridays on the 4th, 11th, 18th and 25th.
    expect(workingDaysOfMonth('2028-02-10')).toBe(25);
    // December 2026: 31 days, Fridays on the 4th, 11th, 18th and 25th.
    expect(workingDaysOfMonth('2026-12-31')).toBe(27);
    expect(workingDaysLeft('2026-12-31')).toBe(1);
    expect(workingDaysElapsed('2026-12-31')).toBe(26);
    expect(workingDaysLeft('2028-02-29')).toBe(1);
    expect(workingDaysElapsed('2028-02-29')).toBe(24);
  });

  it('counts a month with two off days a week', () => {
    // Friday and Saturday off: 8 off days in November 2026.
    expect(workingDaysOfMonth('2026-11-10', { weeklyOffDays: [5, 6] })).toBe(22);
  });
});

describe('workingDaysElapsed and workingDaysLeft', () => {
  it('on the 1st, nothing has elapsed and the whole month is left', () => {
    // Sunday 2026-11-01 is a working day.
    expect(workingDaysElapsed('2026-11-01')).toBe(0);
    expect(workingDaysLeft('2026-11-01')).toBe(26);
  });

  it('on the 1st when it is an off day, nothing elapsed and the whole month is left', () => {
    // Friday 2027-01-01, with a month of 31 days and 5 Fridays.
    expect(workingDaysElapsed('2027-01-01')).toBe(0);
    expect(workingDaysLeft('2027-01-01')).toBe(26);
  });

  it('counts today as left on a working day', () => {
    // Wednesday 2026-11-25: 25 days before it with 3 Fridays; 6 days from it with 1 Friday.
    expect(workingDaysElapsed('2026-11-25')).toBe(21);
    expect(workingDaysLeft('2026-11-25')).toBe(5);
  });

  it('does not count today when it is an off day', () => {
    // Friday 2026-11-27: the 27th is off, the 28th, 29th and 30th are left.
    expect(workingDaysElapsed('2026-11-27')).toBe(23);
    expect(workingDaysLeft('2026-11-27')).toBe(3);
  });

  it('does not count today when it is a holiday', () => {
    const holidays = ['2026-11-25'];
    expect(workingDaysElapsed('2026-11-25', { holidays })).toBe(21);
    expect(workingDaysLeft('2026-11-25', { holidays })).toBe(4);
  });

  it('a holiday on an off day changes nothing', () => {
    const holidays = ['2026-11-27'];
    expect(workingDaysLeft('2026-11-26', { holidays })).toBe(workingDaysLeft('2026-11-26'));
  });

  it('elapsed plus left is the month, on every day of it', () => {
    const calendar = { weeklyOffDays: [5, 6], holidays: ['2026-11-04', '2026-11-27'] };
    for (let d = 1; d <= 30; d++) {
      const day = `2026-11-${String(d).padStart(2, '0')}`;
      expect(workingDaysElapsed(day, calendar) + workingDaysLeft(day, calendar)).toBe(
        workingDaysOfMonth(day, calendar),
      );
    }
  });
});

// April 2028: Fridays 7, 14, 21, 28 (default calendar).
describe('workingDaysElapsedSince', () => {
  it('counts from the day the account was created, that day included', () => {
    // 15 to 23 April without Friday 21: 8 days before today the 24th.
    expect(workingDaysElapsedSince('2028-04-01', '2028-04-24', '2028-04-15')).toBe(8);
  });

  it('is the month elapsed for an account created before the month', () => {
    expect(workingDaysElapsedSince('2028-04-01', '2028-04-24', '2027-01-10')).toBe(
      workingDaysElapsed('2028-04-24'),
    );
    expect(workingDaysElapsedSince('2028-04-01', '2028-04-24', '2028-04-01')).toBe(20);
  });

  it('is 0 for an account created after the month or from today on', () => {
    expect(workingDaysElapsedSince('2028-04-01', '2028-04-24', '2028-05-02')).toBe(0);
    expect(workingDaysElapsedSince('2028-04-01', '2028-04-24', '2028-04-24')).toBe(0);
    expect(workingDaysElapsedSince('2028-04-01', '2028-04-24', '2028-04-27')).toBe(0);
  });

  it('counts to the end of a month already over, nothing of a month to come', () => {
    // 15 to 30 April without Fridays 21 and 28: 14 days.
    expect(workingDaysElapsedSince('2028-04-01', '2028-06-03', '2028-04-15')).toBe(14);
    expect(workingDaysElapsedSince('2028-04-01', '2028-03-20', '2028-01-01')).toBe(0);
  });

  it('follows the company calendar', () => {
    const calendar = { weeklyOffDays: [5, 6], holidays: ['2028-04-17'] };
    // 15 to 23 April without Saturday 15, Monday 17 (holiday), Friday 21, Saturday 22: 5 days.
    expect(workingDaysElapsedSince('2028-04-01', '2028-04-24', '2028-04-15', calendar)).toBe(5);
  });
});

describe('weekly off days history (phase 40e)', () => {
  // Friday off until 15 June 2027, then Friday and Saturday from Wednesday 16 June on.
  const history = {
    weeklyOffDays: [5, 6],
    offDayVersions: [
      { validFrom: '2000-01-01', weeklyOffDays: [5] },
      { validFrom: '2027-06-16', weeklyOffDays: [5, 6] },
    ],
  };

  it('reads each day with the version valid on that day', () => {
    expect(isCompanyWorkingDay('2027-06-12', history)).toBe(true); // Saturday before
    expect(isCompanyWorkingDay('2027-06-19', history)).toBe(false); // Saturday after
    expect(isCompanyWorkingDay('2027-06-18', history)).toBe(false); // Friday, both
  });

  it('counts a month that changed in the middle day by day', () => {
    // June 2027: 30 days, Fridays 4, 11, 18, 25; Saturdays 19 and 26 after the change.
    expect(workingDaysOfMonth('2027-06-01', history)).toBe(24);
    // Before Thursday 17: 16 days, Fridays 4 and 11 off.
    expect(workingDaysElapsed('2027-06-17', history)).toBe(14);
    expect(workingDaysLeft('2027-06-17', history)).toBe(10);
    expect(workingDaysElapsedSince('2027-06-01', '2027-06-30', '2027-06-12', history)).toBe(14);
  });

  it('gives the next working day with the version of that day', () => {
    // Thursday 17 June: Friday and Saturday are off from the 16th on.
    expect(nextWorkingDay('2027-06-17', history)).toBe('2027-06-20');
    // Thursday 10 June: the Saturday is still worked.
    expect(nextWorkingDay('2027-06-10', history)).toBe('2027-06-12');
  });

  it('a day before the first version reads the first version', () => {
    const late = { offDayVersions: [{ validFrom: '2027-06-16', weeklyOffDays: [6] }] };
    expect(isCompanyWorkingDay('2027-06-12', late)).toBe(false);
    expect(isCompanyWorkingDay('2027-06-11', late)).toBe(true);
  });

  it('offDaysOn names the off days of a day, in any version order', () => {
    const shuffled = { offDayVersions: [...history.offDayVersions].reverse() };
    expect(offDaysOn('2027-06-15', shuffled)).toEqual([5]);
    expect(offDaysOn('2027-06-16', shuffled)).toEqual([5, 6]);
    expect(offDaysOn('2027-06-16', {})).toEqual([5]);
  });
});
