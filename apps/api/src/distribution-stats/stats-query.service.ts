import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  addDays,
  algiersDay,
  type DayRange,
  isCompanyWorkingDay,
  deriveRatio,
  ErrorCode,
  kgToTonnes,
  money,
  STAT_FILTER_KEYS,
  STAT_MEASURES,
  type StatCell,
  type StatFilterKey,
  type StatFilters,
  type StatMeasure,
  type StatMeasureDef,
  type StatNotApplicable,
  StatUnit,
  toMoneyString,
} from '@erp/shared';
import { AppException } from '../common/app-exception';
import { algiersRange } from '../common/algiers';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { businessUnit } from '../common/business-unit-sql';
import { tenantContext } from '../common/tenant-context';
import { WorkCalendarService } from '../tenants/work-calendar.service';
import { ClockService } from '../clock/clock.service';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { type LeadReach } from '../sales-force/lead-reach';
import { VehiclesService } from '../stock/vehicles.service';
import { communeCodesOfDairas, DAIRA_OF_COMMUNE, wilayaCodesOf } from './client-places';
import { type ZoneMap, zoneMapOf } from './zone-map';
import {
  type DimensionNeed,
  DIMENSIONS,
  type EngineDimension,
  factCarries,
  type FactCtx,
  type FactKey,
  FACTS,
  MEASURE_SOURCES,
  type MeasureSource,
} from './registry';

/** The dépôts and trucks whose figures a user sees; null = all of them. */
export interface StatsReach {
  warehouseIds: string[] | null;
  /** A row without a dépôt counts as this one's (the dépôt principal). */
  defaultWarehouseId: string | null;
  /** A chef de zone's area (phase 40b): what a location filter may name. */
  clientCommuneCodes?: number[];
  /**
   * Phase 41b, a supervisor or chef de zone: his team by post (`LeadReach`). A sale or a visit
   * with a frozen post is his when that post is one he holds (whoever drove or sold); one with
   * no frozen post of his kind stays visible through the truck rule of `warehouseIds`, the
   * person rule as before; a fact without a team (loads, stock) follows `warehouseIds` alone.
   */
  lead?: LeadReach;
}

/**
 * Filters only the services give the engine (phase 41a), never a query parameter: the posts
 * frozen on a sale or a visit (`supervisorZoneId`, `areaZoneId`). A row without a frozen post
 * (older, or "Sans poste") never matches; nothing is read from today's holders.
 */
export const POST_FILTER_KEYS = ['supervisorZoneIds', 'areaZoneIds'] as const;
type PostFilterKey = (typeof POST_FILTER_KEYS)[number];
export type EngineFilters = StatFilters &
  Partial<Record<PostFilterKey, string[]>> & { lead?: LeadReach };
type EngineFilterKey = StatFilterKey | PostFilterKey | 'lead';
const isStatFilter = (k: EngineFilterKey): k is StatFilterKey =>
  k !== 'lead' && !(POST_FILTER_KEYS as readonly string[]).includes(k);

/**
 * The one rule of "a lead's team by post" (phase 41b), over the aliases of a fact: it is his
 * when it is frozen on a post he holds, in either column, or when it has no frozen post of his
 * own kind (a superviseur's city, a chef de zone's area) and `person` gives it to him (the
 * truck rule of the reach, the person of the objectives scope; null: no further condition).
 * So a row with only one of the two posts never vanishes.
 */
function leadWhere(lead: LeadReach, person: Prisma.Sql | null): Prisma.Sql {
  const ids = lead.zoneIds();
  const own = Prisma.sql`(r."fSupZone" = ANY(${ids}::uuid[]) OR r."fAreaZone" = ANY(${ids}::uuid[]))`;
  const column = Prisma.raw(lead.kind === 'CITY' ? `r."fSupZone"` : `r."fAreaZone"`);
  const unposted = Prisma.sql`(${column} IS NULL${person ? Prisma.sql` AND ${person}` : Prisma.empty})`;
  return Prisma.sql`(${own} OR ${unposted})`;
}

export interface StatsRunInput {
  range: DayRange;
  measures: readonly StatMeasure[];
  /** Grouping sets: `[]` is the ungrouped total, `['vehicle']` one row per truck… */
  sets: readonly (readonly EngineDimension[])[];
  filters: EngineFilters;
  reach: StatsReach;
  /** Cost values are only sent to a user with REPORTS_FINANCE. */
  finance: boolean;
}

/** One group of one grouping set: its keys (in the set's order) and its figures. */
export interface StatsRow {
  keys: (string | null)[];
  cells: StatCell[];
}

