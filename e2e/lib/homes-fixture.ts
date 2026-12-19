/**
 * One distribution company for the homes of the team leads (phase 40f): a chef de zone, two
 * superviseurs and their sellers, one ahead, one on track, one late and one without a
 * target; communes above, near and below last month, with and without a located client.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildFixture, uniq, type Fixture } from '../api/fixture.ts';
import { query } from './db.ts';
import { assertThrowawayTarget, fixtureQuery } from './fiscal-fixture.ts';
import { call, idemKey } from './http.ts';
import { freshTotp } from './totp.ts';

export const PASSWORD = 'Audit1234!';
const ADMIN_FILE = fileURLToPath(new URL('../.auth/admin.json', import.meta.url));
const algiers = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(d);

export interface Staff {
  id: string;
  name: string;
  email: string;
}
export interface Homes {
  fixture: Fixture;
  period: string;
  today: string;
  chef: Staff;
  supervisor: Staff;
  /** Another superviseur of the same chef, with his own seller. */
  other: Staff;
  alpha: Staff;
  beta: Staff;
  gamma: Staff;
  delta: Staff;
  direct: Staff;
  /** A superviseur outside the area, with nobody in his team. */
  alone: Staff;
  /** The located clients: their commune is drawn at their own position. */
  points: { code: number; lat: number; lng: number }[];
}

/** Coordinates no seeded commune or client shares: a leak is this one. */
export const POINTS = [
  { code: 2801, lat: 35.712345, lng: 4.543217 },
  { code: 901, lat: 36.473219, lng: 2.828761 },
  { code: 501, lat: 35.558743, lng: 6.176389 },
] as const;

async function liftLimits(tenantId: string): Promise<void> {
  const admin = JSON.parse(readFileSync(ADMIN_FILE, 'utf8')) as {
    email: string;
    password: string;
    secret: string;
  };
  for (let attempt = 0; ; attempt++) {
    try {
      const login = await call<{ accessToken: string }>('/admin/auth/login', {
        method: 'POST',
        body: { email: admin.email, password: admin.password, code: await freshTotp(admin.secret) },
      });
      await call(`/admin/tenants/${tenantId}/subscription`, {
        method: 'PATCH',
        token: login.body.accessToken,
        body: { isFree: true, edition: 'ENTREPRISE' },
      });
      return;
    } catch (err) {
      // A TOTP code is accepted once: wait for the next one.
      if (attempt >= 2) throw err;
      await new Promise((resolve) => setTimeout(resolve, 31_000));
    }
  }
}

