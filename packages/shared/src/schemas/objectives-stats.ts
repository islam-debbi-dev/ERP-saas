import { z } from 'zod';
import { type TargetCarrierDto } from './targets-grid';
import { wilayaCodesQuery } from './common';
import { monthString } from './incentives';
import { type StatHolderDto } from './distribution-stats';

/**
 * `GET /stats/objectives` (phase 40e): the figures of the SVP sheet for a month and a scope.
 * Every number is a decimal string; `estimated` marks a figure that rests on an estimate
 * (caisses of an old line, the forecast).
 */

export const OBJECTIVE_SCOPES = ['company', 'area', 'team', 'member'] as const;
export type ObjectiveScope = (typeof OBJECTIVE_SCOPES)[number];

export const objectivesQuerySchema = z.object({
  period: monthString,
  /** Default: the caller's own natural scope. */
  scope: z.enum(OBJECTIVE_SCOPES).optional(),
  /** The member, or the lead (supervisor, chef de zone) of the team or area. */
  id: z.uuid().optional(),
  /**
   * Phase 41b: the rows are carriers first (`carrier`, the default): a truck for a seller
   * line, a post for a team line. `person` gives the person rows (primes, HR).
   */
  by: z.enum(['carrier', 'person']).default('carrier'),
  /** Phase 41b: the wilayas of the posts and the trucks, inside the caller's scope. */
  wilayaCodes: wilayaCodesQuery,
});
export type ObjectivesQuery = z.infer<typeof objectivesQuerySchema>;

/** The work calendar of the month, as of today (Africa/Algiers). */
export interface ObjectivesCalendarDto {
  period: string;
  /** Jours ouvrables of the month. */
  workingDays: number;
  /** Working days before today. */
  elapsed: number;
  /** Today (if worked) and the working days after it. */
  left: number;
  today: string;
}

/** One figure (caisses, DA or Nb BL): réalisation against objectif. */
export interface ObjectiveLineDto {
  objectif: string | null;
  realisation: string;
  /** Réalisation / objectif in percent (1 decimal); null without objectif. */
  percent: string | null;
  /** Réalisation / jours travaillés; null when 0 day worked. */
  perDay: string | null;
  /** max(0, objectif - réalisation) / jours restants; null without objectif or day left. */
  remainingPerDay: string | null;
  /**
   * Atterrissage: max(R + R / écoulés x restants, réalisation so far), R = the réalisation up
   * to the end of yesterday. Always an estimate; null when no working day has elapsed.
   */
  landing: string | null;
  landingPercent: string | null;
  /** The réalisation used a current caisse unit for lines older than 40e. */
  estimated: boolean;
  /**
   * Phase 41a: present when the objectif is a truck or post target. The line itself stays
   * the row's own sales (the same figure on every screen, rows adding up to the total);
   * `on` is the target's own achievement, on that truck's or post's sales whoever drove or
   * held it.
   */
  on?: ObjectiveCarrierLineDto;
}

/** A truck's or post's achievement of its own target (phase 41a). */
export interface ObjectiveCarrierLineDto extends TargetCarrierDto {
  realisation: string;
  percent: string | null;
  landing: string | null;
  landingPercent: string | null;
}

/** The visit and client figures of a scope or a row. */
export interface ObjectiveActivityDto {
  nbBl: string;
  visitsPlanned: string;
  visitsDone: string;
  /** Visits with a sale or an order. */
  visitsProductive: string;
  /**
   * Visits from before phase 40f (no frozen team) are in this team's or area's visits or days
   * worked, counted by today's hierarchy. Always false for a member alone and the company.
   */
  visitsEstimated: boolean;
  /** Nb BL / visites réalisées (SVP "taux de succès"). */
  successRate: string | null;
  /** Productives / réalisées. */
  productiveRate: string | null;
  /** Réalisées / programmées. */
  coverage: string | null;
  /** Days with at least one member of the scope at work (a member: his own days). */
  daysWorked: string;
  /** Σ over the members of their days worked. */
  memberDays: string;
  /** Working days already passed with no visit and no BL (members only, else null). */
  daysLost: string | null;
  universe: string;
  activeClients: string;
  activationRate: string | null;
  dropCaisses: string | null;
  dropDa: string | null;
  /** Sale lines of the month with no caisses and no caisse unit. */
  caisseUnknownLines: string;
}

