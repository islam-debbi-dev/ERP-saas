import { Injectable } from '@nestjs/common';
import { ZoneKind } from '@erp/shared';
import { zoneCommuneCodes } from '@erp/shared/communes';
import { tenantContext } from '../common/tenant-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { BACKFILL_REASON, holderFromHistory, type HolderRow } from './posts';
import { type FrozenPosts, type PostZone, resolvePosts, type SellerPlace } from './team-of';

/** Rows read and written per transaction by the business-row part. */
export const POSTS_BACKFILL_BATCH = 5000;

export interface RowCounts {
  /** Rows that got a post (one of the two columns at least). */
  resolved: number;
  /** Rows scanned that stay without a post ("Sans poste"). */
  leftNull: number;
}

export interface PostsBackfillResult {
  tenants: number;
  /** Zones that got the first row of their holder history (their responsible of today). */
  holders: number;
  sales: RowCounts;
  visits: RowCounts;
}

interface ZoneRow {
  id: string;
  kind: ZoneKind;
  parentZoneId: string | null;
  wilayaCodes: number[];
  communeCodes: number[];
  deletedAt: Date | null;
}

interface AssignmentRow {
  userId: string;
  zoneId: string | null;
  communeCodes: number[];
  validFrom: Date;
  validTo: Date | null;
  createdAt: Date;
}

/**
 * One company's posts, holder history and zone assignments in memory, so a batch of old
 * rows resolves without a query per row. Answers what `postsHeldAt` and `sellerPlaceAt`
 * answer live (team-of.ts), from the same rules.
 */
export class PostIndex {
  private readonly zones = new Map<string, ZoneRow & { cover: Set<number> }>();
  private readonly history = new Map<string, HolderRow[]>();
  private readonly zonesOfUser = new Map<string, Set<string>>();
  private readonly assignments = new Map<string, AssignmentRow[]>();

  constructor(
    zones: readonly ZoneRow[],
    history: readonly (HolderRow & { zoneId: string })[],
    assignments: readonly AssignmentRow[],
  ) {
    for (const z of zones) this.zones.set(z.id, { ...z, cover: new Set(zoneCommuneCodes(z)) });
    for (const h of history) {
      this.history.set(h.zoneId, [...(this.history.get(h.zoneId) ?? []), h]);
      if (h.userId) {
        const mine = this.zonesOfUser.get(h.userId) ?? new Set<string>();
        mine.add(h.zoneId);
        this.zonesOfUser.set(h.userId, mine);
      }
    }
    for (const a of assignments) {
      this.assignments.set(a.userId, [...(this.assignments.get(a.userId) ?? []), a]);
    }
  }

  /** The live posts of `kind` that `userId` held at `at`. */
  held(userId: string | null, kind: ZoneKind, at: Date): PostZone[] {
    if (!userId) return [];
    const out: PostZone[] = [];
    for (const zoneId of this.zonesOfUser.get(userId) ?? []) {
      const z = this.zones.get(zoneId);
      if (!z || z.kind !== kind) continue;
      if (z.deletedAt && z.deletedAt.getTime() <= at.getTime()) continue;
      if (holderFromHistory(this.history.get(zoneId) ?? [], at) !== userId) continue;
      out.push({ id: z.id, parentZoneId: z.parentZoneId, cover: z.cover });
    }
    return out;
  }

  /** The zone assignment of `userId` open at `at`. */
  place(userId: string, at: Date): SellerPlace | null {
    const t = at.getTime();
    const open = (this.assignments.get(userId) ?? [])
      .filter((a) => a.validFrom.getTime() <= t && (!a.validTo || a.validTo.getTime() > t))
      .sort(
        (a, b) =>
          b.validFrom.getTime() - a.validFrom.getTime() ||
          b.createdAt.getTime() - a.createdAt.getTime(),
      )[0];
    if (!open) return null;
    const zone = open.zoneId ? this.zones.get(open.zoneId) : undefined;
    return { zoneId: open.zoneId, communes: zone ? [...zone.cover] : open.communeCodes };
  }

  /** The posts of a frozen team at `at` (`postsOf` in team-of.ts, from memory). */
  postsOf(
    team: { supervisorId: string | null; areaManagerId: string | null },
    sellerId: string | null,
    at: Date,
  ): FrozenPosts {
    const cities = this.held(team.supervisorId, ZoneKind.CITY, at);
    const areas = this.held(team.areaManagerId, ZoneKind.AREA, at);
    const choosing = cities.length > 1 || areas.length > 1;
    return resolvePosts({
      cities,
      areas,
      assignment: choosing && sellerId ? this.place(sellerId, at) : null,
    });
  }
}

interface OldRow {
  id: string;
  sellerId: string | null;
  supervisorId: string | null;
  areaManagerId: string | null;
  teamFrozenAt: Date | null;
}

const TABLES = {
  sales: { table: Prisma.raw('sales'), seller: Prisma.raw('COALESCE("sellerId", "createdBy")') },
  visits: { table: Prisma.raw('visits'), seller: Prisma.raw('"sellerId"') },
} as const;

const FIRST_ID = '00000000-0000-0000-0000-000000000000';

