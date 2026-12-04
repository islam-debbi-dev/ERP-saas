import {
  type ClientDto,
  ErrorCode,
  type LinkedVehicleDto,
  type RouteDayViewDto,
  type RouteDto,
  type TargetsGridDto,
  type TodayDto,
  type WarehouseDto,
  type ZoneDto,
} from '@erp/shared';
import { findCommune } from '@erp/shared/communes';
import { createKit, errorOf, type Kit, type Member } from './kpi-qa-kit';

const MSILA = findCommune("M'Sila", 28)[0]!.commune;
const BOUSAADA = findCommune('Bou Saada')[0]!.commune;
const BATNA = findCommune('Batna', 5)[0]!.commune;

// The kit's routes run on Tuesdays and Wednesdays. 2027-03-09 is a Tuesday.
const P = '2027-03';
const TUE = '2027-03-09';
const WED = '2027-03-10';
const NEXT_TUE = '2027-03-16';

/**
 * Phase 40g QA (task 06q): what the app's tests and app-40g.int-spec.ts do not prove on the
 * API side. The Algiers day at midnight (UTC+1) decides "past" for a lead's day edit and for
 * the app's "today"; the app's four superviseur writes carry no Idempotency-Key, so a replay
 * after a lost answer must not change the result; road roles never reach a lead's write.
 */
