import * as argon2 from 'argon2';
import { Activity, type AuthResponse, type MyWilayasDto } from '@erp/shared';
import {
  asTenant,
  bearer,
  createTestApp,
  registerTenant,
  type TestApp,
  uniqueEmail,
  withoutGeoCheck,
} from './helpers';

/**
 * Phase 41c, task 04q finding (kept apart because it is RED): `GET /wilayas/mine` gives the
 * wilayas of the whole company to every role that is not a team lead, so a seller or a
 * livreur learns where the company works. The filter is a screen of responsables only.
 */
describe('QA 41c: my wilayas for a seller', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp([]);
  }, 60_000);
  afterAll(() => t.close());

  it('a seller is not given the wilayas of the company', async () => {
    const d = await registerTenant(t, 'QA 41c vendeur', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    await t
      .http()
      .post('/field-zones')
      .set(...bearer(d.auth.accessToken))
      .set('Idempotency-Key', 'k-qa41c-zone')
      .send({ name: 'Hodna QA', kind: 'AREA', wilayaCodes: [28, 5] })
      .expect(201);
    const email = uniqueEmail('seller');
    await asTenant(d.tenantId, async () =>
      t.prisma.db.user.create({
        data: {
          tenantId: d.tenantId,
          email,
          passwordHash: await argon2.hash('Password123!'),
          fullName: 'Vendeur QA',
          role: 'SELLER',
        },
      }),
    );
    const login = await t
      .http()
      .post('/auth/login')
      .set('X-Forwarded-For', '10.46.0.1')
      .send({ email, password: 'Password123!' })
      .expect(200);
    const who = login.body as AuthResponse;
    const res = await t
      .http()
      .get('/wilayas/mine')
      .set(...bearer(who.accessToken))
      .expect(200);
    expect((res.body as MyWilayasDto).wilayaCodes).toEqual([]);
  });
});
