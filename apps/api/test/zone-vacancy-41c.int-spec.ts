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
  type TestApp,
  uniqueEmail,
  withoutGeoCheck,
} from './helpers';

interface Member {
  id: string;
  auth: AuthResponse;
}

/**
 * Phase 41c task 03, item 4: e2e/web/zones.spec.ts "chef de zone: reads his zones, moves inside
 * them only" expected ZONE_OUTSIDE_SCOPE after the office removed the holder of the area and got
 * FORBIDDEN. Since 41a a vacant post moves its team away from the former holder, so the seller is
 * no longer in the chef's team and `assertLeads` (before the scope check) refuses first.
 */
describe('a chef de zone after the office empties his area (phase 41a rule, 41c check)', () => {
  let t: TestApp;
  let d: RegisteredTenant;
  let seq = 0;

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

  beforeAll(async () => {
    t = await createTestApp([]);
    d = await registerTenant(t, 'Zone vacante', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
  }, 120_000);
  afterAll(() => t.close());

  it('refuses with FORBIDDEN (not in his team), not ZONE_OUTSIDE_SCOPE, once the area is vacant', async () => {
    const chef = await member('AREA_MANAGER');
    const area = (
      await as(d)
        .post(
          '/field-zones',
          { name: 'Zone vacante', kind: 'AREA', wilayaCodes: [38], responsibleUserId: chef.id },
          null,
        )
        .expect(201)
    ).body as ZoneDto;
    const supervisor = await member('SUPERVISOR', chef.id);
    const city = (
      await as(d)
        .post(
          '/field-zones',
          {
            name: 'Ville vacante',
            kind: 'CITY',
            parentZoneId: area.id,
            communeCodes: [3809],
            responsibleUserId: supervisor.id,
          },
          null,
        )
        .expect(201)
    ).body as ZoneDto;
    const seller = await member('SELLER', supervisor.id);

    // While he holds the area, the chef moves his seller inside it.
    await as(chef).post(`/users/${seller.id}/zone-assignment`, { zoneId: city.id }).expect(201);

    // The office empties the area: the supervisor's team goes to the fallback boss.
    const now = (await as(d).get('/field-zones').expect(200)).body as ZoneDto[];
    const current = now.find((z) => z.id === area.id)!;
    await as(d)
      .put(`/field-zones/${area.id}`, {
        name: current.name,
        kind: 'AREA',
        wilayaCodes: current.wilayaCodes,
        communeCodes: current.communeCodes,
        responsibleUserId: null,
        version: current.version,
      })
      .expect(200);
    const moved = await asTenant(d.tenantId, () =>
      t.prisma.db.user.findUniqueOrThrow({
        where: { id: supervisor.id },
        select: { managerId: true },
      }),
    );
    expect(moved.managerId).not.toBe(chef.id);

    const res = await as(chef).post(`/users/${seller.id}/zone-assignment`, { zoneId: city.id });
    expect(res.status).toBe(403);
    expect((res.body as ApiError).code).toBe(ErrorCode.FORBIDDEN);
    expect((res.body as ApiError).code).not.toBe(ErrorCode.ZONE_OUTSIDE_SCOPE);
  });
});
