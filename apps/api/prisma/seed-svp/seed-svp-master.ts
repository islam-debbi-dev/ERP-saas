/**
 * Local test data: the master data of "SVP Octobre 2019.xlsx" in its own tenant (catalogue,
 * places, trucks, posts, users, clients, routes, truck and post objectives). Money and stock
 * are not written here (the activity seed sends them through the API). Idempotent: fixed ids,
 * existing rows are never overwritten, a second run prints "0 created".
 *
 *   pnpm --filter @erp/api db:seed:svp [--real-names]
 *
 * Env: DATABASE_URL (local only, see target-guard.ts), SVP_XLSX, SVP_OUT, SEED_OWNER_PASSWORD.
 */
import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { DEFAULT_EXPENSE_CATEGORIES, scopeKey, wilayaName } from '@erp/shared';
import { communeByCode, communesOf } from '@erp/shared/communes';
import * as argon2 from 'argon2';
import { EDITION_PRICE_DEFAULTS, PLAN_DEFAULTS } from '../../src/billing/plans';
import { createDefaultUnits } from '../../src/catalog/catalog-defaults';
import { PrismaClient, type Prisma } from '../../src/generated/prisma/client';
import {
  ASSIGN_AT,
  CALENDAR_FROM,
  SVP_OWNER_EMAIL,
  SVP_TENANT_ID,
  SVP_TENANT_NAME,
  svpId,
  TARGET_PERIOD,
} from './ids';
import {
  BRANDS,
  buildPlan,
  CATEGORY_FAMILIES,
  CHEF_ID,
  formatOf,
  type Plan,
  PRICE_LEVELS,
  pricesOf,
  SEGMENTS,
  sumTargets,
  supervisorId,
  truckId,
  truckTargets,
  type PlannedTarget,
  type PostKey,
} from './plan';
import { loadSvp, type SvpData } from './read-svp';
import { checkTarget } from './target-guard';

const API_DIR = resolve(__dirname, '../..');
const DEFAULT_XLSX = resolve(API_DIR, '../../../data/SVP Octobre 2019.xlsx');
const DEFAULT_OUT = resolve(API_DIR, '../../../seed-svp/out');
const SOURCE = 'seed-svp';
const AREA_WILAYAS = [28, 68];
const OWNER_ID = svpId('user', 'owner');
const MAIN_WAREHOUSE_ID = svpId('warehouse', 'main');
const CAISSE_UNIT_ID = svpId('unit', 'caisse');

type Tx = Prisma.TransactionClient;

/** The two calls `add` needs; each model's delegate has them. */
interface Delegate {
  createMany(args: { data: object[]; skipDuplicates: true }): PromiseLike<{ count: number }>;
  count(args: { where: { id: { in: string[] } } }): PromiseLike<number>;
}

interface Count {
  label: string;
  created: number;
  existing: number;
}

function seeder(counts: Count[]) {
  return async (label: string, delegate: unknown, rows: { id?: string }[]): Promise<void> => {
    // The delegates' generic signatures do not match one structural type; rows are typed
    // where they are built.
    const model = delegate as Delegate;
    const { count } = await model.createMany({ data: rows, skipDuplicates: true });
    const ids = rows.map((r) => r.id!);
    // A row skipped for another unique key (an email, a truck name...) is not "existing".
    const found = await model.count({ where: { id: { in: ids } } });
    if (found !== rows.length) {
      throw new Error(`${label}: ${rows.length - found} rows clash with data that is not SVP's`);
    }
    counts.push({ label, created: count, existing: rows.length - count });
  };
}

const post = (key: PostKey): string => svpId('post', key);
const categoryId = (name: string): string => svpId('category', name);
const levelId = (position: number): string => svpId('price-level', String(position));
const segmentId = (canal: string): string => svpId('segment', canal);
const sectorId = (name: string): string => svpId('sector', name);

