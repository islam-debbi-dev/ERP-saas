import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type AuthResponse,
  type ClientDto,
  type DashboardDto,
  type ProductDto,
  type RankingBoard,
  type RankingBoardDto,
  type RankingsDto,
  type Role,
  type StatCell,
  type StatsByDimensionDto,
  type StatsByVehicleDto,
  type StatsTimelineDto,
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
const YEAR = new Date().getUTCFullYear() + 1;
const MONTH = `${YEAR}-03`;
const PREVIOUS = `${YEAR}-02`;
const FROM = `${MONTH}-01`;
const TO = `${MONTH}-31`;
const DAY_3 = `${MONTH}-03`;
const DAY_20 = `${MONTH}-20`;
const QUERY = `from=${FROM}&to=${TO}`;

const MSILA_TOWN = findCommune("M'Sila", 28)[0]!.commune;
const BATNA_TOWN = findCommune('Batna', 5)[0]!.commune;

interface Member {
  id: string;
  fullName: string;
  auth: AuthResponse;
}
type Who = { auth: { accessToken: string } };

const cell = (cells: StatCell[], measure: string) =>
  cells.find((c) => c.measure === measure)?.value ?? null;

/**
 * Phase 42b: the Classements boards. One fixed month (a year ahead, injected clock):
 *
 * - area Hodna (wilayas 28 and 5), chef de zone `chef`; city M'Sila (28) held by supOld, city
 *   Batna (5) by supB; trucks T28 (driver sM) and T05 (driver sB); a third truck T16 in
 *   wilaya 16 that nobody drives and nobody sells from;
 * - three products A, B, C at 100 HT = 119 TTC a piece, the 3rd: sM sells A and B from T28,
 *   sB sells C from T05, sX (no post) sells A; the 20th: sM sells A again;
 *   so A = 357, B = 119, C = 119 (a tie), T28 = 357, T05 = 119, Hodna = 476;
 * - the month before (February): one sale of A from T28, 119, for the change;
 * - CA objectives of March: T28 1 000, T16 200, M'Sila 500; of February: T28 500.
 */
