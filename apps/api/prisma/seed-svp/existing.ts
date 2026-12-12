/**
 * Writing SVP into an existing company (`SVP_TENANT_OWNER_EMAIL`): finding it, what must
 * stop the run, what is counted before and after, and the settings switched on. Nothing of
 * the company's own data is changed.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { effectiveFeatures, Feature } from '@erp/shared';
import { PrismaClient, type Prisma } from '../../src/generated/prisma/client';
import { CALENDAR_FROM, useExistingTenant } from './ids';
import { PRICE_LEVELS } from './plan';
import { ask, confirmStaging } from './staging';
import type { TargetCheck } from './target-guard';

export interface Owner {
  id: string;
  email: string;
  tenantId: string;
}

/** The connection of the seed: the database owner's, outside the RLS policies. */
export function openDb(): PrismaClient {
  const url = process.env['DATABASE_URL_MIGRATE'] ?? process.env['DATABASE_URL']!;
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

/** Staging only: health, tenant count and the typed confirmation. */
export async function confirmTarget(
  prisma: PrismaClient,
  target: Extract<TargetCheck, { ok: true }>,
): Promise<void> {
  await confirmStaging(target, {
    fetch: (url) => fetch(url),
    countTenants: () => prisma.tenant.count(),
    ask,
    log: console.log,
  });
}

/**
 * The company of `SVP_TENANT_OWNER_EMAIL`, with ids and names switched to "into an existing
 * company"; null when the variable is not set (a new local tenant).
 */
export async function existingOwner(prisma: PrismaClient): Promise<Owner | null> {
  const email = process.env['SVP_TENANT_OWNER_EMAIL'];
  if (!email) return null;
  const users = await prisma.user.findMany({
    where: { email: { equals: email, mode: 'insensitive' }, deletedAt: null },
    select: { id: true, email: true, role: true, tenantId: true },
  });
  if (users.length !== 1) {
    throw new Error(`Refused: ${users.length} users have that email, exactly 1 is needed`);
  }
  const [user] = users;
  if (user!.role !== 'OWNER') throw new Error('Refused: that user is not the OWNER of a company');
  useExistingTenant(user!.tenantId);
  return { id: user!.id, email: user!.email!, tenantId: user!.tenantId };
}

/** The ids of the SVP rows, from the plan. */
export interface SvpRows {
  productIds: string[];
  clientIds: string[];
  userIds: string[];
  /** The SVP caisse: its money is not the company's. */
  cashAccountId: string;
}

const DAY_2019 = { gte: new Date('2019-01-01'), lte: new Date('2019-12-31') };

/** A 2019 BL that is not SVP's would be mixed into every figure: stop. */
export async function assertNoOther2019Sale(
  prisma: PrismaClient,
  tenantId: string,
  svp: SvpRows,
): Promise<void> {
  const others = await prisma.sale.count({
    where: {
      tenantId,
      documentDate: DAY_2019,
      OR: [{ clientId: null }, { clientId: { notIn: svp.clientIds } }],
    },
  });
  if (others > 0) {
    throw new Error(`Refused: the company already has ${others} sales of 2019 that are not SVP's`);
  }
}

export interface Snapshot {
  old: Record<string, string>;
  svp: Record<string, number>;
}

/** Counts split old / SVP, and sums of the company's own money and stock. */
export async function snapshot(
  prisma: PrismaClient,
  tenantId: string,
  svp: SvpRows,
): Promise<Snapshot> {
  const notProduct = { tenantId, productId: { notIn: svp.productIds } };
  const notClient = {
    tenantId,
    OR: [{ clientId: null }, { clientId: { notIn: svp.clientIds } }],
  };
  const count = {
    products: (ids: object) => prisma.product.count({ where: { tenantId, id: ids } }),
    clients: (ids: object) => prisma.client.count({ where: { tenantId, id: ids } }),
    users: (ids: object) => prisma.user.count({ where: { tenantId, id: ids } }),
  };
  const sales = await prisma.sale.aggregate({
    where: notClient,
    _count: true,
    _sum: { totalTtc: true },
  });
  const ledger = await prisma.clientLedgerEntry.aggregate({
    where: { tenantId, clientId: { notIn: svp.clientIds } },
    _count: true,
    _sum: { amount: true },
  });
  const stock = await prisma.stockMovement.aggregate({
    where: notProduct,
    _count: true,
    _sum: { qtyBase: true },
  });
  const cash = await prisma.cashAccountBalance.aggregate({
    where: { tenantId, cashAccountId: { not: svp.cashAccountId } },
    _sum: { balance: true },
  });
  return {
    old: {
      products: String(await count.products({ notIn: svp.productIds })),
      clients: String(await count.clients({ notIn: svp.clientIds })),
      BL: String(sales._count),
      'sales total TTC': String(sales._sum.totalTtc ?? 0),
      users: String(await count.users({ notIn: svp.userIds })),
      'client ledger': `${ledger._count} rows, ${String(ledger._sum.amount ?? 0)}`,
      'stock movements': `${stock._count} rows, ${String(stock._sum.qtyBase ?? 0)}`,
      'cash balances': String(cash._sum.balance ?? 0),
    },
    svp: {
      products: await count.products({ in: svp.productIds }),
      clients: await count.clients({ in: svp.clientIds }),
      BL: await prisma.sale.count({ where: { tenantId, clientId: { in: svp.clientIds } } }),
      users: await count.users({ in: svp.userIds }),
    },
  };
}

export function printSnapshot(title: string, s: Snapshot): void {
  console.log(`${title}:`);
  for (const [label, value] of Object.entries(s.old)) {
    const own = s.svp[label];
    console.log(`  ${label}: old ${value}${own === undefined ? '' : `, SVP ${own}`}`);
  }
}

export function assertOldUnchanged(before: Snapshot, after: Snapshot): void {
  const changed = Object.keys(before.old).filter((k) => before.old[k] !== after.old[k]);
  if (changed.length > 0) {
    throw new Error(
      `The company's own data changed: ${changed.join(', ')}. Check before going on.`,
    );
  }
  console.log("Old data unchanged: the company's own counts and sums are the same.");
}

/** What SVP needs, switched on in an existing company that does not have it. */
const NEEDED_FEATURES = [
  Feature.SALES_FORCE,
  Feature.WAREHOUSES,
  Feature.TOURNEES,
  Feature.INCENTIVES,
  Feature.DISTRIBUTION_STATS,
  Feature.MOBILE_APP,
  Feature.HR,
];

export interface Change {
  setting: string;
  before: string;
  after: string;
}

/**
 * The settings of an existing company SVP needs: modules on (never off), a 4th price level,
 * and a Friday-off calendar version from September 2019 when no version covers that date.
 */
export async function changeSettings(
  tx: Prisma.TransactionClient,
  { tenantId, ownerId }: { tenantId: string; ownerId: string },
): Promise<Change[]> {
  const changes: Change[] = [];
  const tenant = await tx.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: {
      featureGrants: true,
      featureRevokes: true,
      priceLevelCount: true,
      weeklyOffDays: true,
      subscription: { select: { edition: true } },
    },
  });
  const edition = tenant.subscription?.edition ?? 'ESSENTIEL';
  const on = effectiveFeatures(edition, tenant.featureGrants, tenant.featureRevokes);
  const missing = NEEDED_FEATURES.filter((f) => !on.includes(f));
  if (missing.length > 0) {
    const featureGrants = [...new Set([...tenant.featureGrants, ...missing])];
    const featureRevokes = tenant.featureRevokes.filter((f) => !(missing as string[]).includes(f));
    await tx.tenant.update({ where: { id: tenantId }, data: { featureGrants, featureRevokes } });
    const list = (values: string[]) => values.join(', ') || 'none';
    changes.push({
      setting: 'featureGrants',
      before: list(tenant.featureGrants),
      after: list(featureGrants),
    });
    if (featureRevokes.length !== tenant.featureRevokes.length) {
      changes.push({
        setting: 'featureRevokes',
        before: list(tenant.featureRevokes),
        after: list(featureRevokes),
      });
    }
  }
  if (tenant.priceLevelCount < PRICE_LEVELS.length) {
    await tx.tenant.update({
      where: { id: tenantId },
      data: { priceLevelCount: PRICE_LEVELS.length },
    });
    changes.push({
      setting: 'priceLevelCount',
      before: String(tenant.priceLevelCount),
      after: String(PRICE_LEVELS.length),
    });
  }
  // Levels 1 to 4 must exist; the company's own keep their names and prices.
  const { count } = await tx.priceLevel.createMany({
    data: PRICE_LEVELS.map((l) => ({ tenantId, position: l.position, name: l.name })),
    skipDuplicates: true,
  });
  if (count > 0) changes.push({ setting: 'price levels added', before: '0', after: String(count) });

  const versions = await tx.tenantWorkCalendarVersion.findMany({
    where: { tenantId },
    select: { validFrom: true },
  });
  const covered = versions.some((v) => v.validFrom <= CALENDAR_FROM);
  const friday = tenant.weeklyOffDays.join(',') === '5';
  if (!covered && !(friday && versions.length === 0)) {
    const version = (validFrom: Date, weeklyOffDays: number[]) =>
      tx.tenantWorkCalendarVersion.create({
        data: { tenantId, validFrom, weeklyOffDays, createdBy: ownerId },
      });
    await version(CALENDAR_FROM, [5]);
    changes.push({ setting: 'work calendar from 2019-09-01', before: 'none', after: 'Friday off' });
    // The company's own off days come back after 2019.
    const back = new Date('2020-01-01T00:00:00.000Z');
    if (!friday && !versions.some((v) => v.validFrom <= back)) {
      await version(back, tenant.weeklyOffDays);
      changes.push({
        setting: 'work calendar from 2020-01-01',
        before: 'none',
        after: `off days ${tenant.weeklyOffDays.join(',')} (the company's setting)`,
      });
    }
  }

  if (changes.length > 0) {
    await tx.auditLog.create({
      data: {
        tenantId,
        userId: ownerId,
        action: 'SEED_SVP_SETTINGS',
        entity: 'Tenant',
        entityId: tenantId,
        before: Object.fromEntries(changes.map((c) => [c.setting, c.before])),
        after: {
          ...Object.fromEntries(changes.map((c) => [c.setting, c.after])),
          source: 'seed-svp',
        },
      },
    });
  }
  return changes;
}
