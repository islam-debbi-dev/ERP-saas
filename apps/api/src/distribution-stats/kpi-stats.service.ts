import { Injectable } from '@nestjs/common';
import {
  postLabels,
  type StatFilterKey,
  type StatHolderDto,
  type TargetCarrierDto,
  achievementPercent,
  activationRate,
  type AreaHomeDto,
  communeLevel,
  coverageRate,
  type DayRange,
  ErrorCode,
  HOME_TOP_PRODUCTS,
  type HomeCommuneDto,
  type HomeMemberDto,
  type HomePersonDto,
  type HomeProductDto,
  type HomeTargetBasis,
  type HomeTargetDto,
  IncentiveMetric,
  isCompanyWorkingDay,
  KPI_BREAKDOWNS,
  KPI_MEASURES,
  type KpiBreakdown,
  type KpiBreakdownDto,
  type KpiCardDto,
  type KpiDayDto,
  type KpiMeasure,
  type KpiPageDto,
  type KpiQuery,
  kpiState,
  kpiTrend,
  money,
  type ObjectiveFiguresDto,
  type ObjectiveLineDto,
  type ObjectiveMemberRowDto,
  objectiveLine,
  Permission,
  Role,
  sameDaysOfLastMonth,
  shareOf,
  STAT_MEASURES,
  STAT_TOP_ROWS,
  statBuckets,
  type StatCell,
  type StatMeasure,
  type StatMeasureDef,
  type StatsHomeDto,
  type StatsMemberDto,
  type TeamHomeDto,
} from '@erp/shared';
import { communeByCode } from '@erp/shared/communes';
import { type CurrentUserInfo } from '../auth/auth.types';
import { can } from '../auth/permissions';
import { ClientsService } from '../clients/clients.service';
import { ClockService } from '../clock/clock.service';
import { carriersOf } from '../incentives/target-carriers';
import { algiersRange } from '../common/algiers';
import { postFacts, truckFacts } from './stats-holders';
import { AppException } from '../common/app-exception';
import { tenantContext } from '../common/tenant-context';
import { PrismaService } from '../prisma/prisma.service';
import { ScopeService } from '../sales-force/scope.service';
import { OrdersService } from '../tournees/orders.service';
import {
  type ObjectivesContext,
  type ObjectivesPeople,
  ObjectivesStatsService,
} from './objectives-stats.service';
import { type EngineDimension } from './registry';
import { dimensionLink, kpiLink, measureLink, memberLink, salesLink } from './stats-links';
import { statLabels } from './stats-labels';
import { activeFilters, StatsQueryService, type StatsRow } from './stats-query.service';

const CARD_MEASURES: readonly StatMeasure[] = KPI_MEASURES;
/** Decimals of a cumulative or an objective point, by measure. */
const DECIMALS: Record<KpiMeasure, number> = {
  caTtc: 2,
  caisses: 3,
  nbBl: 0,
  visitsDone: 0,
  activeClients: 0,
};
const isProductSplit = (d: KpiBreakdown) => d === 'product' || d === 'category';
const cellOf = (cells: readonly StatCell[], m: StatMeasure) => cells.find((c) => c.measure === m);
const val = (cells: readonly StatCell[], m: StatMeasure) => cellOf(cells, m)?.value ?? '0';
const positive = (v: string | null): v is string => v !== null && money(v).gt(0);

/** Réalisation / objectif on exact decimals, to sort; null without a percent. */
const ratio = (t: { objectif: string | null; realisation: string | null }) =>
  positive(t.objectif) ? money(t.realisation ?? '0').div(t.objectif) : null;

/** By ratio (1 = ascending, -1 = descending), those without one last, then by name. */
function byRatio<T>(
  way: 1 | -1,
  of: (x: T) => ReturnType<typeof ratio>,
  name: (x: T) => string,
): (a: T, b: T) => number {
  return (a, b) => {
    const [x, y] = [of(a), of(b)];
    if (x && y) return way * x.comparedTo(y) || name(a).localeCompare(name(b));
    if (x || y) return x ? -1 : 1;
    return name(a).localeCompare(name(b));
  };
}

/**
 * The KPI cards, the KPI page, the homes of the team leads and the member page (phase 40f).
 * No figure is defined here: the réalisations, objectifs and prévisions are those of
 * `ObjectivesStatsService` (so of `/stats/objectives`), the splits and days are runs of the
 * phase 37 engine on the same scope. Reads only.
 */
