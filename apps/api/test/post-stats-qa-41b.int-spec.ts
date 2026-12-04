import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type AuthResponse,
  type ClientDto,
  type ObjectivesDto,
  type ProductDto,
  type Role,
  type StatsHomeDto,
  type StatsMemberDto,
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
  reset(): void {
    this.at = null;
  }
}

// A year ahead of the real time: the zones (and their first holder rows) are older.
const MONTH = `${new Date().getUTCFullYear() + 1}-03`;
const DAY_3 = `${MONTH}-03`;
const DAY_15 = `${MONTH}-15`;
const DAY_20 = `${MONTH}-20`;

const MSILA_TOWN = findCommune("M'Sila", 28)[0]!.commune;
const BATNA_TOWN = findCommune('Batna', 5)[0]!.commune;

interface Member {
  id: string;
  fullName: string;
  auth: AuthResponse;
}
type Who = { auth: { accessToken: string } };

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
describe('QA of statistics by post (phase 41b, task 03q)', () => {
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

  const objectives = async (who: Who, query: string): Promise<ObjectivesDto> =>
    (await as(who).get(`/stats/objectives?period=${MONTH}&${query}`).expect(200))
      .body as ObjectivesDto;
  const home = async (who: Who, extra = ''): Promise<StatsHomeDto> =>
    (await as(who).get(`/stats/home?period=${MONTH}${extra}`).expect(200)).body as StatsHomeDto;
  const RANGE = `from=${MONTH}-01&to=${MONTH}-31`;
  interface DimRow {
    key: string | null;
    label: string | null;
    holder?: string | null;
    cells: { measure: string; value: string }[];
  }
  const dim = async (who: Who, dimension: string, extra = '') =>
    (
      await as(who)
        .get(`/stats/distribution/by-dimension?${RANGE}&dimension=${dimension}${extra}`)
        .expect(200)
    ).body as { rows: DimRow[]; totals: DimRow['cells'] };
  const ca = (cells: DimRow['cells']) => cells.find((c) => c.measure === 'caTtc')?.value;

  it('the same figure on the home ranking, the objectives page and /statistiques', async () => {
    const h = await home(chef);
    if (h.kind !== 'area') throw new Error('area home expected');
    const stats = await dim(chef, 'supervisorPost');
    // Batna has no objective: its home row carries no figure (null), the other pages do.
    expect(h.ranking.find((r) => r.carrier.id === batna.id)!.target.realisation).toBeNull();
    for (const post of [msila]) {
      const onHome = h.ranking.find((r) => r.carrier.id === post.id)!;
      const onStats = stats.rows.find((r) => r.key === post.id)!;
      const onObj = (await objectives(chef, `scope=area&id=${chef.id}`)).members.find(
        (m) => m.carrier.id === post.id,
      )!;
      expect(onHome.target.realisation).toBe(ca(onStats.cells));
      expect(onObj.da.realisation).toBe(ca(onStats.cells));
    }
  });

  it('Sans poste rows: the supervisor dimension keeps a null bucket the lead never sees', async () => {
    const all = await dim(d, 'supervisorPost');
    expect(ca(all.rows.find((r) => r.key === null)!.cells)).toBe('119.00');
    const asChef = await dim(chef, 'supervisorPost');
    expect(asChef.rows.find((r) => r.key === null)).toBeUndefined();
    expect(ca(asChef.totals)).toBe('476.00');
    const asSup = await dim(supB, 'supervisorPost');
    expect(asSup.rows.map((r) => r.key)).toEqual([batna.id]);
  });

  it.each(['0', '70', 'abc', '-1', '28.5', '28,abc'])('wilayaCodes=%s is a 400', async (bad) => {
    await as(d).get(`/stats/objectives?period=${MONTH}&wilayaCodes=${bad}`).expect(400);
    await as(chef).get(`/stats/home?period=${MONTH}&wilayaCodes=${bad}`).expect(400);
    await as(d).get(`/stats/kpi/caTtc?period=${MONTH}&wilayaCodes=${bad}`).expect(400);
    await as(d)
      .get(`/stats/distribution/by-dimension?${RANGE}&dimension=supervisorPost&wilayaCodes=${bad}`)
      .expect(400);
  });

  it('a code outside the scope of the lead gives nothing, not the company figure', async () => {
    const res = await objectives(supB, `scope=team&id=${supB.id}&wilayaCodes=28`);
    expect(res.totals.da.realisation).toBe('0.00');
    expect(res.members).toEqual([]);
    const stats = await dim(supB, 'supervisorPost', '&wilayaCodes=28');
    expect(stats.rows).toEqual([]);
    expect(ca(stats.totals)).toBe('0.00');
    // A wilaya of another company's area changes nothing either.
    const far = await dim(chef, 'supervisorPost', '&wilayaCodes=16');
    expect(far.rows).toEqual([]);
  });

  it('top.clients is absent from the dashboard of both lead roles', async () => {
    for (const lead of [chef, supB]) {
      const res = await as(lead).get(`/dashboard?period=month&date=${DAY_20}`).expect(200);
      expect((res.body as { top?: { clients?: unknown } }).top?.clients).toBeUndefined();
    }
  });

  it('two history rows for the same holder in a row are one span (a legacy or repaired history)', async () => {
    await tamper(
      t,
    )`INSERT INTO zone_responsible_assignments (id, "tenantId", "zoneId", "userId", "fromAt", reason)
      VALUES (gen_random_uuid(), ${d.tenantId}::uuid, ${batna.id}::uuid, ${supB.id}::uuid, ${`${MONTH}-26T09:00:00Z`}::timestamptz, 'double')`;
    const stats = (
      await as(d)
        .get(`/stats/distribution/by-dimension?${RANGE}&dimension=supervisorPost`)
        .expect(200)
    ).body as { rows: { key: string | null; holders?: { name: string | null }[] }[] };
    const row = stats.rows.find((r) => r.key === batna.id)!;
    expect(row.holders!.map((h) => h.name)).toEqual([supB.fullName]);
  });

  it('a supervisor moved to another post reads the new post only, never the old one', async () => {
    // supB holds Batna; he takes M'Sila from the 28th. Batna goes vacant with its history.
    clock.set(`${MONTH}-28`);
    await as(d)
      .post(`/field-zones/${batna.id}/holder`, { userId: null, reason: 'depart' })
      .expect(200);
    await as(d)
      .post(`/field-zones/${msila.id}/holder`, { userId: supB.id, reason: 'mutation' })
      .expect(200);
    const posts = await dim(supB, 'supervisorPost');
    expect(posts.rows.map((r) => r.key)).toEqual([msila.id]);
    expect(ca(posts.totals)).toBe('357.00');
    const batnaFacts = await objectives(supB, `scope=team&id=${supB.id}&wilayaCodes=5`);
    expect(batnaFacts.totals.da.realisation).toBe('0.00');
    // The old holder of M'Sila (supNew) lost it: nothing of it, and nothing on Batna.
    const oldHome = await home(supNew);
    if (oldHome.kind !== 'team') throw new Error('team home expected');
    expect(oldHome.members.every((m) => m.target.realisation === '0.00')).toBe(true);
    // The member page of the moved supervisor holds one post.
    const page = (await as(manager).get(`/stats/members/${supB.id}?period=${MONTH}`).expect(200))
      .body as StatsMemberDto;
    expect(page.holds.posts.map((p) => p.id)).toEqual([msila.id]);
  });
});
