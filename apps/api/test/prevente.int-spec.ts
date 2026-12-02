import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  addDays,
  algiersDay,
  type ApiError,
  type AuthResponse,
  type ClientDto,
  type DashboardTodoDto,
  ErrorCode,
  type InviteResultDto,
  type LinkedVehicleDto,
  type LinkedVehicleRef,
  type MeDeliveriesDto,
  type OrderDto,
  type OrderPage,
  Permission,
  type ProductDto,
  type Role,
  type RouteDto,
  type SellerOptionDto,
  type UserDto,
  type WarehouseDto,
  weekdayOf,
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
  tamper,
  type TenantCatalog,
  type TestApp,
  uniqueEmail,
  withoutGeoCheck,
} from './helpers';

const errorOf = (res: { body: unknown }) => res.body as ApiError;
type Who = { auth: { accessToken: string } };
interface Member {
  id: string;
  fullName: string;
  auth: AuthResponse;
}

/** A clock the test sets to a chosen day; the real time until then. */
class SetClock extends ClockService {
  private at: Date | null = null;

  override now(): Date {
    return this.at ?? new Date();
  }

  /** 10:00 in Algiers on `day`. */
  set(day: string, minute = 0): void {
    this.at = new Date(Date.parse(`${day}T09:00:00.000Z`) + minute * 60_000);
  }

  reset(): void {
    this.at = null;
  }
}

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

// Days of a week ahead of the real one, so what the database stamps (routes, stops) is
// older than every day the clock is set to.
const REAL = algiersDay();
const WEDNESDAY = addDays(REAL, 7 + ((3 - weekdayOf(REAL) + 7) % 7));
const THURSDAY = addDays(WEDNESDAY, 1);
const FRIDAY = addDays(WEDNESDAY, 2);
const SATURDAY = addDays(WEDNESDAY, 3);
const SUNDAY = addDays(WEDNESDAY, 4);

/**
 * Phase 40d: a pré-vendeur's commande goes to his delivery truck, for the next working
 * day; what waits for a truck is "à assigner"; the livreur reads his day by pré-vendeur.
 */