export interface StatsRunResult {
  /** One list of rows per grouping set asked, in the same order. */
  sets: StatsRow[][];
  /** The cells of a group where nothing happened (a truck without a sale in the period). */
  blank: StatCell[];
  notApplicable: StatNotApplicable;
}

interface RawRow {
  fact: string;
  g: number;
  v: Record<string, string | null>;
  [dim: string]: unknown;
}

/** Facts of one run read at the same time. */
const FACTS_AT_ONCE = 3;

/** Which kind of join each filter needs on a fact. */
const FILTER_NEED: Record<EngineFilterKey, DimensionNeed> = {
  supervisorZoneIds: 'team',
  areaZoneIds: 'team',
  warehouseIds: 'vehicle',
  vehicleIds: 'vehicle',
  vehicleTypeIds: 'vehicle',
  activities: 'vehicle',
  vehicleWilayas: 'vehicle',
  clientWilayas: 'client',
  clientDairas: 'client',
  clientCommunes: 'client',
  segmentIds: 'client',
  sectorIds: 'client',
  clientIds: 'client',
  brandIds: 'product',
  categoryIds: 'product',
  productIds: 'product',
  memberIds: 'team',
  supervisorIds: 'team',
  areaManagerIds: 'team',
  routeIds: 'team',
  zoneIds: 'client',
  canalIds: 'team',
  wilayaCodes: 'vehicle',
  lead: 'team',
};

/**
 * The supervisor and the chef de zone a row counts for, over the aliases `r` (the fact's
 * row), `tu` (the seller), `tb` (his manager) and `tb2` (the manager's manager).
 * A frozen sale or visit (`teamFrozenAt` set) reads its own columns, even when they are null; any
 * other row (a sale from before phase 40e, a visit from before 40f, a planned stop) reads today's hierarchy, with the rule
 * of `teamOf` in `sales-force/team-of.ts`: a chef de zone has no supervisor and is his own chef,
 * a supervisor is his own supervisor under his chef, anyone else takes his manager when
 * that is a supervisor (and that supervisor's chef) or a chef de zone.
 */
const SUPERVISOR_OF = Prisma.sql`CASE WHEN r.frozen THEN r."fSup"
  WHEN tu.role::text = 'AREA_MANAGER' THEN NULL
  WHEN tu.role::text = 'SUPERVISOR' THEN tu.id
  WHEN tb.role::text = 'SUPERVISOR' THEN tb.id END`;
const AREA_MANAGER_OF = Prisma.sql`CASE WHEN r.frozen THEN r."fArea"
  WHEN tu.role::text = 'AREA_MANAGER' THEN tu.id
  WHEN tu.role::text = 'SUPERVISOR' THEN CASE WHEN tb.role::text = 'AREA_MANAGER' THEN tb.id END
  WHEN tb.role::text = 'AREA_MANAGER' THEN tb.id
  WHEN tb.role::text = 'SUPERVISOR' AND tb2.role::text = 'AREA_MANAGER' THEN tb2.id END`;
/** The canal: the route's segment, else the client's own (\`trt\` the route, \`cc\` the client). */
const CANAL_OF = Prisma.sql`COALESCE(trt."segmentId", cc."segmentId")`;

/** The filters of a query that carry at least one value. */
export function activeFilters(filters: StatFilters): StatFilterKey[] {
  return STAT_FILTER_KEYS.filter((k) => (filters[k]?.length ?? 0) > 0);
}

/** Every filter of a run that carries a value, the engine-only ones included. */
function runFilters(filters: EngineFilters): EngineFilterKey[] {
  return [
    ...activeFilters(filters),
    ...POST_FILTER_KEYS.filter((k) => (filters[k]?.length ?? 0) > 0),
    ...(filters.lead ? (['lead'] as const) : []),
  ];
}

/** The measures a ratio is made of, or the measure itself. */
export function components(measure: StatMeasure): StatMeasure[] {
  const def: StatMeasureDef = STAT_MEASURES[measure];
  return def.of ? (def.of as unknown as StatMeasure[]) : [measure];
}

/**
 * The first alternative of a measure whose facts can all carry every dimension and filter
 * of the question (its contributions are then added up); null when none can.
 */
export function pickSource(
  measure: StatMeasure,
  needs: readonly DimensionNeed[],
): readonly MeasureSource[] | null {
  const alternatives = MEASURE_SOURCES[measure] ?? [];
  return (
    alternatives.find((parts) => parts.every((s) => needs.every((n) => factCarries(s.fact, n)))) ??
    null
  );
}

/**
 * Whether the questions of several runs (same range, filters and reach) can be asked as one
 * run without a figure changing: every measure keeps, in the merged run, the very source it
 * has in the run it came from (a dimension one run adds can move a measure to another fact,
 * for instance a CA TTC by product reads the lines, not the documents). A measure no source
 * serves keeps its own run.
 */
