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
  type LinkedVehicleRef,
  type MeDeliveriesDto,
  type OrderDto,
  type OrderPage,
  type ProductDto,
  type Role,
  type RouteDto,
  type StatsVisitsDto,
  type TourneeReportDto,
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

/** A clock the test sets to an exact instant; the real time until then. */
class SetClock extends ClockService {
  private at: Date | null = null;

  override now(): Date {
    return this.at ?? new Date();
  }

  /** An exact UTC instant. */
  utc(instant: string): void {
    this.at = new Date(instant);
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
const REAL = algiersDay();
/** A Wednesday some weeks ahead: what the database stamps is older than it. */
const wednesdayIn = (weeks: number) => addDays(REAL, weeks * 7 + ((3 - weekdayOf(REAL) + 7) % 7));

describe('pré-vente QA (phase 40d, independent)', () => {
  let t: TestApp;
  let clock: SetClock;
  let d: RegisteredTenant;
  let other: RegisteredTenant;
  let cat: TenantCatalog;
  let item: { id: string; carton: string };
  let manager: Member;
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

  const as = (who: Who) => {
    const auth = () => bearer(who.auth.accessToken);
    return {
      get: (url: string) =>
        t
          .http()
          .get(url)
          .set(...auth()),
      post: (url: string, body: object = {}, key: string | null = randomUUID()) => {
        const req = t
          .http()
          .post(url)
          .set(...auth());
        if (key) void req.set('Idempotency-Key', key);
        return req.send(body);
      },
      put: (url: string, body: object) =>
        t
          .http()
          .put(url)
          .set(...auth())
          .send(body),
      patch: (url: string, body: object) =>
        t
          .http()
          .patch(url)
          .set(...auth())
          .send(body),
      del: (url: string) =>
        t
          .http()
          .delete(url)
          .set(...auth()),
    };
  };

  const member = async (
    who: RegisteredTenant,
    role: Role,
    managerId?: string,
    fullName?: string,
  ): Promise<Member> => {
    const email = uniqueEmail(`qa-${role.toLowerCase().replace('_', '-')}`);
    const n = ++seq;
    const user = await asTenant(who.tenantId, async () => {
      const made = await t.prisma.db.user.create({
        data: {
          tenantId: who.tenantId,
          email,
          passwordHash: await argon2.hash('Password123!'),
          fullName: fullName ?? `QA ${role} ${n}`,
          role,
          ...(managerId ? { managerId } : {}),
        },
      });
      return made;
    });
    await grantAllWarehouses(t, user.id);
    const login = await t
      .http()
      .post('/auth/login')
      .set('X-Forwarded-For', `10.77.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, fullName: user.fullName, auth: login.body as AuthResponse };
  };

  const truck = async (driverId?: string, who: RegisteredTenant = d): Promise<WarehouseDto> => {
    const v = (
      await as(who)
        .post('/warehouses', { name: `QA camion ${++seq}`, type: 'VEHICLE' }, null)
        .expect(201)
    ).body as WarehouseDto;
    if (driverId) await drive(v.id, driverId, who);
    return v;
  };
  const drive = (vehicleId: string, userId: string | null, who: Who = d) =>
    as(who).post(`/warehouses/${vehicleId}/driver`, { userId }).expect(200);

  /** A livreur with his own truck, and a pré-vendeur linked to it, all of team A. */
  const crew = async () => {
    const man = await member(d, 'LIVREUR', supA.id);
    const pre = await member(d, 'PREVENDEUR', supA.id);
    const lorry = await truck(man.id);
    await link(d, pre.id, lorry.id).expect(200);
    return { man, pre, lorry };
  };

  const client = async (who: RegisteredTenant = d): Promise<ClientDto> => {
    const n = ++seq;
    return (
      await as(who)
        .post('/clients', { code: `QA${n}`, name: `Client QA ${n}`, phone: null }, null)
        .expect(201)
    ).body as ClientDto;
  };
  const clientIds = async (count: number) => {
    const made: string[] = [];
    for (let i = 0; i < count; i++) made.push((await client()).id);
    return made;
  };

  const draft = async (by: Who, clientId?: string, body: object = {}): Promise<OrderDto> =>
    (
      await as(by)
        .post('/orders', {
          clientId: clientId ?? (await client()).id,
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
    confirm(by, (await draft(by, clientId, body)).id);

  const orderOf = async (id: string) =>
    (await as(d).get(`/orders/${id}`).expect(200)).body as OrderDto;

  const deliver = async (by: Who, id: string) => {
    const order = await orderOf(id);
    return as(by).post(`/orders/${id}/deliver`, {
      lines: [{ orderLineId: order.lines[0]!.id, qty: '1' }],
    });
  };

  const assign = (id: string, body: object, by: Who = d) =>
    as(by).patch(`/orders/${id}/livreur`, body);

  const link = (by: Who, userId: string, vehicleId: string | null) =>
    as(by).put(`/users/${userId}/linked-vehicle`, { vehicleId });

  const toAssignIds = async (by: Who, extra = ''): Promise<string[]> => {
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const page = (
        await as(by)
          .get(`/orders?toAssign=true&limit=100${extra}${cursor ? `&cursor=${cursor}` : ''}`)
          .expect(200)
      ).body as OrderPage;
      ids.push(...page.items.map((o) => o.id));
      cursor = page.nextCursor;
    } while (cursor);
    return ids.sort();
  };

  const todoCount = async (by: Who) =>
    ((await as(by).get('/dashboard/todo').expect(200)).body as DashboardTodoDto).items.find(
      (i) => i.type === 'ORDER_TO_ASSIGN',
    )?.count ?? 0;

  const deliveries = async (by: Who, date?: string) =>
    (
      await as(by)
        .get(`/me/deliveries${date ? `?date=${date}` : ''}`)
        .expect(200)
    ).body as MeDeliveriesDto;
  const orderIds = (day: MeDeliveriesDto) => day.groups.flatMap((g) => g.orders.map((o) => o.id));
  const ranked = (day: MeDeliveriesDto) =>
    day.groups.flatMap((g) => g.orders.map((o) => [o.id, o.position]));

  const takenAt = (orderId: string, instant: string) =>
    tamper(t)`UPDATE orders SET "createdAt" = ${new Date(instant)} WHERE id = ${orderId}::uuid`;

  const auditOf = (entityId: string) =>
    asTenant(d.tenantId, async () => {
      const rows = await t.prisma.db.auditLog.findMany({
        where: { entityId },
        select: { action: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      return rows.map((r) => r.action);
    });

  const route = async (
    sellerId: string,
    name: string,
    stops: string[],
    weekdays: number[],
  ): Promise<string> => {
    const made = (await as(d).post('/routes', { name, sellerId, weekdays }, null).expect(201))
      .body as RouteDto;
    await as(d).put(`/routes/${made.id}/stops`, { clientIds: stops }).expect(200);
    return made.id;
  };

  const bcNumber = (n: string | null) => Number(n!.split('-')[2]);

  beforeAll(async () => {
    clock = new SetClock();
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'QA Prévente', { activity: Activity.DISTRIBUTEUR });
    other = await registerTenant(t, 'QA Autre', { activity: Activity.DISTRIBUTEUR });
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
          reference: `QA-${Date.now()}`,
          designation: 'Article QA',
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
        lines: [{ productId: item.id, unitId: piece, qty: '24000', unitCost: '80' }],
      })
      .expect(201);

    manager = await member(d, 'MANAGER');
    chef = await member(d, 'AREA_MANAGER');
    chefB = await member(d, 'AREA_MANAGER');
    supA = await member(d, 'SUPERVISOR', chef.id);
    supB = await member(d, 'SUPERVISOR', chefB.id);
    preA = await member(d, 'PREVENDEUR', supA.id);
    preB = await member(d, 'PREVENDEUR', supB.id);
    sellerA = await member(d, 'SELLER', supA.id);
    livA = await member(d, 'LIVREUR', supA.id);
    livB = await member(d, 'LIVREUR', supB.id);
    truckA = await truck(livA.id);
    truckB = await truck(livB.id);
    await link(d, preA.id, truckA.id).expect(200);
    await link(d, preB.id, truckB.id).expect(200);
  }, 120_000);
  afterAll(() => t.close());
  afterEach(() => clock.reset());

  // ------------------------------------------------------------------ 1. time

  describe('1. the delivery date, by the Algiers clock', () => {
    const wed = wednesdayIn(3);
    const [thu, fri, sat, sun, mon] = [1, 2, 3, 4, 5].map((n) => addDays(wed, n)) as [
      string,
      string,
      string,
      string,
      string,
    ];

    it.each([
      ['23:30 Thursday in Algiers', `${thu}T22:30:00.000Z`, sat],
      ['00:10 Friday in Algiers, still Thursday in UTC', `${thu}T23:10:00.000Z`, sat],
      // The two below are wrong when the UTC day is used.
      ['00:10 Thursday in Algiers, still Wednesday in UTC', `${wed}T23:10:00.000Z`, sat],
      ['00:10 Sunday in Algiers, still Saturday in UTC', `${sat}T23:10:00.000Z`, mon],
      ['Saturday', `${sat}T09:00:00.000Z`, sun],
    ])('confirmed at %s', async (_label, instant, due) => {
      clock.utc(instant);
      expect((await confirmed(preA)).requestedDate).toBe(due);
    });

    it('crosses the year: 31 December gives the next working day', async () => {
      // 31 December 2026 is a Thursday, so 1 January 2027 is off.
      clock.set('2026-12-31');
      expect((await confirmed(preA)).requestedDate).toBe('2027-01-02');
      expect(
        (await confirmed(preA, undefined, { requestedDate: '2027-01-01' })).requestedDate,
      ).toBe('2027-01-02');
    });

    it('keeps a later typed working day, moves a typed Friday, replaces a past date', async () => {
      clock.set(wed);
      const due = async (requestedDate: string) =>
        (await confirmed(preA, undefined, { requestedDate })).requestedDate;
      expect(await due(sun)).toBe(sun);
      expect(await due(sat)).toBe(sat);
      expect(await due(fri)).toBe(sat);
      expect(await due(addDays(fri, 7))).toBe(addDays(sat, 7));
      expect(await due(wed)).toBe(thu);
      expect(await due(addDays(wed, -30))).toBe(thu);
    });

    it("leaves another seller's typed Friday as it is", async () => {
      clock.set(wed);
      const order = await confirmed(sellerA, undefined, { requestedDate: fri });
      expect(order).toMatchObject({ requestedDate: fri, deliveryVehicle: null, livreur: null });
    });

    it('lets the livreur hand over on a Friday a commande due on Saturday', async () => {
      clock.set(thu);
      const order = await confirmed(preA);
      clock.set(fri);
      expect((await deliver(livA, order.id)).status).toBe(200);
    });
  });

  // ------------------------------------------------------------------ 2. replay, races

  describe('2. idempotency and races', () => {
    it('answers a replay with the same body and writes nothing', async () => {
      const { pre, lorry } = await crew();
      const order = await draft(pre);
      const key = randomUUID();
      const first = await confirm(pre, order.id, key);
      const audit = await auditOf(order.id);
      const number = bcNumber(first.number);
      await link(d, pre.id, truckA.id).expect(200);
      clock.set(addDays(REAL, 20));
      const again = await as(pre).post(`/orders/${order.id}/confirm`, {}, key).expect(200);
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(again.body).toEqual(first);
      expect(await auditOf(order.id)).toEqual(audit);
      expect((await orderOf(order.id)).version).toBe(first.version);
      expect((await orderOf(order.id)).deliveryVehicle?.id).toBe(lorry.id);
      clock.reset();
      // No number was burnt by the replay.
      expect(bcNumber((await confirmed(pre)).number)).toBe(number + 1);
    });

    it('lets exactly one of two confirms with different keys win, with one BC number', async () => {
      for (let i = 0; i < 5; i++) {
        const before = bcNumber((await confirmed(preA)).number);
        const order = await draft(preA);
        const both = await Promise.all(
          [preA, supA].map((who) => as(who).post(`/orders/${order.id}/confirm`, {})),
        );
        expect(both.map((r) => r.status).filter((s) => s === 200)).toHaveLength(1);
        const loser = both.find((r) => r.status !== 200)!;
        expect(errorOf(loser).code).toBe(ErrorCode.ORDER_NOT_DRAFT);
        expect((await auditOf(order.id)).filter((a) => a === 'ORDER_CONFIRMED')).toHaveLength(1);
        expect(bcNumber((await orderOf(order.id)).number)).toBe(before + 1);
        expect(bcNumber((await confirmed(preA)).number)).toBe(before + 2);
      }
    });

    it('does the work once when the same key is sent twice at the same time', async () => {
      const order = await draft(preA);
      const key = randomUUID();
      const both = await Promise.all(
        [0, 1].map(() => as(preA).post(`/orders/${order.id}/confirm`, {}, key)),
      );
      expect(both.some((r) => r.status === 200)).toBe(true);
      for (const r of both.filter((x) => x.status !== 200)) {
        expect(errorOf(r).code).toBe(ErrorCode.IDEMPOTENCY_REQUEST_IN_PROGRESS);
      }
      expect((await auditOf(order.id)).filter((a) => a === 'ORDER_CONFIRMED')).toHaveLength(1);
    });

    it('never mixes the truck of one link with the driver of the other', async () => {
      const first = await crew();
      const second = await crew();
      const pairs = new Map([
        [first.lorry.id, first.man.id],
        [second.lorry.id, second.man.id],
      ]);
      for (let i = 0; i < 12; i++) {
        const target = i % 2 === 0 ? second.lorry.id : first.lorry.id;
        const order = await draft(first.pre);
        const [res, linked] = await Promise.all([
          as(first.pre).post(`/orders/${order.id}/confirm`, {}),
          link(d, first.pre.id, target),
        ]);
        expect([res.status, linked.status]).toEqual([200, 200]);
        const done = await orderOf(order.id);
        expect(done.livreur?.id).toBe(pairs.get(done.deliveryVehicle!.id));
      }
    });
  });

  // ------------------------------------------------------------------ 3. truck states

  describe('3. the state of the truck', () => {
    it('puts the commande on a truck without a driver, for whoever drives it later', async () => {
      const pre = await member(d, 'PREVENDEUR', supA.id);
      const empty = await truck();
      await link(d, pre.id, empty.id).expect(200);
      const order = await confirmed(pre);
      expect(order).toMatchObject({ livreur: null, deliveryVehicle: { id: empty.id } });
      const man = await member(d, 'LIVREUR', supA.id);
      expect(orderIds(await deliveries(man, order.requestedDate!))).toEqual([]);
      await drive(empty.id, man.id);
      expect(orderIds(await deliveries(man, order.requestedDate!))).toEqual([order.id]);
      expect((await deliver(man, order.id)).status).toBe(200);
    });

    it.each(['off', 'archived'] as const)(
      'does not put a commande on a truck %s through the API after the link',
      async (change) => {
        const { man, pre, lorry } = await crew();
        if (change === 'off') {
          await as(d).patch(`/warehouses/${lorry.id}`, { active: false }).expect(200);
        } else {
          await as(d).del(`/warehouses/${lorry.id}`).expect(204);
        }
        const order = await confirmed(pre);
        expect(order).toMatchObject({
          status: 'CONFIRMED',
          deliveryVehicle: null,
          livreur: null,
          toAssign: true,
        });
        expect(await toAssignIds(supA)).toContain(order.id);
        expect(orderIds(await deliveries(man, order.requestedDate!))).toEqual([]);
        const refused = await link(d, preA.id, lorry.id);
        expect([404, 422]).toContain(refused.status);
      },
    );

    it('moves waiting commandes to the new driver and keeps delivered ones', async () => {
      const { man, pre, lorry } = await crew();
      const waiting = await confirmed(pre);
      const done = await confirmed(pre);
      expect((await deliver(man, done.id)).status).toBe(200);
      const fresh = await member(d, 'LIVREUR', supA.id);
      await drive(lorry.id, fresh.id);
      const due = waiting.requestedDate!;
      expect(orderIds(await deliveries(fresh, due))).toEqual([waiting.id]);
      expect(orderIds(await deliveries(man, due))).toEqual([done.id]);
      await as(man).get(`/orders/${waiting.id}`).expect(404);
      expect((await deliver(man, waiting.id)).status).toBe(404);
    });

    it('moves a late commande to the new driver too', async () => {
      const { man, pre, lorry } = await crew();
      clock.set(wednesdayIn(4));
      const order = await confirmed(pre);
      const fresh = await member(d, 'LIVREUR', supA.id);
      await drive(lorry.id, fresh.id);
      clock.set(addDays(order.requestedDate!, 2));
      expect((await deliveries(fresh)).groups.map((g) => g.late)).toEqual([true]);
      expect(orderIds(await deliveries(man))).toEqual([]);
    });
  });

  // ------------------------------------------------------------------ 4. scope

  describe('4. who may do what, and the other company', () => {
    it('keeps every endpoint of 40d closed to the other company', async () => {
      const theirPre = await member(other, 'PREVENDEUR');
      const theirSup = await member(other, 'SUPERVISOR');
      const theirTruck = await truck(undefined, other);
      const mine = await draft(preA);
      const waiting = await confirmed(preA);
      for (const who of [other, theirSup]) {
        await as(who).get(`/orders/${waiting.id}`).expect(404);
        await as(who).post(`/orders/${mine.id}/confirm`, {}).expect(404);
        await assign(waiting.id, { deliveryVehicleId: theirTruck.id }, who).expect(404);
        await as(who).get(`/users/${preA.id}/linkable-vehicles`).expect(404);
        expect([403, 404]).toContain((await link(who, preA.id, theirTruck.id)).status);
        expect(await toAssignIds(who, `&sellerId=${preA.id}`)).toEqual([]);
      }
      // Their truck on my commande, my truck on their pré-vendeur and their forms.
      await assign(waiting.id, { deliveryVehicleId: theirTruck.id }).expect(404);
      await link(other, theirPre.id, truckA.id).expect(404);
      const email = uniqueEmail('qa-cross');
      await as(other)
        .post(
          '/users/invite',
          {
            fullName: 'Croisé',
            email,
            role: 'PREVENDEUR',
            linkedVehicleId: truckA.id,
            mode: 'PASSWORD',
            password: 'Password123!',
          },
          null,
        )
        .expect(404);
      await as(other)
        .put(`/users/${theirPre.id}`, {
          fullName: theirPre.fullName,
          email: theirPre.auth.user.email,
          role: 'PREVENDEUR',
          linkedVehicleId: truckA.id,
        })
        .expect(404);
      const leaked = await asTenant(other.tenantId, async () => {
        const count = await t.prisma.db.user.count({
          where: { OR: [{ email }, { linkedVehicleId: truckA.id }] },
        });
        return count;
      });
      expect(leaked).toBe(0);
      const theirDriver = await member(other, 'LIVREUR');
      expect((await deliveries(theirDriver, waiting.requestedDate!)).groups).toEqual([]);
      expect(await todoCount(other)).toBe(0);
    });

    it('keeps a supervisor of another team off the link, by all three doors', async () => {
      const spare = await truck();
      for (const who of [supA, chef]) {
        for (const res of [
          await link(who, preB.id, spare.id),
          await as(who).get(`/users/${preB.id}/linkable-vehicles`),
          await as(who).put(`/users/${preB.id}`, {
            fullName: preB.fullName,
            email: preB.auth.user.email,
            role: 'PREVENDEUR',
            linkedVehicleId: spare.id,
          }),
        ]) {
          expect(res.status).toBe(403);
          expect(errorOf(res).code).toBe(ErrorCode.FORBIDDEN);
        }
      }
    });

    it("refuses a lead another team's truck, with a driver of that team", async () => {
      for (const who of [supA, chef]) {
        const res = await link(who, preA.id, truckB.id);
        expect(res.status).toBe(403);
        expect(errorOf(res)).toMatchObject({
          code: ErrorCode.FORBIDDEN,
          details: { field: 'vehicleId' },
        });
      }
    });

    it('answers saving the same truck again as any other value, without its driver', async () => {
      const theirs = await crew();
      const pre = await member(d, 'PREVENDEUR', supA.id);
      const man = await member(d, 'LIVREUR', supB.id);
      const lorry = await truck(man.id);
      // The office linked a pré-vendeur of team A to a truck of team B.
      await link(d, pre.id, lorry.id).expect(200);
      for (const who of [supA, chef]) {
        const res = await link(who, pre.id, lorry.id);
        expect(res.status).toBe(403);
        expect(errorOf(res)).toMatchObject({
          code: ErrorCode.FORBIDDEN,
          details: { field: 'vehicleId' },
        });
        expect(JSON.stringify(res.body)).not.toContain(man.fullName);
        expect(JSON.stringify(res.body)).not.toContain(man.id);
      }
      // Who may link it saves it again as before; so does a lead with his own team's truck.
      await link(d, pre.id, lorry.id).expect(200);
      await link(supA, theirs.pre.id, theirs.lorry.id).expect(200);
      // Switched off afterwards: no longer a value anyone may save; clearing still is.
      await as(d).patch(`/warehouses/${lorry.id}`, { active: false }).expect(200);
      expect((await link(d, pre.id, lorry.id)).status).toBe(422);
      await link(d, pre.id, null).expect(200);
      await link(supA, pre.id, null).expect(200);
    });
  });

  // ------------------------------------------------------------------ 5. edges

  describe('5. the edges of the rule', () => {
    it('reads the role of the seller at the moment of the confirmation', async () => {
      const pre = await member(d, 'PREVENDEUR', supA.id);
      await link(d, pre.id, truckA.id).expect(200);
      const order = await draft(pre);
      // A stored truck on someone who is no longer a pré-vendeur gives nothing.
      await tamper(t)`UPDATE users SET role = 'SELLER' WHERE id = ${pre.id}::uuid`;
      expect(await confirm(supA, order.id)).toMatchObject({
        deliveryVehicle: null,
        livreur: null,
        requestedDate: null,
      });
    });

    it('à assigner is exactly what no truck and no livreur will deliver, team by team', async () => {
      // One of each kind, in both teams.
      const loneA = await member(d, 'PREVENDEUR', supA.id);
      const loneB = await member(d, 'PREVENDEUR', supB.id);
      const nobody = [await confirmed(loneA), await confirmed(loneB)];
      await draft(loneA);
      const cancelled = await confirmed(loneA);
      await as(d).post(`/orders/${cancelled.id}/cancel`, { reason: 'Essai QA' }).expect(200);
      const dead = await crew();
      const onDead = await confirmed(dead.pre);
      const gone = await confirmed(dead.pre);
      expect((await deliver(dead.man, gone.id)).status).toBe(200);
      await as(d).patch(`/warehouses/${dead.lorry.id}`, { active: false }).expect(200);

      const expected = async (teamOf?: string) => {
        const rows = await tamperRows(teamOf);
        return rows.sort();
      };
      /** The definition, written again here from the plan and the task, over the rows. */
      const tamperRows = (teamOf?: string) =>
        asTenant(d.tenantId, async () => {
          const rows = await t.prisma.db.order.findMany({
            where: {
              status: 'CONFIRMED',
              ...(teamOf ? { seller: { OR: [{ id: teamOf }, { managerId: teamOf }] } } : {}),
            },
            select: {
              id: true,
              livreurId: true,
              deliveryVehicle: { select: { active: true, deletedAt: true } },
            },
          });
          return rows
            .filter((o) =>
              o.deliveryVehicle
                ? !o.deliveryVehicle.active || o.deliveryVehicle.deletedAt !== null
                : o.livreurId === null,
            )
            .map((o) => o.id);
        });
      const check = async () => {
        for (const [who, team] of [
          [d, undefined],
          [manager, undefined],
          [supA, supA.id],
          [supB, supB.id],
        ] as const) {
          const want = await expected(team);
          expect(await toAssignIds(who)).toEqual(want);
          expect(await todoCount(who)).toBe(want.length);
        }
        // A chef de zone: his supervisor's team.
        expect(await toAssignIds(chef)).toEqual(await expected(supA.id));
        expect(await todoCount(chefB)).toBe((await expected(supB.id)).length);
      };
      await check();
      const list = await toAssignIds(d);
      expect(list).toEqual(expect.arrayContaining([nobody[0]!.id, nobody[1]!.id, onDead.id]));
      expect(list).not.toContain(gone.id);
      expect(list).not.toContain(cancelled.id);
      expect(await toAssignIds(d, '&status=DRAFT')).toEqual([]);
      expect(await toAssignIds(d, '&status=DELIVERED')).toEqual([]);

      // Switched on again: out of the list, the count and the page.
      await as(d).patch(`/warehouses/${dead.lorry.id}`, { active: true }).expect(200);
      await check();
      expect(await toAssignIds(d)).not.toContain(onDead.id);
      expect((await orderOf(onDead.id)).toAssign).toBe(false);
    });

    it('does not accept putting a commande on a truck that is switched off', async () => {
      const order = await confirmed(sellerA);
      const off = await truck();
      await as(d).patch(`/warehouses/${off.id}`, { active: false }).expect(200);
      const res = await assign(order.id, { deliveryVehicleId: off.id });
      expect(res.status).toBe(422);
    });

    it('answers a dead truck as the pré-vendeur link does, and a deactivated person too', async () => {
      const order = await confirmed(sellerA);
      const before = await orderOf(order.id);
      const off = await truck();
      await as(d).patch(`/warehouses/${off.id}`, { active: false }).expect(200);
      const archived = await truck();
      await as(d).del(`/warehouses/${archived.id}`).expect(204);
      const pre = await member(d, 'PREVENDEUR', supA.id);
      for (const dead of [off, archived]) {
        const linked = await link(d, pre.id, dead.id);
        for (const body of [
          { deliveryVehicleId: dead.id },
          { deliveryVehicleId: dead.id, livreurId: livA.id },
        ]) {
          const res = await assign(order.id, body);
          expect(res.status).toBe(linked.status);
          expect(errorOf(res).code).toBe(errorOf(linked).code);
        }
      }
      expect(errorOf(await assign(order.id, { deliveryVehicleId: off.id }))).toMatchObject({
        code: ErrorCode.WAREHOUSE_INVALID,
        details: { rule: 'inactive', field: 'deliveryVehicleId' },
      });
      const gone = await member(d, 'LIVREUR', supA.id);
      await as(d).post(`/users/${gone.id}/deactivate`).expect(200);
      const res = await assign(order.id, { livreurId: gone.id });
      expect(res.status).toBe(422);
      expect(errorOf(res).code).toBe(ErrorCode.SELLER_NOT_ALLOWED);
      // Nothing moved.
      expect(await orderOf(order.id)).toEqual(before);
      expect(await auditOf(order.id)).not.toContain('ORDER_LIVREUR_ASSIGNED');
    });
  });

  // ------------------------------------------------------------------ "never lost"

  describe('a confirmed commande is never lost', () => {
    /** Either someone who delivers sees it today (late or not), or it is à assigner. */
    const isSomewhere = async (id: string, livreurs: Member[]) => {
      if ((await toAssignIds(d)).includes(id)) return true;
      for (const who of livreurs) {
        const res = await as(who).get('/me/deliveries');
        if (res.status === 200 && orderIds(res.body as MeDeliveriesDto).includes(id)) return true;
      }
      return false;
    };

    it('when the livreur it was put on in person is deactivated', async () => {
      const man = await member(d, 'LIVREUR', supA.id);
      const order = await confirmed(sellerA);
      await assign(order.id, { livreurId: man.id }).expect(200);
      expect(await isSomewhere(order.id, [man])).toBe(true);
      await as(d).post(`/users/${man.id}/deactivate`).expect(200);
      expect(await isSomewhere(order.id, [])).toBe(true);
    });

    it('when the livreur it was put on in person gets a role that does not deliver', async () => {
      const man = await member(d, 'LIVREUR', supA.id);
      const order = await confirmed(sellerA);
      await assign(order.id, { livreurId: man.id }).expect(200);
      const before = await todoCount(d);
      const become = (role: Role) =>
        as(d)
          .put(`/users/${man.id}`, { fullName: man.fullName, email: man.auth.user.email, role })
          .expect(200);
      const expectWaiting = async (waiting: boolean) => {
        expect((await toAssignIds(d)).includes(order.id)).toBe(waiting);
        expect((await orderOf(order.id)).toAssign).toBe(waiting);
        expect(await todoCount(d)).toBe(before + (waiting ? 1 : 0));
      };
      // A vendeur delivers too: nothing to assign.
      await become('SELLER');
      await expectWaiting(false);
      await become('STOREKEEPER');
      await expectWaiting(true);
      await become('LIVREUR');
      await expectWaiting(false);
      // Deactivated, then back: the list, the count and the page follow.
      await as(d).post(`/users/${man.id}/deactivate`).expect(200);
      await expectWaiting(true);
      await as(d).post(`/users/${man.id}/reactivate`).expect(200);
      await expectWaiting(false);
    });

    it('when its truck goes to a livreur who works only in another dépôt', async () => {
      const { man, pre } = await crew();
      const order = await confirmed(pre);
      const due = order.requestedDate!;
      expect(orderIds(await deliveries(man, due))).toContain(order.id);
      // The office leaves him one other dépôt only; he keeps his truck.
      const annex = (
        await as(d)
          .post('/warehouses', { name: `QA annexe ${++seq}`, type: 'SECONDARY' }, null)
          .expect(201)
      ).body as WarehouseDto;
      await as(d)
        .put(`/users/${man.id}/access`, { access: [{ warehouseId: annex.id, level: 'OPERATE' }] })
        .expect(200);
      const seen = orderIds(await deliveries(man, due)).includes(order.id);
      const waiting = (await toAssignIds(d)).includes(order.id);
      expect({ seen, waiting }).not.toEqual({ seen: false, waiting: false });
    });
  });

  describe('what he delivers, whatever his dépôt access', () => {
    /** The office leaves him one new dépôt only. */
    const onlyAnnex = async (userId: string) => {
      const annex = (
        await as(d)
          .post('/warehouses', { name: `QA annexe ${++seq}`, type: 'SECONDARY' }, null)
          .expect(201)
      ).body as WarehouseDto;
      await as(d)
        .put(`/users/${userId}/access`, { access: [{ warehouseId: annex.id, level: 'OPERATE' }] })
        .expect(200);
      return annex;
    };
    const mainId = async () =>
      ((await as(d).get('/warehouses').expect(200)).body as WarehouseDto[]).find(
        (w) => w.type === 'MAIN',
      )!.id;
    const listed = async (by: Who) =>
      ((await as(by).get('/orders?limit=100').expect(200)).body as OrderPage).items.map(
        (o) => o.id,
      );
    const setScope = (livreurScope: string) =>
      as(d).patch('/tenant/settings', { livreurScope }).expect(200);
    const saleDepot = (orderId: string) =>
      asTenant(d.tenantId, async () => {
        const o = await t.prisma.db.order.findUniqueOrThrow({
          where: { id: orderId },
          select: { sale: { select: { warehouseId: true } } },
        });
        return o.sale?.warehouseId;
      });

    /** Sees it, opens it and its client, delivers it, and still has it afterwards. */
    const wholeFlow = async (man: Member, order: OrderDto, from: string) => {
      expect(orderIds(await deliveries(man, order.requestedDate ?? undefined))).toContain(order.id);
      expect(await listed(man)).toContain(order.id);
      await as(man).get(`/orders/${order.id}`).expect(200);
      await setScope('OWN_DELIVERIES');
      try {
        await as(man).get(`/clients/${order.client.id}`).expect(200);
      } finally {
        await setScope('ALL_CLIENTS');
      }
      const res = await deliver(man, order.id);
      expect(res.body).toMatchObject({ order: { status: 'DELIVERED' } });
      expect(await saleDepot(order.id)).toBe(from);
      await as(man).get(`/orders/${order.id}`).expect(200);
    };

    it('on his truck: he opens it, opens its client and delivers it from the truck', async () => {
      const { man, pre, lorry } = await crew();
      const order = await confirmed(pre, undefined, { warehouseId: await mainId() });
      await onlyAnnex(man.id);
      await wholeFlow(man, order, lorry.id);
    });

    it('put on him in person: the same, from the dépôt the commande names', async () => {
      const main = await mainId();
      const man = await member(d, 'LIVREUR', supA.id);
      const order = await confirmed(sellerA, undefined, { warehouseId: main });
      await assign(order.id, { livreurId: man.id }).expect(200);
      await onlyAnnex(man.id);
      await wholeFlow(man, order, main);
    });

    it('put on him without any dépôt: delivered from the dépôt principal', async () => {
      const man = await member(d, 'LIVREUR', supA.id);
      const order = await confirmed(sellerA);
      await tamper(t)`UPDATE orders SET "warehouseId" = NULL WHERE id = ${order.id}::uuid`;
      await assign(order.id, { livreurId: man.id }).expect(200);
      await onlyAnnex(man.id);
      await wholeFlow(man, order, await mainId());
    });

    it('opens nothing more: not to browse, cancel, sell, or for anyone else', async () => {
      const main = await mainId();
      const man = await member(d, 'SELLER', supA.id);
      const own = await confirmed(man, undefined, { warehouseId: main });
      const given = await confirmed(sellerA, undefined, { warehouseId: main });
      await assign(given.id, { livreurId: man.id }).expect(200);
      await onlyAnnex(man.id);
      // His own commande of the other dépôt, which he does not deliver, stays hidden.
      expect(await listed(man)).toContain(given.id);
      expect(await listed(man)).not.toContain(own.id);
      await as(man).get(`/orders/${own.id}`).expect(404);
      // What he delivers he opens and delivers; he does not cancel it from there.
      const cancel = await as(man).post(`/orders/${given.id}/cancel`, { reason: 'Essai QA' });
      expect(cancel.status).toBe(404);
      expect(errorOf(cancel).code).toBe(ErrorCode.ORDER_NOT_FOUND);
      // A livreur who does not deliver it sees nothing of it.
      const stranger = await member(d, 'LIVREUR', supA.id);
      await onlyAnnex(stranger.id);
      await as(stranger).get(`/orders/${given.id}`).expect(404);
      expect((await deliver(stranger, given.id)).status).toBe(404);
      // Another company: not there, even for the man named on it.
      const lines = [{ orderLineId: given.lines[0]!.id, qty: '1' }];
      await as(other).get(`/orders/${given.id}`).expect(404);
      await as(other).post(`/orders/${given.id}/deliver`, { lines }).expect(404);
      expect((await deliver(man, given.id)).status).toBe(200);
      // The dépôt was open for that delivery only: no sale of his own leaves from it.
      const sale = await as(man).post('/sales', {
        type: 'BL',
        clientId: given.client.id,
        documentDate: algiersDay(),
        warehouseId: main,
        lines: [{ productId: item.id, unitId: item.carton, qty: '1' }],
      });
      expect(errorOf(sale).code).toBe(ErrorCode.WAREHOUSE_NOT_FOUND);
    });
  });

  // ------------------------------------------------------------------ 6, 8, 11

  describe('6. and 8. the round of the day the commande was taken', () => {
    /** Wednesday x, y; Thursday y, x. */
    const setup = async (weeks: number) => {
      const wed = wednesdayIn(weeks);
      const thu = addDays(wed, 1);
      const { man, pre } = await crew();
      const [x, y] = (await clientIds(2)) as [string, string];
      await route(pre.id, 'Mercredi', [x, y], [weekdayOf(wed)]);
      await route(pre.id, 'Jeudi', [y, x], [weekdayOf(thu)]);
      const take = async (clientId: string, instant: string) => {
        clock.utc(instant);
        // Delivered on the Saturday the test reads, whatever day it is confirmed.
        const order = await draft(pre, clientId, { requestedDate: addDays(wed, 3) });
        await takenAt(order.id, instant);
        // Confirmed at that instant: the day taken is the confirmation day, else the
        // creation day (owner decision, 40e).
        await confirm(supA, order.id);
        return order.id;
      };
      return { wed, thu, man, pre, x, y, take };
    };

    it('takes 23:30 in Algiers (22:30 UTC) as that day', async () => {
      const s = await setup(11);
      const y = await s.take(s.y, `${s.wed}T22:30:00.000Z`);
      const x = await s.take(s.x, `${s.wed}T22:31:00.000Z`);
      expect(ranked(await deliveries(s.man, addDays(s.wed, 3)))).toEqual([
        [x, 1],
        [y, 2],
      ]);
    });

    it('takes 00:10 in Algiers (23:10 UTC the day before) as the new day', async () => {
      const s = await setup(12);
      const x = await s.take(s.x, `${s.wed}T23:10:00.000Z`);
      const y = await s.take(s.y, `${s.wed}T23:11:00.000Z`);
      expect(ranked(await deliveries(s.man, addDays(s.wed, 3)))).toEqual([
        [y, 1],
        [x, 2],
      ]);
    });

    it('uses the changes of the day taken, not of a later day', async () => {
      const s = await setup(13);
      const x = await s.take(s.x, `${s.wed}T09:00:00.000Z`);
      const y = await s.take(s.y, `${s.wed}T09:01:00.000Z`);
      const routes = await asTenant(d.tenantId, async () => {
        const found = await t.prisma.db.route.findMany({
          where: { sellerId: s.pre.id, name: 'Jeudi' },
          select: { id: true },
        });
        return found;
      });
      clock.set(s.thu);
      await as(d)
        .put(`/routes/${routes[0]!.id}/days/${s.thu}/overrides`, {
          overrides: [{ clientId: s.x, action: 'REMOVE' }],
        })
        .expect(200);
      expect(ranked(await deliveries(s.man, addDays(s.wed, 3)))).toEqual([
        [x, 1],
        [y, 2],
      ]);
    });

    it('gives no rank from a route or a stop made after the day taken', async () => {
      const wed = wednesdayIn(14);
      const { man, pre } = await crew();
      const [early, lateStop] = (await clientIds(2)) as [string, string];
      const id = await route(pre.id, 'A', [early, lateStop], EVERY_DAY);
      const after = new Date(`${addDays(wed, 1)}T09:00:00.000Z`);
      await tamper(t)`UPDATE route_stops SET "createdAt" = ${after}
        WHERE "routeId" = ${id}::uuid AND "clientId" = ${lateStop}::uuid`;
      const [neverRouted] = (await clientIds(1)) as [string];
      const newer = await route(pre.id, '0 nouvelle', [neverRouted], EVERY_DAY);
      await tamper(t)`UPDATE routes SET "createdAt" = ${after} WHERE id = ${newer}::uuid`;
      const made: string[] = [];
      for (const [minute, clientId] of [neverRouted, lateStop, early].entries()) {
        clock.set(wed, minute);
        const order = await draft(pre, clientId);
        await takenAt(order.id, `${wed}T09:0${minute}:00.000Z`);
        await confirm(pre, order.id);
        made.push(order.id);
      }
      expect(ranked(await deliveries(man, addDays(wed, 1)))).toEqual([
        [made[2], 1],
        [made[0], null],
        [made[1], null],
      ]);
    });

    it('puts clients of two pré-vendeurs of one truck in two groups, each in its round', async () => {
      const wed = wednesdayIn(15);
      const { man, pre, lorry } = await crew();
      const mate = await member(d, 'PREVENDEUR', supA.id, 'ZZ QA mate');
      await link(d, mate.id, lorry.id).expect(200);
      const [a, b, c, e] = (await clientIds(4)) as [string, string, string, string];
      await route(pre.id, 'Un', [a, b], EVERY_DAY);
      await route(mate.id, 'Deux', [c, e], EVERY_DAY);
      const made: Record<string, string> = {};
      let minute = 0;
      // The mate's clients are also in no round of the first.
      for (const [who, id] of [
        [mate, e],
        [pre, b],
        [mate, c],
        [pre, a],
      ] as const) {
        clock.set(wed, ++minute);
        const order = await confirmed(who, id);
        await takenAt(order.id, `${wed}T09:0${minute}:00.000Z`);
        made[id] = order.id;
      }
      const day = await deliveries(man, addDays(wed, 1));
      expect(day.groups.map((g) => [g.preVendeur?.id, g.orders.map((o) => o.id)])).toEqual([
        [pre.id, [made[a], made[b]]],
        [mate.id, [made[c], made[e]]],
      ]);
    });
  });

  describe('11. the late group', () => {
    it('turns late at midnight in Algiers, not in UTC, and only on today', async () => {
      const wed = wednesdayIn(17);
      const { man, pre } = await crew();
      clock.set(wed);
      const order = await confirmed(pre);
      const due = addDays(wed, 1);
      expect(order.requestedDate).toBe(due);
      // 23:59 on the due day in Algiers.
      clock.utc(`${due}T22:59:00.000Z`);
      expect((await deliveries(man)).groups.map((g) => g.late)).toEqual([false]);
      // 00:01 the next day in Algiers, still the due day in UTC.
      clock.utc(`${due}T23:01:00.000Z`);
      const night = await deliveries(man);
      expect(night.date).toBe(addDays(due, 1));
      expect(night.groups.map((g) => [g.late, g.orders.map((o) => o.id)])).toEqual([
        [true, [order.id]],
      ]);
      for (const date of [addDays(due, -1), addDays(due, 2), addDays(due, 30)]) {
        expect((await deliveries(man, date)).groups).toEqual([]);
      }
      expect((await deliveries(man, due)).groups.map((g) => g.late)).toEqual([false]);
      await as(d).post(`/orders/${order.id}/cancel`, { reason: 'Essai QA' }).expect(200);
      expect((await deliveries(man)).groups).toEqual([]);
    });

    it('is never on a pré-vendeur, and is empty for a truck taken from its driver', async () => {
      const { man, pre, lorry } = await crew();
      clock.set(wednesdayIn(18));
      const order = await confirmed(pre);
      clock.set(addDays(order.requestedDate!, 3));
      await as(pre).get('/me/deliveries').expect(403);
      await drive(lorry.id, null);
      expect((await deliveries(man)).groups).toEqual([]);
    });
  });

  // ------------------------------------------------------------------ task 04

  describe('task 04: one planned count', () => {
    it('agrees between the statistics and both reports on awkward past days', async () => {
      const seller = await member(d, 'SELLER');
      const v = await truck(seller.id);
      const [a, b, x, gone] = (await clientIds(4)) as [string, string, string, string];
      const today = REAL;
      const days = [-3, -2, -1].map((n) => addDays(today, n));
      const [first, second, third] = days as [string, string, string];
      const made = (
        await as(d)
          .post(
            '/routes',
            { name: 'QA planned', vehicleId: v.id, weekdays: [first, second].map(weekdayOf) },
            null,
          )
          .expect(201)
      ).body as RouteDto;
      await as(d)
        .put(`/routes/${made.id}/stops`, { clientIds: [a, b, gone] })
        .expect(200);
      const old = new Date(`${addDays(today, -20)}T09:00:00.000Z`);
      await tamper(t)`UPDATE routes SET "createdAt" = ${old} WHERE id = ${made.id}::uuid`;
      await tamper(
        t,
      )`UPDATE route_stops SET "createdAt" = ${old} WHERE "routeId" = ${made.id}::uuid`;
      // The history is append-only: one more row says he already drove it then.
      await tamper(
        t,
      )`INSERT INTO vehicle_assignments (id, "tenantId", "vehicleId", "userId", "fromAt")
        VALUES (gen_random_uuid(), ${d.tenantId}::uuid, ${v.id}::uuid, ${seller.id}::uuid, ${old})`;
      // Archived during the second day: planned on the first only.
      const during = new Date(`${second}T10:00:00.000Z`);
      await tamper(t)`UPDATE clients SET "deletedAt" = ${during} WHERE id = ${gone}::uuid`;
      const override = (date: string, clientId: string, action: 'ADD' | 'REMOVE') =>
        asTenant(d.tenantId, async () => {
          await t.prisma.db.routeDayOverride.create({
            data: {
              tenantId: d.tenantId,
              routeId: made.id,
              date: new Date(`${date}T00:00:00.000Z`),
              clientId,
              action,
              createdBy: d.auth.user.id,
            },
          });
        });
      // Day 2: every stop taken off, one added. Day 3: the route does not run.
      await override(second, a, 'REMOVE');
      await override(second, b, 'REMOVE');
      await override(second, x, 'ADD');
      await override(third, x, 'ADD');

      const want = [3, 1, 0];
      for (const [i, date] of days.entries()) {
        const stats = (
          await as(d)
            .get(`/stats/distribution/visits?from=${date}&to=${date}&vehicleIds=${v.id}`)
            .expect(200)
        ).body as StatsVisitsDto;
        const stat = Number(stats.totals.find((c) => c.measure === 'visitsPlanned')!.value);
        const report = async (extra: string) =>
          (await as(d).get(`/tournees/reports?from=${date}&to=${date}&${extra}`).expect(200))
            .body as TourneeReportDto;
        const bySeller = (await report(`sellerId=${seller.id}`)).rows[0]?.plannedStops ?? 0;
        const byTruck =
          (await report(`by=vehicle&vehicleId=${v.id}`)).vehicleRows?.[0]?.plannedStops ?? 0;
        expect([date, stat, bySeller, byTruck]).toEqual([date, want[i], want[i], want[i]]);
      }
    });
  });

  describe('task 04: the trucks offered are those the save accepts', () => {
    const compare = async (who: Who, userId: string, trucks: string[]) => {
      const list = (await as(who).get(`/users/${userId}/linkable-vehicles`).expect(200))
        .body as LinkedVehicleRef[];
      const accepted: string[] = [];
      for (const id of trucks) {
        const res = await link(who, userId, id);
        if (res.status !== 200) continue;
        accepted.push(id);
        await link(d, userId, null).expect(200);
      }
      expect(
        list
          .map((v) => v.id)
          .filter((id) => trucks.includes(id))
          .sort(),
      ).toEqual(accepted.sort());
      return list;
    };

    it('holds for leads after drivers moved, trucks emptied, switched off and archived', async () => {
      const pre = await member(d, 'PREVENDEUR', supA.id);
      const mine = await truck((await member(d, 'LIVREUR', supA.id)).id);
      const theirs = await truck((await member(d, 'LIVREUR', supB.id)).id);
      const leadDrives = await truck((await member(d, 'SELLER', supA.id)).id);
      const empty = await truck();
      const off = await truck();
      await as(d).patch(`/warehouses/${off.id}`, { active: false }).expect(200);
      const archived = await truck();
      await as(d).del(`/warehouses/${archived.id}`).expect(204);
      const all = [mine, theirs, leadDrives, empty, off, archived].map((v) => v.id);
      for (const who of [d, manager, supA, chef]) await compare(who, pre.id, all);
    });

    it('holds for a supervisor who works in no dépôt', async () => {
      const lead = await member(d, 'SUPERVISOR');
      const pre = await member(d, 'PREVENDEUR', lead.id);
      const man = await member(d, 'LIVREUR', lead.id);
      const mine = await truck(man.id);
      const empty = await truck();
      await tamper(t)`DELETE FROM user_warehouse_access WHERE "userId" = ${lead.id}::uuid`;
      await compare(lead, pre.id, [mine.id, empty.id, truckB.id]);
    });
  });

  describe('task 04: the clients a livreur sees', () => {
    const setting = (livreurScope: string) =>
      as(d).patch('/tenant/settings', { livreurScope }).expect(200);
    afterAll(() => setting('ALL_CLIENTS'));

    const sees = async (who: Member, clientId: string) => {
      const list = (await as(who).get('/clients?limit=100').expect(200)).body as {
        items: { id: string }[];
      };
      const listed = list.items.some((c) => c.id === clientId);
      await as(who)
        .get(`/clients/${clientId}`)
        .expect(listed ? 200 : 404);
      return listed;
    };

    it('gives a pré-vente client to a later driver and takes it from a dead truck', async () => {
      const pre = await member(d, 'PREVENDEUR', supA.id);
      const lorry = await truck();
      await link(d, pre.id, lorry.id).expect(200);
      const [id] = (await clientIds(1)) as [string];
      await confirmed(pre, id);
      await setting('OWN_DELIVERIES');
      const man = await member(d, 'LIVREUR', supA.id);
      expect(await sees(man, id)).toBe(false);
      await drive(lorry.id, man.id);
      expect(await sees(man, id)).toBe(true);
      await as(d).patch(`/warehouses/${lorry.id}`, { active: false }).expect(200);
      expect(await sees(man, id)).toBe(false);
    });
  });
});
