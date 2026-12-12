import { type StatDimension, type StatGroupBy, type StatMeasure } from '@erp/shared';
import { Prisma } from '../generated/prisma/client';
import { countedSale, within } from '../reports/reports-sql';
import { commandeTakenAtColumn, commandeTakenAtSql } from '../tournees/commande-day.sql';
import { plannedStopsSql } from '../tournees/planned-stops.sql';

/**
 * The registry of the distribution statistics (phase 37): base facts, measures and
 * dimensions. A new chart is a new entry here, not a new query: `StatsQueryService.run()`
 * turns a list of measures and dimensions into one SQL statement.
 *
 * - A **fact** is one kind of event (a counted sale, a versement, a visit…) as rows with the
 *   same first columns: `at` (instant), `wh` (the truck or dépôt it belongs to, see
 *   `vehicleOfSql`), `"clientId"`, `"productId"`. The tenant is applied inside it.
 * - A **measure** is an aggregate over the rows of one fact. Ratios are not here: they are
 *   derived from two measures after aggregation (`STAT_MEASURES[..].of` in @erp/shared).
 * - A **dimension** is a column the engine adds to every fact that can carry it.
 *
 * To be replaced one day by a daily summary table: only `FACTS[..].rows` reads the business
 * tables, so a summary can feed the same columns without touching a DTO.
 */

export type FactKey =
  | 'sales'
  | 'saleReturns'
  | 'saleLines'
  | 'saleLineRounding'
  | 'saleDuplicateLines'
  | 'returnLines'
  | 'returnLineRounding'
  | 'payments'
  | 'visits'
  | 'noSale'
  | 'planned'
  | 'workActivity'
  | 'orders'
  | 'openOrders'
  | 'deliveries'
  | 'loads'
  | 'damages'
  | 'sessions';

export interface FactCtx {
  tenantId: string;
  /** The period as instants `[start, end)` and as Algiers days, both included. */
  start: Date;
  end: Date;
  from: string;
  to: string;
  /** Today in Algiers: no stop is "planned and missed" on a day that has not come. */
  today: string;
  /** The days of the period the company works (work calendar), as `YYYY-MM-DD`. */
  workDays: string[];
  /**
   * The trucks the run is filtered on (`filters.vehicleIds`). The engine still applies the
   * filter on the whole row; the facts that carry the truck also apply it inside their own
   * scan (`onVehicles`) so they read those trucks' rows only. Same rows, less read.
   */
  vehicleIds?: string[];
  /** Who drove each truck when (`VehiclesService.driverIntervalsSql`). */
  driverIntervals: Prisma.Sql;
  /**
   * The truck a versement belongs to, on the alias `py` (payments): the joins it needs and
   * the expression (`VehiclesService.vehicleOfPayment`, which reads the driver history).
   */
  vehicleOfPayment: { join: Prisma.Sql; vehicle: Prisma.Sql };
}

/** What the rows of a fact can be grouped or filtered by, besides trucks and time. */
export interface FactHas {
  client: boolean;
  product: boolean;
  reason?: boolean;
  /**
   * The row carries the seller (`"sellerId"`), the frozen team (`"fSup"`, `"fArea"`, read
   * only when `frozen`), the frozen posts (`"fSupZone"`, `"fAreaZone"`, phase 41a; null on
   * a row without one) and the route (`"routeId"`): see `saleTeamColumns`.
   */
  team?: boolean;
}

export interface FactDef {
  has: FactHas;
  rows: (ctx: FactCtx) => Prisma.Sql;
}

const uuid = (v: string) => Prisma.sql`${v}::uuid`;
const counted = (ctx: FactCtx, alias = 's') =>
  countedSale({ tenantId: ctx.tenantId, sellerIds: null, brandId: null }, alias);
const ALGIERS = Prisma.raw(`'Africa/Algiers'`);

/**
 * Which truck (or dépôt) a row of each fact belongs to: the one place that decides it.
 * The engine then reads the truck's type, wilaya and dépôt from this id; a dépôt or
 * nothing means "Sans véhicule / dépôt", never a dropped row.
 * - a sale, its avoirs and its avaries: the dépôt or truck the sale left from;
 * - a versement: its own truck, else the truck its collector drove when it was recorded
 *   (driver history), else its dépôt;
 * - a visit: the truck frozen on it (phase 36);
 * - an order taken: the prévendeur's truck, else the order's dépôt; an order to deliver:
 *   its delivery truck, else its dépôt;
 * - a chargement: the truck it loads; a clôture: the session's truck; a planned stop: the
 *   route's truck (none on a seller route).
 */
export function vehicleOfSql(fact: FactKey, ctx: FactCtx): Prisma.Sql {
  switch (fact) {
    case 'sales':
    case 'saleReturns':
    case 'saleLines':
    case 'saleLineRounding':
    case 'saleDuplicateLines':
    case 'returnLines':
    case 'returnLineRounding':
    case 'damages':
      return Prisma.sql`s."warehouseId"`;
    case 'payments':
      return ctx.vehicleOfPayment.vehicle;
    case 'visits':
    case 'noSale':
      return Prisma.sql`v."vehicleId"`;
    case 'planned':
      return Prisma.sql`r."vehicleId"`;
    case 'workActivity':
      return Prisma.sql`x.wh`;
    case 'orders':
      return Prisma.sql`COALESCE(o."vehicleId", o."warehouseId")`;
    case 'openOrders':
    case 'deliveries':
      return Prisma.sql`COALESCE(o."deliveryVehicleId", o."warehouseId")`;
    case 'loads':
      return Prisma.sql`t."toWarehouseId"`;
    case 'sessions':
      return Prisma.sql`ss."warehouseId"`;
  }
}

