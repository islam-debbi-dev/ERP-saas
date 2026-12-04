import { type ZoneKind } from '@erp/shared';
import { tenantContext } from '../common/tenant-context';
import { Prisma } from '../generated/prisma/client';
import { type PrismaService, type Tx } from '../prisma/prisma.service';

/**
 * Posts and who held them (phase 41a, docs/domain.md "Postes"). A post is a field zone: a
 * CITY is a superviseur's post, an AREA a chef de zone's. `zone_responsible_assignments` is
 * its append-only history: who held post X at T is the last row with fromAt <= T, and a
 * null user means the post was vacant.
 */

/** The reason on the rows that start a history from a zone's creation. */
export const BACKFILL_REASON = 'backfill';

export interface HolderRow {
  id: string;
  userId: string | null;
  fromAt: Date;
  createdAt: Date;
}

/** Later first: by fromAt, then by when the row was written, then by id. */
function later(a: HolderRow, b: HolderRow): number {
  return (
    b.fromAt.getTime() - a.fromAt.getTime() ||
    b.createdAt.getTime() - a.createdAt.getTime() ||
    (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
  );
}

/** The holder at `at` from a post's history: null before the first row and while vacant. */
export function holderFromHistory(rows: readonly HolderRow[], at: Date): string | null {
  const current = rows.filter((r) => r.fromAt.getTime() <= at.getTime()).sort(later)[0];
  return current?.userId ?? null;
}

const ORDER = [{ fromAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }] as const;

/** Who held the post `zoneId` at `at` (null: nobody, or vacant). */
export async function holderOfZoneAt(tx: Tx, zoneId: string, at: Date): Promise<string | null> {
  const row = await tx.zoneResponsibleAssignment.findFirst({
    where: { zoneId, fromAt: { lte: at } },
    orderBy: [...ORDER],
    select: { userId: true },
  });
  return row?.userId ?? null;
}

export interface HeldPost {
  zoneId: string;
  name: string;
  kind: ZoneKind;
  parentZoneId: string | null;
}

/** A post one of the asked users held at T, with what it covers (the freeze reads it). */
export interface HeldPostAt extends HeldPost {
  userId: string;
  wilayaCodes: number[];
  communeCodes: number[];
  /** With `withCities`: the wilayas of the live cities inside this post (an area's). */
  cityWilayaCodes?: number[];
}

/**
 * The live posts, of both kinds, that each of `userIds` held at `at`, in one query (phase
 * 41a; audit 04p P1: one round trip instead of six on every sale validation). For every
 * zone whose history names one of them up to `at`: its last row at `at` (by fromAt, then
 * the row written last, then id, as `holderFromHistory`), kept when it names that user and
 * the zone was not deleted at or before `at`. By name, then id. Since phase 41a a user takes
 * at most one post of a kind, but zones written before may give him several.
 */
export async function postsHeldByAt(
  db: Tx | PrismaService['db'],
  userIds: readonly string[],
  at: Date,
  opts: { withCities?: boolean } = {},
): Promise<HeldPostAt[]> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return [];
  const tenantId = tenantContext.requireTenantId();
  // The wilayas of the cities inside each post, in the same statement (the filter lists).
  const cities = opts.withCities
    ? Prisma.sql`, ARRAY(SELECT DISTINCT w FROM field_zones c, unnest(c."wilayaCodes"::int[]) w
        WHERE c."tenantId" = ${tenantId}::uuid AND c."parentZoneId" = z.id
          AND (c."deletedAt" IS NULL OR c."deletedAt" > ${at}) ORDER BY w) AS "cityWilayaCodes"`
    : Prisma.empty;
  const rows = await db.$queryRaw<HeldPostAt[]>`
    SELECT h."userId", z.id AS "zoneId", z.name, z.kind::text AS kind, z."parentZoneId",
      z."wilayaCodes"::int[] AS "wilayaCodes", z."communeCodes"${cities}
    FROM (
      SELECT DISTINCT ON (r."zoneId") r."zoneId", r."userId"
      FROM zone_responsible_assignments r
      WHERE r."tenantId" = ${tenantId}::uuid AND r."fromAt" <= ${at}
        AND r."zoneId" IN (
          SELECT m."zoneId" FROM zone_responsible_assignments m
          WHERE m."tenantId" = ${tenantId}::uuid AND m."userId" = ANY(${ids}::uuid[])
            AND m."fromAt" <= ${at})
      ORDER BY r."zoneId", r."fromAt" DESC, r."createdAt" DESC, r.id DESC
    ) h
    JOIN field_zones z ON z.id = h."zoneId" AND z."tenantId" = ${tenantId}::uuid
    WHERE h."userId" = ANY(${ids}::uuid[]) AND (z."deletedAt" IS NULL OR z."deletedAt" > ${at})`;
  return rows.sort((a, b) => a.name.localeCompare(b.name) || a.zoneId.localeCompare(b.zoneId));
}

