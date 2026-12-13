/**
 * Local test data: the master data of "SVP Octobre 2019.xlsx" in its own tenant (catalogue,
 * places, trucks, posts, users, clients, routes, truck and post objectives). Money and stock
 * are not written here (the activity seed sends them through the API). Idempotent: fixed ids,
 * existing rows are never overwritten, a second run prints "0 created".
 *
 * With `SVP_TENANT_OWNER_EMAIL` it writes into that company instead (existing.ts): "SVP "
 * names, its own dépôt and caisse, no company data changed, needed modules switched on.
 *
 *   pnpm --filter @erp/api db:seed:svp [--real-names]
 *
 * Env: DATABASE_URL (see target-guard.ts), SVP_TARGET, SVP_XLSX, SVP_OUT, SEED_OWNER_PASSWORD.
 */
import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  DEFAULT_EXPENSE_CATEGORIES,
  DEFAULT_PACKAGE_GRID,
  FIELD_ROLES,
  OFFICE_ROLES,
  type Role,
  scopeKey,
  seatsUsed,
  wilayaName,
} from '@erp/shared';
import { communeByCode, communesOf } from '@erp/shared/communes';
import * as argon2 from 'argon2';
import { EDITION_PRICE_DEFAULTS, PLAN_DEFAULTS } from '../../src/billing/plans';
import { createDefaultUnits } from '../../src/catalog/catalog-defaults';
import type { Prisma, PrismaClient } from '../../src/generated/prisma/client';
import {
  assertNoOther2019Sale,
  assertOldUnchanged,
  type Change,
  changeSettings,
  confirmTarget,
  existingOwner,
  openDb,
  type Owner,
  printSnapshot,
  snapshot,
  type SvpRows,
} from './existing';
import {
  ASSIGN_AT,
  CALENDAR_FROM,
  named,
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
  chefId,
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
interface Company {
  tenantId: string;
  ownerId: string;
  /** Set when SVP goes into a company that was already there. */
  existing: boolean;
}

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

type Add = ReturnType<typeof seeder>;

/** The new local tenant: company, subscription, units, price levels, dépôt and owner. */
async function newTenant(
  tx: Tx,
  { tenantId, ownerId }: Company,
  add: Add,
  counts: Count[],
  ownerHash: string,
): Promise<void> {
  const CAISSE_UNIT_ID = svpId('unit', 'caisse');
  const levelId = (position: number): string => svpId('price-level', String(position));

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
  const levels: Prisma.PriceLevelCreateManyInput[] = PRICE_LEVELS.map((l) => ({
    id: levelId(l.position),
    tenantId,
    position: l.position,
    name: l.name,
  }));
  await add('price levels', tx.priceLevel, levels);

  const depots: Prisma.WarehouseCreateManyInput[] = [
    {
      tenantId,
      createdAt: ASSIGN_AT,
      id: svpId('warehouse', 'main'),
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
  const owner: Prisma.UserCreateManyInput[] = [
    {
      tenantId,
      createdAt: ASSIGN_AT,
      id: ownerId,
      email: SVP_OWNER_EMAIL,
      passwordHash: ownerHash,
      fullName: 'Propriétaire SVP',
      role: 'OWNER',
    },
  ];
  await add('owner', tx.user, owner);
}

/**
 * In an existing company: a dépôt and a caisse for SVP alone, so its stock and its cash
 * sales never touch the company's own.
 */
async function ownDepot(tx: Tx, { tenantId, ownerId }: Company, add: Add): Promise<void> {
  const depotId = svpId('warehouse', 'main');
  const depots: Prisma.WarehouseCreateManyInput[] = [
    {
      tenantId,
      createdAt: ASSIGN_AT,
      id: depotId,
      name: named('Dépôt'),
      type: 'SECONDARY',
    },
  ];
  await add('SVP dépôt', tx.warehouse, depots);
  const caisses: Prisma.CashAccountCreateManyInput[] = [
    {
      tenantId,
      id: svpId('cash-account'),
      name: named('Caisse'),
      type: 'CAISSE',
      warehouseId: depotId,
      // The default of this dépôt only: the company's defaults stay as they are.
      isDefault: true,
      createdBy: ownerId,
    },
  ];
  await add('SVP caisse', tx.cashAccount, caisses);
  await tx.cashAccountBalance.createMany({
    data: [{ tenantId, cashAccountId: svpId('cash-account') }],
    skipDuplicates: true,
  });
}

/**
 * A company that pays must have bought what SVP adds: its trucks, its dépôt, and seats for
 * its accounts (the rule the API applies, packages/shared/offer.ts).
 */
async function assertOfferHasRoom(
  prisma: PrismaClient,
  tenantId: string,
  plan: Plan,
  rows: SvpRows,
): Promise<void> {
  const sub = await prisma.subscription.findUniqueOrThrow({ where: { tenantId } });
  if (sub.isFree) return;
  if (sub.currentPeriodEnd < new Date()) {
    throw new Error("Refused: the company's subscription period is over, the API would refuse");
  }
  const price = await prisma.packagePrice.findUnique({ where: { edition: sub.edition } });
  const grid = price ? { fieldUsersPerVehicle: price.fieldUsersPerVehicle } : DEFAULT_PACKAGE_GRID;
  const refuse = (what: string, bought: number, needed: number) => {
    throw new Error(
      `Refused: the company's offer has ${bought} ${what} and ${needed} are needed with SVP. ` +
        "Raise the company's quantities (super-admin), then run again. Nothing was written.",
    );
  };

  const live = { tenantId, deletedAt: null };
  const room = async (
    what: string,
    bought: number,
    types: ('MAIN' | 'SECONDARY' | 'VEHICLE')[],
    ids: string[],
  ) => {
    const where = { ...live, active: true, type: { in: types } };
    const current = await prisma.warehouse.count({ where });
    const mine = await prisma.warehouse.count({ where: { ...where, id: { in: ids } } });
    const needed = current + ids.length - mine;
    if (ids.length > mine && needed > bought) refuse(what, bought, needed);
  };
  await room(
    'trucks',
    sub.vehicles,
    ['VEHICLE'],
    plan.trucks.map((t) => t.id),
  );
  await room('dépôts', sub.warehouses, ['MAIN', 'SECONDARY'], [svpId('warehouse', 'main')]);

  const users = await prisma.user.findMany({ where: live, select: { id: true, role: true } });
  const existing = new Set(users.map((u) => u.id));
  const seats = (accounts: { role: Role }[]) =>
    seatsUsed(
      {
        office: accounts.filter((a) => OFFICE_ROLES.includes(a.role)).length,
        field: accounts.filter((a) => FIELD_ROLES.includes(a.role)).length,
      },
      sub,
      grid,
    );
  const added = plan.users.filter((u) => !existing.has(u.id) && rows.userIds.includes(u.id));
  const current = seats(users);
  const needed = seats([...users, ...added]);
  if (needed > current && needed > sub.officeUsers) refuse('user seats', sub.officeUsers, needed);
}

/** What stops a run into an existing company. Reads only: nothing is written before it. */
async function preflight(
  prisma: PrismaClient,
  { tenantId }: Company,
  plan: Plan,
  rows: SvpRows,
): Promise<void> {
  await assertOfferHasRoom(prisma, tenantId, plan, rows);
  const accounts = await prisma.cashAccount.count({
    where: { tenantId, id: { not: rows.cashAccountId } },
  });
  if (accounts === 0) {
    // With only the SVP caisse, the company would never get its default accounts.
    throw new Error('Refused: the company has no cash account yet; open Trésorerie once first');
  }
  await assertNoOther2019Sale(prisma, tenantId, rows);

  const ours = {
    brand: BRANDS.map((n) => svpId('brand', n)),
    category: [
      ...CATEGORY_FAMILIES.map(categoryId),
      ...plan.products.map((p) => categoryId(p.category)),
    ],
    sector: plan.sectors.map((s) => sectorId(s.sector)),
    fieldZone: (['area', 'ville', 'sud'] as const).map(post),
  };
  const svpName = { tenantId, name: { startsWith: 'SVP ' } };
  const foreign = {
    brand: await prisma.brand.count({ where: { ...svpName, id: { notIn: ours.brand } } }),
    category: await prisma.category.count({ where: { ...svpName, id: { notIn: ours.category } } }),
    sector: await prisma.sector.count({ where: { ...svpName, id: { notIn: ours.sector } } }),
    post: await prisma.fieldZone.count({ where: { ...svpName, id: { notIn: ours.fieldZone } } }),
  };
  const taken = Object.entries(foreign).filter(([, n]) => n > 0);
  if (taken.length > 0) {
    throw new Error(
      `Refused: "SVP " names that are not the seed's: ${taken.map(([k]) => k).join(', ')}`,
    );
  }

  // First run only: later the 2019 objectives are SVP's own.
  if ((await prisma.product.count({ where: { id: { in: rows.productIds } } })) === 0) {
    const periodStart = { gte: new Date('2019-01-01'), lte: new Date('2019-12-31') };
    const targets =
      (await prisma.salesTarget.count({ where: { tenantId, periodStart } })) +
      (await prisma.vehicleTarget.count({ where: { tenantId, periodStart } }));
    if (targets > 0) throw new Error('Refused: the company already has 2019 objectives');
  }
}

async function seedTenant(
  tx: Tx,
  data: SvpData,
  plan: Plan,
  hashes: Map<string, string>,
  counts: Count[],
  company: Company,
): Promise<void> {
  const add = seeder(counts);
  const { tenantId, ownerId: OWNER_ID, existing } = company;
  const MAIN_WAREHOUSE_ID = svpId('warehouse', 'main');
  const CAISSE_UNIT_ID = svpId('unit', 'caisse');
  const at = { tenantId, createdAt: ASSIGN_AT };

  if (existing) await ownDepot(tx, company, add);
  else await newTenant(tx, company, add, counts, hashes.get(OWNER_ID)!);

  const units: Prisma.UnitCreateManyInput[] = [
    {
      id: CAISSE_UNIT_ID,
      tenantId,
      code: 'CUSTOM-SVPCAISSE',
      name: named('Caisse'),
      allowsDecimal: false,
    },
  ];
  await add('unit Caisse', tx.unit, units);
  const levelRows = await tx.priceLevel.findMany({
    where: { tenantId },
    select: { id: true, position: true },
  });
  const levelId = (position: number): string => {
    const level = levelRows.find((l) => l.position === position);
    if (!level) throw new Error(`The company has no price level ${position}`);
    return level.id;
  };

  const users: Prisma.UserCreateManyInput[] = plan.users.map((u) => ({
    ...at,
    ...u,
    fullName: named(u.fullName),
    passwordHash: hashes.get(u.id)!,
    createdBy: OWNER_ID,
  }));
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
    name: named(name),
  }));
  await add('brands', tx.brand, brands);
  const families: Prisma.CategoryCreateManyInput[] = CATEGORY_FAMILIES.map((name) => ({
    id: categoryId(name),
    tenantId,
    name: named(name),
  }));
  await add('families', tx.category, families);
  const formatKeys = [...new Set(plan.products.map((p) => p.formatKey))];
  const formats: Prisma.CategoryCreateManyInput[] = formatKeys.map((key) => {
    const { family, name } = formatOf(key);
    return { id: categoryId(name), tenantId, name: named(name), parentId: categoryId(family) };
  });
  await add('format categories', tx.category, formats);
  const products: Prisma.ProductCreateManyInput[] = plan.products.map((p) => ({
    id: p.id,
    tenantId,
    reference: existing ? `SVP-${p.reference}` : p.reference,
    designation: named(p.designation),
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
      name: named(s.sector),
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
    code: existing ? `SVP-${s.code}` : s.code,
    name: named(s.name),
  }));
  await add('segments', tx.clientSegment, segments);
  const vehicleTypes: Prisma.VehicleTypeCreateManyInput[] = SEGMENTS.map((s) => ({
    ...at,
    id: svpId('vehicle-type', s.code),
    code: existing ? `SVP-${s.code}` : s.code,
    name: named(s.vehicleType),
    codePrefix: named(s.prefix),
    activity: 'CASH_VAN',
  }));
  await add('vehicle types', tx.vehicleType, vehicleTypes);
  const trucks: Prisma.WarehouseCreateManyInput[] = plan.trucks.map((t) => ({
    ...at,
    id: t.id,
    name: named(t.code),
    code: named(t.code),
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
    { key: 'area', name: "M'Sila", holder: chefId(), kind: 'AREA' },
    { key: 'ville', name: "M'Sila ville", holder: supervisorId('ville'), kind: 'CITY' },
    { key: 'sud', name: "M'Sila sud / Gros", holder: supervisorId('sud'), kind: 'CITY' },
  ] as const;
  const zones: Prisma.FieldZoneCreateManyInput[] = posts.map((p) => ({
    ...at,
    id: post(p.key),
    name: named(p.name),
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
    // The company's own numbering is left alone.
    matricule: existing
      ? `SVP-EMP-${String(i + 1).padStart(3, '0')}`
      : `EMP-${String(i + 1).padStart(6, '0')}`,
    fullName: named(a.fullName),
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
  if (!existing) {
    await tx.documentSequence.createMany({
      data: [{ tenantId, docType: 'EMP', year: 0, lastNumber: plan.aides.length }],
      skipDuplicates: true,
    });
  }

  // Clients and routes
  const clients: Prisma.ClientCreateManyInput[] = plan.clients.map((c) => ({
    ...at,
    ...place(c.communeCode),
    id: c.id,
    code: c.code,
    name: existing ? named(c.name.startsWith('Client ') ? c.name : `Client ${c.name}`) : c.name,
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
    name: named(r.name),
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

  // An existing company's calendar is handled with its settings.
  if (!existing) {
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
  }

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
    ...(existing
      ? []
      : [log('tenant', 'SEED_SVP_TENANT', 'Tenant', tenantId, { name: SVP_TENANT_NAME })]),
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
  console.log(`Target: ${target.target} (db ${target.dbHost}:${target.dbPort})`);

  // The owner connection: the seed writes across tables, outside the RLS policies.
  const prisma = openDb();
  try {
    await confirmTarget(prisma, target);
    // Before the plan is built: it switches the ids and names to "into an existing company".
    const owner = await existingOwner(prisma);
    await seed(prisma, owner);
  } finally {
    await prisma.$disconnect();
  }
}

async function seed(prisma: PrismaClient, owner: Owner | null): Promise<void> {
  const data = await loadSvp(process.env['SVP_XLSX'] ?? DEFAULT_XLSX);
  const plan = buildPlan(data, { realNames: process.argv.includes('--real-names') });
  const company: Company = owner
    ? { tenantId: owner.tenantId, ownerId: owner.id, existing: true }
    : { tenantId: SVP_TENANT_ID, ownerId: svpId('user', 'owner'), existing: false };
  const rows: SvpRows = {
    productIds: plan.products.map((p) => p.id),
    clientIds: plan.clients.map((c) => c.id),
    userIds: plan.users.map((u) => u.id),
    cashAccountId: svpId('cash-account'),
  };
  const out = process.env['SVP_OUT'] ?? DEFAULT_OUT;
  mkdirSync(out, { recursive: true });

  let before;
  if (company.existing) {
    await preflight(prisma, company, plan, rows);
    const { name } = await prisma.tenant.findUniqueOrThrow({
      where: { id: company.tenantId },
      select: { name: true },
    });
    console.log(`Company: ${name}`);
    before = await snapshot(prisma, company.tenantId, rows);
    printSnapshot('Before', before);
  }

  const password = process.env['SEED_OWNER_PASSWORD'] ?? 'Demo1234!';
  const hashes = new Map<string, string>();
  for (const id of [company.ownerId, ...plan.users.map((u) => u.id)]) {
    hashes.set(id, await argon2.hash(password, { type: argon2.argon2id }));
  }

  const counts: Count[] = [];
  let changes: Change[] = [];
  await prisma.$transaction(
    async (tx) => {
      if (company.existing) changes = await changeSettings(tx, company);
      await seedTenant(tx, data, plan, hashes, counts, company);
    },
    { timeout: 180_000 },
  );

  writeFileSync(join(out, 'communes.md'), communeReport(plan));
  for (const c of counts) console.log(`${c.label}: ${c.created} created, ${c.existing} existing`);
  const created = counts.reduce((n, c) => n + c.created, 0);
  const existing = counts.reduce((n, c) => n + c.existing, 0);
  console.log(`SVP master data: ${created} created, ${existing} existing.`);

  if (!before) {
    console.log(`Owner ${SVP_OWNER_EMAIL}`);
    return;
  }
  const lines = changes.map((c) => `${c.setting}: ${c.before} -> ${c.after}`);
  console.log(
    lines.length ? `Settings changed:\n  ${lines.join('\n  ')}` : 'Settings changed: none',
  );
  if (lines.length) writeFileSync(join(out, 'existing-settings.md'), `${lines.join('\n')}\n`);
  const after = await snapshot(prisma, company.tenantId, rows);
  printSnapshot('After', after);
  assertOldUnchanged(before, after);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
