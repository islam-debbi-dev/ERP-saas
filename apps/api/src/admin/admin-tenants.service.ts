import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  type AdminTenantDetail,
  effectiveFeatures,
  ErrorCode,
  type ImpersonationResponse,
  money,
  prorataAmount,
  type CancelSubscriptionPaymentInput,
  type RecordSubscriptionPaymentInput,
  Role,
  seatsUsed,
  type RepriceSubscriptionInput,
  type SubscriptionPreview,
  type SubscriptionSummary,
  type UpdateSubscriptionInput,
  type AiProviderConfigDto,
  type AiProviderConfigInput,
} from '@erp/shared';
import { AiConfigService } from '../assistant/ai-config.service';
import { AuditService } from '../audit/audit.service';
import type { AccessTokenPayload } from '../auth/auth.types';
import {
  BillingService,
  type PlannedChange,
  priceOf,
  prorataApplies,
} from '../billing/billing.service';
import { FeaturesService } from '../billing/features.service';
import { AppException } from '../common/app-exception';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AdminPartnersService } from '../partners/admin-partners.service';
import type { CurrentAdminInfo } from './admin.types';
import { moduleRowCounts } from './module-data';
import { PlatformAuditService } from './platform-audit.service';

/** A read-only view lasts 30 minutes and is never refreshed. */
export const IMPERSONATION_TTL_SECONDS = 30 * 60;

/**
 * The super-admin's work on one tenant: detail, record a payment, change or reprice the
 * subscription (and preview it), open a read-only view. Runs in the system context (AdminAuthGuard), so
 * every query names its tenant. Each action goes to the platform audit log, and the
 * ones that touch a tenant also to that tenant's own journal.
 */
