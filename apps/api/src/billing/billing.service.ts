import { Injectable } from '@nestjs/common';
import {
  type AdminEditionInfo,
  algiersDay,
  computeYearlyPrice,
  DEFAULT_PACKAGE_GRID,
  DEPOT_WAREHOUSE_TYPES,
  type Edition,
  EDITION_FEATURES,
  EDITIONS,
  effectiveFeatures,
  effectiveLimits,
  FIELD_ROLES,
  FEATURES,
  type Feature,
  daysUntil,
  effectiveSubscriptionStatus,
  ErrorCode,
  extendPeriod,
  graceEndsAt,
  money,
  monthlyEquivalent,
  monthToDate,
  OFFICE_ROLES,
  PACKAGE_PLAN_CODE,
  PACKAGE_TRIAL,
  type PackageGrid,
  type PackageGridInput,
  type PackageQuantities,
  type PlanLimitResource,
  type PlanUsage,
  type RecordSubscriptionPaymentInput,
  type RepriceSubscriptionInput,
  type Role,
  seatsUsed,
  type StoredSubscriptionStatus,
  type SubscriptionPaymentInfo,
  SubscriptionStatus,
  type SubscriptionSummary,
  toMoneyString,
  TRIAL_DAYS,
  type UpdateSubscriptionInput,
  validatePackageQuantities,
  VEHICLE_WAREHOUSE_TYPES,
} from '@erp/shared';
import { algiersMidnight } from '../common/algiers';
import { AppException } from '../common/app-exception';
import { tenantContext } from '../common/tenant-context';
import { ClockService } from '../clock/clock.service';
import {
  type PackagePrice,
  type Plan,
  Prisma,
  type SubscriptionPayment,
} from '../generated/prisma/client';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import {
  currentAssignment,
  lockPartners,
  type PaymentActor,
  recordPartnerEffects,
} from './partner-ledger';

const DAY_MS = 24 * 3600 * 1000;

export interface LoadedSubscription extends PackageQuantities {
  plan: PlanRef;
  edition: Edition;
  status: StoredSubscriptionStatus;
  isFree: boolean;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date;
  /** Frozen when the quantities were set; a grid change never moves it. */
  yearlyPrice: Prisma.Decimal;
  priceIsCustom: boolean;
  /** The super-admin's private note: never in a tenant DTO. */
  adminNote: string | null;
  /** The edition's price grid as it is now (limits; the price above is frozen). */
  grid: PackageGrid;
}

/**
 * All that is read of a plan. The limit columns are dropped by a later release
 * (prisma/contract/phase-38), so no query of this one may select them.
 */
const PLAN_REF = { id: true, code: true } satisfies Prisma.PlanSelect;
type PlanRef = Pick<Plan, keyof typeof PLAN_REF>;

type Db = Pick<Tx, 'subscription' | 'plan' | 'tenant' | 'packagePrice' | '$queryRaw'>;

/** What the offer limits, as it stands in the company. */
type OfferCounts = Pick<
  PlanUsage,
  'users' | 'vehicles' | 'warehouses' | 'officeUsers' | 'fieldUsers'
>;

export function toGrid(row: PackagePrice): PackageGridInput {
  return {
    baseYearlyPrice: row.baseYearlyPrice.toFixed(2),
    includedWarehouses: row.includedWarehouses,
    includedOfficeUsers: row.includedOfficeUsers,
    includedVehicles: row.includedVehicles,
    vehicleYearlyPrice: row.vehicleYearlyPrice.toFixed(2),
    extraOfficeUserYearlyPrice: row.extraOfficeUserYearlyPrice.toFixed(2),
    extraWarehouseYearlyPrice: row.extraWarehouseYearlyPrice.toFixed(2),
    fieldUsersPerVehicle: row.fieldUsersPerVehicle,
    aiQuestionsPerMonth: row.aiQuestionsPerMonth,
  };
}

/**
 * The one place that counts what the offer limits (packages/shared has the rule: which
 * types and roles). Trucks and dépôts: active and not deleted. Accounts: not deleted
 * (deactivating sets deletedAt). Raw SQL, so the tenant is explicit.
 */