export async function seedHomes(): Promise<Homes> {
  // Last month's sales are dated by SQL: only ever on a database named on purpose.
  // Refuses an unset DB, a production-looking host and the default databases (erp, erp_test).
  assertThrowawayTarget();
  const fixture = await buildFixture('Homes audit', 'DISTRIBUTEUR');
  await liftLimits(fixture.session.tenantId);
  const api = async <T>(path: string, method = 'GET', body?: unknown) =>
    (
      await call<T>(path, {
        method: method as 'GET',
        token: fixture.session.token,
        body,
        ...(method === 'POST' ? { idempotencyKey: idemKey('home') } : {}),
      })
    ).body;
  const invite = async (role: string, name: string, managerId: string | null): Promise<Staff> => {
    const email = `${uniq('h')}@audit.local`;
    const fullName = `${name} ${uniq('')}`;
    const invited = await api<{ user: { id: string }; inviteUrl: string }>(
      '/users/invite',
      'POST',
      { fullName, email, role, managerId, mode: 'LINK' },
    );
    await call(`/auth/invitations/${invited.inviteUrl.split('/').pop()!}/accept`, {
      method: 'POST',
      body: { password: PASSWORD },
      headers: { 'X-Client-Type': 'native' },
    });
    return { id: invited.user.id, name: fullName, email };
  };

  const today = algiers(new Date());
  const period = today.slice(0, 7);
  const chef = await invite('AREA_MANAGER', 'Chef de zone', null);
  const supervisor = await invite('SUPERVISOR', 'Superviseur Nord', chef.id);
  const other = await invite('SUPERVISOR', 'Superviseur Sud', chef.id);
  const alone = await invite('SUPERVISOR', 'Superviseur Seul', null);
  const alpha = await invite('SELLER', 'Vendeur Alpha', supervisor.id);
  const beta = await invite('SELLER', 'Vendeur Beta', supervisor.id);
  const gamma = await invite('SELLER', 'Vendeur Gamma', supervisor.id);
  const delta = await invite('SELLER', 'Vendeur Delta', other.id);
  const direct = await invite('SELLER', 'Vendeur Direct', chef.id);

  // A chef de zone reads the clients of the area he answers for: its points too.
  await api('/field-zones', 'POST', {
    name: 'Zone des hauts plateaux',
    kind: 'AREA',
    wilayaCodes: [5, 9, 28, 38],
    responsibleUserId: chef.id,
  });

  const carton = fixture.units.find((u) => u.code === 'CARTON')!.id;
  const unit = { barcode: null, isDefaultSale: false, isDefaultPurchase: false };
  const products: string[] = [];
  for (const name of ['Eau minerale gazeifiee 1.5L pack familial', 'Jus orange 1L', 'Sirop 1L']) {
    const family = await api<{ id: string }>('/categories', 'POST', { name: uniq(`${name} `) });
    const product = await api<{ id: string }>('/products', 'POST', {
      reference: uniq('HM-'),
      designation: name,
      categoryId: family.id,
      baseUnitId: fixture.baseUnitId,
      tvaRate: '19',
      minStock: '0',
      units: [
        {
          ...unit,
          unitId: fixture.baseUnitId,
          factorToBase: '1',
          isDefaultSale: true,
          isDefaultPurchase: true,
        },
        { ...unit, unitId: carton, factorToBase: '12' },
      ],
      statsUnitId: carton,
      prices: [{ unitId: fixture.baseUnitId, priceLevelId: fixture.priceLevelId, priceHt: '1000' }],
    });
    products.push(product.id);
  }
  await api('/stock/opening', 'POST', {
    note: 'homes',
    lines: products.map((productId) => ({
      productId,
      unitId: fixture.baseUnitId,
      qty: '9000',
      unitCost: '500',
    })),
  });

  const clientIn = async (code: number, point?: { lat: number; lng: number }) => {
    const c = await api<{ id: string }>('/clients', 'POST', {
      code: uniq('H-'),
      type: 'PARTICULIER',
      name: uniq('Epicerie '),
      wilayaCode: Math.floor(code / 100),
      communeCode: code,
      assignedSellerId: alpha.id,
    });
    if (point) {
      await api(`/clients/${c.id}/location`, 'PATCH', {
        lat: point.lat,
        lng: point.lng,
        accuracyM: 8,
      });
    }
    return c.id;
  };
  const [msila, blida, batna] = [
    await clientIn(2801, POINTS[0]),
    await clientIn(901, POINTS[1]),
    await clientIn(501, POINTS[2]),
  ];
  // A long name, and no located client: in the list only.
  const bordj = await clientIn(3809);

  const sell = async (seller: Staff, clientId: string, product: number, qty: number) => {
    const sale = await api<{ id: string }>('/sales', 'POST', {
      type: 'BL',
      clientId,
      sellerId: seller.id,
      documentDate: today,
      lines: [
        {
          productId: products[product],
          unitId: fixture.baseUnitId,
          qty: String(qty),
          unitPriceHt: '1000',
        },
      ],
    });
    await api(`/sales/${sale.id}/validate`, 'POST', {
      paidAmount: '0',
      paymentMode: 'ESPECES',
      forceCredit: false,
    });
    return sale.id;
  };
  await sell(alpha, msila, 0, 36);
  await sell(alpha, bordj, 1, 24);
  await sell(beta, blida, 0, 24);
  await sell(delta, batna, 2, 12);
  await sell(delta, fixture.clientId, 2, 12);
  await sell(direct, msila, 1, 12);
  // Last month: M'Sila less than now, Blida the same, Batna more. Bordj had none.
  const before = [
    await sell(alpha, msila, 0, 24),
    await sell(beta, blida, 0, 24),
    await sell(delta, batna, 2, 48),
  ];
  // The API dates a validation "now": last month can only be written by hand, for this tenant.
  const first = new Date(`${period}-01T11:00:00Z`);
  first.setUTCMonth(first.getUTCMonth() - 1);
  const moved = await fixtureQuery<{ id: string }>(
    `UPDATE sales SET "validatedAt" = $1::timestamptz, "documentDate" = ($1::timestamptz)::date
     WHERE id = ANY($2::uuid[]) AND "tenantId" = $3::uuid RETURNING id`,
    [first.toISOString(), before, fixture.session.tenantId],
  );
  if (moved.length !== before.length) throw new Error('homes: last month was not written');

  // The targets follow the forecast of the API, so that every state shows on any day.
  const landing = async (seller: Staff) =>
    (
      await api<{ member: { target: { landing: string | null } } }>(
        `/stats/members/${seller.id}?period=${period}`,
      )
    ).member.target.landing;
  const cell = (seller: Staff, value: string, scope: object | null = null, metric = 'CA_TTC') => ({
    userId: seller.id,
    metric,
    scope,
    value,
  });
  await api(`/targets?period=${period}`, 'PUT', {
    cells: [
      cell(alpha, '5000000'),
      cell(alpha, '50', { productId: products[0] }, 'CAISSES'),
      cell(alpha, '40', { productId: products[1] }, 'CAISSES'),
      cell(beta, '100000'),
      cell(delta, '1000'),
      cell(direct, '20', null, 'CAISSES'),
      { teamManagerId: supervisor.id, metric: 'CA_TTC', scope: null, value: '9000000' },
      { teamManagerId: other.id, metric: 'CA_TTC', scope: null, value: '1000' },
    ],
  });
  const betaLanding = await landing(beta);
  if (betaLanding) {
    await api(`/targets?period=${period}`, 'PUT', {
      cells: [cell(beta, betaLanding.split('.')[0]!)],
    });
  }

  // His route of every day, and one visit of today.
  const route = await api<{ id: string }>('/routes', 'POST', {
    name: `Tournee Alpha ${uniq('')}`,
    sellerId: alpha.id,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
  });
  await api(`/routes/${route.id}/stops`, 'PUT', { clientIds: [msila, bordj] });
  await api('/visits', 'POST', {
    clientId: msila,
    routeId: route.id,
    sellerId: alpha.id,
    startedAt: new Date().toISOString(),
    outcome: 'NO_SALE',
    reason: 'HAS_STOCK',
  });
  // A confirmed commande nobody delivers yet.
  const order = await api<{ id: string }>('/orders', 'POST', {
    clientId: msila,
    sellerId: alpha.id,
    lines: [{ productId: products[0], unitId: fixture.baseUnitId, qty: '1' }],
  });
  await api(`/orders/${order.id}/confirm`, 'POST', {});

  return {
    fixture,
    period,
    today,
    chef,
    supervisor,
    other,
    alpha,
    beta,
    gamma,
    delta,
    direct,
    alone,
    points: [...POINTS],
  };
}
