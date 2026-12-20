/**
 * Test data of the phase 37 pass (distribution statistics). Not the app seed.
 *
 * Everything is created through the real API, and every user is invited with
 * `POST /users/invite` and accepts his invitation. The API stamps every row "now", so the
 * month of activity (November 2026) is then dated in the past by SQL, as the owner role:
 * see sql/stats-seed-history.sql for the exact list of rows written by SQL and why. The
 * `AT(...)` entries below are the dates handed to that file (Africa/Algiers, UTC+1).
 *
 * The expected figures of this data are written by hand in sql/stats-truth.sql.
 *
 *   API=http://localhost:3371 DB=postgresql://erp:erp@127.0.0.1:5441/erp_test37 \
 *     pnpm test:stats:seed
 *
 * Every run makes new companies and overwrites .auth/stats-fixture.json.
 *
 *   A  Distribution, DISTRIBUTION_STATS on: the company whose figures are checked
 *   B  Distribution, same truck, segment and product codes, its own amounts (leaks show)
 *   E  Essentiel (no DISTRIBUTION_STATS)
 *   D  Distribution with DISTRIBUTION_STATS revoked by the super-admin
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  adminToken,
  Api,
  invite,
  PASSWORD,
  patchSettings,
  type Company,
  type Staff,
  uniq,
} from '../lib/audit.ts';
import { API, ARTIFACTS, DB } from '../lib/config.ts';
import { algiersToday } from '../lib/audit.ts';
import { closeDb, db, query } from '../lib/db.ts';
import { assertThrowawayTarget } from '../lib/fiscal-fixture.ts';
import { assert } from '../lib/harness.ts';
import { call, register } from '../lib/http.ts';
import {
  assertT37Db,
  saveStatsFixture,
  type StatsTenant,
  type StatsUser,
} from '../lib/stats-fixture.ts';

assertT37Db();

// ---------------------------------------------------------------- dates for the SQL step

const dated: { kind: string; id: string; at: string }[] = [];
/** `local` is an Algiers wall clock, `2026-11-02 09:00`. */
const AT = (kind: string, id: string, local: string): void => {
  dated.push({ kind, id, at: `${local.replace(' ', 'T')}:00+01:00` });
};
const today = algiersToday();

// ---------------------------------------------------------------- company and catalogue

async function company(label: string, edition: 'ESSENTIEL' | 'DISTRIBUTION'): Promise<Company> {
  const tag = uniq('t37');
  const session = await register(
    `T37 ${label} ${tag}`,
    `Owner ${label}`,
    `${tag}@audit.local`,
    PASSWORD,
    'DISTRIBUTEUR',
  );
  await call(`/admin/tenants/${session.tenantId}/subscription`, {
    method: 'PATCH',
    token: await adminToken(),
    body: { isFree: true, edition },
  });
  const owner = new Api(session.token, `owner(${label})`);
  const settings = await owner.read<Record<string, unknown>>('/tenant/settings');
  await patchSettings(owner, settings, { geoCheckMode: 'OFF' });
  const units = await owner.read<{ id: string; code: string }[]>('/units');
  const levels = await owner.read<{ id: string; position: number }[]>('/price-levels');
  const warehouses = await owner.read<{ id: string; type: string }[]>('/warehouses');
  return {
    session,
    tenantId: session.tenantId,
    owner,
    units: Object.fromEntries(units.map((u) => [u.code, u.id])),
    levels: [...levels].sort((a, b) => a.position - b.position).map((l) => l.id),
    mainWarehouseId: warehouses.find((w) => w.type === 'MAIN')!.id,
  };
}

function emptyTenant(c: Company): StatsTenant {
  return {
    tenantId: c.tenantId,
    password: PASSWORD,
    users: {
      owner: {
        id: c.session.userId,
        email: c.session.email,
        role: 'OWNER',
        token: c.session.token,
      },
    },
    depots: { MAIN: c.mainWarehouseId },
    types: {},
    trucks: {},
    products: {},
    brands: {},
    categories: {},
    segments: {},
    sectors: {},
    clients: {},
    routes: {},
    zones: {},
    sales: {},
    returns: {},
    orders: {},
    payments: {},
    transfers: {},
    visits: {},
    sessions: {},
  };
}

const asUser = (s: Staff): StatsUser => ({
  id: s.id,
  email: s.email,
  role: s.role,
  token: s.api.token,
});

const created = async (api: Api, path: string, body: unknown): Promise<string> =>
  (await api.post<{ id: string }>(path, body, null)).id;

interface ProductSpec {
  priceHt: string;
  cost: string;
  weightKg?: string;
  brand?: string;
  category?: string;
}

const productBody = (c: Company, t: StatsTenant, ref: string, p: ProductSpec) => ({
  reference: ref,
  designation: `Article ${ref}`,
  baseUnitId: c.units['PIECE']!,
  tvaRate: '19',
  minStock: '0',
  ...(p.weightKg ? { weightKg: p.weightKg } : {}),
  ...(p.brand ? { brandId: t.brands[p.brand]! } : {}),
  ...(p.category ? { categoryId: t.categories[p.category]! } : {}),
  units: [
    {
      unitId: c.units['PIECE']!,
      factorToBase: '1',
      barcode: null,
      isDefaultSale: true,
      isDefaultPurchase: true,
    },
  ],
  prices: c.levels
    .slice(0, 3)
    .map((priceLevelId) => ({ unitId: c.units['PIECE']!, priceLevelId, priceHt: p.priceHt })),
});