function place(communeCode: number) {
  const commune = communeByCode(communeCode);
  if (!commune) throw new Error(`Unknown commune code ${communeCode}`);
  return {
    wilaya: wilayaName(commune.wilayaCode, 'fr'),
    wilayaCode: commune.wilayaCode,
    commune: commune.fr,
    communeCode,
  };
}

/** City posts share no commune: the town posts' own, then the rest of the area. */
function postCommunes(plan: Plan): Record<'ville' | 'sud', number[]> {
  const town = new Set(plan.trucks.filter((t) => t.post === 'ville').map((t) => t.code));
  const ville = new Set(
    plan.clients
      .filter((c) => town.has(c.truckCode))
      .map((c) => c.communeCode)
      .filter((code) => AREA_WILAYAS.includes(communeByCode(code)!.wilayaCode)),
  );
  const sud = AREA_WILAYAS.flatMap((w) => communesOf(w))
    .map((c) => c.code)
    .filter((code) => !ville.has(code));
  return { ville: [...ville].sort((a, b) => a - b), sud };
}

async function seedTenant(
  tx: Tx,
  data: SvpData,
  plan: Plan,
  hashes: Map<string, string>,
  counts: Count[],
): Promise<void> {
  const add = seeder(counts);
  const tenantId = SVP_TENANT_ID;
  const at = { tenantId, createdAt: ASSIGN_AT };

  // Global rows, as seed.ts: created if missing, never overwritten.
  for (const p of PLAN_DEFAULTS) {
    await tx.plan.upsert({ where: { code: p.code }, update: {}, create: { ...p } });
  }
  for (const row of EDITION_PRICE_DEFAULTS) {
    await tx.editionPrice.upsert({
      where: { edition: row.edition },
      update: {},
      create: { ...row },
    });
  }

  const tenants: Prisma.TenantCreateManyInput[] = [
    {
      id: tenantId,
      name: SVP_TENANT_NAME,
      raisonSociale: SVP_TENANT_NAME,
      adresse: "M'Sila",
      // Not VAT registered and no timbre: a BL total is the file's CA, to the centime.
      assujettiTva: false,
      timbreEnabled: false,
      priceLevelCount: PRICE_LEVELS.length,
      // Nobody has a GPS point here; with the check on, every operation would be flagged.
      featureRevokes: ['GEO_CHECK'],
    },
  ];
  await add('tenant', tx.tenant, tenants);
  const business = await tx.plan.findUniqueOrThrow({ where: { code: 'BUSINESS' } });
  const subscriptions: Prisma.SubscriptionCreateManyInput[] = [
    {
      id: svpId('subscription'),
      tenantId,
      planId: business.id,
      status: 'ACTIVE',
      edition: 'ENTREPRISE',
      isFree: true,
      currentPeriodEnd: new Date(),
    },
  ];
  await add('subscription', tx.subscription, subscriptions);

  const defaultUnits = { tenantId, id: { not: CAISSE_UNIT_ID } };
  const unitsBefore = await tx.unit.count({ where: defaultUnits });
  await createDefaultUnits(tx, tenantId);
  const defaults = (await tx.unit.count({ where: defaultUnits })) - unitsBefore;
  counts.push({ label: 'default units', created: defaults, existing: unitsBefore });
  const units: Prisma.UnitCreateManyInput[] = [
    {
      id: CAISSE_UNIT_ID,
      tenantId,
      code: 'CUSTOM-SVPCAISSE',
      name: 'Caisse',
      allowsDecimal: false,
    },
  ];
  await add('unit Caisse', tx.unit, units);
  const levels: Prisma.PriceLevelCreateManyInput[] = PRICE_LEVELS.map((l) => ({
    id: levelId(l.position),
    tenantId,
    position: l.position,
    name: l.name,
  }));
  await add('price levels', tx.priceLevel, levels);

  const depots: Prisma.WarehouseCreateManyInput[] = [
    {
      ...at,
      id: MAIN_WAREHOUSE_ID,
      name: 'Dépôt principal',
      type: 'MAIN',
      isDefault: true,
    },
  ];
  await add('main dépôt', tx.warehouse, depots);
  await tx.expenseCategory.createMany({
    data: DEFAULT_EXPENSE_CATEGORIES.map((c) => ({ tenantId, ...c })),
    skipDuplicates: true,
  });

  const users: Prisma.UserCreateManyInput[] = [
    {
      ...at,
      id: OWNER_ID,
      email: SVP_OWNER_EMAIL,
      passwordHash: hashes.get(OWNER_ID)!,
      fullName: 'Propriétaire SVP',
      role: 'OWNER',
    },
    ...plan.users.map((u) => ({
      ...at,
      ...u,
      passwordHash: hashes.get(u.id)!,
      createdBy: OWNER_ID,
    })),
  ];
  await add('users', tx.user, users);
  const access: Prisma.UserWarehouseAccessCreateManyInput[] = plan.users.map((u) => ({
    id: svpId('access', u.id),
    tenantId,
    userId: u.id,
    warehouseId: MAIN_WAREHOUSE_ID,
    level: 'OPERATE',
  }));
  await add('dépôt access', tx.userWarehouseAccess, access);

  // Catalogue
  const brands: Prisma.BrandCreateManyInput[] = BRANDS.map((name) => ({
    id: svpId('brand', name),
    tenantId,
    name,
  }));
  await add('brands', tx.brand, brands);
  const families: Prisma.CategoryCreateManyInput[] = CATEGORY_FAMILIES.map((name) => ({
    id: categoryId(name),
    tenantId,
    name,
  }));
  await add('families', tx.category, families);
  const formatKeys = [...new Set(plan.products.map((p) => p.formatKey))];
  const formats: Prisma.CategoryCreateManyInput[] = formatKeys.map((key) => {
    const { family, name } = formatOf(key);
    return { id: categoryId(name), tenantId, name, parentId: categoryId(family) };
  });
  await add('format categories', tx.category, formats);
  const products: Prisma.ProductCreateManyInput[] = plan.products.map((p) => ({
    id: p.id,
    tenantId,
    reference: p.reference,
    designation: p.designation,
    categoryId: categoryId(p.category),
    brandId: svpId('brand', p.brand),
    baseUnitId: CAISSE_UNIT_ID,
    tvaRate: '0',
  }));
  await add('products', tx.product, products);
  const productUnits: Prisma.ProductUnitCreateManyInput[] = plan.products.map((p) => ({
    id: svpId('product-unit', p.reference),
    tenantId,
    productId: p.id,
    unitId: CAISSE_UNIT_ID,
    factorToBase: '1',
    isDefaultSale: true,
    isDefaultPurchase: true,
  }));
  await add('product units', tx.productUnit, productUnits);
  // The stats unit is one of the product's own units, so it can only be set now.
  for (const p of plan.products) {
    await tx.product.updateMany({
      where: { id: p.id, statsUnitId: null },
      data: { statsUnitId: svpId('product-unit', p.reference) },
    });
  }
  const prices: Prisma.ProductPriceCreateManyInput[] = plan.products.flatMap((p) =>
    pricesOf(data, p.formatKey).map(({ position, price }) => ({
      id: svpId('price', `${p.reference}|${position}`),
      tenantId,
      productId: p.id,
      productUnitId: svpId('product-unit', p.reference),
      priceLevelId: levelId(position),
      priceHt: price,
    })),
  );
  await add('prices', tx.productPrice, prices);

  // Places, canals and trucks
  const sectors: Prisma.SectorCreateManyInput[] = plan.sectors.map((s) => {
    const p = place(s.communeCode);
    return {
      ...at,
      id: sectorId(s.sector),
      name: s.sector,
      wilaya: p.wilaya,
      communes: [p.commune],
      wilayaCode: p.wilayaCode,
      communeCodes: [s.communeCode],
    };
  });
  await add('sectors', tx.sector, sectors);
  const segments: Prisma.ClientSegmentCreateManyInput[] = SEGMENTS.map((s) => ({
    ...at,
    id: segmentId(s.code),
    code: s.code,
    name: s.name,
  }));
  await add('segments', tx.clientSegment, segments);
  const vehicleTypes: Prisma.VehicleTypeCreateManyInput[] = SEGMENTS.map((s) => ({
    ...at,
    id: svpId('vehicle-type', s.code),
    code: s.code,
    name: s.vehicleType,
    codePrefix: s.prefix,
    activity: 'CASH_VAN',
  }));
  await add('vehicle types', tx.vehicleType, vehicleTypes);
  const trucks: Prisma.WarehouseCreateManyInput[] = plan.trucks.map((t) => ({
    ...at,
    id: t.id,
    name: t.code,
    code: t.code,
    type: 'VEHICLE',
    parentWarehouseId: MAIN_WAREHOUSE_ID,
    vehicleTypeId: svpId('vehicle-type', t.canal),
    wilayaCode: 28,
    assignedUserId: t.sellerId,
  }));
  await add('trucks', tx.warehouse, trucks);

  // Posts and their history, dated before the month (the API can only date "now").
  const communes = postCommunes(plan);
  const posts = [
    { key: 'area', name: "M'Sila", holder: CHEF_ID, kind: 'AREA' },
    { key: 'ville', name: "M'Sila ville", holder: supervisorId('ville'), kind: 'CITY' },
    { key: 'sud', name: "M'Sila sud / Gros", holder: supervisorId('sud'), kind: 'CITY' },
  ] as const;
  const zones: Prisma.FieldZoneCreateManyInput[] = posts.map((p) => ({
    ...at,
    id: post(p.key),
    name: p.name,
    kind: p.kind,
    parentZoneId: p.key === 'area' ? null : post('area'),
    wilayaCodes: p.key === 'area' ? AREA_WILAYAS : [],
    communeCodes: p.key === 'area' ? [] : communes[p.key],
    responsibleUserId: p.holder,
  }));
  await add('posts', tx.fieldZone, zones);
  const holders: Prisma.ZoneResponsibleAssignmentCreateManyInput[] = posts.map((p) => ({
    id: svpId('post-holder', p.key),
    tenantId,
    zoneId: post(p.key),
    userId: p.holder,
    fromAt: ASSIGN_AT,
    setBy: OWNER_ID,
    reason: SOURCE,
  }));
  await add('post history', tx.zoneResponsibleAssignment, holders);
  const driven = plan.trucks.filter((t) => t.sellerId !== null);
  const drivers: Prisma.VehicleAssignmentCreateManyInput[] = driven.map((t) => ({
    id: svpId('driver', t.code),
    tenantId,
    vehicleId: t.id,
    userId: t.sellerId,
    fromAt: ASSIGN_AT,
    setBy: OWNER_ID,
    reason: SOURCE,
  }));
  await add('truck history', tx.vehicleAssignment, drivers);
  const sellerZones: Prisma.SellerZoneAssignmentCreateManyInput[] = driven.map((t) => ({
    id: svpId('seller-zone', t.code),
    tenantId,
    userId: t.sellerId!,
    zoneId: post(t.post),
    validFrom: ASSIGN_AT,
    assignedBy: OWNER_ID,
  }));
  await add('seller zones', tx.sellerZoneAssignment, sellerZones);

  // Aides: HR files without a user. Their salary is not in the file, so none is written.
  const employees: Prisma.EmployeeCreateManyInput[] = plan.aides.map((a, i) => ({
    ...at,
    id: svpId('employee', a.truckCode),
    matricule: `EMP-${String(i + 1).padStart(6, '0')}`,
    fullName: a.fullName,
    position: 'Aide vendeur',
    warehouseId: MAIN_WAREHOUSE_ID,
    hireDate: CALENDAR_FROM,
    contract: 'CDI',
    createdBy: OWNER_ID,
  }));
  await add('aides (employees)', tx.employee, employees);
  const balances: Prisma.EmployeeBalanceCreateManyInput[] = plan.aides.map((a) => ({
    id: svpId('employee-balance', a.truckCode),
    tenantId,
    employeeId: svpId('employee', a.truckCode),
  }));
  await add('employee balances', tx.employeeBalance, balances);
  await tx.documentSequence.createMany({
    data: [{ tenantId, docType: 'EMP', year: 0, lastNumber: plan.aides.length }],
    skipDuplicates: true,
  });

  // Clients and routes
  const clients: Prisma.ClientCreateManyInput[] = plan.clients.map((c) => ({
    ...at,
    ...place(c.communeCode),
    id: c.id,
    code: c.code,
    name: c.name,
    priceLevelId: levelId(c.priceLevel),
    segmentId: segmentId(c.canal),
    sectorId: c.sector === null ? null : sectorId(c.sector),
    assignedSellerId: c.sellerId,
    createdBy: OWNER_ID,
  }));
  await add('clients', tx.client, clients);
  const routes: Prisma.RouteCreateManyInput[] = plan.routes.map((r) => ({
    ...at,
    id: r.id,
    name: r.name,
    sellerId: r.sellerId,
    vehicleId: truckId(r.truckCode),
    weekdays: [r.weekday],
    segmentId: segmentId(r.canal),
  }));
  await add('routes', tx.route, routes);
  const stops: Prisma.RouteStopCreateManyInput[] = plan.routes.flatMap((r) =>
    r.clientIds.map((clientId, i) => ({
      ...at,
      id: svpId('stop', `${r.id}|${clientId}`),
      routeId: r.id,
      clientId,
      position: i + 1,
    })),
  );
  await add('route stops', tx.routeStop, stops);

  const calendar: Prisma.TenantWorkCalendarVersionCreateManyInput[] = [
    {
      id: svpId('calendar'),
      tenantId,
      validFrom: CALENDAR_FROM,
      weeklyOffDays: [5],
      createdBy: OWNER_ID,
    },
  ];
  await add('work calendar', tx.tenantWorkCalendarVersion, calendar);

  // Objectives of October 2019, per truck and per post (some trucks have no driver, so the
  // targets API cannot reach them). Company and per-seller ones go through the API.
  const perTruck = plan.trucks.map((t) => ({ ...t, targets: truckTargets(data, t.code) }));
  const subjects: {
    key: string;
    on: { vehicleId: string } | { zoneId: string };
    targets: PlannedTarget[];
  }[] = [
    ...perTruck.map((t) => ({ key: t.code, on: { vehicleId: t.id }, targets: t.targets })),
    ...posts.map((p) => ({
      key: p.key,
      on: { zoneId: post(p.key) },
      targets: sumTargets(
        perTruck.filter((t) => p.key === 'area' || t.post === p.key).map((t) => t.targets),
      ),
    })),
  ];
  const targets: Prisma.SalesTargetCreateManyInput[] = subjects.flatMap((s) =>
    s.targets.map((t) => ({
      id: svpId('target', `${s.key}|${t.metric}|${t.category ?? ''}`),
      tenantId,
      periodStart: TARGET_PERIOD,
      ...s.on,
      metric: t.metric,
      categoryId: t.category === null ? null : categoryId(t.category),
      scopeKey: t.category === null ? '' : scopeKey({ categoryId: categoryId(t.category) }),
      targetValue: t.value.toFixed(3),
      createdBy: OWNER_ID,
      updatedBy: OWNER_ID,
    })),
  );
  await add('objectives', tx.salesTarget, targets);

  // Audit
  const log = (
    key: string,
    action: string,
    entity: string,
    entityId: string,
    after: Record<string, Prisma.InputJsonValue | null>,
  ): Prisma.AuditLogCreateManyInput => ({
    id: svpId('audit', key),
    tenantId,
    userId: OWNER_ID,
    action,
    entity,
    entityId,
    after: { ...after, source: SOURCE },
  });
  const from = ASSIGN_AT.toISOString();
  const audit: Prisma.AuditLogCreateManyInput[] = [
    log('tenant', 'SEED_SVP_TENANT', 'Tenant', tenantId, { name: SVP_TENANT_NAME }),
    ...posts.map((p) =>
      log(`post-${p.key}`, 'ZONE_HOLDER_CHANGED', 'FieldZone', post(p.key), {
        userId: p.holder,
        fromAt: from,
      }),
    ),
    ...driven.map((t) =>
      log(`driver-${t.code}`, 'VEHICLE_DRIVER_CHANGED', 'Warehouse', t.id, {
        userId: t.sellerId,
        fromAt: from,
      }),
    ),
    ...driven.map((t) =>
      log(`seller-zone-${t.code}`, 'SELLER_ZONE_ASSIGNED', 'User', t.sellerId!, {
        zoneId: post(t.post),
        validFrom: from,
      }),
    ),
    ...subjects
      .filter((s) => s.targets.length > 0)
      .map((s) =>
        log(`targets-${s.key}`, 'TARGETS_GRID_SAVED', 'SalesTarget', Object.values(s.on)[0]!, {
          period: '2019-10',
          changes: s.targets.map((t) => ({
            metric: t.metric,
            category: t.category,
            value: t.value.toFixed(3),
          })),
        }),
      ),
  ];
  await add('audit log', tx.auditLog, audit);
}