function offerColumns(tenantId: Prisma.Sql): Prisma.Sql {
  const warehouses = (types: readonly string[]) => Prisma.sql`
    (SELECT count(*) FROM warehouses w WHERE w."tenantId" = ${tenantId}
      AND w.type::text = ANY(${[...types]}) AND w.active AND w."deletedAt" IS NULL)`;
  const users = (roles: readonly string[]) => Prisma.sql`
    (SELECT count(*) FROM users u WHERE u."tenantId" = ${tenantId}
      AND u.role::text = ANY(${[...roles]}) AND u."deletedAt" IS NULL)`;
  return Prisma.sql`
    (SELECT count(*) FROM users u WHERE u."tenantId" = ${tenantId} AND u."deletedAt" IS NULL) AS users,
    ${warehouses(VEHICLE_WAREHOUSE_TYPES)} AS vehicles,
    ${warehouses(DEPOT_WAREHOUSE_TYPES)} AS warehouses,
    ${users(OFFICE_ROLES)} AS "officeUsers",
    ${users(FIELD_ROLES)} AS "fieldUsers"`;
}

type CountRow = Record<keyof OfferCounts, bigint>;

const toCounts = (row: CountRow | undefined): OfferCounts => ({
  users: Number(row?.users ?? 0),
  vehicles: Number(row?.vehicles ?? 0),
  warehouses: Number(row?.warehouses ?? 0),
  officeUsers: Number(row?.officeUsers ?? 0),
  fieldUsers: Number(row?.fieldUsers ?? 0),
});

/** The stored price against today's grid: its lines only when they add up to it. */
export function priceOf(
  sub: Pick<LoadedSubscription, 'grid' | 'yearlyPrice' | 'priceIsCustom'> & PackageQuantities,
) {
  const yearlyPrice = toMoneyString(money(sub.yearlyPrice.toFixed(2)));
  const lines = computeYearlyPrice(sub.grid, sub);
  const currentGridPrice = toMoneyString(lines.total);
  // Not set yet (trial) or negotiated: no lines, and nothing "older" about it.
  const computed = !sub.priceIsCustom && !sub.yearlyPrice.isZero();
  const matches = currentGridPrice === yearlyPrice;
  return {
    yearlyPrice,
    priceIsCustom: sub.priceIsCustom,
    priceBreakdown:
      computed && matches
        ? {
            base: toMoneyString(lines.base),
            vehicles: toMoneyString(lines.vehicles),
            officeUsers: toMoneyString(lines.officeUsers),
            warehouses: toMoneyString(lines.warehouses),
            total: yearlyPrice,
          }
        : null,
    priceFromOlderGrid: computed && !matches,
    currentGridPrice,
  };
}

/** Only known module names: a stored list may hold a feature removed from the code. */
function knownFeatures(list: readonly string[]): Feature[] {
  return FEATURES.filter((f) => list.includes(f));
}

/** Plain values for the audit log's before/after. */
function snapshot(
  sub: LoadedSubscription,
  tenant: { featureGrants: string[]; featureRevokes: string[] },
) {
  return {
    plan: sub.plan.code,
    edition: sub.edition,
    vehicles: sub.vehicles,
    officeUsers: sub.officeUsers,
    warehouses: sub.warehouses,
    yearlyPrice: sub.yearlyPrice.toFixed(2),
    priceIsCustom: sub.priceIsCustom,
    featureGrants: tenant.featureGrants,
    featureRevokes: tenant.featureRevokes,
    status: sub.status,
    isFree: sub.isFree,
    currentPeriodEnd: sub.currentPeriodEnd.toISOString(),
  };
}

export interface SubscriptionChange {
  before: ReturnType<typeof snapshot>;
  after: ReturnType<typeof snapshot>;
}

export interface ModuleLists {
  featureGrants: string[];
  featureRevokes: string[];
}

/** The subscription and modules as they are and as a change would leave them. */
export interface PlannedChange {
  before: LoadedSubscription;
  after: LoadedSubscription;
  modulesBefore: ModuleLists;
  modulesAfter: ModuleLists;
}

/** Money can be asked mid-period only from a paying company whose period still runs. */
export function prorataApplies(
  sub: Pick<LoadedSubscription, 'status' | 'isFree' | 'currentPeriodEnd'>,
  now: Date,
): boolean {
  return sub.status === 'ACTIVE' && !sub.isFree && sub.currentPeriodEnd.getTime() > now.getTime();
}

