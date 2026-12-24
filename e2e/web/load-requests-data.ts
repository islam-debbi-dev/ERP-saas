/**
 * Data of the loading request checks (phase 48): one company per Playwright project, made
 * through the real API only. A truck with its seller, and three requests: one accepted with
 * changes, one refused, one still waiting with a line above the stock.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { uniq } from '../api/fixture.ts';
import { call, idemKey, register } from '../lib/http.ts';
import { freshTotp } from '../lib/totp.ts';

export const PASSWORD = 'Audit1234!';

export interface LoadData {
  ownerEmail: string;
  requests: { accepted: string; refused: string; pending: string };
}

const post = async <T>(path: string, token: string, body: unknown): Promise<T> =>
  (await call<T>(path, { method: 'POST', token, body, idempotencyKey: idemKey('p48') })).body;

/** Room for a truck and the two users: a new company has neither (phase 38). */
async function makeRoom(tenantId: string): Promise<void> {
  const admin = JSON.parse(
    readFileSync(fileURLToPath(new URL('../.auth/admin.json', import.meta.url)), 'utf8'),
  ) as { email: string; password: string; secret: string };
  const login = await call<{ accessToken: string }>('/admin/auth/login', {
    method: 'POST',
    body: { email: admin.email, password: admin.password, code: await freshTotp(admin.secret) },
  });
  await call(`/admin/tenants/${tenantId}/subscription`, {
    method: 'PATCH',
    token: login.body.accessToken,
    body: {
      isFree: true,
      featureGrants: ['MOBILE_APP'],
      vehicles: 5,
      officeUsers: 10,
      warehouses: 5,
    },
  });
}

export async function prepare(): Promise<LoadData> {
  const ownerEmail = `${uniq('p48')}@audit.local`;
  const owner = await register(
    'Grossiste P48',
    'Karim Gérant',
    ownerEmail,
    PASSWORD,
    'DISTRIBUTEUR',
  );
  const { token } = owner;
  await makeRoom(owner.tenantId);

  const email = `${uniq('s')}@audit.local`;
  const invite = await post<{ inviteUrl: string }>('/users/invite', token, {
    fullName: 'Amine Benali',
    email,
    role: 'SELLER',
    managerId: null,
    mode: 'LINK',
  });
  const seller = (
    await call<{ accessToken: string; user: { id: string } }>(
      `/auth/invitations/${invite.inviteUrl.split('/').pop()!}/accept`,
      { method: 'POST', body: { password: PASSWORD }, headers: { 'X-Client-Type': 'native' } },
    )
  ).body;
  await post('/warehouses', token, {
    name: 'Camion M’sila',
    type: 'VEHICLE',
    code: 'VAN-28 MXT 01',
    assignedUserId: seller.user.id,
  });

  const units = (await call<{ id: string; code: string }[]>('/units', { token })).body;
  const unit = (code: string) => units.find((u) => u.code === code)!.id;
  const level = (await call<{ id: string }[]>('/price-levels', { token })).body[0]!.id;
  const make = async (designation: string, perCarton: string, stock: string) => {
    const product = await post<{ id: string }>('/products', token, {
      reference: uniq('REF-'),
      designation,
      baseUnitId: unit('PIECE'),
      tvaRate: '19',
      minStock: '0',
      units: [
        {
          unitId: unit('PIECE'),
          factorToBase: '1',
          barcode: null,
          isDefaultSale: true,
          isDefaultPurchase: false,
        },
        {
          unitId: unit('CARTON'),
          factorToBase: perCarton,
          barcode: null,
          isDefaultSale: false,
          isDefaultPurchase: true,
        },
      ],
      prices: [{ unitId: unit('PIECE'), priceLevelId: level, priceHt: '100' }],
    });
    await post('/stock/opening', token, {
      note: 'p48',
      lines: [{ productId: product.id, unitId: unit('PIECE'), qty: stock, unitCost: '50' }],
    });
    return product.id;
  };
  const oil = await make('Huile de table Elio 5 L', '4', '800');
  // 30 pieces: 3 whole cartons of 10.
  const sugar = await make(
    'Sucre blanc cristallisé en sachet de 1 kg, qualité supérieure',
    '10',
    '30',
  );
  const coffee = await make('قهوة مطحونة ممتازة 250 غ', '24', '2400');

  const ask = (lines: [string, string][], note?: string) =>
    post<{ id: string }>('/load-requests', seller.accessToken, {
      note,
      lines: lines.map(([productId, qty]) => ({ productId, unitId: unit('CARTON'), qty })),
    });

  const accepted = await ask([
    [oil, '10'],
    [sugar, '2'],
    [coffee, '5'],
  ]);
  await post(`/load-requests/${accepted.id}/accept`, token, {
    version: 1,
    lines: [
      { productId: oil, qty: '8' },
      { productId: sugar, qty: '0' },
      { productId: coffee, qty: '5' },
    ],
  });
  const refused = await ask([[coffee, '2']]);
  await post(`/load-requests/${refused.id}/refuse`, token, {
    version: 1,
    reason: 'Le camion part en tournée détail aujourd’hui',
  });
  const pending = await ask(
    [
      [oil, '12'],
      [sugar, '5'],
      [coffee, '1500'],
    ],
    'Il me faut le sucre avant 8 h, les clients du marché attendent.',
  );
  return {
    ownerEmail,
    requests: { accepted: accepted.id, refused: refused.id, pending: pending.id },
  };
}
