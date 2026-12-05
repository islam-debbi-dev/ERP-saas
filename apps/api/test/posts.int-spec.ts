import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type ApiError,
  type AuthResponse,
  ErrorCode,
  type Role,
  ZoneKind,
  type ZoneDto,
  type ZoneHolderChangeDto,
  type ZoneHolderHistoryDto,
} from '@erp/shared';
import { PostsBackfillService } from '../src/sales-force/posts-backfill.service';
import { holderOfZoneAt, postHeldAt } from '../src/sales-force/posts';
import {
  asTenant,
  bearer,
  createTestApp,
  FakeClock,
  grantAllWarehouses,
  type RegisteredTenant,
  registerTenant,
  tamper,
  type TestApp,
  uniqueEmail,
  withoutGeoCheck,
} from './helpers';

const errorOf = (res: { body: unknown }) => res.body as ApiError;
type Who = { auth: { accessToken: string } };
interface Member {
  id: string;
  auth: AuthResponse;
}

const BAB_EZZOUAR = 1621;
const EL_HARRACH = 1613;
const DAR_EL_BEIDA = 1620;
const ORAN = 3101;
const DAY = 24 * 3600 * 1000;

/**
 * Phase 41a: posts (zones) and who held them. One company: a chef de zone over an area
 * with two cities, each held by a supervisor with his team.
 */
