/**
 * Working days (phase 40d). Days are `YYYY-MM-DD` strings in Africa/Algiers; weekdays
 * here are ISO (1 = Monday … 5 = Friday … 7 = Sunday). Until a company keeps its own
 * calendar (phase 40e) the defaults apply: Friday off, no holiday.
 */
import { addDays, weekdayOf } from './periods';

export interface WorkingDayRules {
  /** ISO weekdays that are never worked. */
  weeklyOffDays?: readonly number[];
  /** Algiers days that are not worked. */
  holidays?: readonly string[];
}

const DEFAULT_OFF_DAYS: readonly number[] = [5];

/** A year of holidays in a row is a broken calendar, not a delivery date. */
const MAX_DAYS_AHEAD = 366;

const isoWeekday = (day: string): number => weekdayOf(day) || 7;

/** The first working day strictly after `date`. Throws when the calendar has none. */
export function nextWorkingDay(date: string, calendar: WorkingDayRules = {}): string {
  const off = new Set(calendar.weeklyOffDays ?? DEFAULT_OFF_DAYS);
  const holidays = new Set(calendar.holidays ?? []);
  let day = date;
  for (let i = 0; i < MAX_DAYS_AHEAD; i++) {
    day = addDays(day, 1);
    if (!off.has(isoWeekday(day)) && !holidays.has(day)) return day;
  }
  throw new Error('no working day in the calendar');
}
