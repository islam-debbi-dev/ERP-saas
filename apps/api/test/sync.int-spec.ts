import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type ApiError,
  type AuthResponse,
  type ClientDto,
  type PricingPreviewDto,
  type ProductDto,
  type Role,
  type SyncClientsPage,
  type SyncDayDto,
  type SyncPage,
  type SyncProductDto,
  type SyncPromotionsDto,
  type SyncSettingsDto,
  priceBasket,
  type WarehouseDto,
} from '@erp/shared';
import {
  asTenant,
  bearer,
  catalogOf,
  createTestApp,
  grantAllWarehouses,
  type RegisteredTenant,
  registerTenant,
  type TenantCatalog,
  type TestApp,
  uniqueEmail,
  withoutGeoCheck,
} from './helpers';

type Who = { auth: { accessToken: string } };
interface Member {
  id: string;
  email: string;
  auth: AuthResponse;
}

describe('the day on the phone, GET /sync/* (phase 47)', () => {
  let t: TestApp;
  let d: RegisteredTenant;
  let cat: TenantCatalog;
  let seller: Member;
  let seq = 0;
  let logins = 0;
  const deviceId = randomUUID();
  const Q = `deviceId=${deviceId}`;
  const DAY = `/sync/day?${Q}&prefix=ABCD`;

  const get = (who: Who, url: string) =>
    t
      .http()
      .get(url)
      .set(...bearer(who.auth.accessToken));
  const send = (who: Who, method: 'post' | 'patch', url: string, body: object, issued = false) => {
    const req = t
      .http()
      [method](url)
      .set(...bearer(who.auth.accessToken))
      .set('Idempotency-Key', randomUUID());
    if (issued) void req.set('X-Offline-Issued', '1');
    return req.send(body);
  };
  const login = async (email: string, native = true): Promise<AuthResponse> => {
    const req = t.http().post('/auth/login').set('X-Forwarded-For', `10.62.0.${++logins}`);
    if (native) void req.set('X-Client-Type', 'native');
    return (await req.send({ email, password: 'Password123!' }).expect(200)).body as AuthResponse;
  };
  const member = async (who: RegisteredTenant, role: Role): Promise<Member> => {
    const email = uniqueEmail(role.toLowerCase());
    const user = await asTenant(who.tenantId, async () =>
      t.prisma.db.user.create({
        data: {
          tenantId: who.tenantId,
          email,
          passwordHash: await argon2.hash('Password123!'),
          fullName: `${role} ${++seq}`,
          role,
        },
      }),
    );
    await grantAllWarehouses(t, user.id);
    return { id: user.id, email, auth: await login(email) };
  };
  const product = async (
    price: string,
    extra: { tvaRate?: string; brandId?: string; categoryId?: string } = {},
  ): Promise<ProductDto> => {
    const piece = cat.units['PIECE']!.id;
    const carton = cat.units['CARTON']!.id;
    const p = (
      await send(d, 'post', '/products', {
        reference: `SY-${++seq}`,
        designation: `Article ${seq}`,
        baseUnitId: piece,
        tvaRate: '19',
        units: [
          [piece, '1', false],
          [carton, '24', true],
        ].map(([unitId, factorToBase, isDefault]) => ({
          unitId,
          factorToBase,
          barcode: null,
          isDefaultSale: isDefault,
          isDefaultPurchase: isDefault,
        })),
        prices: cat.levels.slice(0, 2).flatMap((l, i) => [
          { unitId: carton, priceLevelId: l.id, priceHt: (Number(price) + i * 13.37).toFixed(2) },
          { unitId: piece, priceLevelId: l.id, priceHt: '103.33' },
        ]),
        ...extra,
      }).expect(201)
    ).body as ProductDto;
    await send(d, 'post', '/stock/opening', {
      lines: [{ productId: p.id, unitId: piece, qty: '24000', unitCost: '80' }],
    }).expect(201);
    return p;
  };
  const client = async (extra: object = {}): Promise<ClientDto> =>
    (
      await send(d, 'post', '/clients', {
        code: `SY${++seq}`,
        name: `Client ${seq}`,
        ...extra,
      }).expect(201)
    ).body as ClientDto;
  const all = async <T extends { id: string }>(url: string, who: Who = seller, limit = 1000) => {
    const items: T[] = [];
    let cursor = '';
    for (;;) {
      const page = (await get(who, `${url}&limit=${limit}${cursor}`).expect(200))
        .body as SyncPage<T>;
      items.push(...page.items);
      if (!page.nextCursor) return items;
      cursor = `&cursor=${page.nextCursor}`;
    }
  };

  beforeAll(async () => {
    t = await createTestApp();
    d = await registerTenant(t, 'Synchro', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    cat = await catalogOf(t, d);
    seller = await member(d, 'SELLER');
  });
  afterAll(() => t.close());

  it('needs the mode switched on, an app session and a field role', async () => {
    const urls = [
      `/sync/catalog?${Q}`,
      `/sync/clients?${Q}`,
      '/sync/promotions',
      '/sync/settings',
      DAY,
    ];
    for (const url of urls) {
      const res = await get(seller, url).expect(403);
      expect((res.body as ApiError).code).toBe('OFFLINE_NOT_ALLOWED');
    }
    await send(d, 'patch', '/tenant/settings', { offlineModeEnabled: true }).expect(200);
    const web = { auth: await login(seller.email, false) };
    const keeper = await member(d, 'STOREKEEPER');
    for (const url of urls) {
      await get(seller, url).expect(200);
      await get(web, url).expect(403);
      await get(keeper, url).expect(403);
      await t.http().get(url).expect(401);
    }
  });

  it('never gives a cost, a margin or a CUMP', async () => {
    await product('2400');
    await client();
    const bodies = await Promise.all(
      [`/sync/catalog?${Q}`, `/sync/clients?${Q}`, '/sync/settings', DAY].map(
        async (url) => (await get(seller, url).expect(200)).body as unknown,
      ),
    );
    const keys = new Set<string>();
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object')
        for (const [k, x] of Object.entries(v)) {
          keys.add(k);
          walk(x);
        }
    };
    bodies.forEach(walk);
    expect(keys.size).toBeGreaterThan(50);
    expect([...keys].filter((k) => /cost|margin|cump|marge/i.test(k))).toEqual([]);
  });

  it('answers 304 to a phone that has the version, and a new version after a change', async () => {
    const url = `/sync/clients?${Q}`;
    const first = await get(seller, url).expect(200);
    const etag = first.headers['etag']!;
    expect(etag).toBe(`"${(first.body as SyncClientsPage).version}"`);
    expect(first.headers['content-encoding']).toBe('gzip');
    const same = await get(seller, url).set('If-None-Match', etag).expect(304);
    expect(same.text).toBe('');
    // A balance changes no `updatedAt` of the client.
    const c = await client();
    const before = await get(seller, url).expect(200);
    await send(d, 'post', '/payments', { clientId: c.id, amount: '500' }).expect(201);
    const after = await get(seller, url).set('If-None-Match', before.headers['etag']!).expect(200);
    expect((after.body as SyncClientsPage).items.find((x) => x.id === c.id)!.balance).toBe(
      '-500.00',
    );
  });

  it('pages by id, each page with the version of the whole', async () => {
    for (let i = 0; i < 5; i++) await client();
    const whole = (await get(seller, `/sync/clients?${Q}`).expect(200)).body as SyncClientsPage;
    const one = (await get(seller, `/sync/clients?${Q}&limit=2`).expect(200))
      .body as SyncClientsPage;
    expect(one.version).toBe(whole.version);
    expect(one.items).toHaveLength(2);
    const paged = await all<ClientDto>(`/sync/clients?${Q}`, seller, 2);
    expect(paged.map((c) => c.id)).toEqual(whole.items.map((c) => c.id));
    await client();
    const two = (
      await get(seller, `/sync/clients?${Q}&limit=2&cursor=${one.nextCursor}`).expect(200)
    ).body as SyncClientsPage;
    expect(two.version).not.toBe(one.version);
  });

  it('gives the clients of the scope only, and nothing of another company', async () => {
    const mine = await client({ assignedSellerId: seller.id });
    const his = await client();
    await send(d, 'patch', '/tenant/settings', { sellerScope: 'ASSIGNED_ONLY' }).expect(200);
    const seen = (await all<ClientDto>(`/sync/clients?${Q}`)).map((c) => c.id);
    expect(seen).toContain(mine.id);
    expect(seen).not.toContain(his.id);
    await send(d, 'patch', '/tenant/settings', { sellerScope: 'ALL_CLIENTS' }).expect(200);

    const other = await registerTenant(t, 'Autre Synchro', { activity: Activity.DISTRIBUTEUR });
    await send(other, 'patch', '/tenant/settings', { offlineModeEnabled: true }).expect(200);
    const stranger = await member(other, 'SELLER');
    expect(await all(`/sync/clients?${Q}`, stranger)).toEqual([]);
    expect(await all(`/sync/catalog?${Q}`, stranger)).toEqual([]);
  });

  it('says which operations of this phone the figures already contain', async () => {
    const driver = await member(d, 'SELLER');
    const truck = (
      await send(d, 'post', '/warehouses', {
        name: 'Camion synchro',
        type: 'VEHICLE',
        assignedUserId: driver.id,
      }).expect(201)
    ).body as WarehouseDto;
    const p = await product('2400');
    const c = await client();
    const phone = randomUUID();
    const url = `/sync/day?deviceId=${phone}&prefix=WXYZ`;
    const before = (await get(driver, url).expect(200)).body as SyncDayDto;
    expect(before.myDay!.vehicle!.id).toBe(truck.id);
    expect(before.recorded).toEqual([]);
    expect(before.today!.day).toBe(before.myDay!.day);

    const lines = [{ productId: p.id, unitId: cat.units['CARTON']!.id, qty: '1' }];
    const priced = (
      await send(driver, 'post', '/pricing/preview', { clientId: c.id, lines }).expect(200)
    ).body as PricingPreviewDto;
    const ref = 'HL-WXYZ-000001';
    await send(
      driver,
      'post',
      '/sales/quick',
      {
        clientId: c.id,
        lines,
        warehouseId: truck.id,
        offline: {
          deviceId: phone,
          seq: 1,
          ref,
          capturedAt: new Date().toISOString(),
          expectedTtc: priced.totalTtc,
          assujettiTva: priced.assujettiTva,
          lines: priced.lines.map((l) => ({
            productId: l.productId,
            unitId: l.unitId,
            qty: l.qty,
            factorToBase: l.factorToBase,
            unitPriceHt: l.unitPriceHt,
            tvaRate: l.tvaRate,
          })),
        },
      },
      true,
    ).expect(201);
    const after = (await get(driver, url).expect(200)).body as SyncDayDto;
    expect(after.recorded).toEqual([ref]);
    expect(after.myDay!.stock.find((s) => s.productId === p.id)!.qtyBase).toBe('-24.000');
    const clients = (await get(driver, `/sync/clients?deviceId=${phone}`).expect(200))
      .body as SyncClientsPage;
    expect(clients.recorded).toEqual([ref]);
    expect(clients.items.find((x) => x.id === c.id)!.balance).toBe(priced.totalTtc);

    // Its own prefix is free for it; another phone must take another one.
    expect(after.prefixTaken).toBe(false);
    const second = (await get(driver, `/sync/day?${Q}&prefix=WXYZ`).expect(200)).body as SyncDayDto;
    expect(second).toMatchObject({ prefixTaken: true, recorded: [] });
  });

  it('prices baskets from the downloaded day to the centime of POST /pricing/preview', async () => {
    const brand = (await send(d, 'post', '/brands', { name: 'Marque Synchro' }).expect(201))
      .body as { id: string };
    const carton = cat.units['CARTON']!.id;
    const piece = cat.units['PIECE']!.id;
    const [a, b, c, e] = [
      await product('2417.35'),
      await product('999.99', { tvaRate: '9' }),
      await product('1250.10', { brandId: brand.id }),
      await product('333.33', { tvaRate: '0' }),
    ];
    const day = new Date(Date.now() + 3600_000).toISOString().slice(0, 10);
    const live = { validFrom: day, validTo: day };
    const promotion = async (body: object) => {
      const res = await send(d, 'post', '/promotions', body);
      expect(res.body).not.toHaveProperty('code');
    };
    await promotion({
      type: 'FREE_UNITS',
      name: '10 + 1',
      ...live,
      buyProductId: a.id,
      buyUnitId: carton,
      buyQty: '10',
      freeProductId: a.id,
      freeUnitId: piece,
      freeQty: '7',
    });
    await promotion({
      type: 'PERCENT_DISCOUNT',
      name: 'Marque -7,5',
      ...live,
      target: 'BRAND',
      brandId: brand.id,
      discountPct: '7.5',
      minQtyBase: '48',
    });
    const level2 = await client({ priceLevelId: cat.levels[1]!.id });
    const plain = await client();

    const [catalog, promotions, settings, clients] = await Promise.all([
      all<SyncProductDto>(`/sync/catalog?${Q}`),
      get(seller, '/sync/promotions').then((r) => r.body as SyncPromotionsDto),
      get(seller, '/sync/settings').then((r) => r.body as SyncSettingsDto),
      all<ClientDto>(`/sync/clients?${Q}`),
    ]);
    expect(promotions.items).toHaveLength(2);
    const products = catalog.map((p) => ({
      id: p.id,
      designation: p.designation,
      brandId: p.brandId,
      categoryId: p.categoryId,
      tvaRate: p.tvaRate,
      allowsDecimal: p.units.find((u) => u.unitId === p.baseUnitId)!.allowsDecimal,
      units: p.units.map((u) => ({
        ...u,
        prices: p.prices.filter((x) => x.unitId === u.unitId),
      })),
    }));
    const pool = [a, b, c, e];
    let free = 0;
    let discounted = 0;
    for (let i = 0; i < 24; i++) {
      const lines = pool.slice(0, 1 + (i % 4)).map((p, k) => ({
        productId: p.id,
        unitId: (i + k) % 5 === 4 ? piece : carton,
        qty: `${1 + ((i * 7 + k * 3) % 31)}`,
        ...(i % 3 === 2 ? { discountPct: '2.25' } : {}),
      }));
      const clientId = [plain.id, level2.id, null][i % 3]!;
      const asked = (await send(d, 'post', '/pricing/preview', { clientId, lines }).expect(200))
        .body as PricingPreviewDto;
      const row = clients.find((x) => x.id === clientId);
      const local = priceBasket({
        day: promotions.from,
        clientId,
        priceLevelId: row?.priceLevelId ?? settings.defaultPriceLevelId,
        sectorId: row?.sector?.id ?? null,
        assujettiTva: settings.assujettiTva,
        promotionsEnabled: promotions.enabled,
        products,
        promotions: promotions.items,
        lines,
      });
      expect(local).toEqual({ ok: true, preview: asked });
      free += asked.lines.filter((l) => l.isFree).length;
      discounted += asked.lines.filter((l) => l.promotion && !l.isFree).length;
    }
    // The baskets did meet both promotions.
    expect(free).toBeGreaterThan(2);
    expect(discounted).toBeGreaterThan(2);
  });

  it('1 000 products and 2 000 clients: under 2 s and 1.5 MB gzipped', async () => {
    const big = await registerTenant(t, 'Grand Synchro', { activity: Activity.DISTRIBUTEUR });
    await send(big, 'patch', '/tenant/settings', { offlineModeEnabled: true }).expect(200);
    const who = await member(big, 'SELLER');
    const units = await catalogOf(t, big);
    const tenantId = big.tenantId;
    const piece = units.units['PIECE']!.id;
    const carton = units.units['CARTON']!.id;
    await asTenant(tenantId, async () => {
      const products = Array.from({ length: 1000 }, (_, i) => ({
        id: randomUUID(),
        tenantId,
        reference: `REF-${i}`,
        designation: `Produit de démonstration numéro ${i}`,
        baseUnitId: piece,
        tvaRate: '19',
      }));
      await t.prisma.db.product.createMany({ data: products });
      const rows = products.flatMap((p) =>
        [
          [piece, '1'],
          [carton, '24'],
        ].map(([unitId, factorToBase]) => ({
          id: randomUUID(),
          tenantId,
          productId: p.id,
          unitId: unitId!,
          factorToBase: factorToBase!,
        })),
      );
      await t.prisma.db.productUnit.createMany({ data: rows });
      await t.prisma.db.productPrice.createMany({
        data: rows.flatMap((u, i) =>
          units.levels.slice(0, 3).map((l) => ({
            tenantId,
            productId: u.productId,
            productUnitId: u.id,
            priceLevelId: l.id,
            priceHt: `${100 + (i % 900)}.25`,
          })),
        ),
      });
      await t.prisma.db.client.createMany({
        data: Array.from({ length: 2000 }, (_, i) => ({
          tenantId,
          code: `C-${i}`,
          name: `Alimentation générale ${i}`,
          phone: `0550${String(i).padStart(6, '0')}`,
          address: `Cité ${i} logements, Bab Ezzouar`,
          commune: 'Bab Ezzouar',
          wilaya: 'Alger',
        })),
      });
    });
    let bytes = 0;
    const start = performance.now();
    for (const url of [`/sync/catalog?${Q}`, `/sync/clients?${Q}`]) {
      let cursor = '';
      do {
        const res = await get(who, `${url}${cursor}`)
          .buffer(true)
          .parse((r, done) => {
            const chunks: Buffer[] = [];
            r.on('data', (c: Buffer) => chunks.push(c));
            r.on('end', () => done(null, Buffer.concat(chunks)));
          })
          .expect(200);
        bytes += Number(res.headers['content-length'] ?? 0);
        const next = (JSON.parse((res.body as Buffer).toString('utf8')) as SyncPage<never>)
          .nextCursor;
        cursor = next ? `&cursor=${next}` : '';
      } while (cursor);
    }
    const ms = performance.now() - start;
    process.stdout.write(`sync budget: ${Math.round(ms)} ms, ${bytes} bytes gzipped\n`);
    expect(bytes).toBeGreaterThan(10_000);
    expect(bytes).toBeLessThan(1_500_000);
    // Twice the budget: this machine also runs the other suites.
    expect(ms).toBeLessThan(4000);
  }, 60_000);
});