async function catalogue(
  c: Company,
  t: StatsTenant,
  specs: Record<string, ProductSpec>,
  opening: boolean,
): Promise<void> {
  for (const [ref, p] of Object.entries(specs)) {
    t.products[ref] = await created(c.owner, '/products', productBody(c, t, ref, p));
  }
  if (!opening) return;
  await c.owner.post('/stock/opening', {
    note: 'test 37 opening',
    lines: Object.entries(specs).map(([ref, p]) => ({
      productId: t.products[ref]!,
      unitId: c.units['PIECE']!,
      qty: '2000',
      unitCost: p.cost,
    })),
  });
}

type Lines = [ref: string, qty: string][];
const lines = (c: Company, t: StatsTenant, l: Lines) =>
  l.map(([ref, qty]) => ({ productId: t.products[ref]!, unitId: c.units['PIECE']!, qty }));

interface SaleRow {
  id: string;
  lines: { id: string; productId: string }[];
}

/** One validated sale, dated `at` by the SQL step. */
async function sell(
  c: Company,
  t: StatsTenant,
  key: string,
  by: Api,
  client: string,
  at: string,
  l: Lines,
  extra: Record<string, unknown> = {},
): Promise<SaleRow> {
  const res = await by.post<{ sale: SaleRow }>('/sales/quick', {
    type: 'BL',
    clientId: t.clients[client]!,
    documentDate: today,
    lines: lines(c, t, l),
    ...extra,
  });
  t.sales[key] = res.sale.id;
  AT('sale', res.sale.id, at);
  return res.sale;
}

async function giveBack(
  c: Company,
  t: StatsTenant,
  key: string,
  sale: SaleRow,
  ref: string,
  qty: string,
  disposition: 'DAMAGED' | 'RESTOCK',
  at: string,
): Promise<void> {
  await c.owner.post(`/sales/${sale.id}/returns`, {
    disposition,
    reason: 'test 37 retour',
    lines: [{ saleLineId: sale.lines.find((l) => l.productId === t.products[ref])!.id, qty }],
  });
  const [row] = await query<{ id: string }>(
    `SELECT id FROM sale_returns WHERE "saleId" = $1::uuid ORDER BY "createdAt" DESC LIMIT 1`,
    [sale.id],
  );
  t.returns[key] = row!.id;
  AT('return', row!.id, at);
}

async function load(
  c: Company,
  t: StatsTenant,
  key: string,
  truck: string,
  l: Lines,
  at: string,
): Promise<void> {
  const draft = await c.owner.post<{ id: string }>('/stock-transfers', {
    type: 'LOAD',
    fromWarehouseId: c.mainWarehouseId,
    toWarehouseId: t.trucks[truck]!,
    lines: lines(c, t, l),
  });
  await c.owner.post(`/stock-transfers/${draft.id}/validate`, {});
  t.transfers[key] = draft.id;
  AT('transfer', draft.id, at);
}

/** A versement recorded with POST /payments. */
async function pay(
  t: StatsTenant,
  key: string,
  by: Api,
  client: string,
  amount: string,
  at: string,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const p = await by.post<{ id: string }>('/payments', {
    clientId: t.clients[client]!,
    amount,
    ...extra,
  });
  t.payments[key] = p.id;
  AT('payment', p.id, at);
  return p.id;
}

/** The versement a sale or a delivery recorded itself (paidAmount). */
async function salePayment(t: StatsTenant, key: string, saleId: string, at: string): Promise<void> {
  const [row] = await query<{ id: string }>(`SELECT id FROM payments WHERE "saleId" = $1::uuid`, [
    saleId,
  ]);
  t.payments[key] = row!.id;
  AT('payment', row!.id, at);
}

interface OrderRow {
  id: string;
  lines: { id: string; productId: string }[];
  saleId?: string | null;
}

async function order(
  c: Company,
  t: StatsTenant,
  key: string,
  by: Api,
  client: string,
  l: Lines,
  confirmed: string,
): Promise<OrderRow> {
  const draft = await by.post<{ id: string }>('/orders', {
    clientId: t.clients[client]!,
    lines: lines(c, t, l),
  });
  const o = await by.post<OrderRow>(`/orders/${draft.id}/confirm`, {});
  t.orders[key] = o.id;
  AT('order_confirmed', o.id, confirmed);
  return o;
}

async function deliver(
  c: Company,
  t: StatsTenant,
  key: string,
  by: Api,
  o: OrderRow,
  qty: Record<string, string>,
  paidAmount: string,
  at: string,
): Promise<string> {
  await by.post(`/orders/${o.id}/deliver`, {
    lines: o.lines.map((l) => ({
      orderLineId: l.id,
      qty: qty[Object.keys(t.products).find((r) => t.products[r] === l.productId)!] ?? '0',
    })),
    paidAmount,
    paymentMode: 'ESPECES',
  });
  const [row] = await query<{ saleId: string }>(`SELECT "saleId" FROM orders WHERE id = $1::uuid`, [
    o.id,
  ]);
  t.sales[key] = row!.saleId;
  AT('sale', row!.saleId, at);
  AT('order_delivered', o.id, at);
  if (paidAmount !== '0') await salePayment(t, key, row!.saleId, at);
  return row!.saleId;
}

async function visit(
  t: StatsTenant,
  key: string,
  by: Api,
  client: string,
  at: string,
  body: Record<string, unknown>,
): Promise<string> {
  const v = await by.post<{ id: string }>('/visits', {
    clientId: t.clients[client]!,
    // "now": the truck frozen on the visit is read from the driver history at this instant.
    startedAt: new Date().toISOString(),
    ...body,
  });
  t.visits[key] = v.id;
  AT('visit', v.id, at);
  return v.id;
}

