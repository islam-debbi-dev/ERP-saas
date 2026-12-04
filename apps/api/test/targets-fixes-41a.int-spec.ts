import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type ApiError,
  type AuthResponse,
  ErrorCode,
  Role,
  type TransferTargetsResultDto,
  type WarehouseDto,
  type ZoneDto,
} from '@erp/shared';
import { ClockService } from '../src/clock/clock.service';
import { carriersOf } from '../src/incentives/target-carriers';
import {
  asTenant,
  bearer,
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

// Months ahead of the real time: the zones (and their first holder rows) are older.
const YEAR = new Date().getUTCFullYear() + 1;
const MAR = `${YEAR}-03`;
const APR = `${YEAR}-04`;
const MAY = `${YEAR}-05`;
const day = (month: string, n: number) => `${month}-${String(n).padStart(2, '0')}`;
const errorOf = (res: { body: unknown }) => res.body as ApiError;

interface Member {
  id: string;
  auth: { accessToken: string };
}

/**
 * Phase 41a fixes of the four audits (task 05) on the truck and post targets: a lead never
 * writes the target of a truck shared with another team (04s S1), the transfer moves each
 * row in place (04p P3) and needs TARGETS_EDIT (04s S4), and the carrier of a lead reads the
 * holder history (04c 5).
 */
describe('targets on the truck and the post fixes (phase 41a)', () => {
  let t: TestApp;
  const clock = new SetClock();
  let d: RegisteredTenant;
  let seq = 0;
  let chef: Member;
  let area: ZoneDto;

  const as = (who: { auth: { accessToken: string } }) => ({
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
      .set('X-Forwarded-For', `10.48.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  const zone = async (body: object): Promise<ZoneDto> =>
    (
      await as(d)
        .post('/field-zones', { name: `Fix Objectifs ${++seq}`, ...body }, null)
        .expect((r) => {
          if (r.status !== 201) throw new Error(`zone ${r.status} ${JSON.stringify(r.body)}`);
        })
    ).body as ZoneDto;

  const truck = async (code: string, driverId: string | null): Promise<WarehouseDto> => {
    const v = (
      await as(d)
        .post('/warehouses', { name: `Camion Fix ${++seq}`, code, type: 'VEHICLE' }, null)
        .expect(201)
    ).body as WarehouseDto;
    if (driverId) {
      await as(d).post(`/warehouses/${v.id}/driver`, { userId: driverId }).expect(200);
    }
    return v;
  };
  const link = (userId: string, vehicleId: string | null) =>
    asTenant(d.tenantId, () =>
      t.prisma.db.user.update({ where: { id: userId }, data: { linkedVehicleId: vehicleId } }),
    );

  const put = (who: Member | RegisteredTenant, period: string, cells: object[]) =>
    as(who).put(`/targets?period=${period}`, { cells });
  const da = (userId: string, value: string | null) => ({
    userId,
    metric: 'CA_TTC',
    scope: null,
    value,
  });

  const stored = (period: string) =>
    asTenant(d.tenantId, () =>
      t.prisma.db.salesTarget.findMany({
        where: { periodStart: new Date(`${period}-01T00:00:00.000Z`) },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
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

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'Objectifs correctifs', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    chef = await member('AREA_MANAGER');
    area = await zone({
      name: 'Fix Ouarsenis',
      kind: 'AREA',
      wilayaCodes: [38],
      responsibleUserId: chef.id,
    });
  }, 120_000);
  afterAll(() => t.close());
  afterEach(() => clock.reset());

  // ------------------------------------------------------------------ 04s S1

  describe('a lead and a truck shared with another team', () => {
    it("refuses a lead's write and clear on a truck another team's people also carry on", async () => {
      const a = await post(3801);
      const b = await post(3802);
      const p1 = await member('PREVENDEUR', a.sup.id);
      const p2 = await member('PREVENDEUR', b.sup.id);
      const shared = await truck('FIX-SH1', null);
      await link(p1.id, shared.id);
      await link(p2.id, shared.id);
      clock.set(day(MAR, 3));

      const refused = await put(a.sup, MAR, [da(p1.id, '300000')]).expect(403);
      expect(errorOf(refused).code).toBe(ErrorCode.FORBIDDEN);
      expect(errorOf(refused).details).toMatchObject({
        carrier: { kind: 'VEHICLE', id: shared.id },
        outside: [p2.id],
      });
      expect(await stored(MAR)).toEqual([]);

      // The office sets it; the lead cannot clear it either.
      await put(d, MAR, [da(p1.id, '500000')]).expect(200);
      await put(a.sup, MAR, [da(p1.id, null)]).expect(403);
      expect((await stored(MAR)).map((r) => [r.vehicleId, r.targetValue.toString()])).toEqual([
        [shared.id, '500000'],
      ]);
    });

    it("refuses a lead when the truck's driver is in another team", async () => {
      const a = await post(3803);
      const b = await post(3804);
      const x = await member('SELLER', b.sup.id);
      const p1 = await member('PREVENDEUR', a.sup.id);
      const driven = await truck('FIX-SH2', x.id);
      await link(p1.id, driven.id);
      clock.set(day(MAR, 3));
      await put(a.sup, MAR, [da(p1.id, '1000')]).expect(403);
      // B's lead carries both people of the truck? No: p1 is A's. Refused too.
      await put(b.sup, MAR, [da(x.id, '1000')]).expect(403);
      // A truck of his own people only: the lead writes it.
      const own = await member('SELLER', a.sup.id);
      const mine = await truck('FIX-OWN', own.id);
      await put(a.sup, MAR, [da(own.id, '700')]).expect(200);
      expect(
        (await stored(MAR))
          .filter((r) => r.vehicleId === mine.id)
          .map((r) => r.targetValue.toString()),
      ).toEqual(['700']);
    });

    it("a lead's copy skips the cells of a shared truck; the office's copy does not", async () => {
      const a = await post(3805);
      const b = await post(3806);
      const p1 = await member('PREVENDEUR', a.sup.id);
      const p2 = await member('PREVENDEUR', b.sup.id);
      const shared = await truck('FIX-SH3', null);
      await link(p1.id, shared.id);
      await link(p2.id, shared.id);
      await insert(APR, { vehicleId: shared.id }, '9000');
      clock.set(day(MAY, 2));
      const copied = await as(a.sup)
        .post('/targets/copy', { from: APR, to: MAY }, null)
        .expect((r) => {
          if (r.status !== 200 && r.status !== 201) throw new Error(`copy ${r.status}`);
        });
      expect(copied.body).toMatchObject({ copied: 0 });
      expect((await stored(MAY)).filter((r) => r.vehicleId === shared.id)).toEqual([]);
      await as(d)
        .post('/targets/copy', { from: APR, to: MAY }, null)
        .expect((r) => {
          if (r.status !== 200 && r.status !== 201) throw new Error(`copy ${r.status}`);
        });
      expect(
        (await stored(MAY))
          .filter((r) => r.vehicleId === shared.id)
          .map((r) => r.targetValue.toString()),
      ).toEqual(['9000']);
    });
  });

  // ------------------------------------------------------------------ 04p P3, 04s S4

  describe('the transfer', () => {
    it('moves each row in place: same row, now on the truck or post, audited', async () => {
      const { sup, city } = await post(3807);
      const s = await member('SELLER', sup.id);
      const v = await truck('FIX-TR1', s.id);
      clock.set(day(MAR, 10));
      const mine = await insert(MAR, { userId: s.id }, '1200');
      const lead = await insert(MAR, { teamManagerId: sup.id }, '5000');
      const result = (await transfer(d).expect(200)).body as TransferTargetsResultDto;
      expect(result).toMatchObject({ moved: 2, skipped: 0 });
      const rows = await stored(MAR);
      const byId = new Map(rows.map((r) => [r.id, r]));
      expect(byId.get(mine.id)).toMatchObject({
        userId: null,
        teamManagerId: null,
        vehicleId: v.id,
      });
      expect(byId.get(mine.id)!.createdAt).toEqual(mine.createdAt);
      expect(byId.get(lead.id)).toMatchObject({
        userId: null,
        teamManagerId: null,
        zoneId: city.id,
      });
      expect(byId.get(mine.id)!.updatedBy).toBe(d.auth.user.id);
      const audit = await asTenant(d.tenantId, () =>
        t.prisma.db.auditLog.findMany({ where: { action: 'TARGETS_TRANSFERRED' } }),
      );
      expect(audit.some((a) => (a.after as { moved?: number }).moved === 2)).toBe(true);
      // Idempotent: a second run moves nothing.
      expect((await transfer(d).expect(200)).body).toMatchObject({ moved: 0 });
    });

    it('needs TARGETS_EDIT: a manager whose permission is revoked is refused, nothing moves', async () => {
      const { sup } = await post(3808);
      const s = await member('SELLER', sup.id);
      await truck('FIX-TR2', s.id);
      clock.set(day(MAR, 11));
      const row = await insert(MAR, { userId: s.id }, '50');
      const manager = await member('MANAGER');
      await tamper(
        t,
      )`UPDATE users SET "permissionRevokes" = ARRAY['TARGETS_EDIT'] WHERE id = ${manager.id}::uuid`;
      const res = await transfer(manager).expect(403);
      expect(errorOf(res).code).toBe(ErrorCode.FORBIDDEN);
      expect((await stored(MAR)).find((r) => r.id === row.id)).toMatchObject({ userId: s.id });
      await tamper(
        t,
      )`UPDATE users SET "permissionRevokes" = ARRAY[]::text[] WHERE id = ${manager.id}::uuid`;
      await transfer(manager).expect(200);
    });
  });

  // ------------------------------------------------------------------ 04c 5

  it("a lead's post is read from the holder history, not from the cached responsible", async () => {
    const { sup, city } = await post(3809);
    const other = await member('SUPERVISOR', chef.id);
    // The cache drifts from the history (a write that skipped it): the history wins.
    await tamper(
      t,
    )`UPDATE field_zones SET "responsibleUserId" = ${other.id}::uuid WHERE id = ${city.id}::uuid`;
    const carriers = await asTenant(d.tenantId, () =>
      carriersOf(
        t.prisma.db,
        [
          { id: sup.id, role: Role.SUPERVISOR },
          { id: other.id, role: Role.SUPERVISOR },
          { id: chef.id, role: Role.AREA_MANAGER },
        ],
        new Date(),
      ),
    );
    expect(carriers.get(sup.id)).toMatchObject({ kind: 'ZONE', id: city.id });
    expect(carriers.get(other.id)).toBeUndefined();
    expect(carriers.get(chef.id)).toMatchObject({ kind: 'ZONE', id: area.id });
  });
});
