import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import pg from 'pg';
import {
  Activity,
  type AuthResponse,
  type ClientDto,
  type ObjectivesDto,
  type ProductDto,
  type Role,
  type StatsHomeDto,
  type StatsOverviewDto,
  type VehicleTypeDto,
  type WarehouseDto,
  type ZoneDto,
} from '@erp/shared';
import { findCommune } from '@erp/shared/communes';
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

/** 10:00 in Algiers on the day it is set to; the real time until then. */
class SetClock extends ClockService {
  private at: Date | null = null;
  override now(): Date {
    return this.at ?? new Date();
  }
  set(day: string): void {
    this.at = new Date(Date.parse(`${day}T09:00:00.000Z`));
  }
}

// A year ahead of the real time: the zones (and their first holder rows) are older.
const MONTH = `${new Date().getUTCFullYear() + 1}-04`;
const day = (n: number) => `${MONTH}-${String(n).padStart(2, '0')}`;
const RANGE = `from=${MONTH}-01&to=${MONTH}-28`;
const MSILA_TOWN = findCommune("M'Sila", 28)[0]!.commune;

interface Member {
  id: string;
  fullName: string;
  auth: AuthResponse;
}
type Who = { auth: { accessToken: string } };

/** Every SQL text sent to Postgres while `fn` runs. */
async function statementsOf<T>(fn: () => Promise<T>): Promise<{ result: T; sql: string[] }> {
  const sql: string[] = [];
  const original = Reflect.get(pg.Client.prototype, 'query') as (...a: unknown[]) => unknown;
  const spy = jest.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
    this: pg.Client,
    ...args: unknown[]
  ) {
    const first = args[0] as string | { text?: string };
    sql.push(typeof first === 'string' ? first : (first?.text ?? ''));
    return original.apply(this, args);
  });
  try {
    return { result: await fn(), sql };
  } finally {
    spy.mockRestore();
  }
}
/** The statements that read who holds which post now (`postsHeldByAt`), engine facts left out. */
const heldReads = (sql: string[]) =>
  sql.filter((q) => q.includes('DISTINCT ON (r."zoneId")') && !q.startsWith('WITH "fact_'));

/**
 * Phase 41b fixes (task 04). One month, one clock. Every sale is one piece, 100 HT = 119 TTC.
 *
 * - chef X, whose area AX has no holder until the 10th: supervisor S1 holds the city Orphan
 *   (no parent area), seller s1 drives T1 and sells on the 3rd: frozen city Orphan, area null;
 * - chef Y holds the area AY; supervisor S2 holds no city until the 10th (then Late); seller s2
 *   drives T2 and sells on the 3rd: frozen city null, area AY;
 * - chef Z holds the area AZ; the city Interim, inside the area BZ of chef W, is held by
 *   supervisor S3 (seller s3, truck T3, one sale on the 3rd), then by chef Z from the 12th, who
 *   so holds an area post and a city post of another area.
 */