/** The posts of `kind` that `userId` held at `at`, by name (see `postsHeldByAt`). */
export async function postsHeldAt(
  tx: Tx,
  userId: string,
  kind: ZoneKind,
  at: Date,
): Promise<HeldPost[]> {
  return (await postsHeldByAt(tx, [userId], at))
    .filter((p) => p.kind === kind)
    .map(({ zoneId, name, kind: k, parentZoneId }) => ({ zoneId, name, kind: k, parentZoneId }));
}

/** The post of `kind` that `userId` held at `at` (the first by name if several), or null. */
export async function postHeldAt(
  tx: Tx,
  userId: string,
  kind: ZoneKind,
  at: Date,
): Promise<HeldPost | null> {
  return (await postsHeldAt(tx, userId, kind, at))[0] ?? null;
}

/** A post as the team move reads it. */
export interface PostShape {
  id: string;
  /** For an area: its live cities. */
  childIds: ReadonlySet<string>;
  /** Every commune the zone covers (a whole wilaya counts as all its communes). */
  cover: ReadonlySet<number>;
  /** The old holder also holds another live post, of any kind. */
  holderHasOtherPost: boolean;
}

/** Where a team member works now. */
export interface MemberPlace {
  /** The live zones he holds himself (a supervisor under a chef de zone). */
  holds: readonly { id: string; parentZoneId: string | null }[];
  /** His open zone assignment, if any. */
  assignment: { zoneId: string | null; communeCodes: readonly number[] } | null;
}

/**
 * Whether a member of the old holder's team works in this post, and so follows it to the
 * new holder (phase 41a):
 * - he holds this zone or a city inside it, or
 * - his open assignment is this zone, a city inside it, or communes all inside it, or
 * - he has neither a post nor an assignment (a livreur), and the old holder holds no other
 *   live post of any kind (a chef de zone who held a city as an interim keeps his area's
 *   people), so his whole team was this post's.
 */
export function worksInPost(post: PostShape, member: MemberPlace): boolean {
  if (member.holds.some((h) => h.id === post.id || h.parentZoneId === post.id)) return true;
  const a = member.assignment;
  if (a) {
    if (a.zoneId !== null) return a.zoneId === post.id || post.childIds.has(a.zoneId);
    return a.communeCodes.length > 0 && a.communeCodes.every((code) => post.cover.has(code));
  }
  return member.holds.length === 0 && !post.holderHasOtherPost;
}

/** What `writeHolder` wrote: the new holding, and the row that started the history. */
export interface HolderWrite {
  written: boolean;
  /** The current holder's row from the zone's creation, when the history had none. */
  started: { userId: string; fromAt: Date; reason: string } | null;
}

/**
 * Writes a new holding of `zone` (phase 41a), in the caller's transaction: `userId` holds
 * the post from `at` (null = vacant). `zone` is the zone as it was before the change (a
 * new zone: no responsible). A zone written before phase 41a has no history yet:
 * its current holder first gets the row the backfill would give him (from the zone's
 * creation), so the history never starts with a gap; the caller audits it. Writes nothing
 * when the holder does not change.
 */
export async function writeHolder(
  tx: Tx,
  zone: { id: string; tenantId: string; responsibleUserId: string | null; createdAt: Date },
  userId: string | null,
  at: Date,
  by: { setBy: string | null; reason: string | null },
): Promise<HolderWrite> {
  if (zone.responsibleUserId === userId) return { written: false, started: null };
  let started: HolderWrite['started'] = null;
  // The caller holds the zone lock, so this is the last row written. The new row is written
  // strictly after it: two changes in the same millisecond never tie in ORDER (a tie fell
  // to the random id, and the history could disagree with responsibleUserId).
  const last = await tx.zoneResponsibleAssignment.findFirst({
    where: { zoneId: zone.id },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  const createdAt = new Date(Math.max(Date.now(), (last?.createdAt.getTime() ?? 0) + 1));
  if (zone.responsibleUserId !== null) {
    if (last === null) {
      started = { userId: zone.responsibleUserId, fromAt: zone.createdAt, reason: BACKFILL_REASON };
      await tx.zoneResponsibleAssignment.create({
        data: { tenantId: zone.tenantId, zoneId: zone.id, ...started, setBy: null },
      });
    }
  }
  await tx.zoneResponsibleAssignment.create({
    data: { tenantId: zone.tenantId, zoneId: zone.id, userId, fromAt: at, createdAt, ...by },
  });
  return { written: true, started };
}
