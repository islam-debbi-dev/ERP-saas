import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import pg from 'pg';
import {
  Activity,
  type AuthResponse,
  type ClientDto,
  type ProductDto,
  type Role,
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
  tamper,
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
async function statementsOf<T>(
  fn: () => Promise<T>,
): Promise<{ result: T; sql: string[]; params: number[] }> {
  const sql: string[] = [];
  const params: number[] = [];
  const original = Reflect.get(pg.Client.prototype, 'query') as (...a: unknown[]) => unknown;
  const spy = jest.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
    this: pg.Client,
    ...args: unknown[]
  ) {
    const first = args[0] as string | { text?: string };
    sql.push(typeof first === 'string' ? first : (first?.text ?? ''));
    params.push(
      Array.isArray(args[1])
        ? args[1].length
        : ((first as { values?: unknown[] })?.values?.length ?? 0),
    );
    return original.apply(this, args);
  });
  try {
    return { result: await fn(), sql, params };
  } finally {
    spy.mockRestore();
  }
}
/**
 * Phase 41b fixes (task 04), history and labels. One month, one clock; every sale is one piece.
 *
 * - chef Y holds the area AY; supervisor S2 holds the city Late (inside AY) all along;
 * - seller s2 (truck T2) sells on the 3rd; seller s4 (truck T4) sells on the 4th, then moves to
 *   report straight to chef Y on the 6th: his truck leaves the team of S2, the sale stays on Late;
 * - seven more sellers of chef Y, each with a truck and one sale, for the tops.
 */