export interface ObjectiveFiguresDto extends ObjectiveActivityDto {
  caisses: ObjectiveLineDto;
  da: ObjectiveLineDto;
  /** Nb BL against its objectif (phase 40f): whole numbers, the two per-day figures 2 decimals. */
  factures: ObjectiveLineDto;
}

/**
 * What a row of the objectives is about (phase 41b): a truck, a post (a city or an area), or
 * a person (a seller with no truck; every row of `by=person`). `labels`, `holder` and
 * `holders` as on the statistics rows; a post with no holder has `holder` null (vacant).
 */
export interface ObjectiveRowCarrierDto {
  kind: 'vehicle' | 'post' | 'person';
  /** The truck's or the zone's id; the person's id for a person row (null: nobody). */
  id: string | null;
  label: string;
  labels: { ar: string; fr: string; en: string } | null;
  holder: string | null;
  holders: StatHolderDto[];
}

export interface ObjectiveMemberRowDto extends ObjectiveFiguresDto {
  /**
   * The person the row opens: the holder of a post, the driver of a truck, the person of a
   * person row. null: a vacant post, a truck nobody drives, the "Sans ..." row.
   */
  id: string | null;
  /** That person's name ("" when `id` is null). */
  fullName: string;
  /** Phase 41b: what the row is about; the figures are its own. */
  carrier: ObjectiveRowCarrierDto;
  /** `member` is a seller or pré-vendeur, `team` a supervisor, `area` a chef de zone. */
  kind: 'member' | 'team' | 'area';
}

export interface ObjectiveItemRowDto {
  /** A product id, or a category id (`isSubFamily` tells a sub-family). */
  id: string | null;
  label: string | null;
  familyId: string | null;
  isSubFamily: boolean;
  caisses: ObjectiveLineDto;
  da: ObjectiveLineDto;
  /** Caisses / jours travaillés of the scope ("moyenne ventes par format"). */
  perFormat: string | null;
  /** Share of the scope's caisses and of its CA, in percent. */
  weightCaisses: string | null;
  weightDa: string | null;
}

export interface ObjectiveCanalRowDto {
  /** The segment id; null = "Sans canal". */
  id: string | null;
  label: string | null;
  caisses: string;
  da: string;
  nbBl: string;
  weightCaisses: string | null;
  weightDa: string | null;
  dropCaisses: string | null;
  dropDa: string | null;
  /**
   * Per product sold in the canal: its caisses and CA there, and the caisses of the product
   * / Nb BL of the canal ("drop size par produit par canal").
   */
  dropByProduct: {
    productId: string | null;
    label: string | null;
    caisses: string;
    da: string;
    dropCaisses: string | null;
  }[];
}

export interface ObjectiveComparisonDto {
  caisses: string;
  da: string;
  estimated: boolean;
}

export interface ObjectivesDto {
  period: string;
  scope: ObjectiveScope;
  /** The member or lead the scope is about; null for the company. */
  subject: { id: string; fullName: string; role: string } | null;
  calendar: ObjectivesCalendarDto;
  /** False when the INCENTIVES module is off: every objectif is null, figures still shown. */
  targetsAvailable: boolean;
  totals: ObjectiveFiguresDto;
  members: ObjectiveMemberRowDto[];
  products: ObjectiveItemRowDto[];
  families: ObjectiveItemRowDto[];
  canals: ObjectiveCanalRowDto[];
  comparisons: {
    /** Month to date against the same days of last month. */
    monthToDate: {
      days: number;
      current: ObjectiveComparisonDto;
      previous: ObjectiveComparisonDto;
    };
    /** The monthly average of last year's October to December. */
    lastYearQ4Average: ObjectiveComparisonDto;
    /** 12 monthly totals, the month asked last. */
    trend: { month: string; caisses: string; da: string; estimated: boolean }[];
  };
}