/**
 * The offer (bought quantities and yearly price, phase 38), trial and the subscription
 * status of a tenant (phase 13). The status is derived
 * from the dates at each call (packages/shared/subscription.ts): nothing has to run on a
 * schedule for a trial to expire.
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  now(): Date {
    return this.clock.now();
  }

  /**
   * A 30-day free trial (PACKAGE_TRIAL) on the edition picked from the company's
   * activity, inside the registration transaction.
   */
  async createTrial(tx: Tx, tenantId: string, edition: Edition): Promise<void> {
    const plan = await this.offerPlan(tx);
    const end = new Date(this.now().getTime() + TRIAL_DAYS * DAY_MS);
    await tx.subscription.create({
      data: {
        tenantId,
        planId: plan.id,
        edition,
        status: 'TRIAL',
        trialEndsAt: end,
        currentPeriodEnd: end,
        ...PACKAGE_TRIAL,
        yearlyPrice: '0',
      },
    });
  }

  /**
   * The tenant's subscription with its edition's price grid. A tenant registered by the
   * previous release during a deploy has none yet: it is read as a trial counted from the
   * tenant's creation.
   */
  async load(db: Db, tenantId: string): Promise<LoadedSubscription> {
    const sub = await db.subscription.findUnique({
      where: { tenantId },
      include: { plan: { select: PLAN_REF } },
    });
    if (sub) return { ...sub, grid: await this.gridOf(db, sub.edition) };
    const tenant = await db.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { createdAt: true },
    });
    const end = new Date(tenant.createdAt.getTime() + TRIAL_DAYS * DAY_MS);
    return {
      plan: await this.offerPlan(db),
      edition: 'ESSENTIEL',
      status: 'TRIAL',
      isFree: false,
      trialEndsAt: end,
      currentPeriodEnd: end,
      ...PACKAGE_TRIAL,
      yearlyPrice: new Prisma.Decimal(0),
      priceIsCustom: false,
      adminNote: null,
      grid: await this.gridOf(db, 'ESSENTIEL'),
    };
  }

  /** No row: an edition added in code before its grid. */
  async gridOf(db: Db, edition: Edition): Promise<PackageGrid> {
    const row = await db.packagePrice.findUnique({ where: { edition } });
    return row ? toGrid(row) : DEFAULT_PACKAGE_GRID;
  }

  async statusOf(tenantId: string): Promise<SubscriptionStatus> {
    return effectiveSubscriptionStatus(await this.load(this.prisma.db, tenantId), this.now());
  }

  /**
   * Called by the auth guard on every write. A SUSPENDED tenant keeps reading and
   * exporting its data, but cannot create or change anything.
   */
  async assertWritable(tenantId: string): Promise<void> {
    if ((await this.statusOf(tenantId)) === SubscriptionStatus.SUSPENDED) {
      throw new AppException(
        ErrorCode.SUBSCRIPTION_SUSPENDED,
        'Subscription suspended: your data stays readable, renew to make changes',
      );
    }
  }

  /**
   * Takes the offer's locks ahead of `assertCanAdd`, for a caller whose decision to take a
   * slot rests on a row it has yet to read.
   */
  async lockForChange(tx: Tx): Promise<void> {
    await this.lockOffer(tx, tenantContext.requireTenantId());
  }

  /**
   * Refuses one more truck or dépôt than the company bought (creation or reactivation).
   * Locks first, so two concurrent creations cannot both take the last slot.
   */
  async assertCanAdd(tx: Tx, resource: 'vehicles' | 'warehouses'): Promise<void> {
    const tenantId = tenantContext.requireTenantId();
    const sub = await this.lockOffer(tx, tenantId);
    if (sub.isFree) return;
    const limit = effectiveLimits(sub, sub.grid)[resource];
    const current = (await this.offerCounts(tx, tenantId))[resource];
    if (current + 1 > limit) throw this.limitReached(resource, limit, current);
  }

  /**
   * The one user limit (`seatsUsed`): office accounts, plus field accounts beyond what the
   * trucks allow. `from` is the role the account counts as now (null: a new or deactivated
   * account), `to` the role it will have. A change that takes no new seat always passes,
   * also in a company already over its quantity.
   */
  async assertCanSeat(tx: Tx, from: Role | null, to: Role): Promise<void> {
    const tenantId = tenantContext.requireTenantId();
    const sub = await this.lockOffer(tx, tenantId);
    if (sub.isFree) return;
    const counts = await this.offerCounts(tx, tenantId);
    const usage = { office: counts.officeUsers, field: counts.fieldUsers };
    const current = seatsUsed(usage, sub, sub.grid);
    for (const [role, delta] of [
      [from, -1],
      [to, 1],
    ] as const) {
      if (role && OFFICE_ROLES.includes(role)) usage.office += delta;
      if (role && FIELD_ROLES.includes(role)) usage.field += delta;
    }
    const next = seatsUsed(usage, sub, sub.grid);
    const limit = effectiveLimits(sub, sub.grid).seats;
    if (next > current && next > limit) throw this.limitReached('seats', limit, current);
  }

  private limitReached(resource: PlanLimitResource, limit: number, current: number): AppException {
    return new AppException(
      ErrorCode.PLAN_LIMIT_REACHED,
      `Your offer allows ${limit} ${resource}`,
      { resource, limit, current },
    );
  }

  /**
   * The tenant row, then the subscription: the order the users module takes them in, so a
   * truck and an account created at once cannot deadlock.
   */
  private async lockOffer(tx: Tx, tenantId: string): Promise<LoadedSubscription> {
    await this.lockTenant(tx, tenantId);
    await tx.$queryRaw`SELECT id FROM subscriptions WHERE "tenantId" = ${tenantId}::uuid FOR UPDATE`;
    return this.load(tx, tenantId);
  }

  private async lockTenant(tx: Tx, tenantId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM tenants WHERE id = ${tenantId}::uuid FOR NO KEY UPDATE`;
  }

  private async offerCounts(db: Pick<Tx, '$queryRaw'>, tenantId: string): Promise<OfferCounts> {
    const [row] = await db.$queryRaw<CountRow[]>`
      SELECT ${offerColumns(Prisma.sql`${tenantId}::uuid`)}`;
    return toCounts(row);
  }

  /**
   * Usage counters (a read model over other modules' tables, like the reports module).
   * Raw SQL is not rewritten by the tenant extension, so tenantId is explicit.
   */
  async usage(tenantId: string): Promise<PlanUsage> {
    const monthStart = algiersMidnight(monthToDate(algiersDay(this.now())).from);
    const [row] = await this.prisma.db.$queryRaw<
      (CountRow & { products: bigint; documents: bigint })[]
    >`
      SELECT ${offerColumns(Prisma.sql`${tenantId}::uuid`)},
        (SELECT count(*) FROM products WHERE "tenantId" = ${tenantId}::uuid AND "deletedAt" IS NULL) AS products,
        (SELECT count(*) FROM sales WHERE "tenantId" = ${tenantId}::uuid AND "createdAt" >= ${monthStart}) AS documents`;
    return {
      ...toCounts(row),
      products: Number(row?.products ?? 0),
      documentsThisMonth: Number(row?.documents ?? 0),
    };
  }

  /** Usage of every tenant in one query, for the super-admin list. */
  async usageOfAll(): Promise<
    Map<string, PlanUsage & { lastActivityAt: Date | null; name: string; createdAt: Date }>
  > {
    const monthStart = algiersMidnight(monthToDate(algiersDay(this.now())).from);
    const rows = await this.prisma.db.$queryRaw<
      (CountRow & {
        id: string;
        name: string;
        createdAt: Date;
        products: bigint;
        documents: bigint;
        lastActivityAt: Date | null;
      })[]
    >`
      SELECT t.id, t.name, t."createdAt", ${offerColumns(Prisma.sql`t.id`)},
        (SELECT count(*) FROM products p WHERE p."tenantId" = t.id AND p."deletedAt" IS NULL) AS products,
        (SELECT count(*) FROM sales s WHERE s."tenantId" = t.id AND s."createdAt" >= ${monthStart}) AS documents,
        (SELECT max(se."lastUsedAt") FROM sessions se WHERE se."tenantId" = t.id) AS "lastActivityAt"
      FROM tenants t`;
    return new Map(
      rows.map((r) => [
        r.id,
        {
          ...toCounts(r),
          name: r.name,
          createdAt: r.createdAt,
          products: Number(r.products),
          documentsThisMonth: Number(r.documents),
          lastActivityAt: r.lastActivityAt,
        },
      ]),
    );
  }

  /** Assistant questions per month (phase 30), from the edition's grid. */
  async aiQuestionsPerMonth(tenantId: string): Promise<number> {
    return (await this.load(this.prisma.db, tenantId)).grid.aiQuestionsPerMonth;
  }

  /** Status, offer, usage and payments. Used by the tenant and by the super-admin. */
  async summary(tenantId: string): Promise<SubscriptionSummary> {
    const now = this.now();
    const sub = await this.load(this.prisma.db, tenantId);
    const status = effectiveSubscriptionStatus(sub, now);
    const grace = graceEndsAt(sub.currentPeriodEnd);
    const [usage, payments, tenant] = await Promise.all([
      this.usage(tenantId),
      this.prisma.db.subscriptionPayment.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        take: 24,
      }),
      this.prisma.db.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { featureGrants: true, featureRevokes: true },
      }),
    ]);
    const limits = effectiveLimits(sub, sub.grid);
    const office = usage.officeUsers;
    const field = usage.fieldUsers;
    const { currentGridPrice: _tarifActuel, ...price } = priceOf(sub);
    return {
      edition: { edition: sub.edition, features: [...EDITION_FEATURES[sub.edition]] },
      featureGrants: knownFeatures(tenant.featureGrants),
      featureRevokes: knownFeatures(tenant.featureRevokes),
      features: effectiveFeatures(sub.edition, tenant.featureGrants, tenant.featureRevokes),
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
      ...price,
      monthlyEquivalent: toMoneyString(monthlyEquivalent(price.yearlyPrice)),
      status,
      storedStatus: sub.status,
      isFree: sub.isFree,
      currentPeriodEnd: sub.currentPeriodEnd.toISOString(),
      graceEndsAt: grace.toISOString(),
      daysLeft: daysUntil(
        status === SubscriptionStatus.PAST_DUE ? grace : sub.currentPeriodEnd,
        now,
      ),
      usage,
      payments: payments.map((p): SubscriptionPaymentInfo => ({
        id: p.id,
        amount: p.amount.toFixed(2),
        method: p.method,
        reference: p.reference,
        kind: p.kind,
        months: p.months,
        periodFrom: p.periodFrom.toISOString(),
        periodTo: p.periodTo.toISOString(),
        createdAt: p.createdAt.toISOString(),
        cancelledAt: p.cancelledAt?.toISOString() ?? null,
        cancelReason: p.cancelReason,
      })),
    };
  }

  /**
   * Cancels a recorded payment (never deletes it): the period goes back for a RENEWAL,
   * every ledger entry of the payment gets an opposite REVERSAL, and the payment is marked.
   * Only the latest not cancelled RENEWAL, or any PRORATA. Locks: partners, then the
   * subscription, like recordPayment.
   */
  async cancelPayment(
    tx: Tx,
    tenantId: string,
    paymentId: string,
    adminId: string,
    reason: string,
  ): Promise<SubscriptionChange & { payment: SubscriptionPayment; reversed: number }> {
    const linked = await tx.partnerLedgerEntry.findMany({
      where: { subscriptionPaymentId: paymentId },
      select: { partnerId: true },
    });
    await lockPartners(
      tx,
      linked.map((e) => e.partnerId),
    );
    const before = await this.lockForUpdate(tx, tenantId);
    const modules = await this.modulesOf(tx, tenantId);
    const payment = await tx.subscriptionPayment.findFirst({ where: { id: paymentId, tenantId } });
    if (!payment) throw new AppException(ErrorCode.NOT_FOUND, 'Payment not found');
    if (payment.cancelledAt) {
      throw new AppException(
        ErrorCode.PAYMENT_ALREADY_CANCELLED,
        'This payment is already cancelled',
      );
    }
    if (payment.kind === 'RENEWAL') {
      const latest = await tx.subscriptionPayment.findFirst({
        where: { tenantId, kind: 'RENEWAL', cancelledAt: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      if (latest?.id !== payment.id) {
        throw new AppException(
          ErrorCode.PAYMENT_CANCEL_NOT_LATEST,
          'Only the latest renewal can be cancelled',
          { latestPaymentId: latest?.id ?? null },
        );
      }
      await tx.subscription.update({
        where: { tenantId },
        data: { currentPeriodEnd: payment.periodFrom },
      });
    }
    const entries = await tx.partnerLedgerEntry.findMany({
      where: { subscriptionPaymentId: paymentId, kind: { not: 'REVERSAL' } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const done = new Set(
      (
        await tx.partnerLedgerEntry.findMany({
          where: { reversesId: { in: entries.map((e) => e.id) } },
          select: { reversesId: true },
        })
      ).map((e) => e.reversesId),
    );
    let reversed = 0;
    for (const e of entries) {
      if (done.has(e.id)) continue;
      await tx.partnerLedgerEntry.create({
        data: {
          partnerId: e.partnerId,
          tenantId: e.tenantId,
          kind: 'REVERSAL',
          amount: money(e.amount.toString()).neg().toFixed(2),
          baseAmount: e.baseAmount,
          ratePercent: e.ratePercent,
          subscriptionPaymentId: e.subscriptionPaymentId,
          reversesId: e.id,
          method: e.method,
          reference: e.reference,
          note: reason.slice(0, 300),
          createdByKind: 'ADMIN',
          createdById: adminId,
        },
      });
      reversed += 1;
    }
    // The cancel columns are the one change the database allows on a payment (trigger).
    await tx.$executeRaw`
      UPDATE subscription_payments
      SET "cancelledAt" = ${this.now()}, "cancelledByAdminId" = ${adminId}::uuid, "cancelReason" = ${reason}
      WHERE id = ${paymentId}::uuid AND "cancelledAt" IS NULL`;
    const after = await this.load(tx, tenantId);
    const fresh = await tx.subscriptionPayment.findUniqueOrThrow({ where: { id: paymentId } });
    return {
      before: snapshot(before, modules),
      after: snapshot(after, modules),
      payment: fresh,
      reversed,
    };
  }

  /**
   * Makes sure the row exists (a tenant from the deploy window has none), then locks it.
   * Every change of a subscription goes through here, inside the caller's transaction.
   */
  private async lockForUpdate(tx: Tx, tenantId: string): Promise<LoadedSubscription> {
    await this.lockTenant(tx, tenantId);
    const virtual = await this.load(tx, tenantId);
    await tx.subscription.upsert({
      where: { tenantId },
      update: {},
      create: {
        tenantId,
        planId: virtual.plan.id,
        edition: virtual.edition,
        status: virtual.status,
        isFree: virtual.isFree,
        trialEndsAt: virtual.trialEndsAt,
        currentPeriodEnd: virtual.currentPeriodEnd,
        warehouses: virtual.warehouses,
        officeUsers: virtual.officeUsers,
        vehicles: virtual.vehicles,
        yearlyPrice: virtual.yearlyPrice,
      },
    });
    return this.lockOffer(tx, tenantId);
  }

  /**
   * A payment recorded by the super-admin (BaridiMob, virement, espèces). A RENEWAL
   * extends the period by `months` from its end, or from now when it already ended, and
   * the subscription becomes ACTIVE. A PRORATA pays for quantities added mid-period: the
   * period and the status do not move. Replays of the same key are handled by the caller.
   */
  async recordPayment(
    tx: Tx,
    tenantId: string,
    actor: PaymentActor,
    input: RecordSubscriptionPaymentInput,
    idempotencyKey: string,
  ): Promise<SubscriptionChange & { payment: SubscriptionPayment }> {
    // Lock order: partners (by id), then the tenant and its subscription.
    const assignedBefore = await currentAssignment(tx, tenantId);
    await lockPartners(tx, [
      ...('partnerId' in actor ? [actor.partnerId] : []),
      ...(assignedBefore ? [assignedBefore.partnerId] : []),
    ]);
    const before = await this.lockForUpdate(tx, tenantId);
    // Read again under the lock: an assignment may have changed while we waited.
    const assignment = await currentAssignment(tx, tenantId);
    if (assignment && assignment.partnerId !== assignedBefore?.partnerId) {
      await lockPartners(tx, [assignment.partnerId]);
    }
    const modules = await this.modulesOf(tx, tenantId);
    const now = this.now();
    let months = 0;
    let period: { from: Date; to: Date };
    if (input.kind === 'PRORATA') {
      if (!prorataApplies(before, now)) {
        throw new AppException(
          ErrorCode.VALIDATION_FAILED,
          'A prorata needs a paid subscription whose period is still running',
          { field: 'kind', rule: 'prorata_not_active' },
        );
      }
      period = { from: now, to: before.currentPeriodEnd };
    } else {
      // The schema requires `months` for a renewal.
      months = input.months!;
      period = extendPeriod(before.currentPeriodEnd, months, now);
      await tx.subscription.update({
        where: { tenantId },
        data: {
          status: 'ACTIVE',
          currentPeriodEnd: period.to,
          // A company that already pays keeps its quantities and its price.
          ...(before.status === 'TRIAL' ? this.trialToPaid(before) : {}),
        },
      });
    }
    const payment = await tx.subscriptionPayment.create({
      data: {
        tenantId,
        amount: input.amount,
        method: input.method,
        reference: input.reference,
        kind: input.kind,
        months,
        periodFrom: period.from,
        periodTo: period.to,
        planId: before.plan.id,
        adminId: 'adminId' in actor ? actor.adminId : null,
        collectedByPartnerId: 'partnerId' in actor ? actor.partnerId : null,
        idempotencyKey,
      },
    });
    await recordPartnerEffects(tx, payment, actor, assignment);
    const after = await this.load(tx, tenantId);
    return { before: snapshot(before, modules), after: snapshot(after, modules), payment };
  }

  /**
   * A first payment: the quantities are raised to what the base includes (a trial may
   * hold less), and the price is set when it is raised or was never set. A negotiated
   * price stays.
   */
  private trialToPaid(sub: LoadedSubscription) {
    const quantities = {
      warehouses: Math.max(sub.warehouses, sub.grid.includedWarehouses),
      officeUsers: Math.max(sub.officeUsers, sub.grid.includedOfficeUsers),
      vehicles: Math.max(sub.vehicles, sub.grid.includedVehicles),
    };
    const raised = validatePackageQuantities(sub.grid, sub, { trial: false }) !== null;
    if (sub.priceIsCustom || (!raised && !sub.yearlyPrice.isZero())) return quantities;
    return {
      ...quantities,
      yearlyPrice: toMoneyString(computeYearlyPrice(sub.grid, quantities).total),
    };
  }

  /**
   * What `input` would make of `before`: the one calculation behind the change and its
   * preview. A stored price moves only when the quantities or the edition do, when a
   * negotiated price is dropped, or when none was set yet.
   */
  private async planUpdate(
    db: Db,
    before: LoadedSubscription,
    modules: ModuleLists,
    input: UpdateSubscriptionInput,
  ): Promise<PlannedChange> {
    const edition = input.edition ?? before.edition;
    const grid = edition === before.edition ? before.grid : await this.gridOf(db, edition);
    const quantities = {
      vehicles: input.vehicles ?? before.vehicles,
      officeUsers: input.officeUsers ?? before.officeUsers,
      warehouses: input.warehouses ?? before.warehouses,
    };
    const quantitiesChanged =
      quantities.vehicles !== before.vehicles ||
      quantities.officeUsers !== before.officeUsers ||
      quantities.warehouses !== before.warehouses;
    const editionChanged = edition !== before.edition;
    if (quantitiesChanged || editionChanged) {
      const short = validatePackageQuantities(grid, quantities, {
        trial: before.status === 'TRIAL',
      });
      if (short) {
        throw new AppException(
          ErrorCode.PACKAGE_QUANTITY_INVALID,
          `The offer includes at least ${short.min} ${short.field}`,
          short,
        );
      }
    }

    const after: LoadedSubscription = { ...before, ...quantities, edition, grid };
    const custom = input.customYearlyPrice;
    if (typeof custom === 'string') {
      after.yearlyPrice = new Prisma.Decimal(custom);
      after.priceIsCustom = true;
    } else {
      const dropped = custom === null && before.priceIsCustom;
      if (dropped) after.priceIsCustom = false;
      const offerSent =
        custom !== undefined ||
        input.edition !== undefined ||
        input.vehicles !== undefined ||
        input.officeUsers !== undefined ||
        input.warehouses !== undefined;
      const reprice =
        dropped ||
        quantitiesChanged ||
        editionChanged ||
        (offerSent && before.yearlyPrice.isZero());
      if (!after.priceIsCustom && reprice) after.yearlyPrice = this.gridPrice(after);
    }
    if (input.adminNote !== undefined) after.adminNote = input.adminNote;
    if (input.isFree !== undefined) after.isFree = input.isFree;
    if (input.extendTrialDays !== undefined) {
      if (before.status !== 'TRIAL') {
        throw new AppException(ErrorCode.VALIDATION_FAILED, 'Only a trial can be extended', {
          field: 'extendTrialDays',
          rule: 'not_trial',
        });
      }
      const from = Math.max(before.currentPeriodEnd.getTime(), this.now().getTime());
      const end = new Date(from + input.extendTrialDays * DAY_MS);
      after.trialEndsAt = end;
      after.currentPeriodEnd = end;
    }

    const modulesAfter = {
      featureGrants: input.featureGrants ?? modules.featureGrants,
      featureRevokes: input.featureRevokes ?? modules.featureRevokes,
    };
    if (
      (input.featureGrants !== undefined || input.featureRevokes !== undefined) &&
      modulesAfter.featureGrants.some((f) => modulesAfter.featureRevokes.includes(f))
    ) {
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        'A module cannot be granted and revoked',
        {
          field: 'featureRevokes',
          rule: 'grant_and_revoke',
        },
      );
    }
    return { before, after, modulesBefore: modules, modulesAfter };
  }

  /** The grid may have changed since the preview: never store a price nobody saw. */
  private assertPreviewedPrice(expected: string | undefined, price: Prisma.Decimal): void {
    const actual = toMoneyString(money(price.toFixed(2)));
    if (expected !== undefined && !money(expected).eq(money(actual))) {
      throw new AppException(ErrorCode.CONFLICT, 'The price changed since the preview', {
        expected: toMoneyString(money(expected)),
        actual,
      });
    }
  }

  private gridPrice(sub: LoadedSubscription): Prisma.Decimal {
    return new Prisma.Decimal(toMoneyString(computeYearlyPrice(sub.grid, sub).total));
  }

  /** What `update` would do. Writes nothing. */
  async previewUpdate(tenantId: string, input: UpdateSubscriptionInput): Promise<PlannedChange> {
    const before = await this.load(this.prisma.db, tenantId);
    const modules = await this.modulesOf(this.prisma.db, tenantId);
    return this.planUpdate(this.prisma.db, before, modules, input);
  }

  /**
   * Change the offer (edition, quantities, negotiated price, note), grant or revoke
   * modules, switch free (pilot) on or off, or give more trial days. The caller clears the
   * features cache after commit.
   */
  async update(
    tx: Tx,
    tenantId: string,
    input: UpdateSubscriptionInput,
  ): Promise<SubscriptionChange & { note: { before: string | null; after: string | null } }> {
    const before = await this.lockForUpdate(tx, tenantId);
    const modules = await this.modulesOf(tx, tenantId);
    const { after, modulesAfter } = await this.planUpdate(tx, before, modules, input);
    this.assertPreviewedPrice(input.expectedYearlyPrice, after.yearlyPrice);
    await tx.subscription.update({
      where: { tenantId },
      data: {
        // Every subscription the super-admin edits is on the one offer.
        planId: (await this.offerPlan(tx)).id,
        edition: after.edition,
        isFree: after.isFree,
        trialEndsAt: after.trialEndsAt,
        currentPeriodEnd: after.currentPeriodEnd,
        vehicles: after.vehicles,
        officeUsers: after.officeUsers,
        warehouses: after.warehouses,
        yearlyPrice: after.yearlyPrice,
        priceIsCustom: after.priceIsCustom,
        adminNote: after.adminNote,
      },
    });
    if (input.featureGrants !== undefined || input.featureRevokes !== undefined) {
      await tx.tenant.update({ where: { id: tenantId }, data: modulesAfter });
    }
    const stored = await this.load(tx, tenantId);
    return {
      before: snapshot(before, modules),
      after: snapshot(stored, modulesAfter),
      note: { before: before.adminNote, after: stored.adminNote },
    };
  }

  /** The stored quantities priced with today's grid. A negotiated price is refused. */
  private planReprice(before: LoadedSubscription): LoadedSubscription {
    if (before.priceIsCustom) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, 'A negotiated price is not recomputed', {
        field: 'yearlyPrice',
        rule: 'custom_price',
      });
    }
    return { ...before, yearlyPrice: this.gridPrice(before) };
  }

  async previewReprice(tenantId: string): Promise<PlannedChange> {
    const before = await this.load(this.prisma.db, tenantId);
    const modules = await this.modulesOf(this.prisma.db, tenantId);
    return {
      before,
      after: this.planReprice(before),
      modulesBefore: modules,
      modulesAfter: modules,
    };
  }

  async reprice(
    tx: Tx,
    tenantId: string,
    { expectedYearlyPrice }: RepriceSubscriptionInput = {},
  ): Promise<SubscriptionChange> {
    const before = await this.lockForUpdate(tx, tenantId);
    const modules = await this.modulesOf(tx, tenantId);
    const { yearlyPrice } = this.planReprice(before);
    this.assertPreviewedPrice(expectedYearlyPrice, yearlyPrice);
    await tx.subscription.update({
      where: { tenantId },
      data: { planId: (await this.offerPlan(tx)).id, yearlyPrice },
    });
    const after = await this.load(tx, tenantId);
    return { before: snapshot(before, modules), after: snapshot(after, modules) };
  }

  private offerPlan(db: Pick<Tx, 'plan'>): Promise<PlanRef> {
    return db.plan.findUniqueOrThrow({ where: { code: PACKAGE_PLAN_CODE }, select: PLAN_REF });
  }

  private modulesOf(db: Db, tenantId: string) {
    return db.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { featureGrants: true, featureRevokes: true },
    });
  }

  /** Today's grid of every edition. */
  async priceGrids(): Promise<Record<Edition, PackageGridInput>> {
    const rows = await this.prisma.db.packagePrice.findMany();
    return Object.fromEntries(
      EDITIONS.map((edition) => {
        const row = rows.find((r) => r.edition === edition);
        return [edition, row ? toGrid(row) : { ...DEFAULT_PACKAGE_GRID }];
      }),
    ) as Record<Edition, PackageGridInput>;
  }

  /** Every edition with its modules and grid, in menu order. */
  async editions(): Promise<AdminEditionInfo[]> {
    const grids = await this.priceGrids();
    return EDITIONS.map((edition) => ({
      edition,
      features: [...EDITION_FEATURES[edition]],
      grid: grids[edition],
    }));
  }
}