/**
 * `AND truck = ANY(...)` inside a fact's own scan when the run is filtered on trucks (empty
 * otherwise). Only a pre-filter: the engine's outer filter stays, so the result is the same.
 */
const onVehicles = (fact: FactKey, ctx: FactCtx): Prisma.Sql =>
  ctx.vehicleIds && ctx.vehicleIds.length > 0
    ? Prisma.sql`AND ${vehicleOfSql(fact, ctx)} = ANY(${ctx.vehicleIds}::uuid[])`
    : Prisma.empty;

/** TTC of a line from its HT and its frozen TVA rate (`sale` gives `assujettiTva`). */
const rawLineTtc = (line: string, sale: string) =>
  Prisma.raw(
    `CASE WHEN ${sale}."assujettiTva" THEN ROUND(${line}."lineHt" * (1 + ${line}."tvaRate" / 100), 2) ELSE ${line}."lineHt" END`,
  );

/**
 * What makes the CA by product, brand or family add up to the CA to the centime: the TTC of
 * a document is not always Σ of its lines' TTC (the TVA is rounded per document). The
 * difference of each document, one row for the documents that have one, counted for the
 * product of its last line (`order`: what sorts the lines). `lines` joins the lines (alias
 * `line`), their document (alias `doc`) and its sale `s`.
 */
function roundingRows(
  ctx: FactCtx,
  fact: FactKey,
  on: { lines: Prisma.Sql; line: string; doc: string; order: string; at: string },
  where: Prisma.Sql,
): Prisma.Sql {
  const l = Prisma.raw(on.line);
  const d = Prisma.raw(on.doc);
  const raw = rawLineTtc(on.line, 's');
  return Prisma.sql`
    SELECT x.at, x.wh, x."clientId", x."productId", x.ttc, ${teamOfX}
    FROM (
      SELECT ${Prisma.raw(on.at)} AS at, ${vehicleOfSql(fact, ctx)} AS wh, s."clientId",
             (MAX(ARRAY[${Prisma.raw(on.order)}, ${l}."productId"::text]))[2]::uuid AS "productId",
             ${d}."totalTtc" - SUM(${raw}) AS ttc, ${saleTeamColumns()}
      FROM ${on.lines}
      WHERE ${where}
      GROUP BY ${d}.id, s.id
    ) x
    WHERE x.ttc <> 0`;
}

/** A visit that counts: not replaced by a correction. */
const liveVisit = Prisma.sql`NOT EXISTS (SELECT 1 FROM visits c WHERE c."correctsVisitId" = v.id)`;
const algiersDate = (column: string) =>
  Prisma.sql`(${Prisma.raw(column)} AT TIME ZONE ${ALGIERS})::date`;

/**
 * The caisses of a line (phase 40e): the value frozen at validation, else quantity / the
 * factor of the product's current caisse unit (an estimate, `cest`), else unknown (`cunk`).
 * `su` is the product's caisse unit (`LEFT JOIN product_units su ON su.id = p0."statsUnitId"`).
 */
const caissesColumns = (line: string) => {
  const l = Prisma.raw(line);
  return Prisma.sql`COALESCE(${l}.caisses, ROUND(${l}."qtyBase" / su."factorToBase", 3)) AS cs,
    (${l}.caisses IS NULL AND su.id IS NOT NULL) AS cest,
    (${l}.caisses IS NULL AND su.id IS NULL) AS cunk`;
};

/**
 * The team columns of a fact built on a sale (alias `s`): who made it, the supervisor and
 * chef de zone frozen on it (valid when `frozen`: a sale from before phase 40e reads
 * today's hierarchy instead, see `StatsQueryService.frame`), and its route. An old sale
 * without a seller counts for its creator, as everywhere in the figures.
 */
const saleTeamColumns = (alias = 's') => {
  const a = Prisma.raw(alias);
  return Prisma.sql`COALESCE(${a}."sellerId", ${a}."createdBy") AS "sellerId",
    ${a}."supervisorId" AS "fSup", ${a}."areaManagerId" AS "fArea",
    (${a}."teamFrozenAt" IS NOT NULL) AS frozen, ${a}."supervisorZoneId" AS "fSupZone",
    ${a}."areaZoneId" AS "fAreaZone", ${a}."routeId" AS "routeId"`;
};
/** The same columns, read back from a subquery `x` (`roundingRows`). */
const teamOfX = Prisma.sql`x."sellerId", x."fSup", x."fArea", x.frozen, x."fSupZone",
  x."fAreaZone", x."routeId"`;

/**
 * The team columns of a visit (alias `v`), frozen when it was recorded (phase 40f) like a
 * sale's: a visit from before has no `teamFrozenAt` and reads today's hierarchy.
 */
const visitTeamColumns = Prisma.sql`v."supervisorId" AS "fSup", v."areaManagerId" AS "fArea",
  (v."teamFrozenAt" IS NOT NULL) AS frozen, v."supervisorZoneId" AS "fSupZone",
  v."areaZoneId" AS "fAreaZone"`;

/**
 * Distinct (truck, client, day) of the visits of the period, with "had a sale or an order".
 * The seller, his frozen team and the route are those of the first visit.
 */
