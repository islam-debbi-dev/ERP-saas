/**
 * Working days (phase 40d). Days are `YYYY-MM-DD` strings in Africa/Algiers; weekdays
 * here are ISO (1 = Monday … 5 = Friday … 7 = Sunday). A company keeps its own off days
 * and holidays (phase 40e); without them the defaults apply: Friday off, no holiday.
 * Routes number their weekdays 0 = Sunday: `isoWeekdayOf` is the one converter.
 */
import { addDays, daysInMonth, weekdayOf } from './periods';

export interface WorkingDayRules {
  /** ISO weekdays that are never worked. */
  weeklyOffDays?: readonly number[];
  /** Algiers days that are not worked. */
  holidays?: readonly string[];
}

const DEFAULT_OFF_DAYS: readonly number[] = [5];

/** A year of holidays in a row is a broken calendar, not a delivery date. */
const MAX_DAYS_AHEAD = 366;

/** A route weekday (0 = Sunday … 6 = Saturday) as an ISO weekday (1 = Monday … 7 = Sunday). */
export const isoWeekdayOf = (routeWeekday: number): number => routeWeekday || 7;

const isoWeekday = (day: string): number => isoWeekdayOf(weekdayOf(day));

function rulesOf(calendar: WorkingDayRules): (day: string) => boolean {
  const off = new Set(calendar.weeklyOffDays ?? DEFAULT_OFF_DAYS);
  const holidays = new Set(calendar.holidays ?? []);
  return (day) => !off.has(isoWeekday(day)) && !holidays.has(day);
}

/** The day is worked: not a weekly off day, not a holiday. */
export function isCompanyWorkingDay(day: string, calendar: WorkingDayRules = {}): boolean {
  return rulesOf(calendar)(day);
}

/** Working days of `monthOfDay`'s month in `[from, to]` (day numbers, inclusive). */
function countIn(monthOfDay: string, from: number, to: number, calendar: WorkingDayRules): number {
  const worked = rulesOf(calendar);
  const prefix = monthOfDay.slice(0, 7);
  let n = 0;
  for (let d = from; d <= to; d++) {
    if (worked(`${prefix}-${String(d).padStart(2, '0')}`)) n++;
  }
  return n;
}

const lastDayOf = (day: string): number =>
  daysInMonth(Number(day.slice(0, 4)), Number(day.slice(5, 7)));

/** Working days of the whole month of `day` (`YYYY-MM-DD`; `YYYY-MM-01` names a month). */
export function workingDaysOfMonth(day: string, calendar: WorkingDayRules = {}): number {
  return countIn(day, 1, lastDayOf(day), calendar);
}

/** Working days of the month BEFORE `today`: today itself is not counted. */
export function workingDaysElapsed(today: string, calendar: WorkingDayRules = {}): number {
  return countIn(today, 1, Number(today.slice(8, 10)) - 1, calendar);
}

/**
 * Working days of the month of `monthDay` already passed as of `today` (like the month's
 * elapsed days: today not counted, a month over is all passed, a month to come none),
 * counted only from `since` on (an Algiers day, `since` included). Jours perdus of a
 * member start the day his account was created: the app has no hire date.
 */
export function workingDaysElapsedSince(
  monthDay: string,
  today: string,
  since: string,
  calendar: WorkingDayRules = {},
): number {
  const month = monthDay.slice(0, 7);
  const last = lastDayOf(monthDay);
  const end =
    today.slice(0, 7) > month
      ? last
      : today.slice(0, 7) < month
        ? 0
        : Number(today.slice(8, 10)) - 1;
  const start =
    since.slice(0, 7) < month
      ? 1
      : since.slice(0, 7) > month
        ? last + 1
        : Number(since.slice(8, 10));
  return countIn(monthDay, start, end, calendar);
}

/**
 * Working days left in the month: today (when it is worked) and the working days after it.
 * Elapsed plus left is always the month's working days.
 */
export function workingDaysLeft(today: string, calendar: WorkingDayRules = {}): number {
  return countIn(today, Number(today.slice(8, 10)), lastDayOf(today), calendar);
}

/** The first working day strictly after `date`. Throws when the calendar has none. */
export function nextWorkingDay(date: string, calendar: WorkingDayRules = {}): string {
  const worked = rulesOf(calendar);
  let day = date;
  for (let i = 0; i < MAX_DAYS_AHEAD; i++) {
    day = addDays(day, 1);
    if (worked(day)) return day;
  }
  throw new Error('no working day in the calendar');
}
