import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type ApiError,
  type AuthResponse,
  ErrorCode,
  type Role,
  type ZoneDto,
} from '@erp/shared';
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

const errorOf = (res: { body: unknown }) => res.body as ApiError;
interface Member {
  id: string;
  auth: AuthResponse;
}
type Who = { auth: { accessToken: string } };

/**
 * Phase 41a fixes of the four audits (task 05) on the holder change: the rights that guard a
 * re-parenting (04s S2), the zone edit that changes a responsible going through the same
 * holder change (04c 1), and the audit of a history's first row (04s S5).
 */
describe('posts fixes (phase 41a)', () => {
  let t: TestApp;
  let d: RegisteredTenant;
  let seq = 0;
  // Communes of wilaya 37 (Tindouf) and 38: no other suite uses them as zones.
  let commune = 0;
  const communes = [3701, 3702, 3801, 3802, 3803, 3804, 3805, 3806, 3807, 3808, 3809, 3810];
  const nextCommune = () => communes[commune++]!;

  const as = (who: Who) => ({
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

  const member = async (role: Role, managerId?: string | null): Promise<Member> => {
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
      .set('X-Forwarded-For', `10.47.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  const zone = async (body: object): Promise<ZoneDto> =>
    (
      await as(d)
        .post('/field-zones', { name: `Fix Poste ${++seq}`, ...body }, null)
        .expect((r) => {
          if (r.status !== 201) throw new Error(`zone ${r.status} ${JSON.stringify(r.body)}`);
        })
    ).body as ZoneDto;

  const assign = (userId: string, body: object) =>
    as(d).post(`/users/${userId}/zone-assignment`, body, null).expect(201);

  const change = (zoneId: string, userId: string | null, by: Who = d) =>
    as(by).post(`/field-zones/${zoneId}/holder`, { userId, reason: 'relève' });

  const edit = (z: ZoneDto, patch: object, by: Who = d) =>
    as(by).put(`/field-zones/${z.id}`, {
      name: z.name,
      kind: z.kind,
      parentZoneId: z.parentZoneId,
      wilayaCodes: z.wilayaCodes,
      communeCodes: z.communeCodes,
      responsibleUserId: z.responsible?.id ?? null,
      version: z.version,
      ...patch,
    });

  const managerOf = async (userId: string) =>
    (
      await asTenant(d.tenantId, () =>
        t.prisma.db.user.findUniqueOrThrow({ where: { id: userId }, select: { managerId: true } }),
      )
    ).managerId;

  const historyOf = (zoneId: string) =>
    asTenant(d.tenantId, () =>
      t.prisma.db.zoneResponsibleAssignment.findMany({
        where: { zoneId },
        orderBy: [{ fromAt: 'asc' }, { createdAt: 'asc' }],
      }),
    );

  const zoneRow = (zoneId: string) =>
    asTenant(d.tenantId, () => t.prisma.db.fieldZone.findUniqueOrThrow({ where: { id: zoneId } }));

  const auditsOf = (action: string, entityId: string) =>
    asTenant(d.tenantId, () =>
      t.prisma.db.auditLog.findMany({ where: { action, entityId }, orderBy: { createdAt: 'asc' } }),
    );

  const setGrants = (userId: string, grants: string[]) =>
    tamper(t)`UPDATE users SET "permissionGrants" = ${grants} WHERE id = ${userId}::uuid`;
  const setRevokes = (userId: string, revokes: string[]) =>
    tamper(t)`UPDATE users SET "permissionRevokes" = ${revokes} WHERE id = ${userId}::uuid`;

  beforeAll(async () => {
    t = await createTestApp();
    d = await registerTenant(t, 'Postes correctifs', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
  }, 120_000);
  afterAll(() => t.close());

  // ------------------------------------------------------------------ 04s S2: rights

  describe('the holder change re-parents users: USERS_MANAGE', () => {
    it('refuses a manager without USERS_MANAGE, writing nothing; a grant opens it, a removal closes it', async () => {
      const oldSup = await member('SUPERVISOR');
      const newSup = await member('SUPERVISOR');
      const city = await zone({
        kind: 'CITY',
        communeCodes: [nextCommune()],
        responsibleUserId: oldSup.id,
      });
      const seller = await member('SELLER', oldSup.id);
      await assign(seller.id, { zoneId: city.id });
      const manager = await member('MANAGER');

      const refused = await change(city.id, newSup.id, manager).expect(403);
      expect(errorOf(refused).code).toBe(ErrorCode.FORBIDDEN);
      expect(errorOf(refused).details).toMatchObject({ permission: 'USERS_MANAGE' });
      expect((await historyOf(city.id)).map((r) => r.userId)).toEqual([oldSup.id]);
      expect(await managerOf(seller.id)).toBe(oldSup.id);
      expect((await zoneRow(city.id)).responsibleUserId).toBe(oldSup.id);

      await setGrants(manager.id, ['USERS_MANAGE']);
      await change(city.id, newSup.id, manager).expect(200);
      expect(await managerOf(seller.id)).toBe(newSup.id);

      await setGrants(manager.id, []);
      await change(city.id, oldSup.id, manager).expect(403);
      expect(await managerOf(seller.id)).toBe(newSup.id);
    });

    it('the owner may; a revoke does not touch the owner; a lead with the grant is still refused by role', async () => {
      const sup = await member('SUPERVISOR');
      const city = await zone({
        kind: 'CITY',
        communeCodes: [nextCommune()],
        responsibleUserId: null,
      });
      await setRevokes(d.auth.user.id, ['USERS_MANAGE']);
      try {
        await change(city.id, sup.id).expect(200);
      } finally {
        await setRevokes(d.auth.user.id, []);
      }
      const lead = await member('AREA_MANAGER');
      await setGrants(lead.id, ['USERS_MANAGE']);
      await change(city.id, null, lead).expect(403);
      expect((await historyOf(city.id)).map((r) => r.userId)).toEqual([sup.id]);
    });
  });

  // ------------------------------------------------------------------ 04c 1: the zone edit

  describe('a zone edit that changes the responsible is a holder change', () => {
    it('moves the team, writes the history and the same audit rows', async () => {
      const oldSup = await member('SUPERVISOR');
      const newSup = await member('SUPERVISOR');
      const city = await zone({
        kind: 'CITY',
        communeCodes: [nextCommune()],
        responsibleUserId: oldSup.id,
      });
      const seller = await member('SELLER', oldSup.id);
      const livreur = await member('LIVREUR', oldSup.id);
      await assign(seller.id, { zoneId: city.id });

      const res = await edit(city, { responsibleUserId: newSup.id, name: `${city.name} bis` });
      expect(res.status).toBe(200);
      expect((res.body as ZoneDto).name).toBe(`${city.name} bis`);
      expect((res.body as ZoneDto).responsible?.id).toBe(newSup.id);
      expect(await managerOf(seller.id)).toBe(newSup.id);
      expect(await managerOf(livreur.id)).toBe(newSup.id);
      expect((await historyOf(city.id)).map((r) => r.userId)).toEqual([oldSup.id, newSup.id]);
      expect(await auditsOf('ZONE_HOLDER_CHANGED', city.id)).toHaveLength(1);
      expect(await auditsOf('ZONE_UPDATED', city.id)).toHaveLength(1);
      expect(await auditsOf('USER_MANAGER_MOVED', seller.id)).toHaveLength(1);
    });

    it('refuses a holder of another post of the kind (POST_ALREADY_HELD), writing nothing', async () => {
      const sup = await member('SUPERVISOR');
      await zone({ kind: 'CITY', communeCodes: [nextCommune()], responsibleUserId: sup.id });
      const city = await zone({
        kind: 'CITY',
        communeCodes: [nextCommune()],
        responsibleUserId: null,
      });
      const res = await edit(city, { responsibleUserId: sup.id, name: 'Renamed' });
      expect(res.status).toBe(409);
      expect(errorOf(res).code).toBe(ErrorCode.POST_ALREADY_HELD);
      const row = await zoneRow(city.id);
      expect([row.name, row.responsibleUserId, row.version]).toEqual([
        city.name,
        null,
        city.version,
      ]);
      expect(await historyOf(city.id)).toEqual([]);
    });

    it('asks USERS_MANAGE only when the responsible changes', async () => {
      const sup = await member('SUPERVISOR');
      const other = await member('SUPERVISOR');
      const city = await zone({
        kind: 'CITY',
        communeCodes: [nextCommune()],
        responsibleUserId: sup.id,
      });
      const manager = await member('MANAGER');
      const renamed = await edit(city, { name: `${city.name} ter` }, manager).expect(200);
      const refused = await edit(
        renamed.body as ZoneDto,
        { responsibleUserId: other.id },
        manager,
      ).expect(403);
      expect(errorOf(refused).details).toMatchObject({ permission: 'USERS_MANAGE' });
      expect((await zoneRow(city.id)).responsibleUserId).toBe(sup.id);
      expect((await historyOf(city.id)).map((r) => r.userId)).toEqual([sup.id]);
    });

    it('keeps the same responsible of a holder of two cities (zones from before 41a)', async () => {
      const sup = await member('SUPERVISOR');
      const a = await zone({
        kind: 'CITY',
        communeCodes: [nextCommune()],
        responsibleUserId: sup.id,
      });
      const b = await zone({
        kind: 'CITY',
        communeCodes: [nextCommune()],
        responsibleUserId: null,
      });
      await tamper(
        t,
      )`UPDATE field_zones SET "responsibleUserId" = ${sup.id}::uuid WHERE id = ${b.id}::uuid`;
      await edit(a, { name: `${a.name} quater` }).expect(200);
    });
  });

  // ------------------------------------------------------------------ 04s S5: audit

  it("audits the row that starts a pre-41a zone's history", async () => {
    const oldSup = await member('SUPERVISOR');
    const newSup = await member('SUPERVISOR');
    const city = await zone({
      kind: 'CITY',
      communeCodes: [nextCommune()],
      responsibleUserId: null,
    });
    // A zone written before 41a: a responsible and no history.
    await tamper(
      t,
    )`UPDATE field_zones SET "responsibleUserId" = ${oldSup.id}::uuid WHERE id = ${city.id}::uuid`;
    await change(city.id, newSup.id).expect(200);
    const rows = await historyOf(city.id);
    expect(rows.map((r) => [r.userId, r.reason])).toEqual([
      [oldSup.id, 'backfill'],
      [newSup.id, 'relève'],
    ]);
    const started = await auditsOf('ZONE_HOLDER_HISTORY_STARTED', city.id);
    expect(started).toHaveLength(1);
    expect(started[0]!.after).toMatchObject({
      userId: oldSup.id,
      fromAt: rows[0]!.fromAt.toISOString(),
      reason: 'backfill',
    });
    expect(started[0]!.userId).toBe(d.auth.user.id);
  });
});