function visitedSql(ctx: FactCtx, onTrucks = false): Prisma.Sql {
  return Prisma.sql`
    SELECT MIN(v."startedAt") AS at, ${vehicleOfSql('visits', ctx)} AS wh, v."clientId",
           ${algiersDate('v."startedAt"')} AS vday,
           bool_or(v.outcome IN ('SALE', 'ORDER')) AS success,
           (array_agg(v."sellerId" ORDER BY v."startedAt", v.id))[1] AS "sellerId",
           (array_agg(v."supervisorId" ORDER BY v."startedAt", v.id))[1] AS "fSup",
           (array_agg(v."areaManagerId" ORDER BY v."startedAt", v.id))[1] AS "fArea",
           (array_agg(v."teamFrozenAt" IS NOT NULL ORDER BY v."startedAt", v.id))[1] AS frozen,
           (array_agg(v."supervisorZoneId" ORDER BY v."startedAt", v.id))[1] AS "fSupZone",
           (array_agg(v."areaZoneId" ORDER BY v."startedAt", v.id))[1] AS "fAreaZone",
           (array_agg(v."routeId" ORDER BY v."startedAt", v.id))[1] AS "routeId"
    FROM visits v
    WHERE v."tenantId" = ${uuid(ctx.tenantId)} AND ${within('v."startedAt"', ctx.start, ctx.end)}
      AND ${liveVisit}
      ${onTrucks ? onVehicles('visits', ctx) : Prisma.empty}
    GROUP BY 2, 3, 4`;
}

