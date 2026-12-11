import { Injectable } from '@nestjs/common';
import {
  achievementPercent,
  activationRate,
  addDays,
  algiersDay,
  workingDaysElapsedSince,
  coverageRate,
  type DayRange,
  GRID_TARGET_METRICS,
  IncentiveMetric,
  isFieldSeller,
  landing,
  lineTarget,
  money,
  monthRange,
  type ObjectiveActivityDto,
  type ObjectiveCanalRowDto,
  type ObjectiveCarrierLineDto,
  type ObjectiveComparisonDto,
  type ObjectiveFiguresDto,
  type ObjectiveItemRowDto,
  type ObjectiveLineDto,
  type ObjectiveMemberRowDto,
  type ObjectiveRowCarrierDto,
  type ObjectiveScope,
  type ObjectivesCalendarDto,
  type ObjectivesDto,
  type ObjectivesQuery,
  perFormat,
  perWorkedDay,
  previousMonthStart,
  productiveVisitsRate,
  remainingPerDay,
  Role,
  sameDaysOfLastMonth,
  shareOf,
  successRateSvp,
  type StatCell,
  type StatFilters,
  type StatMeasure,
  type TargetCarrierDto,
  workingDaysElapsed,
  workingDaysLeft,
  workingDaysOfMonth,
  type WorkingDayRules,
  ZoneKind,
} from '@erp/shared';
import { type CurrentUserInfo } from '../auth/auth.types';
import { algiersRange } from '../common/algiers';
import { ClockService } from '../clock/clock.service';
import { PrismaService } from '../prisma/prisma.service';
import { coveredCommunes } from '../sales-force/zone-cover';
import { ScopeService } from '../sales-force/scope.service';
import { VehiclesService } from '../stock/vehicles.service';
import { WorkCalendarService } from '../tenants/work-calendar.service';
import { tenantContext } from '../common/tenant-context';
import { carrierKey, carriersOf, targetSubjectKey } from '../incentives/target-carriers';
import { type EngineDimension } from './registry';
import { postFacts, postHistoryOf, truckFacts } from './stats-holders';
import { type LeadReach } from '../sales-force/lead-reach';
import {
  components,
  type EngineFilters,
  type StatsReach,
  StatsQueryService,
  type StatsRow,
  type StatsRunResult,
} from './stats-query.service';

const CAISSES = IncentiveMetric.CAISSES;
const CA_TTC = IncentiveMetric.CA_TTC;
const NB_BL = IncentiveMetric.NB_BL;
const GRID_METRICS = [...GRID_TARGET_METRICS] as string[];

/** Every measure the scope totals and the rows show. */
const CORE: readonly StatMeasure[] = [
  'caisses',
  'caisseUnknownLines',
  'caTtc',
  'nbBl',
  'dropSize',
  'dropCaisses',
  'activeClients',
  'visitsPlanned',
  'visitsDone',
  'visitsSuccess',
  'daysWorked',
];

const cellOf = (cells: readonly StatCell[], m: StatMeasure) => cells.find((c) => c.measure === m);
const val = (cells: readonly StatCell[], m: StatMeasure, fallback = '0') =>
  cellOf(cells, m)?.value ?? fallback;
const fixed = (v: string, decimals: number) => money(v).toFixed(decimals);

interface UserRow {
  id: string;
  fullName: string;
  role: Role;
  managerId: string | null;
  deletedAt: Date | null;
}
export type ObjectivesUser = UserRow & { createdAt: Date };

export interface ObjectivesSubject {
  scope: ObjectiveScope;
  id: string | null;
}

/** What every figure of a month and a scope is read with. */
export interface ObjectivesContext {
  subject: ObjectivesSubject;
  scopeKind: 'member' | 'lead' | 'company';
  range: DayRange;
  today: string;
  rules: WorkingDayRules;
  cal: ObjectivesCalendarDto;
  targetsAvailable: boolean;
  byId: Map<string, ObjectivesUser>;
  live: ObjectivesUser[];
  book: TargetBook;
  /**
   * The scope as engine filters. `by` carrier (phase 41b, the default): a team or an area is
   * the post(s) its lead holds now (`LeadReach`); `person`: the people under him, as before 41b.
   */
  filters: EngineFilters;
  by: 'carrier' | 'person';
  /** The engine on the scope's filter and month, unless told otherwise. */
  run: (
    measures: readonly StatMeasure[],
    sets: EngineDimension[][],
    span?: DayRange,
    only?: EngineFilters,
    reach?: StatsReach,
  ) => Promise<StatsRunResult>;
  /** The 1st to yesterday; null when no working day has elapsed. */
  elapsedSpan: DayRange | null;
  /** The live people under a user, any depth. */
  underOf: (id: string) => string[];
}

export interface ObjectivesPeople {
  totals: ObjectiveFiguresDto;
  members: ObjectiveMemberRowDto[];
  totalCells: readonly StatCell[];
  daysOfScope: number;
}

interface ItemRuns {
  items: StatsRunResult;
  prior: StatsRunResult | null;
  /**
   * Phase 41a: the same figures for the truck or post of the scope's subject, when it holds
   * a target this month (an item whose objectif is that target reads them).
   */
  carrier: { items: StatsRunResult; prior: StatsRunResult | null } | null;
}

/** One person or team of the answer, before its figures are written. */
interface RowSpec {
  id: string | null;
  fullName: string;
  kind: 'member' | 'team' | 'area';
  cells: StatCell[];
  /** Distinct days with a member at work (a team); a member: his own days. */
  days: number;
  /**
   * Phase 41b: what the row is about. `id` and `kind` stay the person it opens (the holder of
   * a post, the driver of a truck); a person row (`by=person`, or a seller with no truck) has
   * `kind: 'person'`.
   */
  carrier: { kind: 'vehicle' | 'post' | 'person'; id: string | null };
}

/** The zones a carrier view needs, read once per page. */
interface CarrierRef {
  zones: {
    id: string;
    name: string;
    kind: string;
    parentZoneId: string | null;
    holderId: string | null;
    wilayaCodes: number[];
    live: boolean;
  }[];
  /** A truck's code, else its name. */
  trucks: Map<string, string>;
  /** A truck's driver now. */
  driverOf: Map<string, string>;
  /** Each seller's truck, each lead's post (`carriersOf`, the grid's own rule). */
  carriers: Map<string, TargetCarrierDto>;
}

/** The key a row is matched by, between the month and the 1st to yesterday. */
const rowKey = (r: Pick<RowSpec, 'kind' | 'id' | 'carrier'>) =>
  r.carrier.kind === 'person' ? `${r.kind}:${r.id}` : `${r.carrier.kind}:${r.carrier.id}`;

type LineSource = { value: string | null; on: TargetCarrierDto | null };
type LineSources = { caisses: LineSource; da: LineSource; factures: LineSource };
/** The figures of a truck or a post over the month and over the 1st to yesterday. */
type CarriedCells = Map<string, { cells: readonly StatCell[]; prior: readonly StatCell[] }>;

/** What the targets of a month give, for any member or lead and any column. */
export interface TargetBook {
  /** The objectif of a member (`personal`), a lead (his team) or the company. */
  of(
    kind: 'member' | 'lead' | 'company',
    id: string | null,
    metric: string,
    key: string,
  ): string | null;
  /**
   * The same objectif with where it comes from (phase 41a): `on` is the truck or post when
   * the objectif is that truck's or post's target (the precedence rule, `lineTarget`).
   */
  source(
    kind: 'member' | 'lead' | 'company',
    id: string | null,
    metric: string,
    key: string,
  ): { value: string | null; on: TargetCarrierDto | null };
  /**
   * The objectif of a truck or a post row (phase 41b): its own target first, else the target
   * of the person on it (the driver's own cell, the holder's team target), by `lineTarget`.
   */
  carrierSource(
    on: TargetCarrierDto,
    personId: string | null,
    metric: string,
    key: string,
  ): { value: string | null; on: TargetCarrierDto | null };
  /** The truck (member) or post (lead) of a subject when it holds a target this month. */
  carrierOf(kind: 'member' | 'lead' | 'company', id: string | null): TargetCarrierDto | null;
  /** The column keys (`''`, `c:<id>`, `p:<id>`) any subject has a value on. */
  keys(): string[];
}

/**
 * The SVP figures of a month for a scope (phase 40e), built on the phase 37 engine: every
 * number comes out of `StatsQueryService.run()` (the same measures, so the same figure on
 * `/stats/distribution` is equal); this service adds the work calendar, the targets and the
 * pure maths of `@erp/shared`. Reads only.
 */
/**
 * The answer of a run for fewer measures than it was made for: the same rows, the cells of
 * `wanted` only, in that order (a measure the run held, so its figure is the engine's own).
 */
