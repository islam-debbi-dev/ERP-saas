import { Injectable } from '@nestjs/common';
import {
  type AdminFeatureRow,
  type AdminOverview,
  type AdminTenantRow,
  type AdminTenantsQuery,
  EDITIONS,
  editionsWith,
  effectiveFeatures,
  effectiveLimits,
  effectiveSubscriptionStatus,
  FEATURES,
  money,
  monthlyEquivalent,
  type OverviewFigure,
  seatsUsed,
  SubscriptionStatus,
  toMoneyString,
} from '@erp/shared';
import { AdminPartnersService } from '../partners/admin-partners.service';
import { BillingService } from '../billing/billing.service';
import { PrismaService } from '../prisma/prisma.service';

const DAY_MS = 24 * 3600 * 1000;
const TRIAL_ENDING_DAYS = 7;
const INACTIVE_DAYS = 14;

/** A company as the list shows it, and what the filters read besides. */
interface Company {
  row: AdminTenantRow;
  atLimit: boolean;
}

/**
 * What the super-admin reads across companies: the list, the overview figures and the
 * module catalogue. Computed on each call. A figure and the list filtered by its filter
 * come from the same test (`matches`), so they cannot disagree.
 */
@Injectable()
export class AdminCompaniesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly partners: AdminPartnersService,
  ) {}

  async list(query: AdminTenantsQuery): Promise<AdminTenantRow[]> {
    const now = this.billing.now();
    return (await this.companies())
      .filter((c) => this.matches(c, query, now))
      .map((c) => c.row)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async overview(): Promise<AdminOverview> {
    const now = this.billing.now();
    const companies = await this.companies();
    const select = (filter: AdminTenantsQuery) =>
      companies.filter((c) => this.matches(c, filter, now)).map((c) => c.row);
    const count = (filter: AdminTenantsQuery): OverviewFigure => ({
      value: select(filter).length,
      filter,
    });

    const paying: AdminTenantsQuery = { status: SubscriptionStatus.ACTIVE, free: false };
    const payers = select(paying);
    const arr = payers.reduce((sum, r) => sum.plus(money(r.yearlyPrice)), money('0'));
    return {
      companies: {
        total: companies.length,
        byStatus: Object.fromEntries(
          Object.values(SubscriptionStatus).map((status) => [status, count({ status })]),
        ) as AdminOverview['companies']['byStatus'],
        byEdition: Object.fromEntries(
          EDITIONS.map((edition) => [edition, count({ edition })]),
        ) as AdminOverview['companies']['byEdition'],
      },
      mrr: { value: toMoneyString(monthlyEquivalent(toMoneyString(arr))), filter: paying },
      arr: { value: toMoneyString(arr), filter: paying },
      trucksSold: { value: payers.reduce((n, r) => n + r.vehicles, 0), filter: paying },
      trialsEnding: count({ trialEndingDays: TRIAL_ENDING_DAYS }),
      atLimit: count({ atLimit: true }),
      inactive: count({ inactiveDays: INACTIVE_DAYS }),
    };
  }

  async features(): Promise<AdminFeatureRow[]> {
    const [tenants, subs] = await Promise.all([
      this.prisma.db.tenant.findMany({
        select: { id: true, featureGrants: true, featureRevokes: true },
      }),
      this.prisma.db.subscription.findMany({ select: { tenantId: true, edition: true } }),
    ]);
    const editions = new Map(subs.map((s) => [s.tenantId, s.edition]));
    const effective = tenants.map((t) =>
      effectiveFeatures(editions.get(t.id) ?? 'ESSENTIEL', t.featureGrants, t.featureRevokes),
    );
    return FEATURES.map((feature) => ({
      feature,
      editions: editionsWith(feature),
      companies: effective.filter((list) => list.includes(feature)).length,
    }));
  }

  private async companies(): Promise<Company[]> {
    const now = this.billing.now();
    const [usage, subs, grids, partners] = await Promise.all([
      this.billing.usageOfAll(),
      this.prisma.db.subscription.findMany(),
      this.billing.priceGrids(),
      this.partners.partnersOf(),
    ]);
    const subByTenant = new Map(subs.map((s) => [s.tenantId, s]));
    const companies: Company[] = [];
    for (const [id, u] of usage) {
      const sub = subByTenant.get(id) ?? (await this.billing.load(this.prisma.db, id));
      const grid = grids[sub.edition];
      const seats = seatsUsed({ office: u.officeUsers, field: u.fieldUsers }, sub, grid);
      const limits = effectiveLimits(sub, grid);
      // A limit of 0 trucks that are not used is not a limit reached.
      const full = (used: number, limit: number) => used > 0 && used >= limit;
      companies.push({
        atLimit:
          !sub.isFree &&
          (full(u.vehicles, limits.vehicles) ||
            full(u.warehouses, limits.warehouses) ||
            full(seats, limits.seats)),
        row: {
          id,
          name: u.name,
          edition: sub.edition,
          status: effectiveSubscriptionStatus(sub, now),
          isFree: sub.isFree,
          currentPeriodEnd: sub.currentPeriodEnd.toISOString(),
          vehicles: sub.vehicles,
          officeUsers: sub.officeUsers,
          warehouses: sub.warehouses,
          yearlyPrice: sub.yearlyPrice.toFixed(2),
          priceIsCustom: sub.priceIsCustom,
          seatsUsed: seats,
          usage: {
            users: u.users,
            vehicles: u.vehicles,
            warehouses: u.warehouses,
            officeUsers: u.officeUsers,
            fieldUsers: u.fieldUsers,
            products: u.products,
            documentsThisMonth: u.documentsThisMonth,
          },
          createdAt: u.createdAt.toISOString(),
          lastActivityAt: u.lastActivityAt?.toISOString() ?? null,
          partner: partners.get(id) ?? null,
        },
      });
    }
    return companies;
  }

  private matches({ row, atLimit }: Company, query: AdminTenantsQuery, now: Date): boolean {
    const since = (iso: string) => now.getTime() - new Date(iso).getTime();
    const q = query.q?.toLowerCase();
    return (
      (!q || row.name.toLowerCase().includes(q)) &&
      (!query.status || row.status === query.status) &&
      (!query.edition || row.edition === query.edition) &&
      (!query.partnerId || row.partner?.id === query.partnerId) &&
      (query.free === undefined || row.isFree === query.free) &&
      (query.atLimit === undefined || atLimit === query.atLimit) &&
      // A company never used counts from its creation.
      (!query.inactiveDays ||
        since(row.lastActivityAt ?? row.createdAt) > query.inactiveDays * DAY_MS) &&
      (!query.trialEndingDays ||
        (row.status === SubscriptionStatus.TRIAL &&
          !row.isFree &&
          -since(row.currentPeriodEnd) <= query.trialEndingDays * DAY_MS))
    );
  }
}
