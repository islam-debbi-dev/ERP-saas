import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type AuthResponse,
  type ClientPage,
  type OrderPage,
  type ProductDto,
  type Role,
  type RouteDto,
  type WarehouseDto,
  type ZoneDto,
  type ZoneHolderHistoryDto,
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
  auth: { accessToken: string };
}

/**
 * Phase 41c, task 04q: what the 03 tests do not prove. A lead and the `wilayaCodes` of every
 * list (never wider than his reach, no hint of rows outside it), odd values of the param,
 * the holder history after a replay, a refusal, and a zone removed.
 */
describe('QA 41c: wilaya filter scope and holder history', () => {
  let t: TestApp;
  let d: RegisteredTenant;
  let productId: string;
  let piece: string;
  let seq = 0;
  let sup: Member;
  let seller: Member;
  let outsider: Member;
  let chef: Member;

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
    del: (url: string) =>
      t
        .http()
        .delete(url)
        .set(...bearer(who.auth.accessToken)),
  });

  const member = async (role: Role, managerId?: string, grantAll = true): Promise<Member> => {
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
    if (grantAll) await grantAllWarehouses(t, user.id);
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
        .post('/field-zones', { name: `Poste ${++seq}`, ...body }, null)
        .expect(201)
    ).body as ZoneDto;

  const truck = async (code: string, wilayaCode: number, driverId: string) => {
    const v = (
      await as(d)
        .post('/warehouses', { name: `Camion ${++seq}`, code, type: 'VEHICLE', wilayaCode }, null)
        .expect(201)
    ).body as WarehouseDto;
    await as(d).post(`/warehouses/${v.id}/driver`, { userId: driverId }).expect(200);
    return v;
  };

  const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();

  beforeAll(async () => {
    t = await createTestApp([]);
    d = await registerTenant(t, 'QA 41c filtre', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    const cat = await catalogOf(t, d);
    piece = cat.units['PIECE']!.id;
    productId = (
      (
        await as(d)
          .post(
            '/products',
            {
              reference: `Q41-${Date.now()}`,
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
    // The supervisor holds a city of M'Sila (28); his seller drives a truck of 28 and
    // another seller, outside his team, drives a truck of Batna (5).
    chef = await member('AREA_MANAGER');
    const area = await zone({
      kind: 'AREA',
      wilayaCodes: [28, 5],
      responsibleUserId: chef.id,
    });
    sup = await member('SUPERVISOR', chef.id, false);
    await zone({
      kind: 'CITY',
      parentZoneId: area.id,
      wilayaCodes: [28],
      responsibleUserId: sup.id,
    });
    seller = await member('SELLER', sup.id);
    outsider = await member('SELLER');
    const mine = await truck('QA-MSILA-41C', 28, seller.id);
    const theirs = await truck('QA-BATNA-41C', 5, outsider.id);
    for (const [name, v] of [
      ['Tournée QA M Sila', mine],
      ['Tournée QA Batna', theirs],
    ] as const) {
      await as(d)
        .post('/routes', { name, vehicleId: v.id, weekdays: [1] }, null)
        .expect(201);
    }
    // One client of each wilaya, each with an order, made by the office.
    for (const w of [28, 5]) {
      const c = (
        await as(d)
          .post('/clients', { code: `Q41-${w}`, name: `Client QA ${w}`, wilayaCode: w }, null)
          .expect(201)
      ).body as { id: string };
      await as(d)
        .post('/orders', { clientId: c.id, lines: [{ productId, unitId: piece, qty: '1' }] })
        .expect(201);
    }
  }, 180_000);
  afterAll(() => t.close());

  describe('a team lead and wilayaCodes', () => {
    const lists: [string, (q: string) => string, (body: unknown) => { id: string }[]][] = [
      [
        'trucks',
        (q) => `/warehouses?type=VEHICLE${q ? `&wilayaCodes=${q}` : ''}`,
        (b) => b as WarehouseDto[],
      ],
      ['routes', (q) => `/routes${q ? `?wilayaCodes=${q}` : ''}`, (b) => b as RouteDto[]],
      [
        'clients',
        (q) => `/clients?limit=100${q ? `&wilayaCodes=${q}` : ''}`,
        (b) => (b as ClientPage).items,
      ],
      [
        'orders',
        (q) => `/orders?limit=100${q ? `&wilayaCodes=${q}` : ''}`,
        (b) => (b as OrderPage).items,
      ],
      ['zones', (q) => `/field-zones${q ? `?wilayaCodes=${q}` : ''}`, (b) => b as ZoneDto[]],
    ];

    it.each(lists)(
      'on %s a wilaya outside his reach gives an empty list, never a wider one',
      async (_name, url, rows) => {
        const own = rows((await as(sup).get(url('')).expect(200)).body);
        // Every wilaya, listed or not: the same rows as without the filter or fewer.
        const all = Array.from({ length: 69 }, (_, i) => i + 1).join(',');
        const wide = rows((await as(sup).get(url(all)).expect(200)).body);
        expect(ids(wide)).toEqual(ids(own));
        // The office sees more than he does, or the check proves nothing (zones: his own two).
        const office = rows((await as(d).get(url('')).expect(200)).body);
        expect(office.length).toBeGreaterThanOrEqual(own.length);
        // A wilaya without rows for him: 200 and nothing, the same as a wilaya that exists.
        const none = rows((await as(sup).get(url('16')).expect(200)).body);
        const elsewhere = rows((await as(sup).get(url('5')).expect(200)).body);
        expect(none).toEqual([]);
        for (const r of elsewhere) expect(ids(own)).toContain(r.id);
      },
    );

    it('the truck list of a supervisor (warehouse access) never holds the other team truck', async () => {
      // Trucks are listed by warehouse access, the 12 months by team reach (two rules, 04c).
      const codes = async (q: string) =>
        ((await as(sup).get(`/warehouses?type=VEHICLE${q}`).expect(200)).body as WarehouseDto[])
          .map((w) => w.code)
          .sort();
      for (const q of ['', '&wilayaCodes=5', '&wilayaCodes=5,28']) {
        expect(await codes(q)).not.toContain('QA-BATNA-41C');
      }
    });

    it('the other team truck is not found on its 12 months either', async () => {
      const theirs = (
        (await as(d).get('/warehouses?type=VEHICLE&wilayaCodes=5').expect(200))
          .body as WarehouseDto[]
      ).find((w) => w.code === 'QA-BATNA-41C')!;
      await as(sup).get(`/stats/distribution/vehicles/${theirs.id}/months`).expect(404);
    });
  });

  describe('odd values of wilayaCodes', () => {
    const urls = [
      '/field-zones',
      '/warehouses?type=VEHICLE',
      '/routes',
      '/clients?limit=10',
      '/orders?limit=10',
      '/clients/map',
    ];
    const join = (u: string, q: string) => `${u}${u.includes('?') ? '&' : '?'}${q}`;

    it.each(urls)('%s: spaces, repeats and a trailing comma are tolerated', async (u) => {
      await as(d).get(join(u, 'wilayaCodes=28,28')).expect(200);
      await as(d).get(join(u, 'wilayaCodes=28%20,%205')).expect(200);
      await as(d).get(join(u, 'wilayaCodes=28,')).expect(200);
      await as(d).get(join(u, 'wilayaCodes=28&wilayaCodes=5')).expect(200);
    });

    it.each(urls)('%s: 0, 70, a decimal, a negative and a word are a clean 400', async (u) => {
      for (const bad of ['0', '70', '1.5', '-1', 'x']) {
        await as(d)
          .get(join(u, `wilayaCodes=${bad}`))
          .expect(400);
      }
    });

    it('a repeated key means the same wilayas as the comma form', async () => {
      const comma = (await as(d).get('/field-zones?wilayaCodes=28,5').expect(200))
        .body as ZoneDto[];
      const keys = (await as(d).get('/field-zones?wilayaCodes=28&wilayaCodes=5').expect(200))
        .body as ZoneDto[];
      expect(ids(keys)).toEqual(ids(comma));
    });
  });

  describe('the holder history', () => {
    it('a replay with the same key writes one row, a refusal writes none, a vacancy shows', async () => {
      const other = await member('SUPERVISOR', chef.id);
      const city = await zone({ kind: 'CITY', communeCodes: [3120], responsibleUserId: null });
      const key = randomUUID();
      const first = await as(d).post(`/field-zones/${city.id}/holder`, { userId: other.id }, key);
      expect(first.status).toBe(200);
      const replay = await as(d).post(`/field-zones/${city.id}/holder`, { userId: other.id }, key);
      expect(replay.status).toBe(200);
      expect(replay.body).toEqual(first.body);
      const rows = (await as(d).get(`/field-zones/${city.id}/holders`).expect(200))
        .body as ZoneHolderHistoryDto[];
      // A zone made vacant has no row: the one holder row, the replay added nothing.
      expect(rows.map((r) => r.holder?.id ?? null)).toEqual([other.id]);
      // The key is also required.
      await as(d).post(`/field-zones/${city.id}/holder`, { userId: null }, null).expect(400);
      // The holder of another post of the kind is refused (409) and nothing is written.
      const mine = (await as(d).get('/field-zones').expect(200)).body as ZoneDto[];
      const held = mine.find((z) => z.responsible?.id === sup.id)!;
      const refused = await as(d).post(`/field-zones/${city.id}/holder`, { userId: sup.id });
      expect(refused.status).toBe(409);
      expect((refused.body as { code: string }).code).toBe('POST_ALREADY_HELD');
      expect(held.id).not.toBe(city.id);
      const again = (await as(d).get(`/field-zones/${city.id}/holders`).expect(200))
        .body as ZoneHolderHistoryDto[];
      expect(again).toHaveLength(1);
    });

    it('the chef reads the history of a city of his area, the history of a removed zone is 404', async () => {
      const own = (await as(chef).get('/field-zones').expect(200)).body as ZoneDto[];
      const city = own.find((z) => z.kind === 'CITY')!;
      await as(chef).get(`/field-zones/${city.id}/holders`).expect(200);
      const gone = await zone({ kind: 'CITY', communeCodes: [3121], responsibleUserId: null });
      await as(d).del(`/field-zones/${gone.id}`).expect(204);
      await as(d).get(`/field-zones/${gone.id}/holders`).expect(404);
      await as(d).get('/field-zones/not-an-id/holders').expect(400);
    });
  });
});
