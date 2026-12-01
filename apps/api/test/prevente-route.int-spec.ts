import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type AuthResponse,
  type ClientDto,
  type RouteDto,
  type OrderDto,
  type ProductDto,
  type Role,
  type WarehouseDto,
} from '@erp/shared';
import { ClockService } from '../src/clock/clock.service';
import {
  asTenant,
  bearer,
  catalogOf,
  createTestApp,
  grantAllWarehouses,
  type RegisteredTenant,
  registerTenant,
  type TestApp,
  uniqueEmail,
  withoutGeoCheck,
} from './helpers';

type Who = { auth: { accessToken: string } };

class SetClock extends ClockService {
  private at: Date | null = null;
  override now(): Date {
    return this.at ?? new Date();
  }
  /** 10:00 in Algiers on `day`. */
  set(day: string): void {
    this.at = new Date(Date.parse(`${day}T09:00:00.000Z`));
  }
  reset(): void {
    this.at = null;
  }
}

// 2027-03-10 is a Wednesday.
const WED = '2027-03-10';
const THU = '2027-03-11';

/** Phase 40e: the BL of a pré-vente commande takes the team and route of the pré-vendeur. */
describe('BL of a pré-vente commande: team and route (phase 40e)', () => {
  let t: TestApp;
  let clock: SetClock;
  let d: RegisteredTenant;
  let chef: { id: string; auth: AuthResponse };
  let sup: { id: string; auth: AuthResponse };
  let pre: { id: string; auth: AuthResponse };
  let livreur: { id: string; auth: AuthResponse };
  let productId: string;
  let carton: string;
  let seq = 0;

  const as = (who: Who) => ({
    get: (url: string) =>
      t
        .http()
        .get(url)
        .set(...bearer(who.auth.accessToken)),
    put: (url: string, body: object) =>
      t
        .http()
        .put(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
    patch: (url: string, body: object) =>
      t
        .http()
        .patch(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
    post: (url: string, body: object = {}, key: string | null = randomUUID()) => {
      const req = t
        .http()
        .post(url)
        .set(...bearer(who.auth.accessToken));
      if (key) void req.set('Idempotency-Key', key);
      return req.send(body);
    },
  });

  const member = async (who: RegisteredTenant, role: Role, managerId?: string) => {
    const email = uniqueEmail(role.toLowerCase());
    const n = ++seq;
    const user = await asTenant(who.tenantId, async () =>
      t.prisma.db.user.create({
        data: {
          tenantId: who.tenantId,
          email,
          passwordHash: await argon2.hash('Password123!'),
          fullName: `${role} ${n}`,
          role,
          ...(managerId ? { managerId } : {}),
        },
      }),
    );
    await grantAllWarehouses(t, user.id);
    const login = await t
      .http()
      .post('/auth/login')
      .set('X-Forwarded-For', `10.48.0.${n}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  const client = async (): Promise<ClientDto> =>
    (
      await as(d)
        .post('/clients', { code: `PR${++seq}`, name: `Client ${seq}`, phone: null }, null)
        .expect(201)
    ).body as ClientDto;

  const route = async (clientIds: string[], weekdays: number[]): Promise<RouteDto> => {
    const created = (
      await as(d)
        .post(
          '/routes',
          { name: `Tournée ${String(++seq).padStart(3, '0')}`, sellerId: pre.id, weekdays },
          null,
        )
        .expect(201)
    ).body as RouteDto;
    return (await as(d).put(`/routes/${created.id}/stops`, { clientIds }).expect(200))
      .body as RouteDto;
  };

  /** Confirmed on the clock's day by the pré-vendeur, then delivered on `deliveredOn`. */
  const delivered = async (clientId: string, takenOn: string, deliveredOn: string) => {
    clock.set(takenOn);
    const order = (
      await as(pre)
        .post('/orders', { clientId, lines: [{ productId, unitId: carton, qty: '1' }] })
        .expect(201)
    ).body as OrderDto;
    const conf = (await as(pre).post(`/orders/${order.id}/confirm`).expect(200)).body as OrderDto;
    clock.set(deliveredOn);
    const done = (
      await as(livreur)
        .post(`/orders/${conf.id}/deliver`, {
          lines: [{ orderLineId: conf.lines[0]!.id, qty: '1' }],
        })
        .expect(200)
    ).body as OrderDto;
    return asTenant(d.tenantId, () =>
      t.prisma.db.sale.findUniqueOrThrow({
        where: { id: done.sale!.id },
        select: {
          sellerId: true,
          routeId: true,
          supervisorId: true,
          areaManagerId: true,
          teamFrozenAt: true,
        },
      }),
    );
  };

  beforeAll(async () => {
    clock = new SetClock();
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'Route prévente', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    const cat = await catalogOf(t, d);
    const piece = cat.units['PIECE']!.id;
    carton = cat.units['CARTON']!.id;
    const unit = (unitId: string, factorToBase: string, isDefault: boolean) => ({
      unitId,
      factorToBase,
      barcode: null,
      isDefaultSale: isDefault,
      isDefaultPurchase: isDefault,
    });
    productId = (
      (
        await as(d)
          .post(
            '/products',
            {
              reference: `PR-${Date.now()}`,
              designation: 'Article',
              baseUnitId: piece,
              tvaRate: '19',
              units: [unit(piece, '1', false), unit(carton, '24', true)],
              prices: cat.levels
                .slice(0, 3)
                .map((l) => ({ unitId: carton, priceLevelId: l.id, priceHt: '2400' })),
            },
            null,
          )
          .expect(201)
      ).body as ProductDto
    ).id;
    await as(d)
      .post('/stock/opening', {
        lines: [{ productId, unitId: piece, qty: '2400', unitCost: '80' }],
      })
      .expect(201);
    chef = await member(d, 'AREA_MANAGER');
    sup = await member(d, 'SUPERVISOR', chef.id);
    pre = await member(d, 'PREVENDEUR', sup.id);
    livreur = await member(d, 'LIVREUR', sup.id);
    const truck = (
      await as(d).post('/warehouses', { name: 'Camion PR', type: 'VEHICLE' }, null).expect(201)
    ).body as WarehouseDto;
    await as(d).post(`/warehouses/${truck.id}/driver`, { userId: livreur.id }).expect(200);
    await as(d).put(`/users/${pre.id}/linked-vehicle`, { vehicleId: truck.id }).expect(200);
  }, 120_000);
  afterAll(() => t.close());
  afterEach(() => clock.reset());

  it("counts for the pré-vendeur's team, frozen at delivery", async () => {
    const sale = await delivered((await client()).id, WED, THU);
    expect(sale).toMatchObject({
      sellerId: pre.id,
      supervisorId: sup.id,
      areaManagerId: chef.id,
    });
    expect(sale.teamFrozenAt).not.toBeNull();
  });

  it("takes the pré-vendeur's route of the day the commande was taken, not of the delivery day", async () => {
    const c = await client();
    const wednesdayOnly = await route([c.id], [3]);
    const sale = await delivered(c.id, WED, THU);
    expect(sale.routeId).toBe(wednesdayOnly.id);
  });

  it('is none for a client off plan on the taking day, even when the delivery day plans him', async () => {
    const c = await client();
    await route([c.id], [4]);
    expect((await delivered(c.id, WED, THU)).routeId).toBeNull();
  });

  it('follows the changes made to the taking day', async () => {
    const c = await client();
    const r = await route([], [3]);
    await as(d)
      .put(`/routes/${r.id}/days/${WED}/overrides`, {
        overrides: [{ clientId: c.id, action: 'ADD', position: null }],
      })
      .expect(200);
    expect((await delivered(c.id, WED, THU)).routeId).toBe(r.id);
  });

  it('keeps the past day when the route is switched off afterwards', async () => {
    const c = await client();
    const r = await route([c.id], [3]);
    const order = async () => {
      clock.set(WED);
      const o = (
        await as(pre)
          .post('/orders', { clientId: c.id, lines: [{ productId, unitId: carton, qty: '1' }] })
          .expect(201)
      ).body as OrderDto;
      return (await as(pre).post(`/orders/${o.id}/confirm`).expect(200)).body as OrderDto;
    };
    const conf = await order();
    await as(d).patch(`/routes/${r.id}`, { active: false }).expect(200);
    clock.set(THU);
    const done = (
      await as(livreur)
        .post(`/orders/${conf.id}/deliver`, {
          lines: [{ orderLineId: conf.lines[0]!.id, qty: '1' }],
        })
        .expect(200)
    ).body as OrderDto;
    const sale = await asTenant(d.tenantId, () =>
      t.prisma.db.sale.findUniqueOrThrow({
        where: { id: done.sale!.id },
        select: { routeId: true },
      }),
    );
    expect(sale.routeId).toBe(r.id);
  });
});