describe('Classements: the rankings boards (phase 42b)', () => {
  let t: TestApp;
  const clock = new SetClock();
  let d: RegisteredTenant;
  let other: RegisteredTenant;
  let seq = 0;
  let piece: string;
  let pA: string;
  let pB: string;
  let pC: string;
  let chef: Member;
  let supOld: Member;
  let supB: Member;
  let sM: Member;
  let sB: Member;
  let sX: Member;
  let manager: Member;
  let storekeeper: Member;
  let area: ZoneDto;
  let msila: ZoneDto;
  let batna: ZoneDto;
  let t28: WarehouseDto;
  let t05: WarehouseDto;
  let t16: WarehouseDto;
  let cM: ClientDto;
  let cB: ClientDto;
  let otherArea: ZoneDto;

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
      .set('X-Forwarded-For', `10.44.${Math.floor(n / 250)}.${(n % 250) + 1}`)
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

  const warehouse = async (body: object) =>
    (await as(d).post('/warehouses', body, null).expect(201)).body as WarehouseDto;

  const client = async (body: object = {}): Promise<ClientDto> =>
    (
      await as(d)
        .post('/clients', { code: `RK${++seq}`, name: `Client ${seq}`, ...body }, null)
        .expect(201)
    ).body as ClientDto;

  const product = async (reference: string, designation: string): Promise<string> => {
    const cat = await catalogOf(t, d);
    return (
      (
        await as(d)
          .post(
            '/products',
            {
              reference,
              designation,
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
  };

  const sell = (seller: Member, truck: WarehouseDto | null, clientId: string, productId: string) =>
    as(d)
      .post('/sales/quick', {
        documentDate: clock.now().toISOString().slice(0, 10),
        clientId,
        sellerId: seller.id,
        ...(truck ? { warehouseId: truck.id } : {}),
        lines: [{ productId, unitId: piece, qty: '1' }],
      })
      .expect(201);

  const target = (
    month: string,
    column: 'vehicleId' | 'zoneId',
    id: string,
    value: number,
    who = d,
  ) =>
    column === 'vehicleId'
      ? tamper(
          t,
        )`INSERT INTO sales_targets (id, "tenantId", "periodStart", "vehicleId", metric, "scopeKey", "targetValue", "updatedAt")
          VALUES (gen_random_uuid(), ${who.tenantId}::uuid, ${`${month}-01`}::date, ${id}::uuid, 'CA_TTC', '', ${value}, now())`
      : tamper(
          t,
        )`INSERT INTO sales_targets (id, "tenantId", "periodStart", "zoneId", metric, "scopeKey", "targetValue", "updatedAt")
          VALUES (gen_random_uuid(), ${who.tenantId}::uuid, ${`${month}-01`}::date, ${id}::uuid, 'CA_TTC', '', ${value}, now())`;

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'Classements', { activity: Activity.DISTRIBUTEUR });
    other = await registerTenant(t, 'Autres classements', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    await withoutGeoCheck(t, other);

    const cat = await catalogOf(t, d);
    piece = cat.units['PIECE']!.id;
    pA = await product('RK-A', 'Article A');
    pB = await product('RK-B', 'Article B');
    pC = await product('RK-C', 'Article C');
    for (const productId of [pA, pB, pC]) {
      await as(d)
        .post('/stock/opening', {
          lines: [{ productId, unitId: piece, qty: '1000', unitCost: '50' }],
        })
        .expect(201);
    }

    const type = (
      await as(d)
        .post('/vehicle-types', { code: 'RKT', name: 'RKT', activity: 'CASH_VAN' }, null)
        .expect(201)
    ).body as VehicleTypeDto;
    const truck = (name: string, wilayaCode: number) =>
      warehouse({ name, code: name, type: 'VEHICLE', vehicleTypeId: type.id, wilayaCode });
    t28 = await truck('VAN-MSILA', 28);
    t05 = await truck('VAN-BATNA', 5);
    t16 = await truck('VAN-ALGER', 16);

    chef = await member(d, 'AREA_MANAGER', undefined, false);
    area = await zone({
      name: 'Hodna',
      kind: 'AREA',
      wilayaCodes: [28, 5],
      responsibleUserId: chef.id,
    });
    supOld = await member(d, 'SUPERVISOR', chef.id, false);
    supB = await member(d, 'SUPERVISOR', chef.id, false);
    manager = await member(d, 'MANAGER');
    storekeeper = await member(d, 'STOREKEEPER');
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
    const main = ((await as(d).get('/warehouses').expect(200)).body as WarehouseDto[]).find(
      (w) => w.isDefault,
    )!;
    for (const truckLoaded of [t28, t05]) {
      const tr = (
        await as(d)
          .post('/stock-transfers', {
            type: 'LOAD',
            fromWarehouseId: main.id,
            toWarehouseId: truckLoaded.id,
            lines: [pA, pB, pC].map((productId) => ({ productId, unitId: piece, qty: '100' })),
          })
          .expect(201)
      ).body as { id: string };
      await as(d).post(`/stock-transfers/${tr.id}/validate`).expect(200);
    }
    cM = await client({ communeCode: MSILA_TOWN.code });
    cB = await client({ communeCode: BATNA_TOWN.code });

    // The month before: one sale of A from T28, for the change.
    clock.set(`${PREVIOUS}-10`);
    await sell(sM, t28, cM.id, pA);
    clock.set(DAY_3);
    await sell(sM, t28, cM.id, pA);
    await sell(sM, t28, cB.id, pB);
    await sell(sB, t05, cB.id, pC);
    await sell(sX, null, cM.id, pA);
    clock.set(DAY_20);
    await sell(sM, t28, cM.id, pA);
    clock.set(`${MONTH}-27`);

    await target(MONTH, 'vehicleId', t28.id, 1000);
    await target(MONTH, 'vehicleId', t16.id, 200);
    await target(MONTH, 'zoneId', msila.id, 500);
    await target(PREVIOUS, 'vehicleId', t28.id, 500);

    // Another company with its own area and a target on it, to prove the isolation.
    otherArea = await zone({ name: 'Autre zone', kind: 'AREA', wilayaCodes: [16] }, other);
    await target(MONTH, 'zoneId', otherArea.id, 900, other);
  }, 240_000);
  afterAll(() => t.close());

  // ------------------------------------------------------------ helpers
  const rankings = async (who: Who, extra = ''): Promise<RankingsDto> =>
    (await as(who).get(`/stats/distribution/rankings?${QUERY}${extra}`).expect(200))
      .body as RankingsDto;
  const board = async (who: Who, name: RankingBoard, extra = ''): Promise<RankingBoardDto> =>
    (await as(who).get(`/stats/distribution/rankings/${name}?${QUERY}${extra}`).expect(200))
      .body as RankingBoardDto;
  const ids = (b: RankingBoardDto | undefined) => (b?.rows ?? []).map((r) => r.id);

  // ------------------------------------------------------------ figures
  it('trucks and products carry the figures of /statistiques for the same filters', async () => {
    const res = await rankings(d);
    const stats = (await as(d).get(`/stats/distribution/by-vehicle?${QUERY}`).expect(200))
      .body as StatsByVehicleDto;
    const trucks = res.boards.trucks!.rows;
    expect(trucks.length).toBeGreaterThan(0);
    for (const row of trucks) {
      const same = stats.rows.find((r) => r.vehicle?.id === row.id);
      if (same) expect(row.figures.caTtc).toBe(cell(same.cells, 'caTtc'));
    }
    expect(trucks.find((r) => r.id === t28.id)!.figures.caTtc).toBe('357.00');
    expect(trucks.find((r) => r.id === t05.id)!.figures.caTtc).toBe('119.00');

    const byProduct = (
      await as(d).get(`/stats/distribution/by-dimension?${QUERY}&dimension=product`).expect(200)
    ).body as StatsByDimensionDto;
    const products = res.boards.products!.rows;
    expect(products).toHaveLength(3);
    for (const row of products) {
      const same = byProduct.rows.find((r) => r.key === row.id)!;
      expect(row.figures.caTtc).toBe(cell(same.cells, 'caTtc'));
      // The caisses of /statistiques for that product: the link the row opens.
      const line = (
        await as(d)
          .get(
            `/stats/distribution/timeline?${QUERY}&productIds=${row.id}&measure=caisses&groupBy=month`,
          )
          .expect(200)
      ).body as StatsTimelineDto;
      expect(row.figures.caisses).toBe(line.buckets[0]!.value);
      expect(row.label).toBe(same.label);
      expect(row.href).toContain('/statistiques');
    }
    // A and B and C: A first (357), then the tie by label (RK-B before RK-C).
    expect(products.map((r) => r.id)).toEqual([pA, pB, pC]);
    expect(products.map((r) => r.rank)).toEqual([1, 2, 3]);
    // The wilaya filter narrows the boards like it narrows /statistiques.
    const w5 = await rankings(d, '&wilayaCodes=5');
    expect(ids(w5.boards.trucks)).toEqual([t05.id]);
  });

  it('the change is read against the previous period, null without one', async () => {
    const res = await rankings(d);
    const trucks = res.boards.trucks!.rows;
    // 357 against 119 the month before.
    expect(trucks.find((r) => r.id === t28.id)!.change).toBe('200.0');
    expect(trucks.find((r) => r.id === t05.id)!.change).toBeNull();
    expect(res.previous).toEqual({ from: `${PREVIOUS}-01`, to: `${PREVIOUS}-28` });
  });

  it('trucks and supervisorPosts come in the order of the dashboard tops for the same month', async () => {
    const dash = (await as(chef).get(`/dashboard?period=month&date=${DAY_20}`).expect(200))
      .body as DashboardDto;
    const res = await rankings(chef);
    expect(ids(res.boards.trucks)).toEqual(dash.top!.trucks!.map((x) => x.id));
    expect(ids(res.boards.supervisorPosts)).toEqual(dash.top!.supervisorPosts!.map((x) => x.id));
    expect(ids(res.boards.supervisorPosts)).toEqual([msila.id, batna.id]);
    for (const row of res.boards.trucks!.rows) {
      const same = dash.top!.trucks!.find((x) => x.id === row.id)!;
      expect([row.figures.caTtc, row.objectif, row.percent, row.holder]).toEqual([
        same.ttc,
        same.objectif,
        same.percent,
        same.holder,
      ]);
    }
    for (const row of res.boards.supervisorPosts!.rows) {
      const same = dash.top!.supervisorPosts!.find((x) => x.id === row.id)!;
      expect([row.figures.caTtc, row.percent, row.label, row.labels]).toEqual([
        same.ttc,
        same.percent,
        same.label,
        same.labels,
      ]);
      // A post has no detail page.
      expect(row.href).toBeNull();
    }
  });

  it('ranks by % of the objective first; a truck with an objective and no sale ranks at 0 %', async () => {
    const res = await rankings(d);
    expect(res.boards.trucks!.byObjective).toBe(true);
    expect(res.boards.trucks!.rows.map((r) => [r.id, r.percent])).toEqual([
      [t28.id, '35.7'],
      [t16.id, '0.0'],
      [t05.id, null],
    ]);
    expect(res.boards.products!.byObjective).toBe(false);
    // The "Sans poste" bucket (the sale of sX) is not a post.
    expect(ids(res.boards.supervisorPosts)).toEqual([msila.id, batna.id]);
    expect(ids(res.boards.areaPosts)).toEqual([area.id]);
    expect(res.boards.areaPosts!.rows[0]!.figures.caTtc).toBe('476.00');
  });

  it('the objective over several months is the sum of the targets of each month', async () => {
    const res = await rankings(d, '').then(() =>
      as(d).get(`/stats/distribution/rankings/trucks?from=${PREVIOUS}-01&to=${TO}`).expect(200),
    );
    const trucks = (res.body as RankingBoardDto).rows;
    // 119 + 357 = 476 against 500 + 1 000.
    expect(trucks.find((r) => r.id === t28.id)).toMatchObject({
      objectif: '1500.00',
      percent: '31.7',
    });
    expect(trucks.find((r) => r.id === t28.id)!.figures.caTtc).toBe('476.00');
  });

  it('« À aider » is the lowest % of the objective, trucks and posts together', async () => {
    const res = await rankings(d);
    const help = res.boards.toHelp!;
    expect(help.rows.map((r) => [r.id, r.kind, r.percent])).toEqual([
      [t16.id, 'truck', '0.0'],
      [t28.id, 'truck', '35.7'],
      [msila.id, 'post', '71.4'],
    ]);
    expect(help.rows.map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(help.rows[2]!.href).toBeNull();
    expect(help.rows[0]!.href).not.toBeNull();
    const own = await board(d, 'toHelp');
    expect(own.rows.map((r) => r.id)).toEqual(help.rows.map((r) => r.id));
  });

  // ------------------------------------------------------------ who sees what
  it('a chef de zone and a supervisor stay inside their reach', async () => {
    const lead = await rankings(chef);
    // T16 (wilaya 16, nobody of his) and its objective are not his.
    expect(ids(lead.boards.trucks).sort()).toEqual([t28.id, t05.id].sort());
    expect(lead.boards.toHelp!.rows.some((r) => r.id === t16.id)).toBe(false);
    expect(Object.keys(lead.boards)).not.toContain('areaPosts');
    // The supervisor of M'Sila reads his truck and no post.
    const sup = await rankings(supOld);
    expect(ids(sup.boards.trucks)).toEqual([t28.id]);
    expect(sup.boards.supervisorPosts).toBeUndefined();
    expect(sup.boards.areaPosts).toBeUndefined();
    await as(supOld).get(`/stats/distribution/rankings/supervisorPosts?${QUERY}`).expect(403);
    // The office sees the whole company.
    expect(ids((await rankings(manager)).boards.trucks)).toEqual(
      ids((await rankings(d)).boards.trucks),
    );
    // The storekeeper gets the page without posts or clients.
    const stock = await rankings(storekeeper);
    expect(stock.boards.trucks).toBeDefined();
    expect(stock.boards.clients).toBeUndefined();
    expect(stock.boards.supervisorPosts).toBeUndefined();
  });

  it('the clients board is for the owner and the manager only', async () => {
    for (const office of [d, manager]) {
      const res = await rankings(office);
      expect(res.boards.clients!.rows.length).toBe(2);
      expect((await board(office, 'clients')).rows.length).toBe(2);
    }
    for (const lead of [chef, supOld, storekeeper]) {
      const res = await rankings(lead);
      expect(Object.keys(res.boards)).not.toContain('clients');
      await as(lead).get(`/stats/distribution/rankings/clients?${QUERY}`).expect(403);
    }
  });

  it('a company never reads the rows of another', async () => {
    const res = await rankings(other);
    const mine = new Set([
      t28.id,
      t05.id,
      t16.id,
      msila.id,
      batna.id,
      area.id,
      pA,
      pB,
      pC,
      cM.id,
      cB.id,
    ]);
    for (const b of Object.values(res.boards)) {
      expect(b.rows.filter((r) => mine.has(r.id))).toEqual([]);
    }
    // Its own target on its own area is the only row it has.
    expect(ids(res.boards.areaPosts)).toEqual([otherArea.id]);
    expect(res.boards.trucks!.rows).toEqual([]);
    expect(res.boards.products!.rows).toEqual([]);
    const theirs = await rankings(d);
    expect(ids(theirs.boards.areaPosts)).not.toContain(otherArea.id);
  });

  // ------------------------------------------------------------ "Voir tout"
  it('pages of "Voir tout" give every row once, in the order of the whole board', async () => {
    for (const name of ['products', 'wilayas', 'communes', 'trucks'] as const) {
      const whole = await board(d, name, '&limit=100');
      expect(whole.nextCursor).toBeNull();
      expect(whole.total).toBe(whole.rows.length);
      for (const limit of [1, 2]) {
        const seen: { id: string; rank: number }[] = [];
        let cursor: string | null = null;
        for (let guard = 0; guard < 20; guard += 1) {
          const page: RankingBoardDto = await board(
            d,
            name,
            `&limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`,
          );
          expect(page.rows.length).toBeLessThanOrEqual(limit);
          seen.push(...page.rows.map((r) => ({ id: r.id, rank: r.rank })));
          cursor = page.nextCursor;
          if (!cursor) break;
        }
        expect(seen.map((r) => r.id)).toEqual(whole.rows.map((r) => r.id));
        expect(new Set(seen.map((r) => r.id)).size).toBe(seen.length);
        expect(seen.map((r) => r.rank)).toEqual(whole.rows.map((_, i) => i + 1));
      }
    }
  });

  it('refuses a bad cursor, a limit over 100 and an unknown board', async () => {
    await as(d)
      .get(`/stats/distribution/rankings/products?${QUERY}&cursor=not-a-cursor`)
      .expect(400);
    await as(d).get(`/stats/distribution/rankings/products?${QUERY}&limit=101`).expect(400);
    await as(d).get(`/stats/distribution/rankings/nope?${QUERY}`).expect(400);
  });
});