export const FACTS: Record<FactKey, FactDef> = {
  /**
   * Counted sales, one row per document. Sales and avoirs are two facts (not one UNION):
   * each is then a plain scan PostgreSQL can run in parallel.
   */
  sales: {
    has: { client: true, product: false, team: true },
    rows: (ctx) => Prisma.sql`
      SELECT s."validatedAt" AS at, ${vehicleOfSql('sales', ctx)} AS wh, s."clientId",
             NULL::uuid AS "productId", s."totalTtc" AS ttc, ${saleTeamColumns()}
      FROM sales s
      WHERE ${counted(ctx)} AND ${within('s."validatedAt"', ctx.start, ctx.end)}
        ${onVehicles('sales', ctx)}`,
  },

  /** The avoirs made in the period on sales that still count, one row per avoir. */
  saleReturns: {
    has: { client: true, product: false, team: true },
    rows: (ctx) => Prisma.sql`
      SELECT r."createdAt" AS at, ${vehicleOfSql('saleReturns', ctx)} AS wh, s."clientId",
             NULL::uuid AS "productId", r."totalTtc" AS ttc, ${saleTeamColumns()}
      FROM sale_returns r JOIN sales s ON s.id = r."saleId"
      WHERE r."tenantId" = ${uuid(ctx.tenantId)} AND ${counted(ctx)}
        AND ${within('r."createdAt"', ctx.start, ctx.end)}`,
  },

  /**
   * The lines of the counted sales: weights, distinct products, and the CA when it is asked
   * per product. `kg` is the frozen weight, else quantity × the product's current weight
   * (`est`), else unknown (`unk`). `ttc` is the line's own TTC: see `saleLineRounding`.
   */
  saleLines: {
    has: { client: true, product: true, team: true },
    rows: (ctx) => Prisma.sql`
      SELECT s."validatedAt" AS at, ${vehicleOfSql('saleLines', ctx)} AS wh, s."clientId",
             l."productId", s.id AS "saleId", ${rawLineTtc('l', 's')} AS ttc,
             COALESCE(l."weightKg", ROUND(l."qtyBase" * p0."weightKg", 3)) AS kg,
             (l."weightKg" IS NULL AND p0."weightKg" IS NOT NULL) AS est,
             (l."weightKg" IS NULL AND p0."weightKg" IS NULL) AS unk,
             ${caissesColumns('l')}, ${saleTeamColumns()}
      FROM sale_lines l
      JOIN sales s ON s.id = l."saleId"
      JOIN products p0 ON p0.id = l."productId"
      LEFT JOIN product_units su ON su.id = p0."statsUnitId"
      WHERE l."tenantId" = ${uuid(ctx.tenantId)} AND ${counted(ctx)}
        AND ${within('s."validatedAt"', ctx.start, ctx.end)}
        ${onVehicles('saleLines', ctx)}`,
  },

  /** The centimes between a sale's TTC and Σ of its lines' TTC (see `roundingRows`). */
  saleLineRounding: {
    has: { client: true, product: true, team: true },
    rows: (ctx) =>
      roundingRows(
        ctx,
        'saleLineRounding',
        {
          lines: Prisma.sql`sale_lines l JOIN sales s ON s.id = l."saleId"`,
          line: 'l',
          doc: 's',
          order: `lpad(l.position::text, 6, '0')`,
          at: 's."validatedAt"',
        },
        Prisma.sql`l."tenantId" = ${uuid(ctx.tenantId)} AND ${counted(ctx)}
          AND ${within('s."validatedAt"', ctx.start, ctx.end)}`,
      ),
  },

  /**
   * The lines that repeat a product already on the same BL (a free unit under its paid
   * line, a product typed twice): SKU / BL counts distinct products, so they are taken off
   * the number of lines.
   */
  saleDuplicateLines: {
    has: { client: true, product: true, team: true },
    rows: (ctx) => Prisma.sql`
      SELECT s."validatedAt" AS at, ${vehicleOfSql('saleDuplicateLines', ctx)} AS wh,
             s."clientId", l."productId", ${saleTeamColumns()}
      FROM sale_lines l
      JOIN sales s ON s.id = l."saleId"
      WHERE l."tenantId" = ${uuid(ctx.tenantId)} AND ${counted(ctx)}
        AND ${within('s."validatedAt"', ctx.start, ctx.end)}
        AND EXISTS (
          SELECT 1 FROM sale_lines e
          WHERE e."tenantId" = l."tenantId" AND e."saleId" = l."saleId"
            AND e."productId" = l."productId" AND (e.position, e.id) < (l.position, l.id))`,
  },

  /** The lines of those avoirs: the weight and (per product) the CA that came back. */
  returnLines: {
    has: { client: true, product: true, team: true },
    rows: (ctx) => Prisma.sql`
      SELECT r."createdAt" AS at, ${vehicleOfSql('returnLines', ctx)} AS wh, s."clientId",
             rl."productId", ${rawLineTtc('rl', 's')} AS ttc,
             COALESCE(rl."weightKg", ROUND(rl."qtyBase" * p0."weightKg", 3)) AS kg,
             (rl."weightKg" IS NULL AND p0."weightKg" IS NOT NULL) AS est,
             ${caissesColumns('rl')}, ${saleTeamColumns()}
      FROM sale_return_lines rl
      JOIN sale_returns r ON r.id = rl."returnId"
      JOIN sales s ON s.id = r."saleId"
      JOIN products p0 ON p0.id = rl."productId"
      LEFT JOIN product_units su ON su.id = p0."statsUnitId"
      WHERE rl."tenantId" = ${uuid(ctx.tenantId)} AND ${counted(ctx)}
        AND ${within('r."createdAt"', ctx.start, ctx.end)}`,
  },

  /** The centimes between an avoir's TTC and Σ of its lines' TTC. */
  returnLineRounding: {
    has: { client: true, product: true, team: true },
    rows: (ctx) =>
      roundingRows(
        ctx,
        'returnLineRounding',
        {
          lines: Prisma.sql`sale_return_lines rl JOIN sale_returns d ON d.id = rl."returnId"
            JOIN sales s ON s.id = d."saleId"`,
          line: 'rl',
          doc: 'd',
          order: 'rl.id::text',
          at: 'd."createdAt"',
        },
        Prisma.sql`rl."tenantId" = ${uuid(ctx.tenantId)} AND ${counted(ctx)}
          AND ${within('d."createdAt"', ctx.start, ctx.end)}`,
      ),
  },

  /** Valid versements received in the period. */
  payments: {
    has: { client: true, product: false },
    rows: (ctx) => Prisma.sql`
      SELECT py."receivedAt" AS at, ${vehicleOfSql('payments', ctx)} AS wh, py."clientId",
             NULL::uuid AS "productId", py.amount
      FROM payments py
      ${ctx.vehicleOfPayment.join}
      WHERE py."tenantId" = ${uuid(ctx.tenantId)} AND py.status = 'VALID'
        AND ${within('py."receivedAt"', ctx.start, ctx.end)}`,
  },

  /** One row per (truck, client, day) visited. */
  visits: {
    has: { client: true, product: false, team: true },
    rows: (ctx) => Prisma.sql`
      SELECT x.at, x.wh, x."clientId", NULL::uuid AS "productId", x.success,
             x."sellerId", x."fSup", x."fArea", x.frozen, x."fSupZone", x."fAreaZone",
             x."routeId"
      FROM (${visitedSql(ctx, true)}) x`,
  },

  /** Visits that ended without a purchase, with their reason. */
  noSale: {
    has: { client: true, product: false, reason: true, team: true },
    rows: (ctx) => Prisma.sql`
      SELECT v."startedAt" AS at, ${vehicleOfSql('noSale', ctx)} AS wh, v."clientId",
             NULL::uuid AS "productId", v.reason::text AS reason, v."sellerId",
             ${visitTeamColumns}, v."routeId"
      FROM visits v
      WHERE v."tenantId" = ${uuid(ctx.tenantId)} AND ${within('v."startedAt"', ctx.start, ctx.end)}
        AND v.outcome = 'NO_SALE' AND ${liveVisit}`,
  },

  /**
   * One row per stop planned up to today. What "planned" means is `plannedStopsSql`
   * (tournées, phase 40c). Routes are not versioned: what was planned before a route or a
   * stop was created is not known. A stop has no row of its own, so no frozen team: it counts
   * for today's supervisor and chef de zone of its seller (or of the truck's driver that day).
   * - a truck route: one row per (truck, day, client), a client counted once per truck and
   *   day; visited when that truck visited the client that day (phase 37);
   * - a seller route (no truck, the old routes of a pré-vendeur): one row per (seller, day,
   *   client); visited when that seller visited the client that day, from any truck or none.
   *   Its truck is none: the "Sans camion" group of the vehicle dimension.
   */
  planned: {
    has: { client: true, product: false, team: true },
    rows: (ctx) => {
      const stops = plannedStopsSql({
        tenantId: ctx.tenantId,
        from: ctx.from,
        to: ctx.to < ctx.today ? ctx.to : ctx.today,
      });
      return Prisma.sql`
      SELECT * FROM (
        SELECT DISTINCT ON (r."vehicleId", r.day, r."clientId")
               (r.day::timestamp AT TIME ZONE ${ALGIERS}) AS at,
               ${vehicleOfSql('planned', ctx)} AS wh, r."clientId", NULL::uuid AS "productId",
               (vis."clientId" IS NOT NULL) AS visited, COALESCE(vis.success, FALSE) AS success,
               COALESCE(r."sellerId", drv."userId") AS "sellerId", NULL::uuid AS "fSup",
               NULL::uuid AS "fArea", FALSE AS frozen, NULL::uuid AS "fSupZone",
               NULL::uuid AS "fAreaZone", r."routeId" AS "routeId"
        FROM ${stops} r
        LEFT JOIN (${visitedSql(ctx)}) vis
          ON vis.wh = r."vehicleId" AND vis."clientId" = r."clientId" AND vis.vday = r.day
        LEFT JOIN (${ctx.driverIntervals}) drv ON drv."vehicleId" = r."vehicleId"
          AND drv."fromAt" < ((r.day + 1)::timestamp AT TIME ZONE ${ALGIERS})
          AND (drv."toAt" IS NULL OR drv."toAt" >= ((r.day + 1)::timestamp AT TIME ZONE ${ALGIERS}))
        WHERE r."vehicleId" IS NOT NULL
        ORDER BY r."vehicleId", r.day, r."clientId", r."routeId"
      ) truck_stops
      UNION ALL
      SELECT * FROM (
        SELECT DISTINCT ON (r."sellerId", r.day, r."clientId")
               (r.day::timestamp AT TIME ZONE ${ALGIERS}) AS at,
               ${vehicleOfSql('planned', ctx)} AS wh, r."clientId", NULL::uuid AS "productId",
               (sv."clientId" IS NOT NULL) AS visited, COALESCE(sv.success, FALSE) AS success,
               r."sellerId" AS "sellerId", NULL::uuid AS "fSup", NULL::uuid AS "fArea",
               FALSE AS frozen, NULL::uuid AS "fSupZone", NULL::uuid AS "fAreaZone",
               r."routeId" AS "routeId"
        FROM ${stops} r
        LEFT JOIN (
          SELECT v."sellerId", v."clientId", ${algiersDate('v."startedAt"')} AS vday,
                 bool_or(v.outcome IN ('SALE', 'ORDER')) AS success
          FROM visits v
          WHERE v."tenantId" = ${uuid(ctx.tenantId)}
            AND ${within('v."startedAt"', ctx.start, ctx.end)} AND ${liveVisit}
          GROUP BY 1, 2, 3
        ) sv ON sv."sellerId" = r."sellerId" AND sv."clientId" = r."clientId" AND sv.vday = r.day
        WHERE r."vehicleId" IS NULL AND r."sellerId" IS NOT NULL
        ORDER BY r."sellerId", r.day, r."clientId", r."routeId"
      ) seller_stops`;
    },
  },

  /**
   * What makes a day worked (phase 40e): the validated BL (and direct factures) and the
   * visits that were not corrected, one row each, on the days the company works. The member
   * is the seller of the sale or of the visit; `daysWorked` counts distinct (member, day).
   * A BL is on its validation day, except the BL of a pré-vente commande: it is on the day
   * the commande was taken (confirmed, else created, Algiers day), the day the pré-vendeur
   * worked, never on the day it was delivered.
   */
  workActivity: {
    has: { client: true, product: false, team: true },
    rows: (ctx) => Prisma.sql`
      SELECT x.* FROM (
        SELECT s."validatedAt" AS at, s."warehouseId" AS wh, s."clientId",
               NULL::uuid AS "productId", ${saleTeamColumns()}
        FROM sales s
        WHERE ${counted(ctx)} AND ${within('s."validatedAt"', ctx.start, ctx.end)}
          AND NOT EXISTS (
            SELECT 1 FROM orders o WHERE o."tenantId" = s."tenantId" AND o."saleId" = s.id)
        UNION ALL
        SELECT ${commandeTakenAtSql('o')}, s."warehouseId", s."clientId",
               NULL::uuid, ${saleTeamColumns()}
        FROM sales s
        JOIN orders o ON o."tenantId" = s."tenantId" AND o."saleId" = s.id
        WHERE ${counted(ctx)}
          AND ${within(commandeTakenAtColumn('o'), ctx.start, ctx.end)}
        UNION ALL
        SELECT v."startedAt", v."vehicleId", v."clientId", NULL::uuid, v."sellerId",
               ${visitTeamColumns}, v."routeId"
        FROM visits v
        WHERE v."tenantId" = ${uuid(ctx.tenantId)}
          AND ${within('v."startedAt"', ctx.start, ctx.end)} AND ${liveVisit}
      ) x
      WHERE (x.at AT TIME ZONE ${ALGIERS})::date = ANY(${ctx.workDays}::date[])`,
  },

  /** Bons de commande confirmed in the period and not cancelled, by the truck that took them. */
  orders: {
    has: { client: true, product: false },
    rows: (ctx) => Prisma.sql`
      SELECT o."confirmedAt" AS at, ${vehicleOfSql('orders', ctx)} AS wh, o."clientId",
             NULL::uuid AS "productId", o."totalTtc" AS ttc
      FROM orders o
      WHERE o."tenantId" = ${uuid(ctx.tenantId)} AND o.status IN ('CONFIRMED', 'DELIVERED')
        AND ${within('o."confirmedAt"', ctx.start, ctx.end)}`,
  },

  /** Orders confirmed in the period and still to deliver, by delivery truck. */
  openOrders: {
    has: { client: true, product: false },
    rows: (ctx) => Prisma.sql`
      SELECT o."confirmedAt" AS at, ${vehicleOfSql('openOrders', ctx)} AS wh, o."clientId",
             NULL::uuid AS "productId"
      FROM orders o
      WHERE o."tenantId" = ${uuid(ctx.tenantId)} AND o.status = 'CONFIRMED'
        AND ${within('o."confirmedAt"', ctx.start, ctx.end)}`,
  },

  /**
   * The lines of the orders confirmed in the period that are delivered or cancelled:
   * ordered and delivered quantities in base units, the delivered one capped at the
   * ordered one line by line (a cancelled order delivered nothing).
   */
  deliveries: {
    has: { client: true, product: true },
    rows: (ctx) => Prisma.sql`
      SELECT o."confirmedAt" AS at, ${vehicleOfSql('deliveries', ctx)} AS wh, o."clientId",
             ol."productId", ol."qtyBase" AS ordered,
             CASE WHEN o.status = 'DELIVERED'
               THEN ROUND(LEAST(GREATEST(COALESCE(ol."qtyDelivered", 0), 0), ol.qty) * ol."factorToBase", 3)
               ELSE 0 END AS delivered
      FROM order_lines ol JOIN orders o ON o.id = ol."orderId"
      WHERE ol."tenantId" = ${uuid(ctx.tenantId)} AND o.status IN ('DELIVERED', 'CANCELLED')
        AND ${within('o."confirmedAt"', ctx.start, ctx.end)}`,
  },

  /**
   * Validated chargements (LOAD) of the period, one row per transfer: weight (frozen, else
   * estimated), value at the CUMP of its movements, value in TTC at price level 1 (the
   * price of the base unit, else of the default sale unit brought back to the base unit; a
   * product without a level-1 price counts 0), and the truck's capacity.
   */
  loads: {
    has: { client: false, product: false },
    rows: (ctx) => Prisma.sql`
      SELECT t."validatedAt" AS at, ${vehicleOfSql('loads', ctx)} AS wh, NULL::uuid AS "clientId",
             NULL::uuid AS "productId", x.kg, x.est, x.cost, x.ttc, tw."capacityKg" AS cap
      FROM stock_transfers t
      JOIN warehouses tw ON tw.id = t."toWarehouseId"
      JOIN (
        SELECT l."transferId",
               COALESCE(SUM(COALESCE(l."weightKg", ROUND(l."qtyBase" * p0."weightKg", 3))), 0) AS kg,
               COALESCE(bool_or(l."weightKg" IS NULL AND p0."weightKg" IS NOT NULL), FALSE) AS est,
               ROUND(COALESCE(SUM(l."qtyBase" * COALESCE(m."unitCost", 0)), 0), 2) AS cost,
               COALESCE(SUM(ROUND(l."qtyBase" * COALESCE(pr."basePriceHt", 0)
                 * (1 + p0."tvaRate" / 100), 2)), 0) AS ttc
        FROM stock_transfer_lines l
        JOIN stock_transfers lt ON lt.id = l."transferId" AND lt.type = 'LOAD'
          AND lt.status = 'VALIDATED' AND ${within('lt."validatedAt"', ctx.start, ctx.end)}
        JOIN products p0 ON p0.id = l."productId"
        LEFT JOIN stock_movements m ON m."tenantId" = l."tenantId"
          AND m."refType" = 'StockTransfer' AND m."refId" = l."transferId"
          AND m."productId" = l."productId" AND m.type = 'TRANSFER_IN'
        LEFT JOIN (
          SELECT DISTINCT ON (pp."productId") pp."productId",
                 pp."priceHt" / pu."factorToBase" AS "basePriceHt"
          FROM product_prices pp
          JOIN product_units pu ON pu.id = pp."productUnitId" AND pu."deletedAt" IS NULL
          JOIN price_levels pl ON pl.id = pp."priceLevelId"
          JOIN products p1 ON p1.id = pp."productId"
          WHERE pp."tenantId" = ${uuid(ctx.tenantId)}
          ORDER BY pp."productId", pl.position, (pu."unitId" = p1."baseUnitId") DESC,
                   pu."isDefaultSale" DESC, pp.id
        ) pr ON pr."productId" = l."productId"
        WHERE l."tenantId" = ${uuid(ctx.tenantId)}
        GROUP BY l."transferId"
      ) x ON x."transferId" = t.id
      WHERE t."tenantId" = ${uuid(ctx.tenantId)} AND t.type = 'LOAD' AND t.status = 'VALIDATED'
        AND ${within('t."validatedAt"', ctx.start, ctx.end)}`,
  },

  /** Avaries: retours client  /** Avaries: retours client with disposition DAMAGED, on sales that still count. */
  damages: {
    has: { client: true, product: false },
    rows: (ctx) => Prisma.sql`
      SELECT r."createdAt" AS at, ${vehicleOfSql('damages', ctx)} AS wh, s."clientId",
             NULL::uuid AS "productId", r."totalTtc" AS ttc,
             (SELECT COALESCE(SUM(rl."qtyBase"), 0) FROM sale_return_lines rl
              WHERE rl."returnId" = r.id AND rl."tenantId" = r."tenantId") AS qty
      FROM sale_returns r JOIN sales s ON s.id = r."saleId"
      WHERE r."tenantId" = ${uuid(ctx.tenantId)} AND r.disposition = 'DAMAGED' AND ${counted(ctx)}
        AND ${within('r."createdAt"', ctx.start, ctx.end)}`,
  },

  /**
   * Closed sessions of the period: the écart of the clôture, replaced by the écart of its
   * latest correction (ADJUST) when one gave a new count.
   */
  sessions: {
    has: { client: false, product: false },
    rows: (ctx) => Prisma.sql`
      SELECT (ss.date::timestamp AT TIME ZONE ${ALGIERS}) AS at,
             ${vehicleOfSql('sessions', ctx)} AS wh, NULL::uuid AS "clientId",
             NULL::uuid AS "productId", COALESCE(a.ecart, ss.ecart, 0) AS ecart
      FROM seller_sessions ss
      LEFT JOIN (
        SELECT DISTINCT ON (x."adjustsSessionId") x."adjustsSessionId", x.ecart
        FROM seller_sessions x
        WHERE x."tenantId" = ${uuid(ctx.tenantId)} AND x."adjustsSessionId" IS NOT NULL
          AND x.ecart IS NOT NULL
        ORDER BY x."adjustsSessionId", x."createdAt" DESC, x.id DESC
      ) a ON a."adjustsSessionId" = ss.id
      WHERE ss."tenantId" = ${uuid(ctx.tenantId)} AND ss."adjustsSessionId" IS NULL
        AND ss.status = 'CLOSED' AND ss.date >= ${ctx.from}::date AND ss.date <= ${ctx.to}::date`,
  },
};