describe('posts and their holders (phase 41a)', () => {
  let t: TestApp;
  const clock = new FakeClock();
  let d: RegisteredTenant;
  let other: RegisteredTenant;
  let manager: Member;
  let chef: Member;
  let supA: Member;
  let supB: Member;
  let area: ZoneDto;
  let cityA: ZoneDto;
  let cityB: ZoneDto;
  let seq = 0;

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
    put: (url: string, body: object) =>
      t
        .http()
        .put(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
  });

  const member = async (role: Role, managerId?: string, who = d): Promise<Member> => {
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
      .set('X-Forwarded-For', `10.41.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  const zone = async (body: object, by: Who = d): Promise<ZoneDto> =>
    (
      await as(by)
        .post('/field-zones', { name: `Poste ${++seq}`, ...body }, null)
        .expect(201)
    ).body as ZoneDto;

  const assign = (userId: string, body: object) =>
    as(d).post(`/users/${userId}/zone-assignment`, body, null).expect(201);

  const change = (zoneId: string, body: object, by: Who = d, key: string | null = randomUUID()) =>
    as(by).post(`/field-zones/${zoneId}/holder`, body, key);

  const managerOf = async (userId: string) =>
    (
      await asTenant(d.tenantId, () =>
        t.prisma.db.user.findUniqueOrThrow({ where: { id: userId }, select: { managerId: true } }),
      )
    ).managerId;

  const historyOf = (zoneId: string, who = d) =>
    asTenant(who.tenantId, () =>
      t.prisma.db.zoneResponsibleAssignment.findMany({
        where: { zoneId },
        orderBy: [{ fromAt: 'asc' }, { createdAt: 'asc' }],
      }),
    );

  const inTx = <T>(
    fn: (tx: Parameters<Parameters<TestApp['prisma']['db']['$transaction']>[0]>[0]) => Promise<T>,
  ) => asTenant(d.tenantId, () => t.prisma.db.$transaction(fn));

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'Postes Terrain', { activity: Activity.DISTRIBUTEUR });
    other = await registerTenant(t, 'Autres Postes', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    manager = await member('MANAGER');
    chef = await member('AREA_MANAGER');
    supA = await member('SUPERVISOR', chef.id);
    supB = await member('SUPERVISOR', chef.id);
    area = await zone({
      name: 'Hodna',
      kind: 'AREA',
      communeCodes: [BAB_EZZOUAR, EL_HARRACH, DAR_EL_BEIDA],
      responsibleUserId: chef.id,
    });
    cityA = await zone({
      name: "M'Sila",
      kind: 'CITY',
      parentZoneId: area.id,
      communeCodes: [BAB_EZZOUAR, DAR_EL_BEIDA],
      responsibleUserId: supA.id,
    });
    cityB = await zone({
      name: 'Bou Saada',
      kind: 'CITY',
      parentZoneId: area.id,
      communeCodes: [EL_HARRACH],
      responsibleUserId: supB.id,
    });
  }, 60_000);
  afterAll(() => t.close());
  afterEach(() => clock.reset());

  // ------------------------------------------------------------------ writes of zones

  it('writes a history row when a zone is created or its responsible changes', async () => {
    const sup = await member('SUPERVISOR', chef.id);
    const sup2 = await member('SUPERVISOR', chef.id);
    const z = await zone({ kind: 'CITY', communeCodes: [ORAN], responsibleUserId: sup.id });
    expect((await historyOf(z.id)).map((r) => r.userId)).toEqual([sup.id]);
    const vacant = await zone({ kind: 'CITY', communeCodes: [3102], responsibleUserId: null });
    expect(await historyOf(vacant.id)).toEqual([]);

    const put = (version: number, responsibleUserId: string | null) =>
      as(d)
        .put(`/field-zones/${z.id}`, {
          name: z.name,
          kind: 'CITY',
          communeCodes: [ORAN],
          responsibleUserId,
          version,
        })
        .expect(200);
    const same = (await put(z.version, sup.id)).body as ZoneDto;
    expect(await historyOf(z.id)).toHaveLength(1);
    const moved = (await put(same.version, sup2.id)).body as ZoneDto;
    await put(moved.version, null);
    const rows = await historyOf(z.id);
    expect(rows.map((r) => r.userId)).toEqual([sup.id, sup2.id, null]);
    expect(rows.every((r) => r.setBy === d.auth.user.id)).toBe(true);
  });

  // ------------------------------------------------------------------ holder at T

  it('answers who held a post at T, and which post a user held at T', async () => {
    const s1 = await member('SUPERVISOR', chef.id);
    const s2 = await member('SUPERVISOR', chef.id);
    const z = await zone({ kind: 'CITY', communeCodes: [3103], responsibleUserId: s1.id });
    const t0 = clock.now();
    clock.advanceDays(10);
    await change(z.id, { userId: null }).expect(200);
    const t1 = clock.now();
    clock.advanceDays(10);
    await change(z.id, { userId: s2.id }).expect(200);
    const t2 = clock.now();

    const before = new Date(t0.getTime() - 3600_000);
    const holder = (at: Date) => inTx((tx) => holderOfZoneAt(tx, z.id, at));
    expect(await holder(before)).toBeNull();
    expect(await holder(new Date(t0.getTime() + DAY))).toBe(s1.id);
    expect(await holder(new Date(t1.getTime() + DAY))).toBeNull();
    expect(await holder(new Date(t2.getTime() + DAY))).toBe(s2.id);

    const post = (userId: string, kind: ZoneKind, at: Date) =>
      inTx((tx) => postHeldAt(tx, userId, kind, at));
    expect(await post(s1.id, ZoneKind.CITY, new Date(t0.getTime() + DAY))).toMatchObject({
      zoneId: z.id,
      name: z.name,
    });
    expect(await post(s1.id, ZoneKind.CITY, new Date(t2.getTime() + DAY))).toBeNull();
    expect(await post(s2.id, ZoneKind.CITY, new Date(t0.getTime() + DAY))).toBeNull();
    expect(await post(s2.id, ZoneKind.CITY, new Date(t2.getTime() + DAY))).toMatchObject({
      zoneId: z.id,
    });
    expect(await post(s2.id, ZoneKind.AREA, new Date(t2.getTime() + DAY))).toBeNull();
  });

  // ------------------------------------------------------------------ the holder change

  describe('changing the holder', () => {
    it('moves the team of the post to the new holder, and only that team', async () => {
      const oldSup = await member('SUPERVISOR', chef.id);
      const newSup = await member('SUPERVISOR', chef.id);
      const z = await zone({
        kind: 'CITY',
        parentZoneId: null,
        communeCodes: [3104, 3105],
        responsibleUserId: oldSup.id,
      });
      const inZone = await member('SELLER', oldSup.id);
      const onCommunes = await member('PREVENDEUR', oldSup.id);
      const livreur = await member('LIVREUR', oldSup.id);
      const elsewhere = await member('SELLER', oldSup.id);
      const notHis = await member('SELLER', supB.id);
      await assign(inZone.id, { zoneId: z.id });
      await assign(onCommunes.id, { communeCodes: [3105] });
      await assign(elsewhere.id, { communeCodes: [EL_HARRACH] });
      await assign(notHis.id, { zoneId: z.id });

      const res = await change(z.id, { userId: newSup.id, reason: 'Mutation' }).expect(200);
      const body = res.body as ZoneHolderChangeDto;
      expect(body.previousHolderId).toBe(oldSup.id);
      expect(body.zone.responsible?.id).toBe(newSup.id);
      expect([...body.movedUserIds].sort()).toEqual([inZone.id, onCommunes.id, livreur.id].sort());
      expect(await managerOf(inZone.id)).toBe(newSup.id);
      expect(await managerOf(onCommunes.id)).toBe(newSup.id);
      expect(await managerOf(livreur.id)).toBe(newSup.id);
      expect(await managerOf(elsewhere.id)).toBe(oldSup.id);
      expect(await managerOf(notHis.id)).toBe(supB.id);

      const rows = await historyOf(z.id);
      expect(rows.map((r) => [r.userId, r.setBy, r.reason])).toEqual([
        [oldSup.id, d.auth.user.id, null],
        [newSup.id, d.auth.user.id, 'Mutation'],
      ]);
      const audits = await asTenant(d.tenantId, () =>
        t.prisma.db.auditLog.findMany({
          where: { action: { in: ['ZONE_HOLDER_CHANGED', 'USER_MANAGER_MOVED'] } },
        }),
      );
      expect(
        audits.filter((a) => a.entityId === z.id && a.action === 'ZONE_HOLDER_CHANGED'),
      ).toHaveLength(1);
      const movedAudits = audits.filter((a) => a.action === 'USER_MANAGER_MOVED');
      for (const id of body.movedUserIds) {
        const a = movedAudits.find((x) => x.entityId === id);
        expect(a?.before).toEqual({ managerId: oldSup.id });
        expect(a?.after).toMatchObject({ managerId: newSup.id, zoneId: z.id });
      }
    });

    it('moves the supervisors of an area to the new chef de zone', async () => {
      const oldChef = await member('AREA_MANAGER');
      const newChef = await member('AREA_MANAGER');
      const a = await zone({
        kind: 'AREA',
        communeCodes: [3106, 3107],
        responsibleUserId: oldChef.id,
      });
      const s = await member('SUPERVISOR', oldChef.id);
      await zone({
        kind: 'CITY',
        parentZoneId: a.id,
        communeCodes: [3106],
        responsibleUserId: s.id,
      });
      const body = (await change(a.id, { userId: newChef.id }).expect(200))
        .body as ZoneHolderChangeDto;
      expect(body.movedUserIds).toEqual([s.id]);
      expect(await managerOf(s.id)).toBe(newChef.id);
    });

    it('leaves a city vacant: its team goes to the chef de zone of its area', async () => {
      const sud = await zone({
        kind: 'AREA',
        communeCodes: [3114, 3115],
        responsibleUserId: chef.id,
      });
      const sup = await member('SUPERVISOR', chef.id);
      const city = await zone({
        kind: 'CITY',
        parentZoneId: sud.id,
        communeCodes: [3114],
        responsibleUserId: sup.id,
      });
      const s = await member('SELLER', sup.id);
      await assign(s.id, { zoneId: city.id });
      const body = (await change(city.id, { userId: null }).expect(200))
        .body as ZoneHolderChangeDto;
      expect(body.zone.responsible).toBeNull();
      expect(body.movedUserIds).toEqual([s.id]);
      expect(await managerOf(s.id)).toBe(chef.id);
      expect((await historyOf(city.id)).at(-1)?.userId).toBeNull();
      // Filling the vacant post takes back the people of the post from the chef de zone,
      // and only them: his own livreur and a seller of his elsewhere stay with him.
      const chefLivreur = await member('LIVREUR', chef.id);
      const chefSeller = await member('SELLER', chef.id);
      await assign(chefSeller.id, { communeCodes: [3115] });
      const next = await member('SUPERVISOR', chef.id);
      const filled = (await change(city.id, { userId: next.id }).expect(200))
        .body as ZoneHolderChangeDto;
      expect(filled.previousHolderId).toBeNull();
      expect(filled.movedUserIds).toEqual([s.id]);
      expect(await managerOf(s.id)).toBe(next.id);
      expect(await managerOf(chefLivreur.id)).toBe(chef.id);
      expect(await managerOf(chefSeller.id)).toBe(chef.id);

      // An area left vacant: its supervisors report to nobody (a chef de zone's place),
      // and the next chef de zone takes them back.
      const lone = await member('AREA_MANAGER');
      const nord = await zone({ kind: 'AREA', communeCodes: [3116], responsibleUserId: lone.id });
      const under = await member('SUPERVISOR', lone.id);
      await zone({
        kind: 'CITY',
        parentZoneId: nord.id,
        communeCodes: [3116],
        responsibleUserId: under.id,
      });
      const gone = (await change(nord.id, { userId: null }).expect(200))
        .body as ZoneHolderChangeDto;
      expect(gone.movedUserIds).toEqual([under.id]);
      expect(await managerOf(under.id)).toBeNull();
      const back = await member('AREA_MANAGER');
      const refilled = (await change(nord.id, { userId: back.id }).expect(200))
        .body as ZoneHolderChangeDto;
      expect(refilled.movedUserIds).toEqual([under.id]);
      expect(await managerOf(under.id)).toBe(back.id);
    });

    it('replays the same request without a second change', async () => {
      const oldSup = await member('SUPERVISOR', chef.id);
      const newSup = await member('SUPERVISOR', chef.id);
      const z = await zone({ kind: 'CITY', communeCodes: [3109], responsibleUserId: oldSup.id });
      const s = await member('SELLER', oldSup.id);
      const key = randomUUID();
      const first = await change(z.id, { userId: newSup.id }, d, key).expect(200);
      const again = await change(z.id, { userId: newSup.id }, d, key).expect(200);
      expect(again.body).toEqual(first.body);
      expect(await historyOf(z.id)).toHaveLength(2);
      expect(await managerOf(s.id)).toBe(newSup.id);
      const audits = await asTenant(d.tenantId, () =>
        t.prisma.db.auditLog.count({ where: { action: 'ZONE_HOLDER_CHANGED', entityId: z.id } }),
      );
      expect(audits).toBe(1);
      // Without the header the change is refused.
      expect(errorOf(await change(z.id, { userId: oldSup.id }, d, null)).code).toBe(
        ErrorCode.IDEMPOTENCY_KEY_REQUIRED,
      );
    });

    it('refuses a user who holds another post of the same kind, and names it', async () => {
      const res = await change(cityA.id, { userId: supB.id }).expect(409);
      expect(errorOf(res).code).toBe(ErrorCode.POST_ALREADY_HELD);
      expect(errorOf(res).details).toMatchObject({ zoneId: cityB.id, zoneName: 'Bou Saada' });
      expect((await as(d).get(`/field-zones/${cityA.id}`).expect(200)).body).toMatchObject({
        responsible: { id: supA.id },
      });
      // A chef de zone holding an area may still hold one city.
      const z = await zone({ kind: 'CITY', communeCodes: [3110], responsibleUserId: null });
      await change(z.id, { userId: chef.id }).expect(200);
    });

    it('refuses a holder of the wrong role, and a hierarchy cycle, changing nothing', async () => {
      const seller = await member('SELLER', supA.id);
      const z = await zone({ kind: 'AREA', communeCodes: [3111], responsibleUserId: null });
      expect(errorOf(await change(z.id, { userId: supA.id }).expect(400)).code).toBe(
        ErrorCode.VALIDATION_FAILED,
      );
      expect(errorOf(await change(z.id, { userId: seller.id }).expect(400)).code).toBe(
        ErrorCode.VALIDATION_FAILED,
      );

      // m reports to the old holder; the new holder reports (through y) to m.
      const old = await member('SUPERVISOR', chef.id);
      const c = await zone({ kind: 'CITY', communeCodes: [3112], responsibleUserId: old.id });
      const m = await member('SUPERVISOR', old.id);
      const y = await member('SUPERVISOR', m.id);
      const x = await member('SUPERVISOR', y.id);
      const res = await change(c.id, { userId: x.id }).expect(422);
      expect(errorOf(res).code).toBe(ErrorCode.MANAGER_CYCLE);
      expect(await managerOf(m.id)).toBe(old.id);
      expect(await historyOf(c.id)).toHaveLength(1);
    });

    it('is for the owner, and managers with USERS_MANAGE (the 40b rights on zones)', async () => {
      const sup = await member('SUPERVISOR', chef.id);
      // A city inside an area of the chef de zone: he still may not change its holder.
      const est = await zone({
        kind: 'AREA',
        communeCodes: [3117, 3118],
        responsibleUserId: chef.id,
      });
      const z = await zone({
        kind: 'CITY',
        parentZoneId: est.id,
        communeCodes: [3117],
        responsibleUserId: null,
      });
      expect(errorOf(await change(z.id, { userId: sup.id }, chef).expect(403)).code).toBe(
        ErrorCode.FORBIDDEN,
      );
      await change(z.id, { userId: sup.id }, supA).expect(403);
      const seller = await member('SELLER', supA.id);
      await change(z.id, { userId: sup.id }, seller).expect(403);
      // A manager also needs USERS_MANAGE: the team's managers change (phase 41a fix, 04s S2).
      await change(z.id, { userId: sup.id }, manager).expect(403);
      await tamper(
        t,
      )`UPDATE users SET "permissionGrants" = ARRAY['USERS_MANAGE'] WHERE id = ${manager.id}::uuid`;
      await change(z.id, { userId: sup.id }, manager).expect(200);
      await change(z.id, { userId: null }, d).expect(200);
    });

    it('keeps companies apart', async () => {
      const otherOwner = other;
      await change(cityA.id, { userId: null }, otherOwner).expect(404);
      const mine = await historyOf(cityA.id);
      expect(mine.length).toBeGreaterThan(0);
      expect(await historyOf(cityA.id, other)).toEqual([]);
      const theirs = await asTenant(other.tenantId, () =>
        t.prisma.db.zoneResponsibleAssignment.count(),
      );
      expect(theirs).toBe(0);
      // Another company's user cannot be named holder here.
      const stranger = await member('SUPERVISOR', undefined, other);
      expect(errorOf(await change(cityB.id, { userId: stranger.id }).expect(400)).code).toBe(
        ErrorCode.VALIDATION_FAILED,
      );
    });

    it('never updates or deletes a history row (database trigger)', async () => {
      await expect(
        tamper(
          t,
        )`UPDATE zone_responsible_assignments SET reason = 'x' WHERE "zoneId" = ${area.id}::uuid`,
      ).rejects.toThrow(/append-only/);
      await expect(
        tamper(t)`DELETE FROM zone_responsible_assignments WHERE "zoneId" = ${area.id}::uuid`,
      ).rejects.toThrow(/append-only/);
      await expect(
        asTenant(d.tenantId, () =>
          t.prisma.db.zoneResponsibleAssignment.updateMany({
            where: { zoneId: area.id },
            data: { reason: 'x' },
          }),
        ),
      ).rejects.toThrow();
    });
  });

  // ------------------------------------------------------------------ the history read (41c)

  describe('reading the holder history', () => {
    it('gives holderSince on the zone and the history newest first, a lead only his own', async () => {
      const first = await member('SUPERVISOR', chef.id);
      const second = await member('SUPERVISOR', chef.id);
      const z = await zone({ kind: 'CITY', communeCodes: [3120], responsibleUserId: first.id });
      const before = (await as(d).get(`/field-zones/${z.id}`).expect(200)).body as ZoneDto;
      expect(before.holderSince).not.toBeNull();
      clock.advanceDays(3);
      await change(z.id, { userId: second.id, reason: 'Mutation' }).expect(200);
      const afterZone = (await as(d).get(`/field-zones/${z.id}`).expect(200)).body as ZoneDto;
      expect(afterZone.responsible?.id).toBe(second.id);
      expect(afterZone.holderSince).toBe((await historyOf(z.id)).at(-1)!.fromAt.toISOString());
      const list = (await as(d).get('/field-zones').expect(200)).body as ZoneDto[];
      expect(list.find((x) => x.id === z.id)!.holderSince).toBe(afterZone.holderSince);

      const res = await as(d).get(`/field-zones/${z.id}/holders`).expect(200);
      const rows = res.body as ZoneHolderHistoryDto[];
      expect(rows.map((r) => [r.holder?.id ?? null, r.reason, r.toAt === null])).toEqual([
        [second.id, 'Mutation', true],
        [first.id, null, false],
      ]);
      expect(rows[0]!.fromAt).toBe(afterZone.holderSince);
      expect(rows[1]!.toAt).toBe(rows[0]!.fromAt);
      expect(rows[0]!.setBy?.fullName).toBeTruthy();

      // Vacant: the last row has no holder; the zone has no holderSince.
      await change(z.id, { userId: null }).expect(200);
      const vacant = (await as(d).get(`/field-zones/${z.id}`).expect(200)).body as ZoneDto;
      expect(vacant.holderSince).toBeNull();
      const all = (await as(d).get(`/field-zones/${z.id}/holders`).expect(200))
        .body as ZoneHolderHistoryDto[];
      expect(all[0]!.holder).toBeNull();
      expect(all).toHaveLength(3);

      // The supervisor of another city does not see this zone's history; a seller never does.
      await as(supB).get(`/field-zones/${z.id}/holders`).expect(404);
      const seller = await member('SELLER', supA.id);
      await as(seller).get(`/field-zones/${z.id}/holders`).expect(403);
    });

    it('does not show another company the history', async () => {
      const z = await zone({ kind: 'CITY', communeCodes: [3121], responsibleUserId: null });
      await as(other).get(`/field-zones/${z.id}/holders`).expect(404);
    });
  });

  // ------------------------------------------------------------------ backfill

  it('backfills one row per zone with a responsible, and a second run changes nothing', async () => {
    const t3 = await registerTenant(t, 'Postes Anciens', { activity: Activity.DISTRIBUTEUR });
    const sup = await member('SUPERVISOR', undefined, t3);
    const createdAt = new Date('2026-12-01T09:00:00Z');
    const withHolder = randomUUID();
    const without = randomUUID();
    // Zones written before phase 41a: a responsible and no history.
    await tamper(t)`
      INSERT INTO field_zones ("id", "tenantId", "name", "kind", "communeCodes", "responsibleUserId", "createdAt", "updatedAt")
      VALUES (${withHolder}::uuid, ${t3.tenantId}::uuid, 'Ancien', 'CITY', '{3101}', ${sup.id}::uuid, ${createdAt}, ${createdAt}),
             (${without}::uuid, ${t3.tenantId}::uuid, 'Sans', 'CITY', '{3102}', NULL, ${createdAt}, ${createdAt})`;
    const backfill = t.app.get(PostsBackfillService);
    const first = await backfill.run({ tenantIds: [t3.tenantId] });
    expect(first).toMatchObject({ tenants: 1, holders: 1 });
    const rows = await historyOf(withHolder, t3);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: sup.id, setBy: null, reason: 'backfill' });
    expect(rows[0]!.fromAt.toISOString()).toBe(createdAt.toISOString());
    expect(await historyOf(without, t3)).toEqual([]);
    const second = await backfill.run({ tenantIds: [t3.tenantId] });
    expect(second).toMatchObject({ tenants: 1, holders: 0 });
    expect(await historyOf(withHolder, t3)).toHaveLength(1);
  });
});
