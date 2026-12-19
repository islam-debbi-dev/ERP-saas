import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import pg from 'pg';
import {
  Activity,
  type AuthResponse,
  type ClientDto,
  type DashboardDto,
  type ProductDto,
  type Role,
  type StatCell,
  type StatMeasure,
  type StatsByDimensionDto,
  type StatsByVehicleDto,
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
import { ownerTamper } from './owner-fixture';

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

// A year ahead of the real time: the zones (and their first holder rows) are older.
const MONTH = `${new Date().getUTCFullYear() + 1}-03`;
const DAY_3 = `${MONTH}-03`;
const DAY_15 = `${MONTH}-15`;
const DAY_20 = `${MONTH}-20`;
const RANGE = `from=${MONTH}-01&to=${MONTH}-28`;

const MSILA_TOWN = findCommune("M'Sila", 28)[0]!.commune;
const BATNA_TOWN = findCommune('Batna', 5)[0]!.commune;

interface Member {
  id: string;
  fullName: string;
  auth: AuthResponse;
}
type Who = { auth: { accessToken: string } };

const value = (cells: StatCell[], measure: StatMeasure) =>
  cells.find((c) => c.measure === measure)?.value;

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

/**
 * Phase 41b: the statistics follow the post (supervisorPost, areaPost) and the truck, whoever
 * holds them. One fixed month (a year ahead, injected clock):
 *
 * - area Hodna (wilayas 28 and 5), chef de zone `chef`;
 * - city M'Sila (28): supOld, then supNew from the 15th; seller sM drives truck T28 (wilaya 28);
 * - city Batna (5): supB; seller sB drives truck T05 (wilaya 5);
 * - seller sX has no manager: his sales have no post (Sans poste).
 * Every sale is one piece at 100 HT = 119 TTC.
 * The 3rd: sM sells 2 (to a client of M'Sila, to a client of Batna), sB 1, sX 1.
 * The 20th, after the handover: sM sells 1.
 * M'Sila: 357,00 (3 sales); Batna: 119,00; Sans poste: 119,00; Hodna: 476,00.
 */
describe('statistics by post (phase 41b)', () => {
  let t: TestApp;
  const clock = new SetClock();
  let d: RegisteredTenant;
  let other: RegisteredTenant;
  let seq = 0;
  let productId: string;
  let piece: string;
  let chef: Member;
  let supOld: Member;
  let supNew: Member;
  let supB: Member;
  let sM: Member;
  let sB: Member;
  let sX: Member;
  let manager: Member;
  let area: ZoneDto;
  let msila: ZoneDto;
  let batna: ZoneDto;
  let t28: WarehouseDto;
  let t05: WarehouseDto;
  let cM: ClientDto;
  let cB: ClientDto;
  let otherChef: Member;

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
  });

  const member = async (
    who: RegisteredTenant,
    role: Role,
    managerId?: string,
    depots = true,
  ): Promise<Member> => {
    const email = uniqueEmail(role.toLowerCase().replace('_', '-'));
    const n = ++seq;
    const fullName = `${role} ${n}`;
    const user = await asTenant(who.tenantId, async () =>
      t.prisma.db.user.create({
        data: {
          tenantId: who.tenantId,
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
      .set('X-Forwarded-For', `10.43.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, fullName, auth: login.body as AuthResponse };
  };

  const zone = async (body: object, who: RegisteredTenant = d): Promise<ZoneDto> =>
    (
      await as(who)
        .post('/field-zones', { name: `Poste ${++seq}`, ...body }, null)
        .expect(201)
    ).body as ZoneDto;

  const warehouse = async (who: RegisteredTenant, body: object) =>
    (await as(who).post('/warehouses', body, null).expect(201)).body as WarehouseDto;

  const client = async (body: object = {}): Promise<ClientDto> =>
    (
      await as(d)
        .post('/clients', { code: `PS${++seq}`, name: `Client ${seq}`, ...body }, null)
        .expect(201)
    ).body as ClientDto;

  const sell = (seller: Member, truck: WarehouseDto | null, clientId: string) =>
    as(d)
      .post('/sales/quick', {
        documentDate: clock.now().toISOString().slice(0, 10),
        clientId,
        sellerId: seller.id,
        ...(truck ? { warehouseId: truck.id } : {}),
        lines: [{ productId, unitId: piece, qty: '1' }],
      })
      .expect(201);

  const byDimension = async (
    who: Who,
    dimension: string,
    extra = '',
  ): Promise<StatsByDimensionDto> =>
    (
      await as(who)
        .get(`/stats/distribution/by-dimension?${RANGE}&dimension=${dimension}${extra}`)
        .expect(200)
    ).body as StatsByDimensionDto;
  const byVehicle = async (who: Who, extra = ''): Promise<StatsByVehicleDto> =>
    (await as(who).get(`/stats/distribution/by-vehicle?${RANGE}${extra}`).expect(200))
      .body as StatsByVehicleDto;
  const ca = (cells: StatCell[]) => value(cells, 'caTtc');
  const rowOf = (res: StatsByDimensionDto, key: string | null) =>
    res.rows.find((r) => r.key === key);

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'Stats par poste', { activity: Activity.DISTRIBUTEUR });
    other = await registerTenant(t, 'Autres stats par poste', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    await withoutGeoCheck(t, other);

    // ---- catalog and stock (5 000 pieces in the main dépôt, loaded to the two trucks)
    const cat = await catalogOf(t, d);
    piece = cat.units['PIECE']!.id;
    productId = (
      (
        await as(d)
          .post(
            '/products',
            {
              reference: `PS-${Date.now()}`,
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

    // ---- trucks
    const type = (
      await as(d)
        .post('/vehicle-types', { code: 'MXT', name: 'MXT', activity: 'CASH_VAN' }, null)
        .expect(201)
    ).body as VehicleTypeDto;
    t28 = await warehouse(d, {
      name: 'VAN-MIX-MSILA',
      code: 'VAN-MIX-MSILA',
      type: 'VEHICLE',
      vehicleTypeId: type.id,
      wilayaCode: 28,
    });
    t05 = await warehouse(d, {
      name: 'VAN-BATNA',
      code: 'VAN-BATNA',
      type: 'VEHICLE',
      vehicleTypeId: type.id,
      wilayaCode: 5,
    });

    // ---- people and posts
    chef = await member(d, 'AREA_MANAGER', undefined, false);
    area = await zone({
      name: 'Hodna',
      kind: 'AREA',
      wilayaCodes: [28, 5],
      responsibleUserId: chef.id,
    });
    supOld = await member(d, 'SUPERVISOR', chef.id, false);
    supNew = await member(d, 'SUPERVISOR', chef.id, false);
    supB = await member(d, 'SUPERVISOR', chef.id, false);
    manager = await member(d, 'MANAGER');
    msila = await zone({
      name: "M'Sila",
      kind: 'CITY',
      parentZoneId: area.id,
      wilayaCodes: [28],
      communeCodes: [MSILA_TOWN.code],
      responsibleUserId: supOld.id,
    });
    batna = await zone({
      name: 'Batna',
      kind: 'CITY',
      parentZoneId: area.id,
      wilayaCodes: [5],
      communeCodes: [BATNA_TOWN.code],
      responsibleUserId: supB.id,
    });
    sM = await member(d, 'SELLER', supOld.id);
    sB = await member(d, 'SELLER', supB.id);
    sX = await member(d, 'SELLER');
    await as(d).post(`/warehouses/${t28.id}/driver`, { userId: sM.id }).expect(200);
    await as(d).post(`/warehouses/${t05.id}/driver`, { userId: sB.id }).expect(200);
    for (const truck of [t28, t05]) {
      const tr = (
        await as(d)
          .post('/stock-transfers', {
            type: 'LOAD',
            fromWarehouseId: (
              (await as(d).get('/warehouses').expect(200)).body as WarehouseDto[]
            ).find((w) => w.isDefault)!.id,
            toWarehouseId: truck.id,
            lines: [{ productId, unitId: piece, qty: '100' }],
          })
          .expect(201)
      ).body as { id: string };
      await as(d).post(`/stock-transfers/${tr.id}/validate`).expect(200);
    }
    cM = await client({ communeCode: MSILA_TOWN.code });
    cB = await client({ communeCode: BATNA_TOWN.code });

    // ---- the month
    clock.set(DAY_3);
    await sell(sM, t28, cM.id);
    await sell(sM, t28, cB.id);
    await sell(sB, t05, cB.id);
    await sell(sX, null, cM.id);
    clock.set(DAY_15);
    await as(d)
      .post(`/field-zones/${msila.id}/holder`, { userId: supNew.id, reason: 'relève' })
      .expect(200);
    clock.set(DAY_20);
    await sell(sM, t28, cM.id);
    // The clock stays after the handover and the last sale: "now" is the 27th.
    clock.set(`${MONTH}-27`);

    // ---- the CA objectives of the month: the truck of M'Sila 1 000, the post of M'Sila 500
    await tamper(
      t,
    )`INSERT INTO sales_targets (id, "tenantId", "periodStart", "vehicleId", metric, "scopeKey", "targetValue", "updatedAt")
      VALUES (gen_random_uuid(), ${d.tenantId}::uuid, ${`${MONTH}-01`}::date, ${t28.id}::uuid, 'CA_TTC', '', 1000, now())`;
    await tamper(
      t,
    )`INSERT INTO sales_targets (id, "tenantId", "periodStart", "zoneId", metric, "scopeKey", "targetValue", "updatedAt")
      VALUES (gen_random_uuid(), ${d.tenantId}::uuid, ${`${MONTH}-01`}::date, ${msila.id}::uuid, 'CA_TTC', '', 500, now())`;

    // ---- another company with its own post, to prove the isolation
    otherChef = await member(other, 'AREA_MANAGER');
    await zone(
      { name: 'Autre zone', kind: 'AREA', wilayaCodes: [16], responsibleUserId: otherChef.id },
      other,
    );
  }, 180_000);
  afterAll(() => t.close());

  // ------------------------------------------------------------ dimensions and labels

  it('supervisorPost and areaPost are public dimensions: the post is the key, whoever held it', async () => {
    const res = await byDimension(d, 'supervisorPost');
    expect(res.dimension).toBe('supervisorPost');
    expect(ca(rowOf(res, msila.id)!.cells)).toBe('357.00');
    expect(ca(rowOf(res, batna.id)!.cells)).toBe('119.00');
    // The seller without a manager has no post: one "Sans poste" bucket (null key).
    expect(ca(rowOf(res, null)!.cells)).toBe('119.00');
    expect(rowOf(res, null)!.label).toBeNull();
    expect(ca(res.totals)).toBe('595.00');

    const areas = await byDimension(d, 'areaPost');
    expect(ca(rowOf(areas, area.id)!.cells)).toBe('476.00');
    expect(ca(rowOf(areas, null)!.cells)).toBe('119.00');
  });

  it('additivity: the rows of a post dimension add up to the total (the rows are cut at 50)', async () => {
    for (const dimension of ['supervisorPost', 'areaPost']) {
      const res = await byDimension(d, dimension);
      const sum = res.rows.reduce((s, r) => s + Number(ca(r.cells)), 0);
      expect(sum.toFixed(2)).toBe(ca(res.totals));
    }
  });

  it('a post row has its label (kind and name), its holder now and the holders of the period', async () => {
    const res = await byDimension(d, 'supervisorPost');
    const row = rowOf(res, msila.id)!;
    expect(row.label).toBe("Superviseur · M'Sila");
    expect(row.labels).toEqual({
      ar: "مشرف · M'Sila",
      fr: "Superviseur · M'Sila",
      en: "Supervisor · M'Sila",
    });
    expect(row.holder).toBe(supNew.fullName);
    expect(row.holders!.map((h) => h.name)).toEqual([supOld.fullName, supNew.fullName]);
    expect(row.holders![0]!.to).toBe(row.holders![1]!.from);
    expect(row.holders![1]!.to).toBeNull();
    expect(rowOf(res, batna.id)!.holders!.map((h) => h.name)).toEqual([supB.fullName]);

    const areas = await byDimension(d, 'areaPost');
    expect(rowOf(areas, area.id)!.label).toBe('Chef de zone · Hodna');
    expect(rowOf(areas, area.id)!.holder).toBe(chef.fullName);
  });

  it('a vacant post has a null holder and a vacant span in its holders', async () => {
    clock.set(`${MONTH}-25`);
    await as(d)
      .post(`/field-zones/${batna.id}/holder`, { userId: null, reason: 'départ' })
      .expect(200);
    const after = await byDimension(d, 'supervisorPost');
    expect(rowOf(after, batna.id)!.holder).toBeNull();
    expect(rowOf(after, batna.id)!.holders!.map((h) => h.name)).toEqual([supB.fullName, null]);
    clock.set(`${MONTH}-26`);
    await as(d)
      .post(`/field-zones/${batna.id}/holder`, { userId: supB.id, reason: 'retour' })
      .expect(200);
    clock.set(`${MONTH}-27`);
  });

  it('a truck row has its code as label and its drivers over the period', async () => {
    const res = await byVehicle(d);
    const row = res.rows.find((r) => r.vehicle?.id === t28.id)!;
    expect(row.label).toBe('VAN-MIX-MSILA');
    expect(row.holder).toBe(sM.fullName);
    expect(row.holders.map((h) => h.name)).toEqual([sM.fullName]);
    expect(ca(row.cells)).toBe('357.00');
  });

  it('the holders of a page come from one query, not one per row', async () => {
    // The engine's own statements (WITH "fact_...") read the history to resolve old rows.
    const outside = (sql: string[], table: string) =>
      sql.filter((q) => q.includes(table) && !q.startsWith('WITH "fact_'));
    const { sql } = await statementsOf(() => byDimension(d, 'supervisorPost'));
    expect(outside(sql, 'zone_responsible_assignments')).toHaveLength(1);
    const trucks = await statementsOf(() => byVehicle(d));
    expect(outside(trucks.sql, 'vehicle_assignments')).toHaveLength(1);
  });

  // ------------------------------------------------------------ scope: the post of the holder

  it('handover: before + after = the total of the post; the old holder sees none of it, the new one all', async () => {
    const asNew = await byDimension(supNew, 'supervisorPost');
    expect(asNew.rows.map((r) => r.key)).toEqual([msila.id]);
    expect(ca(asNew.totals)).toBe('357.00');
    const old = await byDimension(supOld, 'supervisorPost');
    expect(old.rows).toEqual([]);
    expect(ca(old.totals)).toBe('0.00');
    // Before the handover (the 3rd) + after (the 20th) = the whole post.
    const part = async (from: string, to: string) =>
      (
        (
          await as(supNew)
            .get(`/stats/distribution/by-dimension?from=${from}&to=${to}&dimension=supervisorPost`)
            .expect(200)
        ).body as StatsByDimensionDto
      ).totals;
    const before = Number(ca(await part(`${MONTH}-01`, `${MONTH}-14`)));
    const after = Number(ca(await part(`${MONTH}-15`, `${MONTH}-28`)));
    expect(before + after).toBe(357);
    expect(before).toBe(238);
  });

  it('the chef de zone sees the rows of the area he holds, the Sans poste rows stay out', async () => {
    const res = await byDimension(chef, 'areaPost');
    expect(res.rows.map((r) => r.key)).toEqual([area.id]);
    expect(ca(res.totals)).toBe('476.00');
    const cities = await byDimension(chef, 'supervisorPost');
    expect(cities.rows.map((r) => r.key).sort()).toEqual([batna.id, msila.id].sort());
  });

  it('a lead only gets results inside his scope, whatever filter he sends', async () => {
    const res = await byDimension(supB, 'supervisorPost', `&wilayaCodes=28,5`);
    expect(res.rows.map((r) => r.key)).toEqual([batna.id]);
    expect(ca(res.totals)).toBe('119.00');
    const trucks = await byVehicle(supB, `&wilayaCodes=28,5`);
    expect(trucks.rows.filter((r) => r.vehicle).map((r) => r.vehicle!.id)).toEqual([t05.id]);
  });

  // ------------------------------------------------------------ wilayaCodes

  it('wilayaCodes keeps the posts and the trucks of those wilayas', async () => {
    const posts = await byDimension(d, 'supervisorPost', '&wilayaCodes=28');
    expect(posts.rows.map((r) => r.key).sort()).toEqual([msila.id].sort());
    expect(ca(posts.totals)).toBe('357.00');
    const both = await byDimension(d, 'supervisorPost', '&wilayaCodes=28,5');
    expect(both.rows.map((r) => r.key).sort()).toEqual([batna.id, msila.id].sort());

    const trucks = await byVehicle(d, '&wilayaCodes=5');
    expect(trucks.rows.filter((r) => r.vehicle).map((r) => r.vehicle!.id)).toEqual([t05.id]);
    expect(ca(trucks.totals)).toBe('119.00');
  });

  it('wilayaCodes is combined (AND) with the client location filters', async () => {
    // The post of M'Sila, only its sales to clients of Batna: one sale of 119.
    const res = await byDimension(d, 'supervisorPost', `&wilayaCodes=28&clientWilayas=5`);
    expect(res.rows.map((r) => r.key)).toEqual([msila.id]);
    expect(ca(res.totals)).toBe('119.00');
    const none = await byDimension(d, 'supervisorPost', `&wilayaCodes=5&clientWilayas=28`);
    expect(none.rows.map((r) => r.key)).toEqual([batna.id].filter(() => false));
  });

  it('an unknown wilaya number is refused', async () => {
    await as(d)
      .get(`/stats/distribution/by-dimension?${RANGE}&dimension=supervisorPost&wilayaCodes=99`)
      .expect(400);
  });

  // ------------------------------------------------------------ tenant isolation

  it('tenant B sees nothing of tenant A posts, and A nothing of B', async () => {
    const res = await byDimension(other, 'areaPost');
    expect(res.rows).toEqual([]);
    const mine = await byDimension(d, 'areaPost');
    expect(mine.rows.some((r) => r.label === 'Chef de zone · Autre zone')).toBe(false);
  });

  // ------------------------------------------------------------ dashboard tops

  it('top.clients is not computed for a chef de zone or a supervisor; the owner and the manager keep it', async () => {
    for (const lead of [chef, supNew]) {
      const dash = (await as(lead).get('/dashboard').expect(200)).body as DashboardDto;
      expect(dash.top).not.toBeNull();
      expect(Object.keys(dash.top!)).not.toContain('clients');
    }
    for (const office of [d, manager]) {
      const dash = (await as(office).get('/dashboard').expect(200)).body as DashboardDto;
      expect(Array.isArray(dash.top!.clients)).toBe(true);
    }
  });

  it('top.trucks and top.supervisorPosts carry the same figures as /statistiques', async () => {
    {
      const dash = (await as(chef).get(`/dashboard?period=month&date=${DAY_20}`).expect(200))
        .body as DashboardDto;
      const trucks = dash.top!.trucks!;
      const stats = await byVehicle(chef, '');
      expect(trucks.length).toBeGreaterThan(0);
      for (const row of trucks) {
        const same = stats.rows.find((r) => r.vehicle?.id === row.id)!;
        expect(row.ttc).toBe(ca(same.cells));
        expect(row.label).toBe(same.label);
        expect(row.holder).toBe(same.holder);
      }
      // Ranked by % of the objective: the truck with one first, then the others by CA.
      expect(trucks[0]).toMatchObject({ id: t28.id, objectif: '1000.00', percent: '35.7' });
      expect(trucks.find((x) => x.id === t05.id)).toMatchObject({ objectif: null, percent: null });
      const posts = dash.top!.supervisorPosts!;
      const bySup = await byDimension(chef, 'supervisorPost');
      for (const row of posts) {
        expect(row.ttc).toBe(ca(rowOf(bySup, row.id)!.cells));
      }
      expect(posts.map((p) => p.id)).toEqual([msila.id, batna.id]);
      expect(posts[0]).toMatchObject({ objectif: '500.00', percent: '71.4' });
      // Phase 41c: a post carries its label in the three languages (the French one is `label`).
      for (const row of posts) {
        expect(row.labels?.fr).toBe(row.label);
        expect(row.labels?.ar).toMatch(/^مشرف · /);
        expect(row.labels?.en).toMatch(/^Supervisor · /);
      }
      expect(trucks.every((x) => x.labels === undefined)).toBe(true);
      // Only the chef de zone gets the posts.
      const sup = (await as(supNew).get(`/dashboard?period=month&date=${DAY_20}`).expect(200))
        .body as DashboardDto;
      expect(sup.top!.supervisorPosts).toBeUndefined();
      expect(sup.top!.trucks!.map((x) => x.id)).toEqual([t28.id]);
    }
  });
  it('the tops accept wilayaCodes: only the trucks and the posts of those wilayas', async () => {
    const dash = (
      await as(chef).get(`/dashboard?period=month&date=${DAY_20}&wilayaCodes=5`).expect(200)
    ).body as DashboardDto;
    expect(dash.top!.trucks!.map((x) => x.id)).toEqual([t05.id]);
    expect(dash.top!.supervisorPosts!.map((x) => x.id)).toEqual([batna.id]);
    // A lead cannot reach past his scope: another team's truck is not there, whatever he asks.
    const sup = (
      await as(supB).get(`/dashboard?period=month&date=${DAY_20}&wilayaCodes=28,5`).expect(200)
    ).body as DashboardDto;
    expect(sup.top!.trucks!.map((x) => x.id)).toEqual([t05.id]);
    await as(chef).get(`/dashboard?wilayaCodes=99`).expect(400);
  });

  it('a row frozen with no post stays visible to a lead only through the trucks of his team', async () => {
    const sale = (await sell(sM, t28, cM.id)).body as { sale: { id: string } };
    await ownerTamper`UPDATE sales SET "supervisorZoneId" = NULL, "areaZoneId" = NULL
      WHERE id = ${sale.sale.id}::uuid`;
    // The company sees it in the "Sans poste" bucket.
    expect(ca(rowOf(await byDimension(d, 'supervisorPost'), null)!.cells)).toBe('238.00');
    // The new holder: his post (357) plus, through the truck of his team, the unposted row.
    const asNew = await byDimension(supNew, 'supervisorPost');
    expect(ca(rowOf(asNew, msila.id)!.cells)).toBe('357.00');
    expect(ca(rowOf(asNew, null)!.cells)).toBe('119.00');
    // The old holder has no team and no truck: nothing. Another team's lead: not his truck.
    expect((await byDimension(supOld, 'supervisorPost')).rows).toEqual([]);
    expect((await byDimension(supB, 'supervisorPost')).rows.map((r) => r.key)).toEqual([batna.id]);
  });
});
