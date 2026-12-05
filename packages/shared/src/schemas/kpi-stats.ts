import { z } from 'zod';
import {
  type CommuneLevel,
  type KpiState,
  type KpiTrend,
  type StatMeasure,
  type StatUnit,
} from '../distribution-stats';
import { type Role } from '../enums';
import { wilayaCodesQuery } from './common';
import type { StatHolderDto } from './distribution-stats';
import { monthString } from './incentives';
import {
  type ObjectiveItemRowDto,
  type ObjectivesCalendarDto,
  type ObjectiveScope,
  type ObjectiveRowCarrierDto,
  objectivesQuerySchema,
} from './objectives-stats';

/**
 * The KPI cards, the KPI page, the homes of the team leads and the member page (phase 40f).
 * Same figures as `GET /stats/objectives`; every one is a decimal string sent by the API.
 */

export const KPI_MEASURES = [
  'caTtc',
  'caisses',
  'nbBl',
  'visitsDone',
  'activeClients',
] as const satisfies readonly StatMeasure[];
export type KpiMeasure = (typeof KPI_MEASURES)[number];
export const kpiMeasureSchema = z.enum(KPI_MEASURES);

export const kpiQuerySchema = objectivesQuerySchema;
export type KpiQuery = z.infer<typeof kpiQuerySchema>;

export const statsMonthQuerySchema = z.object({
  period: monthString,
  /** Phase 41b, as `GET /stats/objectives`: carriers first, or `person` rows. */
  by: z.enum(['carrier', 'person']).default('carrier'),
  wilayaCodes: wilayaCodesQuery,
});
export type StatsMonthQuery = z.infer<typeof statsMonthQuerySchema>;

export interface KpiTrendDto extends KpiTrend {
  /** The figure of last month rests on an estimate. */
  estimated: boolean;
}

/** One KPI card: the same shape on every screen. */
export interface KpiCardDto {
  measure: KpiMeasure;
  unit: StatUnit;
  value: string;
  /** The value rests on an estimate. The prévision always does. */
  estimated: boolean;
  /** CA TTC, caisses and Nb BL only; null when none was typed. */
  objectif: string | null;
  /**
   * What the value is read against when the measure has no objectif: the planned visits, or
   * the univers clients. null for the three others.
   */
  outOf: { kind: 'planned' | 'universe'; value: string } | null;
  /** Value / objectif, or value / `outOf`, in percent (1 decimal); null with nothing under it. */
  percent: string | null;
  /** Prévision (atterrissage) and its percent of the objectif; null for visits and clients. */
  landing: string | null;
  landingPercent: string | null;
  /** Prévision / objectif; null for visits and clients. */
  state: KpiState | null;
  /** Against the same days of last month; null for a month to come. */
  trend: KpiTrendDto | null;
  /** Where a tap goes: a path with its query string, null when no list shows the same figure. */
  link: string | null;
}

// ---------------------------------------------------------------- GET /stats/kpi/:measure

export interface KpiDayDto {
  day: string;
  /** A day of the company's work calendar. */
  worked: boolean;
  /** The figure of that day alone; null after today. */
  value: string | null;
  /**
   * From the 1st to that day; null after today. For `activeClients`, the distinct clients since
   * the 1st, not the sum of the days.
   */
  cumulative: string | null;
  /** The objectif spread over the working days up to that day; null without an objectif. */
  objectif: string | null;
}

/**
 * The splits of a KPI page. Phase 41b: the trucks and the posts come first (the page's
 * default), the people ("Par personne") after them.
 */
export const KPI_BREAKDOWNS = [
  'vehicle',
  'supervisorPost',
  'areaPost',
  'member',
  'product',
  'category',
  'clientCommune',
  'canal',
] as const;
export type KpiBreakdown = (typeof KPI_BREAKDOWNS)[number];

export interface KpiBreakdownRowDto {
  /** null: the "Sans ..." group of the dimension. */
  key: string | null;
  label: string | null;
  value: string;
  /** Share of the total in percent; null when the groups do not add up. */
  share: string | null;
  estimated: boolean;
  link: string | null;
  /** Phase 41b, a truck or a post row only: its driver or holder now (null: vacant). */
  holder?: string | null;
  /** Phase 41c, post rows only: the post's label in the three languages (`label` is the French one). */
  labels?: { ar: string; fr: string; en: string } | null;
  /** Phase 41c, truck and post rows: the holding that is open now (the holder's `from`). */
  holders?: StatHolderDto[];
}

export interface KpiBreakdownDto {
  dimension: KpiBreakdown;
  /** False: the measure cannot be split this way (visits by product). `rows` is then empty. */
  available: boolean;
  /** True: Σ rows + `others` = the value of the card. */
  additive: boolean;
  rows: KpiBreakdownRowDto[];
  /** Beyond the first rows; `value` is null when the groups do not add up. */
  others: { count: number; value: string | null } | null;
}

