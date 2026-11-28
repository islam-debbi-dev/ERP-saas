import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type ApiError,
  type AuthResponse,
  type ClientDto,
  type ClientSegmentDto,
  ErrorCode,
  type Role,
  type RouteDto,
  type TodayDto,
} from '@erp/shared';
import {
  asTenant,
  bearer,
  createTestApp,
  FakeClock,
  grantAllWarehouses,
  type RegisteredTenant,
  registerTenant,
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

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

/** Phase 40c: the canal of a route, the route of a day, its history and its changes. */
describe('dated routes (phase 40c)', () => {
  let t: TestApp;
  let clock: FakeClock;
  let d: RegisteredTenant;
  let other: RegisteredTenant;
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
    patch: (url: string, body: object) =>
      t
        .http()
        .patch(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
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
      // Each login from its own address: the login limiter is not what is tested here.
      .set('X-Forwarded-For', `10.41.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  const client = async (body: object = {}, who: Who = d): Promise<ClientDto> => {
    const n = ++seq;
    return (
      await as(who)
        .post('/clients', { code: `DR${n}`, name: `Client ${n}`, ...body }, null)
        .expect(201)
    ).body as ClientDto;
  };

  const setStops = (routeId: string, clientIds: string[], who: Who = d) =>
    as(who).put(`/routes/${routeId}/stops`, { clientIds }).expect(200);

  /** A route of every weekday, for a truck or a seller, with these stops. */
  const route = async (
    owner: { vehicleId: string } | { sellerId: string },
    clientIds: string[],
    body: object = {},
    who: Who = d,
  ): Promise<RouteDto> => {
    const created = (
      await as(who)
        .post('/routes', { name: `Tournée ${++seq}`, weekdays: EVERY_DAY, ...owner, ...body }, null)
        .expect(201)
    ).body as RouteDto;
    return (await setStops(created.id, clientIds, who)).body as RouteDto;
  };

  const segment = async (who: Who = d): Promise<ClientSegmentDto> => {
    const n = ++seq;
    return (
      await as(who)
        .post('/client-segments', { code: `C${n}`, name: `Canal ${n}` }, null)
        .expect(201)
    ).body as ClientSegmentDto;
  };

  const todayOf = async (who: Who) => (await as(who).get('/me/today').expect(200)).body as TodayDto;

  beforeAll(async () => {
    clock = new FakeClock();
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'Tournées Datées', { activity: Activity.DISTRIBUTEUR });
    other = await registerTenant(t, 'Autres Tournées', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    await withoutGeoCheck(t, other);
  }, 60_000);
  afterAll(() => t.close());
  afterEach(() => clock.reset());

  // ------------------------------------------------------------------ canal

  describe('the canal of a route', () => {
    it('is set, changed, removed, and shown on every route', async () => {
      const seller = await member(d, 'SELLER');
      const [horeca, gros] = [await segment(), await segment()];
      const c = await client();
      const r = await route({ sellerId: seller.id }, [c.id], { segmentId: horeca.id });
      const ref = { id: horeca.id, code: horeca.code, name: horeca.name };
      expect(r.segment).toEqual(ref);
      const list = (await as(d).get(`/routes?sellerId=${seller.id}`).expect(200))
        .body as RouteDto[];
      expect(list[0]!.segment).toEqual(ref);
      expect((await todayOf(seller)).routes).toEqual([{ id: r.id, name: r.name, segment: ref }]);

      const moved = await as(d).patch(`/routes/${r.id}`, { segmentId: gros.id }).expect(200);
      expect((moved.body as RouteDto).segment?.id).toBe(gros.id);
      // A change of something else keeps it; null removes it.
      const renamed = await as(d).patch(`/routes/${r.id}`, { name: 'Autre' }).expect(200);
      expect((renamed.body as RouteDto).segment?.id).toBe(gros.id);
      const none = await as(d).patch(`/routes/${r.id}`, { segmentId: null }).expect(200);
      expect((none.body as RouteDto).segment).toBeNull();
      expect((await route({ sellerId: seller.id }, [])).segment).toBeNull();
    });

    it('refuses a canal that is not a live segment of the company', async () => {
      const seller = await member(d, 'SELLER');
      const foreign = await segment(other);
      const archived = await segment();
      const r = await route({ sellerId: seller.id }, [], { segmentId: archived.id });
      await as(d).post(`/client-segments/${archived.id}/archive`, {}, null).expect(204);
      // Sent back unchanged, it stays; put on another route, it is refused.
      await as(d).patch(`/routes/${r.id}`, { segmentId: archived.id }).expect(200);
      for (const segmentId of [foreign.id, archived.id, randomUUID()]) {
        const res = await as(d)
          .post('/routes', { name: 'X', sellerId: seller.id, weekdays: [1], segmentId }, null)
          .expect(400);
        expect(errorOf(res)).toMatchObject({
          code: ErrorCode.VALIDATION_FAILED,
          details: { field: 'segmentId' },
        });
      }
      await as(d).patch(`/routes/${r.id}`, { segmentId: foreign.id }).expect(400);
    });
  });
});