/**
 * One-off after the phase 41a deploy (docs/runbook.md, "Posts backfill"), in two parts:
 * 1. starts the history of every post that has a responsible and no history yet, with one
 *    row for that responsible from the zone's creation. Deleted zones too: old sales may
 *    count for them. Zones without a responsible get no row (vacant has no start to tell).
 *    A zone with any history row is never touched.
 * 2. gives old sales and visits their posts: a row with a frozen team (`teamFrozenAt` set)
 *    and no post gets the posts of that team at `teamFrozenAt`, by the rule of `teamOf`
 *    read from the history. Rows without a frozen team, or whose team held no post then,
 *    stay without a post ("Sans poste"). A row with a post is never touched.
 * A second run writes nothing.
 */
@Injectable()
export class PostsBackfillService {
  constructor(private readonly prisma: PrismaService) {}

  async run(
    options: { tenantIds?: string[]; batchSize?: number } = {},
  ): Promise<PostsBackfillResult> {
    const tenants = await tenantContext.runAsSystem(() =>
      this.prisma.db.tenant.findMany({
        where: options.tenantIds ? { id: { in: options.tenantIds } } : {},
        select: { id: true },
        orderBy: { id: 'asc' },
      }),
    );
    const batch = options.batchSize ?? POSTS_BACKFILL_BATCH;
    const result: PostsBackfillResult = {
      tenants: tenants.length,
      holders: 0,
      sales: { resolved: 0, leftNull: 0 },
      visits: { resolved: 0, leftNull: 0 },
    };
    for (const { id } of tenants) {
      await tenantContext.run({ tenantId: id }, async () => {
        result.holders += await this.holders(id);
        const index = await this.index();
        for (const name of ['sales', 'visits'] as const) {
          const counts = await this.rows(id, name, index, batch);
          result[name].resolved += counts.resolved;
          result[name].leftNull += counts.leftNull;
        }
      });
    }
    return result;
  }

  private holders(tenantId: string): Promise<number> {
    return this.prisma.db.$transaction(
      (tx) => tx.$executeRaw`
        INSERT INTO zone_responsible_assignments ("id", "tenantId", "zoneId", "userId", "fromAt", "reason")
        SELECT gen_random_uuid(), z."tenantId", z.id, z."responsibleUserId", z."createdAt", ${BACKFILL_REASON}
        FROM field_zones z
        WHERE z."tenantId" = ${tenantId}::uuid AND z."responsibleUserId" IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM zone_responsible_assignments a
            WHERE a."zoneId" = z.id AND a."tenantId" = z."tenantId"
          )`,
    );
  }

  /** The company's zones (deleted ones too), holder history and zone assignments. */
  private async index(): Promise<PostIndex> {
    const db = this.prisma.db;
    const [zones, history, assignments] = await Promise.all([
      db.fieldZone.findMany({
        select: {
          id: true,
          kind: true,
          parentZoneId: true,
          wilayaCodes: true,
          communeCodes: true,
          deletedAt: true,
        },
      }),
      db.zoneResponsibleAssignment.findMany({
        select: { id: true, zoneId: true, userId: true, fromAt: true, createdAt: true },
      }),
      db.sellerZoneAssignment.findMany({
        select: {
          userId: true,
          zoneId: true,
          communeCodes: true,
          validFrom: true,
          validTo: true,
          createdAt: true,
        },
      }),
    ]);
    return new PostIndex(zones, history, assignments);
  }

  /** Part 2 for one table, by batches of `batch` rows in id order. */
  private async rows(
    tenantId: string,
    name: keyof typeof TABLES,
    index: PostIndex,
    batch: number,
  ): Promise<RowCounts> {
    const { table, seller } = TABLES[name];
    const counts: RowCounts = { resolved: 0, leftNull: 0 };
    let cursor = FIRST_ID;
    for (;;) {
      const done = await this.prisma.db.$transaction(async (tx: Tx) => {
        const rows = await tx.$queryRaw<OldRow[]>`
          SELECT id, ${seller} AS "sellerId", "supervisorId", "areaManagerId", "teamFrozenAt"
          FROM ${table}
          WHERE "tenantId" = ${tenantId}::uuid AND id > ${cursor}::uuid
            AND "supervisorZoneId" IS NULL AND "areaZoneId" IS NULL
          ORDER BY id
          LIMIT ${batch}`;
        if (rows.length === 0) return true;
        cursor = rows[rows.length - 1]!.id;
        const ids: string[] = [];
        const sups: (string | null)[] = [];
        const areas: (string | null)[] = [];
        for (const r of rows) {
          const posts = r.teamFrozenAt ? index.postsOf(r, r.sellerId, r.teamFrozenAt) : null;
          if (!posts || (!posts.supervisorZoneId && !posts.areaZoneId)) {
            counts.leftNull += 1;
            continue;
          }
          ids.push(r.id);
          sups.push(posts.supervisorZoneId);
          areas.push(posts.areaZoneId);
        }
        if (ids.length > 0) {
          counts.resolved += await tx.$executeRaw`
            UPDATE ${table} AS r SET "supervisorZoneId" = v.sz, "areaZoneId" = v.az
            FROM unnest(${ids}::uuid[], ${sups}::uuid[], ${areas}::uuid[]) AS v(id, sz, az)
            WHERE r.id = v.id AND r."tenantId" = ${tenantId}::uuid
              AND r."supervisorZoneId" IS NULL AND r."areaZoneId" IS NULL`;
        }
        return rows.length < batch;
      });
      if (done) return counts;
    }
  }
}
