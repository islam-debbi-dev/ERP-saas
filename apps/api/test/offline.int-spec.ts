import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type ApiError,
  type AuthResponse,
  type ClientDto,
  type OfflineOperationPage,
  type PaymentDto,
  type PricingPreviewDto,
  type ProductDto,
  type Role,
  type SaleDto,
  type SaleResultDto,
  type TenantSettingsResponse,
  type VisitDto,
  type WarehouseDto,
} from '@erp/shared';
import { tenantContext } from '../src/common/tenant-context';
import { FiscalVerifyService } from '../src/fiscal/fiscal-verify.service';
import { ReconcileService } from '../src/reconcile/reconcile.service';
import {
  asTenant,
  bearer,
  catalogOf,
  createTestApp,
  FixedClock,
  grantAllWarehouses,
  type RegisteredTenant,
  registerTenant,
  tamper,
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
interface Item {
  id: string;
  carton: string;
}
interface SendOptions {
  issued?: boolean;
  key?: string;
}
const codeOf = (res: { body: unknown }) => (res.body as ApiError).code;
const SHOP = { lat: 36.7538, lng: 3.0588 };
const FAR = { lat: 36.9, lng: 3.3 };

/** A phone: one device id, one ref prefix, a number that only grows. */
class Phone {
  readonly deviceId = randomUUID();
  readonly prefix = randomUUID().slice(0, 4).toUpperCase();
  seq = 0;
  next(capturedAt: Date) {
    this.seq += 1;
    return {
      deviceId: this.deviceId,
      seq: this.seq,
      ref: `HL-${this.prefix}-${String(this.seq).padStart(6, '0')}`,
      capturedAt: capturedAt.toISOString(),
    };
  }
}

describe('offline operations (phase 47)', () => {
  const clock = new FixedClock();
  let t: TestApp;
  let d: RegisteredTenant;
  let other: RegisteredTenant;
  let cat: TenantCatalog;
  let seller: Member;
  let phone: Phone;
  let seq = 0;
  let logins = 0;

  const as = (who: Who) => {
    const auth = bearer(who.auth.accessToken);
    return {
      get: (url: string) =>
        t
          .http()
          .get(url)
          .set(...auth),
      post: (url: string, body: object, opts: SendOptions = {}) => {
        const req = t
          .http()
          .post(url)
          .set(...auth)
          .set('Idempotency-Key', opts.key ?? randomUUID());
        if (opts.issued) void req.set('X-Offline-Issued', '1');
        return req.send(body);
      },
      patch: (url: string, body: object) =>
        t
          .http()
          .patch(url)
          .set(...auth)
          .send(body),
      del: (url: string) =>
        t
          .http()
          .delete(url)
          .set(...auth),
    };
  };

  const login = async (email: string, native = true): Promise<AuthResponse> => {
    // Its own address: the login limit is per IP.
    const ip = `10.61.${Math.floor(++logins / 250)}.${(logins % 250) + 1}`;
    const req = t.http().post('/auth/login').set('X-Forwarded-For', ip);
    if (native) void req.set('X-Client-Type', 'native');
    return (await req.send({ email, password: 'Password123!' }).expect(200)).body as AuthResponse;
  };

  const member = async (who: RegisteredTenant, role: Role, managerId?: string): Promise<Member> => {
    const email = uniqueEmail(role.toLowerCase());
    const user = await asTenant(who.tenantId, async () =>
      t.prisma.db.user.create({
        data: {
          tenantId: who.tenantId,
          email,
          passwordHash: await argon2.hash('Password123!'),
          fullName: `${role} ${++seq}`,
          role,
          managerId: managerId ?? null,
        },
      }),
    );
    await grantAllWarehouses(t, user.id);
    return { id: user.id, email, auth: await login(email) };
  };

  const settings = async (body: object, who: RegisteredTenant = d) =>
    (await as(who).patch('/tenant/settings', body).expect(200)).body as TenantSettingsResponse;

  const product = async (price = '2400', who = d, c = cat): Promise<Item> => {
    const piece = c.units['PIECE']!.id;
    const carton = c.units['CARTON']!.id;
    const unit = (unitId: string, factorToBase: string, isDefault: boolean) => ({
      unitId,
      factorToBase,
      barcode: null,
      isDefaultSale: isDefault,
      isDefaultPurchase: isDefault,
    });
    const p = (
      await as(who)
        .post('/products', {
          reference: `HL-${Date.now()}-${++seq}`,
          designation: `Article ${seq}`,
          baseUnitId: piece,
          tvaRate: '19',
          units: [unit(piece, '1', false), unit(carton, '24', true)],
          prices: c.levels
            .slice(0, 3)
            .map((l) => ({ unitId: carton, priceLevelId: l.id, priceHt: price })),
        })
        .expect(201)
    ).body as ProductDto;
    await as(who)
      .post('/stock/opening', {
        lines: [{ productId: p.id, unitId: piece, qty: '24000', unitCost: '80' }],
      })
      .expect(201);
    return { id: p.id, carton };
  };

  const client = async (extra: object = {}, who = d): Promise<ClientDto> =>
    (
      await as(who)
        .post('/clients', { code: `HL${++seq}`, name: `Client ${seq}`, ...extra })
        .expect(201)
    ).body as ClientDto;

  const basket = (p: Item, qty: string) => [{ productId: p.id, unitId: p.carton, qty }];

  /** The body a phone freezes: the basket, and the bon as it was priced then. */
  const saleBody = async (
    c: ClientDto,
    lines: object[],
    opts: { at?: Date; paid?: string; by?: Member; from?: Phone } = {},
  ) => {
    const by = opts.by ?? seller;
    const priced = (await as(by).post('/pricing/preview', { clientId: c.id, lines }).expect(200))
      .body as PricingPreviewDto;
    return {
      clientId: c.id,
      lines,
      paidAmount: opts.paid ?? '0',
      offline: {
        ...(opts.from ?? phone).next(opts.at ?? clock.now()),
        expectedTtc: priced.totalTtc,
        assujettiTva: priced.assujettiTva,
        lines: priced.lines.map((l) => ({
          productId: l.productId,
          unitId: l.unitId,
          qty: l.qty,
          factorToBase: l.factorToBase,
          unitPriceHt: l.unitPriceHt,
          discountPct: l.discountPct,
          tvaRate: l.tvaRate,
          isFree: l.isFree,
          promotionId: l.promotion?.id ?? null,
          promotionName: l.promotion?.name ?? null,
          freeOfPosition: l.freeOfPosition,
        })),
      },
    };
  };

  const issued = (url: string, body: object, by: Who = seller) =>
    as(by).post(url, body, { issued: true });

  const db = <T>(fn: () => Promise<T>, who: RegisteredTenant = d) => asTenant(who.tenantId, fn);
  const opOf = (ref: string) =>
    db(() => t.prisma.db.offlineOperation.findFirstOrThrow({ where: { ref } }));
  const flagsOf = async (body: { offline: { ref: string } }) =>
    (await opOf(body.offline.ref)).flags;
  const counts = () =>
    db(async () => ({
      sales: await t.prisma.db.sale.count(),
      payments: await t.prisma.db.payment.count(),
      visits: await t.prisma.db.visit.count(),
      ops: await t.prisma.db.offlineOperation.count(),
      journal: await t.prisma.db.fiscalJournal.count(),
      stock: await t.prisma.db.stockMovement.count(),
      ledger: await t.prisma.db.clientLedgerEntry.count(),
    }));
  const balanceOf = async (c: ClientDto) =>
    ((await as(d).get(`/clients/${c.id}`).expect(200)).body as ClientDto).balance;
  const clean = async () => {
    const { mismatches } = await t.app.get(ReconcileService).run();
    expect(mismatches.filter((m) => m.tenantId === d.tenantId)).toEqual([]);
    const fiscal = await tenantContext.run({ tenantId: d.tenantId }, () =>
      t.app.get(FiscalVerifyService).verify(),
    );
    expect(fiscal.breaks).toEqual([]);
  };

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'Hors Ligne', { activity: Activity.DISTRIBUTEUR });
    other = await registerTenant(t, 'Autre Hors Ligne', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    await withoutGeoCheck(t, other);
    cat = await catalogOf(t, d);
    seller = await member(d, 'SELLER');
  });
  afterAll(() => t.close());
  beforeEach(() => {
    phone = new Phone();
  });
  afterEach(async () => {
    clock.set(null);
    await settings({
      negativeStockMode: 'WARN',
      creditLimitMode: 'WARN',
      assujettiTva: true,
      geoCheckMode: 'OFF',
      geoPositionRequired: false,
    });
  });

  describe('the setting', () => {
    it('is off by default; a company that never switched it on accepts nothing offline', async () => {
      const c = await client();
      const body = { clientId: c.id, amount: '500', offline: phone.next(clock.now()) };
      const before = await counts();
      const res = await issued('/payments', body).expect(403);
      expect(codeOf(res)).toBe('OFFLINE_NOT_ALLOWED');
      expect(await counts()).toEqual(before);
      const me = (await as(seller).get('/auth/me').expect(200)).body as {
        offlineModeEnabled: boolean;
      };
      expect(me.offlineModeEnabled).toBe(false);
    });

    it('once on, tells the app; switched off again, what phones still hold is accepted', async () => {
      expect((await settings({ offlineModeEnabled: true })).offlineModeEnabled).toBe(true);
      expect((await login(seller.email)).user.offlineModeEnabled).toBe(true);
      await settings({ offlineModeEnabled: false });
      const c = await client();
      await issued('/payments', {
        clientId: c.id,
        amount: '500',
        offline: phone.next(clock.now()),
      }).expect(201);
      await settings({ offlineModeEnabled: true });
    });

    it('refuses the web, an office role and a malformed reference', async () => {
      const c = await client();
      const body = () => ({ clientId: c.id, amount: '500', offline: phone.next(clock.now()) });
      const web = { auth: await login(seller.email, false) };
      expect(codeOf(await issued('/payments', body(), web).expect(403))).toBe(
        'OFFLINE_NOT_ALLOWED',
      );
      expect(codeOf(await issued('/payments', body(), d).expect(403))).toBe('OFFLINE_NOT_ALLOWED');
      const bad = body();
      bad.offline.ref = `HL-${phone.prefix}-999999`;
      await issued('/payments', bad).expect(400);
    });
  });

  describe('each operation is saved once', () => {
    let p: Item;
    let c: ClientDto;
    beforeAll(async () => {
      p = await product();
      c = await client();
    });
    const operations: [string, string, () => Promise<{ offline: { ref: string } }>][] = [
      ['sale', '/sales/quick', () => saleBody(c, basket(p, '2'), { paid: '1000' })],
      [
        'versement',
        '/payments',
        () => Promise.resolve({ clientId: c.id, amount: '700', offline: phone.next(clock.now()) }),
      ],
      [
        'visit',
        '/visits',
        () =>
          Promise.resolve({
            clientId: c.id,
            startedAt: clock.now().toISOString(),
            outcome: 'NO_SALE',
            reason: 'CLOSED',
            offline: phone.next(clock.now()),
          }),
      ],
    ];
    const idOf = (body: unknown) =>
      (body as { sale?: SaleDto }).sale?.id ?? (body as { id: string }).id;

    it.each(operations)(
      '%s: replays by key, by ref and at the same time',
      async (_n, url, make) => {
        const body = await make();
        const key = randomUUID();
        const first = await as(seller).post(url, body, { key }).expect(201);
        const after = await counts();
        const op = await opOf(body.offline.ref);
        expect(op).toMatchObject({ refId: idOf(first.body), userId: seller.id, flags: [] });

        // Same key: replayed. Same ref under a new key, issued meanwhile: the same document.
        expect(idOf((await as(seller).post(url, body, { key }).expect(201)).body)).toBe(op.refId);
        expect(idOf((await issued(url, body).expect(201)).body)).toBe(op.refId);
        expect(await counts()).toEqual(after);

        const twice = await make();
        const [a, b] = await Promise.all([
          issued(url, twice).expect(201),
          issued(url, twice).expect(201),
        ]);
        expect(idOf(a.body)).toBe(idOf(b.body));
        expect((await counts()).ops).toBe(after.ops + 1);
        await clean();
      },
    );

    it.each(operations)('%s: a ref with other contents is refused', async (_n, url, make) => {
      const body = await make();
      await issued(url, body).expect(201);
      const before = await counts();
      const res = await issued(url, { ...body, note: 'autre' }).expect(409);
      expect(codeOf(res)).toBe('OFFLINE_REF_REUSED');
      expect(await counts()).toEqual(before);
    });

    it.each(operations)('%s: another company sees and touches nothing', async (_n, url, make) => {
      const body = await make();
      await issued(url, body).expect(201);
      const before = await counts();
      await settings({ offlineModeEnabled: true }, other);
      const stranger = await member(other, 'SELLER');
      // Same ref, but the client is not theirs: refused, and nothing of ours is returned.
      const res = await issued(url, body, stranger);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(await counts()).toEqual(before);
      const list = (await as(other).get('/offline-operations').expect(200))
        .body as OfflineOperationPage;
      expect(list.items).toEqual([]);
    });

    it('a visit points to the sale its phone sent first', async () => {
      const sale = (await issued('/sales/quick', await saleBody(c, basket(p, '1'))).expect(201))
        .body as SaleResultDto;
      const visit = (
        await issued('/visits', {
          clientId: c.id,
          startedAt: clock.now().toISOString(),
          outcome: 'SALE',
          saleId: sale.sale.id,
          offline: phone.next(clock.now()),
        }).expect(201)
      ).body as VisitDto;
      expect(visit.saleId).toBe(sale.sale.id);
    });

    it('is append-only, even for raw SQL', async () => {
      await expect(tamper(t)`UPDATE offline_operations SET flags = '{}'`).rejects.toThrow(
        /append-only/,
      );
      await expect(tamper(t)`DELETE FROM offline_operations`).rejects.toThrow(/append-only/);
    });
  });

  describe('what changed since: refused before the bon, flagged after', () => {
    /** Refused without the header, nothing saved; accepted with it, with exactly these flags. */
    const refusedThenFlagged = async (
      url: string,
      body: { offline: { ref: string } },
      code: string,
      flags: string[],
      by: Who = seller,
    ) => {
      const before = await counts();
      const refused = await as(by).post(url, body);
      expect([refused.status >= 400, codeOf(refused)]).toEqual([true, code]);
      expect(await counts()).toEqual(before);
      const res = await issued(url, body, by).expect(201);
      expect(await flagsOf(body)).toEqual(flags);
      await clean();
      return res.body as unknown;
    };

    it('truck stock too low in BLOCK: STOCK', async () => {
      await settings({ negativeStockMode: 'BLOCK' });
      const p = await product();
      const body = await saleBody(await client(), basket(p, '1001'));
      await refusedThenFlagged('/sales/quick', body, 'STOCK_INSUFFICIENT', ['STOCK']);
    });

    it('over the plafond in BLOCK: CREDIT, and no manager override is written', async () => {
      await settings({ creditLimitMode: 'BLOCK' });
      const p = await product();
      const c = await client({ creditLimit: '1000' });
      const body = await saleBody(c, basket(p, '1'));
      const { sale } = (await refusedThenFlagged('/sales/quick', body, 'CREDIT_LIMIT_EXCEEDED', [
        'CREDIT',
      ])) as SaleResultDto;
      expect(sale.creditOverride).toBe(false);
      expect(await balanceOf(c)).toBe('2856.00');
    });

    it('a changed price keeps the bon and stores the list price of today: PRICE', async () => {
      const p = await product('2400');
      const c = await client();
      const body = await saleBody(c, basket(p, '2'));
      await tamper(t)`UPDATE product_prices SET "priceHt" = 3000 WHERE "productUnitId" IN
        (SELECT id FROM product_units WHERE "productId" = ${p.id}::uuid)`;
      const { sale } = (await refusedThenFlagged('/sales/quick', body, 'OFFLINE_PRICE_CHANGED', [
        'PRICE',
      ])) as SaleResultDto;
      expect(sale.totalTtc).toBe(body.offline.expectedTtc);
      expect(sale.lines[0]).toMatchObject({ unitPriceHt: '2400.00', listPriceHt: '3000.00' });
      expect(await balanceOf(c)).toBe(body.offline.expectedTtc);
    });

    it('a changed TVA rate or regime keeps the bon: PRICE', async () => {
      const p = await product();
      const rate = await saleBody(await client(), basket(p, '1'));
      const regime = await saleBody(await client(), basket(p, '1'));
      await tamper(t)`UPDATE products SET "tvaRate" = 9 WHERE id = ${p.id}::uuid`;
      const a = (await refusedThenFlagged('/sales/quick', rate, 'OFFLINE_PRICE_CHANGED', [
        'PRICE',
      ])) as SaleResultDto;
      expect(a.sale.lines[0]!.tvaRate).toBe('19.00');
      await tamper(t)`UPDATE products SET "tvaRate" = 19 WHERE id = ${p.id}::uuid`;
      await settings({ assujettiTva: false });
      const b = (await refusedThenFlagged('/sales/quick', regime, 'OFFLINE_PRICE_CHANGED', [
        'PRICE',
      ])) as SaleResultDto;
      expect(b.sale).toMatchObject({ assujettiTva: true, totalTtc: '2856.00' });
    });

    it('a promotion stopped since keeps its free units on the bon: PRICE', async () => {
      const p = await product();
      const day = new Date(Date.now() + 3600_000).toISOString().slice(0, 10);
      const promo = (
        await as(d)
          .post('/promotions', {
            name: '10+1',
            type: 'FREE_UNITS',
            validFrom: day,
            validTo: day,
            buyProductId: p.id,
            buyUnitId: p.carton,
            buyQty: '10',
            freeUnitId: p.carton,
            freeQty: '1',
          })
          .expect(201)
      ).body as { id: string };
      const live = await saleBody(await client(), basket(p, '10'));
      const kept = await saleBody(await client(), basket(p, '10'));
      expect(live.offline.lines).toHaveLength(2);
      await as(seller).post('/sales/quick', live).expect(201);
      expect(await flagsOf(live)).toEqual([]);
      await tamper(t)`UPDATE promotions SET active = false WHERE id = ${promo.id}::uuid`;
      const { sale } = (await refusedThenFlagged('/sales/quick', kept, 'OFFLINE_PRICE_CHANGED', [
        'PRICE',
      ])) as SaleResultDto;
      expect(sale.lines[1]).toMatchObject({
        isFree: true,
        qty: '1.000',
        freeOfPosition: 1,
        promotion: { id: promo.id },
      });
      const left = await db(() =>
        t.prisma.db.stockMovement.aggregate({ where: { refId: sale.id }, _sum: { qtyBase: true } }),
      );
      expect(left._sum.qtyBase?.toString()).toBe('-264');
    });

    it('a remise above his right: DISCOUNT', async () => {
      const p = await product();
      const body = await saleBody(await client(), [
        { productId: p.id, unitId: p.carton, qty: '1', discountPct: '10' },
      ]);
      const { sale } = (await refusedThenFlagged('/sales/quick', body, 'PRICE_OVERRIDE_FORBIDDEN', [
        'DISCOUNT',
      ])) as SaleResultDto;
      expect(sale.lines[0]!.discountPct).toBe('10.00');
    });

    it('a total that is not the total of its own lines is refused, issued or not', async () => {
      const p = await product();
      const body = await saleBody(await client(), basket(p, '1'));
      body.offline.expectedTtc = '2856.01';
      const before = await counts();
      for (const opts of [{}, { issued: true }]) {
        const res = await as(seller).post('/sales/quick', body, opts).expect(422);
        expect(codeOf(res)).toBe('OFFLINE_TOTAL_MISMATCH');
      }
      const lines = await saleBody(await client(), basket(p, '1'));
      lines.lines = basket(p, '2');
      expect(codeOf(await issued('/sales/quick', lines).expect(400))).toBe('VALIDATION_FAILED');
      // A promotion of another company is unknown here.
      const foreign = await saleBody(await client(), basket(p, '1'));
      foreign.offline.lines[0]!.promotionId = randomUUID();
      expect(codeOf(await issued('/sales/quick', foreign).expect(400))).toBe('VALIDATION_FAILED');
      expect(await counts()).toEqual(before);
    });

    it('client and product archived since: ARCHIVED, for the three operations', async () => {
      const p = await product();
      const c = await client();
      const byProduct = await saleBody(await client(), basket(p, '1'));
      const byClient = await saleBody(c, basket(await product(), '1'));
      await tamper(t)`UPDATE products SET "deletedAt" = now() WHERE id = ${p.id}::uuid`;
      await tamper(t)`UPDATE clients SET "deletedAt" = now() WHERE id = ${c.id}::uuid`;
      const sold = (await refusedThenFlagged('/sales/quick', byProduct, 'PRODUCT_ARCHIVED', [
        'ARCHIVED',
      ])) as SaleResultDto;
      expect(sold.sale.totalTtc).toBe('2856.00');
      await refusedThenFlagged('/sales/quick', byClient, 'VALIDATION_FAILED', ['ARCHIVED']);
      const pay = { clientId: c.id, amount: '100', offline: phone.next(clock.now()) };
      await refusedThenFlagged('/payments', pay, 'VALIDATION_FAILED', ['ARCHIVED']);
      const visit = {
        clientId: c.id,
        startedAt: clock.now().toISOString(),
        outcome: 'NO_SALE',
        reason: 'CLOSED',
        offline: phone.next(clock.now()),
      };
      await refusedThenFlagged('/visits', visit, 'NOT_FOUND', ['ARCHIVED']);
    });

    it('position missing, too far or without a note: GEO, and the check is written', async () => {
      const c = await client();
      await as(d).patch(`/clients/${c.id}/location`, SHOP).expect(200);
      const at = (p: object) => ({
        ...p,
        accuracyM: 15,
        isMocked: false,
        capturedAt: clock.now().toISOString(),
      });
      const visit = (geo?: object) => ({
        clientId: c.id,
        startedAt: clock.now().toISOString(),
        outcome: 'NO_SALE',
        reason: 'CLOSED',
        ...(geo ? { geo } : {}),
        offline: phone.next(clock.now()),
      });
      await settings({ geoCheckMode: 'FLAG' });
      await refusedThenFlagged('/visits', visit(at(FAR)), 'GEO_NOTE_REQUIRED', ['GEO']);
      await settings({ geoPositionRequired: true });
      const pay = { clientId: c.id, amount: '100', offline: phone.next(clock.now()) };
      const paid = (await refusedThenFlagged('/payments', pay, 'GEO_POSITION_REQUIRED', [
        'GEO',
      ])) as { geoCheck: { status: string } };
      expect(paid.geoCheck.status).toBe('NO_SIGNAL');
      await settings({ geoCheckMode: 'BLOCK' });
      const far = visit(at(FAR));
      const seen = (await refusedThenFlagged('/visits', far, 'GEO_TOO_FAR', ['GEO'])) as VisitDto;
      expect(seen.geoCheck!.status).toBe('FAR');
      const sale = await saleBody(c, basket(await product(), '1'));
      const sold = { ...sale, geo: at(FAR) };
      await refusedThenFlagged('/sales/quick', sold, 'GEO_TOO_FAR', ['GEO']);
      const ok = visit(at(SHOP));
      await issued('/visits', ok).expect(201);
      expect(await flagsOf(ok)).toEqual([]);
    });

    it('an unknown client, or credit without a client, is refused even when issued', async () => {
      const lost = { clientId: randomUUID(), amount: '100', offline: phone.next(clock.now()) };
      expect(codeOf(await issued('/payments', lost).expect(400))).toBe('VALIDATION_FAILED');
      const c = await client();
      const comptoir = await saleBody(c, basket(await product(), '1'));
      const credit = await issued('/sales/quick', { ...comptoir, clientId: null }).expect(400);
      expect(codeOf(credit)).toBe('CLIENT_REQUIRED_FOR_CREDIT');
    });

    it('a suspended company: the operation is refused, its report is stored', async () => {
      const who = await registerTenant(t, 'Suspendue', {
        activity: Activity.DISTRIBUTEUR,
        trial: true,
      });
      await settings({ offlineModeEnabled: true }, who);
      const c = await client({}, who);
      const by = await member(who, 'SELLER');
      clock.set(new Date(Date.now() + 38 * 86_400_000));
      const body = { clientId: c.id, amount: '100', offline: phone.next(clock.now()) };
      expect(codeOf(await issued('/payments', body, by).expect(403))).toBe(
        'SUBSCRIPTION_SUSPENDED',
      );
      await as(by)
        .post('/offline-operations/rejected', {
          ...body.offline,
          kind: 'PAYMENT',
          code: 'SUBSCRIPTION_SUSPENDED',
          message: 'Suspended',
          body,
        })
        .expect(201);
    });

    it('goods leave the truck he drove then, not the one he drives now', async () => {
      const driver = await member(d, 'SELLER');
      const truck = async () =>
        (
          await as(d)
            .post('/warehouses', { name: `Camion ${++seq}`, type: 'VEHICLE' })
            .expect(201)
        ).body as WarehouseDto;
      const [a, b] = [await truck(), await truck()];
      const p = await product();
      const c = await client();
      await as(d).post(`/warehouses/${a.id}/driver`, { userId: driver.id }).expect(200);
      const body = await saleBody(c, basket(p, '1'), { by: driver, at: clock.now() });
      await new Promise((r) => setTimeout(r, 20));
      await as(d).post(`/warehouses/${a.id}/driver`, { userId: null }).expect(200);
      await as(d).post(`/warehouses/${b.id}/driver`, { userId: driver.id }).expect(200);
      const res = (await issued('/sales/quick', body, driver).expect(201)).body as SaleResultDto;
      expect(res.sale.warehouse?.id).toBe(a.id);
      await clean();
    });
  });

  describe('dates', () => {
    let p: Item;
    let c: ClientDto;
    beforeAll(async () => {
      p = await product();
      c = await client();
    });
    const sold = async (now: string, captured: string) => {
      clock.set(new Date(now));
      const body = await saleBody(c, basket(p, '1'), { at: new Date(captured) });
      const { sale } = (await issued('/sales/quick', body).expect(201)).body as SaleResultDto;
      const op = await opOf(body.offline.ref);
      return { sale, op };
    };
    const thisYear = new Date().getUTCFullYear();

    it('today, by the Algiers day', async () => {
      // 23:30 UTC the day before is 00:30 in Algiers.
      const { sale, op } = await sold(`${thisYear}-06-10T09:00:00Z`, `${thisYear}-06-09T23:30:00Z`);
      expect([sale.documentDate, sale.backdateReason, op.flags]).toEqual([
        `${thisYear}-06-10`,
        null,
        [],
      ]);
    });

    it('yesterday, with the automatic reason and no flag', async () => {
      const { sale, op } = await sold(`${thisYear}-06-11T07:00:00Z`, `${thisYear}-06-10T16:05:00Z`);
      expect([sale.documentDate, sale.backdateReason, op.flags]).toEqual([
        `${thisYear}-06-10`,
        `Saisie hors ligne le 10/06/${thisYear} à 17:05`,
        [],
      ]);
    });

    it('two days ago: dated today, LATE, and the BL says when it was made', async () => {
      const { sale, op } = await sold(`${thisYear}-06-13T07:00:00Z`, `${thisYear}-06-11T16:05:00Z`);
      expect([sale.documentDate, sale.backdateReason, op.flags]).toEqual([
        `${thisYear}-06-13`,
        null,
        ['LATE'],
      ]);
      expect(sale.note).toBe(`Vente hors ligne du 11/06/${thisYear} à 17:05`);
    });

    it('31 December to 1 January: dated today, LATE, numbered in the new year', async () => {
      const { sale, op } = await sold(
        `${thisYear + 1}-01-01T08:00:00Z`,
        `${thisYear}-12-31T15:00:00Z`,
      );
      expect([sale.documentDate, op.flags]).toEqual([`${thisYear + 1}-01-01`, ['LATE']]);
      expect(sale.number).toMatch(new RegExp(`^BL-${thisYear + 1}-`));
    });

    it('a clock ahead: the time of the server, CLOCK; five minutes is not ahead', async () => {
      const now = `${thisYear}-06-15T09:00:00Z`;
      const ahead = await sold(now, `${thisYear}-06-17T09:00:00Z`);
      expect([ahead.sale.documentDate, ahead.op.flags]).toEqual([`${thisYear}-06-15`, ['CLOCK']]);
      expect(ahead.op.capturedAt).toEqual(new Date(now));
      const slight = await sold(now, `${thisYear}-06-15T09:04:00Z`);
      expect(slight.op.flags).toEqual([]);
    });

    it('a versement keeps the date of the server and says when it was collected', async () => {
      clock.set(new Date(`${thisYear}-06-20T08:00:00Z`));
      const body = {
        clientId: c.id,
        amount: '250',
        note: 'Chez lui',
        offline: phone.next(new Date(`${thisYear}-06-19T15:30:00Z`)),
      };
      const pay = (await issued('/payments', body).expect(201)).body as PaymentDto;
      expect(pay.note).toBe(`Chez lui - Encaissé hors ligne le 19/06/${thisYear} à 16:30`);
    });
  });

  describe('the office', () => {
    it('sees flags, refusals and missing numbers in its own scope', async () => {
      const lead = await member(d, 'SUPERVISOR');
      const mine = await member(d, 'SELLER', lead.id);
      const c = await client({ assignedSellerId: mine.id });
      const pay = () => ({ clientId: c.id, amount: '10', offline: phone.next(clock.now()) });
      const first = pay();
      await issued('/payments', first, mine).expect(201);
      const skipped = pay();
      const refused = pay();
      const report = {
        ...refused.offline,
        kind: 'PAYMENT',
        code: 'NOT_FOUND',
        message: 'Client not found',
        body: refused,
      };
      const before = await counts();
      await as(mine).post('/offline-operations/rejected', report).expect(201);
      await as(mine).post('/offline-operations/rejected', report).expect(201);
      expect(await counts()).toEqual(before);

      const page = async (who: Who, query = '') =>
        (await as(who).get(`/offline-operations${query}`).expect(200)).body as OfflineOperationPage;
      const team = await page(lead);
      expect(team.items.map((i) => i.ref)).toEqual([first.offline.ref]);
      expect(team.rejected).toMatchObject([
        { ref: refused.offline.ref, code: 'NOT_FOUND', user: { id: mine.id } },
      ]);
      expect(team.missing.map((m) => m.ref)).toEqual([skipped.offline.ref]);
      expect((await page(lead, '?toCheck=true')).items).toEqual([]);
      expect((await page(seller)).items.every((i) => i.user.id === seller.id)).toBe(true);
      expect((await page(d, `?userId=${mine.id}`)).items).toHaveLength(1);

      // The hole and the refusal close when the operations arrive.
      await issued('/payments', skipped, mine).expect(201);
      await issued('/payments', refused, mine).expect(201);
      const later = await page(lead);
      expect([later.rejected, later.missing]).toEqual([[], []]);
    });
  });

  it('3 phones sending 50 sales at once: one BL each, numbers without a gap', async () => {
    const p = await product();
    const people = [seller, await member(d, 'SELLER'), await member(d, 'SELLER')];
    const phones = people.map(() => new Phone());
    const c = await client();
    const bodies: { by: Member; body: Awaited<ReturnType<typeof saleBody>> }[] = [];
    for (let i = 0; i < 50; i++) {
      const by = people[i % 3]!;
      bodies.push({ by, body: await saleBody(c, basket(p, '1'), { by, from: phones[i % 3]! }) });
    }
    const queues = people.map((by) => bodies.filter((b) => b.by === by));
    await Promise.all(
      queues.map(async (q) => {
        for (const { by, body } of q) await issued('/sales/quick', body, by).expect(201);
      }),
    );
    const numbers = await db(async () =>
      (
        await t.prisma.db.offlineOperation.findMany({
          where: { deviceId: { in: phones.map((f) => f.deviceId) } },
        })
      ).map((o) => Number(o.refNumber!.slice(-6))),
    );
    expect(new Set(numbers).size).toBe(50);
    expect(Math.max(...numbers) - Math.min(...numbers)).toBe(49);
    expect(await balanceOf(c)).toBe('142800.00');
    await clean();
    // 50 baskets priced, sold and checked: more than the default 5 s on a busy machine.
  }, 60_000);
});
