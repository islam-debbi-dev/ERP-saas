import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type AuthResponse,
  type ClientDto,
  type KpiPageDto,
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
describe('objectives and homes ranked by post (phase 41b, task 01b)', () => {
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

  // ------------------------------------------------------------ dimensions and labels
  const objectives = async (who: Who, query: string): Promise<ObjectivesDto> =>
    (await as(who).get(`/stats/objectives?period=${MONTH}&${query}`).expect(200))
      .body as ObjectivesDto;
  const home = async (who: Who, extra = ''): Promise<StatsHomeDto> =>
    (await as(who).get(`/stats/home?period=${MONTH}${extra}`).expect(200)).body as StatsHomeDto;

  it('a team line is the post, a seller line is his truck: the truck target, every sale of the truck', async () => {
    const res = await objectives(d, `scope=team&id=${supNew.id}`);
    expect(res.members).toHaveLength(1);
    const row = res.members[0]!;
    expect(row.carrier).toMatchObject({
      kind: 'vehicle',
      id: t28.id,
      label: 'VAN-MIX-MSILA',
      holder: sM.fullName,
    });
    expect(row.carrier.holders.map((h) => h.name)).toEqual([sM.fullName]);
    // The person stays as a secondary field.
    expect([row.id, row.fullName]).toEqual([sM.id, sM.fullName]);
    expect([row.da.objectif, row.da.realisation]).toEqual(['1000.00', '357.00']);
    expect(res.totals.da.realisation).toBe('357.00');
  });

  it('handover: the new holder reads the full month of the post, the old holder none of it', async () => {
    const fresh = await objectives(d, `scope=team&id=${supNew.id}`);
    expect(fresh.totals.da.realisation).toBe('357.00');
    const old = await objectives(d, `scope=team&id=${supOld.id}`);
    expect(old.totals.da.realisation).toBe('0.00');
    // The homes the leads open say the same.
    const h = await home(supNew);
    if (h.kind !== 'team') throw new Error('team home expected');
    expect(h.members.map((m) => [m.carrier.kind, m.carrier.id])).toEqual([['vehicle', t28.id]]);
    expect(h.members[0]!.target.realisation).toBe('357.00');
    const oldHome = await home(supOld);
    if (oldHome.kind !== 'team') throw new Error('team home expected');
    expect(oldHome.members.every((m) => m.target.realisation === '0.00')).toBe(true);
  });

  it('by=person gives the person rows as before 41b (primes, HR)', async () => {
    const res = await objectives(d, `scope=team&id=${supOld.id}&by=person`);
    const row = res.members.find((m) => m.id === sM.id)!;
    expect(row.carrier).toMatchObject({ kind: 'person', id: sM.id });
    // The person rows keep the frozen supervisor: the sale of the 20th is the new holder's.
    expect(row.da.realisation).toBe('238.00');
    expect(res.totals.da.realisation).toBe('238.00');
    const h = await home(supOld, '&by=person');
    if (h.kind !== 'team') throw new Error('team home expected');
    expect(h.members.map((m) => [m.carrier.kind, m.id])).toEqual([['person', sM.id]]);
  });

  it('the area ranks the posts of his cities, a vacant one included and marked, by % then CA', async () => {
    clock.set(`${MONTH}-25`);
    await as(d)
      .post(`/field-zones/${batna.id}/holder`, { userId: null, reason: 'départ' })
      .expect(200);
    clock.set(`${MONTH}-27`);
    const res = await objectives(d, `scope=area&id=${chef.id}`);
    const posts = res.members.filter((m) => m.carrier.kind === 'post');
    // The objectives list is by label; the home below does the ranking.
    expect(posts.map((m) => m.carrier.id)).toEqual([batna.id, msila.id]);
    const row = (id: string) => posts.find((m) => m.carrier.id === id)!;
    expect([row(msila.id).da.objectif, row(msila.id).da.realisation]).toEqual(['500.00', '357.00']);
    expect(row(msila.id).carrier.label).toBe("Superviseur · M'Sila");
    expect(row(msila.id).carrier.labels?.ar).toBe("مشرف · M'Sila");
    // The vacant post keeps its figures, with nobody on it.
    expect(row(batna.id).da.realisation).toBe('119.00');
    expect(row(batna.id).carrier.holder).toBeNull();
    expect(row(batna.id).id).toBeNull();
    // The rows add up to the total of the scope.
    const sum = res.members.reduce((n, m) => n + Number(m.da.realisation), 0);
    expect(sum.toFixed(2)).toBe(res.totals.da.realisation);

    const h = await home(chef);
    if (h.kind !== 'area') throw new Error('area home expected');
    const ids = h.ranking.filter((r) => r.carrier.kind === 'post').map((r) => r.carrier.id);
    expect(ids).toEqual([msila.id, batna.id]);
    expect(h.ranking.find((r) => r.carrier.id === batna.id)!.carrier.holder).toBeNull();
    clock.set(`${MONTH}-26`);
    await as(d)
      .post(`/field-zones/${batna.id}/holder`, { userId: supB.id, reason: 'retour' })
      .expect(200);
    clock.set(`${MONTH}-27`);
  });

  it('wilayaCodes narrows the objectives, the home and the KPI page inside the scope of the lead', async () => {
    const w28 = await objectives(d, `scope=area&id=${chef.id}&wilayaCodes=28`);
    expect(w28.totals.da.realisation).toBe('357.00');
    expect(w28.members.map((m) => m.carrier.id)).toEqual([msila.id]);
    const w5 = await objectives(d, `scope=area&id=${chef.id}&wilayaCodes=5,28`);
    expect(w5.totals.da.realisation).toBe('476.00');
    // The company-wide Sans poste sale is outside the area of the chef whatever he asks.
    const own = (await as(chef).get(`/stats/kpi/caTtc?period=${MONTH}&wilayaCodes=5`).expect(200))
      .body as KpiPageDto;
    expect(own.card.value).toBe('119.00');
    const h = await home(chef, '&wilayaCodes=28');
    if (h.kind !== 'area') throw new Error('area home expected');
    expect(h.ranking.map((r) => r.carrier.id)).toEqual([msila.id]);
    await as(chef).get(`/stats/home?period=${MONTH}&wilayaCodes=99`).expect(400);
  });

  it('the member page stays the person page and says which post and truck he holds now', async () => {
    const lead = (await as(manager).get(`/stats/members/${supNew.id}?period=${MONTH}`).expect(200))
      .body as StatsMemberDto;
    expect(lead.holds.posts.map((p) => [p.id, p.kind])).toEqual([[msila.id, 'CITY']]);
    expect(lead.holds.posts[0]!.labels.fr).toBe("Superviseur · M'Sila");
    expect(lead.holds.truck).toBeNull();
    const seller = (await as(manager).get(`/stats/members/${sM.id}?period=${MONTH}`).expect(200))
      .body as StatsMemberDto;
    expect(seller.holds.truck).toEqual({
      id: t28.id,
      label: 'VAN-MIX-MSILA',
      holder: sM.fullName,
    });
    expect(lead.holds.posts[0]!.holder).toBe(supNew.fullName);
    expect(seller.holds.posts).toEqual([]);
    expect(seller.member.id).toBe(sM.id);
  });
});