// ---------------------------------------------------------------- measures

/** What one fact brings to a measure. */
export interface MeasureSource {
  fact: FactKey;
  /**
   * - `sum`: `expr` is aggregated per finest group, then the groups are summed up to each
   *   grouping set (two levels: the first is a plain GROUP BY, which runs in parallel);
   * - `distinct`: `expr` is a COUNT(DISTINCT …) computed once per grouping set.
   */
  kind: 'sum' | 'distinct';
  /** Aggregate over the fact's rows (alias `f`). */
  expr: Prisma.Sql;
  /** True when the value used an estimated weight. */
  estimated?: Prisma.Sql;
  /**
   * True when a row has no frozen team (a visit from before phase 40f): the figure is then an
   * estimate wherever it is read by supervisor or chef de zone, and nowhere else.
   */
  teamEstimated?: Prisma.Sql;
}

const sum = (column: string, filter?: string) =>
  Prisma.raw(`COALESCE(SUM(f.${column})${filter ? ` FILTER (WHERE ${filter})` : ''}, 0)`);
const minus = (column: string) => Prisma.raw(`-COALESCE(SUM(f.${column}), 0)`);
const count = (filter?: string) =>
  Prisma.raw(`COUNT(*)${filter ? ` FILTER (WHERE ${filter})` : ''}`);