export interface KpiPageDto {
  period: string;
  scope: ObjectiveScope;
  subject: { id: string; fullName: string; role: string } | null;
  calendar: ObjectivesCalendarDto;
  targetsAvailable: boolean;
  card: KpiCardDto;
  /** False for `activeClients`: a client counts once in the total, whatever the groups say. */
  additive: boolean;
  /** Every day of the month. */
  days: KpiDayDto[];
  breakdowns: KpiBreakdownDto[];
}

// ---------------------------------------------------------------- GET /stats/home

/** Which objectif the % of a person is read on: DA when he has one, else caisses. */
export type HomeTargetBasis = 'CA_TTC' | 'CAISSES';

export interface HomeTargetDto {
  basis: HomeTargetBasis | null;
  objectif: string | null;
  realisation: string | null;
  percent: string | null;
  landing: string | null;
  landingPercent: string | null;
  state: KpiState | null;
}

export interface HomePersonDto {
  /** The person the row opens (the holder of a post, the driver of a truck); null: vacant. */
  id: string | null;
  fullName: string;
  /** Phase 41b: what the row is about (a truck, a post, or the person). */
  carrier: ObjectiveRowCarrierDto;
  role: Role | null;
  /** `member`: one person; `team`: a supervisor with his team. */
  kind: 'member' | 'team' | 'area';
  target: HomeTargetDto;
  visitsDone: string;
  visitsPlanned: string;
  /** Visits or days counted by today's hierarchy (older than 40f). */
  visitsEstimated: boolean;
  activeClients: string;
  universe: string;
  nbBl: string;
  daysWorked: string;
  /** His page, or the KPI page of his team; null when the caller may not open it. */
  link: string | null;
}

export interface HomeProductDto {
  id: string;
  label: string | null;
  basis: HomeTargetBasis;
  objectif: string;
  realisation: string;
  percent: string | null;
}

export interface HomeMemberDto extends HomePersonDto {
  /** His products with an objectif, the best sold first, at most `HOME_TOP_PRODUCTS`. */
  topProducts: HomeProductDto[];
  /** His page lists more products with an objectif. */
  moreProducts: boolean;
}
/** The products a member card shows. */
export const HOME_TOP_PRODUCTS = 3;

export interface HomeCounterDto {
  count: number;
  link: string;
}

export interface HomeCommuneDto {
  /** null: the clients without a commune. */
  code: number | null;
  /** French name; the web has the Arabic one from the code. */
  label: string | null;
  /** CA TTC of the month, and of the same days of last month. */
  current: string;
  previous: string;
  /** `current` / `previous` in percent; null when last month is 0. */
  percent: string | null;
  level: CommuneLevel | null;
  /**
   * The middle of the company's own located clients there that the caller may read; null with
   * none, or when he has no client map. With one such client it is that client's position.
   */
  point: { lat: number; lng: number } | null;
}

interface HomeBase {
  period: string;
  /** Phase 41b: the wilayas he may filter on, as `StatsOverviewDto.wilayaCodes`. */
  wilayaCodes: number[];
  subject: { id: string; fullName: string; role: string } | null;
  calendar: ObjectivesCalendarDto;
  targetsAvailable: boolean;
  /** CA TTC, caisses, Nb BL, visites, clients actifs. */
  strip: KpiCardDto[];
}
export interface TeamHomeDto extends HomeBase {
  kind: 'team';
  /** Lowest % of the objectif first, those without one last. */
  members: HomeMemberDto[];
  /** Each null when the caller has no access to the list behind it. */
  counters: { ordersToAssign: HomeCounterDto | null; clientsWithoutCommune: HomeCounterDto | null };
}
export interface AreaHomeDto extends HomeBase {
  kind: 'area';
  /** The supervisors, and the sellers reporting straight to the chef; highest % first. */
  ranking: HomePersonDto[];
  /** Highest % of last month first, those without one last. */
  communes: HomeCommuneDto[];
  /** False: no client map for this caller, so no commune has a point. */
  mapAvailable: boolean;
}
export type StatsHomeDto = TeamHomeDto | AreaHomeDto;

// ---------------------------------------------------------------- GET /stats/members/:userId

export interface StatsMemberDto {
  period: string;
  member: HomeMemberDto;
  /** Phase 41b: the post(s) and the truck he holds now (the page itself stays the person's). */
  holds: {
    posts: {
      id: string;
      kind: 'CITY' | 'AREA';
      label: string;
      labels: { ar: string; fr: string; en: string };
      /** The holder now, from the history (null: vacant). */
      holder: string | null;
    }[];
    truck: { id: string; label: string; holder: string | null } | null;
  };
  calendar: ObjectivesCalendarDto;
  targetsAvailable: boolean;
  cards: KpiCardDto[];
  products: ObjectiveItemRowDto[];
  families: ObjectiveItemRowDto[];
}
