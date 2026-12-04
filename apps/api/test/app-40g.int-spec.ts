import { writeFileSync } from 'node:fs';
import {
  Activity,
  type ClientDto,
  type ClientSegmentDto,
  ErrorCode,
  type LinkedVehicleDto,
  type LinkedVehicleRef,
  type MeDeliveriesDto,
  type MyRouteDayPage,
  type OrderDto,
  type OrderPage,
  type RouteDayViewDto,
  type RouteDto,
  type SellerOptionDto,
  type StatsMemberDto,
  type TargetsGridDto,
  type TeamHomeDto,
  type TodayDto,
  type WarehouseDto,
  type ZoneDto,
} from '@erp/shared';
import { findCommune } from '@erp/shared/communes';
import { registerTenant } from './helpers';
import { createKit, errorOf, type Kit, type Line, type Member, type Who } from './kpi-qa-kit';

const town = (name: string, wilaya: number) => findCommune(name, wilaya)[0]!.commune;
const MSILA = town("M'Sila", 28);
const BOUSAADA = findCommune('Bou Saada')[0]!.commune;
const BATNA = town('Batna', 5);

// 2027-03-10 is a Wednesday; the kit's routes run on Tuesdays and Wednesdays.
const P = '2027-03';
const TUE = '2027-03-09';
const TODAY = '2027-03-10';
const THU = '2027-03-11';
const NEXT_TUE = '2027-03-16';
const FROM = '2027-03-03';
const TO = '2027-03-17';

/**
 * Phase 40g: every call the Debvora app makes, for the role that makes it, with its scope
 * (task 01). One company: a chef de zone over two supervisors; supervisor A leads a vendeur
 * on his truck, two pré-vendeurs linked to a livreur's truck, and that livreur. A second chef
 * and supervisor B are the "other team". Set APP_SAMPLES_OUT to a file path to write the
 * answers the app reads, as sample JSON for the app workers (seeded test data only).
 */