/** What a truck or post row of a KPI split says about who holds it. */
interface HolderFacts {
  holder: string | null;
  holders: StatHolderDto[];
  labels?: { ar: string; fr: string; en: string };
}

/** The row fields of `HolderFacts`: the open holding only (`to` null), no history. */
function holderFields(f: HolderFacts | undefined) {
  return {
    holder: f?.holder ?? null,
    holders: (f?.holders ?? []).filter((h) => h.to === null),
    ...(f?.labels ? { labels: f.labels } : {}),
  };
}

@Injectable()
export class KpiStatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly objectives: ObjectivesStatsService,
    private readonly engine: StatsQueryService,
    private readonly scope: ScopeService,
    private readonly orders: OrdersService,
    private readonly clients: ClientsService,
    private readonly clock: ClockService,
  ) {}

  // ------------------------------------------------------------------ the KPI page

  async page(measure: KpiMeasure, query: KpiQuery, user: CurrentUserInfo): Promise<KpiPageDto> {
    const subject = await this.scope.objectivesSubject(user, query.scope, query.id);
    const ctx = await this.objectives.context(subject, query.period, {
      by: query.by,
      wilayaCodes: query.wilayaCodes,
    });
    const [people, previous, days, splits, lists] = await Promise.all([
      this.objectives.people(ctx),
      this.previousCells(ctx),
      this.days(measure, ctx),
      this.splits(measure, ctx),
      this.sameLists(ctx, user),
    ]);
    const link = lists.scope(measure, people.totalCells);
    const card = this.card(measure, people, previous, link);
    const line = objectiveLine(
      card.objectif,
      days.map((d) => d.day),
      (d) => isCompanyWorkingDay(d, ctx.rules),
      measure === 'nbBl' ? 2 : DECIMALS[measure],
    );
    const breakdowns: KpiBreakdownDto[] = [];
    for (const dimension of KPI_BREAKDOWNS) {
      breakdowns.push(
        await this.breakdown(
          measure,
          dimension,
          splits.get(dimension),
          card.value,
          ctx.range,
          (key, cells) => lists.row(measure, dimension, key, cells),
        ),
      );
    }
    return {
      period: query.period,
      scope: subject.scope,
      subject: this.objectives.subjectRef(ctx),
      calendar: ctx.cal,
      targetsAvailable: ctx.targetsAvailable,
      card,
      additive: measure !== 'activeClients',
      days: days.map((d, i) => ({ ...d, objectif: line?.[i] ?? null })),
      breakdowns,
    };
  }

  /** Each day of the month: the figure alone, and since the 1st. */
  private async days(measure: KpiMeasure, ctx: ObjectivesContext): Promise<KpiDayDto[]> {
    const byKey = async (key: 'day' | 'clientFirstDay') =>
      new Map(
        (await ctx.run([measure], [[key]])).sets[0]!.map((r) => [r.keys[0], val(r.cells, measure)]),
      );
    const [values, entering] = await Promise.all([
      byKey('day'),
      // A client counts once since the 1st: he enters the line on his first day.
      measure === 'activeClients' ? byKey('clientFirstDay') : null,
    ]);
    let total = money(0);
    return statBuckets(ctx.range, 'day').map(({ bucket: day }) => {
      const worked = isCompanyWorkingDay(day, ctx.rules);
      if (day > ctx.today) return { day, worked, value: null, cumulative: null, objectif: null };
      const value = money(values.get(day) ?? '0');
      total = total.plus(entering ? (entering.get(day) ?? '0') : value);
      const decimals = DECIMALS[measure];
      return {
        day,
        worked,
        value: value.toFixed(decimals),
        cumulative: total.toFixed(decimals),
        objectif: null,
      };
    });
  }

  /** The rows of each breakdown the measure can serve. */
  private async splits(
    measure: KpiMeasure,
    ctx: ObjectivesContext,
  ): Promise<Map<KpiBreakdown, StatsRow[]>> {
    // A lead's scope (`lead`) is a team filter like `supervisorIds` for what a figure can follow.
    const filters: StatFilterKey[] = [
      ...activeFilters(ctx.filters),
      ...(ctx.filters.lead ? (['supervisorIds'] as const) : []),
    ];
    const served = KPI_BREAKDOWNS.filter((d) => this.engine.canApply(measure, [d], filters));
    // By product the CA is read per line: not in the same run as the others.
    const groups = [
      served.filter((d) => !isProductSplit(d)),
      served.filter((d) => isProductSplit(d)),
    ].filter((g) => g.length > 0);
    const out = new Map<KpiBreakdown, StatsRow[]>();
    await Promise.all(
      groups.map(async (group) => {
        // The CA and the Nb BL tell whether the list behind a row shows the same documents.
        const measures: StatMeasure[] =
          measure === 'visitsDone' ? [measure] : [...new Set([measure, 'caTtc', 'nbBl'] as const)];
        const result = await ctx.run(
          measures,
          group.map((d): EngineDimension[] => [d]),
        );
        group.forEach((d, i) => out.set(d, result.sets[i]!));
      }),
    );
    return out;
  }

  private async breakdown(
    measure: KpiMeasure,
    dimension: KpiBreakdown,
    rows: StatsRow[] | undefined,
    total: string,
    range: DayRange,
    linkOf: (key: string | null, cells: readonly StatCell[]) => string | null,
  ): Promise<KpiBreakdownDto> {
    // A BL may carry two products: it counts in each. A client may have two sellers.
    const additive =
      rows !== undefined &&
      measure !== 'activeClients' &&
      !(measure === 'nbBl' && isProductSplit(dimension));
    if (!rows) {
      return { dimension, available: false, additive, rows: [], others: null };
    }
    const value = (r: StatsRow) => val(r.cells, measure);
    const ranked = rows
      .filter((r) => !money(value(r)).isZero())
      .sort(
        (a, b) =>
          money(value(b)).comparedTo(money(value(a))) ||
          (a.keys[0] ?? '').localeCompare(b.keys[0] ?? ''),
      );
    const top = ranked.slice(0, STAT_TOP_ROWS);
    const rest = ranked.slice(STAT_TOP_ROWS);
    const labels = await statLabels(
      this.prisma.db,
      dimension,
      top.map((r) => r.keys[0] ?? null),
    );
    // A truck or a post row names who drives or holds it (the page's own two queries).
    const holders = await this.holdersOf(
      dimension,
      top.flatMap((r) => (r.keys[0] ? [r.keys[0]] : [])),
      range,
    );
    return {
      dimension,
      available: true,
      additive,
      rows: top.map((r) => {
        const key = r.keys[0] ?? null;
        return {
          key,
          label: key === null ? null : (labels.get(key) ?? null),
          ...(holders && key !== null ? holderFields(holders.get(key)) : {}),
          value: value(r),
          share: additive ? shareOf(value(r), total) : null,
          estimated: cellOf(r.cells, measure)?.estimated ?? false,
          link: linkOf(key, r.cells),
        };
      }),
      others: rest.length
        ? {
            count: rest.length,
            value: additive
              ? rest.reduce((sum, r) => sum.plus(value(r)), money(0)).toFixed(DECIMALS[measure])
              : null,
          }
        : null,
    };
  }

  /**
   * The holder now of each truck or post of a split, and for a post its label in the three
   * languages; null for any other split. `holders` is the open holding only, which gives the
   * web its "depuis le ..." without a second reading of the history.
   */
  private async holdersOf(
    dimension: KpiBreakdown,
    ids: string[],
    range: DayRange,
  ): Promise<Map<string, HolderFacts> | null> {
    const { start, end } = algiersRange(range.from, range.to);
    const db = this.prisma.db;
    if (dimension === 'vehicle') {
      // The history is read for these rows only (the first rows of one split); `holderFields`
      // keeps the open holding, whose holder the row names already.
      const trucks = await truckFacts(db, ids, start, end, () => true);
      return new Map([...trucks].map(([id, f]) => [id, { holder: f.holder, holders: f.holders }]));
    }
    if (dimension === 'supervisorPost' || dimension === 'areaPost') {
      const posts = await postFacts(db, ids, start, end, () => true);
      return new Map(
        [...posts].map(([id, f]) => [
          id,
          { holder: f.holder, holders: f.holders, labels: f.labels },
        ]),
      );
    }
    return null;
  }

  /**
   * The drill-down of the KPI page: a list is only opened when it shows the same documents as
   * the figure. The sales list knows the seller and the team of today, within the dépôts the
   * caller works in; the figures read the team frozen on the sale, in every dépôt. Where the
   * two differ (a move in the month, a dépôt he has no access to) the link is null.
   */
  private async sameLists(ctx: ObjectivesContext, user: CurrentUserInfo) {
    const { subject, range } = ctx;
    const company = subject.scope === 'company';
    const { warehouseIds, defaultWarehouseId } = await this.scope.warehouses(user);
    const everything = company && warehouseIds === null;
    const tree = !subject.id
      ? undefined
      : subject.scope === 'member'
        ? [subject.id]
        : await this.scope.teamIds(subject.id);
    const listed = everything
      ? null
      : await ctx.run(['caTtc', 'nbBl'], [[], ['member']], range, tree ? { memberIds: tree } : {}, {
          warehouseIds,
          defaultWarehouseId,
        });
    const ofMember = new Map(listed?.sets[1]!.map((r) => [r.keys[0] ?? null, r.cells]) ?? []);
    const same = (a: readonly StatCell[], b: readonly StatCell[] | undefined) =>
      everything ||
      (b !== undefined &&
        (['caTtc', 'nbBl'] as const).every((m) => money(val(a, m)).eq(money(val(b, m)))));
    return {
      scope: (measure: KpiMeasure, cells: readonly StatCell[]): string | null => {
        // No list of the visits of one team or member yet.
        if (measure === 'visitsDone') return everything ? measureLink(measure, range, {}) : null;
        if (!same(cells, listed?.sets[0]![0]?.cells)) return null;
        if (company) return salesLink(range);
        return salesLink(
          range,
          subject.scope === 'member' ? { sellerId: subject.id! } : { teamOf: subject.id! },
        );
      },
      row: (
        measure: KpiMeasure,
        dimension: KpiBreakdown,
        key: string | null,
        cells: readonly StatCell[],
      ): string | null => {
        if (key === null || measure === 'visitsDone') return null;
        // The statistics views have no team filter by link: only the company's rows open them.
        if (dimension !== 'member') return everything ? dimensionLink(dimension, key, range) : null;
        return same(cells, ofMember.get(key)) ? salesLink(range, { sellerId: key }) : null;
      },
    };
  }

  // ------------------------------------------------------------------ the cards

  /** The figures of the cards over the same days of last month; null for a month to come. */
  private async previousCells(ctx: ObjectivesContext): Promise<readonly StatCell[] | null> {
    const before = sameDaysOfLastMonth(ctx.range.from, ctx.today);
    return before ? (await ctx.run(CARD_MEASURES, [[]], before)).sets[0]![0]!.cells : null;
  }

  private card(
    measure: KpiMeasure,
    people: ObjectivesPeople,
    previous: readonly StatCell[] | null,
    link: string | null,
  ): KpiCardDto {
    const { totals, totalCells } = people;
    const cell = cellOf(totalCells, measure)!;
    const value = cell.value ?? '0';
    const def: StatMeasureDef = STAT_MEASURES[measure];
    const before = previous ? cellOf(previous, measure) : undefined;
    const base = {
      measure,
      unit: def.unit,
      value,
      estimated: cell.estimated,
      trend: before
        ? { ...kpiTrend(value, before.value ?? '0'), estimated: before.estimated }
        : null,
      link,
    };
    const none = { objectif: null, landing: null, landingPercent: null, state: null };
    if (measure === 'visitsDone') {
      return {
        ...base,
        ...none,
        outOf: { kind: 'planned', value: totals.visitsPlanned },
        percent: coverageRate(value, totals.visitsPlanned),
      };
    }
    if (measure === 'activeClients') {
      return {
        ...base,
        ...none,
        outOf: { kind: 'universe', value: totals.universe },
        percent: activationRate(value, totals.universe),
      };
    }
    const line = { caTtc: totals.da, caisses: totals.caisses, nbBl: totals.factures }[measure];
    return {
      ...base,
      objectif: line.objectif,
      outOf: null,
      percent: line.percent,
      landing: line.landing,
      landingPercent: line.landingPercent,
      state: kpiState(line.landing, line.objectif),
    };
  }

  private strip(
    ctx: ObjectivesContext,
    people: ObjectivesPeople,
    previous: readonly StatCell[] | null,
  ): KpiCardDto[] {
    return KPI_MEASURES.map((m) =>
      this.card(m, people, previous, kpiLink(m, ctx.cal.period, ctx.subject)),
    );
  }

  // ------------------------------------------------------------------ the homes

  async home(
    period: string,
    user: CurrentUserInfo,
    opts: { by?: 'carrier' | 'person'; wilayaCodes?: number[] } = {},
  ): Promise<StatsHomeDto> {
    if (user.role !== Role.SUPERVISOR && user.role !== Role.AREA_MANAGER) {
      throw new AppException(ErrorCode.FORBIDDEN, 'This home is for the team leads');
    }
    const subject = await this.scope.objectivesSubject(user, undefined, undefined);
    const ctx = await this.objectives.context(subject, period, opts);
    const [people, previous] = await Promise.all([
      this.objectives.people(ctx),
      this.previousCells(ctx),
    ]);
    const base = {
      period,
      wilayaCodes: await this.scope.wilayasOf(user),
      subject: this.objectives.subjectRef(ctx),
      calendar: ctx.cal,
      targetsAvailable: ctx.targetsAvailable,
      strip: this.strip(ctx, people, previous),
    };
    return subject.scope === 'team'
      ? { ...base, kind: 'team', ...(await this.teamHome(ctx, people, user)) }
      : { ...base, kind: 'area', ...(await this.areaHome(ctx, people, user)) };
  }

  private async teamHome(
    ctx: ObjectivesContext,
    people: ObjectivesPeople,
    user: CurrentUserInfo,
  ): Promise<Pick<TeamHomeDto, 'members' | 'counters'>> {
    const [withProducts, counters, reach] = await Promise.all([
      this.withProducts(ctx),
      this.counters(user),
      this.scope.objectivesReach(user),
    ]);
    return {
      members: people.members
        .map((m) => withProducts(this.person(ctx, reach, m)))
        .sort(
          byRatio(
            1,
            (m) => ratio(m.target),
            (m) => m.fullName,
          ),
        ),
      counters,
    };
  }

  private async counters(user: CurrentUserInfo): Promise<TeamHomeDto['counters']> {
    const [orders, clients] = await Promise.all([
      (await this.scope.tourneesOn(user.tenantId)) ? this.orders.toAssign(user) : undefined,
      can(user, Permission.CLIENTS_VIEW)
        ? this.clients.withoutCommune({ limit: 1 }, user)
        : undefined,
    ]);
    return {
      ordersToAssign:
        orders === undefined ? null : { count: orders?.count ?? 0, link: '/commandes?aAssigner=1' },
      clientsWithoutCommune: clients
        ? { count: clients.total, link: '/clients/sans-commune' }
        : null,
    };
  }

  private async areaHome(
    ctx: ObjectivesContext,
    people: ObjectivesPeople,
    user: CurrentUserInfo,
  ): Promise<Pick<AreaHomeDto, 'ranking' | 'communes' | 'mapAvailable'>> {
    const before = sameDaysOfLastMonth(ctx.range.from, ctx.today);
    const byCommune = async (span: DayRange) =>
      new Map(
        (await ctx.run(['caTtc'], [['clientCommune']], span)).sets[0]!.map((r) => [
          r.keys[0] ?? null,
          val(r.cells, 'caTtc'),
        ]),
      );
    const [current, previous, geoCheck, reach] = await Promise.all([
      byCommune(ctx.range),
      before ? byCommune(before) : new Map<string | null, string>(),
      this.scope.geoCheckOn(user.tenantId),
      this.scope.objectivesReach(user),
    ]);
    const keys = [...new Set([...current.keys(), ...previous.keys()])];
    // The rights of the client map (phase 35).
    const mapAvailable = geoCheck && can(user, Permission.CLIENTS_VIEW);
    const points = mapAvailable
      ? await this.communePoints(
          keys.flatMap((k) => (k === null ? [] : [Number(k)])),
          user,
        )
      : new Map<number, { lat: number; lng: number }>();
    const communes = keys
      .map((key): HomeCommuneDto => {
        const now = current.get(key) ?? '0.00';
        const was = previous.get(key) ?? '0.00';
        const code = key === null ? null : Number(key);
        return {
          code,
          label: communeByCode(code)?.fr ?? null,
          current: now,
          previous: was,
          percent: achievementPercent(now, was),
          level: communeLevel(now, was),
          point: code === null ? null : (points.get(code) ?? null),
        };
      })
      .filter((c) => !money(c.current).isZero() || !money(c.previous).isZero());
    return {
      ranking: people.members
        .map((m) => this.person(ctx, reach, m))
        .sort(
          byRatio(
            -1,
            (p) => ratio(p.target),
            (p) => p.fullName,
          ),
        ),
      communes: communes.sort(
        byRatio(
          -1,
          (c) => ratio({ objectif: c.previous, realisation: c.current }),
          (c) => c.label ?? '',
        ),
      ),
      mapAvailable,
    };
  }

  /**
   * The middle (median latitude, median longitude) of the live located clients of each commune
   * that the caller may read. The positions stay in the database: only the middle comes out,
   * without a client id or name, under the `lat` / `lng` keys the phase 35 scrubber drops.
   */
  private async communePoints(
    codes: number[],
    user: CurrentUserInfo,
  ): Promise<Map<number, { lat: number; lng: number }>> {
    if (codes.length === 0) return new Map();
    const tenantId = tenantContext.requireTenantId();
    const scope = await this.scope.of(user);
    const rows = await this.prisma.db.$queryRaw<{ code: number; lat: number; lng: number }[]>`
      SELECT c."communeCode" AS code,
             percentile_cont(0.5) WITHIN GROUP (ORDER BY c.lat_f) AS lat,
             percentile_cont(0.5) WITHIN GROUP (ORDER BY c.lng_f) AS lng
      FROM clients c
      WHERE c."tenantId" = ${tenantId}::uuid AND c."deletedAt" IS NULL AND c.active
        AND c.lat IS NOT NULL AND c.lng IS NOT NULL
        AND c."communeCode" = ANY(${codes}::int[]) AND ${this.scope.clientSql(scope, 'c')}
      GROUP BY 1`;
    return new Map(
      rows.map((r) => [r.code, { lat: Number(r.lat.toFixed(6)), lng: Number(r.lng.toFixed(6)) }]),
    );
  }

  // ------------------------------------------------------------------ people

  /** The % of a person: on DA when he has an objectif there, else on caisses, else none. */
  private target(f: Pick<ObjectiveFiguresDto, 'da' | 'caisses'>): HomeTargetDto {
    const on = (basis: HomeTargetBasis, line: ObjectiveLineDto): HomeTargetDto => ({
      basis,
      objectif: line.objectif,
      realisation: line.realisation,
      percent: line.percent,
      landing: line.landing,
      landingPercent: line.landingPercent,
      state: kpiState(line.landing, line.objectif),
    });
    if (positive(f.da.objectif)) return on('CA_TTC', f.da);
    if (positive(f.caisses.objectif)) return on('CAISSES', f.caisses);
    return {
      basis: null,
      objectif: null,
      realisation: null,
      percent: null,
      landing: null,
      landingPercent: null,
      state: null,
    };
  }

  /** `reach`: whose page the caller may open (`ScopeService.objectivesReach`). */
  private person(
    ctx: ObjectivesContext,
    reach: readonly string[] | null,
    row: ObjectiveMemberRowDto,
  ): HomePersonDto {
    const reachable = row.id !== null && (reach === null || reach.includes(row.id));
    return {
      id: row.id,
      fullName: row.fullName,
      carrier: row.carrier,
      role: row.id ? (ctx.byId.get(row.id)?.role ?? null) : null,
      kind: row.kind,
      target: this.target(row),
      visitsDone: row.visitsDone,
      visitsPlanned: row.visitsPlanned,
      visitsEstimated: row.visitsEstimated,
      activeClients: row.activeClients,
      universe: row.universe,
      nbBl: row.nbBl,
      daysWorked: row.daysWorked,
      link: !reachable
        ? null
        : row.kind === 'member'
          ? memberLink(row.id!, ctx.cal.period)
          : kpiLink('caTtc', ctx.cal.period, { scope: row.kind, id: row.id }),
    };
  }

  /**
   * Adds to each person his products with an objectif, the best sold (CA TTC) first. One run
   * for everybody, on the scope's own filter, like the figures of the rows.
   */
  private async withProducts(
    ctx: ObjectivesContext,
  ): Promise<(person: HomePersonDto) => HomeMemberDto> {
    const ids = ctx.book.keys().flatMap((k) => (/^p:[0-9a-f-]{36}$/.test(k) ? [k.slice(2)] : []));
    if (ids.length === 0) return (p) => ({ ...p, topProducts: [], moreProducts: false });
    const [sold, labels] = await Promise.all([
      ctx.run(['caisses', 'caTtc'], [['member', 'product']]),
      statLabels(this.prisma.db, 'product', ids),
    ]);
    const cells = new Map(sold.sets[0]!.map((r) => [r.keys.join('|'), r.cells]));
    return (person) => {
      const all = ids.flatMap((id) => {
        const of = (metric: string) => ctx.book.of('member', person.id, metric, `p:${id}`);
        const own = cells.get(`${person.id}|${id}`) ?? [];
        const da = of(IncentiveMetric.CA_TTC);
        const caisses = of(IncentiveMetric.CAISSES);
        const ca = money(val(own, 'caTtc'));
        const row = (basis: HomeTargetBasis, objectif: string, real: string, d: number) => {
          const product: HomeProductDto = {
            id,
            label: labels.get(id) ?? null,
            basis,
            objectif: money(objectif).toFixed(d),
            realisation: money(real).toFixed(d),
            percent: achievementPercent(real, objectif),
          };
          return [{ ca, product }];
        };
        if (positive(da)) return row('CA_TTC', da, val(own, 'caTtc'), 2);
        if (positive(caisses)) return row('CAISSES', caisses, val(own, 'caisses'), 3);
        return [];
      });
      all.sort(
        (a, b) =>
          b.ca.comparedTo(a.ca) || (a.product.label ?? '').localeCompare(b.product.label ?? ''),
      );
      return {
        ...person,
        topProducts: all.slice(0, HOME_TOP_PRODUCTS).map((x) => x.product),
        moreProducts: all.length > HOME_TOP_PRODUCTS,
      };
    };
  }

  /** The post(s) and the truck a person holds now (the member page header, phase 41b). */
  private async holds(userId: string): Promise<StatsMemberDto['holds']> {
    const db = this.prisma.db;
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true },
    });
    const at = this.clock.now();
    const [posts, carriers] = await Promise.all([
      this.scope.heldPosts([userId]),
      user
        ? carriersOf(db, [user], at, (ids) => this.scope.heldPosts(ids))
        : new Map<string, TargetCarrierDto>(),
    ]);
    const truck = carriers.get(userId);
    // Who holds each one now, from the history (a one millisecond window at now).
    const end = new Date(at.getTime() + 1);
    const vehicleId = truck?.kind === 'VEHICLE' ? truck.id : null;
    const [postInfo, truckInfo] = await Promise.all([
      postFacts(
        db,
        posts.map((p) => p.zoneId),
        at,
        end,
        () => false,
      ),
      truckFacts(db, vehicleId ? [vehicleId] : [], at, end, () => false),
    ]);
    return {
      posts: posts.map((p) => ({
        id: p.zoneId,
        kind: p.kind,
        label: postLabels(p.kind, p.name).fr,
        labels: postLabels(p.kind, p.name),
        holder: postInfo.get(p.zoneId)?.holder ?? null,
      })),
      truck:
        truck?.kind === 'VEHICLE'
          ? { id: truck.id, label: truck.label, holder: truckInfo.get(truck.id)?.holder ?? null }
          : null,
    };
  }

  // ------------------------------------------------------------------ the member page

  async member(userId: string, period: string, user: CurrentUserInfo): Promise<StatsMemberDto> {
    const subject = await this.scope.objectivesSubject(user, 'member', userId);
    const ctx = await this.objectives.context(subject, period);
    const [people, previous, runs, withProducts, reach, held] = await Promise.all([
      this.objectives.people(ctx),
      this.previousCells(ctx),
      this.objectives.itemRuns(ctx),
      this.withProducts(ctx),
      this.scope.objectivesReach(user),
      this.holds(userId),
    ]);
    const who = this.objectives.subjectRef(ctx)!;
    const tables = await this.objectives.itemTables(ctx, people, runs);
    return {
      period,
      member: withProducts(
        this.person(ctx, reach, {
          ...people.totals,
          id: who.id,
          fullName: who.fullName,
          kind: 'member',
          carrier: {
            kind: 'person',
            id: who.id,
            label: who.fullName,
            labels: null,
            holder: who.fullName,
            holders: [],
          },
        }),
      ),
      holds: held,
      calendar: ctx.cal,
      targetsAvailable: ctx.targetsAvailable,
      cards: this.strip(ctx, people, previous),
      ...tables,
    };
  }
}
