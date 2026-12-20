/**
 * Test-37 part D, step 1: two months of history written by the API **before phase 37**
 * (main at c3e36f6), then the rows are moved back to October and November 2026 with SQL
 * (scratch database only; the API stamps `now()` and has no backdating). Every user is
 * invited with POST /users/invite.
 */
import { algiersToday } from '../lib/audit.ts';
import { call, register } from '../lib/http.ts';
import { freshTotp } from '../lib/totp.ts';
import { Api, closeSql, type Fixture, loginApi, PASSWORD, saveFixture, sql } from './part-d-lib.ts';

const tag = Date.now().toString(36);
const ownerEmail = `t37d-${tag}@audit.local`;
const session = await register(`T37 D ${tag}`, 'Owner T37D', ownerEmail, PASSWORD, 'DISTRIBUTEUR');

const admin = await call<{ accessToken: string }>('/admin/auth/login', {
  method: 'POST',
  body: {
    email: process.env['ADMIN_EMAIL'],
    password: process.env['ADMIN_PASSWORD'],
    code: await freshTotp(process.env['ADMIN_TOTP']!),
  },
});
await call(`/admin/tenants/${session.tenantId}/subscription`, {
  method: 'PATCH',
  token: admin.body.accessToken,
  body: { isFree: true, edition: 'DISTRIBUTION' },
});

const owner = new Api(session.token);
const { tenantId: _t, name: _n, updatedAt: _u, ...settings } = await owner.get('/tenant/settings');
await owner.send('PATCH', '/tenant/settings', { ...settings, geoCheckMode: 'OFF' });

const units: Record<string, string> = Object.fromEntries(
  (await owner.get<{ id: string; code: string }[]>('/units')).map((x) => [x.code, x.id]),
);
const piece = units['PIECE']!;
const levels = (await owner.get<{ id: string; position: number }[]>('/price-levels')).sort(
  (a, b) => a.position - b.position,
);
const main = (await owner.get<{ id: string; type: string }[]>('/warehouses')).find(
  (w) => w.type === 'MAIN',
)!.id;

async function product(ref: string, priceHt: string, weightKg: string | null): Promise<string> {
  const p = await owner.post('/products', {
    reference: ref,
    designation: `Article ${ref}`,
    baseUnitId: piece,
    tvaRate: '19',
    minStock: '0',
    ...(weightKg ? { weightKg } : {}),
    units: [
      {
        unitId: piece,
        factorToBase: '1',
        barcode: null,
        isDefaultSale: true,
        isDefaultPurchase: true,
      },
    ],
    prices: levels.slice(0, 3).map((l) => ({ unitId: piece, priceLevelId: l.id, priceHt })),
  });
  await owner.post('/stock/opening', {
    note: 't37 opening',
    lines: [{ productId: p.id, unitId: piece, qty: '1000', unitCost: '50' }],
  });
  return p.id;
}
const products = {
  P1: await product('P1', '100', '0.500'),
  P2: await product('P2', '200', '2.250'),
  P3: await product('P3', '300', null),
  P4: await product('P4', '400', '1.000'),
};
type Key = keyof typeof products;

async function seller(n: string) {
  const email = `t37d-${n}-${tag}@audit.local`;
  const inv = await owner.post<{ inviteUrl: string }>('/users/invite', {
    fullName: `Vendeur ${n}`,
    email,
    role: 'SELLER',
    managerId: null,
    mode: 'LINK',
  });
  const res = await call<{ user: { id: string } }>(
    `/auth/invitations/${inv.inviteUrl.split('/').pop()}/accept`,
    {
      method: 'POST',
      body: { password: PASSWORD },
      headers: { 'X-Client-Type': 'native' },
    },
  );
  return { id: res.body.user.id, email };
}
const sellers = { S1: await seller('s1'), S2: await seller('s2') };

const truck = async (code: string, driver: string, capacityKg: number | null) =>
  (
    await owner.post('/warehouses', {
      name: `Camion ${code}`,
      type: 'VEHICLE',
      assignedUserId: driver,
      code,
      ...(capacityKg ? { capacityKg } : {}),
    })
  ).id as string;
const trucks = {
  T1: await truck('T1', sellers.S1.id, 3500),
  T2: await truck('T2', sellers.S2.id, null),
};

const client = async (code: string) =>
  (
    await owner.post('/clients', {
      code,
      name: `Client ${code}`,
      type: 'PARTICULIER',
      wilaya: 'Alger',
      commune: 'Bab Ezzouar',
    })
  ).id as string;
const clients = {
  C1: await client('C1'),
  C2: await client('C2'),
  C3: await client('C3'),
  C4: await client('C4'),
};