describe('statistics by post, history and labels (phase 41b, task 04)', () => {
  let t: TestApp;
  const clock = new SetClock();
  let d: RegisteredTenant;
  let seq = 0;
  let productId: string;
  let piece: string;
  let chefY: Member;
  let s2sup: Member;
  let s2: Member;
  let s4: Member;
  let areaY: ZoneDto;
  let late: ZoneDto;
  let t2: WarehouseDto;
  let t4: WarehouseDto;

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
  const sell = (seller: Member, truck: WarehouseDto, qty = '1') =>
    as(d)
      .post('/sales/quick', {
        documentDate: clock.now().toISOString().slice(0, 10),
        clientId,
        sellerId: seller.id,
        warehouseId: truck.id,
        lines: [{ productId, unitId: piece, qty }],
      })
      .expect(201);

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
  interface VehicleRow {
    vehicle: { id: string } | null;
    holder: string | null;
    holders: { name: string | null }[];
  }
  const byVehicle = async (who: Who) =>
    (await as(who).get(`/stats/distribution/by-vehicle?${RANGE}`).expect(200)).body as {
      rows: VehicleRow[];
    };
  interface KpiRow {
    key: string | null;
    holder?: string | null;
    label?: string | null;
    labels?: { ar: string; fr: string; en: string } | null;
    holders?: { name: string | null; from: string; to: string | null }[];
  }
  const kpi = async (who: Who, query: string) =>
    (await as(who).get(`/stats/kpi/caTtc?period=${MONTH}&${query}`).expect(200)).body as {
      breakdowns: { dimension: string; rows: KpiRow[] }[];
    };

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'Historique stats par poste', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    const cat = await catalogOf(t, d);
    piece = cat.units['PIECE']!.id;
    productId = (
      (
        await as(d)
          .post(
            '/products',
            {
              reference: `FH-${Date.now()}`,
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
        .post('/vehicle-types', { code: 'FHT', name: 'FHT', activity: 'CASH_VAN' }, null)
        .expect(201)
    ).body as VehicleTypeDto;
    clientId = (
      (
        await as(d)
          .post('/clients', { code: 'FH1', name: 'Client FH', communeCode: MSILA_TOWN.code }, null)
          .expect(201)
      ).body as ClientDto
    ).id;

    chefY = await member('AREA_MANAGER');
    areaY = await zone({
      name: 'Aire Y',
      kind: 'AREA',
      wilayaCodes: [5, 28, 9, 10, 16, 31, 13, 15, 17],
      responsibleUserId: chefY.id,
    });
    s2sup = await member('SUPERVISOR', chefY.id);
    late = await zone({
      name: 'Tardive',
      kind: 'CITY',
      parentZoneId: areaY.id,
      wilayaCodes: [5],
      responsibleUserId: s2sup.id,
    });
    s2 = await member('SELLER', s2sup.id);
    s4 = await member('SELLER', s2sup.id);
    t2 = await truckOf(s2, 5);
    t4 = await truckOf(s4, 5);
    const others: { seller: Member; truck: WarehouseDto }[] = [];
    for (let i = 0; i < 7; i++) {
      const sup = await member('SUPERVISOR', chefY.id);
      await zone({
        name: `Ville ${i}`,
        kind: 'CITY',
        parentZoneId: areaY.id,
        wilayaCodes: [[9, 10, 16, 31, 13, 15, 17][i]!],
        responsibleUserId: sup.id,
      });
      const seller = await member('SELLER', sup.id);
      others.push({ seller, truck: await truckOf(seller, 5) });
    }

    clock.set(day(3));
    await sell(s2, t2);
    clock.set(day(4));
    await sell(s4, t4);
    for (const [i, o] of others.entries()) await sell(o.seller, o.truck, String(i + 2));
    clock.set(day(6));
    await asTenant(d.tenantId, () =>
      t.prisma.db.user.update({ where: { id: s4.id }, data: { managerId: chefY.id } }),
    );
    clock.set(day(20));
  }, 480_000);
  afterAll(() => t.close());

  // ------------------------------------------------------------ 6: no history outside his reach

  it('an area row of a supervisor carries the current chef only, not the holders history', async () => {
    const asSup = await dim(s2sup, 'areaPost');
    const row = asSup.rows.find((r) => r.key === areaY.id)!;
    expect(row.holder).toBe(chefY.fullName);
    expect(row.holders).toEqual([]);
    // The chef holds it, and the office reads everything.
    for (const who of [chefY, d]) {
      const full = (await dim(who, 'areaPost')).rows.find((r) => r.key === areaY.id)!;
      expect(full.holders!.map((h) => h.name)).toEqual([chefY.fullName]);
    }
    // His own city keeps its history.
    const own = (await dim(s2sup, 'supervisorPost')).rows.find((r) => r.key === late.id)!;
    expect(own.holders!.map((h) => h.name)).toEqual([s2sup.fullName]);
    // A city under a post of the chef keeps its history for him.
    const city = (await dim(chefY, 'supervisorPost')).rows.find((r) => r.key === late.id)!;
    expect(city.holders!.map((h) => h.name)).toEqual([s2sup.fullName]);
  });

  it('a truck reached only through a post carries only its current driver', async () => {
    const rows = (await byVehicle(s2sup)).rows;
    const mine = rows.find((r) => r.vehicle?.id === t2.id)!;
    expect(mine.holders.map((h) => h.name)).toEqual([s2.fullName]);
    const away = rows.find((r) => r.vehicle?.id === t4.id)!;
    expect(away.holder).toBe(s4.fullName);
    expect(away.holders).toEqual([]);
    // The chef has the truck in his team now: its history is his.
    const asChef = (await byVehicle(chefY)).rows.find((r) => r.vehicle?.id === t4.id)!;
    expect(asChef.holders.map((h) => h.name)).toEqual([s4.fullName]);
  });

  // ------------------------------------------------------------------ 8: holder on the labels

  it('KPI split rows of a truck and of a post carry their holder', async () => {
    const page = await kpi(chefY, `scope=area&id=${chefY.id}`);
    const of = (dimension: string) => page.breakdowns.find((b) => b.dimension === dimension)!.rows;
    expect(of('vehicle').find((r) => r.key === t2.id)!.holder).toBe(s2.fullName);
    expect(of('supervisorPost').find((r) => r.key === late.id)!.holder).toBe(s2sup.fullName);
    const owner = await kpi(d, 'scope=company');
    const ofOwner = owner.breakdowns.find((b) => b.dimension === 'areaPost')!.rows;
    expect(ofOwner.find((r) => r.key === areaY.id)!.holder).toBe(chefY.fullName);
    // The splits that are not a truck or a post carry none.
    expect(of('member').every((r) => r.holder === undefined)).toBe(true);
  });

  it('KPI split rows of a post carry the label in three languages and the open holding (41c)', async () => {
    const page = await kpi(chefY, `scope=area&id=${chefY.id}`);
    const rows = (dimension: string) =>
      page.breakdowns.find((b) => b.dimension === dimension)!.rows;
    const post = rows('supervisorPost').find((r) => r.key === late.id)!;
    expect(post.labels?.fr).toMatch(/^Superviseur · /);
    expect(post.labels?.ar).toMatch(/^مشرف · /);
    expect(post.labels?.en).toMatch(/^Supervisor · /);
    expect(post.labels?.fr).toBe(post.label);
    const open = (post.holders ?? []).filter((h) => h.to === null);
    expect(open.map((h) => h.name)).toEqual([s2sup.fullName]);
    // A truck row has its holders (its driver now), a person split has neither.
    const truck = rows('vehicle').find((r) => r.key === t2.id)!;
    expect((truck.holders ?? []).filter((h) => h.to === null).map((h) => h.name)).toEqual([
      s2.fullName,
    ]);
    expect(truck.labels).toBeUndefined();
    expect(rows('member').every((r) => r.labels === undefined && r.holders === undefined)).toBe(
      true,
    );
  });

  it('the member page names the holder of his posts and of his truck', async () => {
    const asSup = (await as(d).get(`/stats/members/${s2sup.id}?period=${MONTH}`).expect(200))
      .body as { holds: { posts: { id: string; holder: string | null }[] } };
    expect(asSup.holds.posts.map((p) => [p.id, p.holder])).toEqual([[late.id, s2sup.fullName]]);
    const asSeller = (await as(d).get(`/stats/members/${s2.id}?period=${MONTH}`).expect(200))
      .body as { holds: { truck: { id: string; holder: string | null } | null } };
    expect(asSeller.holds.truck).toMatchObject({ id: t2.id, holder: s2.fullName });
  });

  it('the holder follows the history, the cache is only the fallback', async () => {
    await tamper(
      t,
    )`UPDATE field_zones SET "responsibleUserId" = ${s4.id}::uuid WHERE id = ${late.id}::uuid`;
    const row = (await dim(d, 'supervisorPost')).rows.find((r) => r.key === late.id)!;
    expect(row.holder).toBe(s2sup.fullName);
    await tamper(
      t,
    )`UPDATE field_zones SET "responsibleUserId" = ${s2sup.id}::uuid WHERE id = ${late.id}::uuid`;
  });

  // ------------------------------------------------------------------ 9: tops, labels last

  it('the dashboard tops load labels and drivers for the five rows kept only', async () => {
    const { result, params, sql } = await statementsOf(() =>
      as(chefY)
        .get(`/dashboard?period=month&date=${day(20)}`)
        .expect(200),
    );
    const tops = (result.body as { top: { trucks: unknown[]; supervisorPosts: unknown[] } }).top;
    expect(tops.trucks).toHaveLength(5);
    expect(tops.supervisorPosts).toHaveLength(5);
    // The labels of the trucks are read for the five rows kept (5 ids and 3 fixed parameters), not for the nine in reach (12).
    const labels = sql.flatMap((q, i) =>
      q.includes('"warehouses"."code"') && !q.includes('"assignedUserId" IN') ? [params[i]!] : [],
    );
    expect(labels.length).toBeGreaterThan(0);
    expect(Math.max(...labels)).toBeLessThanOrEqual(8);
  });
});