describe('Debvora app (phase 40g): what each role reads and does', () => {
  let k: Kit;
  let chef: Member;
  let chef2: Member;
  let supA: Member;
  let supB: Member;
  let v1: Member;
  let v2: Member;
  let pv: Member;
  let pv2: Member;
  let liv: Member;
  let p1: string;
  let p2: string;
  let family: string;
  let vanTruck: WarehouseDto;
  let deliveryTruck: WarehouseDto;
  let otherTruck: WarehouseDto;
  let vanRoute: RouteDto;
  let pvRoute: RouteDto;
  let pv2Route: RouteDto;
  let canal: ClientSegmentDto;
  let cityA: ZoneDto;
  let cityA2: ZoneDto;
  let clients: ClientDto[];
  const samples: Record<string, unknown> = {};

  const FORBIDDEN = `403 ${ErrorCode.FORBIDDEN}`;

  /** Reads `url` as `who` on TODAY, keeps the answer as a sample under `name`. */
  const read = async <T>(who: Who, url: string, name?: string): Promise<T> => {
    k.clock.set(TODAY);
    const res = await k.as(who).get(url);
    if (res.status !== 200) throw new Error(`${url}: ${res.status} ${res.text}`);
    if (name) samples[name] = { request: `GET ${url}`, response: res.body as unknown };
    return res.body as T;
  };
  const status = async (who: Who, url: string) => {
    k.clock.set(TODAY);
    const res = await k.as(who).get(url);
    return res.status === 200 ? '200' : `${res.status} ${errorOf(res).code}`;
  };
  const x = (n: string): Line => [p1, k.carton, n];

  beforeAll(async () => {
    k = await createKit('App 40g', 74);
    const { as, d } = k;
    chef = await k.member('AREA_MANAGER');
    chef2 = await k.member('AREA_MANAGER');
    supA = await k.member('SUPERVISOR', chef.id);
    supB = await k.member('SUPERVISOR', chef2.id);
    v1 = await k.member('SELLER', supA.id);
    v2 = await k.member('SELLER', supB.id);
    pv = await k.member('PREVENDEUR', supA.id);
    pv2 = await k.member('PREVENDEUR', supA.id);
    liv = await k.member('LIVREUR', supA.id);

    family = (
      (await as(d).post('/categories', { name: 'Boissons' }, null).expect(201)).body as {
        id: string;
      }
    ).id;
    p1 = await k.product('Jus orange', family);
    p2 = await k.product('Eau 1,5 L', family);
    canal = (
      await as(d).post('/client-segments', { code: 'DET', name: 'Détail' }, null).expect(201)
    ).body as ClientSegmentDto;

    clients = [];
    for (const [i, code] of [MSILA.code, MSILA.code, MSILA.code, BOUSAADA.code].entries()) {
      clients.push(await k.client(`Client ${i + 1}`, { communeCode: code }));
    }
    await k.locate(clients[0]!, '35.700001', '4.540001');

    // Zones: chef's area over both towns; supervisor A answers for two cities in it.
    await as(d)
      .post(
        '/field-zones',
        {
          name: 'Zone Hodna',
          kind: 'AREA',
          responsibleUserId: chef.id,
          communeCodes: [MSILA.code, BOUSAADA.code],
        },
        null,
      )
      .expect(201);
    const area = (await as(d).get('/field-zones').expect(200)).body as ZoneDto[];
    const city = async (name: string, code: number) =>
      (
        await as(d)
          .post(
            '/field-zones',
            {
              name,
              kind: 'CITY',
              parentZoneId: area[0]!.id,
              responsibleUserId: supA.id,
              communeCodes: [code],
            },
            null,
          )
          .expect(201)
      ).body as ZoneDto;
    cityA = await city("Ville M'Sila", MSILA.code);
    cityA2 = await city('Ville Bou Saada', BOUSAADA.code);
    await as(d)
      .post(
        '/field-zones',
        {
          name: 'Zone Aurès',
          kind: 'AREA',
          responsibleUserId: chef2.id,
          communeCodes: [BATNA.code],
        },
        null,
      )
      .expect(201);

    // Trucks: the vendeur drives his own; the livreur drives the pré-vendeurs' one.
    vanTruck = await k.truck(v1);
    deliveryTruck = await k.truck(liv);
    otherTruck = await k.truck(v2);
    await as(d).put(`/users/${pv.id}/linked-vehicle`, { vehicleId: deliveryTruck.id }).expect(200);
    await as(d).put(`/users/${pv2.id}/linked-vehicle`, { vehicleId: deliveryTruck.id }).expect(200);

    const ids = clients.map((c) => c.id);
    vanRoute = await k.route({ vehicleId: vanTruck.id }, [ids[0]!, ids[1]!], {
      segmentId: canal.id,
    });
    pvRoute = await k.route({ sellerId: pv.id }, [ids[2]!, ids[1]!], { segmentId: canal.id });
    pv2Route = await k.route({ sellerId: pv2.id }, [ids[3]!]);

    // Targets of the month, entered by supervisor A for his people.
    k.clock.set(TODAY);
    await k
      .targets(supA, P, [
        k.cell({ userId: v1.id }, 'CA_TTC', '28560'),
        k.cell({ userId: v1.id }, 'CAISSES', '10'),
        k.cell({ userId: v1.id }, 'NB_BL', '8'),
        k.cell({ userId: v1.id }, 'CAISSES', '6', { productId: p1 }),
        k.cell({ userId: v1.id }, 'CAISSES', '4', { productId: p2 }),
        k.cell({ userId: pv.id }, 'CAISSES', '12'),
        k.cell({ userId: pv.id }, 'CAISSES', '12', { categoryId: family }),
      ])
      .expect(200);

    // Activity: a sale on Tuesday and one today, a visit with no sale today.
    await k.sell(TUE, v1, clients[0]!, [x('2')]);
    const sold = await k.sell(TODAY, v1, clients[1]!, [x('1'), [p2, k.carton, '1']]);
    k.clock.set(TODAY);
    await k.visit(TODAY, v1, clients[0]!, { vehicleId: vanTruck.id });
    // The app records the visit of a stop itself (phase 39 visit sheet).
    await k.visit(TODAY, v1, clients[1]!, {
      vehicleId: vanTruck.id,
      outcome: 'SALE',
      reason: undefined,
      saleId: sold.id,
      startedAt: `${TODAY}T10:00:00.000Z`,
    });
    await k.sell(TODAY, v2, clients[3]!, [x('1')]);
  }, 180_000);

  afterAll(async () => {
    const out = process.env['APP_SAMPLES_OUT'];
    if (out) writeFileSync(out, `${JSON.stringify(samples, null, 2)}\n`);
    await k.t.close();
  });
  afterEach(() => k.clock.reset());

  // ------------------------------------------------------------------ rights

  it('every role on the endpoints the app reads', async () => {
    const urls = {
      today: '/me/today',
      routes: `/me/routes?from=${FROM}&to=${TO}`,
      meDay: '/me/day',
      deliveries: `/me/deliveries?date=${THU}`,
      home: `/stats/home?period=${P}`,
      objectives: `/stats/objectives?period=${P}`,
      self: (m: Member) => `/stats/members/${m.id}?period=${P}`,
      v1: `/stats/members/${v1.id}?period=${P}`,
      v1Routes: `/users/${v1.id}/routes?from=${FROM}&to=${TO}`,
      sellers: '/users/sellers',
      zones: '/field-zones',
      targets: `/targets?period=${P}`,
      linkable: `/users/${pv.id}/linkable-vehicles`,
    };
    const table: Record<string, string[]> = {};
    const people = { v1, pv, liv, supA, chef, supB, chef2 };
    for (const [name, who] of Object.entries(people)) {
      table[name] = [
        await status(who, urls.today),
        await status(who, urls.routes),
        await status(who, urls.meDay),
        await status(who, urls.deliveries),
        await status(who, urls.home),
        await status(who, urls.objectives),
        await status(who, urls.self(who)),
        await status(who, urls.v1),
        await status(who, urls.v1Routes),
        await status(who, urls.sellers),
        await status(who, urls.zones),
        await status(who, urls.targets),
        await status(who, urls.linkable),
      ];
    }
    const no = FORBIDDEN;
    expect(table).toEqual({
      //      today  routes meDay  deliv  home   object self   v1     v1Rout sellrs zones  target linkable
      v1: ['200', '200', '200', '200', no, '200', '200', '200', '200', no, no, '200', no],
      pv: ['200', '200', '200', no, no, '200', '200', no, no, no, no, '200', no],
      liv: ['200', no, '200', '200', no, no, no, no, no, no, no, no, no],
      supA: [
        '200',
        '200',
        '200',
        no,
        '200',
        '200',
        '200',
        '200',
        '200',
        '200',
        '200',
        '200',
        '200',
      ],
      chef: [
        '200',
        '200',
        '200',
        no,
        '200',
        '200',
        '200',
        '200',
        '200',
        '200',
        '200',
        '200',
        '200',
      ],
      supB: ['200', '200', '200', no, '200', '200', '200', no, no, '200', '200', '200', no],
      chef2: ['200', '200', '200', no, '200', '200', '200', no, no, '200', '200', '200', no],
    });
  }, 60_000);

  it('keeps another company out of every endpoint the app reads', async () => {
    const other = await registerTenant(k.t, 'App 40g autre', { activity: Activity.DISTRIBUTEUR });
    for (const url of [
      `/stats/members/${v1.id}?period=${P}`,
      `/users/${v1.id}/routes?from=${FROM}&to=${TO}`,
      `/me/routes/${vanRoute.id}/days/${TODAY}`,
      `/routes/${vanRoute.id}/days/${TODAY}`,
      `/users/${pv.id}/linkable-vehicles`,
    ]) {
      expect(await status(other, url)).toMatch(/^(403 FORBIDDEN|404 [A-Z_]*NOT_FOUND)$/);
    }
  });

  // ------------------------------------------------------------------ vendeur home

  it("vendeur home: today's route with its canal and stops, the dated routes, his month", async () => {
    const today = await read<TodayDto>(v1, '/me/today', 'vendeur.today');
    expect(today.routes).toEqual([
      {
        id: vanRoute.id,
        name: vanRoute.name,
        segment: { id: canal.id, code: 'DET', name: 'Détail' },
      },
    ]);
    expect(today.stops.map((s) => s.client.commune)).toEqual([MSILA.fr, MSILA.fr]);
    expect([today.planned, today.visited]).toEqual([2, 2]);

    const page = await read<MyRouteDayPage>(
      v1,
      `/me/routes?from=${FROM}&to=${TO}`,
      'vendeur.routes',
    );
    // Past and next 7 days, newest first: only the days the route runs.
    expect(page.items.map((i) => i.date)).toEqual([TO, NEXT_TUE, TODAY, TUE, FROM]);
    expect(page.items.find((i) => i.date === TODAY)).toMatchObject({
      planned: 2,
      visited: 2,
      productive: 1,
    });
    expect(page.items.find((i) => i.date === NEXT_TUE)).toMatchObject({ planned: 2, visited: 0 });

    const day = await read<RouteDayViewDto>(
      v1,
      `/me/routes/${vanRoute.id}/days/${TODAY}`,
      'vendeur.routeDay',
    );
    expect(day.stops.map((s) => [s.position, s.client.id, s.status])).toEqual([
      [1, clients[0]!.id, 'VISITED_NO_SALE'],
      [2, clients[1]!.id, 'VISITED_SALE'],
    ]);
    // He never edits a day; a past day is read only for everyone.
    expect(day.editable).toBe(false);

    const me = await read<StatsMemberDto>(
      v1,
      `/stats/members/${v1.id}?period=${P}`,
      'vendeur.member',
    );
    expect(me.member.id).toBe(v1.id);
    expect(me.member.target).toMatchObject({ basis: 'CA_TTC', objectif: '28560.00' });
    expect(me.member.target.percent).not.toBeNull();
    expect(me.member.nbBl).toBe('2');
    expect(me.calendar.left).toBeGreaterThan(0);
    const juice = me.products.find((p) => p.id === p1)!;
    expect(juice.caisses).toMatchObject({ objectif: '6.000', realisation: '3.000' });
    expect(juice.caisses.percent).not.toBeNull();
    expect(juice.caisses.remainingPerDay).not.toBeNull();
    await read(v1, `/stats/objectives?period=${P}`, 'vendeur.objectives');
  });

  // ------------------------------------------------------------------ pré-vendeur

  it('pré-vendeur: his route, his month, and "livrée le <date> par <livreur>" after confirm', async () => {
    const today = await read<TodayDto>(pv, '/me/today', 'prevendeur.today');
    expect(today.vehicle).toBeNull();
    expect(today.routes.map((r) => r.id)).toEqual([pvRoute.id]);
    await read(pv, `/me/routes?from=${FROM}&to=${TO}`, 'prevendeur.routes');
    await read(pv, `/stats/members/${pv.id}?period=${P}`, 'prevendeur.member');

    k.clock.set(TODAY);
    const order = (
      await k
        .as(pv)
        .post('/orders', {
          clientId: clients[2]!.id,
          lines: [{ productId: p1, unitId: k.carton, qty: '2' }],
        })
        .expect(201)
    ).body as OrderDto;
    const res = await k.as(pv).post(`/orders/${order.id}/confirm`).expect(200);
    const confirmed = res.body as OrderDto;
    samples['prevendeur.orderConfirm'] = {
      request: `POST /orders/${order.id}/confirm`,
      response: confirmed,
    };
    expect(confirmed.status).toBe('CONFIRMED');
    expect(confirmed.requestedDate).toBe(THU);
    expect(confirmed.livreur).toEqual({ id: liv.id, fullName: expect.any(String) as string });
    expect(confirmed.deliveryVehicle?.id).toBe(deliveryTruck.id);

    await k.visit(TODAY, pv, clients[2]!, {
      outcome: 'ORDER',
      reason: undefined,
      orderId: confirmed.id,
    });
    const mine = await read<OrderPage>(
      pv,
      `/orders?confirmedFrom=${TODAY}&confirmedTo=${TODAY}`,
      'prevendeur.ordersToday',
    );
    expect(mine.items.map((o) => o.id)).toEqual([confirmed.id]);
    const day = await read<RouteDayViewDto>(pv, `/me/routes/${pvRoute.id}/days/${TODAY}`);
    expect(day.stops.find((s) => s.client.id === clients[2]!.id)?.status).toBe('VISITED_ORDER');

    // No truck, no versement, no van sale.
    k.clock.set(TODAY);
    for (const [url, body] of [
      [
        '/sales/quick',
        { clientId: clients[2]!.id, lines: [{ productId: p1, unitId: k.carton, qty: '1' }] },
      ],
      ['/payments', { clientId: clients[2]!.id, amount: '100', method: 'CASH' }],
    ] as const) {
      const refused = await k.as(pv).post(url, body);
      expect(`${refused.status} ${errorOf(refused).code}`).toBe(FORBIDDEN);
    }
  });

  // ------------------------------------------------------------------ livreur

  it("livreur: the day's deliveries grouped by pré-vendeur, in route order", async () => {
    k.clock.set(TODAY);
    for (const [who, c] of [
      [pv2, clients[3]!],
      [pv, clients[1]!],
    ] as const) {
      const o = (
        await k
          .as(who)
          .post('/orders', {
            clientId: c.id,
            lines: [{ productId: p2, unitId: k.carton, qty: '1' }],
          })
          .expect(201)
      ).body as OrderDto;
      await k.as(who).post(`/orders/${o.id}/confirm`).expect(200);
    }
    const day = await read<MeDeliveriesDto>(
      liv,
      `/me/deliveries?date=${THU}`,
      'livreur.deliveries',
    );
    const groups = day.groups.map((g) => ({
      who: g.preVendeur?.id ?? null,
      clients: g.orders.map((o) => [o.position, o.client.id]),
    }));
    expect(groups).toEqual(
      expect.arrayContaining([
        {
          who: pv.id,
          clients: [
            [1, clients[2]!.id],
            [2, clients[1]!.id],
          ],
        },
        { who: pv2.id, clients: [[1, clients[3]!.id]] },
      ]),
    );
    expect(day.orderCount).toBe(3);
    const second = await read<TodayDto>(pv2, '/me/today');
    expect(second.routes.map((r) => r.id)).toEqual([pv2Route.id]);
  });

  // ------------------------------------------------------------------ superviseur

  it('superviseur home, member page and the lists behind his actions', async () => {
    // The person rows of 40g; since 41b the default is by truck and post (by=carrier).
    const home = await read<TeamHomeDto>(
      supA,
      `/stats/home?period=${P}&by=person`,
      'superviseur.home',
    );
    expect(home.kind).toBe('team');
    // One card per seller or pré-vendeur; the livreur has none.
    expect(home.members.map((m) => m.id).sort()).toEqual([v1.id, pv.id, pv2.id].sort());
    await read(supA, `/stats/members/${v1.id}?period=${P}`, 'superviseur.member');
    await read(supA, `/users/${v1.id}/routes?from=${FROM}&to=${TO}`, 'superviseur.memberRoutes');

    const sellers = await read<SellerOptionDto[]>(
      supA,
      '/users/sellers?orderTakers=true',
      'superviseur.sellers',
    );
    expect(sellers.find((s) => s.id === pv.id)?.linkedVehicle).toEqual({
      id: deliveryTruck.id,
      name: deliveryTruck.name,
      driver: { id: liv.id, fullName: expect.any(String) as string },
    });
    expect(sellers.map((s) => s.id)).not.toContain(v2.id);
    expect(home.counters.ordersToAssign).not.toBeNull();
    await read(supA, '/orders?toAssign=true', 'superviseur.ordersToAssign');
  });

  it('superviseur action: change the livreur of a pré-vendeur (his delivery truck)', async () => {
    const trucks = await read<LinkedVehicleRef[]>(
      supA,
      `/users/${pv.id}/linkable-vehicles`,
      'superviseur.linkableVehicles',
    );
    expect(trucks.map((t) => t.id)).toEqual(expect.arrayContaining([deliveryTruck.id]));
    expect(trucks.map((t) => t.id)).not.toContain(otherTruck.id);

    k.clock.set(TODAY);
    const off = await k
      .as(supA)
      .put(`/users/${pv.id}/linked-vehicle`, { vehicleId: null })
      .expect(200);
    expect((off.body as LinkedVehicleDto).linkedVehicle).toBeNull();
    const back = await k
      .as(supA)
      .put(`/users/${pv.id}/linked-vehicle`, { vehicleId: deliveryTruck.id })
      .expect(200);
    samples['superviseur.setLinkedVehicle'] = {
      request: `PUT /users/${pv.id}/linked-vehicle`,
      body: { vehicleId: deliveryTruck.id },
      response: back.body as unknown,
    };
    // Another team's lead cannot, nor onto another team's truck.
    const refused = await k.as(supB).put(`/users/${pv.id}/linked-vehicle`, { vehicleId: null });
    expect(`${refused.status} ${errorOf(refused).code}`).toBe(FORBIDDEN);
    const foreign = await k
      .as(supA)
      .put(`/users/${pv.id}/linked-vehicle`, { vehicleId: otherTruck.id });
    expect(`${foreign.status} ${errorOf(foreign).code}`).toBe(FORBIDDEN);
  });

  it('superviseur action: move a vendeur to another zone', async () => {
    const zones = await read<ZoneDto[]>(supA, '/field-zones', 'superviseur.zones');
    expect(zones.map((z) => z.id).sort()).toEqual([cityA.id, cityA2.id].sort());
    k.clock.set(TODAY);
    await k
      .as(supA)
      .post(`/users/${v1.id}/zone-assignment`, { zoneId: cityA.id }, null)
      .expect(201);
    const moved = await k
      .as(supA)
      .post(`/users/${v1.id}/zone-assignment`, { zoneId: cityA2.id }, null)
      .expect(201);
    samples['superviseur.zoneAssignment'] = {
      request: `POST /users/${v1.id}/zone-assignment`,
      body: { zoneId: cityA2.id },
      response: moved.body as unknown,
    };
    await read(supA, `/users/${v1.id}/zone-assignments`, 'superviseur.zoneHistory');
    const refused = await k
      .as(supB)
      .post(`/users/${v1.id}/zone-assignment`, { zoneId: cityA.id }, null);
    expect(`${refused.status} ${errorOf(refused).code}`).toBe(FORBIDDEN);
  });

  it('superviseur action: edit one day of a route, today or later, never a past day', async () => {
    const url = (day: string) => `/routes/${pvRoute.id}/days/${day}`;
    const day = await read<RouteDayViewDto>(supA, url(NEXT_TUE), 'superviseur.routeDay');
    expect(day.editable).toBe(true);
    await read(supA, `${url(NEXT_TUE)}/candidates?search=Client`, 'superviseur.routeDayCandidates');
    await read(supA, `${url(NEXT_TUE)}/overrides`, 'superviseur.routeDayOverrides');
    k.clock.set(TODAY);
    const body = { overrides: [{ clientId: clients[0]!.id, action: 'ADD', position: null }] };
    const saved = await k
      .as(supA)
      .put(`${url(NEXT_TUE)}/overrides`, body)
      .expect(200);
    samples['superviseur.putRouteDayOverrides'] = {
      request: `PUT ${url(NEXT_TUE)}/overrides`,
      body,
      response: saved.body as unknown,
    };
    const past = await k.as(supA).put(`${url(TUE)}/overrides`, body);
    expect(`${past.status} ${errorOf(past).code}`).toBe('409 ROUTE_DAY_PAST');
    const other = await k.as(supB).put(`${url(NEXT_TUE)}/overrides`, body);
    expect(`${other.status} ${errorOf(other).code}`).toMatch(
      /^(403 FORBIDDEN|404 [A-Z_]*NOT_FOUND)$/,
    );
  });

  it('superviseur action: targets of one member, families then products', async () => {
    const grid = await read<TargetsGridDto>(supA, `/targets?period=${P}`, 'superviseur.targets');
    expect(grid.canEdit).toBe(true);
    const row = grid.rows.find((r) => r.id === v1.id)!;
    expect(row.cells['total']).toEqual({ caisses: '10.000', da: '28560.00', nbBl: '8' });
    const fam = grid.columns.find((c) => c.kind === 'FAMILY' && c.scope?.categoryId === family)!;
    const prod = grid.columns.find((c) => c.kind === 'PRODUCT' && c.scope?.productId === p1)!;
    expect(prod.parentKey).toBe(fam.key);
    expect(grid.rows.map((r) => r.id)).not.toContain(v2.id);

    k.clock.set(TODAY);
    const body = { cells: [k.cell({ userId: v1.id }, 'CAISSES', '7', { productId: p1 })] };
    const put = await k.as(supA).put(`/targets?period=${P}`, body).expect(200);
    samples['superviseur.putTargets'] = {
      request: `PUT /targets?period=${P}`,
      body,
      response: put.body as unknown,
    };
    const refused = await k.targets(supB, P, body.cells);
    expect(`${refused.status} ${errorOf(refused).code}`).toBe(FORBIDDEN);
  });

  // ------------------------------------------------------------------ chef de zone

  it('chef de zone home: ranking, communes with a point, member pages of his area only', async () => {
    const home = await read<{
      kind: string;
      ranking: { id: string | null }[];
      communes: { code: number | null; point: unknown }[];
      mapAvailable: boolean;
    }>(chef, `/stats/home?period=${P}&by=person`, 'chefDeZone.home');
    expect(home.kind).toBe('area');
    expect(home.ranking.map((r) => r.id)).toEqual([supA.id]);
    expect(home.mapAvailable).toBe(true);
    expect(home.communes.find((c) => c.code === MSILA.code)?.point).toEqual({
      lat: 35.700001,
      lng: 4.540001,
    });
    expect(home.communes.map((c) => c.code)).not.toContain(BATNA.code);
    await read(chef, `/stats/members/${pv.id}?period=${P}`, 'chefDeZone.member');
    expect(await status(chef2, `/stats/members/${pv.id}?period=${P}`)).toBe(FORBIDDEN);
  });
});
