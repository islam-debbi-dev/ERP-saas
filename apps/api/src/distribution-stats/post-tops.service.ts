import { Injectable } from '@nestjs/common';
import {
  achievementPercent,
  type DashboardPostTopDto,
  type DayRange,
  money,
  monthRange,
  monthStart,
  Role,
  type StatFilters,
  toMoneyString,
  WarehouseType,
} from '@erp/shared';
import { type CurrentUserInfo } from '../auth/auth.types';
import { algiersRange } from '../common/algiers';
import { PrismaService } from '../prisma/prisma.service';
import { fromIsoDate } from '../sales/sale.mapper';
import { VehiclesService } from '../stock/vehicles.service';
import { postFacts } from './stats-holders';
import { StatsQueryService, type StatsRow } from './stats-query.service';
import { StatsScopeService } from './stats-scope.service';

/** Rows of each top list, as the dashboard's other tops. */
const TOP_ROWS = 5;

/** CA TTC, the one figure the tops are ranked on. */
const CA = 'caTtc';

/**
 * Top camions and Top postes superviseur of the home of a chef de zone and a supervisor
 * (phase 41b). The figure of a truck or a post is the one of `/statistiques` for the same
 * month (the same engine run, through the same reach); its objective is the CA target of
 * that month on the truck or the post (phase 41a). Ranked by % of the objective, those
 * without one after, then by CA. Reads only.
 */
@Injectable()
export class PostTopsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: StatsQueryService,
    private readonly scopes: StatsScopeService,
    private readonly vehicles: VehiclesService,
  ) {}

  async forLead(
    user: CurrentUserInfo,
    period: DayRange,
    filters: Pick<StatFilters, 'wilayaCodes'> = {},
  ): Promise<{ trucks: DashboardPostTopDto[]; supervisorPosts?: DashboardPostTopDto[] }> {
    const month = monthRange(period.to);
    const reach = await this.scopes.reach(user);
    const area = user.role === Role.AREA_MANAGER;
    const result = await this.engine.run({
      range: month,
      measures: [CA],
      sets: [['vehicle'], ...(area ? [['supervisorPost'] as const] : [])],
      filters,
      reach,
      finance: false,
    });
    const figures = (rows: StatsRow[]) =>
      new Map(
        rows.flatMap((r) =>
          r.keys[0] ? [[r.keys[0], r.cells.find((c) => c.measure === CA)?.value ?? '0.00']] : [],
        ),
      );
    const truckCa = figures(result.sets[0]!);
    const postCa = area ? figures(result.sets[1]!) : new Map<string, string>();

    // The CA objectives of the month on the trucks and the posts in reach.
    const periodStart = fromIsoDate(monthStart(month.to));
    // Those with a target and no sale are listed too, inside the wilayas asked for.
    const wilayas = filters.wilayaCodes?.length ? filters.wilayaCodes : null;
    const reachTrucks = wilayas
      ? (
          await this.prisma.db.warehouse.findMany({
            where: {
              type: WarehouseType.VEHICLE,
              wilayaCode: { in: wilayas },
              ...(reach.warehouseIds ? { id: { in: reach.warehouseIds } } : {}),
            },
            select: { id: true },
          })
        ).map((w) => w.id)
      : (reach.warehouseIds ?? [...truckCa.keys()]);
    const cities = area
      ? (
          await this.prisma.db.fieldZone.findMany({
            where: {
              deletedAt: null,
              parentZoneId: { in: reach.lead?.zoneIds('AREA') ?? [] },
              ...(wilayas ? { wilayaCodes: { hasSome: wilayas } } : {}),
            },
            select: { id: true },
          })
        ).map((z) => z.id)
      : [];
    const targets = await this.prisma.db.salesTarget.findMany({
      where: {
        periodStart,
        metric: 'CA_TTC',
        scopeKey: '',
        OR: [
          { vehicleId: { in: [...new Set([...truckCa.keys(), ...reachTrucks])] } },
          { zoneId: { in: [...new Set([...postCa.keys(), ...cities])] } },
        ],
      },
      select: { vehicleId: true, zoneId: true, targetValue: true },
    });
    const objective = new Map(
      targets.flatMap((t) => {
        const id = t.vehicleId ?? t.zoneId;
        return id ? [[id, t.targetValue.toString()] as const] : [];
      }),
    );

    const { start, end } = algiersRange(month.from, month.to);
    // Rank on the figures first, then read labels and drivers for the rows kept only.
    const figureOf = (id: string, ca: Map<string, string>) => {
      const ttc = toMoneyString(ca.get(id) ?? '0');
      const target = objective.get(id);
      const positive = target !== undefined && money(target).gt(0);
      return {
        id,
        ttc,
        objectif: positive ? toMoneyString(target) : null,
        percent: positive ? achievementPercent(ttc, target) : null,
      };
    };
    const keep = (ids: string[], ca: Map<string, string>): string[] => {
      const figures = ids.map((id) => figureOf(id, ca)).sort(byFigure);
      const edge = figures[TOP_ROWS - 1];
      // Rows tied with the last one kept stay: their labels decide (see `rank`).
      return (edge ? figures.filter((f) => byFigure(f, edge) <= 0) : figures).map((f) => f.id);
    };
    const truckIds = keep(
      [...new Set([...truckCa.keys(), ...reachTrucks.filter((id) => objective.has(id))])],
      truckCa,
    );
    const postIds = keep(
      [...new Set([...postCa.keys(), ...cities.filter((id) => objective.has(id))])],
      postCa,
    );
    const [trucks, drivers, posts] = await Promise.all([
      truckIds.length
        ? this.prisma.db.warehouse.findMany({
            where: { id: { in: truckIds }, type: WarehouseType.VEHICLE },
            select: { id: true, code: true, name: true },
          })
        : [],
      this.vehicles.driversOf(truckIds),
      postFacts(this.prisma.db, postIds, start, end),
    ]);

    const row = (
      id: string,
      label: string,
      holder: string | null,
      ca: Map<string, string>,
      labels?: { ar: string; fr: string; en: string },
    ): DashboardPostTopDto => {
      const { ttc, objectif, percent } = figureOf(id, ca);
      return { id, label, ...(labels ? { labels } : {}), holder, ttc, objectif, percent };
    };
    return {
      trucks: rank(
        trucks.map((v) =>
          row(v.id, v.code ?? v.name, drivers.get(v.id)?.fullName ?? null, truckCa),
        ),
      ),
      ...(area
        ? {
            supervisorPosts: rank(
              postIds.flatMap((id) => {
                const p = posts.get(id);
                return p ? [row(id, p.label, p.holder, postCa, p.labels)] : [];
              }),
            ),
          }
        : {}),
    };
  }
}

/** By % of the objective (those without one last), then CA: the part of the order the figures give. */
function byFigure(
  a: Pick<DashboardPostTopDto, 'percent' | 'ttc'>,
  b: Pick<DashboardPostTopDto, 'percent' | 'ttc'>,
): number {
  if (a.percent !== null && b.percent !== null) {
    const diff = money(b.percent).comparedTo(money(a.percent));
    if (diff !== 0) return diff;
  } else if (a.percent !== null || b.percent !== null) {
    return a.percent !== null ? -1 : 1;
  }
  return money(b.ttc).comparedTo(money(a.ttc));
}

/** By the figures (`byFigure`), then label, then id; the first rows only. */
function rank(rows: DashboardPostTopDto[]): DashboardPostTopDto[] {
  return rows
    .sort((a, b) => byFigure(a, b) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id))
    .slice(0, TOP_ROWS);
}
