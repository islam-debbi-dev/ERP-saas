import { Injectable } from '@nestjs/common';
import { tenantContext } from '../common/tenant-context';
import { PrismaService } from '../prisma/prisma.service';
import { BACKFILL_REASON } from './posts';

export interface PostsBackfillResult {
  tenants: number;
  /** Zones that got the first row of their history (their responsible of today). */
  holders: number;
}

/**
 * One-off after the phase 41a deploy (docs/runbook.md, "Posts backfill"): starts the
 * history of every post that has a responsible and no history yet, with one row for that
 * responsible from the zone's creation. Deleted zones too: old sales may count for them.
 * Zones without a responsible get no row (vacant has no start to tell). A zone with any
 * history row is never touched, so a second run writes nothing.
 */
@Injectable()
export class PostsBackfillService {
  constructor(private readonly prisma: PrismaService) {}

  async run(options: { tenantIds?: string[] } = {}): Promise<PostsBackfillResult> {
    const tenants = await tenantContext.runAsSystem(() =>
      this.prisma.db.tenant.findMany({
        where: options.tenantIds ? { id: { in: options.tenantIds } } : {},
        select: { id: true },
        orderBy: { id: 'asc' },
      }),
    );
    const result: PostsBackfillResult = { tenants: tenants.length, holders: 0 };
    for (const { id } of tenants) {
      result.holders += await tenantContext.run({ tenantId: id }, () => this.holders(id));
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
}
