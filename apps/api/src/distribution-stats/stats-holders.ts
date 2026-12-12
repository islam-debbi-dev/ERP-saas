import { type StatHolderDto, postLabels } from '@erp/shared';
import { tenantContext } from '../common/tenant-context';
import { type LeadReach } from '../sales-force/lead-reach';
import { type PrismaService } from '../prisma/prisma.service';
import { requestLoader } from './request-loader';

/**
 * Who held a post or drove a truck during a period (phase 41b), from the append-only
 * histories `zone_responsible_assignments` and `vehicle_assignments`: one query per page,
 * whatever the number of rows. A span ends where the next row of the same post or truck
 * starts; the one holding at the start of the period comes first, even if it began before.
 */
export interface HolderSpan {
  userId: string | null;
  /** null = vacant. */
  name: string | null;
  from: Date;
  /** null while it lasts. */
  to: Date | null;
}

interface SpanRow {
  key: string;
  userId: string | null;
  fullName: string | null;
  fromAt: Date;
  toAt: Date | null;
}

type Db = PrismaService['db'];

/** The same person on two rows in a row is one span; so is vacant twice. */
function merge(rows: SpanRow[]): Map<string, HolderSpan[]> {
  const out = new Map<string, HolderSpan[]>();
  for (const r of rows) {
    const list = out.get(r.key) ?? [];
    const last = list.at(-1);
    if (last && last.userId === r.userId) {
      last.to = r.toAt;
    } else {
      list.push({ userId: r.userId, name: r.fullName, from: r.fromAt, to: r.toAt });
    }
    out.set(r.key, list);
  }
  return out;
}

/**
 * The holders of the posts `zoneIds` over [start, end): the ids asked together in a request
 * are one statement (`requestLoader`), a post read once is not read again.
 */
export function zoneHolders(
  db: Db,
  zoneIds: string[],
  start: Date,
  end: Date,
): Promise<Map<string, HolderSpan[]>> {
  if (zoneIds.length === 0) return Promise.resolve(new Map<string, HolderSpan[]>());
  return requestLoader(`zoneHolders:${start.getTime()}:${end.getTime()}`, (ids) =>
    readZoneHolders(db, ids, start, end),
  )(zoneIds);
}

async function readZoneHolders(
  db: Db,
  zoneIds: string[],
  start: Date,
  end: Date,
): Promise<Map<string, HolderSpan[]>> {
  if (zoneIds.length === 0) return new Map();
  const tenantId = tenantContext.requireTenantId();
  const rows = await db.$queryRaw<SpanRow[]>`
    SELECT a."zoneId" AS key, a."userId", u."fullName", a."fromAt",
      (SELECT n."fromAt" FROM zone_responsible_assignments n
        WHERE n."tenantId" = a."tenantId" AND n."zoneId" = a."zoneId"
          AND (n."fromAt", n."createdAt", n.id) > (a."fromAt", a."createdAt", a.id)
        ORDER BY n."fromAt", n."createdAt", n.id LIMIT 1) AS "toAt"
    FROM zone_responsible_assignments a LEFT JOIN users u ON u.id = a."userId"
    WHERE a."tenantId" = ${tenantId}::uuid AND a."zoneId" = ANY(${zoneIds}::uuid[])
      AND a."fromAt" < ${end}
      AND (a."fromAt" >= ${start} OR NOT EXISTS (
        SELECT 1 FROM zone_responsible_assignments n
        WHERE n."tenantId" = a."tenantId" AND n."zoneId" = a."zoneId" AND n."fromAt" <= ${start}
          AND (n."fromAt", n."createdAt", n.id) > (a."fromAt", a."createdAt", a.id)))
    ORDER BY a."zoneId", a."fromAt", a."createdAt", a.id`;
  return merge(rows);
}

/** The drivers of the trucks `vehicleIds` over [start, end), batched like `zoneHolders`. */
export function vehicleHolders(
  db: Db,
  vehicleIds: string[],
  start: Date,
  end: Date,
): Promise<Map<string, HolderSpan[]>> {
  if (vehicleIds.length === 0) return Promise.resolve(new Map<string, HolderSpan[]>());
  return requestLoader(`vehicleHolders:${start.getTime()}:${end.getTime()}`, (ids) =>
    readVehicleHolders(db, ids, start, end),
  )(vehicleIds);
}