const distinct = (column: string) => Prisma.raw(`COUNT(DISTINCT f."${column}")`);
const anyEstimated = Prisma.raw(`COALESCE(bool_or(f.est), FALSE)`);
const anyCaisseEstimated = Prisma.raw(`COALESCE(bool_or(f.cest), FALSE)`);
const add = (fact: FactKey, expr: Prisma.Sql, estimated?: Prisma.Sql): MeasureSource => ({
  fact,
  kind: 'sum',
  expr,
  ...(estimated ? { estimated } : {}),
});
const anyUnfrozen = Prisma.raw(`COALESCE(bool_or(NOT f.frozen), FALSE)`);
const addVisits = (fact: FactKey, expr: Prisma.Sql): MeasureSource => ({
  ...add(fact, expr),
  teamEstimated: anyUnfrozen,
});
const uniq = (fact: FactKey, column: string): MeasureSource => ({
  fact,
  kind: 'distinct',
  expr: distinct(column),
});

/**
 * Where each measure comes from: a list of alternatives, in order of preference, each made
 * of the facts whose contributions are added up (the CA = sales − avoirs). The first
 * alternative whose facts can all carry the dimensions and filters of the question wins:
 * the CA is read per document, and per line only when it is asked by product. Weights are
 * in kg here; the DTO prints tonnes. Ratios have no entry: see `STAT_MEASURES[..].of`.
 */
