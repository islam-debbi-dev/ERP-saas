import { z } from 'zod';

/**
 * Work calendar settings (phase 40e): the weekly off days (ISO weekdays, 1 = Monday ...
 * 7 = Sunday) and the holidays typed by the company. They drive the working days of the
 * sales figures and the delivery day of a pré-vente.
 */

const isoWeekday = z.number().int().min(1).max(7);

export const WORK_CALENDAR_RULES = {
  noWorkingDay: 'no_working_day',
  duplicateDay: 'duplicate_day',
} as const;

export const workCalendarSchema = z
  .object({ weeklyOffDays: z.array(isoWeekday).max(7) })
  .strict()
  .superRefine((v, ctx) => {
    const days = new Set(v.weeklyOffDays);
    if (days.size !== v.weeklyOffDays.length) {
      ctx.addIssue({
        code: 'custom',
        message: WORK_CALENDAR_RULES.duplicateDay,
        path: ['weeklyOffDays'],
      });
    }
    // A week with no working day has no delivery date and no objective per day.
    if (days.size >= 7) {
      ctx.addIssue({
        code: 'custom',
        message: WORK_CALENDAR_RULES.noWorkingDay,
        path: ['weeklyOffDays'],
      });
    }
  })
  .transform((v) => ({ weeklyOffDays: [...new Set(v.weeklyOffDays)].sort((a, b) => a - b) }));
export type UpdateWorkCalendarInput = z.infer<typeof workCalendarSchema>;

export interface WorkCalendarDto {
  /** The off days of today (Africa/Algiers). */
  weeklyOffDays: number[];
  /** A change saved today: it starts on `validFrom` (tomorrow). Null when none. */
  pending: { weeklyOffDays: number[]; validFrom: string } | null;
}

export const createHolidaySchema = z
  .object({ date: z.iso.date(), name: z.string().trim().min(1).max(80) })
  .strict();
export type CreateHolidayInput = z.infer<typeof createHolidaySchema>;

export interface HolidayDto {
  id: string;
  /** `YYYY-MM-DD`, Africa/Algiers. */
  date: string;
  name: string;
}

export interface HolidayList {
  items: HolidayDto[];
}