@Injectable()
export class AdminTenantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly features: FeaturesService,
    private readonly audit: AuditService,
    private readonly platformAudit: PlatformAuditService,
    private readonly jwt: JwtService,
    private readonly aiConfig: AiConfigService,
    private readonly partners: AdminPartnersService,
  ) {}

  async detail(tenantId: string): Promise<AdminTenantDetail> {
    const tenant = await this.prisma.db.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new AppException(ErrorCode.NOT_FOUND, 'Tenant not found');
    const [summary, sub, editions, owner, activity, partner] = await Promise.all([
      this.billing.summary(tenantId),
      this.billing.load(this.prisma.db, tenantId),
      this.billing.editions(),
      this.owner(tenantId),
      this.prisma.db.session.aggregate({ where: { tenantId }, _max: { lastUsedAt: true } }),
      this.partners.partnersOf([tenantId]),
    ]);
    return {
      ...summary,
      id: tenant.id,
      name: tenant.name,
      raisonSociale: tenant.raisonSociale,
      telephone: tenant.telephone,
      allowTenantAiKey: tenant.allowTenantAiKey,
      owner: owner && { fullName: owner.fullName, email: owner.email, phone: owner.phone },
      createdAt: tenant.createdAt.toISOString(),
      lastActivityAt: activity._max.lastUsedAt?.toISOString() ?? null,
      adminNote: sub.adminNote,
      currentGridPrice: priceOf(sub).currentGridPrice,
      editions,
      partner: partner.get(tenantId) ?? null,
    };
  }

  /**
   * Records a manual payment and extends the period, in one transaction. The
   * Idempotency-Key makes a double click or a retried request record it once.
   */
  async recordPayment(
    admin: CurrentAdminInfo,
    tenantId: string,
    input: RecordSubscriptionPaymentInput,
    idempotencyKey: string,
  ): Promise<{ summary: SubscriptionSummary; replayed: boolean }> {
    await this.requireTenant(tenantId);
    const replay = await this.replayed(tenantId, idempotencyKey);
    if (replay) return replay;
    try {
      await this.prisma.db.$transaction(async (tx) => {
        const change = await this.billing.recordPayment(
          tx,
          tenantId,
          { adminId: admin.id },
          input,
          idempotencyKey,
        );
        const detail = {
          paymentId: change.payment.id,
          amount: input.amount,
          method: input.method,
          kind: change.payment.kind,
          months: change.payment.months,
          reference: input.reference,
          before: change.before,
          after: change.after,
        };
        await this.platformAudit.log(tx, {
          adminId: admin.id,
          sessionId: admin.sessionId,
          tenantId,
          action: 'SUBSCRIPTION_PAYMENT_RECORDED',
          detail,
        });
        await this.audit.log(tx, {
          tenantId,
          userId: null,
          action: 'SUBSCRIPTION_PAYMENT_RECORDED',
          entity: 'Subscription',
          entityId: change.payment.id,
          before: change.before,
          after: {
            ...change.after,
            amount: input.amount,
            method: input.method,
            kind: change.payment.kind,
            by: admin.email,
          },
        });
      });
    } catch (err) {
      // The same key sent twice at once: the unique key let one through.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const again = await this.replayed(tenantId, idempotencyKey);
        if (again) return again;
      }
      throw err;
    }
    return { summary: await this.billing.summary(tenantId), replayed: false };
  }

  /**
   * Cancels a payment (never deletes it): see BillingService.cancelPayment. A replay of
   * the same Idempotency-Key returns the same summary and changes nothing.
   */
  async cancelPayment(
    admin: CurrentAdminInfo,
    tenantId: string,
    paymentId: string,
    input: CancelSubscriptionPaymentInput,
    idempotencyKey: string,
  ): Promise<{ summary: SubscriptionSummary; replayed: boolean }> {
    await this.requireTenant(tenantId);
    const replay = async () =>
      (await this.cancelledWithKey(tenantId, paymentId, idempotencyKey))
        ? { summary: await this.billing.summary(tenantId), replayed: true }
        : null;
    const existing = await this.prisma.db.subscriptionPayment.findFirst({
      where: { id: paymentId, tenantId },
    });
    if (!existing) throw new AppException(ErrorCode.NOT_FOUND, 'Payment not found');
    if (existing.cancelledAt) {
      const again = await replay();
      if (again) return again;
      throw new AppException(
        ErrorCode.PAYMENT_ALREADY_CANCELLED,
        'This payment is already cancelled',
      );
    }
    try {
      await this.prisma.db.$transaction(async (tx) => {
        const change = await this.billing.cancelPayment(
          tx,
          tenantId,
          paymentId,
          admin.id,
          input.reason,
        );
        const detail = {
          paymentId,
          idempotencyKey,
          reason: input.reason,
          kind: change.payment.kind,
          amount: change.payment.amount.toFixed(2),
          reversedEntries: change.reversed,
          before: change.before,
          after: change.after,
        };
        await this.platformAudit.log(tx, {
          adminId: admin.id,
          sessionId: admin.sessionId,
          tenantId,
          action: 'SUBSCRIPTION_PAYMENT_CANCELLED',
          detail,
        });
        await this.audit.log(tx, {
          tenantId,
          userId: null,
          action: 'SUBSCRIPTION_PAYMENT_CANCELLED',
          entity: 'Subscription',
          entityId: paymentId,
          before: change.before,
          after: {
            ...change.after,
            amount: change.payment.amount.toFixed(2),
            kind: change.payment.kind,
            reason: input.reason,
            by: admin.email,
          },
        });
      });
    } catch (err) {
      // The same key sent twice at once: the second one finds the payment already cancelled.
      if (err instanceof AppException && err.code === ErrorCode.PAYMENT_ALREADY_CANCELLED) {
        const again = await replay();
        if (again) return again;
      }
      throw err;
    }
    this.features.invalidate(tenantId);
    return { summary: await this.billing.summary(tenantId), replayed: false };
  }

  private async cancelledWithKey(
    tenantId: string,
    paymentId: string,
    idempotencyKey: string,
  ): Promise<boolean> {
    const row = await this.prisma.db.platformAuditLog.findFirst({
      where: {
        tenantId,
        action: 'SUBSCRIPTION_PAYMENT_CANCELLED',
        AND: [
          { detail: { path: ['paymentId'], equals: paymentId } },
          { detail: { path: ['idempotencyKey'], equals: idempotencyKey } },
        ],
      },
      select: { id: true },
    });
    return row !== null;
  }

  async updateSubscription(
    admin: CurrentAdminInfo,
    tenantId: string,
    input: UpdateSubscriptionInput,
  ): Promise<SubscriptionSummary> {
    await this.requireTenant(tenantId);
    await this.prisma.db.$transaction(async (tx) => {
      const change = await this.billing.update(tx, tenantId, input);
      const noteChanged = change.note.before !== change.note.after;
      await this.platformAudit.log(tx, {
        adminId: admin.id,
        sessionId: admin.sessionId,
        tenantId,
        action: 'SUBSCRIPTION_UPDATED',
        detail: {
          input,
          before: { ...change.before, ...(noteChanged ? { adminNote: change.note.before } : {}) },
          after: { ...change.after, ...(noteChanged ? { adminNote: change.note.after } : {}) },
        },
      });
      // The company reads its own journal: never the text of the note.
      await this.audit.log(tx, {
        tenantId,
        userId: null,
        action: 'SUBSCRIPTION_UPDATED',
        entity: 'Subscription',
        entityId: tenantId,
        before: change.before,
        after: {
          ...change.after,
          ...(noteChanged ? { adminNoteChanged: true } : {}),
          by: admin.email,
        },
      });
    });
    // The modules apply on the tenant's next request, without a new login.
    this.features.invalidate(tenantId);
    return this.billing.summary(tenantId);
  }

  async previewSubscription(
    tenantId: string,
    input: UpdateSubscriptionInput,
  ): Promise<SubscriptionPreview> {
    await this.requireTenant(tenantId);
    const change = await this.billing.previewUpdate(tenantId, input);
    return { ...(await this.preview(tenantId, change)), prorata: this.prorataOf(change) };
  }

  async previewReprice(tenantId: string): Promise<SubscriptionPreview> {
    await this.requireTenant(tenantId);
    const change = await this.billing.previewReprice(tenantId);
    return { ...(await this.preview(tenantId, change)), prorata: null };
  }

  /** Recomputes the frozen price from today's grid. */
  async reprice(
    admin: CurrentAdminInfo,
    tenantId: string,
    input: RepriceSubscriptionInput,
  ): Promise<SubscriptionSummary> {
    await this.requireTenant(tenantId);
    await this.prisma.db.$transaction(async (tx) => {
      const change = await this.billing.reprice(tx, tenantId, input);
      await this.platformAudit.log(tx, {
        adminId: admin.id,
        sessionId: admin.sessionId,
        tenantId,
        action: 'SUBSCRIPTION_REPRICED',
        detail: change,
      });
      await this.audit.log(tx, {
        tenantId,
        userId: null,
        action: 'SUBSCRIPTION_REPRICED',
        entity: 'Subscription',
        entityId: tenantId,
        before: change.before,
        after: { ...change.after, by: admin.email },
      });
    });
    return this.billing.summary(tenantId);
  }

  /** What a price increase costs now, up to the renewal date. Paid, running periods only. */
  private prorataOf({ before, after }: PlannedChange): SubscriptionPreview['prorata'] {
    const now = this.billing.now();
    const oldPrice = before.yearlyPrice.toFixed(2);
    const newPrice = after.yearlyPrice.toFixed(2);
    if (!prorataApplies(before, now) || after.isFree || !money(newPrice).gt(money(oldPrice))) {
      return null;
    }
    return {
      ...prorataAmount(oldPrice, newPrice, now, before.currentPeriodEnd),
      until: before.currentPeriodEnd.toISOString(),
    };
  }

  /** The preview without a prorata: a reprice adds nothing, so nothing is owed now. */
  private async preview(
    tenantId: string,
    change: PlannedChange,
  ): Promise<Omit<SubscriptionPreview, 'prorata'>> {
    const { before, after, modulesBefore, modulesAfter } = change;
    const usage = await this.billing.usage(tenantId);
    const features = effectiveFeatures(
      before.edition,
      modulesBefore.featureGrants,
      modulesBefore.featureRevokes,
    );
    const next = effectiveFeatures(
      after.edition,
      modulesAfter.featureGrants,
      modulesAfter.featureRevokes,
    );
    const lost = features.filter((f) => !next.includes(f));
    const counts = await moduleRowCounts(this.prisma.db, tenantId, lost);
    const quantity = (from: number, to: number, used: number) => ({
      before: from,
      after: to,
      used,
      belowUsage: used > to,
    });
    const price = (sub: PlannedChange['before']) => {
      const { yearlyPrice, priceIsCustom, priceBreakdown } = priceOf(sub);
      return { yearlyPrice, priceIsCustom, priceBreakdown };
    };
    const seats = seatsUsed(
      { office: usage.officeUsers, field: usage.fieldUsers },
      after,
      after.grid,
    );
    return {
      edition: { before: before.edition, after: after.edition },
      price: { before: price(before), after: price(after) },
      quantities: {
        vehicles: quantity(before.vehicles, after.vehicles, usage.vehicles),
        warehouses: quantity(before.warehouses, after.warehouses, usage.warehouses),
        officeUsers: quantity(before.officeUsers, after.officeUsers, seats),
      },
      modules: {
        before: features,
        after: next,
        gained: next.filter((f) => !features.includes(f)),
        lost: lost.map((feature) => ({ feature, counts: counts.get(feature) ?? [] })),
      },
    };
  }

  async saveAiConfig(
    admin: CurrentAdminInfo,
    input: AiProviderConfigInput,
  ): Promise<AiProviderConfigDto> {
    return this.aiConfig.savePlatform(input, admin.id, (tx, change) =>
      this.platformAudit.log(tx, {
        adminId: admin.id,
        sessionId: admin.sessionId,
        action: 'AI_CONFIG_UPDATED',
        detail: change,
      }),
    );
  }

  async setAllowTenantAiKey(
    admin: CurrentAdminInfo,
    tenantId: string,
    allowed: boolean,
  ): Promise<void> {
    await this.requireTenant(tenantId);
    await this.prisma.db.$transaction(async (tx) => {
      // Locked, so the audited previous value is the one this change replaces.
      await tx.$queryRaw`SELECT id FROM tenants WHERE id = ${tenantId}::uuid FOR NO KEY UPDATE`;
      const { allowTenantAiKey: before } = await tx.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { allowTenantAiKey: true },
      });
      await tx.tenant.update({ where: { id: tenantId }, data: { allowTenantAiKey: allowed } });
      await this.platformAudit.log(tx, {
        adminId: admin.id,
        sessionId: admin.sessionId,
        tenantId,
        action: 'AI_TENANT_KEY_ALLOWED',
        detail: { before, allowed },
      });
    });
  }

  /**
   * A 30-minute read-only token on the tenant, as its OWNER. Every write is refused
   * (IMPERSONATION_READ_ONLY) and every request is logged; the tenant's journal shows
   * that support opened its data.
   */
  async impersonate(admin: CurrentAdminInfo, tenantId: string): Promise<ImpersonationResponse> {
    const tenant = await this.requireTenant(tenantId);
    const owner = await this.owner(tenantId);
    if (!owner) throw new AppException(ErrorCode.NOT_FOUND, 'This company has no owner');
    await this.prisma.db.$transaction(async (tx) => {
      await this.platformAudit.log(tx, {
        adminId: admin.id,
        sessionId: admin.sessionId,
        tenantId,
        action: 'IMPERSONATION_STARTED',
        detail: { ownerId: owner.id },
      });
      await this.audit.log(tx, {
        tenantId,
        userId: null,
        action: 'ADMIN_IMPERSONATION_STARTED',
        entity: 'Tenant',
        entityId: tenantId,
        after: { by: admin.email, readOnly: true, minutes: IMPERSONATION_TTL_SECONDS / 60 },
      });
    });
    const payload: AccessTokenPayload = {
      sub: owner.id,
      tid: tenantId,
      sid: admin.sessionId,
      role: Role.OWNER,
      typ: 'imp',
      adm: admin.id,
    };
    return {
      accessToken: await this.jwt.signAsync(payload, { expiresIn: IMPERSONATION_TTL_SECONDS }),
      expiresIn: IMPERSONATION_TTL_SECONDS,
      tenantName: tenant.name,
    };
  }

  private async replayed(
    tenantId: string,
    idempotencyKey: string,
  ): Promise<{ summary: SubscriptionSummary; replayed: boolean } | null> {
    const existing = await this.prisma.db.subscriptionPayment.findUnique({
      where: { idempotencyKey },
    });
    if (!existing) return null;
    if (existing.tenantId !== tenantId) {
      throw new AppException(
        ErrorCode.CONFLICT,
        'This Idempotency-Key was used for another company',
      );
    }
    return { summary: await this.billing.summary(tenantId), replayed: true };
  }

  private async requireTenant(tenantId: string) {
    const tenant = await this.prisma.db.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new AppException(ErrorCode.NOT_FOUND, 'Tenant not found');
    return tenant;
  }

  private owner(tenantId: string) {
    return this.prisma.db.user.findFirst({
      where: { tenantId, role: Role.OWNER, deletedAt: null },
      orderBy: { createdAt: 'asc' },
    });
  }
}