export const MEASURE_SOURCES: Partial<Record<StatMeasure, readonly (readonly MeasureSource[])[]>> =
  {
    caTtc: [
      [add('sales', sum('ttc')), add('saleReturns', minus('ttc'))],
      [
        add('saleLines', sum('ttc')),
        add('saleLineRounding', sum('ttc')),
        add('returnLines', minus('ttc')),
        add('returnLineRounding', minus('ttc')),
      ],
    ],
    nbBl: [[add('sales', count())], [uniq('saleLines', 'saleId')]],
    activeClients: [[uniq('sales', 'clientId')], [uniq('saleLines', 'clientId')]],
    activeVehicles: [[uniq('sales', 'vehicleId')], [uniq('saleLines', 'vehicleId')]],
    skuLines: [[add('saleLines', count()), add('saleDuplicateLines', Prisma.raw('-COUNT(*)'))]],
    weightT: [
      [add('saleLines', sum('kg'), anyEstimated), add('returnLines', minus('kg'), anyEstimated)],
    ],
    weightUnknownLines: [[add('saleLines', count('f.unk'))]],
    caisses: [
      [
        add('saleLines', sum('cs'), anyCaisseEstimated),
        add('returnLines', minus('cs'), anyCaisseEstimated),
      ],
    ],
    caisseUnknownLines: [[add('saleLines', count('f.cunk'))]],
    daysWorked: [
      [
        {
          fact: 'workActivity',
          kind: 'distinct',
          expr: Prisma.raw(
            `COUNT(DISTINCT (COALESCE(f."sellerId"::text, '-') || '|' || (f.at AT TIME ZONE 'Africa/Algiers')::date::text))`,
          ),
          teamEstimated: anyUnfrozen,
        },
      ],
    ],
    versements: [[add('payments', sum('amount'))]],
    bcCount: [[add('orders', count())]],
    bcTtc: [[add('orders', sum('ttc'))]],
    openOrders: [[add('openOrders', count())]],
    orderedQty: [[add('deliveries', sum('ordered'))]],
    deliveredQty: [[add('deliveries', sum('delivered'))]],
    loadCount: [[add('loads', count())]],
    loadValueCost: [[add('loads', sum('cost'))]],
    loadValueTtc: [[add('loads', sum('ttc'))]],
    loadWeightT: [[add('loads', sum('kg'), anyEstimated)]],
    loadWeightCapT: [
      [
        add(
          'loads',
          sum('kg', 'f.cap IS NOT NULL'),
          Prisma.raw(`COALESCE(bool_or(f.est) FILTER (WHERE f.cap IS NOT NULL), FALSE)`),
        ),
      ],
    ],
    loadCapacityT: [[add('loads', sum('cap'))]],
    damagedQty: [[add('damages', sum('qty'))]],
    damagedTtc: [[add('damages', sum('ttc'))]],
    cashEcart: [[add('sessions', sum('ecart'))]],
    visitsPlanned: [[add('planned', count())]],
    plannedVisited: [[add('planned', count('f.visited'))]],
    plannedSuccess: [[add('planned', count('f.success'))]],
    visitsDone: [[addVisits('visits', count())]],
    visitsSuccess: [[addVisits('visits', count('f.success'))]],
    visitsNoSale: [[addVisits('noSale', count())]],
  };

