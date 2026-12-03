import { z } from 'zod';
import { type Role } from '../enums';
import {
  GRID_TARGET_METRICS,
  type IncentiveMetric,
  type MetricScope,
  metricScopeSchema,
} from '../incentives';
import { monthString } from './incentives';

/**
 * The SVP targets grid (phase 40e): caisses and DA (CA TTC) per member, per column
 * (the whole figure, a family or a product). It reads and writes the phase 18 `sales_targets`
 * table; the bonus engine never sees these two figures.
 */

const gridMetric = z.enum(GRID_TARGET_METRICS as [IncentiveMetric, ...IncentiveMetric[]]);

/** Caisses: up to 3 decimals. */
export const caissesValueString = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,3})?$/, 'invalid_value');
/** Nb BL: a whole number. */
export const nbBlValueString = z
  .string()
  .trim()
  .regex(/^\d{1,12}$/, 'invalid_value');
/** DA (CA TTC): up to 2 decimals. */
export const daValueString = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'invalid_amount');

export const targetsPeriodQuerySchema = z.object({ period: monthString });
export type TargetsPeriodQuery = z.infer<typeof targetsPeriodQuerySchema>;

export const targetsGridQuerySchema = z.object({
  period: monthString,
  /** Office roles only: open the team of this supervisor or chef de zone. */
  teamOf: z.uuid().optional(),
});
export type TargetsGridQuery = z.infer<typeof targetsGridQuerySchema>;

/**
 * One cell: the target of a member (userId), of a lead's team (teamManagerId), or of the
 * company itself (company: true, OWNER and MANAGER only, phase 40f). Exactly one of them.
 */
export const targetCellInputSchema = z
  .object({
    userId: z.uuid().optional(),
    teamManagerId: z.uuid().optional(),
    company: z.literal(true).optional(),
    metric: gridMetric,
    /** Product, category, brand, or null for the whole figure. */
    scope: metricScopeSchema.nullable().default(null),
    /** null clears the cell. */
    value: z.string().trim().nullable(),
  })
  .strict()
  .superRefine((c, ctx) => {
    const subjects = [c.userId, c.teamManagerId, c.company].filter((s) => s !== undefined);
    if (subjects.length !== 1) {
      ctx.addIssue({ code: 'custom', message: 'one_subject', path: ['userId'] });
    }
    if (c.metric === 'NB_BL' && c.scope !== null) {
      ctx.addIssue({ code: 'custom', message: 'scope_not_allowed', path: ['scope'] });
    }
    if (c.value === null) return;
    const format =
      c.metric === 'CAISSES'
        ? caissesValueString
        : c.metric === 'NB_BL'
          ? nbBlValueString
          : daValueString;
    const ok = format.safeParse(c.value);
    if (!ok.success) ctx.addIssue({ code: 'custom', message: 'invalid_value', path: ['value'] });
  });
export type TargetCellInput = z.infer<typeof targetCellInputSchema>;

export const putTargetsSchema = z
  .object({ cells: z.array(targetCellInputSchema).min(1).max(2000) })
  .strict();
export type PutTargetsInput = z.input<typeof putTargetsSchema>;
export type PutTargets = z.infer<typeof putTargetsSchema>;

export const copyTargetsSchema = z
  .object({
    from: monthString,
    to: monthString,
    /** Office roles only: copy the team of this lead (default: the whole scope). */
    teamOf: z.uuid().optional(),
  })
  .strict()
  .refine((b) => b.from !== b.to, { message: 'same_month', path: ['to'] });
export type CopyTargetsInput = z.input<typeof copyTargetsSchema>;
export type CopyTargets = z.infer<typeof copyTargetsSchema>;

/** A cell of the grid: the three figures, null when none is set. Decimal strings. */
export interface TargetCellDto {
  /** CAISSES, 3 decimals. */
  caisses: string | null;
  /** CA_TTC in DA, 2 decimals. */
  da: string | null;
  /** NB_BL, a whole number; only on the total column. */
  nbBl: string | null;
}

export type TargetsColumnKind = 'TOTAL' | 'FAMILY' | 'PRODUCT';

export interface TargetsColumnDto {
  /** `scopeKey` of the column's scope; 'total' for the whole figure. */
  key: string;
  kind: TargetsColumnKind;
  scope: MetricScope | null;
  label: string;
  /** A family's parent family, or a product's family; null at the top. */
  parentKey: string | null;
}

export type TargetsRowGroup = 'noSupervisor';

export interface TargetsRowDto {
  id: string;
  fullName: string;
  role: Role;
  /** true: the cells are this person's team target (a supervisor under a chef de zone). */
  team: boolean;
  /**
   * `noSupervisor`: a vendeur or pré-vendeur with no supervisor and no chef de zone above
   * him, shown in the office's company view under "Sans superviseur". null otherwise.
   */
  group: TargetsRowGroup | null;
  /**
   * Company view: the chef de zone of this view whose area target already holds this
   * supervisor (see `companyRemaining`); null for any other row and in a team's grid.
   */
  under: string | null;
  /** Only the columns that hold a value. */
  cells: Record<string, TargetCellDto>;
}

export interface TargetsGridDto {
  period: string;
  /** Whose team the grid shows; null for the company view of the office. */
  lead: { id: string; fullName: string; role: Role } | null;
  /** The caller may change these cells (TARGETS_EDIT within his scope). */
  canEdit: boolean;
  columns: TargetsColumnDto[];
  rows: TargetsRowDto[];
  /**
   * "Objectif reçu de la société": the lead's team target per column. In the company view of
   * OWNER and MANAGER (`lead` null, phase 40f): the company's own target. null in any other
   * view without a lead.
   */
  received: Record<string, TargetCellDto> | null;
  /**
   * "Reste à répartir" per exact column: received minus the sum of the rows. May be
   * negative. A figure without a received target is null. For the company see
   * `companyRemaining`. null when `received` is.
   */
  remaining: Record<string, TargetCellDto> | null;
}

export interface PutTargetsResultDto {
  created: number;
  updated: number;
  removed: number;
}

export interface CopyTargetsResultDto {
  copied: number;
  skipped: number;
}