async function cashSession(
  c: Company,
  t: StatsTenant,
  key: string,
  seller: string,
  short: number,
  day: string,
): Promise<string> {
  const s = await c.owner.post<{ id: string }>('/seller-sessions', {
    sellerId: t.users[seller]!.id,
  });
  const full = await c.owner.read<{ expected: { total: string } }>(`/seller-sessions/${s.id}`);
  await c.owner.post(`/seller-sessions/${s.id}/close`, {
    handedCash: (Number(full.expected.total) + short).toFixed(2),
  });
  t.sessions[key] = s.id;
  AT('session', s.id, `${day} 12:00`);
  return full.expected.total;
}

const refused: Record<string, string> = {};

// ---------------------------------------------------------------- tenant A

async function tenantA(): Promise<StatsTenant> {
  const c = await company('Stats A', 'DISTRIBUTION');
  const t = emptyTenant(c);
  const owner = c.owner;

  // ---- people
  const staff: Record<string, Staff> = {};
  const add = async (key: string, role: string, managerId: string | null = null) => {
    staff[key] = await invite(c, role, managerId);
    t.users[key] = asUser(staff[key]!);
  };
  await add('managerViewBatna', 'MANAGER');
  await add('managerOperateMsila', 'MANAGER');
  await add('noFinance', 'MANAGER');
  await add('supervisor', 'SUPERVISOR');
  await add('seller1', 'SELLER', t.users['supervisor']!.id);
  await add('seller2', 'SELLER', t.users['supervisor']!.id);
  await add('seller3', 'SELLER');
  await add('livreur1', 'LIVREUR');
  await add('livreur2', 'LIVREUR');
  await add('storekeeper', 'STOREKEEPER');
  const api = (key: string) => staff[key]!.api;

  // ---- dépôts, types, trucks
  t.depots['BAT'] = await created(owner, '/warehouses', {
    name: 'CDD Batna',
    type: 'SECONDARY',
    code: 'CDD-BAT',
  });
  t.depots['MSI'] = await created(owner, '/warehouses', {
    name: "CDD M'sila",
    type: 'SECONDARY',
    code: 'CDD-MSI',
  });
  await trucks(c, t, {
    'VAN-01': ['MXT', 28, 'MSI', 1000],
    'VAN-02': ['MXT', 28, 'MSI', 500],
    'PRV-01': ['PRV', 5, 'BAT', 800],
    'LIV-01': ['LIV', 5, 'BAT', 2000],
    'VAN-03': ['MXT', 5, 'MAIN', null],
    'LIV-02': ['LIV', 28, 'MAIN', 1500],
  });
  const drive = (truck: string, user: string) =>
    owner.post(`/warehouses/${t.trucks[truck]}/driver`, { userId: t.users[user]!.id });
  await drive('VAN-01', 'seller1');
  await drive('VAN-02', 'seller2');
  await drive('PRV-01', 'seller3');
  await drive('LIV-01', 'livreur1');

  // ---- reach
  const access = (user: string, rows: [string, string][]) =>
    owner.put(`/users/${t.users[user]!.id}/access`, {
      access: rows.map(([depot, level]) => ({ warehouseId: t.depots[depot]!, level })),
    });
  await access('managerViewBatna', [['BAT', 'VIEW_STATS']]);
  await access('managerOperateMsila', [['MSI', 'OPERATE']]);
  await access('supervisor', []);
  // Field staff work in the three dépôts, so an order carries no dépôt of its own and a
  // delivery leaves from the livreur's truck.
  for (const u of ['seller1', 'seller2', 'seller3', 'livreur1', 'livreur2']) {
    await access(u, [
      ['MAIN', 'OPERATE'],
      ['BAT', 'OPERATE'],
      ['MSI', 'OPERATE'],
    ]);
  }
  await owner.put(`/users/${t.users['noFinance']!.id}/permissions`, {
    grants: ['VIEW_ALL_WAREHOUSES'],
    revokes: ['REPORTS_FINANCE'],
  });

  // ---- catalogue
  t.brands['ALPHA'] = await created(owner, '/brands', { name: 'Alpha' });
  t.brands['BETA'] = await created(owner, '/brands', { name: 'Beta' });
  t.categories['Boissons'] = await created(owner, '/categories', { name: 'Boissons' });
  for (const sub of ['Jus', 'Sodas']) {
    t.categories[sub] = await created(owner, '/categories', {
      name: sub,
      parentId: t.categories['Boissons'],
    });
  }
  t.categories['Biscuits'] = await created(owner, '/categories', { name: 'Biscuits' });
  const specs: Record<string, ProductSpec> = {
    'T37-P1': { priceHt: '100', cost: '60', weightKg: '0.5', brand: 'ALPHA', category: 'Jus' },
    'T37-P2': { priceHt: '200', cost: '120', weightKg: '1.25', brand: 'BETA', category: 'Sodas' },
    'T37-P3': { priceHt: '50', cost: '30', brand: 'ALPHA', category: 'Biscuits' },
    'T37-P4': { priceHt: '33.33', cost: '20', weightKg: '2' },
  };
  await catalogue(c, t, specs, true);

  // ---- segments, sectors, clients, posts
  for (const [code, name] of [
    ['DET', 'Détaillant'],
    ['SUP', 'Supérette'],
    ['OLD', 'Ancien canal'],
  ] as const) {
    t.segments[code] = await created(owner, '/client-segments', { code, name });
  }
  for (const name of ['Nord', 'Sud']) {
    t.sectors[name] = await created(owner, '/sectors', { name });
  }
  const msila = { wilayaCode: 28, communeCode: 2801 };
  const batna = { wilayaCode: 5, communeCode: 501 };
  const clients: [string, string | null, object, string | null][] = [
    ['K1', 'DET', msila, 'Nord'],
    ['K2', 'SUP', batna, 'Sud'],
    ['K3', null, {}, null],
    ['K4', 'OLD', msila, 'Nord'],
    ['K5', 'DET', batna, 'Sud'],
    ['K6', null, msila, null],
  ];
  for (const [key, segment, place, sector] of clients) {
    t.clients[key] = await created(owner, '/clients', {
      code: `T37-${key}`,
      name: `Client ${key}`,
      type: 'PARTICULIER',
      ...place,
      ...(segment ? { segmentId: t.segments[segment] } : {}),
      ...(sector ? { sectorId: t.sectors[sector] } : {}),
    });
  }
  await owner.post(`/client-segments/${t.segments['OLD']}/archive`, {}, null);

  t.zones['area'] = await created(owner, '/field-zones', {
    name: 'Zone Est',
    kind: 'AREA',
    wilayaCodes: [5, 28],
  });
  t.zones['city'] = await created(owner, '/field-zones', {
    name: 'Ville Est',
    kind: 'CITY',
    parentZoneId: t.zones['area'],
    communeCodes: [2801, 501],
    responsibleUserId: t.users['supervisor']!.id,
  });
  for (const u of ['seller1', 'seller2']) {
    await owner.post(`/users/${t.users[u]!.id}/zone-assignment`, { zoneId: t.zones['city'] });
  }

  // ---- tournées: VAN-01 Mondays, VAN-02 Wednesdays (route born on 10 November), and an
  // old seller route (no truck) on Thursdays for seller 3
  const route = async (key: string, body: object, stops: string[], born: string) => {
    const id = await created(owner, '/routes', { name: `T37 ${key}`, active: true, ...body });
    await owner.put(`/routes/${id}/stops`, { clientIds: stops.map((k) => t.clients[k]) });
    t.routes[key] = id;
    AT('route', id, born);
  };
  await route(
    'VAN-01',
    { vehicleId: t.trucks['VAN-01'], weekdays: [1] },
    ['K1', 'K2', 'K4'],
    '2026-10-01 08:00',
  );
  await route(
    'VAN-02',
    { vehicleId: t.trucks['VAN-02'], weekdays: [3] },
    ['K3', 'K5'],
    '2026-11-10 08:00',
  );
  await route(
    'SELLER-3',
    { sellerId: t.users['seller3']!.id, weekdays: [4] },
    ['K6'],
    '2026-10-01 08:00',
  );

  // ---- chargements
  await load(
    c,
    t,
    'LD-V1',
    'VAN-01',
    [
      ['T37-P1', '100'],
      ['T37-P2', '50'],
      ['T37-P3', '40'],
      ['T37-P4', '10'],
    ],
    '2026-11-01 07:00',
  );
  await load(
    c,
    t,
    'LD-V2',
    'VAN-02',
    [
      ['T37-P1', '100'],
      ['T37-P2', '20'],
      ['T37-P3', '20'],
    ],
    '2026-11-01 07:00',
  );
  await load(
    c,
    t,
    'LD-V4',
    'LIV-01',
    [
      ['T37-P1', '60'],
      ['T37-P2', '20'],
    ],
    '2026-11-09 07:00',
  );
  await load(c, t, 'LD-V5', 'VAN-03', [['T37-P2', '20']], '2026-11-14 07:00');
  // Written before the frozen weight existed: its line weight is removed by the SQL step.
  await load(c, t, 'LD-V1-OLD', 'VAN-01', [['T37-P1', '20']], '2026-11-16 07:00');

  // ---- sales of seller 1 (VAN-01)
  const s1 = api('seller1');
  const S01 = await sell(c, t, 'S01', s1, 'K1', '2026-11-02 09:00', [
    ['T37-P1', '10'],
    ['T37-P2', '5'],
  ]);
  await sell(c, t, 'S02', s1, 'K4', '2026-11-03 10:00', [
    ['T37-P1', '20'],
    ['T37-P3', '4'],
  ]);
  await sell(c, t, 'S03', s1, 'K2', '2026-11-10 11:00', [['T37-P2', '10']]);
  // The same product on two lines: one SKU, and a centime between the document and its lines.
  await sell(c, t, 'S04', s1, 'K1', '2026-11-20 09:00', [
    ['T37-P4', '1'],
    ['T37-P4', '1'],
  ]);
  const S05 = await sell(c, t, 'S05', owner, 'K2', '2026-11-05 10:00', [['T37-P1', '100']], {
    warehouseId: t.trucks['VAN-01'],
  });
  await owner.post(`/sales/${S05.id}/cancel`, { reason: 'test 37 annulation' });
  await sell(c, t, 'S16', s1, 'K5', '2026-11-10 14:00', [['T37-P1', '10']]);
  await sell(c, t, 'S11', s1, 'K4', '2026-10-31 23:30', [['T37-P1', '8']]);
  const S20 = await sell(c, t, 'S20', s1, 'K6', '2026-10-15 10:00', [['T37-P1', '10']]);
  await sell(c, t, 'S22', owner, 'K1', '2025-11-10 10:00', [['T37-P2', '3']], {
    warehouseId: t.trucks['VAN-01'],
  });

  // ---- sales of seller 2 (VAN-02)
  const s2 = api('seller2');
  const S06 = await sell(c, t, 'S06', s2, 'K5', '2026-11-04 09:00', [['T37-P1', '30']]);
  await sell(c, t, 'S07', s2, 'K3', '2026-11-11 09:00', [
    ['T37-P2', '2'],
    ['T37-P3', '10'],
  ]);
  await sell(c, t, 'S08', s2, 'K2', '2026-11-30 23:30', [['T37-P1', '2']]);
  await sell(c, t, 'S09', s2, 'K2', '2026-12-01 00:30', [['T37-P1', '4']]);
  await sell(c, t, 'S10', s2, 'K1', '2026-11-01 00:30', [['T37-P1', '6']]);
  await sell(c, t, 'S21', s2, 'K1', '2026-10-01 00:30', [['T37-P1', '2']]);

  // ---- office sales: VAN-03 (cash), the dépôts, the grouped facture
  const S13 = await sell(c, t, 'S13', owner, 'K5', '2026-11-15 10:00', [['T37-P2', '4']], {
    warehouseId: t.trucks['VAN-03'],
    paidAmount: '952',
    paymentMode: 'ESPECES',
  });
  await salePayment(t, 'PY-S13', S13.id, '2026-11-15 10:00');
  const S14 = await sell(
    c,
    t,
    'S14',
    owner,
    'K3',
    '2026-11-06 10:00',
    [
      ['T37-P1', '10'],
      ['T37-P2', '1'],
    ],
    { type: 'FACTURE', warehouseId: t.depots['MAIN'] },
  );
  const S15 = await sell(c, t, 'S15', owner, 'K5', '2026-11-07 10:00', [['T37-P1', '5']], {
    warehouseId: t.depots['MAIN'],
  });
  await sell(c, t, 'S17', owner, 'K2', '2026-11-18 10:00', [['T37-P3', '20']], {
    warehouseId: t.depots['BAT'],
  });
  await sell(c, t, 'S23', owner, 'K3', '2024-02-29 10:00', [['T37-P1', '1']], {
    warehouseId: t.depots['MAIN'],
  });
  const grouped = await owner.post<{ sale: { id: string; status: string } }>('/invoices/from-bls', {
    saleIds: [S15.id, t.sales['S16']],
    documentDate: today,
  });
  if (grouped.sale.status !== 'VALIDATED') {
    await owner.post(`/sales/${grouped.sale.id}/validate`, {});
  }
  t.sales['F-GROUP'] = grouped.sale.id;
  AT('sale', grouped.sale.id, '2026-11-25 10:00');

  // ---- avoirs
  await giveBack(c, t, 'R1', S01, 'T37-P1', '2', 'DAMAGED', '2026-11-09 15:00');
  await giveBack(c, t, 'R2', S06, 'T37-P1', '5', 'RESTOCK', '2026-11-11 15:00');
  // An avoir of November on a sale of October.
  await giveBack(c, t, 'R3', S20, 'T37-P1', '1', 'DAMAGED', '2026-11-03 15:00');
  await giveBack(c, t, 'R4', S14, 'T37-P2', '1', 'RESTOCK', '2026-11-21 15:00');

  // ---- versements
  await pay(t, 'PY1', s1, 'K1', '1000', '2026-11-02 09:30');
  const cheque = await pay(t, 'PY2-bounced', s1, 'K4', '2000', '2026-11-03 10:30', {
    mode: 'CHEQUE',
    reference: 'T37-CHQ-1',
    bank: 'BNA',
    dueDate: today,
  });
  await owner.post(`/payments/${cheque}/bounce`, { reason: 'sans provision' });
  AT('payment_bounced', cheque, '2026-11-20 10:00');
  await pay(t, 'PY3', s2, 'K5', '1500', '2026-11-04 09:30');
  await pay(t, 'PY4-no-truck', owner, 'K3', '700', '2026-11-06 10:30', {
    warehouseId: t.depots['MAIN'],
  });
  await pay(t, 'PY7-oct', s1, 'K1', '400', '2026-10-31 23:30');
  await pay(t, 'PY8', s2, 'K2', '238', '2026-11-30 23:30');
  await pay(t, 'PY9-dec', s2, 'K2', '476', '2026-12-01 00:30');
  const cancelled = await pay(t, 'PY10-cancelled', owner, 'K2', '250', '2026-11-08 10:00', {
    warehouseId: t.depots['MAIN'],
  });
  await owner.post(`/payments/${cancelled}/cancel`, { reason: 'saisie en double' });
  await pay(t, 'PY11-oct', owner, 'K6', '800', '2026-10-16 10:00', {
    warehouseId: t.depots['MAIN'],
  });
  // Old debt collected on VAN-03: its taux de recouvrement goes above 100 %.
  await pay(t, 'PY14-old-debt', owner, 'K6', '1000', '2026-11-27 10:00', {
    warehouseId: t.trucks['VAN-03'],
  });

  // ---- prévente (seller 3, PRV-01) and livraison (LIV-01)
  const s3 = api('seller3');
  const O1 = await order(
    c,
    t,
    'O1',
    s3,
    'K2',
    [
      ['T37-P1', '24'],
      ['T37-P2', '10'],
    ],
    '2026-11-09 10:00',
  );
  const O2 = await order(c, t, 'O2', s3, 'K5', [['T37-P1', '12']], '2026-11-17 10:00');
  const O3 = await order(c, t, 'O3', s3, 'K1', [['T37-P2', '5']], '2026-11-20 10:00');
  const O4 = await order(c, t, 'O4', s3, 'K4', [['T37-P3', '10']], '2026-11-29 10:00');
  const toTruck = (o: OrderRow) =>
    owner.patch(`/orders/${o.id}/livreur`, { deliveryVehicleId: t.trucks['LIV-01'] });
  await toTruck(O1);
  await deliver(
    c,
    t,
    'S-O1',
    api('livreur1'),
    O1,
    { 'T37-P1': '20', 'T37-P2': '10' },
    '3000',
    '2026-11-10 16:00',
  );
  // The driver of LIV-01 changes in the middle of the month.
  await drive('LIV-01', 'livreur2');
  await toTruck(O2);
  // An over-delivery is refused by the API (and by a CHECK of order_lines): keep the answer.
  const over = await api('livreur2').send('POST', `/orders/${O2.id}/deliver`, {
    lines: [{ orderLineId: O2.lines[0]!.id, qty: '15' }],
  });
  assert(over.status >= 400, `over-delivery was accepted: ${over.raw.slice(0, 200)}`);
  refused['over-delivery (15 on a line of 12)'] = `${over.status} ${over.raw.slice(0, 200)}`;
  await deliver(c, t, 'S-O2', api('livreur2'), O2, { 'T37-P1': '12' }, '500', '2026-11-18 16:00');
  await toTruck(O4);

  // ---- visits
  const sale = (k: string) => ({ outcome: 'SALE', saleId: t.sales[k] });
  const noSale = (reason: string, note?: string) => ({
    outcome: 'NO_SALE',
    reason,
    ...(note ? { note } : {}),
  });
  await visit(t, 'VS1', s1, 'K1', '2026-11-02 09:00', sale('S01'));
  await visit(t, 'VS2', s1, 'K2', '2026-11-02 11:00', noSale('CLOSED'));
  const wrong = await visit(t, 'VS3-corrected', s1, 'K4', '2026-11-09 09:00', noSale('NO_MONEY'));
  await visit(t, 'VS4', s1, 'K4', '2026-11-09 09:05', {
    ...noSale('HAS_STOCK'),
    correctsVisitId: wrong,
  });
  // Two visits of one client on one day: one visit done.
  await visit(t, 'VS5', s1, 'K1', '2026-11-09 10:00', noSale('CLOSED'));
  await visit(t, 'VS6', s1, 'K1', '2026-11-09 15:00', noSale('NO_MONEY'));
  await visit(t, 'VS7', s1, 'K5', '2026-11-10 14:00', sale('S16'));
  await visit(t, 'VS8', s2, 'K3', '2026-11-11 09:00', sale('S07'));
  await visit(t, 'VS9', s2, 'K5', '2026-11-11 11:00', noSale('OTHER', 'inventaire du magasin'));
  await visit(t, 'VS10', s2, 'K5', '2026-11-04 09:00', sale('S06'));
  await visit(t, 'VS11', s3, 'K2', '2026-11-09 10:00', { outcome: 'ORDER', orderId: O1.id });
  await visit(t, 'VS12', s3, 'K1', '2026-11-20 10:00', { outcome: 'ORDER', orderId: O3.id });
  await visit(t, 'VS13', s3, 'K6', '2026-11-05 10:00', noSale('CLOSED'));
  // Cancelled after the visit: the API refuses a visit on a cancelled commande.
  await owner.post(`/orders/${O3.id}/cancel`, { reason: 'Client absent' });
  AT('order_cancelled', O3.id, '2026-11-21 10:00');

  // ---- clôtures: VAN-01 100 DA short; VAN-02 50 DA over, then recounted at 30 DA short
  await cashSession(c, t, 'SS1', 'seller1', -100, '2026-11-02');
  const expected = await cashSession(c, t, 'SS2', 'seller2', 50, '2026-11-04');
  const adj = await owner.post<{ id: string }>(`/seller-sessions/${t.sessions['SS2']}/adjust`, {
    handedCash: (Number(expected) - 30).toFixed(2),
    note: 'recomptage',
  });
  const [adjRow] = await query<{ id: string }>(
    `SELECT id FROM seller_sessions WHERE "adjustsSessionId" = $1::uuid`,
    [t.sessions['SS2']],
  );
  t.sessions['SS2-adjust'] = adjRow?.id ?? adj.id;
  AT('session', t.sessions['SS2-adjust']!, '2026-11-04 12:00');

  // ---- targets: trucks (November, October), company (40f)
  const target = (truck: string, metric: string, targetValue: string) => ({
    vehicleId: t.trucks[truck],
    metric,
    targetValue,
  });
  await owner.put('/vehicle-targets', {
    period: '2026-11-01',
    targets: [
      target('VAN-01', 'CA_TTC', '10000'),
      target('VAN-01', 'POIDS_KG', '50'),
      target('VAN-01', 'NB_BL', '10'),
      target('VAN-01', 'CLIENTS_ACTIFS', '5'),
      target('VAN-02', 'CA_TTC', '4000'),
      target('LIV-01', 'NB_BL', '4'),
    ],
  });
  await owner.put('/vehicle-targets', {
    period: '2026-10-01',
    targets: [target('VAN-01', 'CA_TTC', '2000'), target('VAN-03', 'CA_TTC', '500')],
  });
  await owner.put('/targets?period=2026-11', {
    cells: [{ company: true, metric: 'CA_TTC', scope: null, value: '30000' }],
  });

  // ---- the weight of P4 changes after its sales and loads: frozen lines must not move
  const p4 = await owner.read<{ version: number }>(`/products/${t.products['T37-P4']}`);
  await owner.patch(`/products/${t.products['T37-P4']}`, {
    ...productBody(c, t, 'T37-P4', { ...specs['T37-P4']!, weightKg: '3' }),
    version: p4.version,
  });
  return t;
}