describe('statistics by post, fixes (phase 41b, task 04)', () => {
  let t: TestApp;
  const clock = new SetClock();
  let d: RegisteredTenant;
  let seq = 0;
  let productId: string;
  let piece: string;
  let owner: Who;
  let manager: Member;
  let chefX: Member;
  let chefY: Member;
  let chefZ: Member;
  let chefW: Member;
  let s1sup: Member;
  let s2sup: Member;
  let s3sup: Member;
  let areaX: ZoneDto;
  let areaY: ZoneDto;
  let areaB: ZoneDto;
  let orphan: ZoneDto;
  let late: ZoneDto;
  let interim: ZoneDto;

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
  });

  const member = async (role: Role, managerId?: string, depots = false): Promise<Member> => {
    const email = uniqueEmail(role.toLowerCase().replace('_', '-'));
    const n = ++seq;
    const fullName = `${role} ${n}`;
    const user = await asTenant(d.tenantId, async () =>
      t.prisma.db.user.create({
        data: {
          tenantId: d.tenantId,
          email,
          passwordHash: await argon2.hash('Password123!'),
          fullName,
          role,
          ...(managerId ? { managerId } : {}),
        },
      }),
    );
    if (depots) await grantAllWarehouses(t, user.id);
    const login = await t
      .http()
      .post('/auth/login')
      .set('X-Forwarded-For', `10.44.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, fullName, auth: login.body as AuthResponse };
  };

  const zone = async (body: object): Promise<ZoneDto> =>
    (
      await as(d)
        .post('/field-zones', { name: `Poste ${++seq}`, ...body }, null)
        .expect(201)
    ).body as ZoneDto;

  let vanType: VehicleTypeDto;
  const truckOf = async (seller: Member, wilayaCode: number): Promise<WarehouseDto> => {
    const truck = (
      await as(d)
        .post(
          '/warehouses',
          {
            name: `VAN-${++seq}`,
            code: `VAN-${seq}`,
            type: 'VEHICLE',
            vehicleTypeId: vanType.id,
            wilayaCode,
          },
          null,
        )
        .expect(201)
    ).body as WarehouseDto;
    await as(d).post(`/warehouses/${truck.id}/driver`, { userId: seller.id }).expect(200);
    const main = ((await as(d).get('/warehouses').expect(200)).body as WarehouseDto[]).find(
      (w) => w.isDefault,
    )!;
    const tr = (
      await as(d)
        .post('/stock-transfers', {
          type: 'LOAD',
          fromWarehouseId: main.id,
          toWarehouseId: truck.id,
          lines: [{ productId, unitId: piece, qty: '50' }],
        })
        .expect(201)
    ).body as { id: string };
    await as(d).post(`/stock-transfers/${tr.id}/validate`).expect(200);
    return truck;
  };

  let clientId: string;
  const sell = (seller: Member, truck: WarehouseDto) =>
    as(d)
      .post('/sales/quick', {
        documentDate: clock.now().toISOString().slice(0, 10),
        clientId,
        sellerId: seller.id,
        warehouseId: truck.id,
        lines: [{ productId, unitId: piece, qty: '1' }],
      })
      .expect(201);

  const objectives = async (who: Who, query: string): Promise<ObjectivesDto> =>
    (await as(who).get(`/stats/objectives?period=${MONTH}&${query}`).expect(200))
      .body as ObjectivesDto;
  const home = async (who: Who): Promise<StatsHomeDto> =>
    (await as(who).get(`/stats/home?period=${MONTH}`).expect(200)).body as StatsHomeDto;
  interface DimRow {
    key: string | null;
    label: string | null;
    holder?: string | null;
    holders?: { name: string | null }[];
    cells: { measure: string; value: string }[];
  }
  const dim = async (who: Who, dimension: string, extra = '') =>
    (
      await as(who)
        .get(`/stats/distribution/by-dimension?${RANGE}&dimension=${dimension}${extra}`)
        .expect(200)
    ).body as { rows: DimRow[]; totals: DimRow['cells'] };
  const ca = (cells: DimRow['cells']) => cells.find((c) => c.measure === 'caTtc')?.value;
  const overview = async (who: Who) =>
    (await as(who).get(`/stats/distribution/overview?${RANGE}`).expect(200))
      .body as StatsOverviewDto;

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'Correctifs stats par poste', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    owner = d;
    const cat = await catalogOf(t, d);
    piece = cat.units['PIECE']!.id;
    productId = (
      (
        await as(d)
          .post(
            '/products',
            {
              reference: `FX-${Date.now()}`,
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
    vanType = (
      await as(d)
        .post('/vehicle-types', { code: 'FXT', name: 'FXT', activity: 'CASH_VAN' }, null)
        .expect(201)
    ).body as VehicleTypeDto;
    clientId = (
      (
        await as(d)
          .post('/clients', { code: 'FX1', name: 'Client FX', communeCode: MSILA_TOWN.code }, null)
          .expect(201)
      ).body as ClientDto
    ).id;
    manager = await member('MANAGER', undefined, true);

    // ---- chef X: his area is vacant until the 10th; the city Orphan has no parent area
    chefX = await member('AREA_MANAGER');
    areaX = await zone({ name: 'Aire X', kind: 'AREA', wilayaCodes: [9] });
    s1sup = await member('SUPERVISOR', chefX.id);
    orphan = await zone({
      name: 'Orpheline',
      kind: 'CITY',
      wilayaCodes: [10],
      responsibleUserId: s1sup.id,
    });
    const s1 = await member('SELLER', s1sup.id);
    const t1 = await truckOf(s1, 10);

    // ---- chef Y holds his area; supervisor S2 holds no city until the 10th
    chefY = await member('AREA_MANAGER');
    areaY = await zone({
      name: 'Aire Y',
      kind: 'AREA',
      wilayaCodes: [5, 28],
      responsibleUserId: chefY.id,
    });
    s2sup = await member('SUPERVISOR', chefY.id);
    const s2 = await member('SELLER', s2sup.id);
    const t2 = await truckOf(s2, 5);

    // ---- chef Z and chef W; the city Interim sits in W's area, held by S3 then by Z
    chefZ = await member('AREA_MANAGER');
    chefW = await member('AREA_MANAGER');
    await zone({
      name: 'Aire Z',
      kind: 'AREA',
      wilayaCodes: [16],
      responsibleUserId: chefZ.id,
    });
    areaB = await zone({
      name: 'Aire W',
      kind: 'AREA',
      wilayaCodes: [31],
      responsibleUserId: chefW.id,
    });
    s3sup = await member('SUPERVISOR', chefW.id);
    interim = await zone({
      name: 'Interim',
      kind: 'CITY',
      parentZoneId: areaB.id,
      wilayaCodes: [31],
      responsibleUserId: s3sup.id,
    });
    const s3 = await member('SELLER', s3sup.id);
    const t3 = await truckOf(s3, 31);

    clock.set(day(3));
    await sell(s1, t1);
    await sell(s2, t2);
    await sell(s3, t3);
    clock.set(day(10));
    await as(d)
      .post(`/field-zones/${areaX.id}/holder`, { userId: chefX.id, reason: 'arrivee' })
      .expect(200);
    late = await zone({
      name: 'Tardive',
      kind: 'CITY',
      parentZoneId: areaY.id,
      wilayaCodes: [5],
      responsibleUserId: s2sup.id,
    });
    clock.set(day(12));
    await as(d)
      .post(`/field-zones/${interim.id}/holder`, { userId: chefZ.id, reason: 'interim' })
      .expect(200);
    clock.set(day(20));
  }, 240_000);
  afterAll(() => t.close());

  // ------------------------------------------------------ 1: one of the two frozen posts

  it('a city with no parent area: the chef sees its sales, /statistiques and the objectives home agree', async () => {
    const stats = await dim(chefX, 'supervisorPost');
    const obj = await objectives(chefX, `scope=area&id=${chefX.id}`);
    expect(ca(stats.totals)).toBe('119.00');
    expect(obj.totals.da.realisation).toBe('119.00');
    expect(stats.rows.map((r) => r.key)).toEqual([orphan.id]);
  });

  it('a supervisor with no city when the sale was made still sees it once he holds one', async () => {
    const stats = await dim(s2sup, 'supervisorPost');
    const obj = await objectives(s2sup, `scope=team&id=${s2sup.id}`);
    expect(ca(stats.totals)).toBe('119.00');
    expect(obj.totals.da.realisation).toBe('119.00');
    // The row has no city (it was no post when it was frozen): "Sans poste" for him.
    expect(stats.rows.map((r) => r.key)).toEqual([null]);
    expect(late.id).toBeTruthy();
  });

  // ---------------------------------------------- 2: one definition of a lead's team by post

  it('a chef holding an area post and a city post of another area has one total everywhere', async () => {
    const stats = await dim(chefZ, 'supervisorPost');
    const obj = await objectives(chefZ, `scope=area&id=${chefZ.id}`);
    expect(ca(stats.totals)).toBe('119.00');
    expect(obj.totals.da.realisation).toBe('119.00');
    const h = await home(chefZ);
    if (h.kind !== 'area') throw new Error('area home expected');
    expect(h.ranking.some((r) => r.carrier.id === interim.id)).toBe(true);
  });

  it('a lead home reads who holds which post once per request', async () => {
    for (const lead of [chefZ, chefX, s2sup]) {
      const { sql } = await statementsOf(() => home(lead));
      expect(heldReads(sql).length).toBeLessThanOrEqual(1);
    }
    const { sql } = await statementsOf(() => objectives(chefZ, `scope=area&id=${chefZ.id}`));
    expect(heldReads(sql).length).toBeLessThanOrEqual(1);
    const dash = await statementsOf(() =>
      as(chefZ)
        .get(`/dashboard?period=month&date=${day(20)}`)
        .expect(200),
    );
    expect(heldReads(dash.sql).length).toBeLessThanOrEqual(1);
  });

  // ------------------------------------------------------------ 3: the wilayas he may filter on

  it('the wilayas a user may filter on, per role', async () => {
    const ofOwner = (await overview(owner)).wilayaCodes;
    const ofManager = (await overview(manager)).wilayaCodes;
    // The company: wilayas of its zones, trucks and clients.
    expect(ofOwner).toEqual([5, 9, 10, 16, 28, 31]);
    expect(ofManager).toEqual(ofOwner);
    // A chef: his area posts, their cities, and the cities he holds.
    expect((await overview(chefY)).wilayaCodes).toEqual([5, 28]);
    expect((await overview(chefZ)).wilayaCodes).toEqual([16, 31]);
    expect((await overview(chefX)).wilayaCodes).toEqual([9]);
    // A supervisor: his city posts only.
    expect((await overview(s2sup)).wilayaCodes).toEqual([5]);
    expect((await overview(s1sup)).wilayaCodes).toEqual([10]);
    // The same list on the lead homes.
    const h = await home(chefZ);
    expect(h.wilayaCodes).toEqual([16, 31]);
  });
});
