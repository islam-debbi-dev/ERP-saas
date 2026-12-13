import * as argon2 from 'argon2';
import { ErrorCode, type Role } from '@erp/shared';
import {
  asTenant,
  createTestApp,
  registerTenant,
  type RegisteredTenant,
  tamper,
  type TestApp,
  uniqueEmail,
} from './helpers';

/**
 * A phone login (X-Client-Type: native) of a road role needs the MOBILE_APP module (phase
 * 39 A1). Since phase 38 it takes no seat: accounts are limited when they are created
 * (package-limits.int-spec.ts).
 */
describe('mobile access, no phone seat limit (phases 39 A1 and 38)', () => {
  let t: TestApp;
  let seq = 0;
  const PASSWORD = 'Password123!';

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  /** A paying tenant (not free) with [edition]. */
  const tenant = async (
    name: string,
    { edition = 'DISTRIBUTION' } = {},
  ): Promise<RegisteredTenant> => {
    const who = await registerTenant(t, name, { trial: true });
    await tamper(t)`
      UPDATE subscriptions SET edition = ${edition}::"Edition"
      WHERE "tenantId" = ${who.tenantId}::uuid`;
    return who;
  };

  /** Written directly: the creation limit is not what is tested here. */
  const member = async (who: RegisteredTenant, role: Role): Promise<string> => {
    const email = uniqueEmail(role.toLowerCase());
    await asTenant(who.tenantId, async () =>
      t.prisma.db.user.create({
        data: {
          tenantId: who.tenantId,
          email,
          passwordHash: await argon2.hash(PASSWORD),
          fullName: `${role} ${++seq}`,
          role,
        },
      }),
    );
    return email;
  };

  /** Each attempt from its own address, so the login limiter stays out of the way. */
  const login = (email: string, { native = true } = {}) => {
    const req = t
      .http()
      .post('/auth/login')
      .set('X-Forwarded-For', `10.39.${Math.floor(++seq / 250)}.${(seq % 250) + 1}`);
    if (native) req.set('X-Client-Type', 'native');
    return req.send({ identifier: email, password: PASSWORD, deviceName: 'jest phone' });
  };

  const sessionsOf = (who: RegisteredTenant, email: string) =>
    asTenant(who.tenantId, () =>
      t.prisma.db.session.findMany({ where: { user: { email } }, orderBy: { createdAt: 'asc' } }),
    );

  it('refuses a phone login of a road role when the edition has no MOBILE_APP', async () => {
    const a = await tenant('Phone NoMobile', { edition: 'ESSENTIEL' });
    const seller = await member(a, 'SELLER');
    for (const email of [
      seller,
      await member(a, 'LIVREUR'),
      await member(a, 'SUPERVISOR'),
      await member(a, 'PREVENDEUR'),
      await member(a, 'AREA_MANAGER'),
    ]) {
      const res = await login(email).expect(403);
      expect(res.body).toMatchObject({ code: ErrorCode.FEATURE_NOT_IN_PLAN });
    }
    // No session was opened for the refused logins.
    expect(await sessionsOf(a, seller)).toHaveLength(0);
    // The web is not gated by the mobile module, and the magasinier's phone is not either.
    await login(seller, { native: false }).expect(200);
    await login(await member(a, 'STOREKEEPER')).expect(200);
  });

  it('a granted MOBILE_APP module lets the phone in on any edition', async () => {
    const a = await tenant('Phone Granted', { edition: 'ESSENTIEL' });
    await tamper(t)`
      UPDATE tenants SET "featureGrants" = ARRAY['MOBILE_APP'] WHERE id = ${a.tenantId}::uuid`;
    await login(await member(a, 'SELLER')).expect(200);
  });

  it('a phone login is not limited by a seat count, even on a full trial company', async () => {
    // The trial has one office user and no truck: every account below is over the offer.
    const a = await tenant('Phone NoSeats');
    for (const role of ['SELLER', 'LIVREUR', 'SUPERVISOR', 'SELLER', 'SELLER', 'SELLER'] as const) {
      await login(await member(a, role)).expect(200);
    }
  });

  it('stores the client type at login and fills it at refresh', async () => {
    const a = await tenant('Phone ClientType');
    const s1 = await member(a, 'SELLER');
    const phone = (await login(s1).expect(200)).body as { refreshToken: string };
    await login(s1, { native: false }).expect(200);
    expect((await sessionsOf(a, s1)).map((s) => s.clientType)).toEqual(['NATIVE', 'WEB']);

    // A session opened before phase 39 has no client type: its next refresh records it.
    const s2 = await member(a, 'SELLER');
    const old = (await login(s2).expect(200)).body as { refreshToken: string };
    await tamper(t)`
      UPDATE sessions SET "clientType" = NULL
      WHERE "userId" = (SELECT id FROM users WHERE email = ${s2})`;
    await t
      .http()
      .post('/auth/refresh')
      .set('X-Client-Type', 'native')
      .send({ refreshToken: old.refreshToken })
      .expect(200);
    expect((await sessionsOf(a, s2)).map((s) => s.clientType)).toEqual(['NATIVE']);

    // A known type is never changed by a refresh.
    await t.http().post('/auth/refresh').send({ refreshToken: phone.refreshToken }).expect(200);
    expect((await sessionsOf(a, s1)).map((s) => s.clientType)).toEqual(['NATIVE', 'WEB']);
  });
});
