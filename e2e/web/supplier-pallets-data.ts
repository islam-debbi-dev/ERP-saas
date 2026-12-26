/**
 * Data of the supplier pallet checks (phase 49): one company per run, made through the real
 * API only, with a supplier, a product, two packaging types, a second dépôt and a magasinier.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { uniq } from '../api/fixture.ts';
import { call, idemKey, register } from '../lib/http.ts';
import { freshTotp } from '../lib/totp.ts';

export const PASSWORD = 'Audit1234!';
export const PRODUCT = 'Eau minérale 1,5 L en pack de six bouteilles';

export interface PalletData {
  ownerEmail: string;
  keeperEmail: string;
  supplierId: string;
  productId: string;
  mainWarehouseId: string;
  wood: { id: string; name: string };
  crate: { id: string; name: string };
  setPackaging: (on: boolean) => Promise<void>;
}

async function subscription(tenantId: string, body: unknown): Promise<void> {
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
    body,
  });
}

export async function prepare(): Promise<PalletData> {
  const ownerEmail = `${uniq('p49')}@audit.local`;
  const owner = await register(
    'Grossiste P49',
    'Karim Gérant',
    ownerEmail,
    PASSWORD,
    'DISTRIBUTEUR',
  );
  const { token, tenantId } = owner;
  await subscription(tenantId, { isFree: true, officeUsers: 10, warehouses: 5 });

  const post = async <T>(path: string, body: unknown): Promise<T> =>
    (await call<T>(path, { method: 'POST', token, body, idempotencyKey: idemKey('p49') })).body;

  const keeperEmail = `${uniq('m')}@audit.local`;
  const invite = await post<{ inviteUrl: string }>('/users/invite', {
    fullName: 'Nadia Magasin',
    email: keeperEmail,
    role: 'STOREKEEPER',
    managerId: null,
    mode: 'LINK',
  });
  await call(`/auth/invitations/${invite.inviteUrl.split('/').pop()!}/accept`, {
    method: 'POST',
    body: { password: PASSWORD },
    headers: { 'X-Client-Type': 'native' },
  });

  // A second dépôt, so the BR shows its dépôt picker.
  await post('/warehouses', { name: 'Dépôt Blida', type: 'SECONDARY' });
  const warehouses = (
    await call<{ id: string; type: string; isDefault?: boolean }[]>('/warehouses', { token })
  ).body;
  const main = warehouses.find((w) => w.isDefault) ?? warehouses.find((w) => w.type === 'MAIN');

  const units = (await call<{ id: string; code: string }[]>('/units', { token })).body;
  const unitId = units.find((u) => u.code === 'PIECE')!.id;
  const level = (await call<{ id: string }[]>('/price-levels', { token })).body[0]!.id;
  const product = await post<{ id: string }>('/products', {
    reference: uniq('REF-'),
    designation: PRODUCT,
    baseUnitId: unitId,
    tvaRate: '19',
    minStock: '0',
    units: [
      { unitId, factorToBase: '1', barcode: null, isDefaultSale: true, isDefaultPurchase: true },
    ],
    prices: [{ unitId, priceLevelId: level, priceHt: '100' }],
  });
  const supplier = await post<{ id: string }>('/suppliers', {
    name: 'Sarl Boissons du Centre El Djazaïr',
    code: 'F-049',
    phone: '0550123456',
  });
  const type = async (name: string, depositValue: string) => ({
    id: (await post<{ id: string }>('/packaging-types', { name, depositValue })).id,
    name,
  });

  return {
    ownerEmail,
    keeperEmail,
    supplierId: supplier.id,
    productId: product.id,
    mainWarehouseId: main!.id,
    wood: await type('Palette bois', '1500'),
    crate: await type('Casier 24 bouteilles consigné', '300'),
    setPackaging: (on) =>
      subscription(tenantId, on ? { featureRevokes: [] } : { featureRevokes: ['PACKAGING'] }),
  };
}
