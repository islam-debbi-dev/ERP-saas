import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  type AdminPartnerLedgerQuery,
  type AdminTenantPartner,
  type AssignTenantPartnerInput,
  type CreatePartnerInput,
  DEFAULT_PARTNER_EDITIONS,
  DEFAULT_PARTNER_MAX_BALANCE,
  DEFAULT_PARTNER_SETTLEMENT_DAYS,
  effectiveSubscriptionStatus,
  ErrorCode,
  money,
  type PartnerClientDto,
  type PartnerDetailDto,
  type PartnerDto,
  type PartnerEntryKind,
  type PartnerLedgerEntryDto,
  type PartnerLedgerPageDto,
  type PartnerMovementDto,
  type PartnerOverviewDto,
  type PartnerOverviewRow,
  type PartnerResetLinkDto,
  type PartnerRole,
  partnerBalance,
  type RecordPayoutInput,
  type RecordRemittanceInput,
  type ReversePartnerEntryInput,
  type SettlementBlock,
  settlementBlock,
  SubscriptionStatus,
  toMoneyString,
  type UpdatePartnerInput,
  algiersDay,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { BillingService } from '../billing/billing.service';
import { lockPartners } from '../billing/partner-ledger';
import { AppException } from '../common/app-exception';
import type { CurrentAdminInfo } from '../admin/admin.types';
import { PlatformAuditService } from '../admin/platform-audit.service';
import { Prisma } from '../generated/prisma/client';
import type { Partner, PartnerAssignment, PartnerLedgerEntry } from '../generated/prisma/client';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { generatePartnerCode } from './partner-code';

/** The set-password link of a partner lives one week. */
const SET_PASSWORD_DAYS = 7;
const CODE_ATTEMPTS = 8;
const MANUAL_KINDS: readonly PartnerEntryKind[] = ['REMITTED', 'PAID_OUT'];

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

const isUnique = (err: unknown, field: string): boolean =>
  err instanceof Prisma.PrismaClientKnownRequestError &&
  err.code === 'P2002' &&
  JSON.stringify(err.meta ?? {}).includes(field);

/**
 * The super-admin's work on partners (phase 46): accounts, ledger, remittances, payouts,
 * reversals, and which partner has which company. Runs in the system context
 * (AdminAuthGuard). Every write is one transaction with its `PARTNER_*` platform audit row.
 * Every response is an explicit DTO.
 */