async function trucks(
  c: Company,
  t: StatsTenant,
  spec: Record<string, [type: string, wilaya: number, depot: string, capacity: number | null]>,
): Promise<void> {
  for (const [code, activity] of [
    ['MXT', 'CASH_VAN'],
    ['PRV', 'PRESALE'],
    ['LIV', 'DELIVERY'],
  ] as const) {
    t.types[code] = await created(c.owner, '/vehicle-types', { code, name: code, activity });
  }
  for (const [code, [type, wilayaCode, depot, capacityKg]] of Object.entries(spec)) {
    t.trucks[code] = await created(c.owner, '/warehouses', {
      name: code,
      code,
      type: 'VEHICLE',
      vehicleTypeId: t.types[type],
      wilayaCode,
      ...(capacityKg ? { capacityKg } : {}),
    });
    if (depot !== 'MAIN') {
      await c.owner.patch(`/warehouses/${t.trucks[code]}`, { parentWarehouseId: t.depots[depot] });
    }
  }
}

// ---------------------------------------------------------------- tenant B (same codes)

async function tenantB(): Promise<StatsTenant> {
  const c = await company('Stats B', 'DISTRIBUTION');
  const t = emptyTenant(c);
  const seller = await invite(c, 'SELLER');
  t.users['seller1'] = asUser(seller);
  t.depots['BAT'] = await created(c.owner, '/warehouses', {
    name: 'CDD Batna',
    type: 'SECONDARY',
    code: 'CDD-BAT',
  });
  t.depots['MSI'] = await created(c.owner, '/warehouses', {
    name: "CDD M'sila",
    type: 'SECONDARY',
    code: 'CDD-MSI',
  });
  await trucks(c, t, {
    'VAN-01': ['MXT', 28, 'MSI', 1000],
    'VAN-02': ['MXT', 28, 'MSI', 500],
    'PRV-01': ['PRV', 5, 'BAT', 800],
    'LIV-01': ['LIV', 5, 'BAT', 2000],
    'VAN-03': ['MXT', 5, 'MAIN', null],
    'LIV-02': ['LIV', 28, 'MAIN', 1500],
  });
  await c.owner.post(`/warehouses/${t.trucks['VAN-01']}/driver`, { userId: seller.id });
  await catalogue(
    c,
    t,
    {
      'T37-P1': { priceHt: '7000', cost: '4000', weightKg: '70' },
      'T37-P2': { priceHt: '11000', cost: '6000', weightKg: '110' },
      'T37-P3': { priceHt: '13000', cost: '9000' },
      'T37-P4': { priceHt: '17000', cost: '9000', weightKg: '130' },
    },
    true,
  );
  for (const code of ['DET', 'SUP', 'OLD']) {
    t.segments[code] = await created(c.owner, '/client-segments', { code, name: `${code} (B)` });
  }
  for (const [key, segment] of [
    ['K1', 'DET'],
    ['K2', 'SUP'],
  ] as const) {
    t.clients[key] = await created(c.owner, '/clients', {
      code: `T37-${key}`,
      name: `Client B ${key}`,
      type: 'PARTICULIER',
      wilayaCode: 28,
      communeCode: 2801,
      segmentId: t.segments[segment],
    });
  }
  const routeId = await created(c.owner, '/routes', {
    name: 'T37 VAN-01',
    vehicleId: t.trucks['VAN-01'],
    weekdays: [1],
    active: true,
  });
  await c.owner.put(`/routes/${routeId}/stops`, {
    clientIds: [t.clients['K1'], t.clients['K2']],
  });
  t.routes['VAN-01'] = routeId;
  AT('route', routeId, '2026-10-01 08:00');

  await load(c, t, 'LD-V1', 'VAN-01', [['T37-P1', '50']], '2026-11-01 07:00');
  await load(c, t, 'LD-V2', 'VAN-02', [['T37-P2', '50']], '2026-11-01 07:00');
  const S1 = await sell(c, t, 'S01', seller.api, 'K1', '2026-11-02 09:00', [['T37-P1', '7']]);
  await sell(c, t, 'S02', c.owner, 'K2', '2026-11-05 10:00', [['T37-P2', '3']], {
    warehouseId: t.trucks['VAN-02'],
  });
  await sell(c, t, 'S03', c.owner, 'K1', '2026-11-06 10:00', [['T37-P3', '1']], {
    warehouseId: t.depots['MAIN'],
  });
  await giveBack(c, t, 'R1', S1, 'T37-P1', '1', 'DAMAGED', '2026-11-09 15:00');
  await pay(t, 'PY1', seller.api, 'K1', '12345.67', '2026-11-02 09:30');
  const O1 = await order(c, t, 'O1', seller.api, 'K1', [['T37-P1', '2']], '2026-11-09 10:00');
  assert(!!O1.id, 'B order');
  await visit(t, 'VS1', seller.api, 'K1', '2026-11-02 09:00', {
    outcome: 'SALE',
    saleId: t.sales['S01'],
  });
  await cashSession(c, t, 'SS1', 'seller1', -999, '2026-11-02');
  await c.owner.put('/vehicle-targets', {
    period: '2026-11-01',
    targets: [{ vehicleId: t.trucks['VAN-01'], metric: 'CA_TTC', targetValue: '999999' }],
  });
  return t;
}

