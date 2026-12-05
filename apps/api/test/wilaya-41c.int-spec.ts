import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type AuthResponse,
  type ClientDto,
  type ClientMapDto,
  type ClientPage,
  type MyWilayasDto,
  type OrderDto,
  type OrderPage,
  type ProductDto,
  type Role,
  type RouteDto,
  type VehicleMonthsDto,
  type WarehouseDto,
  type ZoneDto,
} from '@erp/shared';
import { ClockService } from '../src/clock/clock.service';
import { StatsQueryService } from '../src/distribution-stats/stats-query.service';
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

/** 10:00 in Algiers on the day it is set to; the real time until then. */
class SetClock extends ClockService {
  private at: Date | null = null;
  override now(): Date {
    return this.at ?? new Date();
  }
  set(day: string): void {
    this.at = new Date(Date.parse(`${day}T09:00:00.000Z`));
  }
  reset(): void {
    this.at = null;
  }
}

// A year ahead of the real time: zones, trucks and their first holder rows are older.
const YEAR = new Date().getUTCFullYear() + 1;
const day = (month: number, n: number) =>
  `${YEAR}-${String(month).padStart(2, '0')}-${String(n).padStart(2, '0')}`;

interface Member {
  id: string;
  auth: { accessToken: string };
}

/** Phase 41c task 03: the wilaya filter on the lists, and the truck's 12 months. */
describe('wilaya filter and the truck over 12 months (phase 41c)', () => {
  let t: TestApp;
  const clock = new SetClock();
  let d: RegisteredTenant;
  let other: RegisteredTenant;
  let productId: string;
  let piece: string;
  let seq = 0;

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
    grantAll = true,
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
    if (grantAll) await grantAllWarehouses(t, user.id);
    const login = await t
      .http()
      .post('/auth/login')
      .set('X-Forwarded-For', `10.44.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  const zone = async (body: object, who: RegisteredTenant = d): Promise<ZoneDto> =>
    (
      await as(who)
        .post('/field-zones', { name: `Poste ${++seq}`, ...body }, null)
        .expect(201)
    ).body as ZoneDto;

  const truck = async (
    code: string,
    wilayaCode: number | null,
    driverId: string | null = null,
  ): Promise<WarehouseDto> => {
    const v = (
      await as(d)
        .post(
          '/warehouses',
          { name: `Camion ${++seq}`, code, type: 'VEHICLE', ...(wilayaCode ? { wilayaCode } : {}) },
          null,
        )
        .expect(201)
    ).body as WarehouseDto;
    if (driverId) await as(d).post(`/warehouses/${v.id}/driver`, { userId: driverId }).expect(200);
    return v;
  };

  const client = async (wilayaCode: number | null): Promise<ClientDto> =>
    (
      await as(d)
        .post(
          '/clients',
          { code: `W41-${++seq}`, name: `Client ${seq}`, ...(wilayaCode ? { wilayaCode } : {}) },
          null,
        )
        .expect(201)
    ).body as ClientDto;

  const sell = async (on: string, sellerId: string, clientId: string, qty: number) => {
    clock.set(on);
    await as(d)
      .post('/sales/quick', {
        documentDate: on,
        clientId,
        sellerId,
        lines: [{ productId, unitId: piece, qty: String(qty) }],
      })
      .expect(201);
  };

  const names = (rows: { name: string }[]) => rows.map((r) => r.name).sort();

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'Filtre wilaya', { activity: Activity.DISTRIBUTEUR });
    other = await registerTenant(t, 'Autre filtre wilaya', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    const cat = await catalogOf(t, d);
    piece = cat.units['PIECE']!.id;
    productId = (
      (
        await as(d)
          .post(
            '/products',
            {
              reference: `W41-${Date.now()}`,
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
          .expect(201)
      ).body as ProductDto
    ).id;
    await as(d)
      .post('/stock/opening', {
        lines: [{ productId, unitId: piece, qty: '5000', unitCost: '50' }],
      })
      .expect(201);
  }, 120_000);
  afterAll(() => t.close());
  afterEach(() => clock.reset());

  describe('my wilayas and the zone list', () => {
    let sup: Member;
    let supOutside: Member;

    beforeAll(async () => {
      const chef = await member(d, 'AREA_MANAGER');
      const area = await zone({
        name: 'Hodna',
        kind: 'AREA',
        wilayaCodes: [28, 5],
        responsibleUserId: chef.id,
      });
      sup = await member(d, 'SUPERVISOR', chef.id);
      await zone({
        name: 'Ville M Sila',
        kind: 'CITY',
        parentZoneId: area.id,
        wilayaCodes: [28],
        responsibleUserId: sup.id,
      });
      // A zone known only through one commune of Batna (wilaya 5).
      supOutside = await member(d, 'SUPERVISOR', chef.id);
      await zone({
        name: 'Centre Batna',
        kind: 'CITY',
        parentZoneId: area.id,
        communeCodes: [501],
        responsibleUserId: supOutside.id,
      });
      await zone({ name: 'Alger libre', kind: 'AREA', wilayaCodes: [16] });
    });

    it('the office lists the wilayas of the company; a supervisor only those of his post', async () => {
      const office = (await as(d).get('/wilayas/mine').expect(200)).body as MyWilayasDto;
      expect(office.wilayaCodes).toEqual(expect.arrayContaining([5, 16, 28]));
      expect([...office.wilayaCodes].sort((a, b) => a - b)).toEqual(office.wilayaCodes);
      const mine = (await as(sup).get('/wilayas/mine').expect(200)).body as MyWilayasDto;
      expect(mine.wilayaCodes).toEqual([28]);
    });

    it('a post known only by its communes counts for the wilaya of those communes', async () => {
      // 'Centre Batna' has communeCodes [501] and no whole wilaya.
      const mine = (await as(supOutside).get('/wilayas/mine').expect(200)).body as MyWilayasDto;
      expect(mine.wilayaCodes).toEqual([5]);
    });

    it('tenant B sees none of tenant A wilayas, and its own come from its zones', async () => {
      const empty = (await as(other).get('/wilayas/mine').expect(200)).body as MyWilayasDto;
      expect(empty.wilayaCodes).toEqual([]);
      await zone({ name: 'Communes de M Sila', kind: 'CITY', communeCodes: [2801] }, other);
      const res = (await as(other).get('/wilayas/mine').expect(200)).body as MyWilayasDto;
      expect(res.wilayaCodes).toEqual([28]);
    });

    it('the zone list keeps the zones that cover a wilaya, whole or through a commune', async () => {
      const all = (await as(d).get('/field-zones').expect(200)).body as ZoneDto[];
      expect(names(all)).toEqual(['Alger libre', 'Centre Batna', 'Hodna', 'Ville M Sila'].sort());
      const msila = (await as(d).get('/field-zones?wilayaCodes=28').expect(200)).body as ZoneDto[];
      expect(names(msila)).toEqual(['Hodna', 'Ville M Sila']);
      const batna = (await as(d).get('/field-zones?wilayaCodes=5').expect(200)).body as ZoneDto[];
      expect(names(batna)).toEqual(['Centre Batna', 'Hodna']);
      const two = (await as(d).get('/field-zones?wilayaCodes=16,28').expect(200)).body as ZoneDto[];
      expect(names(two)).toEqual(['Alger libre', 'Hodna', 'Ville M Sila']);
    });

    it('a filter never widens the scope of a supervisor', async () => {
      const own = (await as(sup).get('/field-zones').expect(200)).body as ZoneDto[];
      const filtered = (await as(sup).get('/field-zones?wilayaCodes=16,5,28').expect(200))
        .body as ZoneDto[];
      expect(names(filtered)).toEqual(names(own));
      expect(names(filtered)).not.toContain('Alger libre');
    });

    it('an empty or odd value is no filter or a clean 400', async () => {
      const empty = (await as(d).get('/field-zones?wilayaCodes=').expect(200)).body as ZoneDto[];
      expect(empty).toHaveLength(4);
      await as(d).get('/field-zones?wilayaCodes=99').expect(400);
      await as(d).get('/field-zones?wilayaCodes=abc').expect(400);
    });
  });

  describe('trucks, routes, clients and orders', () => {
    let tMsila: WarehouseDto;
    let tBatna: WarehouseDto;
    let cMsila: ClientDto;
    let cBatna: ClientDto;
    let cNone: ClientDto;

    beforeAll(async () => {
      tMsila = await truck('VAN-MSILA-41C', 28);
      tBatna = await truck('VAN-BATNA-41C', 5);
      await truck('VAN-SANS-41C', null);
      cMsila = await client(28);
      cBatna = await client(5);
      cNone = await client(null);
    });

    it('the truck list: wilayaCodes, with wilayaCode and without', async () => {
      const list = async (q: string) =>
        ((await as(d).get(`/warehouses?type=VEHICLE${q}`).expect(200)).body as WarehouseDto[])
          .map((w) => w.code)
          .sort();
      expect(await list('')).toEqual(['VAN-BATNA-41C', 'VAN-MSILA-41C', 'VAN-SANS-41C']);
      expect(await list('&wilayaCodes=28')).toEqual(['VAN-MSILA-41C']);
      expect(await list('&wilayaCodes=28,5')).toEqual(['VAN-BATNA-41C', 'VAN-MSILA-41C']);
      expect(await list('&wilayaCodes=28,5&wilayaCode=5')).toEqual(['VAN-BATNA-41C']);
      expect(await list('&wilayaCodes=28&wilayaCode=5')).toEqual([]);
      expect(await list('&wilayaCodes=')).toHaveLength(3);
    });

    it('the route list follows the wilaya of the truck', async () => {
      for (const [name, v] of [
        ['Tournée M Sila', tMsila],
        ['Tournée Batna', tBatna],
      ] as const) {
        await as(d)
          .post('/routes', { name, vehicleId: v.id, weekdays: [1] }, null)
          .expect(201);
      }
      // A route of a seller, with no truck, is outside a wilaya filter (it has no truck wilaya).
      const walker = await member(d, 'SELLER');
      await as(d)
        .post('/routes', { name: 'Tournée sans camion', sellerId: walker.id, weekdays: [2] }, null)
        .expect(201);
      const list = async (q: string) =>
        ((await as(d).get(`/routes${q}`).expect(200)).body as RouteDto[]).map((r) => r.name).sort();
      expect(await list('')).toEqual(['Tournée Batna', 'Tournée M Sila', 'Tournée sans camion']);
      expect(await list('?wilayaCodes=28')).toEqual(['Tournée M Sila']);
      expect(await list('?wilayaCodes=5,28')).toEqual(['Tournée Batna', 'Tournée M Sila']);
    });

    it('the client list and the client map follow the wilaya of the client', async () => {
      const page = async (q: string) =>
        ((await as(d).get(`/clients?limit=100${q}`).expect(200)).body as ClientPage).items
          .map((c) => c.id)
          .sort();
      const everyone = [cMsila.id, cBatna.id, cNone.id].sort();
      expect(await page('')).toEqual(expect.arrayContaining(everyone));
      expect(await page('&wilayaCodes=28')).toEqual([cMsila.id]);
      expect(await page('&wilayaCodes=28,5')).toEqual([cMsila.id, cBatna.id].sort());
      expect(await page('&wilayaCodes=')).toEqual(expect.arrayContaining(everyone));
      // Tenant B has no client of wilaya 28: nothing leaks.
      const b = (await as(other).get('/clients?wilayaCodes=28').expect(200)).body as ClientPage;
      expect(b.items).toEqual([]);
      for (const c of [cMsila, cBatna]) {
        await t
          .http()
          .patch(`/clients/${c.id}/location`)
          .set(...bearer(d.auth.accessToken))
          .send({ lat: 35.7, lng: 4.5 })
          .expect(200);
      }
      const map = async (q: string) =>
        ((await as(d).get(`/clients/map?${q}`).expect(200)).body as ClientMapDto).points.map(
          (p) => p.id,
        );
      expect((await map('')).sort()).toEqual([cMsila.id, cBatna.id].sort());
      expect(await map('wilayaCodes=28')).toEqual([cMsila.id]);
    });

    it('the order list follows the wilaya of the client', async () => {
      const make = async (c: ClientDto) =>
        (
          await as(d)
            .post('/orders', { clientId: c.id, lines: [{ productId, unitId: piece, qty: '1' }] })
            .expect(201)
        ).body as OrderDto;
      const [oM, oB, oN] = [await make(cMsila), await make(cBatna), await make(cNone)];
      const list = async (q: string) =>
        ((await as(d).get(`/orders?limit=100${q}`).expect(200)).body as OrderPage).items
          .map((o) => o.id)
          .sort();
      expect(await list('')).toEqual([oM.id, oB.id, oN.id].sort());
      expect(await list('&wilayaCodes=28')).toEqual([oM.id]);
      expect(await list('&wilayaCodes=5,28')).toEqual([oM.id, oB.id].sort());
      expect(await list('&status=DRAFT&wilayaCodes=5')).toEqual([oB.id]);
      const b = (await as(other).get('/orders?wilayaCodes=28').expect(200)).body as OrderPage;
      expect(b.items).toEqual([]);
    });
  });

  describe('GET /stats/distribution/vehicles/:id/months', () => {
    it('12 months of one truck from one engine run: figures, target %, drivers', async () => {
      const first = await member(d, 'SELLER');
      const second = await member(d, 'SELLER');
      const v = await truck('VAN-12M-41C', 28, first.id);
      const c = await client(28);
      // Another truck sells too: the filtered run must leave its rows out and keep ours the same.
      const rival = await member(d, 'SELLER');
      const rivalTruck = await truck('VAN-RIVAL-41C', 28, rival.id);
      await sell(day(1, 12), rival.id, c.id, 7);
      await sell(day(3, 12), rival.id, c.id, 3);
      // Two months of sales on the truck; the second driver takes it over in between.
      await sell(day(1, 10), first.id, c.id, 10);
      clock.set(day(2, 1));
      await as(d).post(`/warehouses/${v.id}/driver`, { userId: second.id }).expect(200);
      await sell(day(3, 10), second.id, c.id, 20);
      // The truck's target for March: CA TTC 5000 (a truck target of phase 41a).
      await asTenant(d.tenantId, () =>
        t.prisma.db.salesTarget.create({
          data: {
            tenantId: d.tenantId,
            periodStart: new Date(`${YEAR}-03-01T00:00:00.000Z`),
            metric: 'CA_TTC',
            targetValue: '5000',
            vehicleId: v.id,
          },
        }),
      );
      clock.set(day(4, 5));
      const res = (
        await as(d).get(`/stats/distribution/vehicles/${v.id}/months?to=${YEAR}-04-01`).expect(200)
      ).body as VehicleMonthsDto;
      expect(res.months).toHaveLength(12);
      expect(res.months[0]!.month).toBe(`${YEAR - 1}-05-01`);
      expect(res.months.at(-1)!.month).toBe(`${YEAR}-04-01`);
      const by = (m: string) => res.months.find((x) => x.month === m)!;
      // 10 pieces at 119 DA TTC.
      expect(by(`${YEAR}-01-01`).caTtc.value).toBe('1190.00');
      expect(by(`${YEAR}-02-01`).caTtc.value).toBe('0.00');
      expect(by(`${YEAR}-03-01`).caTtc.value).toBe('2380.00');
      expect(by(`${YEAR}-03-01`).objective).toMatchObject({
        metric: 'CA_TTC',
        target: '5000.00',
        achieved: '2380.00',
        pct: '47.6',
      });
      expect(by(`${YEAR}-01-01`).objective).toBeNull();
      // The same figure as the statistics' own by-vehicle view for March.
      const march = (
        await as(d)
          .get(
            `/stats/distribution/by-vehicle?from=${YEAR}-03-01&to=${YEAR}-03-31&vehicleIds=${v.id}`,
          )
          .expect(200)
      ).body as { rows: { cells: { measure: string; value: string | null }[] }[] };
      expect(march.rows[0]!.cells.find((x) => x.measure === 'caTtc')!.value).toBe(
        by(`${YEAR}-03-01`).caTtc.value,
      );
      expect(res.vehicle.code).toBe('VAN-12M-41C');
      // Pushing `vehicleIds` into the fact scans changes nothing: the truck's cells of a run
      // filtered on it are those of an unfiltered run grouped by month and truck (41c fix 6).
      const engine = t.app.get(StatsQueryService);
      const runBy = (sets: ('month' | 'vehicle')[][], vehicleIds?: string[]) =>
        asTenant(d.tenantId, () =>
          engine.run({
            range: { from: `${YEAR - 1}-05-01`, to: `${YEAR}-04-30` },
            measures: ['caTtc', 'caisses', 'visitsDone'],
            sets,
            filters: vehicleIds ? { vehicleIds } : {},
            reach: { warehouseIds: null, defaultWarehouseId: null },
            finance: true,
          }),
        );
      const filtered = await runBy([['month']], [v.id]);
      const everyone = await runBy([['month', 'vehicle']]);
      const ofTruck = everyone.sets[0]!.filter((r) => r.keys[1] === v.id);
      expect(ofTruck.length).toBeGreaterThan(0);
      for (const r of ofTruck) {
        expect(filtered.sets[0]!.find((x) => x.keys[0] === r.keys[0])!.cells).toEqual(r.cells);
      }
      expect(everyone.sets[0]!.some((r) => r.keys[1] === rivalTruck.id)).toBe(true);
      expect(filtered.sets[0]!.reduce((n, r) => n + Number(r.cells[0]!.value), 0)).toBe(
        ofTruck.reduce((n, r) => n + Number(r.cells[0]!.value), 0),
      );
      // The drivers timeline: who drove it and when, oldest first.
      expect(res.drivers.map((x) => x.name)).toEqual([
        expect.stringContaining('SELLER'),
        expect.stringContaining('SELLER'),
      ]);
      expect(res.drivers[0]!.to).toBe(res.drivers[1]!.from);
      expect(res.drivers[1]!.to).toBeNull();
    });

    it('a truck outside the reach, another tenant and an unknown id are not found', async () => {
      const v = await truck('VAN-HORS-41C', 5);
      // A supervisor sees the truck his team drives, and not another one.
      const sup = await member(d, 'SUPERVISOR', undefined, false);
      const mine = await member(d, 'SELLER', sup.id);
      const mineTruck = await truck('VAN-EQUIPE-41C', 5, mine.id);
      await as(sup).get(`/stats/distribution/vehicles/${mineTruck.id}/months`).expect(200);
      await as(sup).get(`/stats/distribution/vehicles/${v.id}/months`).expect(404);
      await as(other).get(`/stats/distribution/vehicles/${v.id}/months`).expect(404);
      await as(d).get(`/stats/distribution/vehicles/${randomUUID()}/months`).expect(404);
      await as(d).get('/stats/distribution/vehicles/not-an-id/months').expect(400);
      await as(d).get(`/stats/distribution/vehicles/${v.id}/months?to=2026-05-15`).expect(400);
    });
  });
});
