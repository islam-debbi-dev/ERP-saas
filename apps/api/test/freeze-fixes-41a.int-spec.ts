import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import pg from 'pg';
import {
  Activity,
  type AuthResponse,
  type ClientDto,
  type ProductDto,
  type Role,
  type SaleResultDto,
  type ZoneDto,
} from '@erp/shared';
import { teamOf } from '../src/sales-force/team-of';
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

interface Member {
  id: string;
  auth: AuthResponse;
}
type Who = { auth: { accessToken: string } };

/** Every SQL text sent to Postgres while `fn` runs (the round trips, the 04p method). */
async function statementsOf<T>(fn: () => Promise<T>): Promise<{ result: T; sql: string[] }> {
  const sql: string[] = [];
  // The prototype method itself, called back with the client as `this` below.
  const original = Reflect.get(pg.Client.prototype, 'query') as (...a: unknown[]) => unknown;
  const spy = jest.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
    this: pg.Client,
    ...args: unknown[]
  ) {
    const first = args[0] as string | { text?: string };
    sql.push(typeof first === 'string' ? first : (first?.text ?? ''));
    return original.apply(this, args);
  });
  try {
    return { result: await fn(), sql };
  } finally {
    spy.mockRestore();
  }
}

/**
 * Phase 41a fix of audit 04p P1: the freeze adds no round trips under the stock and
 * numbering locks. `teamOf` is two statements (the people, then the posts of both kinds),
 * and a sale validation resolves it before it locks the stock rows.
 */
describe('the post freeze, round trips and locks (phase 41a fixes)', () => {
  let t: TestApp;
  let d: RegisteredTenant;
  let seq = 0;

  const as = (who: Who) => ({
    post: (url: string, body: object = {}, key: string | null = randomUUID()) => {
      const req = t
        .http()
        .post(url)
        .set(...bearer(who.auth.accessToken));
      if (key) void req.set('Idempotency-Key', key);
      return req.send(body);
    },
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
      .set('X-Forwarded-For', `10.49.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  const zone = async (body: object): Promise<ZoneDto> =>
    (
      await as(d)
        .post('/field-zones', { name: `Fix Gel ${++seq}`, ...body }, null)
        .expect(201)
    ).body as ZoneDto;

  let chef: Member;
  let sup: Member;
  let seller: Member;
  let area: ZoneDto;
  let city: ZoneDto;

  beforeAll(async () => {
    t = await createTestApp();
    d = await registerTenant(t, 'Gel des postes', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    chef = await member('AREA_MANAGER');
    area = await zone({ kind: 'AREA', communeCodes: [3811, 3812], responsibleUserId: chef.id });
    sup = await member('SUPERVISOR', chef.id);
    city = await zone({
      kind: 'CITY',
      parentZoneId: area.id,
      communeCodes: [3811],
      responsibleUserId: sup.id,
    });
    seller = await member('SELLER', sup.id);
  }, 120_000);
  afterAll(() => t.close());

  it('teamOf is two statements: the people, then the posts of both kinds', async () => {
    const { result, sql } = await asTenant(d.tenantId, () =>
      t.prisma.db.$transaction((tx) => statementsOf(() => teamOf(tx, seller.id, new Date()))),
    );
    expect(result).toEqual({
      supervisorId: sup.id,
      areaManagerId: chef.id,
      supervisorZoneId: city.id,
      areaZoneId: area.id,
    });
    expect(sql).toHaveLength(2);
  });

  it('a supervisor holding two cities: the seller assignment is read too, still no zone query', async () => {
    const sup2 = await member('SUPERVISOR', chef.id);
    const c1 = await zone({ kind: 'CITY', communeCodes: [3813], responsibleUserId: sup2.id });
    const c2 = await zone({ kind: 'CITY', communeCodes: [3814], responsibleUserId: null });
    await asTenant(
      d.tenantId,
      () =>
        t.prisma.db
          .$executeRaw`UPDATE field_zones SET "responsibleUserId" = ${sup2.id}::uuid WHERE id = ${c2.id}::uuid`,
    );
    await asTenant(d.tenantId, () =>
      t.prisma.db.zoneResponsibleAssignment.create({
        data: { tenantId: d.tenantId, zoneId: c2.id, userId: sup2.id, fromAt: new Date(0) },
      }),
    );
    const s = await member('SELLER', sup2.id);
    await as(d).post(`/users/${s.id}/zone-assignment`, { zoneId: c2.id }, null).expect(201);
    const { result, sql } = await asTenant(d.tenantId, () =>
      t.prisma.db.$transaction((tx) => statementsOf(() => teamOf(tx, s.id, new Date()))),
    );
    expect(result.supervisorZoneId).toBe(c2.id);
    expect(c1.id).not.toBe(c2.id);
    expect(sql.length).toBeLessThanOrEqual(4);
  });

  it('a sale validation reads the posts before it locks the stock rows and the number', async () => {
    const cat = await catalogOf(t, d);
    const piece = cat.units['PIECE']!.id;
    const productId = (
      (
        await as(d)
          .post(
            '/products',
            {
              reference: `FIXGEL-${Date.now()}`,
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
      .post('/stock/opening', { lines: [{ productId, unitId: piece, qty: '50', unitCost: '50' }] })
      .expect(201);
    const client = (
      await as(d)
        .post('/clients', { code: `FG${++seq}`, name: 'Client' }, null)
        .expect(201)
    ).body as ClientDto;

    const { result, sql } = await statementsOf(() =>
      as(d)
        .post('/sales/quick', {
          documentDate: new Date().toISOString().slice(0, 10),
          clientId: client.id,
          sellerId: seller.id,
          lines: [{ productId, unitId: piece, qty: '1' }],
        })
        .expect(201),
    );
    const posts = sql.findIndex((q) => q.includes('zone_responsible_assignments'));
    const stock = sql.findIndex(
      (q) => /FOR UPDATE/.test(q) && /(product|warehouse)_stocks/.test(q),
    );
    expect(posts).toBeGreaterThan(-1);
    expect(stock).toBeGreaterThan(-1);
    expect(posts).toBeLessThan(stock);
    const frozen = await asTenant(d.tenantId, () =>
      t.prisma.db.sale.findUniqueOrThrow({
        where: { id: (result.body as SaleResultDto).sale.id },
        select: { supervisorZoneId: true, areaZoneId: true, teamFrozenAt: true },
      }),
    );
    expect(frozen).toMatchObject({ supervisorZoneId: city.id, areaZoneId: area.id });
    expect(frozen.teamFrozenAt).not.toBeNull();
  });
});