export function runsAgree(
  parts: readonly {
    measures: readonly StatMeasure[];
    sets: readonly (readonly EngineDimension[])[];
  }[],
  filters: EngineFilters,
): boolean {
  const byFilter = runFilters(filters).map((f) => FILTER_NEED[f]);
  const needsOf = (sets: readonly (readonly EngineDimension[])[]) =>
    [...new Set(sets.flat()).values()].map((d) => DIMENSIONS[d].needs).concat(byFilter);
  const merged = needsOf(parts.flatMap((p) => p.sets));
  return parts.every((p) => {
    const own = needsOf(p.sets);
    return p.measures.flatMap(components).every((m) => {
      const mine = pickSource(m, own);
      return mine !== null && mine === pickSource(m, merged);
    });
  });
}

/**
 * Whether Postgres cancelled the statement on `statement_timeout` (SQLSTATE 57014). Prisma
 * wraps the driver error, so the code is looked for in the message, `cause` and `meta`.
 */
export function isStatementTimeout(err: unknown, depth = 0): boolean {
  if (typeof err !== 'object' || err === null || depth > 5) return false;
  const e = err as {
    code?: unknown;
    originalCode?: unknown;
    message?: unknown;
    meta?: unknown;
    cause?: unknown;
  };
  if (e.code === '57014' || e.originalCode === '57014') return true;
  // Prisma 7 raw queries: P2010 with an empty meta, the SQLSTATE only in the message.
  if (typeof e.message === 'string' && e.message.includes('Code: `57014`')) return true;
  return isStatementTimeout(e.meta, depth + 1) || isStatementTimeout(e.cause, depth + 1);
}

/** Prints an aggregate in the measure's unit. */
function format(measure: StatMeasure, raw: string): string {
  switch (STAT_MEASURES[measure].unit) {
    case StatUnit.DA:
      return toMoneyString(raw);
    case StatUnit.TONNE:
      return kgToTonnes(raw, 6);
    case StatUnit.QTY:
      return money(raw).toFixed(3);
    case StatUnit.COUNT:
      return money(raw).toFixed(0);
    default:
      return money(raw).toFixed(2);
  }
}

/**
 * The engine of the distribution statistics: measures + dimensions + filters in, one SQL
 * statement out. Each base fact is one CTE where the tenant, the user's reach and the
 * filters are applied once; each is then aggregated on the dimension keys with GROUPING
 * SETS, and the aggregates of different facts meet on those keys here, after aggregation
 * (never row × row, which would double count). Read only.
 */
