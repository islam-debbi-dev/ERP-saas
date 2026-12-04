import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type AuthResponse,
  type ClientDto,
  type ProductDto,
  type Role,
  type SaleResultDto,
  type ZoneDto,
  type ZoneHolderChangeDto,
} from '@erp/shared';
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

/**
 * Phase 41a QA findings (task 04q): each test states the behaviour the spec or the domain
 * doc asks for and that the code does not give yet. Left uncommitted for the fix task.
 */
describe('posts QA findings (phase 41a)', () => {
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
      .set('X-Forwarded-For', `10.46.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  const zone = async (body: object): Promise<ZoneDto> =>
    (
      await as(d)
        .post('/field-zones', { name: `QA Constat ${++seq}`, ...body }, null)
        .expect(201)
    ).body as ZoneDto;

  const change = (zoneId: string, userId: string | null) =>
    as(d).post(`/field-zones/${zoneId}/holder`, { userId, reason: 'QA' });

  const managerOf = async (userId: string) =>
    (
      await asTenant(d.tenantId, () =>
        t.prisma.db.user.findUniqueOrThrow({ where: { id: userId }, select: { managerId: true } }),
      )
    ).managerId;

  beforeAll(async () => {
    t = await createTestApp();
    d = await registerTenant(t, 'Postes QA constats', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
  }, 120_000);
  afterAll(() => t.close());

  it('F1: the same holder again is a no-op even when he holds a second post of the kind (zones from before 41a)', async () => {
    const sup = await member('SUPERVISOR');
    const x = await zone({ kind: 'CITY', communeCodes: [3601], responsibleUserId: sup.id });
    await zone({ kind: 'CITY', communeCodes: [3602], responsibleUserId: sup.id });
    // docs/domain.md: "The same holder again writes nothing." Today: 409 POST_ALREADY_HELD.
    const res = await change(x.id, sup.id);
    expect(res.status).toBe(200);
    expect((res.body as ZoneHolderChangeDto).movedUserIds).toEqual([]);
  });

  it("F2: a chef de zone's own livreur does not follow a city he only held as an interim", async () => {
    const chef = await member('AREA_MANAGER');
    const area = await zone({
      kind: 'AREA',
      communeCodes: [3603, 3604],
      responsibleUserId: chef.id,
    });
    // The chef also holds a city of his area while it has no superviseur (allowed: one AREA and one CITY).
    const city = await zone({
      kind: 'CITY',
      parentZoneId: area.id,
      communeCodes: [3603],
      responsibleUserId: chef.id,
    });
    const areaLivreur = await member('LIVREUR', chef.id);
    const sup = await member('SUPERVISOR', chef.id);
    const body = (await change(city.id, sup.id).expect(200)).body as ZoneHolderChangeDto;
    // He still holds the area: his livreur with no place is the area's, not the city's.
    // Today worksInPost only looks for another post of the same kind (CITY), finds none, and
    // hands the area livreur to the new city superviseur.
    expect(body.movedUserIds).not.toContain(areaLivreur.id);
    expect(await managerOf(areaLivreur.id)).toBe(chef.id);
  });

  it('F3: a new city holder from another area: the frozen chef de zone and the frozen area disagree', async () => {
    const cat = await catalogOf(t, d);
    const piece = cat.units['PIECE']!.id;
    const productId = (
      (
        await as(d)
          .post(
            '/products',
            {
              reference: `QA41F-${Date.now()}`,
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

    const c1 = await member('AREA_MANAGER');
    const a1 = await zone({ kind: 'AREA', communeCodes: [3605], responsibleUserId: c1.id });
    const c2 = await member('AREA_MANAGER');
    await zone({ kind: 'AREA', communeCodes: [3606], responsibleUserId: c2.id });
    const oldSup = await member('SUPERVISOR', c1.id);
    const city = await zone({
      kind: 'CITY',
      parentZoneId: a1.id,
      communeCodes: [3605],
      responsibleUserId: oldSup.id,
    });
    const seller = await member('SELLER', oldSup.id);
    // The new holder still reports to the chef de zone of the other area.
    const newSup = await member('SUPERVISOR', c2.id);
    await change(city.id, newSup.id).expect(200);

    const client = (
      await as(d)
        .post('/clients', { code: `QAF${++seq}`, name: 'Client' }, null)
        .expect(201)
    ).body as ClientDto;
    const sale = (
      await as(d)
        .post('/sales/quick', {
          documentDate: new Date().toISOString().slice(0, 10),
          clientId: client.id,
          sellerId: seller.id,
          lines: [{ productId, unitId: piece, qty: '1' }],
        })
        .expect(201)
    ).body as SaleResultDto;
    const frozen = await asTenant(d.tenantId, () =>
      t.prisma.db.sale.findUniqueOrThrow({
        where: { id: sale.sale.id },
        select: { areaManagerId: true, areaZoneId: true, supervisorZoneId: true },
      }),
    );
    expect(frozen.supervisorZoneId).toBe(city.id);
    expect(frozen.areaZoneId).toBe(a1.id);
    // The area post says A1 (held by c1), the person column says c2: the same sale counts for
    // c2 by person (40f figures) and for A1 by post (41a). One of the two should give way:
    // the new holder joins the area holder, or the change refuses / warns.
    expect(frozen.areaManagerId).toBe(c1.id);
  });
});