function pickMeasures(
  res: StatsRunResult,
  held: readonly StatMeasure[],
  wanted: readonly StatMeasure[],
): StatsRunResult {
  const at = wanted.map((m) => held.indexOf(m));
  const keep = new Set(wanted.flatMap(components));
  return {
    sets: res.sets.map((rows) =>
      rows.map((r) => ({ keys: r.keys, cells: at.map((i) => r.cells[i]!) })),
    ),
    blank: at.map((i) => res.blank[i]!),
    notApplicable: Object.fromEntries(
      Object.entries(res.notApplicable).filter(([m]) => keep.has(m as StatMeasure)),
    ),
  };
}

@Injectable()
export class ObjectivesStatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: StatsQueryService,
    private readonly scope: ScopeService,
    private readonly calendar: WorkCalendarService,
    private readonly vehicles: VehiclesService,
    private readonly clock: ClockService,
  ) {}

  async get(query: ObjectivesQuery, user: CurrentUserInfo): Promise<ObjectivesDto> {
    const subject = await this.scope.objectivesSubject(user, query.scope, query.id);
    const ctx = await this.context(subject, query.period, {
      by: query.by,
      wilayaCodes: query.wilayaCodes,
    });
    const [people, itemRuns, canals] = await Promise.all([
      this.people(ctx),
      this.itemRuns(ctx),
      ctx.run(['caisses', 'caTtc', 'nbBl'], [['canal'], ['canal', 'product']]),
    ]);
    const { totalCells } = people;
    const labels = await this.itemLabels(itemRuns.items, canals, ctx.book);
    const rows = this.itemRows(ctx, itemRuns, people, labels);
    const canalRows = this.canalRows(canals, totalCells, labels);
    const comparisons = await this.comparisons(
      query.period,
      ctx.range,
      ctx.today,
      totalCells,
      ctx.run,
    );
    return {
      period: query.period,
      scope: subject.scope,
      subject: this.subjectRef(ctx),
      calendar: ctx.cal,
      targetsAvailable: ctx.targetsAvailable,
      totals: people.totals,
      members: subject.scope === 'member' ? [] : people.members,
      products: rows.products,
      families: rows.families,
      canals: canalRows,
      comparisons,
    };
  }

  /** Who the figures are about; null for the company. */
  subjectRef(ctx: ObjectivesContext): { id: string; fullName: string; role: Role } | null {
    const who = ctx.subject.id ? ctx.byId.get(ctx.subject.id) : null;
    return who ? { id: who.id, fullName: who.fullName, role: who.role } : null;
  }

  /** What every figure of a month and a scope is read with (the KPI pages and homes too). */
  async context(
    subject: ObjectivesSubject,
    period: string,
    opts: { by?: 'carrier' | 'person'; wilayaCodes?: number[] } = {},
  ): Promise<ObjectivesContext> {
    const by = opts.by ?? 'carrier';
    const wilayas: Pick<StatFilters, 'wilayaCodes'> = opts.wilayaCodes?.length
      ? { wilayaCodes: opts.wilayaCodes }
      : {};
    const tenantId = tenantContext.requireTenantId();
    const targetsAvailable = await this.scope.incentivesOn(tenantId);
    const first = `${period}-01`;
    const range = monthRange(first);
    const today = algiersDay(this.clock.now());
    const rules = await this.calendar.rulesOnce();
    const cal = this.calendarOf(period, range, today, rules);

    const users = await this.prisma.db.user.findMany({
      select: {
        id: true,
        fullName: true,
        role: true,
        managerId: true,
        deletedAt: true,
        createdAt: true,
      },
    });
    const live = users.filter((u) => u.deletedAt === null);
    const book = await this.targetBook(first, live, targetsAvailable);
    // Every lead's posts and the subject's in one read: the scope below and the carriers of
    // the rows then share it (one statement per request).
    await this.scope.heldPosts([
      ...live
        .filter((u) => u.role === Role.SUPERVISOR || u.role === Role.AREA_MANAGER)
        .map((u) => u.id),
      ...(subject.id ? [subject.id] : []),
    ]);

    const lead = (kind: ZoneKind) => this.scope.leadReachOf(subject.id!, kind);
    const scoped: EngineFilters =
      subject.scope === 'member'
        ? { memberIds: [subject.id!] }
        : subject.scope === 'team'
          ? by === 'carrier'
            ? { lead: await lead(ZoneKind.CITY) }
            : { supervisorIds: [subject.id!] }
          : subject.scope === 'area'
            ? by === 'carrier'
              ? { lead: await lead(ZoneKind.AREA) }
              : { areaManagerIds: [subject.id!] }
            : {};
    const filters: EngineFilters = { ...scoped, ...wilayas };
    const everywhere: StatsReach = { warehouseIds: null, defaultWarehouseId: null };
    // One engine run per question of the request: a run asked again with the same range, sets,
    // filters and reach, for measures an earlier run already read, is that run's answer (the
    // month and its "1st to yesterday" are one span once the month is over; the cards of a page
    // ask for measures the core run holds). Cells are picked by measure, so a figure is the
    // one the engine gave.
    const runs = new Map<
      string,
      { measures: readonly StatMeasure[]; result: Promise<StatsRunResult> }[]
    >();
    const run: ObjectivesContext['run'] = (
      measures,
      sets,
      span = range,
      only = filters,
      reach = everywhere,
    ) => {
      const key = JSON.stringify([
        span,
        sets,
        only === filters ? 0 : only,
        reach === everywhere ? 0 : reach,
      ]);
      const seen = runs.get(key) ?? [];
      const hit = seen.find((r) => measures.every((m) => r.measures.includes(m)));
      if (hit) return hit.result.then((res) => pickMeasures(res, hit.measures, measures));
      const result = this.engine.run({
        range: span,
        measures,
        sets,
        // The wilayas asked for narrow every run, also the ones with their own filter.
        filters: only === filters ? only : { ...only, ...wilayas },
        reach,
        finance: false,
      });
      runs.set(key, [...seen, { measures, result }]);
      return result;
    };

    const yesterday = addDays(today, -1);
    const elapsedSpan: DayRange | null =
      cal.elapsed > 0 && yesterday >= first
        ? { from: first, to: yesterday < range.to ? yesterday : range.to }
        : null;

    const children = new Map<string, string[]>();
    for (const u of live) {
      if (u.managerId) children.set(u.managerId, [...(children.get(u.managerId) ?? []), u.id]);
    }
    const underOf = (id: string): string[] => {
      const out: string[] = [];
      const walk = (x: string) => {
        for (const c of children.get(x) ?? []) {
          out.push(c);
          walk(c);
        }
      };
      walk(id);
      return out;
    };
    return {
      subject,
      scopeKind:
        subject.scope === 'company' ? 'company' : subject.scope === 'member' ? 'member' : 'lead',
      range,
      today,
      rules,
      cal,
      targetsAvailable,
      byId: new Map(users.map((u) => [u.id, u] as const)),
      live,
      book,
      filters,
      by,
      run,
      elapsedSpan,
      underOf,
    };
  }

  /** The totals of the scope and one row per person or team. */
  async people(ctx: ObjectivesContext): Promise<ObjectivesPeople> {
    const { subject, range, today, rules, cal, byId, live, book, run, elapsedSpan, underOf } = ctx;
    const first = range.from;
    // Phase 41b: rows are carriers first (a truck, a post); `by=person` gives the person rows.
    const carrierMode = ctx.by === 'carrier' && subject.scope !== 'member';
    const rowSets = carrierMode ? this.carrierRowSets(subject.scope) : this.rowSets(subject.scope);
    const teamSets = rowSets.filter((s) => s[s.length - 1] !== 'member');
    // The atterrissage extrapolates the réalisation up to the end of yesterday (today is in
    // the jours restants): the same figures over the 1st to yesterday.
    const [main, days, priorMain] = await Promise.all([
      run(CORE, [[], ...rowSets]),
      run(['daysWorked'], [['day'], ...teamSets.map((s): EngineDimension[] => [...s, 'day'])]),
      elapsedSpan ? run(['caisses', 'caTtc', 'nbBl'], [[], ...rowSets], elapsedSpan) : null,
    ]);

    const ref = carrierMode
      ? await this.carrierRef(ctx, [main, ...(priorMain ? [priorMain] : [])])
      : null;
    const totalCells = main.sets[0]![0]!.cells;
    const daysOfScope = days.sets[0]!.filter((r) => Number(val(r.cells, 'daysWorked')) > 0).length;
    const daysByRow = this.distinctDays(days, teamSets);

    const isLiveField = (id: string) => {
      const u = byId.get(id);
      return Boolean(u && u.deletedAt === null && isFieldSeller(u.role));
    };
    const scopeIds =
      subject.scope === 'company'
        ? live.map((u) => u.id)
        : subject.scope === 'member'
          ? [subject.id!]
          : [subject.id!, ...underOf(subject.id!)];
    const specs = (result: StatsRunResult): RowSpec[] =>
      ref
        ? this.carrierRowSpecs(ctx, ref, result, daysByRow)
        : this.rowSpecs(subject, result, daysByRow, byId, live, underOf);
    const rowsOf = specs(main);

    // Jours perdus of a member are about the person: all his activity of the month, also
    // what is frozen to a team he left. His row's days worked (and so his moyenne par jour)
    // are his days in that team (owner decision, 40e); the member scope is all his days.
    const people = [
      ...new Set([
        ...scopeIds.filter(isLiveField),
        ...rowsOf.filter((r) => r.kind === 'member' && r.id !== null).map((r) => r.id!),
      ]),
    ];
    const byPerson = (span: DayRange) =>
      people.length === 0
        ? Promise.resolve(new Map<string, number>())
        : run(['daysWorked'], [['member']], span, { memberIds: people }).then(
            (res) =>
              new Map<string, number>(
                res.sets[0]!.map((r) => [r.keys[0] ?? '', Number(val(r.cells, 'daysWorked'))]),
              ),
          );
    const workedElapsed = elapsedSpan ? await byPerson(elapsedSpan) : new Map<string, number>();
    // A member's elapsed days count from the day his account was created (no hire date):
    // the days before he existed are not lost (manager decision, 40e).
    const elapsedOf = (id: string): number => {
      const u = byId.get(id);
      return u ? workingDaysElapsedSince(first, today, algiersDay(u.createdAt), rules) : 0;
    };
    const lostOf = (ids: string[]): string | null => {
      const members = ids.filter(isLiveField);
      if (members.length === 0) return null;
      return String(
        members.reduce((n, id) => n + Math.max(0, elapsedOf(id) - (workedElapsed.get(id) ?? 0)), 0),
      );
    };
    const universe = await this.universes(subject, rowsOf, byId, underOf, range);
    // The rows of the 1st to yesterday, matched by who they are (none: nothing sold then).
    const priorOf = new Map<string, readonly StatCell[]>(
      priorMain ? specs(priorMain).map((r) => [rowKey(r), r.cells]) : [],
    );
    const nothing: readonly StatCell[] = [];
    // The whole-figure objectifs of each row and of the scope, with where they come from:
    // a truck or post target is measured on that truck's or post's sales (phase 41a).
    const sourcesOf = (kind: 'member' | 'lead' | 'company', id: string | null): LineSources => ({
      caisses: book.source(kind, id, CAISSES, ''),
      da: book.source(kind, id, CA_TTC, ''),
      factures: book.source(kind, id, NB_BL, ''),
    });
    const carrierSources = (r: RowSpec): LineSources => {
      const on = ref ? this.rowCarrier(ref, r) : null;
      if (!on) return sourcesOf(r.kind === 'member' ? 'member' : 'lead', r.id);
      const at = (metric: string) => book.carrierSource(on, r.id, metric, '');
      return { caisses: at(CAISSES), da: at(CA_TTC), factures: at(NB_BL) };
    };
    const rowSources = rowsOf.map(carrierSources);
    const scopeSources = sourcesOf(ctx.scopeKind, subject.id);
    const carried = await this.carrierCells(
      ctx,
      [...rowSources, scopeSources].flatMap((x) => [x.caisses.on, x.da.on, x.factures.on]),
    );
    const facts = await this.carrierLabels(rowsOf, range, ctx.filters.lead);
    const members: ObjectiveMemberRowDto[] = rowsOf.map((r, i) => {
      const ids = r.id === null ? [] : r.kind === 'member' ? [r.id] : [r.id, ...underOf(r.id)];
      return {
        id: r.id,
        fullName: r.fullName,
        carrier: this.carrierDto(r, facts),
        kind: r.kind,
        ...this.figures(r.cells, {
          cal,
          prior: priorOf.get(rowKey(r)) ?? nothing,
          days: r.days,
          lost: lostOf(ids),
          universe: r.id === null ? 0 : (universe.get(`${r.kind}:${r.id}`) ?? 0),
          objectifs: rowSources[i]!,
          carried,
        }),
      };
    });

    const totals = this.figures(totalCells, {
      cal,
      prior: priorMain?.sets[0]![0]!.cells ?? nothing,
      days: daysOfScope,
      lost: lostOf(scopeIds),
      universe: universe.get('scope') ?? 0,
      objectifs: scopeSources,
      carried,
    });
    if (carrierMode) {
      members.sort(
        (a, b) =>
          a.carrier.label.localeCompare(b.carrier.label) ||
          (a.carrier.id ?? '').localeCompare(b.carrier.id ?? ''),
      );
    }
    return { totals, members, totalCells, daysOfScope };
  }

  /**
   * The engine filter of a truck or a post (phase 41a): the truck's facts, whoever drove it;
   * a city's or an area's facts by the post frozen on them, whoever held it.
   */
  private async carrierFilters(
    ons: readonly (TargetCarrierDto | null)[],
  ): Promise<Map<string, EngineFilters>> {
    const unique = new Map<string, TargetCarrierDto>();
    for (const on of ons) if (on) unique.set(carrierKey(on), on);
    const zoneIds = [...unique.values()].filter((c) => c.kind === 'ZONE').map((c) => c.id);
    const kinds = new Map(
      zoneIds.length
        ? (
            await this.prisma.db.fieldZone.findMany({
              where: { id: { in: zoneIds } },
              select: { id: true, kind: true },
            })
          ).map((z) => [z.id, z.kind] as const)
        : [],
    );
    const out = new Map<string, EngineFilters>();
    for (const [key, on] of unique) {
      if (on.kind === 'VEHICLE') out.set(key, { vehicleIds: [on.id] });
      else if (kinds.get(on.id) === 'AREA') out.set(key, { areaZoneIds: [on.id] });
      else out.set(key, { supervisorZoneIds: [on.id] });
    }
    return out;
  }

  /**
   * The whole-figure caisses, CA TTC and Nb BL of each truck or post, month and to
   * yesterday, in at most four engine runs whatever the number of carriers (audit 04p P2):
   * the trucks grouped by `vehicle` (filtered to them), the posts grouped by the city and
   * by the area frozen on the facts (one run, two grouping sets), each for the month and for
   * the 1st to yesterday. Each carrier's cells are those of its own group, the same rows the
   * filter of one carrier reads (`carrierFilters`).
   */
  private async carrierCells(
    ctx: ObjectivesContext,
    ons: readonly (TargetCarrierDto | null)[],
  ): Promise<CarriedCells> {
    const out: CarriedCells = new Map();
    const measures: StatMeasure[] = ['caisses', 'caTtc', 'nbBl'];
    const filters = await this.carrierFilters(ons);
    if (filters.size === 0) return out;
    const trucks = [...filters.values()].flatMap((f) => f.vehicleIds ?? []);
    const posts = [...filters.values()].some((f) => f.supervisorZoneIds || f.areaZoneIds);
    const both = (sets: EngineDimension[][], only: EngineFilters) =>
      Promise.all([
        ctx.run(measures, sets, ctx.range, only),
        ctx.elapsedSpan ? ctx.run(measures, sets, ctx.elapsedSpan, only) : null,
      ]);
    const [truckRuns, postRuns] = await Promise.all([
      trucks.length ? both([['vehicle']], { vehicleIds: trucks }) : null,
      posts ? both([['supervisorPost'], ['areaPost']], {}) : null,
    ]);
    const cellsOf = (run: StatsRunResult | null, set: number, id: string) =>
      run ? (run.sets[set]!.find((r) => r.keys[0] === id)?.cells ?? run.blank) : [];
    for (const [key, only] of filters) {
      const [runs, set, id] = only.vehicleIds
        ? ([truckRuns, 0, only.vehicleIds[0]!] as const)
        : only.supervisorZoneIds
          ? ([postRuns, 0, only.supervisorZoneIds[0]!] as const)
          : ([postRuns, 1, only.areaZoneIds![0]!] as const);
      out.set(key, {
        cells: cellsOf(runs![0], set, id),
        prior: runs![1] ? cellsOf(runs![1], set, id) : [],
      });
    }
    return out;
  }

  /** The figures of each product and family, with those of the 1st to yesterday. */
  async itemRuns(ctx: ObjectivesContext): Promise<ItemRuns> {
    const sets: EngineDimension[][] = [['product'], ['category'], ['subCategory']];
    const on = ctx.book.carrierOf(ctx.scopeKind, ctx.subject.id);
    const only = on ? (await this.carrierFilters([on])).get(carrierKey(on)) : undefined;
    const runs = (filter?: EngineFilters) =>
      Promise.all([
        ctx.run(['caisses', 'caTtc'], sets, ctx.range, filter),
        ctx.elapsedSpan ? ctx.run(['caisses', 'caTtc'], sets, ctx.elapsedSpan, filter) : null,
      ]);
    const [[items, prior], carrier] = await Promise.all([runs(), only ? runs(only) : null]);
    return {
      items,
      prior,
      carrier: carrier ? { items: carrier[0], prior: carrier[1] } : null,
    };
  }

  /** The product and family tables alone (the member page). */
  async itemTables(
    ctx: ObjectivesContext,
    people: ObjectivesPeople,
    runs: ItemRuns,
  ): Promise<{ products: ObjectiveItemRowDto[]; families: ObjectiveItemRowDto[] }> {
    return this.itemRows(ctx, runs, people, await this.itemLabels(runs.items, null, ctx.book));
  }

  // ------------------------------------------------------------------ calendar

  /**
   * Jours ouvrables / écoulés / restants of the month, as of today. A month already over has
   * nothing left; a month to come has nothing elapsed.
   */
  private calendarOf(
    period: string,
    range: DayRange,
    today: string,
    rules: WorkingDayRules,
  ): ObjectivesCalendarDto {
    const workingDays = workingDaysOfMonth(range.from, rules);
    const elapsed =
      today > range.to ? workingDays : today < range.from ? 0 : workingDaysElapsed(today, rules);
    const left =
      today > range.to ? 0 : today < range.from ? workingDays : workingDaysLeft(today, rules);
    return { period, workingDays, elapsed, left, today };
  }

  // ------------------------------------------------------------------ rows

  /** The grouping sets that give the rows of a scope's table. */
  private rowSets(scope: ObjectiveScope): EngineDimension[][] {
    switch (scope) {
      case 'member':
        return [];
      case 'team':
        return [['member']];
      case 'area':
        return [['supervisor'], ['supervisor', 'member']];
      case 'company':
        return [
          ['areaManager'],
          ['areaManager', 'supervisor'],
          ['areaManager', 'supervisor', 'member'],
        ];
    }
  }

  /** For each team row (`['supervisor']`...), the number of distinct days a member worked. */
  private distinctDays(days: StatsRunResult, teamSets: EngineDimension[][]): Map<string, number> {
    const out = new Map<string, number>();
    teamSets.forEach((set, i) => {
      const result = days.sets[i + 1] ?? [];
      const counted = new Map<string, number>();
      for (const r of result) {
        if (Number(val(r.cells, 'daysWorked')) <= 0) continue;
        const key = JSON.stringify([set.join('+'), ...r.keys.slice(0, -1)]);
        counted.set(key, (counted.get(key) ?? 0) + 1);
      }
      counted.forEach((n, key) => out.set(key, n));
    });
    return out;
  }

  /** Who the rows are, with their cells (zero rows for people with no activity). */
  private rowSpecs(
    subject: { scope: ObjectiveScope; id: string | null },
    main: StatsRunResult,
    daysByRow: Map<string, number>,
    byId: Map<string, UserRow>,
    live: UserRow[],
    underOf: (id: string) => string[],
  ): RowSpec[] {
    const blank = main.blank;
    const name = (id: string | null) => (id ? (byId.get(id)?.fullName ?? '') : '');
    const rows: RowSpec[] = [];
    const seen = new Set<string>();
    const add = (
      kind: RowSpec['kind'],
      id: string | null,
      r: StatsRow | undefined,
      days: number,
    ) => {
      const key = `${kind}:${id}`;
      if (seen.has(key)) return;
      seen.add(key);
      rows.push({
        id,
        fullName: id ? name(id) : '',
        kind,
        cells: r?.cells ?? blank,
        days: kind === 'member' ? Number(val(r?.cells ?? blank, 'daysWorked')) : days,
        carrier: { kind: 'person', id },
      });
    };
    const dayOf = (set: string, ...keys: (string | null)[]) =>
      daysByRow.get(JSON.stringify([set, ...keys])) ?? 0;
    const liveOf = (ids: string[], role: Role) =>
      ids.filter((id) => {
        const u = byId.get(id);
        return u && u.deletedAt === null && u.role === role;
      });
    const liveField = (ids: string[]) =>
      ids.filter((id) => {
        const u = byId.get(id);
        return u && u.deletedAt === null && isFieldSeller(u.role);
      });

    if (subject.scope === 'team') {
      const sets = main.sets[1]!;
      for (const r of sets) add('member', r.keys[0] ?? null, r, 0);
      for (const id of liveField(underOf(subject.id!))) add('member', id, undefined, 0);
      const lead = byId.get(subject.id!);
      if (lead && sets.some((r) => r.keys[0] === lead.id)) add('member', lead.id, undefined, 0);
    } else if (subject.scope === 'area') {
      const teams = main.sets[1]!;
      const members = main.sets[2]!;
      for (const r of teams) {
        const sup = r.keys[0] ?? null;
        if (sup !== null) add('team', sup, r, dayOf('supervisor', sup));
      }
      for (const id of liveOf(underOf(subject.id!), Role.SUPERVISOR)) add('team', id, undefined, 0);
      for (const r of members)
        if ((r.keys[0] ?? null) === null) add('member', r.keys[1] ?? null, r, 0);
      for (const id of liveField(underOf(subject.id!))) {
        if (byId.get(id)?.managerId === subject.id) add('member', id, undefined, 0);
      }
    } else if (subject.scope === 'company') {
      const areas = main.sets[1]!;
      const teams = main.sets[2]!;
      const members = main.sets[3]!;
      for (const r of areas) {
        const area = r.keys[0] ?? null;
        if (area !== null) add('area', area, r, dayOf('areaManager', area));
      }
      for (const id of live.filter((u) => u.role === Role.AREA_MANAGER).map((u) => u.id)) {
        add('area', id, undefined, 0);
      }
      for (const r of teams) {
        const sup = r.keys[1] ?? null;
        if ((r.keys[0] ?? null) === null && sup !== null) {
          add('team', sup, r, dayOf('areaManager+supervisor', null, sup));
        }
      }
      for (const u of live) {
        const boss = u.managerId ? byId.get(u.managerId) : undefined;
        if (u.role === Role.SUPERVISOR && boss?.role !== Role.AREA_MANAGER)
          add('team', u.id, undefined, 0);
      }
      for (const r of members) {
        if ((r.keys[0] ?? null) === null && (r.keys[1] ?? null) === null) {
          add('member', r.keys[2] ?? null, r, 0);
        }
      }
      for (const u of live) {
        const boss = u.managerId ? byId.get(u.managerId) : undefined;
        const led = boss?.role === Role.SUPERVISOR || boss?.role === Role.AREA_MANAGER;
        if (isFieldSeller(u.role) && !led) add('member', u.id, undefined, 0);
      }
    }
    for (const r of rows) if (!r.fullName) r.fullName = r.id ? name(r.id) : '';
    return rows.sort((a, b) => a.fullName.localeCompare(b.fullName));
  }

  // ------------------------------------------------------------------ carrier rows (41b)

  /** The grouping sets of a carrier view: the post, then the truck, then the person, each only where the one before is empty. */
  private carrierRowSets(scope: ObjectiveScope): EngineDimension[][] {
    switch (scope) {
      case 'member':
        return [];
      case 'team':
        return [['vehicle'], ['vehicle', 'member']];
      case 'area':
        return [
          ['supervisorPost'],
          ['supervisorPost', 'vehicle'],
          ['supervisorPost', 'vehicle', 'member'],
        ];
      case 'company':
        return [
          ['areaPost'],
          ['areaPost', 'supervisorPost'],
          ['areaPost', 'supervisorPost', 'vehicle'],
          ['areaPost', 'supervisorPost', 'vehicle', 'member'],
        ];
    }
  }

  /**
   * The zones, the trucks' drivers and the carriers of the people, read once per page: the
   * live zones (a vacant post is listed) and what the rows of the runs name (a deleted zone
   * or truck only when a fact is on it).
   */
  private async carrierRef(
    ctx: ObjectivesContext,
    results: readonly StatsRunResult[],
  ): Promise<CarrierRef> {
    const db = this.prisma.db;
    const named = [
      ...new Set(
        results.flatMap((r) =>
          r.sets.flatMap((rows) => rows.flatMap((row) => row.keys.filter((k): k is string => !!k))),
        ),
      ),
    ];
    const [zones, trucks, carriers] = await Promise.all([
      db.fieldZone.findMany({
        where: { OR: [{ deletedAt: null }, { id: { in: named } }] },
        select: {
          id: true,
          name: true,
          kind: true,
          parentZoneId: true,
          responsibleUserId: true,
          wilayaCodes: true,
          deletedAt: true,
        },
      }),
      db.warehouse.findMany({
        where: { type: 'VEHICLE', id: { in: named } },
        select: { id: true, code: true, name: true, assignedUserId: true },
      }),
      carriersOf(db, ctx.live, this.clock.now(), (ids) => this.scope.heldPosts(ids)),
    ]);
    return {
      zones: zones.map((z) => ({
        id: z.id,
        name: z.name,
        kind: z.kind,
        parentZoneId: z.parentZoneId,
        holderId: z.responsibleUserId,
        wilayaCodes: z.wilayaCodes,
        live: z.deletedAt === null,
      })),
      trucks: new Map(trucks.map((v) => [v.id, v.code ?? v.name])),
      driverOf: new Map(
        trucks.flatMap((v) => (v.assignedUserId ? [[v.id, v.assignedUserId] as const] : [])),
      ),
      carriers,
    };
  }

  /** The truck or post a carrier row is about, as the target book names it; null for a person row. */
  private rowCarrier(ref: CarrierRef, r: Pick<RowSpec, 'carrier'>): TargetCarrierDto | null {
    const { kind, id } = r.carrier;
    if (id === null) return null;
    if (kind === 'vehicle') return { kind: 'VEHICLE', id, label: ref.trucks.get(id) ?? '' };
    if (kind === 'post') {
      return { kind: 'ZONE', id, label: ref.zones.find((z) => z.id === id)?.name ?? '' };
    }
    return null;
  }

  /** One row per truck and per post of a carrier view; a seller with no truck stays a person row. */
  private carrierRowSpecs(
    ctx: ObjectivesContext,
    ref: CarrierRef,
    main: StatsRunResult,
    daysByRow: Map<string, number>,
  ): RowSpec[] {
    const { subject, byId, live, underOf } = ctx;
    const blank = main.blank;
    const name = (id: string | null) => (id ? (byId.get(id)?.fullName ?? '') : '');
    const zones = new Map(ref.zones.map((z) => [z.id, z] as const));
    const rows: RowSpec[] = [];
    // A wilaya filter shows what was measured there: no empty row for a post or a seller left out.
    const narrowed = (ctx.filters.wilayaCodes?.length ?? 0) > 0;
    const seen = new Set<string>();
    const dayOf = (set: string, ...keys: (string | null)[]) =>
      daysByRow.get(JSON.stringify([set, ...keys])) ?? 0;
    const push = (key: string, row: RowSpec) => {
      if (seen.has(key)) return;
      seen.add(key);
      rows.push(row);
    };
    const addTruck = (id: string, r: StatsRow | undefined, days: number) => {
      const driver = ref.driverOf.get(id) ?? null;
      push(`vehicle:${id}`, {
        id: driver,
        fullName: name(driver),
        kind: 'member',
        cells: r?.cells ?? blank,
        days,
        carrier: { kind: 'vehicle', id },
      });
    };
    const addPost = (id: string, r: StatsRow | undefined, days: number) => {
      const zone = zones.get(id);
      if (!zone) return;
      // A wilaya filter keeps the posts of those wilayas only (a post measured through one of
      // its trucks only is read under that truck).
      if (narrowed && !zone.wilayaCodes.some((w) => ctx.filters.wilayaCodes?.includes(w))) return;
      push(`post:${id}`, {
        id: zone.holderId,
        fullName: name(zone.holderId),
        kind: zone.kind === 'AREA' ? 'area' : 'team',
        cells: r?.cells ?? blank,
        days,
        carrier: { kind: 'post', id },
      });
    };
    const addMember = (id: string | null, r: StatsRow | undefined) =>
      push(`member:${id}`, {
        id,
        fullName: name(id),
        kind: 'member',
        cells: r?.cells ?? blank,
        days: Number(val(r?.cells ?? blank, 'daysWorked')),
        carrier: { kind: 'person', id },
      });
    const sellersOf = (ids: string[]) => {
      for (const id of ids) {
        const u = byId.get(id);
        if (!u || u.deletedAt !== null || !isFieldSeller(u.role)) continue;
        const c = ref.carriers.get(id);
        if (c?.kind === 'VEHICLE') addTruck(c.id, undefined, 0);
        else addMember(id, undefined);
      }
    };
    const liveZones = ref.zones.filter((z) => z.live);
    const sellers = (ids: string[]) => (narrowed ? undefined : sellersOf(ids));

    if (subject.scope === 'team') {
      for (const r of main.sets[1]!) {
        const vid = r.keys[0] ?? null;
        if (vid !== null) addTruck(vid, r, dayOf('vehicle', vid));
      }
      for (const r of main.sets[2]!) {
        if ((r.keys[0] ?? null) === null) addMember(r.keys[1] ?? null, r);
      }
      sellers(underOf(subject.id!));
    } else if (subject.scope === 'area') {
      for (const r of main.sets[1]!) {
        const post = r.keys[0] ?? null;
        if (post !== null) addPost(post, r, dayOf('supervisorPost', post));
      }
      for (const r of main.sets[2]!) {
        const vid = r.keys[1] ?? null;
        if ((r.keys[0] ?? null) === null && vid !== null) {
          addTruck(vid, r, dayOf('supervisorPost+vehicle', null, vid));
        }
      }
      for (const r of main.sets[3]!) {
        if ((r.keys[0] ?? null) === null && (r.keys[1] ?? null) === null) {
          addMember(r.keys[2] ?? null, r);
        }
      }
      // Every city of his areas, a vacant one too.
      const mine = new Set(ctx.filters.lead?.zoneIds(ZoneKind.AREA) ?? []);
      for (const z of liveZones) {
        if (z.kind === 'CITY' && z.parentZoneId && mine.has(z.parentZoneId))
          addPost(z.id, undefined, 0);
      }
      sellers(underOf(subject.id!).filter((id) => byId.get(id)?.managerId === subject.id));
    } else if (subject.scope === 'company') {
      for (const r of main.sets[1]!) {
        const area = r.keys[0] ?? null;
        if (area !== null) addPost(area, r, dayOf('areaPost', area));
      }
      for (const r of main.sets[2]!) {
        const sup = r.keys[1] ?? null;
        if ((r.keys[0] ?? null) === null && sup !== null) {
          addPost(sup, r, dayOf('areaPost+supervisorPost', null, sup));
        }
      }
      for (const r of main.sets[3]!) {
        const vid = r.keys[2] ?? null;
        if ((r.keys[0] ?? null) === null && (r.keys[1] ?? null) === null && vid !== null) {
          addTruck(vid, r, dayOf('areaPost+supervisorPost+vehicle', null, null, vid));
        }
      }
      for (const r of main.sets[4]!) {
        if (r.keys.slice(0, 3).every((k) => (k ?? null) === null)) addMember(r.keys[3] ?? null, r);
      }
      for (const z of liveZones) {
        if (z.kind === 'AREA' || (z.kind === 'CITY' && !z.parentZoneId))
          addPost(z.id, undefined, 0);
      }
      sellers(
        live
          .filter((u) => {
            const boss = u.managerId ? byId.get(u.managerId) : undefined;
            return !(boss?.role === Role.SUPERVISOR || boss?.role === Role.AREA_MANAGER);
          })
          .map((u) => u.id),
      );
    }
    return rows;
  }

  /** The labels and holders of the trucks and posts of the rows: one query per history. */
  private async carrierLabels(rows: readonly RowSpec[], range: DayRange, lead?: LeadReach) {
    const { start, end } = algiersRange(range.from, range.to);
    const ids = (kind: 'vehicle' | 'post') =>
      rows.flatMap((r) => (r.carrier.kind === kind && r.carrier.id ? [r.carrier.id] : []));
    const [trucks, posts] = await Promise.all([
      truckFacts(this.prisma.db, ids('vehicle'), start, end),
      postFacts(this.prisma.db, ids('post'), start, end, postHistoryOf(lead)),
    ]);
    return { trucks, posts };
  }

  private carrierDto(
    r: RowSpec,
    facts: Awaited<ReturnType<ObjectivesStatsService['carrierLabels']>>,
  ): ObjectiveRowCarrierDto {
    const { kind, id } = r.carrier;
    if (kind === 'vehicle' && id) {
      const t = facts.trucks.get(id);
      return {
        kind,
        id,
        label: t?.label ?? '',
        labels: null,
        holder: t?.holder ?? null,
        holders: t?.holders ?? [],
      };
    }
    if (kind === 'post' && id) {
      const p = facts.posts.get(id);
      return {
        kind,
        id,
        label: p?.label ?? '',
        labels: p?.labels ?? null,
        holder: p?.holder ?? null,
        holders: p?.holders ?? [],
      };
    }
    return {
      kind: 'person',
      id: r.id,
      label: r.fullName,
      labels: null,
      holder: r.fullName || null,
      holders: [],
    };
  }

  // ------------------------------------------------------------------ figures

  /** `prior`: the réalisation up to the end of yesterday, what the atterrissage extrapolates. */
  private line(
    real: string,
    prior: string,
    objectif: string | null,
    decimals: number,
    days: number,
    cal: ObjectivesCalendarDto,
    estimated: boolean,
    perDayDecimals = decimals,
  ): ObjectiveLineDto {
    const realisation = fixed(real, decimals);
    const forecast = landing(prior, cal.elapsed, cal.left, decimals, real);
    return {
      objectif: objectif === null ? null : fixed(objectif, decimals),
      realisation,
      percent: objectif === null ? null : achievementPercent(real, objectif),
      perDay: perWorkedDay(real, days, perDayDecimals),
      remainingPerDay: remainingPerDay(objectif, real, cal.left, perDayDecimals),
      landing: forecast?.value ?? null,
      landingPercent:
        forecast && objectif !== null ? achievementPercent(forecast.value, objectif) : null,
      estimated,
    };
  }

  /** A truck's or post's achievement of its own target (phase 41a). */
  private carrierLine(
    carrier: TargetCarrierDto,
    real: string,
    prior: string,
    objectif: string | null,
    decimals: number,
    cal: ObjectivesCalendarDto,
  ): ObjectiveCarrierLineDto {
    const line = this.line(real, prior, objectif, decimals, 0, cal, false);
    return {
      ...carrier,
      realisation: line.realisation,
      percent: line.percent,
      landing: line.landing,
      landingPercent: line.landingPercent,
    };
  }

  private figures(
    cells: readonly StatCell[],
    o: {
      cal: ObjectivesCalendarDto;
      /** The cells of the 1st to yesterday (caisses, CA TTC and Nb BL). */
      prior: readonly StatCell[];
      days: number;
      lost: string | null;
      universe: number;
      objectifs: LineSources;
      /** The sales of the trucks and posts some objectif is on, by carrier key. */
      carried: CarriedCells;
    },
  ): ObjectiveFiguresDto {
    const nbBl = val(cells, 'nbBl');
    const done = val(cells, 'visitsDone');
    const activity: ObjectiveActivityDto = {
      nbBl,
      visitsPlanned: val(cells, 'visitsPlanned'),
      visitsDone: done,
      visitsProductive: val(cells, 'visitsSuccess'),
      visitsEstimated: (['visitsDone', 'visitsSuccess', 'daysWorked'] as const).some(
        (m) => cellOf(cells, m)?.estimated,
      ),
      successRate: successRateSvp(nbBl, done),
      productiveRate: productiveVisitsRate(val(cells, 'visitsSuccess'), done),
      coverage: coverageRate(done, val(cells, 'visitsPlanned')),
      daysWorked: String(o.days),
      memberDays: val(cells, 'daysWorked'),
      daysLost: o.lost,
      universe: String(o.universe),
      activeClients: val(cells, 'activeClients'),
      activationRate: activationRate(val(cells, 'activeClients'), o.universe),
      dropCaisses: cellOf(cells, 'dropCaisses')?.value ?? null,
      dropDa: cellOf(cells, 'dropSize')?.value ?? null,
      caisseUnknownLines: val(cells, 'caisseUnknownLines'),
    };
    // The line is the row's own sales against its objectif (one figure on every screen);
    // when that objectif is a truck or post target, `on` adds the target's own achievement:
    // that truck's or post's sales, whoever drove or held it (phase 41a).
    const on = (
      src: LineSource,
      measure: StatMeasure,
      decimals: number,
      estimated: boolean,
      perDayDecimals = decimals,
    ): ObjectiveLineDto => {
      const line = this.line(
        val(cells, measure),
        val(o.prior, measure),
        src.value,
        decimals,
        o.days,
        o.cal,
        estimated && (cellOf(cells, measure)?.estimated ?? false),
        perDayDecimals,
      );
      const c = src.on ? o.carried.get(carrierKey(src.on)) : undefined;
      if (!src.on || !c) return line;
      return {
        ...line,
        on: this.carrierLine(
          src.on,
          val(c.cells, measure),
          val(c.prior, measure),
          src.value,
          decimals,
          o.cal,
        ),
      };
    };
    return {
      ...activity,
      caisses: on(o.objectifs.caisses, 'caisses', 3, true),
      da: on(o.objectifs.da, 'caTtc', 2, false),
      factures: on(o.objectifs.factures, 'nbBl', 0, false, 2),
    };
  }

  // ------------------------------------------------------------------ targets

  /**
   * The targets of the month as a lookup. A member's own cell is what was typed for him.
   * A lead's team target is the one typed for his team; without it, the sum of what is
   * typed below him (his own cell, and for each person under him his team target when he
   * has one, else his own cell), as in phase 18. The company is its own typed line (phase
   * 40f); without one on that figure and column, the sum of the people at the top (those
   * whose manager is not a lead). Nothing typed anywhere: null.
   * With the INCENTIVES module off nothing is read: every objectif is null.
   */
  private async targetBook(
    first: string,
    live: UserRow[],
    available: boolean,
  ): Promise<TargetBook> {
    const personal = new Map<string, string>();
    const team = new Map<string, string>();
    const company = new Map<string, string>();
    // Phase 41a: the truck and post targets, by carrier key (`v<id>`, `z<id>`).
    const carried = new Map<string, string>();
    const carrierRows = new Set<string>();
    const keys = new Set<string>();
    let carriers = new Map<string, TargetCarrierDto>();
    if (available) {
      const rows = await this.prisma.db.salesTarget.findMany({
        where: { periodStart: new Date(`${first}T00:00:00.000Z`), metric: { in: GRID_METRICS } },
      });
      for (const t of rows) {
        const figure = `${t.metric}|${t.scopeKey}`;
        const value = t.targetValue.toString();
        const subject = targetSubjectKey(t);
        if (t.vehicleId || t.zoneId) {
          carried.set(`${subject}|${figure}`, value);
          carrierRows.add(subject);
        } else if (t.userId) personal.set(`${t.userId}|${figure}`, value);
        else if (t.teamManagerId) team.set(`${t.teamManagerId}|${figure}`, value);
        else company.set(figure, value);
        keys.add(t.scopeKey);
      }
      if (carrierRows.size > 0)
        carriers = await carriersOf(this.prisma.db, live, this.clock.now(), (ids) =>
          this.scope.heldPosts(ids),
        );
    }
    const lead = (role: Role) => role === Role.SUPERVISOR || role === Role.AREA_MANAGER;
    const byId = new Map(live.map((u) => [u.id, u] as const));
    const kids = new Map<string, UserRow[]>();
    for (const u of live) {
      if (u.managerId) kids.set(u.managerId, [...(kids.get(u.managerId) ?? []), u]);
    }
    const sum = (parts: (string | null)[]): string | null => {
      const real = parts.filter((p): p is string => p !== null);
      return real.length === 0 ? null : real.reduce((a, b) => money(a).plus(b).toString());
    };
    /** A line's truck or post, when it holds a target this month (the precedence rule). */
    const onOf = (id: string, kind: 'VEHICLE' | 'ZONE'): TargetCarrierDto | null => {
      const on = carriers.get(id);
      return on && on.kind === kind && carrierRows.has(carrierKey(on)) ? on : null;
    };
    type Source = { value: string | null; on: TargetCarrierDto | null };
    const memberSource = (id: string, metric: string, key: string): Source => {
      const on = onOf(id, 'VEHICLE');
      const pick = lineTarget(
        on ? carried.get(`${carrierKey(on)}|${metric}|${key}`) : undefined,
        personal.get(`${id}|${metric}|${key}`),
      );
      return { value: pick.value, on: pick.from === 'carrier' ? on : null };
    };
    const memo = new Map<string, Source>();
    const effective = (id: string, metric: string, key: string): Source => {
      const memoKey = `${id}|${metric}|${key}`;
      if (memo.has(memoKey)) return memo.get(memoKey)!;
      const on = onOf(id, 'ZONE');
      const own = lineTarget(
        on ? carried.get(`${carrierKey(on)}|${metric}|${key}`) : undefined,
        team.get(memoKey),
      );
      let out: Source;
      if (own.value !== null) out = { value: own.value, on: own.from === 'carrier' ? on : null };
      else {
        out = {
          value: sum([
            personal.get(memoKey) ?? null,
            ...(kids.get(id) ?? []).map((c) =>
              lead(c.role)
                ? effective(c.id, metric, key).value
                : memberSource(c.id, metric, key).value,
            ),
          ]),
          on: null,
        };
      }
      memo.set(memoKey, out);
      return out;
    };
    const tops = live.filter((u) => {
      const boss = u.managerId ? byId.get(u.managerId) : undefined;
      return !boss || !lead(boss.role);
    });
    const source = (
      kind: 'member' | 'lead' | 'company',
      id: string | null,
      metric: string,
      key: string,
    ): Source => {
      if (!available) return { value: null, on: null };
      if (kind === 'member') return memberSource(id!, metric, key);
      if (kind === 'lead') return effective(id!, metric, key);
      const typed = company.get(`${metric}|${key}`);
      if (typed !== undefined) return { value: typed, on: null };
      return {
        value: sum(
          tops.map((u) =>
            lead(u.role)
              ? effective(u.id, metric, key).value
              : memberSource(u.id, metric, key).value,
          ),
        ),
        on: null,
      };
    };
    return {
      of: (kind, id, metric, key) => source(kind, id, metric, key).value,
      source,
      carrierSource: (on, personId, metric, key) => {
        if (!available) return { value: null, on: null };
        const own = carried.get(`${carrierKey(on)}|${metric}|${key}`);
        const person =
          personId === null
            ? undefined
            : on.kind === 'VEHICLE'
              ? personal.get(`${personId}|${metric}|${key}`)
              : (effective(personId, metric, key).value ?? undefined);
        const pick = lineTarget(own, person);
        return { value: pick.value, on: pick.from === 'carrier' ? on : null };
      },
      carrierOf: (kind, id) =>
        !available || id === null || kind === 'company'
          ? null
          : onOf(id, kind === 'member' ? 'VEHICLE' : 'ZONE'),
      keys: () => [...keys],
    };
  }

  // ------------------------------------------------------------------ universe

  /**
   * Univers clients, by what the figure is about. A member: the live clients on the stops
   * of his routes (his own, and those of the trucks he drove in the month). A team or an
   * area: the live clients of the communes of its zones (the zones the lead answers for and
   * where his people are assigned). The company: every live client. `scope` is the total.
   * Only the subjects of the answer (its rows and its scope) are counted, in parallel: a
   * member is a live vendeur or pré-vendeur, a team a live supervisor, an area a live chef
   * de zone; anyone else has no universe (0).
   */
  private async universes(
    subject: { scope: ObjectiveScope; id: string | null },
    rows: { kind: RowSpec['kind']; id: string | null }[],
    byId: Map<string, UserRow>,
    underOf: (id: string) => string[],
    range: DayRange,
  ): Promise<Map<string, number>> {
    const db = this.prisma.db;
    const liveClients = { deletedAt: null, active: true };
    const counts = (kind: RowSpec['kind'], id: string): boolean => {
      const u = byId.get(id);
      if (!u || u.deletedAt !== null) return false;
      if (kind === 'member') return isFieldSeller(u.role);
      return u.role === (kind === 'team' ? Role.SUPERVISOR : Role.AREA_MANAGER);
    };
    const wanted = new Map<string, { kind: RowSpec['kind']; id: string }>();
    const want = (kind: RowSpec['kind'], id: string | null) => {
      if (id !== null && counts(kind, id)) wanted.set(`${kind}:${id}`, { kind, id });
    };
    for (const r of rows) want(r.kind, r.id);
    if (subject.scope !== 'company') want(subject.scope, subject.id);
    const all = [...wanted.values()];
    const leads = all.filter((x) => x.kind !== 'member');

    const [memberCounts, leadCounts, company] = await Promise.all([
      this.routeUniverses(
        all.filter((x) => x.kind === 'member').map((x) => x.id),
        range,
      ),
      this.zoneUniverses(leads.map((x) => ({ id: x.id, people: [x.id, ...underOf(x.id)] }))),
      subject.scope === 'company' ? db.client.count({ where: liveClients }) : null,
    ]);
    const out = new Map<string, number>();
    for (const x of all) {
      if (x.kind === 'member') out.set(`member:${x.id}`, memberCounts.get(x.id) ?? 0);
    }
    for (const x of leads) out.set(`${x.kind}:${x.id}`, leadCounts.get(x.id) ?? 0);
    out.set(
      'scope',
      company ?? (subject.id ? (out.get(`${subject.scope}:${subject.id}`) ?? 0) : 0),
    );
    return out;
  }

  /** Per lead, the live clients in the communes of his zones: all the leads in one go. */
  private async zoneUniverses(
    leads: { id: string; people: string[] }[],
  ): Promise<Map<string, number>> {
    const db = this.prisma.db;
    const covered = await coveredCommunes(db, leads);
    const codes = [...new Set([...covered.values()].flat())];
    if (codes.length === 0) return new Map();
    const rows = await db.client.groupBy({
      by: ['communeCode'],
      where: { deletedAt: null, active: true, communeCode: { in: codes } },
      _count: { _all: true },
    });
    const perCommune = new Map(rows.map((r) => [r.communeCode, r._count._all]));
    return new Map(
      [...covered].map(([id, own]) => [id, own.reduce((n, c) => n + (perCommune.get(c) ?? 0), 0)]),
    );
  }

  /** Per user, the distinct live clients on the stops of his routes. */
  private async routeUniverses(userIds: string[], range: DayRange): Promise<Map<string, number>> {
    if (userIds.length === 0) return new Map();
    const tenantId = tenantContext.requireTenantId();
    const start = new Date(`${range.from}T00:00:00.000Z`);
    const end = new Date(`${addDays(range.to, 1)}T00:00:00.000Z`);
    const rows = await this.prisma.db.$queryRaw<{ userId: string; n: number }[]>`
      SELECT d."userId", COUNT(DISTINCT rs."clientId")::int AS n
      FROM (
        SELECT r.id AS "routeId", r."sellerId" AS "userId"
        FROM routes r
        WHERE r."tenantId" = ${tenantId}::uuid AND r."deletedAt" IS NULL AND r.active
          AND r."sellerId" = ANY(${userIds}::uuid[])
        UNION
        SELECT r.id, a."userId"
        FROM routes r
        JOIN (${this.vehicles.driverIntervalsSql()}) a ON a."vehicleId" = r."vehicleId"
          AND a."fromAt" < ${end} AND (a."toAt" IS NULL OR a."toAt" > ${start})
        WHERE r."tenantId" = ${tenantId}::uuid AND r."deletedAt" IS NULL AND r.active
          AND a."userId" = ANY(${userIds}::uuid[])
      ) d
      JOIN route_stops rs ON rs."routeId" = d."routeId"
      JOIN clients c ON c.id = rs."clientId" AND c."deletedAt" IS NULL AND c.active
      GROUP BY d."userId"`;
    return new Map(rows.map((r) => [r.userId, r.n]));
  }

  // ------------------------------------------------------------------ products, families, canals

  private async itemLabels(
    items: StatsRunResult,
    canals: StatsRunResult | null,
    book: TargetBook,
  ): Promise<{
    products: Map<string, { label: string; categoryId: string | null }>;
    categories: Map<string, { name: string; parentId: string | null }>;
    segments: Map<string, string>;
  }> {
    const db = this.prisma.db;
    const productIds = new Set<string>();
    const keyOf = (k: string | null) => (k ? k : null);
    for (const set of [items.sets[0]!, canals?.sets[1] ?? []]) {
      for (const r of set) {
        const id = keyOf(r.keys[r.keys.length - 1] ?? null);
        if (id) productIds.add(id);
      }
    }
    for (const key of book.keys()) if (/^p:[0-9a-f-]{36}$/.test(key)) productIds.add(key.slice(2));
    const [products, categories, segments] = await Promise.all([
      db.product.findMany({
        where: { id: { in: [...productIds] } },
        select: { id: true, reference: true, designation: true, categoryId: true },
      }),
      db.category.findMany({ select: { id: true, name: true, parentId: true } }),
      db.clientSegment.findMany({ select: { id: true, name: true } }),
    ]);
    return {
      products: new Map(
        products.map((p) => [
          p.id,
          { label: `${p.reference} · ${p.designation}`, categoryId: p.categoryId },
        ]),
      ),
      categories: new Map(categories.map((c) => [c.id, { name: c.name, parentId: c.parentId }])),
      segments: new Map(segments.map((s) => [s.id, s.name])),
    };
  }

  private itemRows(
    ctx: ObjectivesContext,
    { items, prior: priorItems, carrier }: ItemRuns,
    { totalCells, daysOfScope: days }: ObjectivesPeople,
    labels: Awaited<ReturnType<ObjectivesStatsService['itemLabels']>>,
  ): { products: ObjectiveItemRowDto[]; families: ObjectiveItemRowDto[] } {
    const { cal, book, scopeKind: kind } = ctx;
    const subjectId = ctx.subject.id;
    const totalCaisses = val(totalCells, 'caisses');
    const totalDa = val(totalCells, 'caTtc');
    const cellsByKey = (set: StatsRow[]) =>
      new Map(set.filter((r) => r.keys[0] !== null).map((r) => [r.keys[0]!, r.cells] as const));
    const prior = (set: number) =>
      priorItems ? cellsByKey(priorItems.sets[set]!) : new Map<string, StatCell[]>();
    const priorProducts = prior(0);
    const priorFamilies = prior(1);
    const priorSubs = prior(2);
    // The truck's or post's own figures per item (phase 41a), by set (product, family, sub).
    const carried = [0, 1, 2].map((set) => ({
      cells: carrier ? cellsByKey(carrier.items.sets[set]!) : new Map<string, StatCell[]>(),
      prior: carrier?.prior ? cellsByKey(carrier.prior.sets[set]!) : new Map<string, StatCell[]>(),
    }));
    const make = (
      key: string,
      scopeKey: string,
      cells: StatCell[] | undefined,
      before: StatCell[] | undefined,
      label: string | null,
      familyId: string | null,
      isSubFamily: boolean,
      withFormat: boolean,
      set: 0 | 1 | 2,
    ): ObjectiveItemRowDto => {
      const caisses = cells ? val(cells, 'caisses') : '0';
      const da = cells ? val(cells, 'caTtc') : '0';
      const itemLine = (metric: string, measure: StatMeasure, decimals: number, est: boolean) => {
        const src = book.source(kind, subjectId, metric, scopeKey);
        const line = this.line(
          cells ? val(cells, measure) : '0',
          before ? val(before, measure) : '0',
          src.value,
          decimals,
          days,
          cal,
          est && cells ? (cellOf(cells, measure)?.estimated ?? false) : false,
        );
        if (!src.on || !carrier) return line;
        const c = carried[set]!.cells.get(key);
        const p = carried[set]!.prior.get(key);
        return {
          ...line,
          on: this.carrierLine(
            src.on,
            c ? val(c, measure) : '0',
            p ? val(p, measure) : '0',
            src.value,
            decimals,
            cal,
          ),
        };
      };
      return {
        id: key,
        label,
        familyId,
        isSubFamily,
        caisses: itemLine(CAISSES, 'caisses', 3, true),
        da: itemLine(CA_TTC, 'caTtc', 2, false),
        perFormat: withFormat ? perFormat(caisses, days) : null,
        weightCaisses: shareOf(caisses, totalCaisses),
        weightDa: shareOf(da, totalDa),
      };
    };
    const sold = cellsByKey(items.sets[0]!);
    const productIds = new Set([
      ...sold.keys(),
      ...book
        .keys()
        .filter((k) => /^p:[0-9a-f-]{36}$/.test(k))
        .map((k) => k.slice(2)),
    ]);
    const familyOf = (productId: string): string | null => {
      const c = labels.products.get(productId)?.categoryId;
      if (!c) return null;
      return labels.categories.get(c)?.parentId ?? c;
    };
    const products = [...productIds]
      .map((id) =>
        make(
          id,
          `p:${id}`,
          sold.get(id),
          priorProducts.get(id),
          labels.products.get(id)?.label ?? null,
          familyOf(id),
          false,
          true,
          0,
        ),
      )
      .filter((r) => r.caisses.objectif !== null || r.da.objectif !== null || sold.has(r.id!));
    const families = cellsByKey(items.sets[1]!);
    const subs = cellsByKey(items.sets[2]!);
    const categoryKeys = new Set([
      ...families.keys(),
      ...subs.keys(),
      ...book
        .keys()
        .filter((k) => /^c:[0-9a-f-]{36}$/.test(k))
        .map((k) => k.slice(2)),
    ]);
    const familyRows = [...categoryKeys].map((id) => {
      const info = labels.categories.get(id);
      const parentId = info?.parentId ?? null;
      const sub = parentId !== null;
      return make(
        id,
        `c:${id}`,
        sub ? subs.get(id) : families.get(id),
        sub ? priorSubs.get(id) : priorFamilies.get(id),
        info?.name ?? null,
        parentId ?? id,
        sub,
        false,
        sub ? 2 : 1,
      );
    });
    const byLabel = (a: ObjectiveItemRowDto, b: ObjectiveItemRowDto) =>
      (a.label ?? '').localeCompare(b.label ?? '');
    return {
      products: products.sort(byLabel),
      families: familyRows
        .filter(
          (r) =>
            r.caisses.objectif !== null ||
            r.da.objectif !== null ||
            Number(r.da.realisation) !== 0 ||
            Number(r.caisses.realisation) !== 0,
        )
        .sort(byLabel),
    };
  }

  private canalRows(
    canals: StatsRunResult,
    totalCells: readonly StatCell[],
    labels: Awaited<ReturnType<ObjectivesStatsService['itemLabels']>>,
  ): ObjectiveCanalRowDto[] {
    const totalCaisses = val(totalCells, 'caisses');
    const totalDa = val(totalCells, 'caTtc');
    const perProduct = canals.sets[1]!;
    return canals.sets[0]!.map((r): ObjectiveCanalRowDto => {
      const id = r.keys[0] ?? null;
      const caisses = val(r.cells, 'caisses');
      const da = val(r.cells, 'caTtc');
      const nbBl = val(r.cells, 'nbBl');
      return {
        id,
        label: id ? (labels.segments.get(id) ?? null) : null,
        caisses,
        da,
        nbBl,
        weightCaisses: shareOf(caisses, totalCaisses),
        weightDa: shareOf(da, totalDa),
        dropCaisses: perWorkedDay(caisses, nbBl, 2),
        dropDa: perWorkedDay(da, nbBl, 2),
        dropByProduct: perProduct
          .filter((p) => (p.keys[0] ?? null) === id && p.keys[1] !== null)
          .map((p) => ({
            productId: p.keys[1]!,
            label: labels.products.get(p.keys[1]!)?.label ?? null,
            caisses: val(p.cells, 'caisses'),
            da: val(p.cells, 'caTtc'),
            dropCaisses: perWorkedDay(val(p.cells, 'caisses'), nbBl, 2),
          }))
          .sort((a, b) => (a.label ?? '').localeCompare(b.label ?? '')),
      };
    }).sort((a, b) => Number(b.caisses) - Number(a.caisses));
  }

  // ------------------------------------------------------------------ comparisons

  private async comparisons(
    period: string,
    range: DayRange,
    today: string,
    current: readonly StatCell[],
    run: (
      measures: readonly StatMeasure[],
      sets: EngineDimension[][],
      span?: DayRange,
    ) => Promise<StatsRunResult>,
  ): Promise<ObjectivesDto['comparisons']> {
    const pair = (cells: readonly StatCell[]): ObjectiveComparisonDto => ({
      caisses: fixed(val(cells, 'caisses'), 3),
      da: fixed(val(cells, 'caTtc'), 2),
      estimated: cellOf(cells, 'caisses')?.estimated ?? false,
    });
    const zero: ObjectiveComparisonDto = { caisses: '0.000', da: '0.00', estimated: false };
    const MEASURES: StatMeasure[] = ['caisses', 'caTtc'];

    // Month to date against the same days of last month.
    const dayCount =
      today < range.from ? 0 : Number((today < range.to ? today : range.to).slice(8, 10));
    const before = sameDaysOfLastMonth(range.from, today);
    const previous = before ? pair((await run(MEASURES, [[]], before)).sets[0]![0]!.cells) : zero;

    // The monthly average of last year's October to December.
    const year = Number(period.slice(0, 4)) - 1;
    const q4 = (await run(MEASURES, [[]], { from: `${year}-10-01`, to: `${year}-12-31` }))
      .sets[0]![0]!.cells;
    const average = (m: StatMeasure, decimals: number) =>
      money(val(q4, m)).div(3).toFixed(decimals);

    // 12 monthly totals, the month asked last.
    const months: string[] = [range.from];
    for (let i = 0; i < 11; i++) months.unshift(previousMonthStart(months[0]!));
    const trendRun = await run(MEASURES, [['month']], {
      from: months[0]!,
      to: range.to,
    });
    const byMonth = new Map(trendRun.sets[0]!.map((r) => [r.keys[0] ?? '', r.cells] as const));
    return {
      monthToDate: { days: dayCount, current: dayCount > 0 ? pair(current) : zero, previous },
      lastYearQ4Average: {
        caisses: average('caisses', 3),
        da: average('caTtc', 2),
        estimated: cellOf(q4, 'caisses')?.estimated ?? false,
      },
      trend: months.map((m) => {
        const cells = byMonth.get(m);
        const p = cells ? pair(cells) : zero;
        return { month: m.slice(0, 7), caisses: p.caisses, da: p.da, estimated: p.estimated };
      }),
    };
  }
}
