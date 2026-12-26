import { type Feature, type ModuleDataKey, type ModuleRowCount } from '@erp/shared';
import { Prisma } from '../generated/prisma/client';
import type { Tx } from '../prisma/prisma.service';

interface Source {
  key: ModuleDataKey;
  table: string;
  /** Fixed SQL, never built from input. */
  where?: string;
}

const LIVE = '"deletedAt" IS NULL';

/**
 * What a company loses sight of when a module is taken away (a read model over other
 * modules' tables, like the usage counters). What every company is given at signup (its
 * main dépôt) is not counted.
 */
export const MODULE_DATA: Record<Feature, readonly Source[]> = {
  SALES_FORCE: [
    { key: 'sectors', table: 'sectors', where: LIVE },
    { key: 'fieldZones', table: 'field_zones', where: LIVE },
  ],
  WAREHOUSES: [
    { key: 'warehouses', table: 'warehouses', where: `${LIVE} AND NOT "isDefault"` },
    { key: 'stockTransfers', table: 'stock_transfers' },
    { key: 'loadRequests', table: 'load_requests' },
  ],
  TOURNEES: [
    { key: 'routes', table: 'routes', where: LIVE },
    { key: 'visits', table: 'visits' },
  ],
  GEO_CHECK: [{ key: 'geoChecks', table: 'geo_checks' }],
  INCENTIVES: [
    { key: 'incentivePlans', table: 'incentive_plans' },
    { key: 'incentiveRuns', table: 'incentive_runs' },
    { key: 'salesTargets', table: 'sales_targets' },
  ],
  MOBILE_APP: [
    {
      key: 'phoneSessions',
      table: 'sessions',
      where: `"clientType" = 'NATIVE' AND "revokedAt" IS NULL AND "expiresAt" > now()`,
    },
  ],
  PROMOTIONS: [{ key: 'promotions', table: 'promotions', where: LIVE }],
  PACKAGING: [
    { key: 'packagingTypes', table: 'packaging_types', where: LIVE },
    { key: 'packagingEntries', table: 'client_packaging_entries' },
    { key: 'supplierPackagingEntries', table: 'supplier_packaging_entries' },
  ],
  IMPORT_COSTS: [{ key: 'importFiles', table: 'import_files' }],
  MULTI_UNIT: [
    { key: 'warehouseAccess', table: 'user_warehouse_access' },
    { key: 'warehouseBrands', table: 'warehouse_brands' },
  ],
  EXPENSES: [
    { key: 'expenses', table: 'expenses' },
    { key: 'rentContracts', table: 'rent_contracts' },
  ],
  HR: [
    { key: 'employees', table: 'employees', where: LIVE },
    { key: 'attendanceDays', table: 'attendance_days' },
    { key: 'leaveRequests', table: 'leave_requests' },
  ],
  PAYROLL: [
    { key: 'payslips', table: 'payslips' },
    { key: 'payrollRuns', table: 'payroll_runs' },
  ],
  AI_ASSISTANT: [{ key: 'assistantConversations', table: 'assistant_conversations' }],
  TREASURY: [
    { key: 'cashAccounts', table: 'cash_accounts', where: LIVE },
    { key: 'cashMovements', table: 'cash_movements' },
  ],
  DISTRIBUTION_STATS: [],
};

/** Row counts of `features` in one company, in one query. Raw SQL: the tenant is explicit. */
export async function moduleRowCounts(
  db: Pick<Tx, '$queryRaw'>,
  tenantId: string,
  features: readonly Feature[],
): Promise<Map<Feature, ModuleRowCount[]>> {
  const sources = features.flatMap((f) => MODULE_DATA[f]);
  const columns = sources.map(
    (s) => Prisma.sql`(SELECT count(*) FROM ${Prisma.raw(s.table)}
      WHERE "tenantId" = ${tenantId}::uuid ${Prisma.raw(s.where ? `AND ${s.where}` : '')})
      AS ${Prisma.raw(`"${s.key}"`)}`,
  );
  const [row] = columns.length
    ? await db.$queryRaw<Record<string, bigint>[]>`SELECT ${Prisma.join(columns)}`
    : [];
  return new Map(
    features.map((f) => [
      f,
      MODULE_DATA[f].map((s) => ({ key: s.key, count: Number(row?.[s.key] ?? 0) })),
    ]),
  );
}
