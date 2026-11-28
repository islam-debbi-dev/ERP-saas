/**
 * The day view of a route (phase 40c), pure: what was planned on one day and what happened.
 * Every screen that shows a dated route goes through `buildDay`, and every plan through
 * `plannedOn`. The statistics and the tournée reports apply the same rules in SQL
 * (`plannedStopsSql` in `planned-stops.sql.ts`).
 */
import {
  algiersDay,
  algiersDayBounds,
  type NoSaleReason,
  planOfDay,
  type PlannedStop,
  type RouteDayAction,
  type RouteDayOverride,
  type RouteDayTemplate,
  type StopResult,
  stopResult,
  type VisitOutcome,
  weekdayOf,
} from '@erp/shared';

export interface DayRoute {
  id: string;
  sellerId: string | null;
  vehicleId: string | null;
  weekdays: number[];
  active: boolean;
  createdAt: Date;
  deletedAt: Date | null;
  stops: {
    clientId: string;
    position: number;
    createdAt: Date;
    client: { deletedAt: Date | null };
  }[];
}

export interface DayOverrideRow {
  routeId: string;
  /** A `date` column: midnight UTC of the day. */
  date: Date;
  clientId: string;
  action: RouteDayAction;
  position: number | null;
  createdAt: Date;
  client: { deletedAt: Date | null };
}

export interface DayVisit {
  clientId: string;
  sellerId: string;
  vehicleId: string | null;
  routeId: string | null;
  outcome: VisitOutcome;
  reason: NoSaleReason | null;
  startedAt: Date;
}

export const dateColumn = (day: string): Date => new Date(`${day}T00:00:00.000Z`);
export const dayOfColumn = (date: Date): string => date.toISOString().slice(0, 10);

/** Live on a day: not archived before the day ended. */
const liveOn = (deletedAt: Date | null, end: Date): boolean =>
  deletedAt === null || deletedAt >= end;

/** The route runs that day: its weekday, active, and live then. */
export function runsOnDay(route: DayRoute, day: string): boolean {
  const { end } = algiersDayBounds(day);
  return (
    route.active &&
    route.createdAt < end &&
    liveOn(route.deletedAt, end) &&
    route.weekdays.includes(weekdayOf(day))
  );
}

/**
 * The template of one day: the stops the route had by the end of it, without the clients
 * archived before. No weekday at all when the route does not run, so nothing is planned.
 */
export function templateOfDay(route: DayRoute, day: string): RouteDayTemplate {
  const { end } = algiersDayBounds(day);
  return {
    weekdays: runsOnDay(route, day) ? route.weekdays : [],
    stops: route.stops.filter((s) => s.createdAt < end && liveOn(s.client.deletedAt, end)),
  };
}

export function toSharedOverride(row: DayOverrideRow): RouteDayOverride {
  return {
    date: dayOfColumn(row.date),
    clientId: row.clientId,
    action: row.action,
    position: row.position,
    createdAt: row.createdAt.toISOString(),
  };
}

/** The planned stops of a route on a day. `rows` may hold other routes and days. */
export function plannedOn(route: DayRoute, day: string, rows: DayOverrideRow[]): PlannedStop[] {
  const { end } = algiersDayBounds(day);
  const own = rows.filter((r) => r.routeId === route.id && dayOfColumn(r.date) === day);
  const archived = new Set(
    own.filter((r) => !liveOn(r.client.deletedAt, end)).map((r) => r.clientId),
  );
  return planOfDay(templateOfDay(route, day), own.map(toSharedOverride), day).filter(
    (s) => !archived.has(s.clientId),
  );
}

/** What a route's visits are counted by: its truck, or the seller of an old route. */
export const statusKey = (r: { vehicleId: string | null; sellerId: string | null }): string =>
  r.vehicleId ? `v:${r.vehicleId}` : `s:${r.sellerId}`;

const madeBy = (route: DayRoute, v: DayVisit): boolean =>
  route.vehicleId ? v.vehicleId === route.vehicleId : v.sellerId === route.sellerId;

export interface BuiltStop extends StopResult {
  clientId: string;
  /** 1-based rank in the plan; null off plan. */
  position: number | null;
  added: boolean;
}

export interface BuiltDay {
  runs: boolean;
  stops: BuiltStop[];
  /** Template stops taken off for the day, with their template position. */
  removed: { clientId: string; position: number }[];
  offPlan: BuiltStop[];
}

const resultOf = (visits: DayVisit[]): StopResult =>
  stopResult(visits.map((v) => ({ ...v, startedAt: v.startedAt.toISOString() })));

/**
 * One day of one route. `visits` are visits that count (not corrected), of any day;
 * `siblings` the other routes of the same truck (or seller) that run that day.
 *
 * The status of a planned stop comes from the visits of the route's truck (or seller) to
 * that client that day, as in the statistics. Off plan: the clients not planned who were
 * visited on this route, or by its truck / seller when the visit is not another route's
 * (its tag, or a stop of a sibling). A route that does not run shows only its own tags.
 */
export function buildDay(
  route: DayRoute,
  day: string,
  rows: DayOverrideRow[],
  visits: DayVisit[],
  siblings: DayRoute[] = [],
): BuiltDay {
  const runs = runsOnDay(route, day);
  const plan = plannedOn(route, day, rows);
  const planned = new Set(plan.map((s) => s.clientId));
  const ofDay = visits.filter((v) => algiersDay(v.startedAt) === day);
  const stops = plan.map((s, i) => ({
    clientId: s.clientId,
    position: i + 1,
    added: s.added,
    ...resultOf(ofDay.filter((v) => v.clientId === s.clientId && madeBy(route, v))),
  }));
  const template = templateOfDay(route, day);
  const removed = runs
    ? template.stops
        .filter((s) => !planned.has(s.clientId))
        .sort((a, b) => a.position - b.position)
        .map((s) => ({ clientId: s.clientId, position: s.position }))
    : [];
  const siblingIds = new Set(siblings.map((r) => r.id));
  const elsewhere = new Set(
    siblings.flatMap((r) => plannedOn(r, day, rows).map((s) => s.clientId)),
  );
  const off = new Map<string, DayVisit[]>();
  for (const v of [...ofDay].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())) {
    if (planned.has(v.clientId)) continue;
    const here =
      v.routeId === route.id ||
      (runs &&
        madeBy(route, v) &&
        !(v.routeId && siblingIds.has(v.routeId)) &&
        !elsewhere.has(v.clientId));
    if (!here) continue;
    off.set(v.clientId, [...(off.get(v.clientId) ?? []), v]);
  }
  return {
    runs,
    stops,
    removed,
    offPlan: [...off].map(([clientId, list]) => ({
      clientId,
      position: null,
      added: false,
      ...resultOf(list),
    })),
  };
}