// ---------------------------------------------------------------- dimensions

/**
 * Everything `run()` can group by: the public dimensions (since phase 41b the posts
 * `supervisorPost` and `areaPost` among them: the city and the area frozen on a sale or a
 * visit, `supervisorZoneId` / `areaZoneId`; a fact without a frozen post groups under null,
 * never under today's holder), time buckets, the reason and the client's first day.
 */
export type EngineDimension = StatDimension | StatGroupBy | 'noSaleReason' | 'clientFirstDay';

/** The join a dimension needs on a fact: `vehicle` and `time` are on every fact. */
export type DimensionNeed = 'vehicle' | 'time' | 'client' | 'product' | 'reason' | 'team';

export interface DimensionDef {
  needs: DimensionNeed;
  /**
   * The key, over the fact's rows (alias `f`); a null key is "none" on this dimension. It
   * keeps its own type (uuid, int, date): grouping and sorting a million rows on a uuid or a
   * date is much cheaper than on its text. `text` turns the grouped value into the string
   * the engine returns; it runs on the few groups, after the aggregation.
   */
  key: Prisma.Sql;
  text: (key: Prisma.Sql) => Prisma.Sql;
}

const asText = (key: Prisma.Sql) => Prisma.sql`${key}::text`;
const asDate = (key: Prisma.Sql) => Prisma.sql`to_char(${key}, 'YYYY-MM-DD')`;
const col = (name: string): Pick<DimensionDef, 'key' | 'text'> => ({
  key: Prisma.raw(`f."${name}"`),
  text: asText,
});
const dateKey = (key: Prisma.Sql): Pick<DimensionDef, 'key' | 'text'> => ({ key, text: asDate });
const day = Prisma.raw(`(f.at AT TIME ZONE 'Africa/Algiers')::date`);

export const DIMENSIONS: Record<EngineDimension, DimensionDef> = {
  vehicle: { needs: 'vehicle', ...col('vehicleId') },
  vehicleType: { needs: 'vehicle', ...col('vehicleTypeId') },
  activity: { needs: 'vehicle', ...col('activity') },
  depot: { needs: 'vehicle', ...col('depotId') },
  vehicleWilaya: { needs: 'vehicle', ...col('vehicleWilaya') },
  clientWilaya: { needs: 'client', ...col('clientWilaya') },
  clientDaira: { needs: 'client', ...col('clientDaira') },
  clientCommune: { needs: 'client', ...col('clientCommune') },
  segment: { needs: 'client', ...col('segmentId') },
  sector: { needs: 'client', ...col('sectorId') },
  client: { needs: 'client', ...col('clientId') },
  /** Phase 40e: the seller, his frozen (or today's) supervisor and chef de zone, the route. */
  member: { needs: 'team', ...col('memberId') },
  supervisor: { needs: 'team', ...col('supervisorId') },
  areaManager: { needs: 'team', ...col('areaManagerId') },
  route: { needs: 'team', ...col('routeId') },
  /** The route's segment, else the client's own segment. */
  canal: { needs: 'team', ...col('canalId') },
  /** The field zone holding the client's commune. */
  zone: { needs: 'client', ...col('zoneId') },
  brand: { needs: 'product', ...col('brandId') },
  /** A family: the top of the two-level category tree. */
  category: { needs: 'product', ...col('familyId') },
  subCategory: { needs: 'product', ...col('subCategoryId') },
  product: { needs: 'product', ...col('productId') },
  day: { needs: 'time', ...dateKey(Prisma.sql`${day}`) },
  /** Weeks start on Sunday, like `bucketStart` in @erp/shared. */
  week: {
    needs: 'time',
    ...dateKey(Prisma.sql`${day} - EXTRACT(DOW FROM ${day})::int`),
  },
  month: { needs: 'time', ...dateKey(Prisma.sql`date_trunc('month', ${day})::date`) },
  noSaleReason: { needs: 'reason', ...col('reason') },
  supervisorPost: { needs: 'team', ...col('supervisorPostId') },
  areaPost: { needs: 'team', ...col('areaPostId') },
  /** The first day the client has in the run's own rows (its range, filters and reach). */
  clientFirstDay: {
    needs: 'client',
    ...dateKey(Prisma.sql`MIN(${day}) OVER (PARTITION BY f."clientId")`),
  },
};

/** Whether a fact's rows can carry a dimension (or a filter of that kind). */
export function factCarries(fact: FactKey, need: DimensionNeed): boolean {
  if (need === 'vehicle' || need === 'time') return true;
  return FACTS[fact].has[need] === true;
}