// The trucks and their drivers exist from before the history. Backdating only: this session
// (superuser, scratch database) skips the append-only triggers; the API keeps them.
await sql(`SET session_replication_role = replica`);
await sql(
  `UPDATE vehicle_assignments SET "fromAt" = '2026-09-01T08:00:00Z', "createdAt" = '2026-09-01T08:00:00Z' WHERE "tenantId" = $1`,
  [session.tenantId],
);
await sql(`UPDATE warehouses SET "createdAt" = '2026-09-01T08:00:00Z' WHERE "tenantId" = $1`, [
  session.tenantId,
]);

const BUSINESS = [
  'sales',
  'sale_lines',
  'sale_returns',
  'sale_return_lines',
  'payments',
  'payment_allocations',
  'client_ledger_entries',
  'stock_movements',
  'stock_transfers',
  'stock_transfer_lines',
  'orders',
  'order_lines',
  'visits',
  'cash_movements',
];
const columns = await sql<{ t: string; c: string }>(
  `SELECT table_name AS t, column_name AS c FROM information_schema.columns
   WHERE table_schema = 'public' AND data_type = 'timestamp with time zone' AND table_name = ANY($1)`,
  [BUSINESS],
);

/** The API's today (Algiers). */
const TODAY = algiersToday();

/** Runs `work` through the API, then moves everything it wrote to 10:00 UTC of `day`. */
async function on(day: string, work: () => Promise<void>): Promise<void> {
  const [{ t0 }] = await sql<{ t0: string }>(`SELECT clock_timestamp()::text AS t0`);
  await work();
  for (const { t, c } of columns) {
    await sql(
      `UPDATE "${t}" SET "${c}" = $1::timestamptz + ("${c}" - $2::timestamptz) WHERE "${c}" >= $2::timestamptz`,
      [`${day}T10:00:00Z`, t0],
    );
  }
  // Phase 45 F2: the API validates a sale on today only, so `work` dated it today; date it back.
  await sql(`UPDATE sales SET "documentDate" = $1::date WHERE "documentDate" = $2::date`, [
    day,
    TODAY,
  ]);
}

const lines = (q: Partial<Record<Key, string>>) =>
  Object.entries(q).map(([k, qty]) => ({ productId: products[k as Key], unitId: piece, qty }));
async function transfer(
  type: string,
  from: string,
  to: string,
  q: Partial<Record<Key, string>>,
  validate = true,
) {
  const d = await owner.post('/stock-transfers', {
    type,
    fromWarehouseId: from,
    toWarehouseId: to,
    lines: lines(q),
  });
  if (validate) await owner.post(`/stock-transfers/${d.id}/validate`);
  return d.id as string;
}
async function sale(
  _day: string, // kept for the reader: `on(day)` dates the sale back after the API validated it today
  o: {
    type?: string;
    wh: string;
    seller?: string;
    client: string;
    q: Partial<Record<Key, string>>;
    paid?: string;
  },
): Promise<string> {
  const r = await owner.post('/sales/quick', {
    type: o.type ?? 'BL',
    clientId: o.client,
    documentDate: TODAY,
    warehouseId: o.wh,
    ...(o.seller ? { sellerId: o.seller } : {}),
    lines: lines(o.q),
    paidAmount: o.paid ?? '0',
    paymentMode: 'ESPECES',
  });
  return r.sale.id as string;
}
const lineId = async (saleId: string, key: Key): Promise<string> =>
  (
    await sql<{ id: string }>(
      `SELECT id FROM sale_lines WHERE "saleId" = $1 AND "productId" = $2`,
      [saleId, products[key]],
    )
  )[0]!.id;
const ret = async (saleId: string, key: Key, qty: string, disposition: string) =>
  owner.post(`/sales/${saleId}/returns`, {
    disposition,
    reason: 't37 retour',
    lines: [{ saleLineId: await lineId(saleId, key), qty }],
  });
const s1 = await loginApi(sellers.S1.email);
const visit = (clientId: string, extra: Record<string, unknown>) =>
  s1.post('/visits', {
    clientId,
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
    ...extra,
  });

let bl1 = '',
  bl2 = '',
  bl5 = '',
  bl6 = '',
  bl7 = '',
  bl8 = '';
