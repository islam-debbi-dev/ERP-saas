import { Injectable } from '@nestjs/common';
import {
  type AdminAuditPage,
  type AdminAuditQuery,
  type AdminTenantUsage,
  effectiveFeatures,
  effectiveLimits,
  ErrorCode,
  FEATURES,
  seatsUsed,
} from '@erp/shared';
import { BillingService } from '../billing/billing.service';
import { algiersMonth } from '../assistant/usage-math';
import { AppException } from '../common/app-exception';
import { PrismaService } from '../prisma/prisma.service';
import { moduleRowCounts } from './module-data';

/** What the super-admin reads about one company: its usage and its history. */
@Injectable()
export class AdminTenantUsageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
  ) {}

  async usage(tenantId: string): Promise<AdminTenantUsage> {
    const tenant = await this.requireTenant(tenantId);
    const { start, end } = algiersMonth(this.billing.now());
    const [sub, usage, counts, questions, sessions, lastSale] = await Promise.all([
      this.billing.load(this.prisma.db, tenantId),
      this.billing.usage(tenantId),
      moduleRowCounts(this.prisma.db, tenantId, FEATURES),
      // As the monthly quota counts them (assistant.service).
      this.prisma.db.assistantMessage.count({
        where: {
          tenantId,
          role: 'USER',
          configScope: 'PLATFORM',
          createdAt: { gte: start, lt: end },
        },
      }),
      this.prisma.db.session.aggregate({
        where: { tenantId },
        _max: { createdAt: true, lastUsedAt: true },
      }),
      this.prisma.db.sale.aggregate({
        where: { tenantId, status: 'VALIDATED' },
        _max: { validatedAt: true },
      }),
    ]);
    const limits = effectiveLimits(sub, sub.grid);
    const office = usage.officeUsers;
    const field = usage.fieldUsers;
    const enabled = effectiveFeatures(sub.edition, tenant.featureGrants, tenant.featureRevokes);
    return {
      quantities: {
        vehicles: { used: usage.vehicles, limit: limits.vehicles },
        warehouses: { used: usage.warehouses, limit: limits.warehouses },
        seats: {
          used: seatsUsed({ office, field }, sub, sub.grid),
          limit: limits.seats,
          office,
          field,
          freeField: limits.fieldUsers,
        },
      },
      officeUsers: office,
      fieldUsers: field,
      products: usage.products,
      documentsThisMonth: usage.documentsThisMonth,
      aiQuestionsThisMonth: questions,
      aiQuestionsPerMonth: limits.aiQuestionsPerMonth,
      lastLoginAt: sessions._max.createdAt?.toISOString() ?? null,
      lastActivityAt: sessions._max.lastUsedAt?.toISOString() ?? null,
      lastValidatedDocumentAt: lastSale._max.validatedAt?.toISOString() ?? null,
      modules: FEATURES.map((feature) => ({
        feature,
        enabled: enabled.includes(feature),
        counts: counts.get(feature) ?? [],
      })),
    };
  }

  /** The platform audit rows of one company, newest first. */
  async history(tenantId: string, query: AdminAuditQuery): Promise<AdminAuditPage> {
    await this.requireTenant(tenantId);
    if (query.cursor) {
      const known = await this.prisma.db.platformAuditLog.findFirst({
        where: { id: query.cursor, tenantId },
        select: { id: true },
      });
      if (!known) throw new AppException(ErrorCode.VALIDATION_FAILED, 'Unknown cursor');
    }
    const rows = await this.prisma.db.platformAuditLog.findMany({
      where: { tenantId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, query.limit);
    const admins = await this.prisma.db.platformAdmin.findMany({
      where: { id: { in: page.flatMap((r) => (r.adminId ? [r.adminId] : [])) } },
      select: { id: true, fullName: true },
    });
    const names = new Map(admins.map((a) => [a.id, a.fullName]));
    return {
      items: page.map((r) => ({
        id: r.id,
        action: r.action,
        detail: r.detail,
        adminName: (r.adminId && names.get(r.adminId)) || null,
        createdAt: r.createdAt.toISOString(),
      })),
      nextCursor: rows.length > query.limit ? (page[page.length - 1]?.id ?? null) : null,
    };
  }

  private async requireTenant(tenantId: string) {
    const tenant = await this.prisma.db.tenant.findUnique({
      where: { id: tenantId },
      select: { featureGrants: true, featureRevokes: true },
    });
    if (!tenant) throw new AppException(ErrorCode.NOT_FOUND, 'Tenant not found');
    return tenant;
  }
}
