import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  FIELD_SELLER_ROLES,
  type OfflineFlag,
  type OfflineInput,
  type OfflineKind,
  type OfflineListQuery,
  type OfflineMissingDto,
  type OfflineOperationPage,
  type OfflineRejectedInput,
  offlineRef,
  Role,
  SessionClientType,
  toMoneyString,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import type { CurrentUserInfo } from '../auth/auth.types';
import { ClockService } from '../clock/clock.service';
import { AppException } from '../common/app-exception';
import { tenantContext } from '../common/tenant-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { ScopeService } from '../sales-force/scope.service';
import { tourneeSellerIds } from '../tournees/tournee-scope';
import { type OfflineMetaInfo, OfflineOperationDraft } from './offline-operation';

/** Who works on the road with the app; a supervisor's work needs a connection. */
export const OFFLINE_ROLES: readonly Role[] = [...FIELD_SELLER_ROLES, Role.LIVREUR];

const MISSING_CAP = 200;
const REJECTED_CAP = 100;
/** Longer than a phone keeps figures it downloaded. */
const RECORDED_DAYS = 7;
const userRef = { select: { id: true, fullName: true } } as const;

/**
 * Operations phones recorded without a connection (phase 47). `open` and `record` run in the
 * document's own transaction: both rows exist or none, so an operation is saved once even
 * when its idempotency key was lost.
 */