// ---------------------------------------------------------------- E and D

async function smallTenant(
  label: string,
  edition: 'ESSENTIEL' | 'DISTRIBUTION',
): Promise<StatsTenant> {
  const c = await company(label, edition);
  const t = emptyTenant(c);
  const seller = await invite(c, 'SELLER');
  t.users['seller1'] = asUser(seller);
  await catalogue(c, t, { 'T37-P1': { priceHt: '100', cost: '60', weightKg: '0.5' } }, true);
  t.clients['K1'] = await created(c.owner, '/clients', {
    code: 'T37-K1',
    name: `Client ${label}`,
    type: 'PARTICULIER',
  });
  let warehouseId = c.mainWarehouseId;
  if (edition === 'DISTRIBUTION') {
    await trucks(c, t, { 'VAN-01': ['MXT', 28, 'MAIN', 1000] });
    await load(c, t, 'LD-V1', 'VAN-01', [['T37-P1', '50']], '2026-11-01 07:00');
    warehouseId = t.trucks['VAN-01']!;
  }
  await sell(c, t, 'S01', c.owner, 'K1', '2026-11-02 09:00', [['T37-P1', '3']], { warehouseId });
  return t;
}

// ---------------------------------------------------------------- run

const started = Date.now();
const a = await tenantA();
const b = await tenantB();
const essentiel = await smallTenant('Essentiel', 'ESSENTIEL');
const revoked = await smallTenant('Revoked', 'DISTRIBUTION');
await call(`/admin/tenants/${revoked.tenantId}/subscription`, {
  method: 'PATCH',
  token: await adminToken(),
  body: { featureRevokes: ['DISTRIBUTION_STATS'] },
});

