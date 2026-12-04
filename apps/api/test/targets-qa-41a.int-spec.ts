import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type ApiError,
  type AuthResponse,
  type Role,
  type TargetsGridDto,
  type TransferTargetsResultDto,
  type WarehouseDto,
  type ZoneDto,
} from '@erp/shared';
import { ClockService } from '../src/clock/clock.service';
import {
  asTenant,
  bearer,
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
const FEB = `${YEAR}-02`;
const JUL = `${YEAR}-07`;
const AUG = `${YEAR}-08`;
const SEP = `${YEAR}-09`;
const day = (month: string, n: number) => `${month}-${String(n).padStart(2, '0')}`;

interface Member {
  id: string;
  auth: { accessToken: string };
}

/**
 * Phase 41a independent QA (task 04q): truck targets when a seller changes truck in the
 * month, the pré-vendeur's linked truck, a truck shared by two lines, the transfer run twice
 * and its edge rows, the rights of every role. Only what post-targets.int-spec does not prove.
 */
describe('targets on the truck and the post QA (phase 41a)', () => {
  let t: TestApp;
  const clock = new SetClock();
  let d: RegisteredTenant;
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

  const member = async (role: Role, managerId?: string): Promise<Member> => {
    const email = uniqueEmail(role.toLowerCase().replace('_', '-'));
    const n = ++seq;
    const user = await asTenant(d.tenantId, async () =>
      t.prisma.db.user.create({
        data: {
          tenantId: d.tenantId,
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
      .set('X-Forwarded-For', `10.45.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  const zone = async (body: object): Promise<ZoneDto> =>
    (
      await as(d)
        .post('/field-zones', { name: `QA Objectifs ${++seq}`, ...body }, null)
        .expect((r) => {
          if (r.status !== 201) throw new Error(`zone ${r.status} ${JSON.stringify(r.body)}`);
        })
    ).body as ZoneDto;

  const truck = async (code: string, driverId: string | null): Promise<WarehouseDto> => {
    const v = (
      await as(d)
        .post('/warehouses', { name: `Camion QA ${++seq}`, code, type: 'VEHICLE' }, null)
        .expect(201)
    ).body as WarehouseDto;
    if (driverId) await drive(v.id, driverId);
    return v;
  };
  const drive = (vehicleId: string, userId: string) =>
    as(d).post(`/warehouses/${vehicleId}/driver`, { userId }).expect(200);
  const setTruck = (id: string, data: { active?: boolean; deletedAt?: Date }) =>
    asTenant(d.tenantId, () => t.prisma.db.warehouse.update({ where: { id }, data }));
  const link = (userId: string, vehicleId: string | null) =>
    asTenant(d.tenantId, () =>
      t.prisma.db.user.update({ where: { id: userId }, data: { linkedVehicleId: vehicleId } }),
    );

  const grid = async (period: string, teamOf?: string) =>
    (
      await as(d)
        .get(`/targets?period=${period}${teamOf ? `&teamOf=${teamOf}` : ''}`)
        .expect(200)
    ).body as TargetsGridDto;
  const lineOf = (g: TargetsGridDto, id: string) => g.rows.find((r) => r.id === id)!;
  const put = (period: string, cells: object[]) =>
    as(d).put(`/targets?period=${period}`, { cells });
  const da = (subject: object, value: string | null) => ({
    ...subject,
    metric: 'CA_TTC',
    scope: null,
    value,
  });
  const u = (m: Member) => ({ userId: m.id });
  const team = (m: Member) => ({ teamManagerId: m.id });

  const stored = (period: string) =>
    asTenant(d.tenantId, () =>
      t.prisma.db.salesTarget.findMany({
        where: { periodStart: new Date(`${period}-01T00:00:00.000Z`) },
        orderBy: [{ createdAt: 'asc' }],
      }),
    );
  const insert = (
    period: string,
    subject: { userId?: string; teamManagerId?: string; vehicleId?: string; zoneId?: string },
    value: string,
  ) =>
    asTenant(d.tenantId, () =>
      t.prisma.db.salesTarget.create({
        data: {
          tenantId: d.tenantId,
          periodStart: new Date(`${period}-01T00:00:00.000Z`),
          metric: 'CA_TTC',
          targetValue: value,
          ...subject,
        },
      }),
    );
  const transfer = (who: { auth: { accessToken: string } }) =>
    as(who).post('/targets/transfer', {}, null);

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'Objectifs QA', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    chef = await member('AREA_MANAGER');
    area = await zone({
      name: 'QA Hodna',
      kind: 'AREA',
      wilayaCodes: [28],
      responsibleUserId: chef.id,
    });
  }, 120_000);
  afterAll(() => t.close());
  afterEach(() => clock.reset());

  const post = async (commune: number) => {
    const sup = await member('SUPERVISOR', chef.id);
    const city = await zone({
      kind: 'CITY',
      parentZoneId: area.id,
      communeCodes: [commune],
      responsibleUserId: sup.id,
    });
    return { sup, city };
  };

  it('a seller who changes truck in the month: the target stays on the truck, his line follows his new truck', async () => {
    const { sup } = await post(2811);
    const s1 = await member('SELLER', sup.id);
    const s2 = await member('SELLER', sup.id);
    const t1 = await truck('QA-T1', s1.id);
    const t2 = await truck('QA-T2', s2.id);
    clock.set(day(JUL, 2));
    await put(JUL, [da(u(s1), '1000')]).expect(200);
    expect(
      (await stored(JUL)).map((r) => [r.vehicleId, r.userId, r.targetValue.toString()]),
    ).toEqual([[t1.id, null, '1000']]);

    // Mid-month the two sellers swap trucks.
    clock.set(day(JUL, 15));
    await drive(t1.id, s2.id);
    await drive(t2.id, s1.id);
    let g = await grid(JUL, sup.id);
    expect(lineOf(g, s1.id).on).toMatchObject({ kind: 'VEHICLE', id: t2.id });
    expect(lineOf(g, s1.id).cells['total']?.da ?? null).toBeNull();
    expect(lineOf(g, s2.id).on).toMatchObject({ kind: 'VEHICLE', id: t1.id });
    expect(lineOf(g, s2.id).cells['total']!.da).toBe('1000.00');

    // Typing on s1 now writes on his new truck; the first truck's target is untouched.
    await put(JUL, [da(u(s1), '400')]).expect(200);
    const rows = await stored(JUL);
    expect(rows.map((r) => [r.vehicleId, r.targetValue.toString()]).sort()).toEqual(
      [
        [t1.id, '1000'],
        [t2.id, '400'],
      ].sort(),
    );
    expect(rows.every((r) => r.userId === null)).toBe(true);
    g = await grid(JUL, sup.id);
    expect(lineOf(g, s1.id).cells['total']!.da).toBe('400.00');
  });

  it('a pré-vendeur: his linked truck first, else the one he drives, else the person; a dead truck is no carrier', async () => {
    const { sup } = await post(2812);
    const pv = await member('PREVENDEUR', sup.id);
    const linked = await truck('QA-PV-LINK', null);
    const driven = await truck('QA-PV-DRIVE', null);
    await asTenant(d.tenantId, () =>
      t.prisma.db.warehouse.update({ where: { id: driven.id }, data: { assignedUserId: pv.id } }),
    );
    await link(pv.id, linked.id);
    clock.set(day(AUG, 2));
    expect(lineOf(await grid(AUG, sup.id), pv.id).on).toMatchObject({ id: linked.id });

    await setTruck(linked.id, { active: false });
    expect(lineOf(await grid(AUG, sup.id), pv.id).on).toMatchObject({ id: driven.id });

    await setTruck(driven.id, { deletedAt: new Date() });
    expect(lineOf(await grid(AUG, sup.id), pv.id).on).toBeNull();
    await put(AUG, [da(u(pv), '300')]).expect(200);
    const mine = (await stored(AUG)).filter((r) => r.userId === pv.id);
    expect(mine.map((r) => [r.vehicleId, r.targetValue.toString()])).toEqual([[null, '300']]);
  });

  it("a pré-vendeur linked to the seller's truck: one shared target, refused twice in one save, counted once, transferred once", async () => {
    const { sup } = await post(2813);
    const seller = await member('SELLER', sup.id);
    const pv = await member('PREVENDEUR', sup.id);
    const v = await truck('QA-SHARED', seller.id);
    await link(pv.id, v.id);
    clock.set(day(SEP, 2));
    await put(SEP, [da(team(sup), '1000')]).expect(200);

    const twice = await put(SEP, [da(u(seller), '100'), da(u(pv), '200')]).expect(400);
    expect(JSON.stringify((twice.body as ApiError).details)).toContain('duplicate_cell');

    await put(SEP, [da(u(pv), '300')]).expect(200);
    const g = await grid(SEP, sup.id);
    expect(lineOf(g, seller.id).cells['total']!.da).toBe('300.00');
    expect(lineOf(g, pv.id).cells['total']!.da).toBe('300.00');
    expect(g.remaining!['total']!.da).toBe('700.00');

    // Person rows typed before 41a for both lines: the first moves, the second is skipped.
    const sup2 = (await post(2814)).sup;
    const s2 = await member('SELLER', sup2.id);
    const pv2 = await member('PREVENDEUR', sup2.id);
    const v2 = await truck('QA-SHARED-2', s2.id);
    await link(pv2.id, v2.id);
    await insert(SEP, { userId: s2.id }, '111');
    await insert(SEP, { userId: pv2.id }, '222');
    const first = (await transfer(d).expect(200)).body as TransferTargetsResultDto;
    const rows = await stored(SEP);
    expect(rows.filter((r) => r.vehicleId === v2.id).map((r) => r.targetValue.toString())).toEqual([
      '111',
    ]);
    expect(rows.filter((r) => r.userId === pv2.id).map((r) => r.targetValue.toString())).toEqual([
      '222',
    ]);
    expect(rows.filter((r) => r.userId === s2.id)).toEqual([]);
    // The team target typed through the grid is already on the city post: only s2's row moves.
    expect(first).toEqual({ period: SEP, moved: 1, skipped: 1, withoutCarrier: 0 });
    // A second run moves nothing.
    const second = (await transfer(d).expect(200)).body as TransferTargetsResultDto;
    expect(second).toMatchObject({ moved: 0, skipped: 1 });
    expect(await stored(SEP)).toHaveLength(rows.length);
  });

  it("the transfer leaves a dead truck, a deleted person, a lead's own cell and a chef without an area; a row typed after a first run is skipped", async () => {
    const { sup, city } = await post(2815);
    const sellerDeadTruck = await member('SELLER', sup.id);
    const gone = await member('SELLER', sup.id);
    const ok = await member('SELLER', sup.id);
    const dead = await truck('QA-DEAD', sellerDeadTruck.id);
    await truck('QA-GONE', gone.id);
    const live = await truck('QA-LIVE', ok.id);
    await setTruck(dead.id, { active: false });
    await asTenant(d.tenantId, () =>
      t.prisma.db.user.update({ where: { id: gone.id }, data: { deletedAt: new Date() } }),
    );
    // A chef de zone who holds only a city (interim): no area post for his team target.
    const interim = await member('AREA_MANAGER');
    await zone({ kind: 'CITY', communeCodes: [3501], responsibleUserId: interim.id });

    await insert(FEB, { userId: sellerDeadTruck.id }, '10');
    await insert(FEB, { userId: gone.id }, '20');
    await insert(FEB, { userId: sup.id }, '30');
    await insert(FEB, { teamManagerId: interim.id }, '40');
    await insert(FEB, { userId: ok.id }, '50');
    clock.set(day(FEB, 5));
    expect((await transfer(d).expect(200)).body).toEqual({
      period: FEB,
      moved: 1,
      skipped: 0,
      withoutCarrier: 4,
    });
    let rows = await stored(FEB);
    expect(
      rows.filter((r) => r.vehicleId === live.id).map((r) => r.targetValue.toString()),
    ).toEqual(['50']);
    expect(rows.filter((r) => r.userId !== null || r.teamManagerId !== null)).toHaveLength(4);
    expect(rows.filter((r) => r.zoneId === city.id)).toEqual([]);

    // Someone types a person row again (an old screen): the truck keeps its value.
    await insert(FEB, { userId: ok.id }, '99');
    expect((await transfer(d).expect(200)).body).toEqual({
      period: FEB,
      moved: 0,
      skipped: 1,
      withoutCarrier: 4,
    });
    rows = await stored(FEB);
    expect(
      rows.filter((r) => r.vehicleId === live.id).map((r) => r.targetValue.toString()),
    ).toEqual(['50']);
    expect(rows.filter((r) => r.userId === ok.id).map((r) => r.targetValue.toString())).toEqual([
      '99',
    ]);
  });

  it('every role but the owner and the managers is refused the transfer', async () => {
    clock.set(day(FEB, 6));
    const roles: Role[] = [
      'SELLER',
      'STOREKEEPER',
      'SUPERVISOR',
      'LIVREUR',
      'AREA_MANAGER',
      'PREVENDEUR',
    ];
    for (const role of roles) {
      const who = await member(role);
      const res = await transfer(who);
      expect([role, res.status]).toEqual([role, 403]);
    }
    await transfer(await member('MANAGER')).expect(200);
  });
});