async function readVehicleHolders(
  db: Db,
  vehicleIds: string[],
  start: Date,
  end: Date,
): Promise<Map<string, HolderSpan[]>> {
  if (vehicleIds.length === 0) return new Map();
  const tenantId = tenantContext.requireTenantId();
  const rows = await db.$queryRaw<SpanRow[]>`
    SELECT a."vehicleId" AS key, a."userId", u."fullName", a."fromAt",
      (SELECT n."fromAt" FROM vehicle_assignments n
        WHERE n."tenantId" = a."tenantId" AND n."vehicleId" = a."vehicleId"
          AND (n."fromAt", n."createdAt", n.id) > (a."fromAt", a."createdAt", a.id)
        ORDER BY n."fromAt", n."createdAt", n.id LIMIT 1) AS "toAt"
    FROM vehicle_assignments a LEFT JOIN users u ON u.id = a."userId"
    WHERE a."tenantId" = ${tenantId}::uuid AND a."vehicleId" = ANY(${vehicleIds}::uuid[])
      AND a."fromAt" < ${end}
      AND (a."fromAt" >= ${start} OR NOT EXISTS (
        SELECT 1 FROM vehicle_assignments n
        WHERE n."tenantId" = a."tenantId" AND n."vehicleId" = a."vehicleId" AND n."fromAt" <= ${start}
          AND (n."fromAt", n."createdAt", n.id) > (a."fromAt", a."createdAt", a.id)))
    ORDER BY a."vehicleId", a."fromAt", a."createdAt", a.id`;
  return merge(rows);
}

export const toHolderDtos = (spans: readonly HolderSpan[] | undefined): StatHolderDto[] =>
  (spans ?? []).map((s) => ({
    name: s.name,
    from: s.from.toISOString(),
    to: s.to?.toISOString() ?? null,
  }));

/**
 * Who holds it now, from the history: the open span of the page's window (the last one, no
 * row after it) when there is one, else the cached holder (a window that ends before the
 * latest row, or a history not backfilled yet). A vacant open span is vacant (null).
 */
export function currentHolder(
  spans: readonly HolderSpan[] | undefined,
  cached: string | null,
): string | null {
  const last = spans?.at(-1);
  return last && last.to === null ? last.name : cached;
}

/** What a post row carries: its label (three languages), the holder now and the holders. */
export interface PostFacts {
  label: string;
  labels: { ar: string; fr: string; en: string };
  /** null = vacant. */
  holder: string | null;
  holders: StatHolderDto[];
}

/**
 * Whose history a lead may read (audit 03s F2): a post he holds, or a city inside one he
 * holds. Another post (the area above a supervisor) carries only its current holder.
 */
export function postHistoryOf(
  lead: LeadReach | undefined,
): ((zone: { id: string; parentZoneId: string | null }) => boolean) | undefined {
  if (!lead) return undefined;
  const mine = new Set(lead.zoneIds());
  return (z) => mine.has(z.id) || (z.parentZoneId !== null && mine.has(z.parentZoneId));
}

/**
 * The labels and holders of the posts `zoneIds` for a page (phase 41b): the zones in one
 * query (name, kind, the cached holder as a fallback), the holders over the period in one
 * more. `history` limits whose `holders` list is given (default: every post's).
 */
export async function postFacts(
  db: Db,
  zoneIds: string[],
  start: Date,
  end: Date,
  history?: (zone: { id: string; parentZoneId: string | null }) => boolean,
): Promise<Map<string, PostFacts>> {
  const out = new Map<string, PostFacts>();
  if (zoneIds.length === 0) return out;
  const [zones, spans] = await Promise.all([
    requestLoader('postZones', async (ids) => {
      const rows = await db.fieldZone.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          name: true,
          kind: true,
          parentZoneId: true,
          responsible: { select: { fullName: true } },
        },
      });
      return new Map(rows.map((z) => [z.id, z] as const));
    })(zoneIds),
    zoneHolders(db, zoneIds, start, end),
  ]);
  for (const z of zones.values()) {
    const labels = postLabels(z.kind, z.name);
    out.set(z.id, {
      label: labels.fr,
      labels,
      holder: currentHolder(spans.get(z.id), z.responsible?.fullName ?? null),
      holders: !history || history(z) ? toHolderDtos(spans.get(z.id)) : [],
    });
  }
  return out;
}

/** What a truck row carries: its code, its driver now and the drivers over the period. */
export interface TruckFacts {
  label: string;
  holder: string | null;
  holders: StatHolderDto[];
}

/**
 * The labels and drivers of the trucks `vehicleIds` for a page: the trucks in one query, the
 * drivers in one more. `history` limits whose `holders` list is given (audit 03s F3: a truck
 * outside the reach carries its current driver only); default: every truck's.
 */
export async function truckFacts(
  db: Db,
  vehicleIds: string[],
  start: Date,
  end: Date,
  history?: (id: string) => boolean,
): Promise<Map<string, TruckFacts>> {
  const out = new Map<string, TruckFacts>();
  if (vehicleIds.length === 0) return out;
  const [trucks, spans] = await Promise.all([
    requestLoader('trucks', async (ids) => {
      const rows = await db.warehouse.findMany({
        where: { id: { in: ids } },
        select: { id: true, code: true, name: true, assignedUser: { select: { fullName: true } } },
      });
      return new Map(rows.map((v) => [v.id, v] as const));
    })(vehicleIds),
    vehicleHolders(db, vehicleIds, start, end),
  ]);
  for (const v of trucks.values()) {
    out.set(v.id, {
      label: v.code ?? v.name,
      holder: currentHolder(spans.get(v.id), v.assignedUser?.fullName ?? null),
      holders: !history || history(v.id) ? toHolderDtos(spans.get(v.id)) : [],
    });
  }
  return out;
}