// ---- the rows written by SQL (see the file): they switch the fiscal lock off, throwaway DB only
assertThrowawayTarget();
const pg = await db().connect();
try {
  await pg.query('BEGIN');
  await pg.query(
    'CREATE TEMP TABLE t37_at (kind text NOT NULL, id uuid NOT NULL, at timestamptz NOT NULL) ON COMMIT DROP',
  );
  await pg.query(
    `INSERT INTO t37_at SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(kind text, id uuid, at timestamptz)`,
    [JSON.stringify(dated)],
  );
  const noWeight = [
    ['sale_no_weight', a.sales['S03']!],
    ['return_no_weight', a.returns['R2']!],
    ['transfer_no_weight', a.transfers['LD-V1-OLD']!],
  ];
  for (const [kind, id] of noWeight) {
    await pg.query(`INSERT INTO t37_at VALUES ($1, $2::uuid, now())`, [kind, id]);
  }
  // A versement recorded at the dépôt by a driver: only the driver history gives its truck.
  await pg.query(`INSERT INTO t37_at VALUES ('payment_at_depot', $1::uuid, now())`, [
    a.payments['PY1']!,
  ]);
  await pg.query(`INSERT INTO t37_at VALUES ('driver_change', $1::uuid, $2)`, [
    a.trucks['LIV-01']!,
    '2026-11-16T00:00:00+01:00',
  ]);
  for (const t of [a, b, essentiel, revoked]) {
    await pg.query(`INSERT INTO t37_at VALUES ('tenant', $1::uuid, '2024-01-01T00:00:00+01:00')`, [
      t.tenantId,
    ]);
  }
  await pg.query(
    readFileSync(fileURLToPath(new URL('../sql/stats-seed-history.sql', import.meta.url)), 'utf8'),
  );
  await pg.query('COMMIT');
} catch (err) {
  await pg.query('ROLLBACK');
  throw err;
} finally {
  pg.release();
}