describe('pré-vente: delivery truck and livreur day (phase 40d)', () => {
  let t: TestApp;
  let clock: SetClock;
  let d: RegisteredTenant;
  let other: RegisteredTenant;
  let cat: TenantCatalog;
  let item: { id: string; carton: string };
  let manager: Member;
  let storekeeper: Member;
  let chef: Member;
  let chefB: Member;
  let supA: Member;
  let supB: Member;
  let preA: Member;
  let preB: Member;
  let sellerA: Member;
  let livA: Member;
  let livB: Member;
  let truckA: WarehouseDto;
  let truckB: WarehouseDto;
  let seq = 0;

  const as = (who: Who) => ({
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
  });

  const member = async (
    who: RegisteredTenant,
    role: Role,
    managerId?: string,
    fullName?: string,
  ): Promise<Member> => {
    const email = uniqueEmail(role.toLowerCase().replace('_', '-'));
    const n = ++seq;
    const user = await asTenant(who.tenantId, async () =>
      t.prisma.db.user.create({
        data: {
          tenantId: who.tenantId,
          email,
          passwordHash: await argon2.hash('Password123!'),
          fullName: fullName ?? `${role} ${n}`,
          role,
          ...(managerId ? { managerId } : {}),
        },
      }),
    );
    await grantAllWarehouses(t, user.id);
    const login = await t
      .http()
      .post('/auth/login')
      // Each login from its own address: the login limiter is not what is tested here.
      .set('X-Forwarded-For', `10.44.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, fullName: user.fullName, auth: login.body as AuthResponse };
  };

  const truck = async (driverId?: string, who: RegisteredTenant = d): Promise<WarehouseDto> => {
    const v = (
      await as(who)
        .post('/warehouses', { name: `Camion ${++seq}`, type: 'VEHICLE' }, null)
        .expect(201)
    ).body as WarehouseDto;
    if (driverId) await drive(v.id, driverId, who);
    return v;
  };
  const drive = (vehicleId: string, userId: string | null, who: Who = d) =>
    as(who).post(`/warehouses/${vehicleId}/driver`, { userId }).expect(200);

  const client = async (who: RegisteredTenant = d): Promise<ClientDto> => {
    const n = ++seq;
    return (
      await as(who)
        .post('/clients', { code: `PV${n}`, name: `Client ${n}`, phone: null }, null)
        .expect(201)
    ).body as ClientDto;
  };

  /** One carton: 2 400.00 HT, 2 856.00 TTC. */
  const draft = async (by: Who, clientId: string, body: object = {}): Promise<OrderDto> =>
    (
      await as(by)
        .post('/orders', {
          clientId,
          lines: [{ productId: item.id, unitId: item.carton, qty: '1' }],
          ...body,
        })
        .expect(201)
    ).body as OrderDto;

  const confirm = async (by: Who, orderId: string, key?: string): Promise<OrderDto> =>
    (
      await as(by)
        .post(`/orders/${orderId}/confirm`, {}, key ?? randomUUID())
        .expect(200)
    ).body as OrderDto;

  const confirmed = async (by: Who, clientId?: string, body: object = {}) =>
    confirm(by, (await draft(by, clientId ?? (await client()).id, body)).id);

  /** The database stamps the taking time with the real clock: put it on the test's day. */
  const takenOn = (orderId: string, day: string, minute = 0) => {
    const at = new Date(Date.parse(`${day}T09:00:00.000Z`) + minute * 60_000);
    return tamper(t)`UPDATE orders SET "createdAt" = ${at} WHERE id = ${orderId}::uuid`;
  };

  const orderOf = async (id: string) =>
    (await as(d).get(`/orders/${id}`).expect(200)).body as OrderDto;

  const link = (by: Who, userId: string, vehicleId: string | null) =>
    as(by).put(`/users/${userId}/linked-vehicle`, { vehicleId });

  const userOf = async (id: string) =>
    (await as(d).get(`/users/${id}`).expect(200)).body as UserDto;

  const storedLink = (userId: string, tenantId = d.tenantId) =>
    asTenant(tenantId, async () => {
      const u = await t.prisma.db.user.findUniqueOrThrow({
        where: { id: userId },
        select: { linkedVehicleId: true },
      });
      return u.linkedVehicleId;
    });

  const linkAudit = (userId: string) =>
    asTenant(d.tenantId, async () => {
      const rows = await t.prisma.db.auditLog.findMany({
        where: { action: 'USER_LINKED_VEHICLE_CHANGED', entityId: userId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { userId: true, before: true, after: true },
      });
      return rows;
    });

  const toAssign = async (by: Who) =>
    ((await as(by).get('/orders?toAssign=true&limit=100').expect(200)).body as OrderPage).items.map(
      (o) => o.id,
    );

  const todoItem = async (by: Who) =>
    ((await as(by).get('/dashboard/todo').expect(200)).body as DashboardTodoDto).items.find(
      (i) => i.type === 'ORDER_TO_ASSIGN',
    );

  const deliveries = async (by: Who, date?: string) =>
    (
      await as(by)
        .get(`/me/deliveries${date ? `?date=${date}` : ''}`)
        .expect(200)
    ).body as MeDeliveriesDto;

  const orderIds = (day: MeDeliveriesDto) => day.groups.flatMap((g) => g.orders.map((o) => o.id));

  beforeAll(async () => {
    clock = new SetClock();
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'Prévente', { activity: Activity.DISTRIBUTEUR });
    other = await registerTenant(t, 'Autre Prévente', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    await withoutGeoCheck(t, other);
    cat = await catalogOf(t, d);
    const piece = cat.units['PIECE']!.id;
    const carton = cat.units['CARTON']!.id;
    const unit = (unitId: string, factorToBase: string, isDefault: boolean) => ({
      unitId,
      factorToBase,
      barcode: null,
      isDefaultSale: isDefault,
      isDefaultPurchase: isDefault,
    });
    const created = await as(d)
      .post(
        '/products',
        {
          reference: `PV-${Date.now()}`,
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
      .expect(201);
    item = { id: (created.body as ProductDto).id, carton };
    await as(d)
      .post('/stock/opening', {
        lines: [{ productId: item.id, unitId: piece, qty: '2400', unitCost: '80' }],
      })
      .expect(201);

    manager = await member(d, 'MANAGER');
    storekeeper = await member(d, 'STOREKEEPER');
    chef = await member(d, 'AREA_MANAGER');
    chefB = await member(d, 'AREA_MANAGER');
    supA = await member(d, 'SUPERVISOR', chef.id);
    supB = await member(d, 'SUPERVISOR', chefB.id);
    preA = await member(d, 'PREVENDEUR', supA.id, 'Amine Prévente');
    preB = await member(d, 'PREVENDEUR', supB.id, 'Brahim Prévente');
    sellerA = await member(d, 'SELLER', supA.id);
    livA = await member(d, 'LIVREUR', supA.id);
    livB = await member(d, 'LIVREUR', supB.id);
    truckA = await truck(livA.id);
    truckB = await truck(livB.id);
  }, 120_000);
  afterAll(() => t.close());
  afterEach(() => clock.reset());

  // ------------------------------------------------------------------ confirm

  describe('confirming the commande of a pré-vendeur', () => {
    beforeAll(async () => {
      await link(d, preA.id, truckA.id).expect(200);
    });

    it('gives it his truck, the driver and the next working day, once', async () => {
      clock.set(THURSDAY);
      const order = await draft(preA, (await client()).id);
      expect(order).toMatchObject({ deliveryVehicle: null, livreur: null, requestedDate: null });
      expect((await orderOf(order.id)).toAssign).toBe(false);
      const key = randomUUID();
      const first = await confirm(preA, order.id, key);
      expect(first).toMatchObject({
        status: 'CONFIRMED',
        requestedDate: SATURDAY,
        deliveryVehicle: { id: truckA.id },
        livreur: { id: livA.id },
      });
      expect(algiersDay(new Date(first.confirmedAt!))).toBe(THURSDAY);

      // The link and the day change; the replay of the same key changes nothing.
      await link(d, preA.id, truckB.id).expect(200);
      clock.set(SUNDAY);
      const replay = await confirm(preA, order.id, key);
      expect(replay).toEqual(first);
      expect(await orderOf(order.id)).toMatchObject({
        version: first.version,
        number: first.number,
        requestedDate: SATURDAY,
        deliveryVehicle: { id: truckA.id },
        livreur: { id: livA.id },
      });
      const audit = await asTenant(d.tenantId, async () => {
        const rows = await t.prisma.db.auditLog.findMany({
          where: { action: 'ORDER_CONFIRMED', entityId: order.id },
          select: { after: true },
        });
        return rows;
      });
      expect(audit).toHaveLength(1);
      expect(audit[0]!.after).toMatchObject({
        deliveryVehicleId: truckA.id,
        livreurId: livA.id,
        requestedDate: SATURDAY,
      });
      await link(d, preA.id, truckA.id).expect(200);
    });

    it('is tomorrow, and Saturday from a Friday', async () => {
      clock.set(WEDNESDAY);
      expect((await confirmed(preA)).requestedDate).toBe(THURSDAY);
      clock.set(FRIDAY);
      expect((await confirmed(preA)).requestedDate).toBe(SATURDAY);
    });

    it('keeps a later date typed on the draft, never an earlier one', async () => {
      clock.set(THURSDAY);
      const later = await confirmed(preA, undefined, { requestedDate: addDays(SUNDAY, 3) });
      expect(later.requestedDate).toBe(addDays(SUNDAY, 3));
      for (const requestedDate of [THURSDAY, FRIDAY, WEDNESDAY]) {
        expect((await confirmed(preA, undefined, { requestedDate })).requestedDate).toBe(SATURDAY);
      }
    });

    it('moves a later typed date off a day that is not worked to the next one', async () => {
      // A Monday; Friday 4 December is off.
      clock.set('2026-11-30');
      const order = await confirmed(preA, undefined, { requestedDate: '2026-12-04' });
      expect(order.requestedDate).toBe('2026-12-05');
      expect((await orderOf(order.id)).requestedDate).toBe('2026-12-05');
      // A later working day typed stays as it is.
      const saturday = await confirmed(preA, undefined, { requestedDate: '2026-12-05' });
      expect(saturday.requestedDate).toBe('2026-12-05');
    });

    it("follows the order's seller, whoever confirms it", async () => {
      clock.set(THURSDAY);
      const order = await draft(preA, (await client()).id);
      expect(await confirm(supA, order.id)).toMatchObject({
        requestedDate: SATURDAY,
        deliveryVehicle: { id: truckA.id },
        livreur: { id: livA.id },
      });
      // Another seller's commande is left as it was.
      const sellers = await confirmed(sellerA);
      expect(sellers).toMatchObject({ requestedDate: null, deliveryVehicle: null, livreur: null });
    });

    it('does not move a confirmed commande when the link changes', async () => {
      const before = await confirmed(preA);
      await link(d, preA.id, truckB.id).expect(200);
      const after = await confirmed(preA);
      expect(after).toMatchObject({ deliveryVehicle: { id: truckB.id }, livreur: { id: livB.id } });
      await link(d, preA.id, null).expect(200);
      expect(await orderOf(before.id)).toMatchObject({
        deliveryVehicle: { id: truckA.id },
        livreur: { id: livA.id },
        version: before.version,
      });
      await link(d, preA.id, truckA.id).expect(200);
    });

    it('goes on a truck without a driver, which is not "à assigner"', async () => {
      const empty = await truck();
      await link(d, preA.id, empty.id).expect(200);
      const order = await confirmed(preA);
      expect(order).toMatchObject({ deliveryVehicle: { id: empty.id }, livreur: null });
      expect((await orderOf(order.id)).toAssign).toBe(false);
      expect(await toAssign(d)).not.toContain(order.id);
      await link(d, preA.id, truckA.id).expect(200);
    });

    it('is confirmed "à assigner" without a truck, and counted for those who assign', async () => {
      const lone = await member(d, 'PREVENDEUR', supB.id);
      const countOf = async (by: Who) => (await todoItem(by))?.count ?? 0;
      const before = {
        owner: await countOf(d),
        manager: await countOf(manager),
        supB: await countOf(supB),
        chefB: await countOf(chefB),
        supA: await countOf(supA),
      };
      clock.set(THURSDAY);
      const order = await confirmed(lone);
      clock.reset();
      expect(order).toMatchObject({
        status: 'CONFIRMED',
        requestedDate: SATURDAY,
        deliveryVehicle: null,
        livreur: null,
        toAssign: true,
      });
      for (const who of [d, manager, supB, chefB, storekeeper, lone]) {
        expect(await toAssign(who)).toContain(order.id);
      }
      for (const who of [supA, chef, preA, livA, other]) {
        expect(await toAssign(who)).not.toContain(order.id);
      }
      expect(await countOf(d)).toBe(before.owner + 1);
      expect(await countOf(manager)).toBe(before.manager + 1);
      expect(await countOf(supB)).toBe(before.supB + 1);
      expect(await countOf(chefB)).toBe(before.chefB + 1);
      expect(await countOf(supA)).toBe(before.supA);
      expect(await countOf(supB)).toBe((await toAssign(supB)).length);
      // Those who cannot assign get no line.
      for (const who of [storekeeper, lone, livA, other]) {
        expect(await todoItem(who)).toBeUndefined();
      }
      // A draft or a cancelled commande never waits.
      const waiting = await draft(lone, (await client()).id);
      expect(await toAssign(d)).not.toContain(waiting.id);
      // With no livreur and no truck, a draft still does not wait.
      expect((await orderOf(waiting.id)).toAssign).toBe(false);

      // His supervisor puts it on a livreur: it leaves the list. Another team cannot.
      await as(supA).patch(`/orders/${order.id}/livreur`, { livreurId: livA.id }).expect(404);
      const foreign = await as(supB)
        .patch(`/orders/${order.id}/livreur`, { livreurId: livA.id })
        .expect(403);
      expect(errorOf(foreign).code).toBe(ErrorCode.FORBIDDEN);
      const foreignTruck = await as(supB)
        .patch(`/orders/${order.id}/livreur`, { deliveryVehicleId: truckA.id })
        .expect(403);
      expect(errorOf(foreignTruck).code).toBe(ErrorCode.FORBIDDEN);
      await as(supB).patch(`/orders/${order.id}/livreur`, { livreurId: livB.id }).expect(200);
      expect(await toAssign(supB)).not.toContain(order.id);
      expect(await countOf(supB)).toBe(before.supB);
    });

    it('is "à assigner" again when its truck is switched off or archived', async () => {
      for (const change of ['off', 'archived'] as const) {
        // With a driver, so the commande also carries a livreur.
        const man = await member(d, 'LIVREUR', supA.id);
        const doomed = await truck(man.id);
        await link(d, preA.id, doomed.id).expect(200);
        const waiting = await confirmed(preA);
        const delivered = await confirmed(preA);
        await as(man)
          .post(`/orders/${delivered.id}/deliver`, {
            lines: [{ orderLineId: delivered.lines[0]!.id, qty: '1' }],
          })
          .expect(200);
        expect(waiting).toMatchObject({
          deliveryVehicle: { id: doomed.id },
          livreur: { id: man.id },
        });
        expect(await toAssign(d)).not.toContain(waiting.id);
        // What the order page reads: a live truck does not wait.
        expect((await orderOf(waiting.id)).toAssign).toBe(false);
        const countOf = async (by: Who) => (await todoItem(by))?.count ?? 0;
        const before = { owner: await countOf(d), supA: await countOf(supA) };
        const beforeB = await countOf(supB);

        if (change === 'off') {
          await tamper(t)`UPDATE warehouses SET active = false WHERE id = ${doomed.id}::uuid`;
        } else {
          await tamper(
            t,
          )`UPDATE warehouses SET "deletedAt" = now(), active = false WHERE id = ${doomed.id}::uuid`;
        }
        // Nobody sees it on his day any more.
        clock.set(waiting.requestedDate!);
        expect(orderIds(await deliveries(man))).not.toContain(waiting.id);
        clock.reset();
        for (const who of [d, manager, supA, chef, storekeeper]) {
          const ids = await toAssign(who);
          expect(ids).toContain(waiting.id);
          expect(ids).not.toContain(delivered.id);
        }
        for (const who of [supB, other]) {
          expect(await toAssign(who)).not.toContain(waiting.id);
        }
        expect(await countOf(d)).toBe(before.owner + 1);
        expect(await countOf(supA)).toBe(before.supA + 1);
        expect(await countOf(supB)).toBe(beforeB);
        // The order page says the same, and keeps the dead truck's name.
        expect(await orderOf(waiting.id)).toMatchObject({
          toAssign: true,
          deliveryVehicle: { id: doomed.id },
        });
        expect((await orderOf(delivered.id)).toAssign).toBe(false);

        if (change === 'off') {
          // Switched on again, the truck takes it back.
          await tamper(t)`UPDATE warehouses SET active = true WHERE id = ${doomed.id}::uuid`;
          expect(await toAssign(d)).not.toContain(waiting.id);
          expect((await orderOf(waiting.id)).toAssign).toBe(false);
          await tamper(t)`UPDATE warehouses SET active = false WHERE id = ${doomed.id}::uuid`;
        }

        // Put on a livreur, it leaves the list.
        const assigned = await as(d)
          .patch(`/orders/${waiting.id}/livreur`, { livreurId: livA.id })
          .expect(200);
        expect(assigned.body).toMatchObject({ toAssign: false, deliveryVehicle: null });
        expect(await toAssign(d)).not.toContain(waiting.id);
        expect(await countOf(d)).toBe(before.owner);
      }
      await link(d, preA.id, truckA.id).expect(200);
    });

    it('ignores a truck switched off or archived since it was linked', async () => {
      for (const change of ['off', 'archived'] as const) {
        const gone = await truck();
        await link(d, preA.id, gone.id).expect(200);
        if (change === 'off') {
          await tamper(t)`UPDATE warehouses SET active = false WHERE id = ${gone.id}::uuid`;
        } else {
          await tamper(
            t,
          )`UPDATE warehouses SET "deletedAt" = now(), active = false WHERE id = ${gone.id}::uuid`;
        }
        expect((await userOf(preA.id)).linkedVehicle).toBeNull();
        expect(await confirmed(preA)).toMatchObject({ deliveryVehicle: null, livreur: null });
      }
      await link(d, preA.id, truckA.id).expect(200);
    });
  });

  // ------------------------------------------------------------------ the link

  describe('PUT /users/:id/linked-vehicle', () => {
    it('is open to the office, his supervisor and his chef de zone, and audited', async () => {
      const pre = await member(d, 'PREVENDEUR', supA.id);
      const spare = await truck();
      for (const who of [d, manager, supA, chef]) {
        const res = await link(who, pre.id, truckA.id).expect(200);
        expect(res.body as LinkedVehicleDto).toEqual({
          userId: pre.id,
          linkedVehicle: {
            id: truckA.id,
            name: truckA.name,
            driver: { id: livA.id, fullName: livA.fullName },
          },
        });
        const cleared = await link(who, pre.id, null).expect(200);
        expect((cleared.body as LinkedVehicleDto).linkedVehicle).toBeNull();
      }
      const rows = await linkAudit(pre.id);
      expect(rows).toHaveLength(8);
      expect(rows[0]).toMatchObject({
        userId: d.auth.user.id,
        before: { linkedVehicleId: null },
        after: { linkedVehicleId: truckA.id },
      });
      expect(rows[7]).toMatchObject({
        userId: chef.id,
        before: { linkedVehicleId: truckA.id },
        after: { linkedVehicleId: null },
      });
      // The same value again writes nothing.
      await link(d, pre.id, null).expect(200);
      expect(await linkAudit(pre.id)).toHaveLength(8);
      // A driverless truck of the office's choice.
      const res = await link(d, pre.id, spare.id).expect(200);
      expect((res.body as LinkedVehicleDto).linkedVehicle?.driver).toBeNull();
      expect((await userOf(pre.id)).linkedVehicle).toMatchObject({ id: spare.id });
    });

    it('refuses anyone else', async () => {
      await link(d, preA.id, truckA.id).expect(200);
      for (const who of [supB, chefB, sellerA, preA, livA, storekeeper]) {
        const res = await link(who, preA.id, null).expect(403);
        expect(errorOf(res).code).toBe(ErrorCode.FORBIDDEN);
      }
      expect(await storedLink(preA.id)).toBe(truckA.id);
    });

    it("refuses a supervisor a truck that is not his team's", async () => {
      await link(d, preA.id, truckA.id).expect(200);
      for (const who of [supA, chef]) {
        const res = await link(who, preA.id, truckB.id).expect(403);
        expect(errorOf(res)).toMatchObject({
          code: ErrorCode.FORBIDDEN,
          details: { field: 'vehicleId' },
        });
      }
      expect(await storedLink(preA.id)).toBe(truckA.id);
    });

    it('refuses a dépôt, a truck switched off or unknown, and a body without a truck', async () => {
      const mine = await link(d, preA.id, truckA.id).expect(200);
      expect(mine.body).toBeDefined();
      const depots = (await as(d).get('/warehouses').expect(200)).body as WarehouseDto[];
      const main = depots.find((w) => w.type === 'MAIN')!;
      const dep = await link(d, preA.id, main.id).expect(422);
      expect(errorOf(dep)).toMatchObject({
        code: ErrorCode.WAREHOUSE_INVALID,
        details: { rule: 'not_a_vehicle' },
      });
      const off = await truck();
      await tamper(t)`UPDATE warehouses SET active = false WHERE id = ${off.id}::uuid`;
      const inactive = await link(d, preA.id, off.id).expect(422);
      expect(errorOf(inactive)).toMatchObject({
        code: ErrorCode.WAREHOUSE_INVALID,
        details: { rule: 'inactive' },
      });
      const unknown = await link(d, preA.id, randomUUID()).expect(404);
      expect(errorOf(unknown).code).toBe(ErrorCode.WAREHOUSE_NOT_FOUND);
      await as(d).put(`/users/${preA.id}/linked-vehicle`, {}).expect(400);
      expect(await storedLink(preA.id)).toBe(truckA.id);
    });

    it('refuses a target that is not an active pré-vendeur', async () => {
      for (const target of [sellerA.id, livA.id, supA.id]) {
        const res = await link(d, target, truckA.id).expect(422);
        expect(errorOf(res).code).toBe(ErrorCode.NOT_A_PREVENDEUR);
      }
      const gone = await member(d, 'PREVENDEUR', supA.id);
      await as(d).post(`/users/${gone.id}/deactivate`).expect(200);
      const res = await link(d, gone.id, truckA.id);
      expect(errorOf(res).code).toBe(ErrorCode.USER_DEACTIVATED);
      expect(await storedLink(gone.id)).toBeNull();
    });

    it('keeps the companies apart', async () => {
      await link(d, preA.id, truckA.id).expect(200);
      const foreignTruck = await truck(undefined, other);
      const foreignPre = await member(other, 'PREVENDEUR');
      const theirs = await link(d, preA.id, foreignTruck.id).expect(404);
      expect(errorOf(theirs).code).toBe(ErrorCode.WAREHOUSE_NOT_FOUND);
      await link(d, foreignPre.id, truckA.id).expect(404);
      await link(other, preA.id, null).expect(404);
      await link(other, foreignPre.id, truckA.id).expect(404);
      expect(await storedLink(preA.id)).toBe(truckA.id);
      expect(await storedLink(foreignPre.id, other.tenantId)).toBeNull();
    });

    it('is also set in the users form, with the same checks', async () => {
      const email = uniqueEmail('pre-form');
      const body = {
        fullName: 'Pré du formulaire',
        email,
        role: 'PREVENDEUR',
        managerId: supA.id,
        mode: 'PASSWORD',
        password: 'Password123!',
      };
      const invited = (
        await as(d)
          .post('/users/invite', { ...body, linkedVehicleId: truckA.id }, null)
          .expect(201)
      ).body as InviteResultDto;
      const id = invited.user.id;
      expect(invited.user.linkedVehicle).toMatchObject({ id: truckA.id, driver: { id: livA.id } });
      expect(await linkAudit(id)).toHaveLength(1);

      const edit = { fullName: body.fullName, email, role: 'PREVENDEUR' };
      // Omitted keeps it.
      await as(d).put(`/users/${id}`, edit).expect(200);
      expect(await storedLink(id)).toBe(truckA.id);
      await as(d)
        .put(`/users/${id}`, { ...edit, linkedVehicleId: truckB.id })
        .expect(200);
      expect(await storedLink(id)).toBe(truckB.id);
      await as(d)
        .put(`/users/${id}`, { ...edit, linkedVehicleId: null })
        .expect(200);
      expect(await storedLink(id)).toBeNull();
      await as(d)
        .put(`/users/${id}`, { ...edit, linkedVehicleId: truckA.id })
        .expect(200);

      // Another role takes no truck, and a pré-vendeur who changes role loses his.
      const refused = await as(d)
        .put(`/users/${id}`, { ...edit, role: 'SELLER', linkedVehicleId: truckA.id })
        .expect(422);
      expect(errorOf(refused).code).toBe(ErrorCode.NOT_A_PREVENDEUR);
      expect((await userOf(id)).role).toBe('PREVENDEUR');
      const changed = (
        await as(d)
          .put(`/users/${id}`, { ...edit, role: 'SELLER' })
          .expect(200)
      ).body as UserDto;
      expect(changed.linkedVehicle).toBeNull();
      expect(await storedLink(id)).toBeNull();
      expect((await linkAudit(id)).at(-1)).toMatchObject({
        before: { linkedVehicleId: truckA.id },
        after: { linkedVehicleId: null },
      });

      const noSeller = await as(d)
        .post(
          '/users/invite',
          { ...body, email: uniqueEmail('x'), role: 'SELLER', linkedVehicleId: truckA.id },
          null,
        )
        .expect(422);
      expect(errorOf(noSeller).code).toBe(ErrorCode.NOT_A_PREVENDEUR);
    });

    it('applies the team rule to a supervisor who manages users', async () => {
      const lead = await member(d, 'SUPERVISOR');
      const mate = await member(d, 'LIVREUR', lead.id);
      const own = await truck(mate.id);
      await as(d)
        .put(`/users/${lead.id}/permissions`, { grants: [Permission.USERS_MANAGE], revokes: [] })
        .expect(200);
      const body = (managerId: string, linkedVehicleId: string) => ({
        fullName: 'Pré du superviseur',
        email: uniqueEmail('lead-pre'),
        role: 'PREVENDEUR',
        managerId,
        linkedVehicleId,
        mode: 'PASSWORD',
        password: 'Password123!',
      });
      const users = () =>
        asTenant(d.tenantId, async () => {
          const count = await t.prisma.db.user.count();
          return count;
        });
      const before = await users();
      // Another team's truck, then a pré-vendeur put in another team: nothing is created.
      await as(lead).post('/users/invite', body(lead.id, truckB.id), null).expect(403);
      await as(lead).post('/users/invite', body(supB.id, own.id), null).expect(403);
      expect(await users()).toBe(before);
      await as(lead).post('/users/invite', body(lead.id, own.id), null).expect(201);

      await link(d, preB.id, truckB.id).expect(200);
      const res = await as(lead)
        .put(`/users/${preB.id}`, {
          fullName: preB.fullName,
          email: preB.auth.user.email,
          role: 'PREVENDEUR',
          managerId: lead.id,
          linkedVehicleId: own.id,
        })
        .expect(403);
      expect(errorOf(res).code).toBe(ErrorCode.FORBIDDEN);
      expect(await storedLink(preB.id)).toBe(truckB.id);
    });
  });

  // ------------------------------------------------------------------ the livreur's day

  describe('the clients a livreur sees under OWN_DELIVERIES', () => {
    const scopeSetting = (livreurScope: string) =>
      as(d).patch('/tenant/settings', { livreurScope }).expect(200);
    afterAll(() => scopeSetting('ALL_CLIENTS'));

    it('follows who delivers, so a new driver of the truck has his clients at once', async () => {
      const old = await member(d, 'LIVREUR', supA.id);
      const fresh = await member(d, 'LIVREUR', supA.id);
      const lorry = await truck(old.id);
      const [waiting, both, done] = [await client(), await client(), await client()];
      const assign = async (clientId: string, body: object) => {
        const order = await confirmed(sellerA, clientId);
        await as(d).patch(`/orders/${order.id}/livreur`, body).expect(200);
        return order;
      };
      const onTruck = { deliveryVehicleId: lorry.id };
      await assign(waiting.id, onTruck);
      // This one also has a commande for the old driver in person.
      await assign(both.id, onTruck);
      await assign(both.id, { livreurId: old.id });
      const delivered = await assign(done.id, onTruck);
      await as(old)
        .post(`/orders/${delivered.id}/deliver`, {
          lines: [{ orderLineId: delivered.lines[0]!.id, qty: '1' }],
        })
        .expect(200);
      await scopeSetting('OWN_DELIVERIES');

      const seenBy = async (who: Member) => {
        // The list and the map read through the SQL filter, the fiche through Prisma's.
        const list = (await as(who).get('/clients?limit=100').expect(200)).body as {
          items: { id: string }[];
        };
        const ids = list.items.map((c) => c.id).sort();
        for (const c of [waiting, both, done]) {
          await as(who)
            .get(`/clients/${c.id}`)
            .expect(ids.includes(c.id) ? 200 : 404);
        }
        const map = (await as(who).get('/clients/map').expect(200)).body as {
          points: unknown[];
          withoutLocation: number;
        };
        expect(map.points.length + map.withoutLocation).toBe(ids.length);
        return ids;
      };
      const all = [waiting.id, both.id, done.id].sort();
      expect(await seenBy(old)).toEqual(all);
      expect(await seenBy(fresh)).toEqual([]);

      await drive(lorry.id, fresh.id);
      expect(await seenBy(fresh)).toEqual([waiting.id, both.id].sort());
      expect(await seenBy(old)).toEqual([both.id, done.id].sort());
    });
  });

  describe('the team-scoped read of a pré-vendeur (his truck)', () => {
    const sellersOf = async (by: Who) =>
      (await as(by).get('/users/sellers?orderTakers=true').expect(200)).body as SellerOptionDto[];

    it('gives a lead the truck of his own people only, in his own company', async () => {
      await link(d, preA.id, truckA.id).expect(200);
      await link(d, preB.id, truckB.id).expect(200);
      const ref = (v: WarehouseDto, driver: Member) => ({
        id: v.id,
        name: v.name,
        driver: { id: driver.id, fullName: driver.fullName },
      });
      for (const who of [supA, chef]) {
        // They have no USERS_VIEW: this list is how their member page knows the truck.
        await as(who).get(`/users/${preA.id}`).expect(403);
        const list = await sellersOf(who);
        expect(list.find((u) => u.id === preA.id)).toEqual({
          id: preA.id,
          fullName: preA.fullName,
          role: 'PREVENDEUR',
          linkedVehicle: ref(truckA, livA),
        });
        expect(list.find((u) => u.id === sellerA.id)).toMatchObject({ linkedVehicle: null });
        expect(list.map((u) => u.id)).not.toContain(preB.id);
      }
      expect((await sellersOf(supB)).find((u) => u.id === preB.id)?.linkedVehicle).toEqual(
        ref(truckB, livB),
      );
      const foreign = await sellersOf(other);
      expect(foreign.map((u) => u.id)).not.toContain(preA.id);
      expect(JSON.stringify(foreign)).not.toContain(truckA.id);
    });
  });

  describe('GET /users/:id/linkable-vehicles', () => {
    const linkable = (by: Who, userId: string) => as(by).get(`/users/${userId}/linkable-vehicles`);

    it('lists exactly the trucks PUT accepts from this caller, with the driver of now', async () => {
      const pre = await member(d, 'PREVENDEUR', supA.id);
      const spare = await truck();
      const off = await truck();
      await tamper(t)`UPDATE warehouses SET active = false WHERE id = ${off.id}::uuid`;
      const foreign = await truck(undefined, other);
      const all = ((await as(d).get('/warehouses').expect(200)).body as WarehouseDto[]).map(
        (w) => w.id,
      );
      const listed: Record<string, string[]> = {};
      for (const [name, who] of Object.entries({ owner: d, manager, supA, chef })) {
        const list = (await linkable(who, pre.id).expect(200)).body as LinkedVehicleRef[];
        const accepted: string[] = [];
        for (const id of [...all, foreign.id]) {
          const res = await link(who, pre.id, id);
          if (res.status === 200) {
            accepted.push(id);
            // The line of the list is what the link then shows.
            expect(list.find((v) => v.id === id)).toEqual(
              (res.body as LinkedVehicleDto).linkedVehicle,
            );
            await link(who, pre.id, null).expect(200);
          } else expect([403, 404, 422]).toContain(res.status);
        }
        listed[name] = list.map((v) => v.id);
        expect([name, [...listed[name]].sort()]).toEqual([name, accepted.sort()]);
      }
      expect(listed['owner']).toEqual(expect.arrayContaining([truckA.id, truckB.id, spare.id]));
      expect(listed['owner']).not.toContain(off.id);
      expect(listed['owner']).not.toContain(foreign.id);
      // The truck of another team is not offered, and PUT refuses it.
      for (const name of ['supA', 'chef']) {
        expect(listed[name]).toContain(truckA.id);
        expect(listed[name]).not.toContain(truckB.id);
      }
      await link(supA, pre.id, truckB.id).expect(403);
    });

    it('refuses whom PUT refuses', async () => {
      for (const who of [supB, chefB, sellerA, preA, livA, storekeeper]) {
        const res = await linkable(who, preA.id).expect(403);
        expect(errorOf(res).code).toBe(ErrorCode.FORBIDDEN);
      }
      const notPre = await linkable(d, sellerA.id).expect(422);
      expect(errorOf(notPre).code).toBe(ErrorCode.NOT_A_PREVENDEUR);
      const gone = await member(d, 'PREVENDEUR', supA.id);
      await as(d).post(`/users/${gone.id}/deactivate`).expect(200);
      expect(errorOf(await linkable(d, gone.id)).code).toBe(ErrorCode.USER_DEACTIVATED);
      await linkable(other, preA.id).expect(404);
      await linkable(d, randomUUID()).expect(404);
    });
  });

  describe('GET /me/deliveries', () => {
    let driver: Member;
    let next: Member;
    let van: WarehouseDto;
    let first: Member;
    let second: Member;
    let ids: Record<string, string>;
    // A week after the other tests, so no other commande shares these dates.
    const taken = addDays(THURSDAY, 7);
    const dueDay = addDays(SATURDAY, 7);

    const route = async (
      sellerId: string,
      name: string,
      clientIds: string[],
      weekdays: number[],
    ) => {
      const made = (await as(d).post('/routes', { name, sellerId, weekdays }, null).expect(201))
        .body as RouteDto;
      await as(d).put(`/routes/${made.id}/stops`, { clientIds }).expect(200);
      return made.id;
    };

    beforeAll(async () => {
      driver = await member(d, 'LIVREUR', supA.id);
      next = await member(d, 'LIVREUR', supA.id);
      van = await truck(driver.id);
      first = await member(d, 'PREVENDEUR', supA.id, 'Ali Un');
      second = await member(d, 'PREVENDEUR', supA.id, 'Zoubir Deux');
      await link(d, first.id, van.id).expect(200);
      await link(d, second.id, van.id).expect(200);

      const names = ['a', 'b', 'c', 'added', 'removed', 'late', 'off', 'z', 'seller'];
      const clients: Record<string, string> = {};
      for (const n of names) clients[n] = (await client()).id;
      // Two routes by name, only on the weekday the commandes are taken.
      const only = [weekdayOf(taken)];
      const east = await route(
        first.id,
        'A est',
        [clients['a']!, clients['b']!, clients['removed']!],
        only,
      );
      await route(first.id, 'B ouest', [clients['c']!, clients['a']!], only);
      await route(second.id, 'Sud', [clients['z']!], EVERY_DAY);
      clock.set(taken);
      await as(d)
        .put(`/routes/${east}/days/${taken}/overrides`, {
          overrides: [
            { clientId: clients['added'], action: 'ADD', position: 2 },
            { clientId: clients['removed'], action: 'REMOVE' },
          ],
        })
        .expect(200);

      ids = {};
      // Confirmed in this order, one minute apart; the round gives another one.
      const take = async (key: string, by: Member, minute: number, body: object = {}) => {
        clock.set(taken, minute);
        ids[key] = (await confirmed(by, clients[key], body)).id;
        await takenOn(ids[key], taken, minute);
      };
      await take('off', first, 1);
      await take('c', first, 2);
      await take('removed', first, 3);
      await take('b', first, 4);
      await take('added', first, 5);
      await take('a', first, 6);
      await take('z', second, 7);
      await take('late', first, 8, { requestedDate: addDays(dueDay, 1) });
      // A seller's commande for the same day, put on this livreur by the office.
      clock.set(taken, 9);
      const sellers = await confirmed(sellerA, clients['seller'], { requestedDate: dueDay });
      await as(d).patch(`/orders/${sellers.id}/livreur`, { livreurId: driver.id }).expect(200);
      ids['seller'] = sellers.id;
      clock.reset();
    }, 60_000);

    it('groups by pré-vendeur, in the order of his round of the day he took them', async () => {
      clock.set(dueDay);
      const day = await deliveries(driver);
      expect(day).toEqual(await deliveries(driver, dueDay));
      expect(day).toMatchObject({
        date: dueDay,
        orderCount: 8,
        deliveredCount: 0,
        totalTtc: '22848.00',
      });
      expect(day.groups.every((g) => !g.undated)).toBe(true);
      expect(day.groups.map((g) => [g.preVendeur, g.orderCount, g.totalTtc])).toEqual([
        [{ id: first.id, fullName: 'Ali Un' }, 6, '17136.00'],
        [{ id: second.id, fullName: 'Zoubir Deux' }, 1, '2856.00'],
        [null, 1, '2856.00'],
      ]);
      // Round of that Thursday: a, added, b, then c of the second route (a once). The
      // two that were not on it come after, by confirmation time.
      expect(day.groups[0]!.orders.map((o) => [o.id, o.position])).toEqual([
        [ids['a'], 1],
        [ids['added'], 2],
        [ids['b'], 3],
        [ids['c'], 4],
        [ids['off'], null],
        [ids['removed'], null],
      ]);
      expect(day.groups[1]!.orders.map((o) => [o.id, o.position])).toEqual([[ids['z'], 1]]);
      expect(day.groups[2]!.orders.map((o) => [o.id, o.position])).toEqual([[ids['seller'], null]]);
      // A pré-vendeur's order names him too.
      expect(day.groups[1]!.orders[0]!.seller).toEqual({ id: second.id, fullName: 'Zoubir Deux' });
      expect(day.groups[0]!.orders[0]).toMatchObject({
        status: 'CONFIRMED',
        totalHt: '2400.00',
        totalTva: '456.00',
        totalTtc: '2856.00',
        lineCount: 1,
        deliveryVehicle: { id: van.id },
        sale: null,
        deliveredAt: null,
      });
    });

    /** A pré-vendeur of his own, linked to the truck of a livreur of his own. */
    const crew = async () => {
      const man = await member(d, 'LIVREUR', supA.id);
      const pre = await member(d, 'PREVENDEUR', supA.id);
      const lorry = await truck(man.id);
      await link(d, pre.id, lorry.id).expect(200);
      return { man, pre };
    };
    const clientIds = async (count: number) => {
      const made: string[] = [];
      for (let i = 0; i < count; i++) made.push((await client()).id);
      return made;
    };
    /** A draft taken on one day, confirmed by the supervisor on the same or a later one. */
    const takeThenConfirm = async (
      pre: Member,
      clientId: string,
      takenAt: [day: string, minute: number],
      confirmedAt: [day: string, minute: number],
      // A typed delivery date (kept when after the next working day).
      deliveryOn?: string,
    ) => {
      clock.set(...takenAt);
      const { id } = await draft(pre, clientId, deliveryOn ? { requestedDate: deliveryOn } : {});
      await takenOn(id, ...takenAt);
      clock.set(...confirmedAt);
      await confirm(supA, id);
      return id;
    };
    const ranked = (day: MeDeliveriesDto) =>
      day.groups.flatMap((g) => g.orders.map((o) => [o.id, o.position]));

    it('follows the round of the day the commande was taken: its confirmation day, else its creation day (owner decision, 40e)', async () => {
      const wednesday = addDays(WEDNESDAY, 49);
      const thursday = addDays(wednesday, 1);
      const { man, pre } = await crew();
      const [x, y, z] = await clientIds(3);
      await route(pre.id, 'Mercredi', [x!, y!, z!], [weekdayOf(wednesday)]);
      await route(pre.id, 'Jeudi', [z!, y!, x!], [weekdayOf(thursday)]);
      // Drafts made on Wednesday in another order than both rounds, confirmed on Thursday:
      // they were taken on Thursday, so Thursday's round ranks them.
      const made: Record<string, string> = {};
      for (const [minute, clientId] of [y!, z!, x!].entries()) {
        made[clientId] = await takeThenConfirm(
          pre,
          clientId,
          [wednesday, minute],
          [thursday, minute],
          addDays(wednesday, 3),
        );
      }
      const day = await deliveries(man, addDays(wednesday, 3));
      expect(ranked(day)).toEqual([
        [made[z!], 1],
        [made[y!], 2],
        [made[x!], 3],
      ]);
    });

    it('never interleaves the rounds of two days: by day taken, then by rank', async () => {
      const wednesday = addDays(WEDNESDAY, 56);
      const thursday = addDays(wednesday, 1);
      const { man, pre } = await crew();
      const [x, y, p, q, offFirst, offLast] = await clientIds(6);
      await route(pre.id, 'Mercredi', [x!, y!], [weekdayOf(wednesday)]);
      await route(pre.id, 'Jeudi', [p!, q!], [weekdayOf(thursday)]);
      // Each one confirmed on the day it is taken (the day taken is the confirmation day).
      const take = (clientId: string, day: string, minute: number, confirmMinute: number) =>
        takeThenConfirm(pre, clientId, [day, minute], [day, confirmMinute], addDays(wednesday, 3));
      // The two off both rounds come after the ranked ones, by confirmation time.
      const early = await take(offFirst!, thursday, 1, 10);
      const q1 = await take(q!, thursday, 2, 11);
      const y1 = await take(y!, wednesday, 3, 12);
      const p1 = await take(p!, thursday, 4, 13);
      const x1 = await take(x!, wednesday, 5, 14);
      const last = await take(offLast!, wednesday, 6, 15);
      const day = await deliveries(man, addDays(wednesday, 3));
      expect(ranked(day)).toEqual([
        [x1, 1],
        [y1, 2],
        [p1, 1],
        [q1, 2],
        [last, null],
        [early, null],
      ]);
    });

    it('ranks against a route archived after the day, not one archived before it', async () => {
      const wednesday = addDays(WEDNESDAY, 63);
      const thursday = addDays(wednesday, 1);
      const { man, pre } = await crew();
      const [x, y, z] = await clientIds(3);
      const days = [weekdayOf(thursday)];
      const gone = await route(pre.id, 'A ancienne', [z!, x!, y!], days);
      const kept = await route(pre.id, 'B tournée', [x!, y!, z!], days);
      /** Archived as the office does it, then dated on the test's day. */
      const archivedOn = async (routeId: string, day: string) => {
        await t
          .http()
          .delete(`/routes/${routeId}`)
          .set(...bearer(d.auth.accessToken))
          .expect(204);
        const at = new Date(`${day}T09:00:00.000Z`);
        await tamper(t)`UPDATE routes SET "deletedAt" = ${at} WHERE id = ${routeId}::uuid`;
      };
      const made: Record<string, string> = {};
      for (const [minute, clientId] of [z!, y!, x!].entries()) {
        made[clientId] = await takeThenConfirm(
          pre,
          clientId,
          [thursday, minute],
          [thursday, 10 + minute],
        );
      }
      // The first was already archived on Wednesday, the second goes on Friday.
      await archivedOn(gone, wednesday);
      await archivedOn(kept, addDays(thursday, 1));
      const day = await deliveries(man, addDays(thursday, 2));
      expect(ranked(day)).toEqual([
        [made[x!], 1],
        [made[y!], 2],
        [made[z!], 3],
      ]);
    });

    it('reads one date at a time', async () => {
      expect(orderIds(await deliveries(driver, addDays(dueDay, 1)))).toEqual([ids['late']]);
      expect(await deliveries(driver, addDays(dueDay, 5))).toMatchObject({
        orderCount: 0,
        totalTtc: '0.00',
        groups: [],
      });
      await as(driver).get('/me/deliveries?date=2026-02-30').expect(400);
    });

    it('follows the truck to its new driver, keeps what was delivered, drops the cancelled', async () => {
      await as(d).post(`/orders/${ids['z']}/cancel`, { reason: 'Client fermé' }).expect(200);
      const order = await orderOf(ids['a']!);
      await as(driver)
        .post(`/orders/${order.id}/deliver`, {
          lines: [{ orderLineId: order.lines[0]!.id, qty: '1' }],
        })
        .expect(200);
      const mine = await deliveries(driver, dueDay);
      expect(mine).toMatchObject({ orderCount: 7, deliveredCount: 1 });
      expect(orderIds(mine)).not.toContain(ids['z']);

      await drive(van.id, next.id);
      // The new driver: every commande still waiting on the truck. The old one: the one
      // he delivered, and the one put on him in person.
      const theirs = await deliveries(next, dueDay);
      expect(orderIds(theirs).sort()).toEqual(
        [ids['added'], ids['b'], ids['c'], ids['off'], ids['removed']].sort(),
      );
      expect(orderIds(await deliveries(driver, dueDay)).sort()).toEqual(
        [ids['a'], ids['seller']].sort(),
      );
      await drive(van.id, driver.id);
      expect((await deliveries(next, dueDay)).orderCount).toBe(0);
    });

    it('adds today, apart and last, the commandes without a date he delivers', async () => {
      const man = await member(d, 'LIVREUR', supA.id);
      const hisTruck = await truck(man.id);
      const today = addDays(THURSDAY, 21);
      clock.set(today, 1);
      const dated = await confirmed(sellerA, undefined, { requestedDate: today });
      clock.set(today, 2);
      const onHim = await confirmed(sellerA);
      clock.set(today, 3);
      const onTruck = await confirmed(sellerA);
      clock.set(today, 4);
      const done = await confirmed(sellerA);
      const draftOnly = await draft(sellerA, (await client()).id);
      const assign = (id: string, body: object) =>
        as(d).patch(`/orders/${id}/livreur`, body).expect(200);
      await assign(dated.id, { livreurId: man.id });
      await assign(onHim.id, { livreurId: man.id });
      await assign(onTruck.id, { deliveryVehicleId: hisTruck.id });
      await assign(done.id, { livreurId: man.id });
      expect(onHim.requestedDate).toBeNull();

      const day = await deliveries(man);
      expect(day).toEqual(await deliveries(man, today));
      expect(day).toMatchObject({ orderCount: 4, totalTtc: '11424.00' });
      expect(day.groups.map((g) => [g.preVendeur, g.undated, g.orderCount, g.totalTtc])).toEqual([
        [null, false, 1, '2856.00'],
        [null, true, 3, '8568.00'],
      ]);
      expect(day.groups[1]!.orders.map((o) => [o.id, o.position])).toEqual([
        [onHim.id, null],
        [onTruck.id, null],
        [done.id, null],
      ]);
      expect(orderIds(day)).not.toContain(draftOnly.id);
      // Another day has its own commandes only; another livreur has none of these.
      for (const date of [addDays(today, -1), addDays(today, 1)]) {
        expect((await deliveries(man, date)).orderCount).toBe(0);
      }
      expect(orderIds(await deliveries(livB))).not.toContain(onHim.id);
      // Still there the next day until it is delivered; delivered, it is on no day.
      const order = await orderOf(done.id);
      await as(man)
        .post(`/orders/${order.id}/deliver`, {
          lines: [{ orderLineId: order.lines[0]!.id, qty: '1' }],
        })
        .expect(200);
      clock.set(addDays(today, 1), 1);
      const nextDay = await deliveries(man);
      expect(nextDay.groups.map((g) => [g.late, g.undated, g.orders.map((o) => o.id)])).toEqual([
        // The one dated yesterday was never delivered.
        [true, false, [dated.id]],
        [false, true, [onHim.id, onTruck.id]],
      ]);
    });

    it('shows first on today, oldest date first, what was not delivered on its date', async () => {
      const man = await member(d, 'LIVREUR', supA.id);
      const colleague = await member(d, 'LIVREUR', supA.id);
      const hisTruck = await truck(man.id);
      const today = addDays(THURSDAY, 35);
      const yesterday = addDays(today, -1);
      const older = addDays(today, -4);
      const assign = (id: string, body: object) =>
        as(d).patch(`/orders/${id}/livreur`, body).expect(200);
      const take = async (minute: number, requestedDate: string | null, body: object) => {
        clock.set(older, minute);
        const order = await confirmed(sellerA, undefined, { requestedDate });
        await assign(order.id, body);
        return order;
      };
      // Confirmed in another order than their dates.
      const late1 = await take(1, yesterday, { livreurId: man.id });
      const late2 = await take(2, older, { deliveryVehicleId: hisTruck.id });
      const late3 = await take(3, yesterday, { livreurId: man.id });
      const onTime = await take(4, today, { livreurId: man.id });
      const later = await take(5, addDays(today, 1), { livreurId: man.id });
      const noDate = await take(6, null, { livreurId: man.id });
      const gone = await take(7, yesterday, { livreurId: man.id });
      const theirs = await take(8, yesterday, { livreurId: colleague.id });
      await as(d).post(`/orders/${gone.id}/cancel`, { reason: 'Client fermé' }).expect(200);

      clock.set(today, 1);
      const day = await deliveries(man);
      expect(day).toEqual(await deliveries(man, today));
      expect(day).toMatchObject({ orderCount: 5, deliveredCount: 0, totalTtc: '14280.00' });
      expect(day.groups.map((g) => [g.preVendeur, g.late, g.undated, g.orderCount])).toEqual([
        [null, true, false, 3],
        [null, false, false, 1],
        [null, false, true, 1],
      ]);
      expect(day.groups[0]!.totalTtc).toBe('8568.00');
      expect(day.groups[0]!.orders.map((o) => [o.id, o.requestedDate, o.position])).toEqual([
        [late2.id, older, null],
        [late1.id, yesterday, null],
        [late3.id, yesterday, null],
      ]);
      // Who took each one, on every group.
      const taker = { id: sellerA.id, fullName: sellerA.fullName };
      expect(day.groups.flatMap((g) => g.orders.map((o) => o.seller))).toEqual(
        Array(5).fill(taker),
      );
      expect(day.groups.slice(1).map((g) => g.orders.map((o) => [o.id, o.requestedDate]))).toEqual([
        [[onTime.id, today]],
        [[noDate.id, null]],
      ]);
      expect(orderIds(day)).not.toContain(later.id);
      // Another livreur has his own late commande only.
      expect(orderIds(await deliveries(colleague))).toEqual([theirs.id]);
      expect(orderIds(await deliveries(livB))).not.toContain(theirs.id);

      // Its own date keeps it, not as late; no other date has a late group.
      const before = await deliveries(man, yesterday);
      expect(before.groups.map((g) => [g.late, g.orders.map((o) => o.id)])).toEqual([
        [false, [late1.id, late3.id]],
      ]);
      const after = await deliveries(man, addDays(today, 1));
      expect(after.groups.map((g) => [g.late, g.orders.map((o) => o.id)])).toEqual([
        [false, [later.id]],
      ]);

      const order = await orderOf(late2.id);
      await as(man)
        .post(`/orders/${order.id}/deliver`, {
          lines: [{ orderLineId: order.lines[0]!.id, qty: '1' }],
        })
        .expect(200);
      const left = await deliveries(man);
      expect(left.groups[0]).toMatchObject({ late: true, orderCount: 2 });
      expect(orderIds(left)).not.toContain(late2.id);
      // Delivered, it stays on its own date.
      expect(
        (await deliveries(man, older)).groups.map((g) => [g.late, g.orders.map((o) => o.status)]),
      ).toEqual([[false, ['DELIVERED']]]);
    });

    it('is for those who deliver, and only their own', async () => {
      for (const who of [first, preA, d, manager, supA, chef, storekeeper]) {
        const res = await as(who).get(`/me/deliveries?date=${dueDay}`).expect(403);
        expect(errorOf(res).code).toBe(ErrorCode.FORBIDDEN);
      }
      // A seller delivers only what is put on him or on his truck.
      expect((await deliveries(sellerA, dueDay)).orderCount).toBe(0);
      expect((await deliveries(livB, dueDay)).orderCount).toBe(0);
      const foreign = await member(other, 'LIVREUR');
      expect((await deliveries(foreign, dueDay)).orderCount).toBe(0);
    });
  });
});