@Injectable()
export class OfflineOperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly audit: AuditService,
    private readonly scope: ScopeService,
  ) {}

  /**
   * First step of the transaction, before any other lock. Two sends of one ref wait for
   * each other here; the second finds what the first saved (`existingId`).
   */
  async open(
    tx: Tx,
    kind: OfflineKind,
    input: OfflineInput & { expectedTtc?: string },
    meta: OfflineMetaInfo,
    user: CurrentUserInfo,
  ): Promise<{ op: OfflineOperationDraft; existingId: string | null }> {
    await this.assertAllowed(tx, user);
    const tenantId = tenantContext.requireTenantId();
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtextextended(${`offline:${tenantId}:${input.ref}`}, 0))`;
    const op = new OfflineOperationDraft(kind, input, meta, this.clock.now());
    const known = await tx.offlineOperation.findFirst({
      where: { OR: [{ ref: input.ref }, { deviceId: input.deviceId, seq: input.seq }] },
    });
    if (!known) return { op, existingId: null };
    if (
      known.ref !== input.ref ||
      known.kind !== kind ||
      known.userId !== user.id ||
      known.bodyHash !== meta.bodyHash
    ) {
      throw new AppException(
        ErrorCode.OFFLINE_REF_REUSED,
        'This offline reference was already recorded with other contents',
        { ref: known.ref, refType: known.refType, refId: known.refId },
      );
    }
    return { op, existingId: known.refId };
  }

  async record(
    tx: Tx,
    op: OfflineOperationDraft,
    document: { refType: string; refId: string; refNumber: string | null },
    user: CurrentUserInfo,
  ): Promise<void> {
    const { deviceId, seq, ref, expectedTtc, capturedAt } = op.input;
    const row = await tx.offlineOperation.create({
      data: {
        tenantId: tenantContext.requireTenantId(),
        deviceId,
        seq,
        ref,
        kind: op.kind,
        userId: user.id,
        capturedAt: op.capturedAt,
        receivedAt: this.clock.now(),
        ...document,
        flags: op.flags,
        expectedTtc: expectedTtc ?? null,
        bodyHash: op.meta.bodyHash,
      },
    });
    await this.audit.log(tx, {
      action: 'OFFLINE_OPERATION_RECORDED',
      entity: 'OfflineOperation',
      entityId: row.id,
      after: { ref, ...document, issued: op.issued, flags: op.flags, phoneTime: capturedAt },
    });
  }

  /** The phone tells the office what the server refused. Creates no document. */
  async reject(input: OfflineRejectedInput, user: CurrentUserInfo): Promise<{ id: string }> {
    return this.prisma.db.$transaction(async (tx) => {
      await this.assertAllowed(tx, user);
      const tenantId = tenantContext.requireTenantId();
      const where = { ref: input.ref, code: input.code };
      const { count } = await tx.offlineRejection.createMany({
        data: [
          {
            ...input,
            body: input.body as Prisma.InputJsonObject,
            tenantId,
            userId: user.id,
            capturedAt: new Date(input.capturedAt),
            receivedAt: this.clock.now(),
          },
        ],
        skipDuplicates: true,
      });
      const row = await tx.offlineRejection.findFirstOrThrow({ where, select: { id: true } });
      if (count > 0) {
        await this.audit.log(tx, {
          action: 'OFFLINE_OPERATION_REJECTED',
          entity: 'OfflineRejection',
          entityId: row.id,
          after: { ref: input.ref, kind: input.kind, code: input.code },
        });
      }
      return row;
    });
  }

  /** Owner and manager see everyone's, a team lead his team's, a field user his own. */
  async list(query: OfflineListQuery, user: CurrentUserInfo): Promise<OfflineOperationPage> {
    const reach = await tourneeSellerIds(this.scope, user);
    const ids = !query.userId
      ? reach
      : reach === null || reach.includes(query.userId)
        ? [query.userId]
        : [];
    const mine = ids ? { userId: { in: ids } } : {};
    const db = this.prisma.db;
    const rows = await db.offlineOperation.findMany({
      where: { ...mine, ...(query.toCheck ? { flags: { isEmpty: false } } : {}) },
      include: { user: userRef },
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, query.limit);
    const first = !query.cursor;
    return {
      items: page.map((r) => ({
        id: r.id,
        ref: r.ref,
        kind: r.kind,
        user: r.user,
        capturedAt: r.capturedAt.toISOString(),
        receivedAt: r.receivedAt.toISOString(),
        refType: r.refType,
        refId: r.refId,
        refNumber: r.refNumber,
        flags: r.flags as OfflineFlag[],
        expectedTtc: r.expectedTtc ? toMoneyString(r.expectedTtc.toString()) : null,
      })),
      nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
      rejected: first ? await this.openRejections(ids) : [],
      missing: first ? await this.missing(ids) : [],
    };
  }

  /** The latest refusal of each operation that has still not been recorded. */
  private async openRejections(ids: string[] | null): Promise<OfflineOperationPage['rejected']> {
    if (ids?.length === 0) return [];
    const tenantId = tenantContext.requireTenantId();
    const open = await this.prisma.db.$queryRaw<{ id: string }[]>`
      SELECT id FROM (
        SELECT DISTINCT ON (r.ref) r.id, r."receivedAt" FROM offline_rejections r
        WHERE r."tenantId" = ${tenantId}::uuid ${this.usersSql('r', ids)}
          AND NOT EXISTS (SELECT 1 FROM offline_operations o
            WHERE o."tenantId" = r."tenantId" AND o.ref = r.ref)
        ORDER BY r.ref, r."receivedAt" DESC, r.id) latest
      ORDER BY "receivedAt" DESC LIMIT ${REJECTED_CAP}`;
    const rows = await this.prisma.db.offlineRejection.findMany({
      where: { id: { in: open.map((o) => o.id) } },
      include: { user: userRef },
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
    });
    return rows.map((r) => ({
      id: r.id,
      ref: r.ref,
      kind: r.kind,
      user: r.user,
      capturedAt: r.capturedAt.toISOString(),
      receivedAt: r.receivedAt.toISOString(),
      code: r.code,
      message: r.message,
      body: r.body,
    }));
  }

  /** Numbers a device skipped: it only counts up, so a later one proves the earlier exists. */
  private async missing(ids: string[] | null): Promise<OfflineMissingDto[]> {
    if (ids?.length === 0) return [];
    const tenantId = tenantContext.requireTenantId();
    const gaps = await this.prisma.db.$queryRaw<
      {
        deviceId: string;
        userId: string;
        fullName: string;
        ref: string;
        seq: number;
        prev: number;
      }[]
    >`
      SELECT g."deviceId", g."userId", u."fullName", g.ref, g.seq, g.prev FROM (
        SELECT s.*, lag(s.seq, 1, 0) OVER (PARTITION BY s."deviceId" ORDER BY s.seq) AS prev FROM (
          SELECT "deviceId", seq, ref, "userId" FROM offline_operations o
          WHERE "tenantId" = ${tenantId}::uuid ${this.usersSql('o', ids)}
          UNION
          SELECT "deviceId", seq, ref, "userId" FROM offline_rejections r
          WHERE "tenantId" = ${tenantId}::uuid ${this.usersSql('r', ids)}) s) g
      JOIN users u ON u.id = g."userId" AND u."tenantId" = ${tenantId}::uuid
      WHERE g.seq > g.prev + 1
      ORDER BY g."deviceId", g.seq LIMIT ${MISSING_CAP}`;
    const out: OfflineMissingDto[] = [];
    for (const g of gaps) {
      for (let seq = g.prev + 1; seq < g.seq && out.length < MISSING_CAP; seq++) {
        out.push({
          ref: offlineRef(g.ref.slice(3, 7), seq),
          deviceId: g.deviceId,
          user: { id: g.userId, fullName: g.fullName },
        });
      }
    }
    return out;
  }

  private usersSql(alias: string, ids: string[] | null): Prisma.Sql {
    if (!ids) return Prisma.empty;
    const list = Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`));
    return Prisma.sql`AND ${Prisma.raw(`${alias}."userId"`)} IN (${list})`;
  }

  /**
   * The app of a field user, in a company that switched the mode on at least once. Switched
   * off since, the operations still on phones are accepted: they happened.
   */
  /** The rule of the operations, for the day download: same phone, same people. */
  async assertUser(user: CurrentUserInfo): Promise<void> {
    await this.assertAllowed(this.prisma.db, user);
  }

  /** What this phone sent lately that is recorded: its figures already count it. */
  async recordedRefs(deviceId: string, user: CurrentUserInfo): Promise<string[]> {
    const since = new Date(this.clock.now().getTime() - RECORDED_DAYS * 86_400_000);
    const rows = await this.prisma.db.offlineOperation.findMany({
      where: { deviceId, userId: user.id, receivedAt: { gte: since } },
      select: { ref: true },
      orderBy: { seq: 'asc' },
    });
    return rows.map((r) => r.ref);
  }

  /** Another phone of the company already made references with these 4 characters. */
  async prefixTaken(prefix: string, deviceId: string): Promise<boolean> {
    const where = { ref: { startsWith: `HL-${prefix}-` }, deviceId: { not: deviceId } };
    const select = { id: true } as const;
    const [operation, rejection] = await Promise.all([
      this.prisma.db.offlineOperation.findFirst({ where, select }),
      this.prisma.db.offlineRejection.findFirst({ where, select }),
    ]);
    return operation !== null || rejection !== null;
  }

  private async assertAllowed(tx: Pick<Tx, 'tenant'>, user: CurrentUserInfo): Promise<void> {
    const refuse = (rule: string) =>
      new AppException(ErrorCode.OFFLINE_NOT_ALLOWED, 'Offline operations are not allowed', {
        rule,
      });
    if (user.clientType !== SessionClientType.NATIVE) throw refuse('native_session');
    if (!OFFLINE_ROLES.includes(user.role)) throw refuse('field_role');
    const { offlineModeEnabledAt } = await tx.tenant.findUniqueOrThrow({
      where: { id: tenantContext.requireTenantId() },
      select: { offlineModeEnabledAt: true },
    });
    if (!offlineModeEnabledAt) throw refuse('mode_never_enabled');
  }
}