await on('2026-10-05', async () => {
  await transfer('LOAD', main, trucks.T1, { P1: '100', P2: '40', P3: '20', P4: '60' });
  await transfer('LOAD', main, trucks.T2, { P1: '80', P4: '40' });
});
await on('2026-10-06', async () => {
  bl1 = await sale('2026-10-06', {
    wh: trucks.T1,
    seller: sellers.S1.id,
    client: clients.C1,
    q: { P1: '10', P2: '4', P3: '2' },
    paid: '500',
  });
  bl2 = await sale('2026-10-06', {
    wh: trucks.T2,
    seller: sellers.S2.id,
    client: clients.C2,
    q: { P4: '12', P1: '6' },
  });
  await visit(clients.C1, { outcome: 'SALE', saleId: bl1 });
  await visit(clients.C3, { outcome: 'NO_SALE', reason: 'CLOSED' });
});
await on('2026-10-07', async () => {
  await owner.post('/payments', { clientId: clients.C2, amount: '1000', mode: 'ESPECES' });
  const cheque = await owner.post('/payments', {
    clientId: clients.C1,
    amount: '700',
    mode: 'CHEQUE',
    reference: 'CHQ-1',
    bank: 'BNA',
  });
  await owner.post(`/payments/${cheque.payment?.id ?? cheque.id}/bounce`, {
    reason: 'sans provision',
  });
  const bl3 = await sale('2026-10-07', {
    wh: trucks.T1,
    seller: sellers.S1.id,
    client: clients.C3,
    q: { P1: '5' },
  });
  await owner.post(`/sales/${bl3}/cancel`, { reason: 't37 annulation' });
});
await on('2026-10-12', async () => {
  await ret(bl1, 'P1', '3', 'RESTOCK');
  await ret(bl2, 'P4', '2', 'DAMAGED');
});
await on('2026-11-03', async () => {
  const d = await owner.post('/orders', {
    clientId: clients.C3,
    sellerId: sellers.S1.id,
    warehouseId: trucks.T1,
    lines: lines({ P1: '20' }),
  });
  const o = await owner.post(`/orders/${d.id}/confirm`);
  await visit(clients.C3, { outcome: 'ORDER', orderId: o.id });
  await owner.post(`/orders/${o.id}/deliver`, {
    lines: [{ orderLineId: o.lines[0].id, qty: '15' }],
    paidAmount: '300',
    paymentMode: 'ESPECES',
  });
});
await on('2026-11-04', async () => {
  await sale('2026-11-04', { type: 'FACTURE', wh: main, client: clients.C4, q: { P2: '5' } });
  bl5 = await sale('2026-11-04', {
    wh: trucks.T2,
    seller: sellers.S2.id,
    client: clients.C4,
    q: { P1: '7' },
  });
  bl6 = await sale('2026-11-04', {
    wh: trucks.T2,
    seller: sellers.S2.id,
    client: clients.C4,
    q: { P4: '3' },
  });
});
await on('2026-11-05', async () => {
  await owner.post('/invoices/from-bls', { saleIds: [bl5, bl6], documentDate: TODAY });
});
await on('2026-11-10', async () => {
  bl7 = await sale('2026-11-10', {
    wh: trucks.T1,
    seller: sellers.S1.id,
    client: clients.C1,
    q: { P1: '24', P2: '6', P4: '10' },
    paid: '2000',
  });
  bl8 = await sale('2026-11-10', {
    wh: trucks.T2,
    seller: sellers.S2.id,
    client: clients.C2,
    q: { P4: '8' },
  });
});
await on('2026-11-12', async () => {
  await transfer('UNLOAD', trucks.T1, main, { P1: '5', P3: '3' });
  const d = await owner.post('/orders', {
    clientId: clients.C2,
    sellerId: sellers.S2.id,
    warehouseId: trucks.T2,
    lines: lines({ P4: '7' }),
  });
  await owner.post(`/orders/${d.id}/confirm`);
});

// Left as drafts: validated after the upgrade, so their weight must be frozen then.
const draft = await owner.post('/sales', {
  type: 'BL',
  clientId: clients.C1,
  documentDate: TODAY,
  warehouseId: trucks.T1,
  sellerId: sellers.S1.id,
  lines: lines({ P4: '10', P1: '2' }),
});
const draftLoad = await transfer('LOAD', main, trucks.T1, { P4: '6' }, false);

const fixture: Fixture = {
  tenantId: session.tenantId,
  ownerEmail,
  main,
  units,
  products,
  trucks,
  sellers,
  clients,
  old: { bl7, bl8, draftSale: draft.sale?.id ?? draft.id, draftLoad },
};
saveFixture(fixture);
const n =
  await sql(`SELECT (SELECT COUNT(*) FROM sales) AS sales, (SELECT COUNT(*) FROM sale_lines) AS "saleLines",
  (SELECT COUNT(*) FROM sale_returns) AS returns, (SELECT COUNT(*) FROM stock_transfers) AS transfers,
  (SELECT COUNT(*) FROM payments) AS payments, (SELECT COUNT(*) FROM orders) AS orders, (SELECT COUNT(*) FROM visits) AS visits`);
console.log('seeded', JSON.stringify(n[0]));
await closeSql();
