import { z } from 'zod';
import { addMonths } from '../subscription';
import { areDays, isoDay } from './common';

/** Phase 45, F4: the export for a tax inspection. Longer periods use the yearly archives. */
export const FISCAL_EXPORT_MAX_MONTHS = 13;

const monthsLater = (day: string, months: number): string =>
  addMonths(new Date(`${day}T00:00:00Z`), months)
    .toISOString()
    .slice(0, 10);

export const fiscalExportQuerySchema = z
  .object({ from: isoDay, to: isoDay })
  .superRefine((q, ctx) => {
    // Zod still runs this on a bad date: its own issue is already there.
    if (!areDays(q.from, q.to)) return;
    const refuse = (message: string) => ctx.addIssue({ code: 'custom', message, path: ['to'] });
    if (q.from > q.to) refuse('from_after_to');
    else if (q.to >= monthsLater(q.from, FISCAL_EXPORT_MAX_MONTHS)) refuse('period_too_long');
  });
export type FiscalExportQuery = z.infer<typeof fiscalExportQuerySchema>;

/** One monthly or yearly archive of `GET /fiscal/export/archives`. */
export const fiscalArchiveSchema = z.object({
  id: z.string(),
  period: z.enum(['MONTH', 'YEAR']),
  periodStart: z.string(),
  periodEnd: z.string(),
  fileName: z.string(),
  bytes: z.number().int(),
  sha256: z.string(),
  createdAt: z.string(),
});
export type FiscalArchiveDto = z.infer<typeof fiscalArchiveSchema>;

export const fiscalArchiveListSchema = z.object({
  /** false: this server keeps no archive (dev, or not set up yet). */
  configured: z.boolean(),
  items: z.array(fiscalArchiveSchema),
});
export type FiscalArchiveListDto = z.infer<typeof fiscalArchiveListSchema>;