saveStatsFixture({
  db: DB,
  api: API,
  createdAt: new Date().toISOString(),
  a,
  b,
  essentiel,
  revoked,
});

// ---- the non-secret summary: ids, and what the database holds
const counts = await query(
  `SELECT t.id AS "tenantId", t.name,
     (SELECT count(*)::int FROM users u WHERE u."tenantId" = t.id) AS users,
     (SELECT count(*)::int FROM user_invitations i WHERE i."tenantId" = t.id AND i."usedAt" IS NOT NULL) AS "invitationsAccepted",
     (SELECT count(*)::int FROM warehouses w WHERE w."tenantId" = t.id AND w.type = 'VEHICLE') AS trucks,
     (SELECT count(*)::int FROM sales s WHERE s."tenantId" = t.id) AS sales,
     (SELECT count(*)::int FROM sale_returns r WHERE r."tenantId" = t.id) AS returns,
     (SELECT count(*)::int FROM payments p WHERE p."tenantId" = t.id) AS payments,
     (SELECT count(*)::int FROM orders o WHERE o."tenantId" = t.id) AS orders,
     (SELECT count(*)::int FROM visits v WHERE v."tenantId" = t.id) AS visits,
     (SELECT count(*)::int FROM stock_transfers x WHERE x."tenantId" = t.id) AS transfers,
     (SELECT count(*)::int FROM seller_sessions x WHERE x."tenantId" = t.id) AS sessions,
     (SELECT count(*)::int FROM vehicle_targets x WHERE x."tenantId" = t.id) AS "vehicleTargets"
   FROM tenants t WHERE t.id = ANY($1::uuid[]) ORDER BY t."createdAt"`,
  [[a.tenantId, b.tenantId, essentiel.tenantId, revoked.tenantId]],
);
const publicPart = ({ users, password: _password, ...rest }: StatsTenant) => ({
  ...rest,
  users: Object.fromEntries(Object.entries(users).map(([k, u]) => [k, { id: u.id, role: u.role }])),
});
mkdirSync(`${ARTIFACTS}test-37`, { recursive: true });
writeFileSync(
  `${ARTIFACTS}test-37/seed.json`,
  `${JSON.stringify(
    {
      month: '2026-11',
      counts,
      refusedByTheApi: refused,
      datedBySql: dated.length,
      a: publicPart(a),
      b: publicPart(b),
      essentiel: publicPart(essentiel),
      revoked: publicPart(revoked),
    },
    null,
    2,
  )}\n`,
);
console.table(counts, ['name', 'users', 'invitationsAccepted', 'trucks', 'sales', 'payments']);
console.log(refused);
console.log(`stats-seed: done in ${((Date.now() - started) / 1000).toFixed(1)} s`);
await closeDb();
