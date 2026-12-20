import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  addDays,
  algiersDay,
  type AuthResponse,
  type ClientDto,
  type ProductDto,
  type Role,
  type RouteDto,
  type SaleResultDto,
  weekdayOf,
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

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
// A Wednesday a week or more ahead: what the database stamps now (routes, stops) is older.
const REAL = algiersDay();
const WEDNESDAY = addDays(REAL, 7 + ((3 - weekdayOf(REAL) + 7) % 7));
const THURSDAY = addDays(WEDNESDAY, 1);

/** Phase 40e: a sale freezes the seller's team and the route planned that day. */
describe('sale: frozen team and route (phase 40e)', () => {
  let t: TestApp;
  let clock: SetClock;
  let d: RegisteredTenant;
  let other: RegisteredTenant;
  let productId: string;
  let piece: string;
  let seq = 0;

  interface Member {
    id: string;
    auth: { accessToken: string };
  }
  const as = (who: { auth: { accessToken: string } }) => ({
    get: (url: string) =>
      t
        .http()
        .get(url)
        .set(...bearer(who.auth.accessToken)),
    post: (url: string, body: object = {}, key: string | null = randomUUID()) => {
      const req = t
        .http()
        .post(url)
        .set(...bearer(who.auth.accessToken));
      if (key) void req.set('Idempotency-Key', key);
      return req.send(body);
    },
    patch: (url: string, body: object) =>
      t
        .http()
        .patch(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
    put: (url: string, body: object) =>
      t
        .http()
        .put(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
  });

  const member = async (who: RegisteredTenant, role: Role, managerId?: string): Promise<Member> => {
    const email = uniqueEmail(role.toLowerCase().replace('_', '-'));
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
      .set('X-Forwarded-For', `10.47.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  const moveTo = (userId: string, managerId: string | null) =>
    asTenant(d.tenantId, () =>
      t.prisma.db.user.update({ where: { id: userId }, data: { managerId } }),
    );

  const client = async (who: RegisteredTenant = d): Promise<ClientDto> =>
    (
      await as(who)
        .post('/clients', { code: `TR${++seq}`, name: `Client ${seq}` }, null)
        .expect(201)
    ).body as ClientDto;

  /** The owner sells in the name of `sellerId` (office roles pick the seller). */
  const sell = async (sellerId: string | null, clientId?: string): Promise<SaleResultDto> =>
    (
      await as(d)
        .post('/sales/quick', {
          // The API validates on its own today (phase 45 F2): the day the clock shows.
          documentDate: algiersDay(clock.now()),
          clientId: clientId ?? (await client()).id,
          sellerId,
          lines: [{ productId, unitId: piece, qty: '1' }],
        })
        .expect(201)
    ).body as SaleResultDto;

  const frozen = (saleId: string) =>
    asTenant(d.tenantId, () =>
      t.prisma.db.sale.findUniqueOrThrow({
        where: { id: saleId },
        select: {
          supervisorId: true,
          areaManagerId: true,
          routeId: true,
          validatedAt: true,
          teamFrozenAt: true,
        },
      }),
    );
  const teamOfSale = async (saleId: string) => {
    const s = await frozen(saleId);
    return { supervisorId: s.supervisorId, areaManagerId: s.areaManagerId };
  };

  const truck = async (driverId: string): Promise<WarehouseDto> => {
    const v = (
      await as(d)
        .post('/warehouses', { name: `Camion ${++seq}`, type: 'VEHICLE' }, null)
        .expect(201)
    ).body as WarehouseDto;
    await as(d).post(`/warehouses/${v.id}/driver`, { userId: driverId }).expect(200);
    return v;
  };

  const route = async (
    owner: { vehicleId: string } | { sellerId: string },
    clientIds: string[],
    body: object = {},
  ): Promise<RouteDto> => {
    const created = (
      await as(d)
        .post(
          '/routes',
          {
            name: `Tournée ${String(++seq).padStart(3, '0')}`,
            weekdays: EVERY_DAY,
            ...owner,
            ...body,
          },
          null,
        )
        .expect(201)
    ).body as RouteDto;
    return (await as(d).put(`/routes/${created.id}/stops`, { clientIds }).expect(200))
      .body as RouteDto;
  };

  let chef: Member;
  let chefB: Member;
  let supA: Member;
  let supB: Member;
  let supAlone: Member;
  let sellerA: Member;
  let sellerB: Member;

  beforeAll(async () => {
    clock = new SetClock();
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'Équipe figée', { activity: Activity.DISTRIBUTEUR });
    other = await registerTenant(t, 'Autre équipe', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    const cat = await catalogOf(t, d);
    piece = cat.units['PIECE']!.id;
    const created = await as(d)
      .post(
        '/products',
        {
          reference: `TR-${Date.now()}`,
          designation: 'Article',
          baseUnitId: piece,
          tvaRate: '19',
          units: [
            {
              unitId: piece,
              factorToBase: '1',
              barcode: null,
              isDefaultSale: true,
              isDefaultPurchase: true,
            },
          ],
          prices: cat.levels
            .slice(0, 3)
            .map((l) => ({ unitId: piece, priceLevelId: l.id, priceHt: '100' })),
        },
        null,
      )
      .expect(201);
    productId = (created.body as ProductDto).id;
    await as(d)
      .post('/stock/opening', {
        lines: [{ productId, unitId: piece, qty: '5000', unitCost: '50' }],
      })
      .expect(201);
    chef = await member(d, 'AREA_MANAGER');
    chefB = await member(d, 'AREA_MANAGER');
    supA = await member(d, 'SUPERVISOR', chef.id);
    supB = await member(d, 'SUPERVISOR', chefB.id);
    supAlone = await member(d, 'SUPERVISOR');
    sellerA = await member(d, 'SELLER', supA.id);
    sellerB = await member(d, 'SELLER', supB.id);
  }, 120_000);
  afterAll(() => t.close());
  beforeEach(() => clock.set(WEDNESDAY));
  afterEach(() => clock.reset());

  describe('the team', () => {
    it("is the seller's supervisor and that supervisor's chef de zone", async () => {
      const sale = await sell(sellerA.id);
      expect(await teamOfSale(sale.sale.id)).toEqual({
        supervisorId: supA.id,
        areaManagerId: chef.id,
      });
    });

    it('is a supervisor alone when he has no chef de zone, and a chef alone for a seller under him', async () => {
      const lonely = await member(d, 'SELLER', supAlone.id);
      expect(await teamOfSale((await sell(lonely.id)).sale.id)).toEqual({
        supervisorId: supAlone.id,
        areaManagerId: null,
      });
      const direct = await member(d, 'SELLER', chef.id);
      expect(await teamOfSale((await sell(direct.id)).sale.id)).toEqual({
        supervisorId: null,
        areaManagerId: chef.id,
      });
    });

    it("is his own team for a supervisor's sale, and a chef de zone's own for his", async () => {
      const own = async (who: Member) =>
        (
          await as(who)
            .post('/sales/quick', {
              documentDate: WEDNESDAY,
              clientId: (
                (
                  await as(who)
                    .post('/clients', { code: `TR${++seq}`, name: `Client ${seq}` }, null)
                    .expect(201)
                ).body as ClientDto
              ).id,
              lines: [{ productId, unitId: piece, qty: '1' }],
            })
            .expect(201)
        ).body as SaleResultDto;
      // A supervisor sells for himself: his own team, under his chef de zone.
      expect(await teamOfSale((await own(supA)).sale.id)).toEqual({
        supervisorId: supA.id,
        areaManagerId: chef.id,
      });
      expect(await teamOfSale((await own(supAlone)).sale.id)).toEqual({
        supervisorId: supAlone.id,
        areaManagerId: null,
      });
      // A chef de zone: no supervisor, himself as chef.
      expect(await teamOfSale((await own(chefB)).sale.id)).toEqual({
        supervisorId: null,
        areaManagerId: chefB.id,
      });
    });

    it('says when it was frozen: set at validation (and with null columns), not on a draft', async () => {
      const free = await member(d, 'SELLER');
      const sale = await sell(free.id);
      const row = await frozen(sale.sale.id);
      expect(row.supervisorId).toBeNull();
      expect(row.teamFrozenAt).not.toBeNull();
      expect(row.teamFrozenAt!.getTime()).toBe(row.validatedAt!.getTime());
      const draft = (
        await as(d)
          .post('/sales', {
            documentDate: WEDNESDAY,
            clientId: (await client()).id,
            sellerId: sellerA.id,
            lines: [{ productId, unitId: piece, qty: '1' }],
          })
          .expect(201)
      ).body as { id: string };
      expect((await frozen(draft.id)).teamFrozenAt).toBeNull();
    });

    it('is no team for a seller under the office, or under nobody', async () => {
      const office = await member(d, 'MANAGER');
      const underOffice = await member(d, 'SELLER', office.id);
      const free = await member(d, 'SELLER');
      for (const who of [underOffice, free]) {
        expect(await teamOfSale((await sell(who.id)).sale.id)).toEqual({
          supervisorId: null,
          areaManagerId: null,
        });
      }
    });

    it("counts a sale with no seller for its creator's team, and for none when he has none", async () => {
      expect(await teamOfSale((await sell(null)).sale.id)).toEqual({
        supervisorId: null,
        areaManagerId: null,
      });
    });

    it('stays the old supervisor on old sales when the seller moves, new sales take the new one', async () => {
      const mover = await member(d, 'SELLER', supA.id);
      const before = await sell(mover.id);
      await moveTo(mover.id, supB.id);
      const after = await sell(mover.id);
      expect(await teamOfSale(before.sale.id)).toEqual({
        supervisorId: supA.id,
        areaManagerId: chef.id,
      });
      expect(await teamOfSale(after.sale.id)).toEqual({
        supervisorId: supB.id,
        areaManagerId: chefB.id,
      });
      // The supervisor moves to another chef: the sales already made keep the old one.
      await moveTo(supB.id, chef.id);
      expect(await teamOfSale(after.sale.id)).toEqual({
        supervisorId: supB.id,
        areaManagerId: chefB.id,
      });
      expect((await teamOfSale((await sell(mover.id)).sale.id)).areaManagerId).toBe(chef.id);
      await moveTo(supB.id, chefB.id);
    });

    it('is not set on a draft, only at validation', async () => {
      const draft = (
        await as(d)
          .post('/sales', {
            documentDate: WEDNESDAY,
            clientId: (await client()).id,
            sellerId: sellerA.id,
            lines: [{ productId, unitId: piece, qty: '1' }],
          })
          .expect(201)
      ).body as { id: string };
      expect(await teamOfSale(draft.id)).toEqual({ supervisorId: null, areaManagerId: null });
      await as(d).post(`/sales/${draft.id}/validate`, {}).expect(200);
      expect(await teamOfSale(draft.id)).toEqual({ supervisorId: supA.id, areaManagerId: chef.id });
    });

    it('is recomputed from the new seller by a reassign, and audited', async () => {
      const sale = await sell(sellerA.id);
      const first = (await frozen(sale.sale.id)).teamFrozenAt!;
      clock.set(THURSDAY);
      await as(d)
        .patch(`/sales/${sale.sale.id}/seller`, { sellerId: sellerB.id, reason: 'mal saisi' })
        .expect(200);
      expect(algiersDay(first)).toBe(WEDNESDAY);
      expect(algiersDay((await frozen(sale.sale.id)).teamFrozenAt!)).toBe(THURSDAY);
      expect(await teamOfSale(sale.sale.id)).toEqual({
        supervisorId: supB.id,
        areaManagerId: chefB.id,
      });
      const audit = await asTenant(d.tenantId, () =>
        t.prisma.db.auditLog.findFirstOrThrow({
          where: { action: 'SALE_SELLER_REASSIGNED', entityId: sale.sale.id },
        }),
      );
      expect(audit.before).toMatchObject({ supervisorId: supA.id, areaManagerId: chef.id });
      expect(audit.after).toMatchObject({ supervisorId: supB.id, areaManagerId: chefB.id });
      // To nobody: back to the creator's team (the owner has none).
      await as(d)
        .patch(`/sales/${sale.sale.id}/seller`, { sellerId: null, reason: 'sans vendeur' })
        .expect(200);
      expect(await teamOfSale(sale.sale.id)).toEqual({ supervisorId: null, areaManagerId: null });
    });

    it('is the team of the BLs on a facture that groups BLs of one team, none for mixed teams', async () => {
      const c = await client();
      const [a1, a2, b1] = [
        await sell(sellerA.id, c.id),
        await sell(sellerA.id, c.id),
        await sell(sellerB.id, c.id),
      ];
      const same = (
        await as(d)
          .post('/invoices/from-bls', {
            saleIds: [a1.sale.id, a2.sale.id],
            documentDate: WEDNESDAY,
          })
          .expect(201)
      ).body as SaleResultDto;
      expect(await teamOfSale(same.sale.id)).toEqual({
        supervisorId: supA.id,
        areaManagerId: chef.id,
      });
      const c2 = await client();
      const [x, y] = [await sell(sellerA.id, c2.id), await sell(sellerB.id, c2.id)];
      const mixed = (
        await as(d)
          .post('/invoices/from-bls', { saleIds: [x.sale.id, y.sale.id], documentDate: WEDNESDAY })
          .expect(201)
      ).body as SaleResultDto;
      expect(await teamOfSale(mixed.sale.id)).toEqual({ supervisorId: null, areaManagerId: null });
      expect((await frozen(same.sale.id)).teamFrozenAt).not.toBeNull();
      expect((await frozen(mixed.sale.id)).teamFrozenAt).not.toBeNull();
      // A BL from before 40e (never frozen) keeps the facture that groups it "not frozen".
      const c3 = await client();
      const [old1, new1] = [await sell(sellerA.id, c3.id), await sell(sellerA.id, c3.id)];
      await asTenant(d.tenantId, () =>
        t.prisma.db.sale.update({ where: { id: old1.sale.id }, data: { teamFrozenAt: null } }),
      );
      const partly = (
        await as(d)
          .post('/invoices/from-bls', {
            saleIds: [old1.sale.id, new1.sale.id],
            documentDate: WEDNESDAY,
          })
          .expect(201)
      ).body as SaleResultDto;
      expect((await frozen(partly.sale.id)).teamFrozenAt).toBeNull();
      expect((await frozen(b1.sale.id)).routeId).toBeNull();
    });

    it('never reaches a user of another company', async () => {
      const intruder = await asTenant(other.tenantId, () =>
        t.prisma.db.user.findMany({ where: { id: supA.id } }),
      );
      expect(intruder).toEqual([]);
      const sale = await sell(sellerA.id);
      const row = await asTenant(other.tenantId, () =>
        t.prisma.db.sale.findMany({ where: { id: sale.sale.id } }),
      );
      expect(row).toEqual([]);
    });
  });

  describe('the route', () => {
    it("is the route of the day of the seller's truck that has the client", async () => {
      const driver = await member(d, 'SELLER', supA.id);
      const v = await truck(driver.id);
      const [c1, c2, offPlan] = [await client(), await client(), await client()];
      const r = await route({ vehicleId: v.id }, [c1.id, c2.id]);
      expect((await frozen((await sell(driver.id, c1.id)).sale.id)).routeId).toBe(r.id);
      expect((await frozen((await sell(driver.id, c2.id)).sale.id)).routeId).toBe(r.id);
      expect((await frozen((await sell(driver.id, offPlan.id)).sale.id)).routeId).toBeNull();
    });

    it('is null for a client without a route, even when the seller has one', async () => {
      const driver = await member(d, 'SELLER', supA.id);
      const v = await truck(driver.id);
      await route({ vehicleId: v.id }, [(await client()).id]);
      const stranger = await client();
      expect((await frozen((await sell(driver.id, stranger.id)).sale.id)).routeId).toBeNull();
    });

    it('is null for a seller with no truck and no route of his own', async () => {
      const c = await client();
      const walker = await member(d, 'SELLER', supA.id);
      expect((await frozen((await sell(walker.id, c.id)).sale.id)).routeId).toBeNull();
    });

    it('follows the changes made to that date: an ADD puts him on the route, a REMOVE takes him off', async () => {
      const driver = await member(d, 'SELLER', supA.id);
      const v = await truck(driver.id);
      const [planned, added] = [await client(), await client()];
      const r = await route({ vehicleId: v.id }, [planned.id]);
      expect((await frozen((await sell(driver.id, added.id)).sale.id)).routeId).toBeNull();
      await as(d)
        .put(`/routes/${r.id}/days/${WEDNESDAY}/overrides`, {
          overrides: [
            { clientId: added.id, action: 'ADD', position: null },
            { clientId: planned.id, action: 'REMOVE', position: null },
          ],
        })
        .expect(200);
      expect((await frozen((await sell(driver.id, added.id)).sale.id)).routeId).toBe(r.id);
      expect((await frozen((await sell(driver.id, planned.id)).sale.id)).routeId).toBeNull();
      // Another day is not changed.
      clock.set(THURSDAY);
      expect((await frozen((await sell(driver.id, planned.id)).sale.id)).routeId).toBe(r.id);
    });

    it('is null on a weekday the route does not run, and on a route switched off', async () => {
      const driver = await member(d, 'SELLER', supA.id);
      const v = await truck(driver.id);
      const c = await client();
      const thursdayOnly = await route({ vehicleId: v.id }, [c.id], {
        weekdays: [weekdayOf(THURSDAY)],
      });
      expect((await frozen((await sell(driver.id, c.id)).sale.id)).routeId).toBeNull();
      clock.set(THURSDAY);
      expect((await frozen((await sell(driver.id, c.id)).sale.id)).routeId).toBe(thursdayOnly.id);
      await as(d).patch(`/routes/${thursdayOnly.id}`, { active: false }).expect(200);
      expect((await frozen((await sell(driver.id, c.id)).sale.id)).routeId).toBeNull();
    });

    it('takes the first route by name when the client is on two', async () => {
      const driver = await member(d, 'SELLER', supA.id);
      const v = await truck(driver.id);
      const c = await client();
      const first = await route({ vehicleId: v.id }, [c.id]);
      await route({ vehicleId: v.id }, [c.id]);
      expect((await frozen((await sell(driver.id, c.id)).sale.id)).routeId).toBe(first.id);
    });

    it("is the seller's own route when he has no truck (an old seller route)", async () => {
      const walker = await member(d, 'SELLER', supA.id);
      const c = await client();
      const r = await route({ sellerId: walker.id }, [c.id]);
      expect((await frozen((await sell(walker.id, c.id)).sale.id)).routeId).toBe(r.id);
    });

    it('is the route of the truck of the seller, not of another seller', async () => {
      const drivesIt = await member(d, 'SELLER', supA.id);
      const otherSeller = await member(d, 'SELLER', supA.id);
      const v = await truck(drivesIt.id);
      const c = await client();
      await route({ vehicleId: v.id }, [c.id]);
      expect((await frozen((await sell(otherSeller.id, c.id)).sale.id)).routeId).toBeNull();
    });

    it('is kept by a seller reassign', async () => {
      const driver = await member(d, 'SELLER', supA.id);
      const v = await truck(driver.id);
      const c = await client();
      const r = await route({ vehicleId: v.id }, [c.id]);
      const sale = await sell(driver.id, c.id);
      await as(d)
        .patch(`/sales/${sale.sale.id}/seller`, { sellerId: sellerB.id, reason: 'autre vendeur' })
        .expect(200);
      expect((await frozen(sale.sale.id)).routeId).toBe(r.id);
    });

    it('is not changed when the route is edited after the sale', async () => {
      const driver = await member(d, 'SELLER', supA.id);
      const v = await truck(driver.id);
      const c = await client();
      const r = await route({ vehicleId: v.id }, [c.id]);
      const sale = await sell(driver.id, c.id);
      await as(d).put(`/routes/${r.id}/stops`, { clientIds: [] }).expect(200);
      expect((await frozen(sale.sale.id)).routeId).toBe(r.id);
    });
  });

  it('stamps the validation time with the clock the day is read from', async () => {
    clock.set(THURSDAY);
    const sale = await sell(sellerA.id);
    expect(algiersDay((await frozen(sale.sale.id)).validatedAt!)).toBe(THURSDAY);
  });
});
