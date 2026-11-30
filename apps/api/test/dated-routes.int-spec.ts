import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  addDays,
  algiersDay,
  algiersDayBounds,
  type ApiError,
  type AuthResponse,
  type ClientDto,
  type ClientSegmentDto,
  DayStopStatus,
  ErrorCode,
  type MyRouteDayPage,
  type NoSaleReason,
  planOfDay,
  type Role,
  type RouteDayCandidatesDto,
  type RouteDayOverridesDto,
  type RouteDayViewDto,
  type RouteDto,
  type StatsVisitsDto,
  type TodayDto,
  type TourneeReportDto,
  type VisitOutcome,
  type WarehouseDto,
  weekdayOf,
} from '@erp/shared';
import {
  asTenant,
  bearer,
  createTestApp,
  FakeClock,
  grantAllWarehouses,
  type RegisteredTenant,
  registerTenant,
  type TestApp,
  uniqueEmail,
  withoutGeoCheck,
} from './helpers';

const errorOf = (res: { body: unknown }) => res.body as ApiError;
type Who = { auth: { accessToken: string } };
interface Member {
  id: string;
  auth: AuthResponse;
}

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const BAB_EZZOUAR = 1621;
const EL_HARRACH = 1613;

/** Phase 40c: the canal of a route, the route of a day, its history and its changes. */
describe('dated routes (phase 40c)', () => {
  let t: TestApp;
  let clock: FakeClock;
  let d: RegisteredTenant;
  let other: RegisteredTenant;
  let seq = 0;
  const today = () => algiersDay(clock.now());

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
    patch: (url: string, body: object) =>
      t
        .http()
        .patch(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
    del: (url: string) =>
      t
        .http()
        .delete(url)
        .set(...bearer(who.auth.accessToken)),
    put: (url: string, body: object) =>
      t
        .http()
        .put(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
  });

  const member = async (
    who: RegisteredTenant,
    role: Role,
    managerId?: string,
    /** false: he works in no dépôt, so a lead reaches only the trucks his team drives. */
    depots = true,
  ): Promise<Member> => {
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
    if (depots) await grantAllWarehouses(t, user.id);
    const login = await t
      .http()
      .post('/auth/login')
      // Each login from its own address: the login limiter is not what is tested here.
      .set('X-Forwarded-For', `10.41.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  const client = async (body: object = {}, who: Who = d): Promise<ClientDto> => {
    const n = ++seq;
    return (
      await as(who)
        .post('/clients', { code: `DR${n}`, name: `Client ${n}`, ...body }, null)
        .expect(201)
    ).body as ClientDto;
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

  const setStops = (routeId: string, clientIds: string[], who: Who = d) =>
    as(who).put(`/routes/${routeId}/stops`, { clientIds }).expect(200);

  /** A route of every weekday, for a truck or a seller, with these stops. */
  const route = async (
    owner: { vehicleId: string } | { sellerId: string },
    clientIds: string[],
    body: object = {},
    who: Who = d,
  ): Promise<RouteDto> => {
    const created = (
      await as(who)
        .post('/routes', { name: `Tournée ${++seq}`, weekdays: EVERY_DAY, ...owner, ...body }, null)
        .expect(201)
    ).body as RouteDto;
    return (await setStops(created.id, clientIds, who)).body as RouteDto;
  };

  const segment = async (who: Who = d): Promise<ClientSegmentDto> => {
    const n = ++seq;
    return (
      await as(who)
        .post('/client-segments', { code: `C${n}`, name: `Canal ${n}` }, null)
        .expect(201)
    ).body as ClientSegmentDto;
  };

  const todayOf = async (who: Who) => (await as(who).get('/me/today').expect(200)).body as TodayDto;

  /** A visit as the table holds it, at `hour` (Algiers) of `day`. */
  const visit = async (v: {
    seller: Member;
    client: ClientDto;
    outcome: VisitOutcome;
    vehicleId?: string;
    routeId?: string;
    reason?: NoSaleReason;
    day?: string;
    hour?: number;
    correctsVisitId?: string;
  }): Promise<string> => {
    const startedAt = new Date(
      algiersDayBounds(v.day ?? today()).start.getTime() + (v.hour ?? 9) * 3_600_000,
    );
    const row = await asTenant(d.tenantId, () =>
      t.prisma.db.visit.create({
        data: {
          tenantId: d.tenantId,
          sellerId: v.seller.id,
          clientId: v.client.id,
          vehicleId: v.vehicleId ?? null,
          routeId: v.routeId ?? null,
          outcome: v.outcome,
          reason: v.reason ?? (v.outcome === 'NO_SALE' ? 'CLOSED' : null),
          startedAt,
          correctsVisitId: v.correctsVisitId ?? null,
        },
      }),
    );
    return row.id;
  };

  const dayOf = async (who: Who, routeId: string, date = today()) =>
    (await as(who).get(`/routes/${routeId}/days/${date}`).expect(200)).body as RouteDayViewDto;

  const myDay = async (who: Who, routeId: string, date = today()) =>
    (await as(who).get(`/me/routes/${routeId}/days/${date}`).expect(200)).body as RouteDayViewDto;

  const myRoutes = async (who: Who, from: string, to: string, extra = '') =>
    (await as(who).get(`/me/routes?from=${from}&to=${to}${extra}`).expect(200))
      .body as MyRouteDayPage;

  const putDay = (
    who: Who,
    routeId: string,
    overrides: object[],
    date = today(),
    base?: object[],
  ) =>
    as(who).put(`/routes/${routeId}/days/${date}/overrides`, {
      overrides,
      ...(base ? { base } : {}),
    });

  const changesOf = async (who: Who, routeId: string, date = today()) =>
    (await as(who).get(`/routes/${routeId}/days/${date}/overrides`).expect(200))
      .body as RouteDayOverridesDto;

  const add = (c: ClientDto, position?: number) => ({
    clientId: c.id,
    action: 'ADD',
    ...(position ? { position } : {}),
  });
  const remove = (c: ClientDto) => ({ clientId: c.id, action: 'REMOVE' });

  const idsOf = (stops: { client: { id: string } }[]) => stops.map((s) => s.client.id);

  const candidates = async (who: Who, routeId: string, query = 'limit=50', date = today()) =>
    idsOf(
      (
        (await as(who).get(`/routes/${routeId}/days/${date}/candidates?${query}`).expect(200))
          .body as RouteDayCandidatesDto
      ).items.map((client) => ({ client })),
    );

  const settings = (body: object) => as(d).patch('/tenant/settings', body).expect(200);
  const assignZone = (userId: string, communeCodes: number[]) =>
    as(d).post(`/users/${userId}/zone-assignment`, { communeCodes }, null).expect(201);

  const rowCounts = () =>
    asTenant(d.tenantId, async () => ({
      overrides: await t.prisma.db.routeDayOverride.count(),
      stops: await t.prisma.db.routeStop.count(),
      routes: await t.prisma.db.route.count(),
      visits: await t.prisma.db.visit.count(),
      audit: await t.prisma.db.auditLog.count(),
    }));

  beforeAll(async () => {
    clock = new FakeClock();
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'Tournées Datées', { activity: Activity.DISTRIBUTEUR });
    other = await registerTenant(t, 'Autres Tournées', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    await withoutGeoCheck(t, other);
  }, 60_000);
  afterAll(() => t.close());
  afterEach(() => clock.reset());

  // ------------------------------------------------------------------ canal

  describe('the canal of a route', () => {
    it('is set, changed, removed, and shown on every route', async () => {
      const seller = await member(d, 'SELLER');
      const [horeca, gros] = [await segment(), await segment()];
      const c = await client();
      const r = await route({ sellerId: seller.id }, [c.id], { segmentId: horeca.id });
      const ref = { id: horeca.id, code: horeca.code, name: horeca.name };
      expect(r.segment).toEqual(ref);
      const list = (await as(d).get(`/routes?sellerId=${seller.id}`).expect(200))
        .body as RouteDto[];
      expect(list[0]!.segment).toEqual(ref);
      expect((await todayOf(seller)).routes).toEqual([{ id: r.id, name: r.name, segment: ref }]);

      const moved = await as(d).patch(`/routes/${r.id}`, { segmentId: gros.id }).expect(200);
      expect((moved.body as RouteDto).segment?.id).toBe(gros.id);
      // A change of something else keeps it; null removes it.
      const renamed = await as(d).patch(`/routes/${r.id}`, { name: 'Autre' }).expect(200);
      expect((renamed.body as RouteDto).segment?.id).toBe(gros.id);
      const none = await as(d).patch(`/routes/${r.id}`, { segmentId: null }).expect(200);
      expect((none.body as RouteDto).segment).toBeNull();
      expect((await route({ sellerId: seller.id }, [])).segment).toBeNull();
    });

    it('refuses a canal that is not a live segment of the company', async () => {
      const seller = await member(d, 'SELLER');
      const foreign = await segment(other);
      const archived = await segment();
      const r = await route({ sellerId: seller.id }, [], { segmentId: archived.id });
      await as(d).post(`/client-segments/${archived.id}/archive`, {}, null).expect(204);
      // Sent back unchanged, it stays; put on another route, it is refused.
      await as(d).patch(`/routes/${r.id}`, { segmentId: archived.id }).expect(200);
      for (const segmentId of [foreign.id, archived.id, randomUUID()]) {
        const res = await as(d)
          .post('/routes', { name: 'X', sellerId: seller.id, weekdays: [1], segmentId }, null)
          .expect(400);
        expect(errorOf(res)).toMatchObject({
          code: ErrorCode.VALIDATION_FAILED,
          details: { field: 'segmentId' },
        });
      }
      await as(d).patch(`/routes/${r.id}`, { segmentId: foreign.id }).expect(400);
    });
  });

  // ------------------------------------------------------------------ day view

  describe('the view of a day', () => {
    it('gives each stop its status, and flags the visits off plan', async () => {
      const seller = await member(d, 'SELLER');
      const stranger = await member(d, 'SELLER');
      const v = await truck(seller.id);
      const elsewhere = await truck(stranger.id);
      const cs: ClientDto[] = [];
      for (let i = 0; i < 8; i++) cs.push(await client());
      const [sale, order, closed, paid, none, corrected, offPlan, foreign] = cs as [
        ClientDto,
        ClientDto,
        ClientDto,
        ClientDto,
        ClientDto,
        ClientDto,
        ClientDto,
        ClientDto,
      ];
      const r = await route({ vehicleId: v.id }, idsOf(cs.slice(0, 6).map((c) => ({ client: c }))));
      const by = { seller, vehicleId: v.id };
      // A sale wins over a commande, and both over a later visit without a purchase.
      await visit({ ...by, client: sale, outcome: 'NO_SALE', hour: 15 });
      await visit({ ...by, client: sale, outcome: 'ORDER', hour: 10 });
      await visit({ ...by, client: sale, outcome: 'SALE', hour: 8 });
      await visit({ ...by, client: order, outcome: 'ORDER' });
      await visit({ ...by, client: order, outcome: 'PAYMENT_ONLY', hour: 11 });
      await visit({ ...by, client: closed, outcome: 'NO_SALE', reason: 'NO_MONEY' });
      await visit({ ...by, client: paid, outcome: 'PAYMENT_ONLY' });
      // Another truck's visit does not count for this route.
      await visit({ seller: stranger, vehicleId: elsewhere.id, client: none, outcome: 'SALE' });
      // A sale typed by mistake, corrected into "closed": the sale no longer counts.
      const wrong = await visit({ ...by, client: corrected, outcome: 'SALE' });
      await visit({ ...by, client: corrected, outcome: 'NO_SALE', correctsVisitId: wrong });
      await visit({ ...by, client: offPlan, outcome: 'SALE' });
      await visit({ seller: stranger, vehicleId: elsewhere.id, client: foreign, outcome: 'SALE' });
      // Yesterday's visit is not of today.
      await visit({ ...by, client: none, outcome: 'SALE', day: addDays(today(), -1) });

      const view = await myDay(seller, r.id);
      expect(view).toMatchObject({
        date: today(),
        weekday: weekdayOf(today()),
        runs: true,
        editable: false,
        planned: 6,
        visited: 5,
        productive: 2,
        route: { id: r.id, vehicle: { id: v.id }, seller: null, segment: null },
        removed: [],
      });
      expect(
        view.stops.map((s) => [s.client.id, s.position, s.status, s.reason, s.paymentOnly]),
      ).toEqual([
        [sale.id, 1, DayStopStatus.VISITED_SALE, null, false],
        [order.id, 2, DayStopStatus.VISITED_ORDER, null, false],
        [closed.id, 3, DayStopStatus.VISITED_NO_SALE, 'NO_MONEY', false],
        [paid.id, 4, DayStopStatus.VISITED_NO_SALE, null, true],
        [none.id, 5, DayStopStatus.NOT_VISITED, null, false],
        [corrected.id, 6, DayStopStatus.VISITED_NO_SALE, 'CLOSED', false],
      ]);
      expect(view.stops.every((s) => !s.offPlan && !s.added)).toBe(true);
      expect(view.offPlan).toEqual([
        {
          position: null,
          client: {
            id: offPlan.id,
            code: offPlan.code,
            name: offPlan.name,
            commune: null,
            communeCode: null,
          },
          status: DayStopStatus.VISITED_SALE,
          reason: null,
          paymentOnly: false,
          added: false,
          offPlan: true,
        },
      ]);
      // The planner reads the same day.
      expect(await dayOf(d, r.id)).toEqual({ ...view, editable: true });
      const page = await myRoutes(seller, today(), today());
      expect(page.items).toEqual([
        {
          date: today(),
          weekday: weekdayOf(today()),
          planned: 6,
          visited: 5,
          productive: 2,
          routes: [
            { id: r.id, name: r.name, segment: null, planned: 6, visited: 5, productive: 2 },
          ],
        },
      ]);
    });

    it('counts an old seller route by its seller, whatever the truck', async () => {
      const seller = await member(d, 'SELLER');
      const colleague = await member(d, 'SELLER');
      const [a, b] = [await client(), await client()];
      const r = await route({ sellerId: seller.id }, [a.id, b.id]);
      const v = await truck();
      await visit({ seller, client: a, outcome: 'ORDER', vehicleId: v.id });
      await visit({ seller: colleague, client: b, outcome: 'SALE' });
      expect((await myDay(seller, r.id)).stops.map((s) => s.status)).toEqual([
        DayStopStatus.VISITED_ORDER,
        DayStopStatus.NOT_VISITED,
      ]);
    });

    it('does not show a stop of one route as off plan on the other of the same truck', async () => {
      const seller = await member(d, 'SELLER');
      const v = await truck(seller.id);
      const [a, b, x, y] = [await client(), await client(), await client(), await client()];
      const first = await route({ vehicleId: v.id }, [a.id]);
      const second = await route({ vehicleId: v.id }, [b.id, a.id]);
      const by = { seller, vehicleId: v.id };
      await visit({ ...by, client: a, outcome: 'SALE' });
      await visit({ ...by, client: b, outcome: 'SALE' });
      await visit({ ...by, client: x, outcome: 'SALE', routeId: second.id });
      await visit({ ...by, client: y, outcome: 'ORDER' });
      expect(idsOf((await myDay(seller, first.id)).offPlan)).toEqual([y.id]);
      expect(idsOf((await myDay(seller, second.id)).offPlan).sort()).toEqual([x.id, y.id].sort());
      // A client on both routes is one visit to make for the day.
      const [day] = (await myRoutes(seller, today(), today())).items;
      expect(day).toMatchObject({ planned: 2, visited: 2, productive: 2 });
      expect(day!.routes.map((x2) => x2.planned).sort()).toEqual([1, 2]);
    });

    it('writes nothing when a day is read', async () => {
      const seller = await member(d, 'SELLER');
      const c = await client();
      const r = await route({ sellerId: seller.id }, [c.id]);
      const before = await rowCounts();
      await dayOf(d, r.id);
      await dayOf(d, r.id, addDays(today(), 3));
      await myDay(seller, r.id);
      await myRoutes(seller, addDays(today(), -30), addDays(today(), 30));
      await changesOf(d, r.id);
      await candidates(d, r.id);
      await todayOf(seller);
      expect(await rowCounts()).toEqual(before);
    });

    it('keeps a past day when the stops of the route are saved again', async () => {
      const seller = await member(d, 'SELLER');
      const [a, b] = [await client(), await client()];
      const r = await route({ sellerId: seller.id }, [a.id]);
      const first = today();
      clock.advanceDays(1);
      await setStops(r.id, [b.id, a.id]);
      // The kept stop is still there on the first day; the new one only from its own day.
      expect(idsOf((await dayOf(d, r.id)).stops)).toEqual([b.id, a.id]);
      const stored = await asTenant(d.tenantId, () =>
        t.prisma.db.routeStop.findMany({ where: { routeId: r.id } }),
      );
      expect(stored.find((s) => s.clientId === a.id)!.createdAt < algiersDayBounds(first).end).toBe(
        true,
      );
    });
  });

  // ------------------------------------------------------------------ changes of a day

  describe('the changes of a day', () => {
    let supA: Member;
    let supB: Member;
    let sellerA: Member;
    let pre: Member;
    let liv: Member;
    let manager: Member;
    let vehicle: WarehouseDto;
    let truckRoute: RouteDto;
    let a: ClientDto;
    let b: ClientDto;
    let c: ClientDto;
    let x: ClientDto;
    let y: ClientDto;

    beforeAll(async () => {
      supA = await member(d, 'SUPERVISOR', undefined, false);
      supB = await member(d, 'SUPERVISOR', undefined, false);
      sellerA = await member(d, 'SELLER', supA.id);
      pre = await member(d, 'PREVENDEUR', supA.id);
      liv = await member(d, 'LIVREUR', supA.id);
      manager = await member(d, 'MANAGER');
      vehicle = await truck(sellerA.id);
      [a, b, c, x, y] = [
        await client({ communeCode: BAB_EZZOUAR }),
        await client({ communeCode: BAB_EZZOUAR }),
        await client({ communeCode: EL_HARRACH }),
        await client({ communeCode: BAB_EZZOUAR }),
        await client({ communeCode: EL_HARRACH }),
      ];
      truckRoute = await route({ vehicleId: vehicle.id }, [a.id, b.id, c.id]);
    });

    it('lets a planner change today, shows it on the phone, and audits it', async () => {
      expect(await changesOf(supA, truckRoute.id)).toEqual({
        date: today(),
        runs: true,
        editable: true,
        overrides: [],
      });
      const first = await putDay(supA, truckRoute.id, [remove(b), add(x, 1)]).expect(200);
      const saved = first.body as RouteDayOverridesDto;
      expect(
        saved.overrides.map((o) => [o.client.id, o.action, o.position, o.createdBy?.id]),
      ).toEqual([
        [b.id, 'REMOVE', null, supA.id],
        [x.id, 'ADD', 1, supA.id],
      ]);
      const view = await dayOf(supA, truckRoute.id);
      expect(view.stops.map((s) => [s.client.id, s.position, s.added])).toEqual([
        [x.id, 1, true],
        [a.id, 2, false],
        [c.id, 3, false],
      ]);
      expect(view.removed.map((s) => [s.client.id, s.position])).toEqual([[b.id, 2]]);
      const phone = await todayOf(sellerA);
      expect(phone.stops.map((s) => [s.client.id, s.position, s.routeId])).toEqual([
        [x.id, 1, truckRoute.id],
        [a.id, 2, truckRoute.id],
        [c.id, 3, truckRoute.id],
      ]);
      expect(phone.planned).toBe(3);
      // Only that date: next week is the template.
      const nextWeek = await dayOf(supA, truckRoute.id, addDays(today(), 7));
      expect(idsOf(nextWeek.stops)).toEqual([a.id, b.id, c.id]);

      // A second save keeps who made the changes that stay; new ADDs go after them.
      const second = await putDay(manager, truckRoute.id, [add(x, 1), add(y)]).expect(200);
      expect(
        (second.body as RouteDayOverridesDto).overrides.map((o) => [o.client.id, o.createdBy?.id]),
      ).toEqual([
        [x.id, supA.id],
        [y.id, manager.id],
      ]);
      expect(idsOf((await dayOf(d, truckRoute.id)).stops)).toEqual([x.id, a.id, b.id, c.id, y.id]);
      const audit = await asTenant(d.tenantId, () =>
        t.prisma.db.auditLog.findMany({
          where: { entityId: truckRoute.id, action: 'ROUTE_DAY_SET' },
          orderBy: { createdAt: 'asc' },
        }),
      );
      expect(audit).toHaveLength(2);
      expect(audit[1]!.userId).toBe(manager.id);
      expect(audit[1]!.before).toEqual({
        date: today(),
        overrides: [
          { clientId: b.id, action: 'REMOVE', position: null },
          { clientId: x.id, action: 'ADD', position: 1 },
        ],
      });
      expect(audit[1]!.after).toEqual({
        date: today(),
        overrides: [
          { clientId: x.id, action: 'ADD', position: 1 },
          { clientId: y.id, action: 'ADD', position: null },
        ],
      });
      await putDay(d, truckRoute.id, []).expect(200);
    });

    it('refuses a change that does not apply, and writes nothing', async () => {
      const before = await rowCounts();
      const refused = async (
        overrides: object[],
        code: ErrorCode,
        status = 422,
        date = today(),
      ) => {
        const res = await putDay(supA, truckRoute.id, overrides, date).expect(status);
        expect(errorOf(res).code).toBe(code);
      };
      await refused([remove(x)], ErrorCode.ROUTE_DAY_NOT_PLANNED);
      await refused([add(a)], ErrorCode.ROUTE_DAY_ALREADY_PLANNED);
      await refused([add(x), remove(y)], ErrorCode.ROUTE_DAY_NOT_PLANNED);
      await refused([add(x)], ErrorCode.ROUTE_DAY_PAST, 409, addDays(today(), -1));
      await refused([{ clientId: randomUUID(), action: 'ADD' }], ErrorCode.VALIDATION_FAILED, 400);
      await refused([add(x), add(x)], ErrorCode.VALIDATION_FAILED, 400);
      await as(supA).get(`/routes/${truckRoute.id}/days/2026-02-30`).expect(400);
      expect(await rowCounts()).toEqual(before);
    });

    it('refuses a day the route does not run, also after it is switched off', async () => {
      const weekday = weekdayOf(today());
      const r = await route({ vehicleId: vehicle.id }, [a.id], {
        weekdays: [(weekday + 1) % 7],
      });
      const res = await putDay(supA, r.id, [add(x)]).expect(422);
      expect(errorOf(res).code).toBe(ErrorCode.ROUTE_NOT_ON_DAY);
      expect(await changesOf(supA, r.id)).toMatchObject({ runs: false, editable: false });
      expect(await dayOf(supA, r.id)).toMatchObject({ runs: false, stops: [], editable: false });
      expect(await candidates(supA, r.id)).toEqual([]);
      await as(d).patch(`/routes/${r.id}`, { weekdays: EVERY_DAY, active: false }).expect(200);
      expect(errorOf(await putDay(supA, r.id, [add(x)]).expect(422)).code).toBe(
        ErrorCode.ROUTE_NOT_ON_DAY,
      );
    });

    it('keeps a past day as it was, read-only', async () => {
      const r = await route({ vehicleId: vehicle.id }, [a.id, b.id]);
      const date = today();
      await putDay(supA, r.id, [remove(a)]).expect(200);
      clock.advanceDays(1);
      expect(errorOf(await putDay(supA, r.id, [], date).expect(409)).code).toBe(
        ErrorCode.ROUTE_DAY_PAST,
      );
      expect(await changesOf(supA, r.id, date)).toMatchObject({ editable: false });
      const view = await dayOf(supA, r.id, date);
      expect(view.editable).toBe(false);
      expect(idsOf(view.stops)).toEqual([b.id]);
      expect(await candidates(supA, r.id, 'limit=50', date)).toEqual([]);
    });

    it('ignores a change the template has since made empty', async () => {
      const r = await route({ vehicleId: vehicle.id }, [a.id, b.id]);
      await putDay(supA, r.id, [remove(a), add(x)]).expect(200);
      await setStops(r.id, [b.id, x.id]);
      expect(idsOf((await dayOf(supA, r.id)).stops)).toEqual([b.id, x.id]);
      expect((await changesOf(supA, r.id)).overrides).toEqual([]);
      // Saved from what was read: the stale rows go.
      await putDay(supA, r.id, [remove(x)], today(), []).expect(200);
      expect(idsOf((await dayOf(supA, r.id)).stops)).toEqual([b.id]);
    });

    it('drops for good a change that new stops make empty, today and later, not before', async () => {
      const r = await route({ vehicleId: vehicle.id }, [a.id, b.id]);
      const past = today();
      await putDay(supA, r.id, [remove(a), add(y)], past).expect(200);
      clock.advanceDays(1);
      const now = today();
      const later = addDays(now, 5);
      await putDay(supA, r.id, [remove(a), add(y)], now).expect(200);
      await putDay(supA, r.id, [remove(a), remove(b), add(y)], later).expect(200);
      const rowsOn = async (date: string) =>
        (
          await asTenant(d.tenantId, () =>
            t.prisma.db.routeDayOverride.findMany({
              where: { routeId: r.id, date: new Date(`${date}T00:00:00.000Z`) },
            }),
          )
        )
          .map((o) => `${o.action} ${o.clientId}`)
          .sort();
      const pastRows = await rowsOn(past);
      // A leaves the stops, Y becomes one: the REMOVE of A and the ADD of Y are empty.
      await setStops(r.id, [b.id, y.id], manager);
      expect(await rowsOn(now)).toEqual([]);
      expect(await rowsOn(later)).toEqual([`REMOVE ${b.id}`]);
      expect(await rowsOn(past)).toEqual(pastRows);
      // A comes back and Y leaves: nothing old comes back with them.
      await setStops(r.id, [a.id, b.id], manager);
      expect(idsOf((await dayOf(supA, r.id, now)).stops)).toEqual([a.id, b.id]);
      expect(idsOf((await dayOf(supA, r.id, later)).stops)).toEqual([a.id]);
      const audit = await asTenant(d.tenantId, () =>
        t.prisma.db.auditLog.findMany({
          where: { entityId: r.id, action: 'ROUTE_DAY_SET', userId: manager.id },
        }),
      );
      expect(
        audit
          .map((l) => ({ before: l.before, after: l.after }))
          .sort((p, q) =>
            (p.before as { date: string }).date.localeCompare((q.before as { date: string }).date),
          ),
      ).toEqual([
        {
          before: {
            date: now,
            overrides: [
              { clientId: a.id, action: 'REMOVE', position: null },
              { clientId: y.id, action: 'ADD', position: null },
            ],
          },
          after: { date: now, overrides: [] },
        },
        {
          before: {
            date: later,
            overrides: [
              { clientId: a.id, action: 'REMOVE', position: null },
              { clientId: b.id, action: 'REMOVE', position: null },
              { clientId: y.id, action: 'ADD', position: null },
            ],
          },
          after: { date: later, overrides: [{ clientId: b.id, action: 'REMOVE', position: null }] },
        },
      ]);
    });

    it('lets one of two planners who read the same day save it', async () => {
      const r = await route({ vehicleId: vehicle.id }, [a.id]);
      const results = await Promise.all([
        putDay(supA, r.id, [add(x)], today(), []),
        putDay(manager, r.id, [add(y)], today(), []),
      ]);
      expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
      const lost = results.find((res) => res.status === 409)!;
      expect(errorOf(lost).code).toBe(ErrorCode.ROUTE_STOPS_CHANGED);
      expect((await changesOf(supA, r.id)).overrides).toHaveLength(1);
    });

    it('refuses a save from a day where another planner has moved a client', async () => {
      const r = await route({ vehicleId: vehicle.id }, [a.id, b.id]);
      await putDay(supA, r.id, [add(x, 1)]).expect(200);
      const read = [{ clientId: x.id, action: 'ADD', position: 1 }];
      // The other planner moves him: same client, same action, another place.
      await putDay(manager, r.id, [add(x, 2)], today(), read).expect(200);
      const late = await putDay(supA, r.id, [add(x, 1), remove(a)], today(), read).expect(409);
      expect(errorOf(late).code).toBe(ErrorCode.ROUTE_STOPS_CHANGED);
      expect(idsOf((await dayOf(supA, r.id)).stops)).toEqual([a.id, x.id, b.id]);
      // From what is there now it saves; no position means "at the end", also in a base.
      await putDay(supA, r.id, [add(x)], today(), [
        { clientId: x.id, action: 'ADD', position: 2 },
      ]).expect(200);
      await putDay(supA, r.id, [], today(), [{ clientId: x.id, action: 'ADD' }]).expect(200);
    });

    it('shows the ADDs without a position in the order of the last saved list', async () => {
      const r = await route({ vehicleId: vehicle.id }, [a.id]);
      await putDay(supA, r.id, [add(x)]).expect(200);
      const res = await putDay(manager, r.id, [add(y), add(x)]).expect(200);
      expect(idsOf((await dayOf(supA, r.id)).stops)).toEqual([a.id, y.id, x.id]);
      // The one who stayed is still signed by who added him.
      expect(
        (res.body as RouteDayOverridesDto).overrides.map((o) => [o.client.id, o.createdBy?.id]),
      ).toEqual([
        [y.id, manager.id],
        [x.id, supA.id],
      ]);
      // And the order changes again with no new client at all.
      await putDay(supA, r.id, [add(x), add(y)]).expect(200);
      expect(idsOf((await dayOf(supA, r.id)).stops)).toEqual([a.id, x.id, y.id]);
    });

    it('is for planners with reach on the route', async () => {
      const sellerRoute = await route({ sellerId: sellerA.id }, [a.id]);
      for (const id of [truckRoute.id, sellerRoute.id]) {
        const base = `/routes/${id}/days/${today()}`;
        for (const who of [sellerA, pre, liv]) {
          for (const url of [base, `${base}/overrides`, `${base}/candidates`]) {
            expect(errorOf(await as(who).get(url).expect(403)).code).toBe(ErrorCode.FORBIDDEN);
          }
          expect(errorOf(await putDay(who, id, [add(x)]).expect(403)).code).toBe(
            ErrorCode.FORBIDDEN,
          );
        }
        // The supervisor of another team does not see the route at all.
        for (const url of [base, `${base}/overrides`, `${base}/candidates`]) {
          expect(errorOf(await as(supB).get(url).expect(404)).code).toBe(ErrorCode.ROUTE_NOT_FOUND);
        }
        expect(errorOf(await putDay(supB, id, [add(x)]).expect(404)).code).toBe(
          ErrorCode.ROUTE_NOT_FOUND,
        );
        await dayOf(supA, id);
      }
    });

    describe('under BY_ZONE', () => {
      beforeAll(async () => {
        await settings({ sellerScope: 'BY_ZONE', zoneIncludesAssigned: false });
        await assignZone(sellerA.id, [BAB_EZZOUAR]);
      });
      afterAll(() => settings({ sellerScope: 'ALL_CLIENTS', zoneIncludesAssigned: false }));

      it('refuses to add a client outside the zone of the driver or the seller', async () => {
        const sellerRoute = await route({ sellerId: sellerA.id }, [a.id]);
        for (const r of [truckRoute, sellerRoute]) {
          const offered = await candidates(d, r.id);
          expect(offered).toContain(x.id);
          expect(offered).not.toContain(y.id);
          expect(offered).not.toContain(a.id);
          const res = await putDay(d, r.id, [add(y)]).expect(422);
          expect(errorOf(res)).toMatchObject({
            code: ErrorCode.CLIENT_OUT_OF_ZONE,
            details: { clientIds: [y.id] },
          });
          await putDay(d, r.id, [add(x)]).expect(200);
          await putDay(d, r.id, []).expect(200);
        }
        expect(await candidates(d, truckRoute.id, `search=${x.code}`)).toEqual([x.id]);
      });

      it('has no zone rule for a truck without a driver', async () => {
        const empty = await truck();
        const r = await route({ vehicleId: empty.id }, [a.id]);
        expect(await candidates(d, r.id)).toContain(y.id);
        await putDay(d, r.id, [add(y)]).expect(200);
      });

      it('keeps an ADD made before the seller moved', async () => {
        const mover = await member(d, 'SELLER', supA.id);
        await assignZone(mover.id, [BAB_EZZOUAR]);
        const r = await route({ sellerId: mover.id }, [a.id]);
        await putDay(d, r.id, [add(x)]).expect(200);
        await assignZone(mover.id, [EL_HARRACH]);
        await putDay(d, r.id, [add(x), add(y)]).expect(200);
        // The planner sees the whole plan; the seller only what is in his zone now.
        expect(idsOf((await dayOf(d, r.id)).stops)).toEqual([a.id, x.id, y.id]);
        expect(idsOf((await todayOf(mover)).stops)).toEqual([y.id]);
        expect(idsOf((await myDay(mover, r.id)).stops)).toEqual([y.id]);
        expect((await myRoutes(mover, today(), today())).items[0]!.planned).toBe(1);
      });

      it('after a move, keeps on a past day only what he visited himself', async () => {
        const mover = await member(d, 'SELLER', supA.id);
        await assignZone(mover.id, [BAB_EZZOUAR]);
        const v = await truck(mover.id);
        const r = await route({ vehicleId: v.id }, [a.id, b.id, c.id]);
        const date = today();
        await visit({ seller: mover, vehicleId: v.id, client: a, outcome: 'SALE' });
        await visit({ seller: mover, vehicleId: v.id, client: x, outcome: 'SALE' });
        // Before the move: today follows the zone, even for a client he visited.
        expect(idsOf((await myDay(mover, r.id)).stops)).toEqual([a.id, b.id]);
        await assignZone(mover.id, [EL_HARRACH]);
        clock.advanceDays(1);
        const past = await myDay(mover, r.id, date);
        expect(idsOf(past.stops)).toEqual([a.id, c.id]);
        expect(idsOf(past.offPlan)).toEqual([x.id]);
        expect(past).toMatchObject({ planned: 2, visited: 1, productive: 1 });
        expect((await myRoutes(mover, date, date)).items[0]).toMatchObject({
          planned: 2,
          visited: 1,
          productive: 1,
        });
      });
    });

    it('adds any client of the planner without BY_ZONE', async () => {
      expect(await candidates(d, truckRoute.id)).toContain(y.id);
      await putDay(d, truckRoute.id, [add(y)]).expect(200);
      await putDay(d, truckRoute.id, []).expect(200);
    });

    it('keeps another company out of every endpoint', async () => {
      const owner = other;
      const base = `/routes/${truckRoute.id}/days/${today()}`;
      for (const url of [base, `${base}/overrides`, `${base}/candidates`]) {
        expect(errorOf(await as(owner).get(url).expect(404)).code).toBe(ErrorCode.ROUTE_NOT_FOUND);
      }
      await putDay(owner, truckRoute.id, [add(x)]).expect(404);
      const stranger = await member(other, 'SELLER');
      await as(stranger).get(`/me/routes/${truckRoute.id}/days/${today()}`).expect(404);
      expect((await myRoutes(stranger, today(), today())).items).toEqual([]);
      // Nor can our client go on their day, nor theirs show among our candidates.
      const theirs = await client({}, other);
      const theirRoute = await route({ sellerId: stranger.id }, [theirs.id], {}, other);
      const foreign = await putDay(other, theirRoute.id, [add(x)]).expect(400);
      expect(errorOf(foreign).code).toBe(ErrorCode.VALIDATION_FAILED);
      expect(await candidates(other, theirRoute.id)).toEqual([]);
      expect(await candidates(d, truckRoute.id)).not.toContain(theirs.id);
      await expect(
        asTenant(other.tenantId, () => t.prisma.db.routeDayOverride.findMany()),
      ).resolves.toEqual([]);
    });
  });

  // ------------------------------------------------------------------ one count everywhere

  describe('one planned count everywhere', () => {
    const reportOf = async (from: string, to: string, extra: string) =>
      (await as(d).get(`/tournees/reports?from=${from}&to=${to}&${extra}`).expect(200))
        .body as TourneeReportDto;

    it('gives the same figures in the statistics, /me/routes and planOfDay', async () => {
      const seller = await member(d, 'SELLER');
      const v = await truck(seller.id);
      const cs: ClientDto[] = [];
      for (let i = 0; i < 8; i++) cs.push(await client());
      const [a, b, c, shared, gone, x, y, later] = cs as [
        ClientDto,
        ClientDto,
        ClientDto,
        ClientDto,
        ClientDto,
        ClientDto,
        ClientDto,
        ClientDto,
      ];
      const first = today();
      const [second, third] = [addDays(first, 1), addDays(first, 2)];
      const main = await route({ vehicleId: v.id }, [a.id, b.id, c.id, shared.id, gone.id]);
      // A second route of the truck with a client of the first, on the first day only.
      const side = await route({ vehicleId: v.id }, [shared.id], {
        weekdays: [weekdayOf(first)],
      });
      // Day 1: one ADD, one REMOVE. Day 2: ADDs, one of a client who becomes a stop.
      // Day 3: no change. A client archived today is planned on none of them.
      await putDay(d, main.id, [remove(b), add(x)], first).expect(200);
      await putDay(d, main.id, [add(y, 2), add(later)], second).expect(200);
      await setStops(main.id, [a.id, b.id, c.id, shared.id, gone.id, later.id]);
      // Saving the stops dropped that ADD. A row left from before it did so still counts
      // the client once: put it back, so the SQL and planOfDay are held to that too.
      await asTenant(d.tenantId, () =>
        t.prisma.db.routeDayOverride.create({
          data: {
            tenantId: d.tenantId,
            routeId: main.id,
            date: new Date(`${second}T00:00:00.000Z`),
            clientId: later.id,
            action: 'ADD',
            createdBy: d.auth.user.id,
          },
        }),
      );
      await as(d).del(`/clients/${gone.id}`).expect(204);
      const by = { seller, vehicleId: v.id };
      await visit({ ...by, client: a, outcome: 'SALE', day: first });
      await visit({ ...by, client: x, outcome: 'NO_SALE', day: first });
      await visit({ ...by, client: b, outcome: 'SALE', day: first });
      await visit({ ...by, client: shared, outcome: 'ORDER', day: first });
      await visit({ ...by, client: y, outcome: 'ORDER', day: second });
      await visit({ ...by, client: c, outcome: 'PAYMENT_ONLY', day: third });
      clock.advanceDays(2);

      const expected = {
        [first]: { planned: 5, visited: 3, productive: 2 },
        [second]: { planned: 6, visited: 1, productive: 1 },
        [third]: { planned: 5, visited: 1, productive: 0 },
      };
      for (const date of [first, second, third]) {
        const dto = (
          await as(d)
            .get(`/stats/distribution/visits?from=${date}&to=${date}&vehicleIds=${v.id}`)
            .expect(200)
        ).body as StatsVisitsDto;
        const stat = (measure: string) =>
          Number(dto.totals.find((cell) => cell.measure === measure)!.value);
        const phone = (await myRoutes(seller, date, date)).items[0]!;
        // planOfDay itself, from what the API serves: the stops and the day's changes.
        const union = new Set<string>();
        for (const r of date === first ? [main, side] : [main]) {
          const detail = (await as(d).get(`/routes/${r.id}`).expect(200)).body as RouteDto;
          const changes = (await changesOf(d, r.id, date)).overrides;
          const plan = planOfDay(
            {
              weekdays: detail.weekdays,
              // The archived client stays a stop of the route; he is not planned.
              stops: detail.stops
                .filter((s) => s.client.id !== gone.id)
                .map((s) => ({ clientId: s.client.id, position: s.position })),
            },
            changes.map((o) => ({ ...o, date, clientId: o.client.id })),
            date,
          );
          expect(plan.map((s) => s.clientId)).toEqual(
            idsOf((await myDay(seller, r.id, date)).stops),
          );
          for (const s of plan) union.add(s.clientId);
        }
        const want = expected[date]!;
        expect([date, union.size]).toEqual([date, want.planned]);
        expect({
          planned: stat('visitsPlanned'),
          visited: stat('plannedVisited'),
          productive: stat('plannedSuccess'),
        }).toEqual(want);
        expect({
          planned: phone.planned,
          visited: phone.visited,
          productive: phone.productive,
        }).toEqual(want);
        // The tournée reports, by seller and by truck.
        const stopsOf = { plannedStops: want.planned, visitedStops: want.visited };
        expect([date, (await reportOf(date, date, `sellerId=${seller.id}`)).rows]).toEqual([
          date,
          [expect.objectContaining(stopsOf)],
        ]);
        expect([
          date,
          (await reportOf(date, date, `by=vehicle&vehicleId=${v.id}`)).vehicleRows,
        ]).toEqual([date, [expect.objectContaining(stopsOf)]]);
      }
      // Over the three days the statistics are the sum of the days.
      const all = (
        await as(d)
          .get(`/stats/distribution/visits?from=${first}&to=${third}&vehicleIds=${v.id}`)
          .expect(200)
      ).body as StatsVisitsDto;
      expect(all.totals.find((cell) => cell.measure === 'visitsPlanned')!.value).toBe('16');
      expect((await todayOf(seller)).planned).toBe(expected[third]!.planned);
      const overSpan = { plannedStops: 16, visitedStops: 5 };
      expect((await reportOf(first, third, `sellerId=${seller.id}`)).rows).toEqual([
        expect.objectContaining(overSpan),
      ]);
      expect((await reportOf(first, third, `by=vehicle&vehicleId=${v.id}`)).vehicleRows).toEqual([
        expect.objectContaining(overSpan),
      ]);
    });
  });

  // ------------------------------------------------------------------ my routes

  describe('my routes', () => {
    it('follows the truck the seller drove on each date', async () => {
      const seller = await member(d, 'SELLER');
      const [oldTruck, newTruck] = [await truck(), await truck()];
      const [a, b, own] = [await client(), await client(), await client()];
      const onOld = await route({ vehicleId: oldTruck.id }, [a.id]);
      const onNew = await route({ vehicleId: newTruck.id }, [b.id]);
      const sellerRoute = await route({ sellerId: seller.id }, [own.id], {
        weekdays: [weekdayOf(today())],
      });
      const first = today();
      await drive(oldTruck.id, seller.id);
      await visit({ seller, vehicleId: oldTruck.id, client: a, outcome: 'SALE' });
      expect(
        (await myRoutes(seller, first, first)).items[0]!.routes.map((r) => r.id).sort(),
      ).toEqual([onOld.id, sellerRoute.id].sort());
      clock.advanceDays(2);
      await drive(newTruck.id, seller.id);
      const [second, third] = [addDays(first, 1), addDays(first, 2)];
      const page = await myRoutes(seller, first, addDays(third, 1));
      expect(page.items.map((i) => [i.date, i.routes.map((r) => r.id)])).toEqual([
        [addDays(third, 1), [onNew.id]],
        [third, [onNew.id]],
        [second, [onOld.id]],
        [first, expect.arrayContaining([onOld.id, sellerRoute.id])],
      ]);
      expect(page.items[3]).toMatchObject({ planned: 2, visited: 1, productive: 1 });
      expect(page.nextCursor).toBeNull();
      await myDay(seller, onOld.id, first);
      await myDay(seller, onNew.id, third);
      for (const [id, date] of [
        [onNew.id, first],
        [onOld.id, third],
        [sellerRoute.id, second],
      ] as const) {
        const res = await as(seller).get(`/me/routes/${id}/days/${date}`).expect(404);
        expect(errorOf(res).code).toBe(ErrorCode.ROUTE_NOT_FOUND);
      }
    });

    it('pages through 92 days with a cursor, and refuses a longer span', async () => {
      const pre = await member(d, 'PREVENDEUR');
      const r = await route({ sellerId: pre.id }, [(await client()).id]);
      const from = today();
      const to = addDays(from, 91);
      const dates: string[] = [];
      let cursor: string | null = null;
      const sizes: number[] = [];
      do {
        const page: MyRouteDayPage = await myRoutes(
          pre,
          from,
          to,
          `&limit=40${cursor ? `&cursor=${cursor}` : ''}`,
        );
        sizes.push(page.items.length);
        dates.push(...page.items.map((i) => i.date));
        cursor = page.nextCursor;
      } while (cursor);
      expect(sizes).toEqual([40, 40, 12]);
      expect(dates).toEqual(Array.from({ length: 92 }, (_, i) => addDays(to, -i)));
      expect((await myRoutes(pre, from, to)).items).toHaveLength(31);
      // Nothing before the route was created.
      expect((await myRoutes(pre, addDays(from, -10), from)).items.map((i) => i.date)).toEqual([
        from,
      ]);
      expect((await myDay(pre, r.id)).planned).toBe(1);
      for (const query of [
        `from=${from}&to=${addDays(from, 92)}`,
        `from=${to}&to=${from}`,
        `from=${from}&to=${to}&limit=101`,
        `from=${from}`,
      ]) {
        const res = await as(pre).get(`/me/routes?${query}`).expect(400);
        expect(errorOf(res).code).toBe(ErrorCode.VALIDATION_FAILED);
      }
    });

    it('is for sellers, pré-vendeurs and a team lead for himself', async () => {
      const sup = await member(d, 'SUPERVISOR');
      const seller = await member(d, 'SELLER', sup.id);
      const c = await client();
      const theirs = await route({ sellerId: seller.id }, [c.id]);
      const own = await route({ sellerId: sup.id }, [c.id]);
      expect((await myRoutes(sup, today(), today())).items[0]!.routes.map((r) => r.id)).toEqual([
        own.id,
      ]);
      await as(sup).get(`/me/routes/${theirs.id}/days/${today()}`).expect(404);
      const liv = await member(d, 'LIVREUR');
      for (const who of [liv, d]) {
        await as(who).get(`/me/routes?from=${today()}&to=${today()}`).expect(403);
        await as(who).get(`/me/routes/${theirs.id}/days/${today()}`).expect(403);
      }
    });
  });
});
