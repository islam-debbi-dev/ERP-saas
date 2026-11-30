import { Prisma } from '../generated/prisma/client';

const ALGIERS = Prisma.raw(`'Africa/Algiers'`);

/**
 * The one SQL statement of "the planned stops of a route on a day" (phase 40c), used by
 * the statistics (`FACTS.planned`) and by both tournée reports. It is `planOfDay` of
 * @erp/shared with the gates of `route-day-plan.ts`, written here because a query cannot
 * call TypeScript:
 * - the route runs that day: its weekday, active, created before the day ended and not
 *   archived before then;
 * - its stops put on it before the day ended, without those taken off for that date
 *   (REMOVE), plus those added to it (ADD);
 * - never a client archived before the day ended.
 * A change to one of these rules goes to both; `dated-routes.int-spec.ts` holds them equal.
 *
 * A subquery over the Algiers days `from` to `to`, both included, with the columns `day`
 * (date), `routeId`, `sellerId`, `vehicleId`, `clientId`. A client may appear more than
 * once (two routes, or an ADD of a client who is a stop): the caller takes DISTINCT.
 */
export function plannedStopsSql(span: { tenantId: string; from: string; to: string }): Prisma.Sql {
  return Prisma.sql`(
    SELECT d.day, r.id AS "routeId", r."sellerId", r."vehicleId", p."clientId"
    FROM (
      SELECT g::date AS day,
             ((g::date + 1)::timestamp AT TIME ZONE ${ALGIERS}) AS day_end
      FROM generate_series(${span.from}::date, ${span.to}::date, interval '1 day') g
    ) d
    JOIN routes r ON EXTRACT(DOW FROM d.day)::int = ANY(r.weekdays)
      AND r."tenantId" = ${span.tenantId}::uuid AND r.active
      AND r."createdAt" < d.day_end AND (r."deletedAt" IS NULL OR r."deletedAt" >= d.day_end)
    CROSS JOIN LATERAL (
      SELECT rs."clientId" FROM route_stops rs
      WHERE rs."routeId" = r.id AND rs."createdAt" < d.day_end
        AND NOT EXISTS (
          SELECT 1 FROM route_day_overrides x
          WHERE x."tenantId" = r."tenantId" AND x."routeId" = r.id AND x.date = d.day
            AND x."clientId" = rs."clientId" AND x.action = 'REMOVE')
      UNION ALL
      SELECT a."clientId" FROM route_day_overrides a
      WHERE a."tenantId" = r."tenantId" AND a."routeId" = r.id AND a.date = d.day
        AND a.action = 'ADD'
    ) p
    JOIN clients pc ON pc.id = p."clientId"
      AND (pc."deletedAt" IS NULL OR pc."deletedAt" >= d.day_end)
  )`;
}