@Injectable()
export class AdminPartnersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly audit: AuditService,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  // ---------------------------------------------------------------------------
  // Accounts
  // ---------------------------------------------------------------------------

  async list(): Promise<PartnerDto[]> {
    const [partners, counts] = await Promise.all([
      this.prisma.db.partner.findMany({
        where: { deletedAt: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.db.partnerAssignment.groupBy({
        by: ['partnerId'],
        where: { validTo: null },
        _count: { _all: true },
      }),
    ]);
    const clients = new Map(counts.map((c) => [c.partnerId, c._count._all]));
    return partners.map((p) => this.toDto(p, clients.get(p.id) ?? 0));
  }

  async create(admin: CurrentAdminInfo, input: CreatePartnerInput): Promise<PartnerDto> {
    for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt += 1) {
      const code = generatePartnerCode();
      try {
        const partner = await this.prisma.db.$transaction(async (tx) => {
          const created = await tx.partner.create({
            data: {
              code,
              fullName: input.fullName,
              email: input.email,
              phone: input.phone,
              maxBalance: input.maxBalance ?? DEFAULT_PARTNER_MAX_BALANCE,
              settlementDays: input.settlementDays ?? DEFAULT_PARTNER_SETTLEMENT_DAYS,
              allowedEditions: input.allowedEditions ?? [...DEFAULT_PARTNER_EDITIONS],
              createdByAdminId: admin.id,
            },
          });
          await this.platformAudit.log(tx, {
            adminId: admin.id,
            sessionId: admin.sessionId,
            partnerId: created.id,
            action: 'PARTNER_CREATED',
            detail: { code, email: created.email, fullName: created.fullName },
          });
          return created;
        });
        return this.toDto(partner, 0);
      } catch (err) {
        if (isUnique(err, 'email')) {
          throw new AppException(ErrorCode.EMAIL_ALREADY_USED, 'This email is already used');
        }
        // A code collision: pick another code.
        if (!isUnique(err, 'code')) throw err;
      }
    }
    throw new AppException(ErrorCode.SERVER_BUSY, 'Could not generate a partner code, retry');
  }

  async detail(partnerId: string): Promise<PartnerDetailDto> {
    const partner = await this.requirePartner(this.prisma.db, partnerId);
    const rows = await this.prisma.db.partnerAssignment.findMany({
      where: { partnerId, validTo: null },
      orderBy: { validFrom: 'desc' },
    });
    const now = this.billing.now();
    const ids = rows.map((r) => r.tenantId);
    const [tenants, subs] = await Promise.all([
      this.prisma.db.tenant.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      }),
      this.prisma.db.subscription.findMany({ where: { tenantId: { in: ids } } }),
    ]);
    const names = new Map(tenants.map((t) => [t.id, t.name]));
    const subByTenant = new Map(subs.map((s) => [s.tenantId, s]));
    const clientList: PartnerClientDto[] = rows.map((r) => {
      const sub = subByTenant.get(r.tenantId);
      return {
        tenantId: r.tenantId,
        name: names.get(r.tenantId) ?? '',
        status: sub ? effectiveSubscriptionStatus(sub, now) : SubscriptionStatus.TRIAL,
        currentPeriodEnd: sub?.currentPeriodEnd.toISOString() ?? '',
        role: r.role,
        ratePercent: r.ratePercent.toFixed(2),
        since: r.validFrom.toISOString(),
      };
    });
    return { ...this.toDto(partner, rows.length), clientList };
  }

  async update(
    admin: CurrentAdminInfo,
    partnerId: string,
    input: UpdatePartnerInput,
  ): Promise<PartnerDto> {
    try {
      const updated = await this.prisma.db.$transaction(async (tx) => {
        await lockPartners(tx, [partnerId]);
        const before = await this.requirePartner(tx, partnerId);
        const data: Prisma.PartnerUpdateInput = {};
        if (input.fullName !== undefined) data.fullName = input.fullName;
        if (input.email !== undefined) data.email = input.email;
        if (input.phone !== undefined) data.phone = input.phone;
        if (input.status !== undefined) data.status = input.status;
        if (input.maxBalance !== undefined) data.maxBalance = input.maxBalance;
        if (input.settlementDays !== undefined) data.settlementDays = input.settlementDays;
        if (input.allowedEditions !== undefined) data.allowedEditions = input.allowedEditions;
        const after = await tx.partner.update({ where: { id: partnerId }, data });
        // A suspended partner is logged out everywhere at once.
        if (input.status === 'SUSPENDED' && before.status !== 'SUSPENDED') {
          await this.revokeSessions(tx, partnerId);
        }
        await this.platformAudit.log(tx, {
          adminId: admin.id,
          sessionId: admin.sessionId,
          partnerId,
          action:
            input.status !== undefined && input.status !== before.status
              ? input.status === 'SUSPENDED'
                ? 'PARTNER_SUSPENDED'
                : 'PARTNER_REACTIVATED'
              : 'PARTNER_UPDATED',
          detail: { input, before: this.snapshot(before), after: this.snapshot(after) },
        });
        return after;
      });
      return this.toDto(updated, await this.clientCount(partnerId));
    } catch (err) {
      if (isUnique(err, 'email')) {
        throw new AppException(ErrorCode.EMAIL_ALREADY_USED, 'This email is already used');
      }
      throw err;
    }
  }

  /** A fresh one-time link to set the password. The token is returned once, only its hash is kept. */
  async resetPassword(admin: CurrentAdminInfo, partnerId: string): Promise<PartnerResetLinkDto> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(this.billing.now().getTime() + SET_PASSWORD_DAYS * 86_400_000);
    await this.prisma.db.$transaction(async (tx) => {
      await lockPartners(tx, [partnerId]);
      await this.requirePartner(tx, partnerId);
      await tx.partner.update({
        where: { id: partnerId },
        data: { setPasswordTokenHash: sha256(token), setPasswordExpiresAt: expiresAt },
      });
      await this.revokeSessions(tx, partnerId);
      await this.platformAudit.log(tx, {
        adminId: admin.id,
        sessionId: admin.sessionId,
        partnerId,
        action: 'PARTNER_PASSWORD_RESET',
        detail: { expiresAt: expiresAt.toISOString() },
      });
    });
    return {
      url: `/partenaire/mot-de-passe?token=${encodeURIComponent(token)}`,
      expiresAt: expiresAt.toISOString(),
    };
  }

  /** Soft delete. Refused while he still has a company. */
  async remove(admin: CurrentAdminInfo, partnerId: string): Promise<void> {
    await this.prisma.db.$transaction(async (tx) => {
      await lockPartners(tx, [partnerId]);
      await this.requirePartner(tx, partnerId);
      const open = await tx.partnerAssignment.count({ where: { partnerId, validTo: null } });
      if (open > 0) {
        throw new AppException(
          ErrorCode.CONFLICT,
          'This partner still has companies: reassign them first',
          { openAssignments: open },
        );
      }
      await tx.partner.update({
        where: { id: partnerId },
        data: {
          deletedAt: this.billing.now(),
          setPasswordTokenHash: null,
          setPasswordExpiresAt: null,
        },
      });
      await this.revokeSessions(tx, partnerId);
      await this.platformAudit.log(tx, {
        adminId: admin.id,
        sessionId: admin.sessionId,
        partnerId,
        action: 'PARTNER_DELETED',
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Ledger
  // ---------------------------------------------------------------------------

  async ledger(partnerId: string, query: AdminPartnerLedgerQuery): Promise<PartnerLedgerPageDto> {
    const partner = await this.requirePartner(this.prisma.db, partnerId);
    const all = await this.prisma.db.partnerLedgerEntry.findMany({
      where: { partnerId },
      select: { id: true, kind: true, amount: true, createdAt: true, reversesId: true },
    });
    const account = this.account(partner, all);

    let where: Prisma.PartnerLedgerEntryWhereInput = { partnerId };
    if (query.cursor) {
      const at = await this.prisma.db.partnerLedgerEntry.findFirst({
        where: { id: query.cursor, partnerId },
        select: { createdAt: true, id: true },
      });
      if (!at) throw new AppException(ErrorCode.VALIDATION_FAILED, 'Unknown cursor');
      where = {
        partnerId,
        OR: [{ createdAt: { lt: at.createdAt } }, { createdAt: at.createdAt, id: { lt: at.id } }],
      };
    }
    const rows = await this.prisma.db.partnerLedgerEntry.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const reversed = new Set(all.map((e) => e.reversesId).filter((v): v is string => v !== null));
    return {
      items: page.map((e) => this.entryDto(e, reversed.has(e.id))),
      nextCursor: rows.length > query.limit ? page[page.length - 1]!.id : null,
      balance: account.balance,
      settlementBlock: account.block,
      maxBalance: partner.maxBalance.toFixed(2),
      settlementDays: partner.settlementDays,
    };
  }

  /** REMITTED (the partner handed money over, negative) or PAID_OUT (Debvora paid him, positive). */
  async recordMovement(
    admin: CurrentAdminInfo,
    partnerId: string,
    kind: 'REMITTED' | 'PAID_OUT',
    input: RecordRemittanceInput | RecordPayoutInput,
    idempotencyKey: string,
  ): Promise<{ result: PartnerMovementDto; replayed: boolean }> {
    await this.requirePartner(this.prisma.db, partnerId);
    const replay = () => this.replayOf(partnerId, kind, idempotencyKey);
    const first = await replay();
    if (first) return { result: first, replayed: true };
    const amount = toMoneyString(input.amount);
    try {
      const entry = await this.prisma.db.$transaction(async (tx) => {
        await lockPartners(tx, [partnerId]);
        await this.requirePartner(tx, partnerId);
        const created = await tx.partnerLedgerEntry.create({
          data: {
            partnerId,
            kind,
            amount: kind === 'REMITTED' ? money(amount).neg().toFixed(2) : amount,
            method: input.method,
            reference: input.reference,
            note: input.note,
            createdByKind: 'ADMIN',
            createdById: admin.id,
            idempotencyKey,
          },
        });
        await this.platformAudit.log(tx, {
          adminId: admin.id,
          sessionId: admin.sessionId,
          partnerId,
          action: kind === 'REMITTED' ? 'PARTNER_REMITTANCE_RECORDED' : 'PARTNER_PAYOUT_RECORDED',
          detail: {
            entryId: created.id,
            amount,
            method: input.method,
            reference: input.reference,
            note: input.note,
          },
        });
        return created;
      });
      return { result: { entry: this.entryDto(entry, false) }, replayed: false };
    } catch (err) {
      // The same key sent twice at once: the second one finds the first one's row.
      if (isUnique(err, 'idempotencyKey')) {
        const again = await replay();
        if (again) return { result: again, replayed: true };
      }
      throw err;
    }
  }

  /**
   * Reverses a remittance or a payout with the opposite entry. Collections and commissions
   * are never reversed by hand: cancelling the subscription payment does it for both.
   */
  async reverseEntry(
    admin: CurrentAdminInfo,
    partnerId: string,
    entryId: string,
    input: ReversePartnerEntryInput,
    idempotencyKey: string,
  ): Promise<{ result: PartnerMovementDto; replayed: boolean }> {
    await this.requirePartner(this.prisma.db, partnerId);
    const replay = () => this.replayOf(partnerId, 'REVERSAL', idempotencyKey, entryId);
    const first = await replay();
    if (first) return { result: first, replayed: true };
    try {
      const entry = await this.prisma.db.$transaction(async (tx) => {
        await lockPartners(tx, [partnerId]);
        await this.requirePartner(tx, partnerId);
        const target = await tx.partnerLedgerEntry.findFirst({ where: { id: entryId, partnerId } });
        if (!target) throw new AppException(ErrorCode.NOT_FOUND, 'Ledger entry not found');
        if (!MANUAL_KINDS.includes(target.kind)) {
          throw new AppException(
            ErrorCode.VALIDATION_FAILED,
            'Only a remittance or a payout can be reversed here; cancel the payment instead',
          );
        }
        const done = await tx.partnerLedgerEntry.findFirst({
          where: { reversesId: entryId },
          select: { id: true },
        });
        if (done) {
          throw new AppException(ErrorCode.CONFLICT, 'This entry is already reversed');
        }
        const created = await tx.partnerLedgerEntry.create({
          data: {
            partnerId,
            tenantId: target.tenantId,
            kind: 'REVERSAL',
            amount: money(target.amount.toString()).neg().toFixed(2),
            reversesId: target.id,
            method: target.method,
            reference: target.reference,
            note: input.reason,
            createdByKind: 'ADMIN',
            createdById: admin.id,
            idempotencyKey,
          },
        });
        await this.platformAudit.log(tx, {
          adminId: admin.id,
          sessionId: admin.sessionId,
          partnerId,
          action: 'PARTNER_ENTRY_REVERSED',
          detail: {
            entryId: created.id,
            reversesId: target.id,
            kind: target.kind,
            amount: target.amount.toFixed(2),
            reason: input.reason,
          },
        });
        return created;
      });
      return { result: { entry: this.entryDto(entry, false) }, replayed: false };
    } catch (err) {
      if (isUnique(err, 'idempotencyKey')) {
        const again = await replay();
        if (again) return { result: again, replayed: true };
      }
      // Two reversals of the same entry at once (different keys): the unique index refuses the second.
      if (isUnique(err, 'reversesId')) {
        throw new AppException(ErrorCode.CONFLICT, 'This entry is already reversed');
      }
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // Company assignment
  // ---------------------------------------------------------------------------

  /**
   * Gives a company to a partner, changes his role or rate, or removes him: closes the
   * current row and opens the new one in one transaction. Sending what is already true
   * changes nothing (no new row, no audit row).
   */
  async assign(
    admin: CurrentAdminInfo,
    tenantId: string,
    input: AssignTenantPartnerInput,
  ): Promise<{ partner: AdminTenantPartner | null }> {
    const tenant = await this.prisma.db.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true },
    });
    if (!tenant) throw new AppException(ErrorCode.NOT_FOUND, 'Tenant not found');
    if (input.partnerId) await this.requirePartner(this.prisma.db, input.partnerId);

    await this.prisma.db.$transaction(async (tx) => {
      const seen = await tx.partnerAssignment.findFirst({ where: { tenantId, validTo: null } });
      // Partners first (by id), then the tenant: the order recordPayment uses.
      await lockPartners(tx, [
        ...(input.partnerId ? [input.partnerId] : []),
        ...(seen ? [seen.partnerId] : []),
      ]);
      await tx.$queryRaw`SELECT id FROM tenants WHERE id = ${tenantId}::uuid FOR NO KEY UPDATE`;
      const current = await tx.partnerAssignment.findFirst({ where: { tenantId, validTo: null } });
      if (current && current.partnerId !== seen?.partnerId) {
        await lockPartners(tx, [current.partnerId]);
      }
      const rate = input.ratePercent;
      const same =
        current &&
        input.partnerId === current.partnerId &&
        input.role === current.role &&
        current.ratePercent.toFixed(2) === rate;
      if (same || (!current && !input.partnerId)) return;

      const now = this.billing.now();
      if (current) {
        await tx.partnerAssignment.update({ where: { id: current.id }, data: { validTo: now } });
      }
      let action = 'PARTNER_ASSIGNED';
      if (!input.partnerId) action = 'PARTNER_UNASSIGNED';
      else if (current) action = 'PARTNER_ASSIGNMENT_CHANGED';
      if (input.partnerId) {
        await tx.partnerAssignment.create({
          data: {
            tenantId,
            partnerId: input.partnerId,
            role: input.role,
            ratePercent: rate,
            validFrom: now,
            createdByKind: 'ADMIN',
            createdById: admin.id,
            reason: input.reason,
          },
        });
      }
      const view = (a: PartnerAssignment | null) =>
        a && { partnerId: a.partnerId, role: a.role, ratePercent: a.ratePercent.toFixed(2) };
      const before = view(current);
      const after = input.partnerId
        ? { partnerId: input.partnerId, role: input.role, ratePercent: rate }
        : null;
      await this.platformAudit.log(tx, {
        adminId: admin.id,
        sessionId: admin.sessionId,
        tenantId,
        partnerId: input.partnerId ?? current?.partnerId ?? null,
        action,
        detail: { reason: input.reason, before, after },
      });
      await this.audit.log(tx, {
        tenantId,
        userId: null,
        action,
        entity: 'Tenant',
        entityId: tenantId,
        before,
        after: { ...after, by: admin.email, reason: input.reason },
      });
    });
    return { partner: (await this.partnersOf([tenantId])).get(tenantId) ?? null };
  }

  /** The current partner of each company, for the company list and page. */
  async partnersOf(tenantIds?: readonly string[]): Promise<Map<string, AdminTenantPartner>> {
    const rows = await this.prisma.db.partnerAssignment.findMany({
      where: { validTo: null, ...(tenantIds ? { tenantId: { in: [...tenantIds] } } : {}) },
      include: { partner: { select: { id: true, code: true, fullName: true } } },
    });
    return new Map(
      rows.map((r) => [
        r.tenantId,
        {
          id: r.partner.id,
          code: r.partner.code,
          name: r.partner.fullName,
          role: r.role,
          ratePercent: r.ratePercent.toFixed(2),
        },
      ]),
    );
  }

  // ---------------------------------------------------------------------------
  // Overview
  // ---------------------------------------------------------------------------

  async overview(): Promise<PartnerOverviewDto> {
    const now = this.billing.now();
    const monthStart = `${algiersDay(now).slice(0, 7)}-01`;
    const [partners, assignments, entries] = await Promise.all([
      this.prisma.db.partner.findMany({
        where: { deletedAt: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.db.partnerAssignment.findMany({ where: { validTo: null } }),
      this.prisma.db.partnerLedgerEntry.findMany({
        select: {
          id: true,
          partnerId: true,
          kind: true,
          amount: true,
          createdAt: true,
          reversesId: true,
        },
      }),
    ]);
    const subs = await this.prisma.db.subscription.findMany({
      where: { tenantId: { in: assignments.map((a) => a.tenantId) } },
    });
    const statusOf = new Map(subs.map((s) => [s.tenantId, effectiveSubscriptionStatus(s, now)]));
    const reversed = new Set(
      entries.map((e) => e.reversesId).filter((v): v is string => v !== null),
    );

    let due = money('0');
    let held = money('0');
    const rows: PartnerOverviewRow[] = partners.map((p) => {
      const mine = entries.filter((e) => e.partnerId === p.id);
      const clients = { total: 0, paying: 0, trial: 0, late: 0 };
      for (const a of assignments.filter((x) => x.partnerId === p.id)) {
        clients.total += 1;
        const status = statusOf.get(a.tenantId) ?? SubscriptionStatus.TRIAL;
        if (status === SubscriptionStatus.ACTIVE) clients.paying += 1;
        else if (status === SubscriptionStatus.TRIAL) clients.trial += 1;
        else clients.late += 1;
      }
      // This month's figures ignore entries that were reversed (a cancelled payment).
      const thisMonth = (kind: PartnerEntryKind) =>
        mine.filter(
          (e) => e.kind === kind && !reversed.has(e.id) && algiersDay(e.createdAt) >= monthStart,
        );
      const collected = thisMonth('COLLECTED').reduce(
        (acc, e) => acc.plus(money(e.amount.toString())),
        money('0'),
      );
      const commissions = thisMonth('COMMISSION').reduce(
        (acc, e) => acc.plus(money(e.amount.toString()).neg()),
        money('0'),
      );
      const account = this.account(p, mine);
      const balance = money(account.balance);
      if (balance.gt(0)) held = held.plus(balance);
      else due = due.plus(balance.neg());
      return {
        id: p.id,
        code: p.code,
        fullName: p.fullName,
        status: p.status,
        clients,
        collectedThisMonth: toMoneyString(collected),
        commissionsThisMonth: toMoneyString(commissions),
        balance: account.balance,
        blocked: account.block,
      };
    });
    return {
      partners: rows,
      totals: { commissionsDue: toMoneyString(due), moneyHeld: toMoneyString(held) },
    };
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private async requirePartner(db: Pick<Tx, 'partner'>, id: string): Promise<Partner> {
    const partner = await db.partner.findFirst({ where: { id, deletedAt: null } });
    if (!partner) throw new AppException(ErrorCode.PARTNER_NOT_FOUND, 'Partner not found');
    return partner;
  }

  private revokeSessions(tx: Tx, partnerId: string) {
    return tx.partnerSession.updateMany({
      where: { partnerId, revokedAt: null },
      data: { revokedAt: this.billing.now() },
    });
  }

  private clientCount(partnerId: string): Promise<number> {
    return this.prisma.db.partnerAssignment.count({ where: { partnerId, validTo: null } });
  }

  private account(
    partner: Pick<Partner, 'maxBalance' | 'settlementDays'>,
    entries: readonly {
      id: string;
      kind: PartnerEntryKind;
      amount: Prisma.Decimal;
      createdAt: Date;
      reversesId: string | null;
    }[],
  ): { balance: string; block: SettlementBlock | null } {
    const like = entries.map((e) => ({
      id: e.id,
      kind: e.kind,
      amount: e.amount.toFixed(2),
      createdAt: e.createdAt,
      reversesId: e.reversesId,
    }));
    const balance = partnerBalance(like);
    return {
      balance,
      block: settlementBlock({
        balance,
        maxBalance: partner.maxBalance.toFixed(2),
        settlementDays: partner.settlementDays,
        entries: like,
        now: this.billing.now(),
      }),
    };
  }

  /** The stored result of a movement already recorded with this key, or null. */
  private async replayOf(
    partnerId: string,
    kind: PartnerEntryKind,
    idempotencyKey: string,
    reversesId?: string,
  ): Promise<PartnerMovementDto | null> {
    const row = await this.prisma.db.partnerLedgerEntry.findUnique({ where: { idempotencyKey } });
    if (!row) return null;
    if (
      row.partnerId !== partnerId ||
      row.kind !== kind ||
      (reversesId !== undefined && row.reversesId !== reversesId)
    ) {
      throw new AppException(
        ErrorCode.IDEMPOTENCY_KEY_REUSED,
        'This Idempotency-Key was used for another request',
      );
    }
    const reversal = await this.prisma.db.partnerLedgerEntry.findFirst({
      where: { reversesId: row.id },
      select: { id: true },
    });
    return { entry: this.entryDto(row, reversal !== null) };
  }

  private entryDto(e: PartnerLedgerEntry, reversed: boolean): PartnerLedgerEntryDto {
    return {
      id: e.id,
      kind: e.kind,
      amount: e.amount.toFixed(2),
      baseAmount: e.baseAmount?.toFixed(2) ?? null,
      ratePercent: e.ratePercent?.toFixed(2) ?? null,
      tenantId: e.tenantId,
      subscriptionPaymentId: e.subscriptionPaymentId,
      reversesId: e.reversesId,
      reversed,
      method: e.method,
      reference: e.reference,
      note: e.note,
      createdByKind: e.createdByKind,
      createdAt: e.createdAt.toISOString(),
    };
  }

  private toDto(p: Partner, clients: number): PartnerDto {
    return {
      id: p.id,
      code: p.code,
      fullName: p.fullName,
      email: p.email,
      phone: p.phone,
      status: p.status,
      maxBalance: p.maxBalance.toFixed(2),
      settlementDays: p.settlementDays,
      allowedEditions: p.allowedEditions,
      hasPassword: p.passwordHash !== null,
      clients,
      createdAt: p.createdAt.toISOString(),
    };
  }

  /** What an audit row keeps of a partner: no hash, no token. */
  private snapshot(p: Partner) {
    return {
      fullName: p.fullName,
      email: p.email,
      phone: p.phone,
      status: p.status,
      maxBalance: p.maxBalance.toFixed(2),
      settlementDays: p.settlementDays,
      allowedEditions: p.allowedEditions,
    };
  }
}

export type { PartnerRole };