@Injectable()
export class StatsQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vehicles: VehiclesService,
    private readonly clock: ClockService,
    private readonly calendar: WorkCalendarService,
    @Inject(APP_CONFIG) config: Pick<AppConfig, 'STATS_STATEMENT_TIMEOUT_MS'>,
  ) {
    this.statementTimeoutMs = config.STATS_STATEMENT_TIMEOUT_MS;
  }

  private readonly logger = new Logger(StatsQueryService.name);
  /** Public so a test can lower it; read at every statement. */
  statementTimeoutMs: number;

  /**
   * One fact statement under `statement_timeout`. `set_config(..., true)` is SET LOCAL: it
   * lives in this short transaction only, so the pooled connection goes back to the next
   * request (a sale) with the default. A cancelled statement (SQLSTATE 57014) answers 503
   * STATS_BUSY, never 500.
   */
  private async timed(sql: Prisma.Sql): Promise<RawRow[]> {
    try {
      // Interactive form: the batch form has Prisma's own 5 s transaction timeout, which
      // would turn a legitimate 5 to 15 s statement into a 500. Ours is the Postgres one.
      return await this.prisma.db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT set_config('statement_timeout', ${String(this.statementTimeoutMs)}, true)`;
          return tx.$queryRaw<RawRow[]>(sql);
        },
        { timeout: this.statementTimeoutMs + 10_000, maxWait: 30_000 },
      );
    } catch (err) {
      if (isStatementTimeout(err)) {
        this.logger.warn(`statistics statement timed out after ${this.statementTimeoutMs} ms`);
        throw new AppException(ErrorCode.STATS_BUSY, 'Statistics are busy, retry in a few seconds');
      }
      throw err;
    }
  }

  /**
   * Whether the measure can follow these dimensions and filters at all. Used by the
   * endpoints to refuse a filter none of their figures can apply.
   */
  canApply(
    measure: StatMeasure,
    dims: readonly EngineDimension[],
    filters: readonly StatFilterKey[],
  ): boolean {
    const needs = [...dims.map((d) => DIMENSIONS[d].needs), ...filters.map((f) => FILTER_NEED[f])];
    return components(measure).every((m) => pickSource(m, needs) !== null);
  }

  async run(input: StatsRunInput): Promise<StatsRunResult> {
    const tenantId = tenantContext.requireTenantId();
    const filters = runFilters(input.filters);
    const dims = [...new Set(input.sets.flat())];
    const dimNeeds = dims.map((d) => DIMENSIONS[d].needs);
    const needs = [...dimNeeds, ...filters.map((f) => FILTER_NEED[f])];

    // Which fact serves each base measure; a measure nothing can serve stays null.
    const base = [...new Set(input.measures.flatMap(components))];
    const byFact: ByFact = new Map();
    const unserved = new Set<StatMeasure>();
    const notApplicable: StatNotApplicable = {};
    for (const measure of base) {
      const sources = pickSource(measure, needs);
      if (sources) {
        for (const source of sources) {
          byFact.set(source.fact, [...(byFact.get(source.fact) ?? []), { measure, source }]);
        }
        continue;
      }
      unserved.add(measure);
      // The dimensions alone are fine: a filter is what this figure cannot follow.
      if (pickSource(measure, dimNeeds)) {
        notApplicable[measure] = filters
          .filter(isStatFilter)
          .filter((f) => !pickSource(measure, [...dimNeeds, FILTER_NEED[f]]));
      }
    }
    for (const measure of input.measures) {
      const parts = components(measure);
      if (parts.length > 1 && parts.some((p) => unserved.has(p))) {
        unserved.add(measure);
        const blocking = [...new Set(parts.flatMap((p) => notApplicable[p] ?? []))];
        if (blocking.length > 0) notApplicable[measure] = blocking;
      }
    }

    const sets = input.sets.map((s) => [...s]);
    const empty: StatsRunResult = {
      sets: sets.map(() => []),
      blank: input.measures.map((m) => this.cell(m, {}, unserved, input.finance)),
      notApplicable,
    };
    const raw = byFact.size
      ? await this.query(tenantId, input, dims, byFact, await this.categoryIds(input.filters), {
          workDays: byFact.has('workActivity') ? await this.workDays(input.range) : [],
          zones:
            dims.includes('zone') || filters.includes('zoneIds')
              ? await zoneMapOf(this.prisma.db)
              : null,
        })
      : [];

    // The old visits counted by today's hierarchy make a figure an estimate only where the
    // hierarchy is read: a group or a filter by supervisor or chef de zone.
    const readsTeam = (set: readonly EngineDimension[]) =>
      filters.some((f) => f === 'supervisorIds' || f === 'areaManagerIds') ||
      set.some((x) => x === 'supervisor' || x === 'areaManager');

    // Merge the facts on the keys of each grouping set.
    const n = dims.length;
    const maskOf = (set: readonly EngineDimension[]) =>
      dims.reduce((mask, d, i) => (set.includes(d) ? mask : mask | (1 << (n - 1 - i))), 0);
    const masks = sets.map(maskOf);
    const merged = sets.map(() => new Map<string, { keys: (string | null)[]; v: Values }>());
    for (const row of raw) {
      masks.forEach((mask, index) => {
        if (mask !== row.g) return;
        const keys = sets[index]!.map((d) => (row[`d${dims.indexOf(d)}`] as string | null) ?? null);
        const id = JSON.stringify(keys);
        const group = merged[index]!;
        const entry = group.get(id) ?? { keys, v: {} };
        // Facts meet here, after aggregation: the parts of a measure are added up.
        for (const [key, raw] of Object.entries(row.v)) {
          const had = entry.v[key];
          if (raw === null) continue;
          if (key.endsWith('~est') || key.endsWith('~team'))
            entry.v[key] = had === 'true' || raw === 'true' ? 'true' : 'false';
          else entry.v[key] = had == null ? raw : money(had).plus(raw).toString();
        }
        group.set(id, entry);
      });
    }
    // The ungrouped total exists even when nothing happened.
    sets.forEach((set, index) => {
      if (set.length === 0 && merged[index]!.size === 0) {
        merged[index]!.set('[]', { keys: [], v: {} });
      }
    });

    empty.sets = merged.map((group, index) =>
      [...group.values()].map(({ keys, v }) => ({
        keys,
        cells: input.measures.map((m) =>
          this.cell(m, v, unserved, input.finance, readsTeam(sets[index]!)),
        ),
      })),
    );
    return empty;
  }

  /** The days of the range the company works: its weekly off days and holidays excluded. */
  private async workDays(range: DayRange): Promise<string[]> {
    const rules = await this.calendar.rulesOnce();
    const days: string[] = [];
    for (let day = range.from; day <= range.to; day = addDays(day, 1)) {
      if (isCompanyWorkingDay(day, rules)) days.push(day);
    }
    return days;
  }

  /** A family filter covers its sub-families. */
  private async categoryIds(filters: StatFilters): Promise<string[] | null> {
    const ids = filters.categoryIds;
    if (!ids || ids.length === 0) return null;
    const children = await this.prisma.db.category.findMany({
      where: { parentId: { in: ids } },
      select: { id: true },
    });
    return [...new Set([...ids, ...children.map((c) => c.id)])];
  }

  private cell(
    measure: StatMeasure,
    v: Values,
    unserved: ReadonlySet<StatMeasure>,
    finance: boolean,
    readsTeam = false,
  ): StatCell {
    const def: StatMeasureDef = STAT_MEASURES[measure];
    const parts = components(measure);
    const estimated = parts.some(
      (p) => v[`${p}~est`] === 'true' || (readsTeam && v[`${p}~team`] === 'true'),
    );
    const cell = (value: string | null): StatCell => ({
      measure,
      unit: def.unit,
      value,
      estimated: value !== null && estimated,
    });
    if (unserved.has(measure) || (def.finance && !finance)) return cell(null);
    if (def.of) {
      const [a, b] = parts as [StatMeasure, StatMeasure];
      return cell(deriveRatio(measure, v[a] ?? '0', v[b] ?? '0'));
    }
    return cell(format(measure, v[measure] ?? '0'));
  }

  private async query(
    tenantId: string,
    input: StatsRunInput,
    dims: EngineDimension[],
    byFact: ByFact,
    categoryIds: string[] | null,
    extra: StatementsExtra,
  ): Promise<RawRow[]> {
    // One statement per fact, a few at a time: each keeps its own (parallel) plan and the
    // facts of a run are read side by side, without taking the whole connection pool.
    const pending = this.statements(tenantId, input, dims, byFact, categoryIds, extra);
    const rows: RawRow[] = [];
    const worker = async (): Promise<void> => {
      for (let sql = pending.shift(); sql; sql = pending.shift()) {
        rows.push(...(await this.timed(sql)));
      }
    };
    await Promise.all(Array.from({ length: FACTS_AT_ONCE }, worker));
    return rows;
  }

  /**
   * The SQL of a run, one statement per fact: the fact as a CTE, then its aggregates.
   * - Sums are aggregated in two levels: a plain GROUP BY on every dimension of the run
   *   (PostgreSQL runs it in parallel, which it cannot do with GROUPING SETS), then the
   *   few groups it gives are rolled up to each grouping set.
   * - Distinct counts cannot be rolled up: they are computed per grouping set directly.
   */
  statements(
    tenantId: string,
    input: StatsRunInput,
    dims: EngineDimension[],
    byFact: ByFact,
    categoryIds: string[] | null,
    extra: StatementsExtra = { workDays: [], zones: null },
  ): Prisma.Sql[] {
    const { start, end } = algiersRange(input.range.from, input.range.to);
    const ctx: FactCtx = {
      tenantId,
      start,
      end,
      from: input.range.from,
      to: input.range.to,
      today: algiersDay(this.clock.now()),
      workDays: extra.workDays,
      driverIntervals: this.vehicles.driverIntervalsSql(),
      vehicleOfPayment: this.vehicles.vehicleOfPayment('py'),
      vehicleIds: input.filters.vehicleIds,
    };
    const need = (kind: DimensionNeed) =>
      dims.some((d) => DIMENSIONS[d].needs === kind) ||
      runFilters(input.filters).some((f) => FILTER_NEED[f] === kind);
    const filterKeys = activeFilters(input.filters);
    const joins: Joins = {
      client: need('client'),
      product: need('product'),
      daira: dims.includes('clientDaira'),
      team: need('team'),
      canal: dims.includes('canal') || filterKeys.includes('canalIds'),
      zone: dims.includes('zone') || filterKeys.includes('zoneIds'),
      zones: extra.zones,
    };

    const names = dims.map((_, i) => Prisma.raw(`d${i}`));
    const keys = dims.map((d, i) => Prisma.sql`${DIMENSIONS[d].key} AS ${names[i]!}`);
    const keyed = (name: Prisma.Sql) =>
      Prisma.sql`(SELECT f.*${keys.length ? Prisma.sql`, ${Prisma.join(keys)}` : Prisma.empty}
                 FROM ${name} f) f`;
    const grouping = names.length
      ? Prisma.sql`GROUPING(${Prisma.join(names)})::int`
      : Prisma.sql`0`;
    const groupingSets = names.length
      ? Prisma.sql`GROUP BY GROUPING SETS (${Prisma.join(
          input.sets.map((set) =>
            set.length
              ? Prisma.sql`(${Prisma.join(set.map((d) => Prisma.raw(`d${dims.indexOf(d)}`)))})`
              : Prisma.sql`()`,
          ),
        )})`
      : Prisma.empty;
    // The groups are on the keys' own types; the strings come out here, on the few groups.
    // `d0` after GROUP BY still means the grouped column, not this output name.
    const shown = dims.map((d, i) => Prisma.sql`${DIMENSIONS[d].text(names[i]!)} AS ${names[i]!}`);
    const head = (fact: FactKey) => Prisma.sql`
      SELECT ${fact}::text AS fact, ${grouping} AS g
        ${names.length ? Prisma.sql`, ${Prisma.join(shown)}` : Prisma.empty}`;

    const out: Prisma.Sql[] = [];
    for (const [fact, measures] of byFact) {
      const name = Prisma.raw(`"fact_${fact}"`);
      const selects: Prisma.Sql[] = [];
      // Inlined (NOT MATERIALIZED): each use is planned as a scan of its own.
      const cte = Prisma.sql`${name} AS NOT MATERIALIZED (
        ${this.frame(fact, ctx, joins, input, categoryIds)})`;
      const sums = measures.filter((m) => m.source.kind === 'sum');
      const distincts = measures.filter((m) => m.source.kind === 'distinct');
      if (sums.length > 0) {
        const inner = sums.flatMap(({ source }, i) => [
          Prisma.sql`${source.expr} AS ${Prisma.raw(`m${i}`)}`,
          ...(source.estimated ? [Prisma.sql`${source.estimated} AS ${Prisma.raw(`e${i}`)}`] : []),
          ...(source.teamEstimated
            ? [Prisma.sql`${source.teamEstimated} AS ${Prisma.raw(`t${i}`)}`]
            : []),
        ]);
        const outer = sums.flatMap(({ measure, source }, i) => [
          Prisma.sql`${measure}::text, COALESCE(SUM(a.${Prisma.raw(`m${i}`)}), 0)::text`,
          ...(source.estimated
            ? [
                Prisma.sql`${`${measure}~est`}::text,
                  COALESCE(bool_or(a.${Prisma.raw(`e${i}`)}), FALSE)::text`,
              ]
            : []),
          ...(source.teamEstimated
            ? [
                Prisma.sql`${`${measure}~team`}::text,
                  COALESCE(bool_or(a.${Prisma.raw(`t${i}`)}), FALSE)::text`,
              ]
            : []),
        ]);
        selects.push(Prisma.sql`${head(fact)}, jsonb_build_object(${Prisma.join(outer)}) AS v
          FROM (
            SELECT ${names.length ? Prisma.sql`${Prisma.join(names)}, ` : Prisma.empty}
                   ${Prisma.join(inner)}
            FROM ${keyed(name)}
            ${names.length ? Prisma.sql`GROUP BY ${Prisma.join(names)}` : Prisma.empty}
          ) a
          ${groupingSets}`);
      }
      if (distincts.length > 0) {
        const values = distincts.flatMap(({ measure, source }) => [
          Prisma.sql`${measure}::text, (${source.expr})::text`,
          ...(source.teamEstimated
            ? [Prisma.sql`${`${measure}~team`}::text, (${source.teamEstimated})::text`]
            : []),
        ]);
        selects.push(Prisma.sql`${head(fact)}, jsonb_build_object(${Prisma.join(values)}) AS v
          FROM ${keyed(name)}
          ${groupingSets}`);
      }
      out.push(Prisma.sql`WITH ${cte} ${Prisma.join(selects, ' UNION ALL ')}`);
    }
    return out;
  }

  /**
   * One fact as a CTE: its rows, the truck / dépôt / client / product columns the
   * dimensions read, and — applied here, once — the user's reach and the filters.
   */
  private frame(
    fact: FactKey,
    ctx: FactCtx,
    joins: Joins,
    input: StatsRunInput,
    categoryIds: string[] | null,
  ): Prisma.Sql {
    const def = FACTS[fact];
    const { reach, filters } = input;
    const unit = businessUnit('r.wh', reach.defaultWarehouseId, 'w');
    const withClient = joins.client && def.has.client;
    const withProduct = joins.product && def.has.product;
    const withDaira = withClient && joins.daira;
    const withTeam = joins.team && def.has.team === true;
    const withCanal = withTeam && joins.canal;
    const withZone = withClient && joins.zone && joins.zones !== null;
    const truck = Prisma.sql`w.type = 'VEHICLE'`;

    const where: Prisma.Sql[] = [];
    // The truck rule of the reach; null = no restriction by truck.
    let byTruck: Prisma.Sql | null = null;
    if (reach.warehouseIds) {
      const ids = reach.warehouseIds;
      byTruck =
        reach.defaultWarehouseId && ids.includes(reach.defaultWarehouseId)
          ? Prisma.sql`(r.wh IS NULL OR r.wh = ANY(${ids}::uuid[]))`
          : Prisma.sql`r.wh = ANY(${ids}::uuid[])`;
    }
    if (reach.lead && def.has.team === true) {
      // Phase 41b: his posts; a fact with no frozen post of his kind stays under the truck
      // rule, which is the person rule as before (the same rule as the `lead` filter).
      where.push(leadWhere(reach.lead, byTruck));
    } else if (byTruck) {
      where.push(byTruck);
    }
    const any = <T>(list: T[] | undefined, sql: (values: T[]) => Prisma.Sql) => {
      if (list && list.length > 0) where.push(sql(list));
    };
    any(filters.warehouseIds, (v) => Prisma.sql`${unit.unit} = ANY(${v}::uuid[])`);
    any(filters.vehicleIds, (v) => Prisma.sql`(${truck} AND w.id = ANY(${v}::uuid[]))`);
    any(
      filters.vehicleTypeIds,
      (v) => Prisma.sql`(${truck} AND w."vehicleTypeId" = ANY(${v}::uuid[]))`,
    );
    any(
      filters.activities,
      (v) => Prisma.sql`(${truck} AND vt.activity::text = ANY(${v}::text[]))`,
    );
    any(
      filters.vehicleWilayas,
      (v) => Prisma.sql`(${truck} AND w."wilayaCode" = ANY(${v}::int[]))`,
    );
    any(filters.wilayaCodes, (v) => {
      const ofTruck = Prisma.sql`(${truck} AND w."wilayaCode" = ANY(${v}::int[]))`;
      if (def.has.team !== true) return ofTruck;
      // A sale or a visit also counts for the wilayas of its most specific frozen post: its
      // city, else its area (an area covers several wilayas, so its city comes first).
      return Prisma.sql`(${ofTruck} OR EXISTS (
        SELECT 1 FROM field_zones wz WHERE wz.id = COALESCE(r."fSupZone", r."fAreaZone")
          AND wz."wilayaCodes"::int[] && ${v}::int[]))`;
    });
    if (withClient) {
      any(filters.clientIds, (v) => Prisma.sql`r."clientId" = ANY(${v}::uuid[])`);
      any(filters.segmentIds, (v) => Prisma.sql`c."segmentId" = ANY(${v}::uuid[])`);
      any(filters.sectorIds, (v) => Prisma.sql`c."sectorId" = ANY(${v}::uuid[])`);
      any(
        filters.clientWilayas,
        (v) => Prisma.sql`c."wilayaCode" = ANY(${wilayaCodesOf(v)}::int[])`,
      );
      any(
        filters.clientDairas,
        (v) => Prisma.sql`c."communeCode" = ANY(${communeCodesOfDairas(v)}::int[])`,
      );
      any(filters.clientCommunes, (v) => Prisma.sql`c."communeCode" = ANY(${v}::int[])`);
      const byPlace = [filters.clientWilayas, filters.clientDairas, filters.clientCommunes];
      if (reach.clientCommuneCodes && byPlace.some((v) => v && v.length > 0)) {
        where.push(Prisma.sql`c."communeCode" = ANY(${reach.clientCommuneCodes}::int[])`);
      }
    }
    if (withTeam) {
      any(filters.memberIds, (v) => Prisma.sql`r."sellerId" = ANY(${v}::uuid[])`);
      any(filters.supervisorIds, (v) => Prisma.sql`${SUPERVISOR_OF} = ANY(${v}::uuid[])`);
      any(filters.areaManagerIds, (v) => Prisma.sql`${AREA_MANAGER_OF} = ANY(${v}::uuid[])`);
      any(filters.routeIds, (v) => Prisma.sql`r."routeId" = ANY(${v}::uuid[])`);
      any(filters.canalIds, (v) => Prisma.sql`${CANAL_OF} = ANY(${v}::uuid[])`);
      if (filters.lead) {
        const person = filters.lead.kind === 'CITY' ? SUPERVISOR_OF : AREA_MANAGER_OF;
        where.push(leadWhere(filters.lead, Prisma.sql`${person} = ${filters.lead.userId}::uuid`));
      }
      any(filters.supervisorZoneIds, (v) => Prisma.sql`r."fSupZone" = ANY(${v}::uuid[])`);
      any(filters.areaZoneIds, (v) => Prisma.sql`r."fAreaZone" = ANY(${v}::uuid[])`);
    }
    if (withZone) {
      any(filters.zoneIds, (v) => Prisma.sql`zn.key = ANY(${v}::text[])`);
    }
    if (withProduct) {
      any(filters.productIds, (v) => Prisma.sql`r."productId" = ANY(${v}::uuid[])`);
      any(filters.brandIds, (v) => Prisma.sql`p."brandId" = ANY(${v}::uuid[])`);
      if (categoryIds) where.push(Prisma.sql`p."categoryId" = ANY(${categoryIds}::uuid[])`);
    }

    return Prisma.sql`
      SELECT r.*,
        CASE WHEN ${truck} THEN w.id END AS "vehicleId",
        ${unit.unit} AS "depotId",
        CASE WHEN ${truck} THEN w."vehicleTypeId" END AS "vehicleTypeId",
        CASE WHEN ${truck} THEN vt.activity::text END AS activity,
        CASE WHEN ${truck} THEN w."wilayaCode" END AS "vehicleWilaya"
        ${
          withClient
            ? Prisma.sql`, c."wilayaCode" AS "clientWilaya", c."communeCode" AS "clientCommune",
                c."segmentId", c."sectorId"`
            : Prisma.empty
        }
        ${withDaira ? Prisma.sql`, dm.key AS "clientDaira"` : Prisma.empty}
        ${withZone ? Prisma.sql`, zn.key AS "zoneId"` : Prisma.empty}
        ${
          withTeam
            ? Prisma.sql`, r."sellerId" AS "memberId", ${SUPERVISOR_OF} AS "supervisorId",
                ${AREA_MANAGER_OF} AS "areaManagerId", r."fSupZone" AS "supervisorPostId",
                r."fAreaZone" AS "areaPostId"`
            : Prisma.empty
        }
        ${withCanal ? Prisma.sql`, ${CANAL_OF} AS "canalId"` : Prisma.empty}
        ${
          withProduct
            ? Prisma.sql`, p."brandId", COALESCE(cat."parentId", cat.id) AS "familyId",
                CASE WHEN cat."parentId" IS NOT NULL THEN cat.id END AS "subCategoryId"`
            : Prisma.empty
        }
      FROM (${def.rows(ctx)}) r
      ${unit.join}
      LEFT JOIN vehicle_types vt ON vt.id = w."vehicleTypeId"
      ${withClient ? Prisma.sql`LEFT JOIN clients c ON c.id = r."clientId"` : Prisma.empty}
      ${
        withDaira
          ? Prisma.sql`LEFT JOIN unnest(${DAIRA_OF_COMMUNE.codes}::int[],
              ${DAIRA_OF_COMMUNE.keys}::text[]) AS dm(code, key) ON dm.code = c."communeCode"`
          : Prisma.empty
      }
      ${
        withZone
          ? Prisma.sql`LEFT JOIN unnest(${joins.zones!.codes}::int[],
              ${joins.zones!.keys}::text[]) AS zn(code, key) ON zn.code = c."communeCode"`
          : Prisma.empty
      }
      ${
        withTeam
          ? Prisma.sql`LEFT JOIN users tu ON tu.id = r."sellerId"
              LEFT JOIN users tb ON tb.id = tu."managerId"
              LEFT JOIN users tb2 ON tb2.id = tb."managerId"`
          : Prisma.empty
      }
      ${
        withCanal
          ? Prisma.sql`LEFT JOIN routes trt ON trt.id = r."routeId"
              ${def.has.client ? Prisma.sql`LEFT JOIN clients cc ON cc.id = r."clientId"` : Prisma.empty}`
          : Prisma.empty
      }
      ${
        withProduct
          ? Prisma.sql`LEFT JOIN products p ON p.id = r."productId"
              LEFT JOIN categories cat ON cat.id = p."categoryId"`
          : Prisma.empty
      }
      ${where.length ? Prisma.sql`WHERE ${Prisma.join(where, ' AND ')}` : Prisma.empty}`;
  }
}

/** What a statement needs besides the run's input: the work days and the commune to zone map. */
interface StatementsExtra {
  workDays: string[];
  zones: ZoneMap | null;
}

interface Joins {
  client: boolean;
  product: boolean;
  daira: boolean;
  team: boolean;
  canal: boolean;
  zone: boolean;
  zones: ZoneMap | null;
}

type Values = Record<string, string | null>;
type ByFact = Map<FactKey, { measure: StatMeasure; source: MeasureSource }[]>;