function communeReport(plan: Plan): string {
  const rows = plan.labels.map(({ label, place: p }) => {
    const where = place(p.communeCode);
    const codes = plan.routes.filter((r) => r.name === p.sector).map((r) => r.truckCode);
    return `| ${label} | ${p.sector} | ${where.commune} (${p.communeCode}) | ${where.wilayaCode} | ${
      p.sure ? 'sure' : 'guessed'
    } | ${[...new Set(codes)].join(', ')} |`;
  });
  return [
    '# Routing secteurs to communes',
    '',
    '| Label in the file | Sector | Commune | Wilaya | Confidence | Trucks |',
    '|---|---|---|---|---|---|',
    ...rows,
    '',
    "Gros and demi-gros clients have no secteur in the file: commune M'Sila (guessed).",
    'A day with visits and no secteur gets its own route and clients, with no sector.',
    '',
  ].join('\n');
}

async function main(): Promise<void> {
  const target = checkTarget(process.env);
  if (!target.ok) throw new Error(`Refused: ${target.error}`);
  if (target.target !== 'local' || process.env['SVP_TENANT_OWNER_EMAIL']) {
    throw new Error('Refused: only the new local tenant is implemented by this script');
  }
  console.log(`Target: local (db ${target.dbHost}:${target.dbPort})`);

  const data = await loadSvp(process.env['SVP_XLSX'] ?? DEFAULT_XLSX);
  const plan = buildPlan(data, { realNames: process.argv.includes('--real-names') });
  const password = process.env['SEED_OWNER_PASSWORD'] ?? 'Demo1234!';
  const hashes = new Map<string, string>();
  for (const id of [OWNER_ID, ...plan.users.map((u) => u.id)]) {
    hashes.set(id, await argon2.hash(password, { type: argon2.argon2id }));
  }

  // The owner connection: the seed writes across tables, outside the RLS policies.
  const url = process.env['DATABASE_URL_MIGRATE'] ?? process.env['DATABASE_URL']!;
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const counts: Count[] = [];
  try {
    await prisma.$transaction((tx) => seedTenant(tx, data, plan, hashes, counts), {
      timeout: 180_000,
    });
  } finally {
    await prisma.$disconnect();
  }

  const out = process.env['SVP_OUT'] ?? DEFAULT_OUT;
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'communes.md'), communeReport(plan));

  for (const c of counts) console.log(`${c.label}: ${c.created} created, ${c.existing} existing`);
  const created = counts.reduce((n, c) => n + c.created, 0);
  const existing = counts.reduce((n, c) => n + c.existing, 0);
  console.log(
    `SVP master data: ${created} created, ${existing} existing. Owner ${SVP_OWNER_EMAIL}`,
  );
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