describe('Debvora app (phase 40g) QA: day boundary, replays, role edges', () => {
  let k: Kit;
  let chef: Member;
  let chef2: Member;
  let supA: Member;
  let supB: Member;
  let v1: Member;
  let v2: Member;
  let pv: Member;
  let liv: Member;
  let family: string;
  let p1: string;
  let deliveryTruck: WarehouseDto;
  let pvRoute: RouteDto;
  let v2Route: RouteDto;
  let cityA2: ZoneDto;
  let aures: ZoneDto;
  let clients: ClientDto[];

  const code = (res: { status: number; body: unknown }) =>
    res.status === 200 || res.status === 201
      ? String(res.status)
      : `${res.status} ${errorOf(res).code}`;

  beforeAll(async () => {
    k = await createKit('App 40g QA', 77);
    const { as, d } = k;
    chef = await k.member('AREA_MANAGER');
    chef2 = await k.member('AREA_MANAGER');
    supA = await k.member('SUPERVISOR', chef.id);
    supB = await k.member('SUPERVISOR', chef2.id);
    v1 = await k.member('SELLER', supA.id);
    v2 = await k.member('SELLER', supB.id);
    pv = await k.member('PREVENDEUR', supA.id);
    liv = await k.member('LIVREUR', supA.id);

    family = (
      (await as(d).post('/categories', { name: 'Boissons' }, null).expect(201)).body as {
        id: string;
      }
    ).id;
    p1 = await k.product('Jus orange', family);

    clients = [];
    for (const [i, c] of [MSILA.code, MSILA.code, BOUSAADA.code, BATNA.code].entries()) {
      clients.push(await k.client(`Client ${i + 1}`, { communeCode: c }));
    }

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
    const city = async (name: string, c: number) =>
      (
        await as(d)
          .post(
            '/field-zones',
            {
              name,
              kind: 'CITY',
              parentZoneId: area[0]!.id,
              responsibleUserId: supA.id,
              communeCodes: [c],
            },
            null,
          )
          .expect(201)
      ).body as ZoneDto;
    // Supervisor A answers for two cities, as in app-40g.int-spec.ts.
    await city("Ville M'Sila", MSILA.code);
    cityA2 = await city('Ville Bou Saada', BOUSAADA.code);
    aures = (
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
        .expect(201)
    ).body as ZoneDto;

    await k.truck(v1);
    deliveryTruck = await k.truck(liv);
    await k.truck(v2);
    await as(d).put(`/users/${pv.id}/linked-vehicle`, { vehicleId: deliveryTruck.id }).expect(200);

    pvRoute = await k.route({ sellerId: pv.id }, [clients[0]!.id, clients[1]!.id]);
    v2Route = await k.route({ sellerId: v2.id }, [clients[3]!.id]);
  }, 180_000);

  afterAll(async () => {
    await k.t.close();
  });
  afterEach(() => k.clock.reset());

  // ------------------------------------------------------------ the Algiers day at midnight

  it('00:30 in Algiers is already the next day: yesterday is past, today editable', async () => {
    // 2027-03-09T23:30Z is 2027-03-10 00:30 in Algiers (UTC+1, no summer time).
    k.clock.set('2027-03-09T23:30:00.000Z');
    const today = (await k.as(pv).get('/me/today').expect(200)).body as TodayDto;
    expect(today.day).toBe(WED);

    const url = (day: string) => `/routes/${pvRoute.id}/days/${day}`;
    const yesterday = (await k.as(supA).get(url(TUE)).expect(200)).body as RouteDayViewDto;
    expect(yesterday.editable).toBe(false);
    const now = (await k.as(supA).get(url(WED)).expect(200)).body as RouteDayViewDto;
    expect(now.editable).toBe(true);

    const body = { overrides: [{ clientId: clients[2]!.id, action: 'ADD', position: null }] };
    expect(code(await k.as(supA).put(`${url(TUE)}/overrides`, body))).toBe('409 ROUTE_DAY_PAST');

    // The pré-vendeur reads his own days read only, whatever the hour.
    const mine = (await k.as(pv).get(`/me/routes/${pvRoute.id}/days/${WED}`).expect(200))
      .body as RouteDayViewDto;
    expect(mine.editable).toBe(false);
  });

  it('23:59 in Algiers is still the same day; 00:00 is the next one', async () => {
    const url = `/routes/${pvRoute.id}/days/${WED}`;
    k.clock.set('2027-03-10T22:59:00.000Z');
    expect(((await k.as(supA).get(url).expect(200)).body as RouteDayViewDto).editable).toBe(true);
    k.clock.set('2027-03-10T23:00:00.000Z');
    expect(((await k.as(supA).get(url).expect(200)).body as RouteDayViewDto).editable).toBe(false);
    expect(
      code(
        await k.as(supA).put(`${url}/overrides`, {
          overrides: [{ clientId: clients[2]!.id, action: 'ADD', position: null }],
        }),
      ),
    ).toBe('409 ROUTE_DAY_PAST');
  });

  // ------------------------------------------------------------ replays without a key

  it('linked truck: the same PUT twice gives the same answer', async () => {
    k.clock.set(WED);
    const a = await k
      .as(supA)
      .put(`/users/${pv.id}/linked-vehicle`, { vehicleId: deliveryTruck.id })
      .expect(200);
    const b = await k
      .as(supA)
      .put(`/users/${pv.id}/linked-vehicle`, { vehicleId: deliveryTruck.id })
      .expect(200);
    expect((b.body as LinkedVehicleDto).linkedVehicle?.id).toBe(deliveryTruck.id);
    expect(b.body).toEqual(a.body);
  });

  it('targets: the same PUT twice keeps one value, received unchanged', async () => {
    k.clock.set(WED);
    const cells = [
      k.cell({ userId: pv.id }, 'CAISSES', '12'),
      k.cell({ userId: pv.id }, 'CAISSES', '5', { productId: p1 }),
    ];
    await k.targets(supA, P, cells).expect(200);
    const once = (await k.as(supA).get(`/targets?period=${P}`).expect(200)).body as TargetsGridDto;
    await k.targets(supA, P, cells).expect(200);
    const twice = (await k.as(supA).get(`/targets?period=${P}`).expect(200)).body as TargetsGridDto;
    expect(twice).toEqual(once);
    expect(twice.rows.find((r) => r.id === pv.id)!.cells['total']?.caisses).toBe('12.000');
  });

  it('day edit: a replay of the same save never adds the client twice', async () => {
    k.clock.set(WED);
    const url = `/routes/${pvRoute.id}/days/${NEXT_TUE}/overrides`;
    const body = {
      overrides: [{ clientId: clients[2]!.id, action: 'ADD', position: null }],
      base: [],
    };
    expect(code(await k.as(supA).put(url, body))).toBe('200');
    const replay = code(await k.as(supA).put(url, body));
    // Either the same answer, or a refusal the app turns into a reload.
    expect(['200', `409 ${ErrorCode.ROUTE_STOPS_CHANGED}`]).toContain(replay);
    const day = (await k.as(supA).get(`/routes/${pvRoute.id}/days/${NEXT_TUE}`).expect(200))
      .body as RouteDayViewDto;
    expect(day.stops.filter((s) => s.client.id === clients[2]!.id)).toHaveLength(1);
  });

  // ------------------------------------------------------------ role edges

  it('road roles never reach a lead write, even on themselves', async () => {
    k.clock.set(WED);
    const day = `/routes/${pvRoute.id}/days/${NEXT_TUE}/overrides`;
    const add = { overrides: [{ clientId: clients[2]!.id, action: 'ADD', position: null }] };
    const table: Record<string, string[]> = {};
    for (const [name, who] of Object.entries({ v1, pv, liv })) {
      table[name] = [
        code(await k.as(who).post(`/users/${pv.id}/zone-assignment`, { zoneId: cityA2.id }, null)),
        code(await k.as(who).put(`/users/${pv.id}/linked-vehicle`, { vehicleId: null })),
        code(await k.as(who).put(day, add)),
        code(await k.targets(who, P, [k.cell({ userId: pv.id }, 'CAISSES', '99')])),
        code(await k.as(who).get(`/users/${pv.id}/linkable-vehicles`)),
        code(await k.as(who).get(`/routes/${pvRoute.id}/days/${NEXT_TUE}`)),
      ];
    }
    for (const row of Object.values(table)) {
      for (const c of row) expect(c).toMatch(/^(403 FORBIDDEN|404 [A-Z_]*NOT_FOUND)$/);
    }
  });

  it('a superviseur cannot move his own seller into a zone he does not answer for', async () => {
    k.clock.set(WED);
    const res = await k
      .as(supA)
      .post(`/users/${v1.id}/zone-assignment`, { zoneId: aures.id }, null);
    expect(code(res)).toMatch(
      /^(403 FORBIDDEN|403 ZONE_OUTSIDE_SCOPE|409 ZONE_OUTSIDE_SCOPE|400 ZONE_OUTSIDE_SCOPE)$/,
    );
    expect(errorOf(res).code).not.toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('the livreur change is for a pré-vendeur only, never a vendeur', async () => {
    k.clock.set(WED);
    const res = await k
      .as(supA)
      .put(`/users/${v1.id}/linked-vehicle`, { vehicleId: deliveryTruck.id });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it('a chef de zone outside his area: no member days, no route day, no targets row', async () => {
    k.clock.set(WED);
    expect(
      code(await k.as(chef2).get(`/users/${pv.id}/routes?from=${TUE}&to=${NEXT_TUE}`)),
    ).toMatch(/^(403 FORBIDDEN|404 [A-Z_]*NOT_FOUND)$/);
    expect(code(await k.as(chef2).get(`/routes/${pvRoute.id}/days/${NEXT_TUE}`))).toMatch(
      /^(403 FORBIDDEN|404 [A-Z_]*NOT_FOUND)$/,
    );
    const grid = await k.as(chef2).get(`/targets?period=${P}`);
    if (grid.status === 200) {
      expect((grid.body as TargetsGridDto).rows.map((r) => r.id)).not.toContain(pv.id);
    }
    // And the other way: chef cannot read supB's seller's route day.
    expect(code(await k.as(chef).get(`/routes/${v2Route.id}/days/${NEXT_TUE}`))).toMatch(
      /^(403 FORBIDDEN|404 [A-Z_]*NOT_FOUND)$/,
    );
  });

  it('a superviseur of another team: no member figures, days, history or trucks', async () => {
    k.clock.set(WED);
    for (const url of [
      `/stats/members/${pv.id}?period=${P}`,
      `/users/${pv.id}/routes?from=${TUE}&to=${NEXT_TUE}`,
      `/users/${pv.id}/zone-assignments`,
      `/users/${pv.id}/linkable-vehicles`,
      `/routes/${pvRoute.id}/days/${NEXT_TUE}/overrides`,
      `/routes/${pvRoute.id}/days/${NEXT_TUE}/candidates?search=Client`,
    ]) {
      expect([url, code(await k.as(supB).get(url))]).toEqual([
        url,
        expect.stringMatching(/^(403 FORBIDDEN|404 [A-Z_]*NOT_FOUND)$/),
      ]);
    }
  });
});
