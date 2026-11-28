/**
 * Dated routes (phase 40c): the plan of one day of a route, and what happened at a stop.
 * Pure: the API and the web use the same rules. Nothing here is stored per day: the plan
 * is the route's weekday template plus the changes made to that one date. The phase 37
 * "visites planifiées" and the tournée reports apply the same rules in SQL (a query cannot
 * call TypeScript): `plannedStopsSql` in `apps/api/src/tournees/planned-stops.sql.ts`; an
 * integration test locks the two together.
 */
import { DayStopStatus, type NoSaleReason, RouteDayAction, VisitOutcome } from './enums';
import { ErrorCode } from './errors';
import { weekdayOf } from './periods';

export interface RouteDayTemplate {
  /** 0 = Sunday … 6 = Saturday; empty = the route does not run at all. */
  weekdays: readonly number[];
  stops: readonly { clientId: string; position: number }[];
}

export interface RouteDayOverride {
  /** `YYYY-MM-DD`, Africa/Algiers. */
  date: string;
  clientId: string;
  action: RouteDayAction;
  /** ADD only: the template position it goes before; null = at the end. */
  position: number | null;
  /** ISO instant; orders the ADDs without a position. */
  createdAt: string;
}

export interface PlannedStop {
  clientId: string;
  /** Added for this day only. */
  added: boolean;
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function routeRunsOn(template: RouteDayTemplate, date: string): boolean {
  return template.weekdays.includes(weekdayOf(date));
}

/**
 * The changes of `date` that still change something. A read is tolerant of a template
 * edited since: a REMOVE of a client that left it and an ADD of a client now in it are
 * ignored. A day the route does not run has none.
 */
export function effectiveDayOverrides<T extends RouteDayOverride>(
  template: RouteDayTemplate,
  overrides: readonly T[],
  date: string,
): T[] {
  if (!routeRunsOn(template, date)) return [];
  const inTemplate = new Set(template.stops.map((s) => s.clientId));
  return overrides.filter(
    (o) => o.date === date && (o.action === RouteDayAction.REMOVE) === inTemplate.has(o.clientId),
  );
}

/**
 * The planned stops of `date`, in order: the template's stops by position, without the
 * REMOVEd ones, with the ADDed ones. An ADD with a position goes before the template stop
 * at that position (several: by client id); an ADD without one goes at the end, oldest
 * first. A day the route does not run is empty.
 */
export function planOfDay(
  template: RouteDayTemplate,
  overrides: readonly RouteDayOverride[],
  date: string,
): PlannedStop[] {
  if (!routeRunsOn(template, date)) return [];
  const changes = effectiveDayOverrides(template, overrides, date);
  const removed = new Set(
    changes.filter((o) => o.action === RouteDayAction.REMOVE).map((o) => o.clientId),
  );
  const adds = changes.filter((o) => o.action === RouteDayAction.ADD);
  const placed = [
    ...template.stops
      .filter((s) => !removed.has(s.clientId))
      .map((s) => ({ clientId: s.clientId, added: false, position: s.position })),
    ...adds.flatMap((o) =>
      o.position === null ? [] : [{ clientId: o.clientId, added: true, position: o.position }],
    ),
  ].sort(
    (a, b) =>
      a.position - b.position ||
      Number(b.added) - Number(a.added) ||
      compare(a.clientId, b.clientId),
  );
  const atEnd = adds
    .filter((o) => o.position === null)
    .sort((a, b) => compare(a.createdAt, b.createdAt) || compare(a.clientId, b.clientId));
  return [...placed, ...atEnd.map((o) => ({ clientId: o.clientId, added: true }))].map((s) => ({
    clientId: s.clientId,
    added: s.added,
  }));
}

export interface RouteDayEdit {
  date: string;
  clientId: string;
  action: RouteDayAction;
  position?: number | null;
  createdAt?: string;
}

export type RouteDayEditError =
  | typeof ErrorCode.ROUTE_NOT_ON_DAY
  | typeof ErrorCode.ROUTE_DAY_NOT_PLANNED
  | typeof ErrorCode.ROUTE_DAY_ALREADY_PLANNED;

export type RouteDayEditResult =
  { ok: true; overrides: RouteDayOverride[] } | { ok: false; error: RouteDayEditError };

/**
 * One change to a day, giving the day's new list of changes. Taking off a client added
 * for the day deletes the ADD; adding back a template stop taken off deletes the REMOVE
 * (it returns to its place). Refused: a REMOVE of a client not planned, an ADD of a
 * client already planned, any change to a day the route does not run.
 */
export function applyDayEdit(
  template: RouteDayTemplate,
  overrides: readonly RouteDayOverride[],
  edit: RouteDayEdit,
): RouteDayEditResult {
  if (!routeRunsOn(template, edit.date)) return { ok: false, error: ErrorCode.ROUTE_NOT_ON_DAY };
  const current = effectiveDayOverrides(template, overrides, edit.date);
  const planned = planOfDay(template, current, edit.date).some((s) => s.clientId === edit.clientId);
  const add = edit.action === RouteDayAction.ADD;
  if (add && planned) return { ok: false, error: ErrorCode.ROUTE_DAY_ALREADY_PLANNED };
  if (!add && !planned) return { ok: false, error: ErrorCode.ROUTE_DAY_NOT_PLANNED };
  const others = current.filter((o) => o.clientId !== edit.clientId);
  // An opposite change was there: undoing it is the whole edit.
  if (others.length < current.length) return { ok: true, overrides: others };
  return {
    ok: true,
    overrides: [
      ...others,
      {
        date: edit.date,
        clientId: edit.clientId,
        action: edit.action,
        position: add ? (edit.position ?? null) : null,
        createdAt: edit.createdAt ?? new Date().toISOString(),
      },
    ],
  };
}

export interface StopVisit {
  outcome: VisitOutcome;
  reason: NoSaleReason | null;
  /** ISO instant. */
  startedAt: string;
}

export interface StopResult {
  status: DayStopStatus;
  reason: NoSaleReason | null;
  paymentOnly: boolean;
}

/**
 * What happened at one stop, from the visits that count (not corrected) of the truck (or
 * of the seller of an old route) to that client that day. A sale wins over a commande,
 * which wins over the rest; among the rest the latest one speaks. A versement only is
 * "visited, no sale" with its mark, and is not productive.
 */
export function stopResult(visits: readonly StopVisit[]): StopResult {
  const plain = (status: DayStopStatus): StopResult => ({
    status,
    reason: null,
    paymentOnly: false,
  });
  if (visits.some((v) => v.outcome === VisitOutcome.SALE)) return plain(DayStopStatus.VISITED_SALE);
  if (visits.some((v) => v.outcome === VisitOutcome.ORDER))
    return plain(DayStopStatus.VISITED_ORDER);
  const latest = [...visits].sort((a, b) => compare(b.startedAt, a.startedAt))[0];
  if (!latest) return plain(DayStopStatus.NOT_VISITED);
  const paymentOnly = latest.outcome === VisitOutcome.PAYMENT_ONLY;
  return {
    status: DayStopStatus.VISITED_NO_SALE,
    reason: paymentOnly ? null : latest.reason,
    paymentOnly,
  };
}

/** A sale or a commande: the phase 37 "success". */
export function isProductiveStop(status: DayStopStatus): boolean {
  return status === DayStopStatus.VISITED_SALE || status === DayStopStatus.VISITED_ORDER;
}

export function countStops(stops: readonly { status: DayStopStatus }[]): {
  planned: number;
  visited: number;
  productive: number;
} {
  return {
    planned: stops.length,
    visited: stops.filter((s) => s.status !== DayStopStatus.NOT_VISITED).length,
    productive: stops.filter((s) => isProductiveStop(s.status)).length,
  };
}
