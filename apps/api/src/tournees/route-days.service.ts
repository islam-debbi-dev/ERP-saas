import { Injectable } from '@nestjs/common';
import {
  addDays,
  algiersDay,
  algiersDayBounds,
  applyDayEdit,
  countStops,
  effectiveDayOverrides,
  ErrorCode,
  type MyRouteDayDto,
  type MyRouteDayPage,
  type MyRoutesQuery,
  type PutRouteDayOverridesInput,
  RouteDayAction,
  type RouteDayCandidatesDto,
  type RouteDayCandidatesQuery,
  type RouteDayClientRef,
  type RouteDayOverride,
  type RouteDayOverridesDto,
  type RouteDayStopDto,
  type RouteDayViewDto,
  weekdayOf,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { type CurrentUserInfo } from '../auth/auth.types';
import { ClockService } from '../clock/clock.service';
import { AppException } from '../common/app-exception';
import { tenantContext } from '../common/tenant-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { ScopeService } from '../sales-force/scope.service';
import { VehiclesService } from '../stock/vehicles.service';
import {
  buildDay,
  type BuiltDay,
  type BuiltStop,
  dateColumn,
  dayOfColumn,
  type DayVisit,
  plannedOn,
  runsOnDay,
  statusKey,
  templateOfDay,
  toSharedOverride,
} from './route-day-plan';
import { routeVisible, tourneeRouteReach } from './tournee-scope';

type Db = PrismaService['db'] | Tx;

const dayRouteSelect = {
  id: true,
  name: true,
  sellerId: true,
  vehicleId: true,
  weekdays: true,
  active: true,
  createdAt: true,
  deletedAt: true,
  segment: { select: { id: true, code: true, name: true } },
  seller: { select: { id: true, fullName: true } },
  vehicle: { select: { id: true, code: true, name: true } },
  stops: {
    orderBy: { position: 'asc' },
    select: {
      clientId: true,
      position: true,
      createdAt: true,
      client: { select: { deletedAt: true } },
    },
  },
} satisfies Prisma.RouteSelect;

type DayRouteRow = Prisma.RouteGetPayload<{ select: typeof dayRouteSelect }>;

const overrideInclude = {
  client: { select: { deletedAt: true } },
  creator: { select: { id: true, fullName: true } },
} satisfies Prisma.RouteDayOverrideInclude;

type OverrideRow = Prisma.RouteDayOverrideGetPayload<{ include: typeof overrideInclude }>;

const byName = (a: DayRouteRow, b: DayRouteRow) =>
  a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/** What a caller may be shown of a day: planned stops and off-plan visits. */
interface Visibility {
  planned: (day: string, clientId: string) => boolean;
  offPlan: (day: string, clientId: string) => boolean;
}

const SEES_ALL: Visibility = { planned: () => true, offPlan: () => true };

/**
 * The route of a day (phase 40c). Reading writes nothing: a day is the route's weekday
 * stops plus the changes made to that date (`route-day-plan.ts`). Planners change a day,
 * today or later; a past day is read-only.
 */
@Injectable()
export class RouteDaysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly vehicles: VehiclesService,
  ) {}

  private today(): string {
    return algiersDay(this.clock.now());
  }

  // ---------------------------------------------------------------- my routes

  /** The caller's dates with a route in `[from, to]`, newest first, with their counts. */
  async myRoutes(query: MyRoutesQuery, user: CurrentUserInfo): Promise<MyRouteDayPage> {
    const routesOn = await this.routesOfUser(user, query.from, query.to);
    return this.datedRoutes(query, routesOn, (visits, planned) =>
      this.visibility(user, visits, planned),
    );
  }

  /**
   * The dated routes of a member, for his page (phase 40f). Whose: the objectives rule (a
   * lead his own people, the office everyone, a seller himself). A lead or the office gets
   * the routes they reach, without zone cut, so each line opens on `routeDay`.
   */
  async memberRoutes(
    userId: string,
    query: MyRoutesQuery,
    user: CurrentUserInfo,
  ): Promise<MyRouteDayPage> {
    await this.scope.objectivesSubject(user, 'member', userId);
    if (userId === user.id) return this.myRoutes(query, user);
    const reach = await tourneeRouteReach(this.scope, this.vehicles, user);
    const all = await this.routesOfUser({ id: userId }, query.from, query.to);
    return this.datedRoutes(
      query,
      (day) => all(day).filter((r) => routeVisible(reach, r)),
      () => Promise.resolve(SEES_ALL),
    );
  }

  private async datedRoutes(
    query: MyRoutesQuery,
    routesOn: (day: string) => DayRouteRow[],
    visibilityOf: (visits: DayVisit[], plannedIds: string[]) => Promise<Visibility>,
  ): Promise<MyRouteDayPage> {
    const dates: string[] = [];
    for (let day = query.to; day >= query.from; day = addDays(day, -1)) {
      if ((!query.cursor || day < query.cursor) && routesOn(day).length > 0) dates.push(day);
      if (dates.length > query.limit) break;
    }
    const page = dates.slice(0, query.limit);
    const routes = [...new Set(page.flatMap(routesOn))];
    const { rows, visits } = await this.dayData(routes, page);
    const built = page.map((date) => {
      const onDay = routesOn(date);
      return {
        date,
        routes: onDay.map((route) => ({
          route,
          day: buildDay(
            route,
            date,
            rows,
            visits,
            onDay.filter((r) => r.id !== route.id && statusKey(r) === statusKey(route)),
          ),
        })),
      };
    });
    const see = await visibilityOf(
      visits,
      built.flatMap((d) => d.routes.flatMap((r) => r.day.stops.map((s) => s.clientId))),
    );
    const items = built.map(({ date, routes: onDay }): MyRouteDayDto => {
      // A client on two routes of one truck is one visit to make, as in the statistics.
      const distinct = new Map<string, BuiltStop>();
      const lines = onDay.map(({ route, day }) => {
        const stops = day.stops.filter((s) => see.planned(date, s.clientId));
        for (const s of stops) distinct.set(`${statusKey(route)}|${s.clientId}`, s);
        return { id: route.id, name: route.name, segment: route.segment, ...countStops(stops) };
      });
      return {
        date,
        weekday: weekdayOf(date),
        ...countStops([...distinct.values()]),
        routes: lines,
      };
    });
    return { items, nextCursor: dates.length > query.limit ? (page.at(-1) ?? null) : null };
  }

  /** One of the caller's routes on a day. A route that was not his then is not found. */
  async myDay(routeId: string, date: string, user: CurrentUserInfo): Promise<RouteDayViewDto> {
    const onDay = (await this.routesOfUser(user, date, date))(date);
    const route = onDay.find((r) => r.id === routeId);
    if (!route) throw this.notFound();
    const { rows, visits } = await this.dayData(onDay, [date]);
    const day = buildDay(
      route,
      date,
      rows,
      visits,
      onDay.filter((r) => r.id !== route.id && statusKey(r) === statusKey(route)),
    );
    const see = await this.visibility(
      user,
      visits,
      [...day.stops, ...day.removed, ...day.offPlan].map((s) => s.clientId),
    );
    return this.view(route, date, day, see, false);
  }

  /**
   * The routes of a user per date: his seller routes, and the routes of every truck he
   * drove during that day (today and later: the truck he drives now); only those that run.
   */
  private async routesOfUser(
    user: Pick<CurrentUserInfo, 'id'>,
    from: string,
    to: string,
  ): Promise<(day: string) => DayRouteRow[]> {
    const today = this.today();
    const yesterday = addDays(today, -1);
    const lastPast = to < yesterday ? to : yesterday;
    const intervals =
      from <= lastPast
        ? await this.vehicles.drivingIntervals(
            user.id,
            algiersDayBounds(from).start,
            algiersDayBounds(lastPast).end,
          )
        : [];
    const current = to >= today ? await this.vehicles.currentVehicleOf(user.id) : null;
    const trucksOn = (day: string): Set<string> => {
      if (day >= today) return new Set(current ? [current.id] : []);
      const { start, end } = algiersDayBounds(day);
      return new Set(
        intervals
          .filter((i) => i.fromAt < end && (i.toAt === null || i.toAt > start))
          .map((i) => i.vehicleId),
      );
    };
    const truckIds = [
      ...new Set([...intervals.map((i) => i.vehicleId), ...(current ? [current.id] : [])]),
    ];
    const routes = await this.prisma.db.route.findMany({
      where: {
        active: true,
        deletedAt: null,
        OR: [{ vehicleId: null, sellerId: user.id }, { vehicleId: { in: truckIds } }],
      },
      select: dayRouteSelect,
    });
    routes.sort(byName);
    const cache = new Map<string, DayRouteRow[]>();
    return (day) => {
      let list = cache.get(day);
      if (!list) {
        const trucks = trucksOn(day);
        list = routes.filter(
          (r) => (r.vehicleId === null || trucks.has(r.vehicleId)) && runsOnDay(r, day),
        );
        cache.set(day, list);
      }
      return list;
    };
  }

  /**
   * Under BY_ZONE a seller or pré-vendeur is shown the clients of his current zone, as on
   * `/me/today`. On a past day (and among off-plan visits) he also keeps the clients he
   * visited himself: what he did stays his to read.
   */
  private async visibility(
    user: CurrentUserInfo,
    visits: DayVisit[],
    plannedIds: string[],
  ): Promise<Visibility> {
    const zone = await this.scope.zoneClientWhere(user.id, user.role);
    if (!zone) return SEES_ALL;
    const ids = [...new Set([...plannedIds, ...visits.map((v) => v.clientId)])];
    const inside = new Set(
      (
        await this.prisma.db.client.findMany({
          where: { AND: [{ id: { in: ids } }, zone] },
          select: { id: true },
        })
      ).map((c) => c.id),
    );
    const own = new Set(
      visits
        .filter((v) => v.sellerId === user.id)
        .map((v) => `${algiersDay(v.startedAt)}|${v.clientId}`),
    );
    const today = this.today();
    const mine = (day: string, clientId: string) => own.has(`${day}|${clientId}`);
    return {
      planned: (day, clientId) => inside.has(clientId) || (day < today && mine(day, clientId)),
      offPlan: (day, clientId) => inside.has(clientId) || mine(day, clientId),
    };
  }

  // ---------------------------------------------------------------- planners

  /** A day of a route in the planner's reach, as the seller sees it (without zone cut). */
  async routeDay(routeId: string, date: string, user: CurrentUserInfo): Promise<RouteDayViewDto> {
    const route = await this.planned(this.prisma.db, routeId, user);
    const siblings = (
      await this.prisma.db.route.findMany({
        where: {
          id: { not: route.id },
          active: true,
          deletedAt: null,
          ...(route.vehicleId
            ? { vehicleId: route.vehicleId }
            : { vehicleId: null, sellerId: route.sellerId }),
        },
        select: dayRouteSelect,
      })
    ).filter((r) => runsOnDay(r, date));
    const { rows, visits } = await this.dayData([route, ...siblings], [date]);
    const day = buildDay(route, date, rows, visits, siblings);
    return this.view(route, date, day, SEES_ALL, day.runs && date >= this.today());
  }

  async overrides(
    routeId: string,
    date: string,
    user: CurrentUserInfo,
  ): Promise<RouteDayOverridesDto> {
    const route = await this.planned(this.prisma.db, routeId, user);
    return this.overridesDto(route, date);
  }

  /**
   * Replaces the changes of one day, in one transaction that locks the route row: the
   * list is checked change by change with the rules the web applies (`applyDayEdit`), and
   * a client newly added must be one the planner sees, inside the zone of who does the
   * route.
   */
  async setOverrides(
    routeId: string,
    date: string,
    input: PutRouteDayOverridesInput,
    user: CurrentUserInfo,
  ): Promise<RouteDayOverridesDto> {
    await this.prisma.db.$transaction(async (tx) => {
      const tenantId = tenantContext.requireTenantId();
      // Serializes two editors of the day, and an edit of the stops.
      await tx.$queryRaw`
        SELECT id FROM routes
        WHERE id = ${routeId}::uuid AND "tenantId" = ${tenantId}::uuid
        FOR UPDATE`;
      const route = await this.planned(tx, routeId, user);
      if (date < this.today()) {
        throw new AppException(ErrorCode.ROUTE_DAY_PAST, 'A past day cannot be changed');
      }
      if (!runsOnDay(route, date)) {
        throw new AppException(ErrorCode.ROUTE_NOT_ON_DAY, 'The route does not run that day');
      }
      const stored = await tx.routeDayOverride.findMany({
        where: { routeId, date: dateColumn(date) },
        include: overrideInclude,
        orderBy: [{ createdAt: 'asc' }, { clientId: 'asc' }],
      });
      const template = templateOfDay(route, date);
      // A change as a whole: another place is another change.
      const same = (o: { clientId: string; action: string; position: number | null }) =>
        `${o.clientId}:${o.action}:${o.position ?? ''}`;
      if (input.base) {
        // What the caller read is the effective list, as `GET` gives it.
        const now = this.effective(route, date, stored).map(same).sort();
        const base = input.base.map(same).sort();
        if (base.join() !== now.join()) {
          throw new AppException(
            ErrorCode.ROUTE_STOPS_CHANGED,
            'This day changed since it was read',
          );
        }
      }
      let list: RouteDayOverride[] = [];
      for (const o of input.overrides) {
        const next = applyDayEdit(template, list, { date, ...o });
        // A REMOVE of an ADD of the same list cannot happen: a client appears once.
        if (!next.ok) {
          throw new AppException(next.error, 'This change does not apply to the day', {
            clientId: o.clientId,
          });
        }
        list = next.overrides;
      }
      const wanted = new Set(input.overrides.map(same));
      const kept = new Set(stored.filter((s) => wanted.has(same(s))).map(same));
      const alreadyAdded = new Set(
        stored.filter((s) => s.action === RouteDayAction.ADD).map((s) => s.clientId),
      );
      await this.assertAddable(
        tx,
        user,
        route,
        input.overrides
          .filter((o) => o.action === RouteDayAction.ADD && !alreadyAdded.has(o.clientId))
          .map((o) => o.clientId),
      );
      await tx.routeDayOverride.deleteMany({
        where: { id: { in: stored.filter((s) => !kept.has(same(s))).map((s) => s.id) } },
      });
      // `createdAt` orders the ADDs without a position: one millisecond apart in the
      // order of this list, for those that stay too.
      const at = this.clock.now().getTime();
      const orderKey = new Map(input.overrides.map((o, i) => [same(o), new Date(at + i)]));
      for (const s of stored) {
        const createdAt = orderKey.get(same(s));
        if (createdAt && s.action === RouteDayAction.ADD && s.position === null) {
          await tx.routeDayOverride.update({ where: { id: s.id }, data: { createdAt } });
        }
      }
      const created = input.overrides
        .filter((o) => !kept.has(same(o)))
        .map((o) => ({
          tenantId,
          routeId,
          date: dateColumn(date),
          clientId: o.clientId,
          action: o.action,
          position: o.position,
          createdBy: user.id,
          createdAt: orderKey.get(same(o))!,
        }));
      if (created.length > 0) await tx.routeDayOverride.createMany({ data: created });
      const plain = (o: { clientId: string; action: string; position: number | null }) => ({
        clientId: o.clientId,
        action: o.action,
        position: o.position,
      });
      await this.audit.log(tx, {
        action: 'ROUTE_DAY_SET',
        entity: 'Route',
        entityId: routeId,
        before: { date, overrides: stored.map(plain) },
        after: { date, overrides: input.overrides.map(plain) },
      });
    });
    return this.overrides(routeId, date, user);
  }

  /** The clients the planner may add to this day. Empty when the day cannot be changed. */
  async candidates(
    routeId: string,
    date: string,
    query: RouteDayCandidatesQuery,
    user: CurrentUserInfo,
  ): Promise<RouteDayCandidatesDto> {
    const route = await this.planned(this.prisma.db, routeId, user);
    if (date < this.today() || !runsOnDay(route, date)) return { items: [] };
    const rows = await this.overrideRows([routeId], [date]);
    const planned = plannedOn(route, date, rows).map((s) => s.clientId);
    const zone = await this.doerZone(this.prisma.db, route);
    const search = query.search
      ? [
          {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' as const } },
              { code: { contains: query.search, mode: 'insensitive' as const } },
            ],
          },
        ]
      : [];
    const items = await this.prisma.db.client.findMany({
      where: {
        AND: [
          { deletedAt: null, id: { notIn: planned } },
          this.scope.clientWhere(await this.scope.of(user)),
          ...(zone ? [zone] : []),
          ...search,
        ],
      },
      select: { id: true, code: true, name: true, commune: true, communeCode: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: query.limit,
    });
    return { items };
  }

  /**
   * The zone of who does the route: the seller of a seller route, the driver of the truck
   * today. null = no zone rule (not BY_ZONE, no driver, or not a seller or pré-vendeur).
   */
  private async doerZone(db: Db, route: { vehicleId: string | null; sellerId: string | null }) {
    const doer = route.vehicleId
      ? ((await this.vehicles.driversOf([route.vehicleId], db)).get(route.vehicleId)?.id ?? null)
      : route.sellerId;
    return doer ? this.scope.zoneClientWhere(doer, undefined, db) : null;
  }

  private async assertAddable(
    tx: Tx,
    user: CurrentUserInfo,
    route: DayRouteRow,
    clientIds: string[],
  ): Promise<void> {
    if (clientIds.length === 0) return;
    const scope = await this.scope.of(user, tx);
    const found = await tx.client.count({
      where: { AND: [{ id: { in: clientIds }, deletedAt: null }, this.scope.clientWhere(scope)] },
    });
    if (found !== clientIds.length) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, 'Unknown client on the route', {
        field: 'clientId',
      });
    }
    const zone = await this.doerZone(tx, route);
    if (!zone) return;
    const inside = new Set(
      (
        await tx.client.findMany({
          where: { AND: [{ id: { in: clientIds } }, zone] },
          select: { id: true },
        })
      ).map((c) => c.id),
    );
    const outside = clientIds.filter((id) => !inside.has(id));
    if (outside.length > 0) {
      throw new AppException(ErrorCode.CLIENT_OUT_OF_ZONE, 'This client is out of the zone', {
        clientIds: outside,
      });
    }
  }

  /** A live route in the planner's reach, the rule of `PUT /routes/:id/stops`. */
  private async planned(db: Db, id: string, user: CurrentUserInfo): Promise<DayRouteRow> {
    const route = await db.route.findFirst({
      where: { id, deletedAt: null },
      select: dayRouteSelect,
    });
    const reach = await tourneeRouteReach(this.scope, this.vehicles, user, db);
    if (!route || !routeVisible(reach, route)) throw this.notFound();
    return route;
  }

  private notFound(): AppException {
    return new AppException(ErrorCode.ROUTE_NOT_FOUND, 'Route not found');
  }

  // ---------------------------------------------------------------- reads

  private overrideRows(routeIds: string[], dates: string[]): Promise<OverrideRow[]> {
    return this.prisma.db.routeDayOverride.findMany({
      where: { routeId: { in: routeIds }, date: { in: dates.map(dateColumn) } },
      include: overrideInclude,
      orderBy: [{ createdAt: 'asc' }, { clientId: 'asc' }],
    });
  }

  /** The changes and the visits that count, for these routes on these dates. */
  private async dayData(
    routes: DayRouteRow[],
    dates: string[],
  ): Promise<{ rows: OverrideRow[]; visits: DayVisit[] }> {
    if (routes.length === 0 || dates.length === 0) return { rows: [], visits: [] };
    const sorted = [...dates].sort();
    const [rows, visits] = await Promise.all([
      this.overrideRows(
        routes.map((r) => r.id),
        sorted,
      ),
      this.prisma.db.visit.findMany({
        where: {
          startedAt: {
            gte: algiersDayBounds(sorted[0]!).start,
            lt: algiersDayBounds(sorted.at(-1)!).end,
          },
          correctedBy: { is: null },
          OR: [
            { vehicleId: { in: routes.flatMap((r) => (r.vehicleId ? [r.vehicleId] : [])) } },
            {
              sellerId: {
                in: routes.flatMap((r) => (!r.vehicleId && r.sellerId ? [r.sellerId] : [])),
              },
            },
            { routeId: { in: routes.map((r) => r.id) } },
          ],
        },
        select: {
          clientId: true,
          sellerId: true,
          vehicleId: true,
          routeId: true,
          outcome: true,
          reason: true,
          startedAt: true,
        },
      }),
    ]);
    return { rows, visits };
  }

  private async clientRefs(ids: string[]): Promise<Map<string, RouteDayClientRef>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.db.client.findMany({
      where: { id: { in: ids } },
      select: { id: true, code: true, name: true, commune: true, communeCode: true },
    });
    return new Map(rows.map((c) => [c.id, c]));
  }

  private async view(
    route: DayRouteRow,
    date: string,
    day: BuiltDay,
    see: Visibility,
    editable: boolean,
  ): Promise<RouteDayViewDto> {
    const stops = day.stops.filter((s) => see.planned(date, s.clientId));
    const removed = day.removed.filter((s) => see.planned(date, s.clientId));
    const offPlan = day.offPlan.filter((s) => see.offPlan(date, s.clientId));
    const clients = await this.clientRefs(
      [...stops, ...removed, ...offPlan].map((s) => s.clientId),
    );
    const stop = (s: BuiltStop): RouteDayStopDto => ({
      position: s.position,
      client: clients.get(s.clientId)!,
      status: s.status,
      reason: s.reason,
      paymentOnly: s.paymentOnly,
      added: s.added,
      offPlan: s.position === null,
    });
    return {
      date,
      weekday: weekdayOf(date),
      route: {
        id: route.id,
        name: route.name,
        segment: route.segment,
        vehicle: route.vehicle,
        seller: route.seller,
      },
      runs: day.runs,
      editable,
      ...countStops(stops),
      stops: stops.map(stop),
      removed: removed.map((s) => ({ position: s.position, client: clients.get(s.clientId)! })),
      offPlan: offPlan.map(stop),
    };
  }

  /** The stored changes of a day that still change something, as the plan applies them. */
  private effective(route: DayRouteRow, date: string, stored: OverrideRow[]): OverrideRow[] {
    const { end } = algiersDayBounds(date);
    const live = stored.filter(
      (r) => dayOfColumn(r.date) === date && (!r.client.deletedAt || r.client.deletedAt >= end),
    );
    const kept = new Set(
      effectiveDayOverrides(templateOfDay(route, date), live.map(toSharedOverride), date).map(
        (o) => o.clientId,
      ),
    );
    return live.filter((r) => kept.has(r.clientId));
  }

  private async overridesDto(route: DayRouteRow, date: string): Promise<RouteDayOverridesDto> {
    const rows = this.effective(route, date, await this.overrideRows([route.id], [date]));
    const clients = await this.clientRefs(rows.map((r) => r.clientId));
    const runs = runsOnDay(route, date);
    return {
      date,
      runs,
      editable: runs && date >= this.today(),
      overrides: rows.map((r) => ({
        client: clients.get(r.clientId)!,
        action: r.action,
        position: r.position,
        createdBy: r.creator,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }
}
