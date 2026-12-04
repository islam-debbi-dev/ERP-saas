import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type AuthResponse,
  type ClientDto,
  type IncentivePlanDto,
  type IncentiveRunDetailDto,
  type ObjectivesDto,
  type ProductDto,
  type Role,
  type StatsHomeDto,
  type TargetsGridDto,
  type TransferTargetsResultDto,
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

// Months ahead of the real time: the zones (and their first holder rows) are older.
const YEAR = new Date().getUTCFullYear() + 1;
const MONTH = `${YEAR}-03`;
const APR = `${YEAR}-04`;
const MAY = `${YEAR}-05`;
const JUN = `${YEAR}-06`;
const day = (month: string, n: number) => `${month}-${String(n).padStart(2, '0')}`;

interface Member {
  id: string;
  auth: { accessToken: string };
}

/**
 * Phase 41a task 03: the /objectifs grid writes a seller line on his truck and a team line on
 * the post its lead holds; achievement follows the truck or the post; the one-shot transfer.
 */
describe('targets on the truck and the post (phase 41a)', () => {
  let t: TestApp;
  const clock = new SetClock();
  let d: RegisteredTenant;
  let other: RegisteredTenant;
  let productId: string;
  let piece: string;
  let seq = 0;
  let chef: Member;
  let area: ZoneDto;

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

  const member = async (who: RegisteredTenant, role: Role, managerId?: string): Promise<Member> => {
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
    await grantAllWarehouses(t, user.id);
    const login = await t
      .http()
      .post('/auth/login')
      .set('X-Forwarded-For', `10.43.${Math.floor(n / 250)}.${(n % 250) + 1}`)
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

  const truck = async (code: string, driverId: string | null): Promise<WarehouseDto> => {
    const v = (
      await as(d)
        .post('/warehouses', { name: `Camion ${++seq}`, code, type: 'VEHICLE' }, null)
        .expect(201)
    ).body as WarehouseDto;
    if (driverId) await drive(v.id, driverId);
    return v;
  };
  const drive = (vehicleId: string, userId: string) =>
    as(d).post(`/warehouses/${vehicleId}/driver`, { userId }).expect(200);

  const client = async (): Promise<ClientDto> =>
    (
      await as(d)
        .post('/clients', { code: `PT${++seq}`, name: `Client ${seq}` }, null)
        .expect(201)
    ).body as ClientDto;

  /** The owner sells `qty` pieces (119 DA TTC each) in the name of `sellerId` on `on`. */
  const sell = async (on: string, sellerId: string, qty: number) => {
    clock.set(on);
    await as(d)
      .post('/sales/quick', {
        documentDate: on,
        clientId: (await client()).id,
        sellerId,
        lines: [{ productId, unitId: piece, qty: String(qty) }],
      })
      .expect(201);
  };

  const grid = async (who: Member | RegisteredTenant, period: string, teamOf?: string) =>
    (
      await as(who)
        .get(`/targets?period=${period}${teamOf ? `&teamOf=${teamOf}` : ''}`)
        .expect(200)
    ).body as TargetsGridDto;
  const put = (who: Member | RegisteredTenant, period: string, cells: object[]) =>
    as(who).put(`/targets?period=${period}`, { cells });
  const da = (subject: object, value: string | null) => ({
    ...subject,
    metric: 'CA_TTC',
    scope: null,
    value,
  });
  const u = (m: Member) => ({ userId: m.id });
  const team = (m: Member) => ({ teamManagerId: m.id });

  const stored = (period: string, who: RegisteredTenant = d) =>
    asTenant(who.tenantId, () =>
      t.prisma.db.salesTarget.findMany({
        where: { periodStart: new Date(`${period}-01T00:00:00.000Z`) },
        orderBy: [{ createdAt: 'asc' }],
      }),
    );
  const insert = (
    period: string,
    subject: { userId?: string; teamManagerId?: string; vehicleId?: string; zoneId?: string },
    value: string,
    metric = 'CA_TTC',
  ) =>
    asTenant(d.tenantId, () =>
      t.prisma.db.salesTarget.create({
        data: {
          tenantId: d.tenantId,
          periodStart: new Date(`${period}-01T00:00:00.000Z`),
          metric,
          targetValue: value,
          ...subject,
        },
      }),
    );
  const transfer = (who: Member | RegisteredTenant) => as(who).post('/targets/transfer', {}, null);

  const objectives = async (who: Member | RegisteredTenant, query: string, today: string) => {
    clock.set(today);
    return (await as(who).get(`/stats/objectives?${query}&by=person`).expect(200)).body as ObjectivesDto;
  };

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'Objectifs des postes', { activity: Activity.DISTRIBUTEUR });
    other = await registerTenant(t, 'Autres objectifs', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    const cat = await catalogOf(t, d);
    piece = cat.units['PIECE']!.id;
    productId = (
      (
        await as(d)
          .post(
            '/products',
            {
              reference: `PT-${Date.now()}`,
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
    chef = await member(d, 'AREA_MANAGER');
    area = await zone({
      name: 'Hodna',
      kind: 'AREA',
      wilayaCodes: [28],
      responsibleUserId: chef.id,
    });
  }, 120_000);
  afterAll(() => t.close());
  afterEach(() => clock.reset());

  /** A supervisor holding a new city of the area, with his sellers. */
  const post = async (name: string, commune: number) => {
    const sup = await member(d, 'SUPERVISOR', chef.id);
    const city = await zone({
      name,
      kind: 'CITY',
      parentZoneId: area.id,
      communeCodes: [commune],
      responsibleUserId: sup.id,
    });
    return { sup, city };
  };

  describe('the grid writes on the truck and the post', () => {
    it('a seller line writes on his truck, a pré-vendeur on his linked truck, a team line on the post; without one it stays on the person', async () => {
      const { sup, city } = await post("M'Sila", 2801);
      const noPost = await member(d, 'SUPERVISOR', chef.id);
      const driver = await member(d, 'SELLER', sup.id);
      const walker = await member(d, 'SELLER', sup.id);
      const pv = await member(d, 'PREVENDEUR', sup.id);
      const t1 = await truck('VAN-MIX-MSILA', driver.id);
      const t2 = await truck('VAN-PV-MSILA', null);
      await asTenant(d.tenantId, () =>
        t.prisma.db.user.update({ where: { id: pv.id }, data: { linkedVehicleId: t2.id } }),
      );

      clock.set(day(MONTH, 3));
      await put(d, MONTH, [
        da(u(driver), '1000'),
        da(u(walker), '2000'),
        da(u(pv), '3000'),
        da(team(sup), '9000'),
        da(team(noPost), '4000'),
        da(team(chef), '20000'),
      ]).expect(200);

      const rows = await stored(MONTH);
      const on = (r: (typeof rows)[number]) => ({
        userId: r.userId,
        teamManagerId: r.teamManagerId,
        vehicleId: r.vehicleId,
        zoneId: r.zoneId,
        value: r.targetValue.toString(),
      });
      const none = { userId: null, teamManagerId: null, vehicleId: null, zoneId: null };
      expect(rows.map(on)).toEqual(
        expect.arrayContaining([
          { ...none, vehicleId: t1.id, value: '1000' },
          { ...none, userId: walker.id, value: '2000' },
          { ...none, vehicleId: t2.id, value: '3000' },
          { ...none, zoneId: city.id, value: '9000' },
          { ...none, teamManagerId: noPost.id, value: '4000' },
          { ...none, zoneId: area.id, value: '20000' },
        ]),
      );
      expect(rows).toHaveLength(6);

      // The supervisor's grid: each line says where its target is.
      const g = await grid(d, MONTH, sup.id);
      const row = (id: string) => g.rows.find((r) => r.id === id)!;
      expect(row(driver.id).on).toEqual({ kind: 'VEHICLE', id: t1.id, label: 'VAN-MIX-MSILA' });
      expect(row(driver.id).cells['total']!.da).toBe('1000.00');
      expect(row(walker.id).on).toBeNull();
      expect(row(walker.id).cells['total']!.da).toBe('2000.00');
      expect(row(pv.id).on).toEqual({ kind: 'VEHICLE', id: t2.id, label: 'VAN-PV-MSILA' });
      expect(row(pv.id).cells['total']!.da).toBe('3000.00');
      expect(g.received!['total']!.da).toBe('9000.00');
      expect(g.remaining!['total']!.da).toBe('3000.00');

      // The company view: the leads on their posts.
      const c = await grid(d, MONTH);
      const lead = (id: string) => c.rows.find((r) => r.id === id)!;
      expect(lead(sup.id).on).toEqual({ kind: 'ZONE', id: city.id, label: "M'Sila" });
      expect(lead(sup.id).cells['total']!.da).toBe('9000.00');
      expect(lead(chef.id).on).toEqual({ kind: 'ZONE', id: area.id, label: 'Hodna' });
      expect(lead(chef.id).cells['total']!.da).toBe('20000.00');
      expect(lead(noPost.id).on).toBeNull();
      expect(lead(noPost.id).cells['total']!.da).toBe('4000.00');
      // A truck or post target is never the company's own.
      expect(c.received).toEqual({});

      // The seller's own row (no TARGETS_EDIT) reads his truck too.
      const mine = await grid(driver, MONTH);
      expect(mine.rows[0]!.on).toEqual({ kind: 'VEHICLE', id: t1.id, label: 'VAN-MIX-MSILA' });
      expect(mine.rows[0]!.cells['total']!.da).toBe('1000.00');

      // Copy to the next month keeps the truck and the post.
      clock.set(day(MONTH, 20));
      expect(
        (await as(d).post('/targets/copy', { from: MONTH, to: APR }, null).expect(200)).body,
      ).toMatchObject({ copied: 6 });
      expect((await stored(APR)).map(on)).toEqual(expect.arrayContaining(rows.map(on)));
    });

    it('precedence: a month with only person targets reads as before; a truck target wins; a save moves the cell, a clear empties it', async () => {
      const { sup } = await post('Sidi Aissa', 2802);
      const seller = await member(d, 'SELLER', sup.id);
      const v = await truck('VAN-SA', seller.id);
      const P = JUN;
      await insert(P, { userId: seller.id }, '500');
      await insert(P, { teamManagerId: sup.id }, '700');

      clock.set(day(P, 2));
      let g = await grid(d, P, sup.id);
      expect(g.rows.find((r) => r.id === seller.id)!.cells['total']!.da).toBe('500.00');
      expect(g.received!['total']!.da).toBe('700.00');

      await insert(P, { vehicleId: v.id }, '800');
      g = await grid(d, P, sup.id);
      expect(g.rows.find((r) => r.id === seller.id)!.cells['total']!.da).toBe('800.00');

      // A save writes on the truck and takes the person's cell away.
      await put(d, P, [da(u(seller), '600')]).expect(200);
      let mine = (await stored(P)).filter((r) => r.userId === seller.id || r.vehicleId === v.id);
      expect(mine.map((r) => [r.vehicleId, r.userId, r.targetValue.toString()])).toEqual([
        [v.id, null, '600'],
      ]);
      // A clear leaves nothing behind (no older person value coming back).
      await insert(P, { userId: seller.id }, '500');
      await put(d, P, [da(u(seller), null)]).expect(200);
      mine = (await stored(P)).filter((r) => r.userId === seller.id || r.vehicleId === v.id);
      expect(mine).toEqual([]);
    });
  });

  describe('achievement follows the truck and the post', () => {
    it('a truck target counts the sales of the truck whoever drove it, the same on /stats/objectives and the home', async () => {
      const { sup } = await post('Magra', 2803);
      const first = await member(d, 'SELLER', sup.id);
      const second = await member(d, 'SELLER', sup.id);
      const v = await truck('VAN-MAGRA', first.id);
      await sell(day(MONTH, 3), first.id, 2);
      clock.set(day(MONTH, 10));
      await drive(v.id, second.id);
      await sell(day(MONTH, 12), second.id, 1);

      clock.set(day(MONTH, 12));
      await put(d, MONTH, [da(u(second), '1000')]).expect(200);

      const today = day(MONTH, 25);
      const alone = await objectives(d, `period=${MONTH}&scope=member&id=${second.id}`, today);
      expect(alone.totals.da.objectif).toBe('1000.00');
      // The line stays his own sales; the truck target's achievement is the truck's sales.
      expect(alone.totals.da.realisation).toBe('119.00');
      expect(alone.totals.da.on).toMatchObject({
        kind: 'VEHICLE',
        id: v.id,
        label: 'VAN-MAGRA',
        realisation: '357.00',
        percent: '35.7',
      });

      const teamView = await objectives(d, `period=${MONTH}&scope=team&id=${sup.id}`, today);
      const row = teamView.members.find((m) => m.id === second.id)!;
      expect([
        row.da.objectif,
        row.da.realisation,
        row.da.on?.realisation,
        row.da.on?.percent,
      ]).toEqual(['1000.00', '119.00', '357.00', '35.7']);
      // The first driver has no truck and no target now: his own sales.
      const old = teamView.members.find((m) => m.id === first.id)!;
      expect([old.da.objectif, old.da.realisation, old.da.on]).toEqual([null, '238.00', undefined]);

      clock.set(today);
      const home = (await as(sup).get(`/stats/home?period=${MONTH}&by=person`).expect(200))
        .body as StatsHomeDto;
      if (home.kind !== 'team') throw new Error('team home expected');
      const card = home.members.find((m) => m.id === second.id)!;
      expect(card.target).toMatchObject({
        basis: 'CA_TTC',
        objectif: row.da.objectif,
        realisation: row.da.realisation,
        percent: row.da.percent,
      });
    });

    it('a post target counts the sales of the post across a holder change, a chef de zone the sales of his area', async () => {
      const { sup: oldHolder, city } = await post('Bou Saada', 2804);
      const newHolder = await member(d, 'SUPERVISOR', chef.id);
      const seller = await member(d, 'SELLER', oldHolder.id);
      await sell(day(MONTH, 3), seller.id, 1);
      clock.set(day(MONTH, 15));
      await as(d)
        .post(`/field-zones/${city.id}/holder`, { userId: newHolder.id, reason: 'relève' })
        .expect(200);
      await sell(day(MONTH, 20), seller.id, 2);

      clock.set(day(MONTH, 20));
      // Without a post target the team view counts the new holder's sales only.
      const today = day(MONTH, 25);
      const before = await objectives(d, `period=${MONTH}&scope=team&id=${newHolder.id}`, today);
      expect(before.totals.da.realisation).toBe('238.00');

      clock.set(day(MONTH, 20));
      await put(d, MONTH, [da(team(newHolder), '1000')]).expect(200);
      expect(
        (await stored(MONTH))
          .filter((r) => r.zoneId === city.id)
          .map((r) => r.targetValue.toString()),
      ).toEqual(['1000']);
      const after = await objectives(d, `period=${MONTH}&scope=team&id=${newHolder.id}`, today);
      expect(after.totals.da.objectif).toBe('1000.00');
      expect(after.totals.da.realisation).toBe('238.00');
      expect(after.totals.da.on).toMatchObject({
        kind: 'ZONE',
        id: city.id,
        label: 'Bou Saada',
        realisation: '357.00',
        percent: '35.7',
      });

      // A chef de zone's area target: the sales of every post of the area (held from now,
      // before the month).
      clock.reset();
      const chef2 = await member(d, 'AREA_MANAGER');
      const ziban = await zone({
        name: 'Ziban',
        kind: 'AREA',
        wilayaCodes: [7],
        responsibleUserId: chef2.id,
      });
      const sup2 = await member(d, 'SUPERVISOR', chef2.id);
      await zone({
        name: 'Biskra',
        kind: 'CITY',
        parentZoneId: ziban.id,
        communeCodes: [701],
        responsibleUserId: sup2.id,
      });
      const s2 = await member(d, 'SELLER', sup2.id);
      await sell(day(MONTH, 5), s2.id, 3);
      clock.set(day(MONTH, 20));
      await put(d, MONTH, [da(team(chef2), '2000')]).expect(200);
      const areaView = await objectives(d, `period=${MONTH}&scope=area&id=${chef2.id}`, today);
      expect(areaView.totals.da.objectif).toBe('2000.00');
      expect(areaView.totals.da.on).toMatchObject({
        kind: 'ZONE',
        id: ziban.id,
        label: 'Ziban',
        realisation: '357.00',
        percent: '17.9',
      });
    });

    it('measures every truck and every post in a bounded number of engine runs (audit 04p P2)', async () => {
      const engine = t.app.get(StatsQueryService);
      const today = day(MONTH, 26);
      const runsOf = async () => {
        const spy = jest.spyOn(engine, 'run');
        try {
          const page = await objectives(d, `period=${MONTH}&scope=area&id=${chef.id}`, today);
          return { runs: spy.mock.calls.length, page };
        } finally {
          spy.mockRestore();
        }
      };
      const before = await runsOf();
      // Three more posts (the area's lines) and trucks, each with a target of the month.
      clock.set(day(MONTH, 20));
      for (const [name, commune] of [
        ['Hammam Dalaa', 2811],
        ['Ouanougha', 2812],
        ['Tarmount', 2813],
      ] as const) {
        const { sup } = await post(name, commune);
        const s = await member(d, 'SELLER', sup.id);
        await truck(`VAN-${commune}`, s.id);
        await put(d, MONTH, [da(u(s), '100'), da(team(sup), '300')]).expect(200);
      }
      const after = await runsOf();
      const carriers = (p: ObjectivesDto) =>
        p.members.filter((m) => m.da.on || m.caisses.on || m.factures.on).length;
      expect(carriers(after.page)).toBeGreaterThan(carriers(before.page));
      expect(after.runs).toBe(before.runs);
    });
  });

  describe('"Transférer les objectifs du mois vers les postes"', () => {
    it('moves the person targets of the current month to the truck or post, once; skips a cell already there; audited', async () => {
      const { sup, city } = await post('Ain El Melh', 2805);
      const driver = await member(d, 'SELLER', sup.id);
      const taken = await member(d, 'SELLER', sup.id);
      const walker = await member(d, 'SELLER', sup.id);
      const pv = await member(d, 'PREVENDEUR', sup.id);
      const v1 = await truck('VAN-AEM-1', driver.id);
      const v2 = await truck('VAN-AEM-2', taken.id);
      const v3 = await truck('VAN-AEM-PV', null);
      await asTenant(d.tenantId, () =>
        t.prisma.db.user.update({ where: { id: pv.id }, data: { linkedVehicleId: v3.id } }),
      );
      await insert(MAY, { userId: driver.id }, '100');
      await insert(MAY, { userId: driver.id }, '7', 'NB_BL');
      await insert(MAY, { userId: taken.id }, '200');
      await insert(MAY, { vehicleId: v2.id }, '250');
      await insert(MAY, { userId: walker.id }, '300');
      await insert(MAY, { userId: pv.id }, '400');
      await insert(MAY, { teamManagerId: sup.id }, '900');
      // A bonus target is not a grid figure: it stays on the person (the primes are unchanged).
      await insert(MAY, { userId: driver.id }, '5000', 'CA_HT');
      // Another month is not touched.
      await insert(JUN, { userId: walker.id }, '1');

      clock.set(day(MAY, 10));
      const first = (await transfer(d).expect(200)).body as TransferTargetsResultDto;
      expect(first).toEqual({ period: MAY, moved: 4, skipped: 1, withoutCarrier: 1 });

      const rows = await stored(MAY);
      const at = (where: (r: (typeof rows)[number]) => boolean) =>
        rows
          .filter(where)
          .map((r) => `${r.metric} ${r.targetValue.toString()}`)
          .sort();
      expect(at((r) => r.vehicleId === v1.id)).toEqual(['CA_TTC 100', 'NB_BL 7']);
      expect(at((r) => r.userId === driver.id)).toEqual(['CA_HT 5000']);
      expect(at((r) => r.vehicleId === v2.id)).toEqual(['CA_TTC 250']);
      expect(at((r) => r.userId === taken.id)).toEqual(['CA_TTC 200']);
      expect(at((r) => r.userId === walker.id)).toEqual(['CA_TTC 300']);
      expect(at((r) => r.vehicleId === v3.id)).toEqual(['CA_TTC 400']);
      expect(at((r) => r.zoneId === city.id)).toEqual(['CA_TTC 900']);
      expect(at((r) => r.teamManagerId === sup.id)).toEqual([]);

      const second = (await transfer(d).expect(200)).body as TransferTargetsResultDto;
      expect(second).toEqual({ period: MAY, moved: 0, skipped: 1, withoutCarrier: 1 });
      expect(await stored(MAY)).toHaveLength(rows.length);

      const audits = await asTenant(d.tenantId, () =>
        t.prisma.db.auditLog.findMany({ where: { action: 'TARGETS_TRANSFERRED' } }),
      );
      expect(audits).toHaveLength(1);
      expect(audits[0]!.after).toMatchObject({
        period: MAY,
        moved: 4,
        skipped: 1,
        withoutCarrier: 1,
      });
    });

    it('is for the owner and the managers only', async () => {
      const { sup } = await post('Chellal', 2806);
      const seller = await member(d, 'SELLER', sup.id);
      const manager = await member(d, 'MANAGER');
      clock.set(day(MAY, 12));
      for (const who of [chef, sup, seller]) await transfer(who).expect(403);
      await transfer(manager).expect(200);
    });

    it('stays in its company', async () => {
      const { sup } = await post('Chellal Nord', 2809);
      const seller = await member(d, 'SELLER', sup.id);
      await truck('VAN-OD', seller.id);
      await insert(JUN, { userId: seller.id }, '50');
      clock.set(day(JUN, 3));
      const before = await stored(JUN);
      expect((await transfer(other).expect(200)).body).toEqual({
        period: JUN,
        moved: 0,
        skipped: 0,
        withoutCarrier: 0,
      });
      expect(await stored(JUN)).toEqual(before);
      // The other company sees none of these rows, as its own or as a company target.
      expect((await grid(other, JUN)).received).toEqual({});
      expect(await stored(JUN, other)).toEqual([]);
      // Nor can it write on this company's people.
      await put(other, JUN, [da(u(seller), '9')]).expect(404);
    });
  });

  describe('bonuses', () => {
    it('a truck or post row never changes a bonus, a phase 18 target or "mes objectifs"', async () => {
      const { sup, city } = await post('Ouled Madhi', 2810);
      const seller = await member(d, 'SELLER', sup.id);
      const v = await truck('VAN-BS', seller.id);
      const month = `${YEAR + 1}-02`;
      const plan = (
        await as(d)
          .post(
            '/incentive-plans',
            { name: 'Primes', period: 'MONTH', validFrom: `${month}-01` },
            null,
          )
          .expect(201)
      ).body as IncentivePlanDto;
      for (const [appliesTo, roleOrUserId] of [
        ['ROLE', 'SELLER'],
        ['TEAM_MANAGER', sup.id],
      ]) {
        await as(d)
          .post(
            `/incentive-plans/${plan.id}/rules`,
            {
              name: `Prime ${appliesTo}`,
              appliesTo,
              roleOrUserId,
              params: {
                type: 'FIXED_ON_TARGET',
                metric: 'CA_HT',
                minPct: '0',
                amount: '1000',
                gates: [],
              },
            },
            null,
          )
          .expect(201);
      }
      await as(d)
        .post(`/incentive-plans/${plan.id}/activate`, {}, null)
        .expect((r) => {
          expect([200, 201]).toContain(r.status);
        });
      await as(d)
        .put('/sales-targets/bulk', {
          period: month,
          metric: 'CA_HT',
          rows: [
            { userId: seller.id, value: '5000' },
            { teamManagerId: sup.id, value: '9000' },
          ],
        })
        .expect(200);
      const read = async () => {
        const run = await as(d).post('/incentive-runs', { planId: plan.id, period: month }, null);
        expect([200, 201]).toContain(run.status);
        const { users, total } = run.body as IncentiveRunDetailDto;
        return {
          total,
          lines: users.map((x) => `${x.user.id} ${x.total}`).sort(),
          list: (await as(d).get(`/sales-targets?period=${month}`).expect(200)).body as unknown,
          mine: (await as(seller).get('/me/objectives').expect(200)).body as unknown,
        };
      };
      const before = await read();
      expect(Number(before.total)).toBeGreaterThan(0);
      // Truck and post rows on the bonus figure itself (no screen writes one) and on the grid.
      for (const metric of ['CA_HT', 'CA_TTC']) {
        await insert(month, { vehicleId: v.id }, '1', metric);
        await insert(month, { zoneId: city.id }, '1', metric);
      }
      expect(await read()).toEqual(before);
    });
  });
});
