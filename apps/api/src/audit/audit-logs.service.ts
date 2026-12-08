import { Injectable } from '@nestjs/common';
import { type AuditLogDto, type AuditLogPage, type AuditLogQuery, Permission } from '@erp/shared';
import type { CurrentUserInfo } from '../auth/auth.types';
import { can } from '../auth/permissions';
import { algiersRange } from '../common/algiers';
import { tenantContext } from '../common/tenant-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ScopeService, type WarehouseScope } from '../sales-force/scope.service';
import { auditReachSql } from './audit-reach';

/** Journal lines that carry pay: not there without SALARY_VIEW (phase 31). */
export const PAY_AUDIT_ENTITIES = [
  'EmployeeSalary',
  'EmployeeAdvance',
  'EmployeeLedgerEntry',
  'EmployeePayItem',
  'PayrollRun',
  'SalaryPayment',
];

/** Read side of the audit log. There is no write or delete path: rows are append-only. */
@Injectable()
export class AuditLogsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
  ) {}

  async list(query: AuditLogQuery, user: CurrentUserInfo): Promise<AuditLogPage> {
    const rows = await this.rows(query, user);
    const page = rows.slice(0, query.limit);
    const ids = [...new Set(page.map((r) => r.userId).filter((u): u is string => Boolean(u)))];
    const users = await this.prisma.db.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, fullName: true },
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    return {
      items: page.map((r): AuditLogDto => ({
        id: r.id,
        createdAt: r.createdAt.toISOString(),
        user: r.userId ? (byId.get(r.userId) ?? null) : null,
        deviceName: r.deviceName,
        ip: r.ip,
        action: r.action,
        entity: r.entity,
        entityId: r.entityId,
        before: r.before,
        after: r.after,
      })),
      nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
    };
  }

  /** Distinct entities and actions this user can list, for the filters. */
  async facets(user: CurrentUserInfo): Promise<{ entities: string[]; actions: string[] }> {
    const units = await this.scope.warehouses(user);
    const { warehouseIds } = units;
    if (!warehouseIds) {
      const where = this.payWhere(user);
      const [entities, actions] = await Promise.all([
        this.prisma.db.auditLog.groupBy({ by: ['entity'], where, orderBy: { entity: 'asc' } }),
        this.prisma.db.auditLog.groupBy({ by: ['action'], where, orderBy: { action: 'asc' } }),
      ]);
      return { entities: entities.map((e) => e.entity), actions: actions.map((a) => a.action) };
    }
    const where = this.reachWhere({ ...units, warehouseIds }, user);
    const pairs = await this.prisma.db.$queryRaw<{ entity: string; action: string }[]>`
      SELECT DISTINCT a.entity, a.action FROM audit_logs a WHERE ${where}`;
    return {
      entities: [...new Set(pairs.map((p) => p.entity))].sort(),
      actions: [...new Set(pairs.map((p) => p.action))].sort(),
    };
  }

  /** One page and one row more, newest first. */
  private async rows(query: AuditLogQuery, user: CurrentUserInfo) {
    const createdAt: Prisma.DateTimeFilter = {};
    if (query.from) createdAt.gte = algiersRange(query.from, query.from).start;
    if (query.to) createdAt.lt = algiersRange(query.to, query.to).end;
    const orderBy: Prisma.AuditLogOrderByWithRelationInput[] = [
      { createdAt: 'desc' },
      { id: 'desc' },
    ];
    const units = await this.scope.warehouses(user);
    const { warehouseIds } = units;
    if (!warehouseIds) {
      return this.prisma.db.auditLog.findMany({
        where: {
          ...(query.userId ? { userId: query.userId } : {}),
          AND: [query.entity ? { entity: query.entity } : {}, this.payWhere(user)],
          ...(query.action ? { action: query.action } : {}),
          ...(query.from || query.to ? { createdAt } : {}),
        },
        orderBy,
        take: query.limit + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      });
    }
    // The dépôt reach joins other tables: the ids of the page come from SQL, same order.
    const and = [this.reachWhere({ ...units, warehouseIds }, user)];
    if (query.userId) and.push(Prisma.sql`a."userId" = ${query.userId}::uuid`);
    if (query.entity) and.push(Prisma.sql`a.entity = ${query.entity}`);
    if (query.action) and.push(Prisma.sql`a.action = ${query.action}`);
    if (createdAt.gte) and.push(Prisma.sql`a."createdAt" >= ${createdAt.gte}`);
    if (createdAt.lt) and.push(Prisma.sql`a."createdAt" < ${createdAt.lt}`);
    if (query.cursor) {
      and.push(Prisma.sql`(a."createdAt", a.id) < (SELECT c."createdAt", c.id FROM audit_logs c
        WHERE c.id = ${query.cursor}::uuid AND c."tenantId" = a."tenantId")`);
    }
    const ids = await this.prisma.db.$queryRaw<{ id: string }[]>`
      SELECT a.id FROM audit_logs a
      WHERE ${Prisma.join(and, ' AND ')}
      ORDER BY a."createdAt" DESC, a.id DESC
      LIMIT ${query.limit + 1}`;
    return this.prisma.db.auditLog.findMany({
      where: { id: { in: ids.map((r) => r.id) } },
      orderBy,
    });
  }

  /** The tenant, the dépôt reach and the pay rule, on `audit_logs a`. */
  private reachWhere(
    units: WarehouseScope & { warehouseIds: string[] },
    user: CurrentUserInfo,
  ): Prisma.Sql {
    const pay = can(user, Permission.SALARY_VIEW)
      ? Prisma.sql`TRUE`
      : Prisma.sql`a.entity <> ALL(${PAY_AUDIT_ENTITIES}::text[])`;
    return Prisma.sql`a."tenantId" = ${tenantContext.requireTenantId()}::uuid AND ${pay}
      AND ${auditReachSql(this.scope, units, user)}`;
  }

  private payWhere(user: CurrentUserInfo): Prisma.AuditLogWhereInput {
    return can(user, Permission.SALARY_VIEW) ? {} : { entity: { notIn: PAY_AUDIT_ENTITIES } };
  }
}
