/**
 * The homes company plus what phase 41c shows: two posts held by a superviseur each, a third
 * post that lost its holder (vacant, with a history of two holdings), trucks with a driver
 * (one with a long code), and sales dated after all of it, so that the sales are frozen on
 * their truck and post. Built on `seedHomes`: the same chef de zone, superviseurs and sellers.
 */
import { call, idemKey } from './http.ts';
import { type Homes, seedHomes } from './homes-fixture.ts';

/** Within VEHICLE_CODE_MAX and longer than a phone line at 360 px. */
export const LONG_TRUCK_CODE = 'CAMION-SUD-LONG-0123456789';
export const TRUCK_CODE = 'VAN-28 MXT 01';
export const CITY_NAMES = {
  nord: "M'Sila ville",
  sud: 'Batna centre',
  vacant: 'Bordj Bou Arreridj',
};

export interface Posts41c {
  homes: Homes;
  zones: { nord: string; sud: string; vacant: string; area: string };
  trucks: { alpha: string; delta: string };
}

export async function seedPosts(): Promise<Posts41c> {
  const homes = await seedHomes();
  const token = homes.fixture.session.token;
  const api = async <T>(path: string, method = 'GET', body?: unknown) =>
    (
      await call<T>(path, {
        method: method as 'GET',
        token,
        body,
        ...(method === 'POST' ? { idempotencyKey: idemKey('p41c') } : {}),
      })
    ).body;

  const zones = await api<{ id: string; kind: string }[]>('/field-zones');
  const area = zones.find((z) => z.kind === 'AREA')!.id;
  const city = async (name: string, communeCodes: number[], responsibleUserId: string | null) =>
    (
      await api<{ id: string }>('/field-zones', 'POST', {
        name,
        kind: 'CITY',
        parentZoneId: area,
        communeCodes,
        responsibleUserId,
      })
    ).id;
  const nord = await city(CITY_NAMES.nord, [2801, 3809], homes.supervisor.id);
  const sud = await city(CITY_NAMES.sud, [501], homes.other.id);
  // The third post is held by a superviseur with one seller; the sale below freezes on it
  // before it loses its holder.
  const vacant = await city(CITY_NAMES.vacant, [901], homes.alone.id);
  const gamma = await api<{
    fullName: string;
    email: string | null;
    phone: string | null;
    role: string;
  }>(`/users/${homes.gamma.id}`);
  await api(`/users/${homes.gamma.id}`, 'PUT', {
    fullName: gamma.fullName,
    email: gamma.email,
    phone: gamma.phone,
    role: gamma.role,
    managerId: homes.alone.id,
  });
  await api(`/users/${homes.gamma.id}/zone-assignment`, 'POST', { zoneId: vacant });
  for (const seller of [homes.alpha, homes.beta]) {
    await api(`/users/${seller.id}/zone-assignment`, 'POST', { zoneId: nord });
  }
  await api(`/users/${homes.delta.id}/zone-assignment`, 'POST', { zoneId: sud });

  const truck = async (code: string, name: string, driverId: string) =>
    (
      await api<{ id: string }>('/warehouses', 'POST', {
        name,
        type: 'VEHICLE',
        code,
        assignedUserId: driverId,
      })
    ).id;
  const alphaTruck = await truck(TRUCK_CODE, 'Camion Nord', homes.alpha.id);
  const deltaTruck = await truck(LONG_TRUCK_CODE, 'Camion Sud', homes.delta.id);

  const products = await api<{ id: string }[]>('/products?limit=3').then((r) =>
    Array.isArray(r) ? r : ((r as unknown as { items: { id: string }[] }).items ?? []),
  );
  const unit = homes.fixture.baseUnitId;
  for (const [vehicleId, name] of [
    [alphaTruck, 'Tournee camion Nord'],
    [deltaTruck, 'Tournee camion Sud'],
  ] as const) {
    await api('/routes', 'POST', { name, vehicleId, weekdays: [1, 3, 5] });
  }
  const depots = await api<{ id: string; type: string }[]>('/warehouses');
  const main = depots.find((w) => w.type === 'MAIN')!.id;
  for (const to of [alphaTruck, deltaTruck]) {
    const draft = await api<{ id: string }>('/stock-transfers', 'POST', {
      type: 'LOAD',
      fromWarehouseId: main,
      toWarehouseId: to,
      lines: products.map((p) => ({ productId: p.id, unitId: unit, qty: '500' })),
    });
    await api(`/stock-transfers/${draft.id}/validate`, 'POST', {});
  }

  const clients = await api<{ items?: { id: string }[] } | { id: string }[]>('/clients?limit=5');
  const clientId = (Array.isArray(clients) ? clients : (clients.items ?? []))[0]!.id;
  const sell = async (sellerId: string, productId: string, qty: number) => {
    const sale = await api<{ id: string }>('/sales', 'POST', {
      type: 'BL',
      clientId,
      sellerId,
      documentDate: homes.today,
      lines: [{ productId, unitId: unit, qty: String(qty), unitPriceHt: '1000' }],
    });
    await api(`/sales/${sale.id}/validate`, 'POST', {
      paidAmount: '0',
      paymentMode: 'ESPECES',
      forceCredit: false,
    });
  };
  await sell(homes.alpha.id, products[0]!.id, 30);
  await sell(homes.beta.id, products[1]!.id, 12);
  await sell(homes.delta.id, products[2]!.id, 24);
  await sell(homes.gamma.id, products[0]!.id, 6);

  // The third post then loses its holder: vacant, with two holdings in its history.
  await api(`/field-zones/${vacant}/holder`, 'POST', { userId: null, reason: 'Départ' });
  return {
    homes,
    zones: { nord, sud, vacant, area },
    trucks: { alpha: alphaTruck, delta: deltaTruck },
  };
}
