import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as argon2 from 'argon2';
import {
  Activity,
  type AdminAuditPage,
  type AdminAuthResponse,
  type AdminOverview,
  type AdminTenantDetail,
  type AdminTenantRow,
  type AdminTenantUsage,
  computeYearlyPrice,
  DEFAULT_PACKAGE_GRID,
  EDITIONS,
  ErrorCode,
  type ImpersonationResponse,
  type PackagePriceDto,
  seatsUsed,
  type SubscriptionPreview,
  type SubscriptionSummary,
  toMoneyString,
} from '@erp/shared';
import pg from 'pg';
import { newTotpSecret, totp } from '../src/admin/totp';
import { tenantContext } from '../src/common/tenant-context';
import {
  bearer,
  createTestApp,
  registerTenant,
  type RegisteredTenant,
  tamper,
  type TestApp,
} from './helpers';
import { loadTestEnv } from './load-test-env';

const PASSWORD = 'Admin-Password-1!';
const API_DIR = path.join(__dirname, '..');
type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

/** Independent QA of phase 38: money, frozen prices, access, preview, data step. */
describe('qa phase 38: super-admin side', () => {
  let t: TestApp;
  let db: pg.Client;
  let admin: AdminAuthResponse;
  let seq = 0;

  const loginAdmin = async () => {
    const email = `admin-${randomUUID().slice(0, 8)}@platform.dz`;
    const secret = newTotpSecret();
    const passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
    await tenantContext.runAsSystem(() =>
      t.prisma.db.platformAdmin.create({
        data: { email, fullName: 'QA Admin', passwordHash, totpSecret: secret },
      }),
    );
    const res = await t
      .http()
      .post('/admin/auth/login')
      .set('X-Forwarded-For', `10.38.0.${++seq}`)
      .send({ email, password: PASSWORD, code: totp(secret) })
      .expect(200);
    return res.body as AdminAuthResponse;
  };

  const request = (token: string | null, method: Method, url: string, body?: object) => {
    const req = t.http()[method](url);
    if (token) req.set(...bearer(token));
    if (method === 'post') req.set('Idempotency-Key', randomUUID());
    return body ? req.send(body) : req;
  };
  const adminGet = async <T>(url: string) =>
    (await request(admin.accessToken, 'get', url).expect(200)).body as T;
  const patch = (id: string, body: object) =>
    request(admin.accessToken, 'patch', `/admin/tenants/${id}/subscription`, body);
  const set = async (id: string, body: object) =>
    (await patch(id, body).expect(200)).body as SubscriptionSummary;
  const pay = (id: string, amount = '40000') =>
    request(admin.accessToken, 'post', `/admin/tenants/${id}/payments`, {
      amount,
      method: 'VIREMENT',
      months: 12,
    }).expect(201);
  const setGrid = async (edition: string, change: object) =>
    (
      await request(admin.accessToken, 'patch', `/admin/package-prices/${edition}`, {
        ...DEFAULT_PACKAGE_GRID,
        ...change,
      }).expect(200)
    ).body as PackagePriceDto;

  const owner = (who: RegisteredTenant, method: Method, url: string, body?: object) =>
    request(who.auth.accessToken, method, url, body);
  const summary = async (who: RegisteredTenant) =>
    (await owner(who, 'get', '/tenant/subscription').expect(200)).body as SubscriptionSummary;

  const company = (name = 'QA') =>
    registerTenant(t, `${name} ${randomUUID().slice(0, 8)}`, {
      trial: true,
      activity: Activity.DISTRIBUTEUR,
    });
  const paying = async (name = 'QA payante') => {
    const who = await company(name);
    await pay(who.tenantId);
    return who;
  };

  const resetGrids = async () => {
    for (const edition of EDITIONS) await setGrid(edition, {});
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await loginAdmin();
    db = new pg.Client({ connectionString: loadTestEnv().owner });
    await db.connect();
    await resetGrids();
  });
  afterEach(resetGrids);
  afterAll(async () => {
    await db.end();
    await t.close();
  });

  describe('money', () => {
    const DECIMALS = {
      baseYearlyPrice: '40000.07',
      vehicleYearlyPrice: '18000.50',
      extraOfficeUserYearlyPrice: '5000.01',
      extraWarehouseYearlyPrice: '20000.99',
    };

    it('999 of each at decimal prices is exact to the centime', async () => {
      await setGrid('DISTRIBUTION', DECIMALS);
      const who = await paying();
      const res = await set(who.tenantId, { vehicles: 999, officeUsers: 999, warehouses: 999 });
      // 40000.07 + 999 x 18000.50 + 996 x 5000.01 + 998 x 20000.99
      expect(res.priceBreakdown).toEqual({
        base: '40000.07',
        vehicles: '17982499.50',
        officeUsers: '4980009.96',
        warehouses: '19960988.02',
        total: '42963497.55',
      });
      expect(res.yearlyPrice).toBe('42963497.55');
      expect(res.monthlyEquivalent).toBe('3580291.46');
    });

    it('the largest grid price with 999 of each is stored, not overflowed', async () => {
      const max = '99999999.99';
      await setGrid('DISTRIBUTION', {
        baseYearlyPrice: max,
        vehicleYearlyPrice: max,
        extraOfficeUserYearlyPrice: max,
        extraWarehouseYearlyPrice: max,
      });
      const who = await paying();
      const res = await set(who.tenantId, { vehicles: 999, officeUsers: 999, warehouses: 999 });
      // (1 + 999 + 996 + 998) x 99 999 999.99
      expect(res.yearlyPrice).toBe('299399999970.06');
    });

    it('MRR is the sum of the yearly prices divided by 12, rounded once', async () => {
      for (let i = 0; i < 7; i++) {
        const who = await paying('MRR');
        await set(who.tenantId, { customYearlyPrice: '100000.05' });
      }
      const overview = await adminGet<AdminOverview>('/admin/overview');
      const { rows } = await db.query<{ arr: string; mrr: string }>(
        `SELECT sum("yearlyPrice")::numeric(20,2)::text AS arr,
                round(sum("yearlyPrice") / 12, 2)::text AS mrr
         FROM subscriptions
         WHERE status = 'ACTIVE' AND NOT "isFree" AND "currentPeriodEnd" > now()`,
      );
      expect(overview.arr.value).toBe(rows[0]!.arr);
      expect(overview.mrr.value).toBe(rows[0]!.mrr);
    });
  });

  describe('frozen price', () => {
    const views = async (who: RegisteredTenant) => {
      const detail = await adminGet<AdminTenantDetail>(`/admin/tenants/${who.tenantId}`);
      const rows = await adminGet<AdminTenantRow[]>('/admin/tenants');
      return {
        summary: (await summary(who)).yearlyPrice,
        detail: detail.yearlyPrice,
        list: rows.find((r) => r.id === who.tenantId)!.yearlyPrice,
      };
    };

    it('a grid change moves no price on any page, computed or negotiated', async () => {
      const computed = await paying();
      await set(computed.tenantId, { vehicles: 4 });
      const custom = await paying();
      await set(custom.tenantId, { customYearlyPrice: '99000' });
      const before = [await views(computed), await views(custom)];
      const arr = (await adminGet<AdminOverview>('/admin/overview')).arr.value;

      for (const edition of EDITIONS) {
        await setGrid(edition, { baseYearlyPrice: '90000', vehicleYearlyPrice: '30000' });
      }
      expect([await views(computed), await views(custom)]).toEqual(before);
      expect((await adminGet<AdminOverview>('/admin/overview')).arr.value).toBe(arr);
    });

    it('a negotiated price survives quantities, edition, payment and is never recomputed', async () => {
      const who = await paying();
      await set(who.tenantId, { customYearlyPrice: '99000' });
      await setGrid('DISTRIBUTION', { baseYearlyPrice: '90000', includedOfficeUsers: 5 });
      await set(who.tenantId, { vehicles: 3, officeUsers: 6 });
      await set(who.tenantId, { edition: 'ENTREPRISE' });
      await pay(who.tenantId, '99000');
      const url = `/admin/tenants/${who.tenantId}/subscription/reprice`;
      await request(admin.accessToken, 'post', url).expect(400);
      await request(admin.accessToken, 'post', `${url}/preview`).expect(400);
      expect(await summary(who)).toMatchObject({ yearlyPrice: '99000.00', priceIsCustom: true });
    });
  });

  describe('a payment and the frozen price', () => {
    it('renewing does not move a paying company to a new grid', async () => {
      const who = await paying();
      await set(who.tenantId, { vehicles: 4 });
      expect((await summary(who)).yearlyPrice).toBe('132000.00');
      await setGrid('DISTRIBUTION', { includedOfficeUsers: 5, vehicleYearlyPrice: '30000' });
      await pay(who.tenantId, '132000');
      expect((await summary(who)).yearlyPrice).toBe('132000.00');
    });

    it('a company that pays has a price, also when the base includes one user', async () => {
      await setGrid('DISTRIBUTION', { includedOfficeUsers: 1 });
      const who = await company();
      await pay(who.tenantId);
      const res = await summary(who);
      expect(res.status).toBe('ACTIVE');
      expect(res.yearlyPrice).not.toBe('0.00');
    });
  });

  describe('review fixes', () => {
    const patchUrl = (id: string) => `/admin/tenants/${id}/subscription`;
    const mrr = async () => (await adminGet<AdminOverview>('/admin/overview')).mrr.value;

    it('a renewal keeps the quantities of a paying company under a larger base', async () => {
      const who = await paying();
      const before = (await summary(who)).quantities;
      await setGrid('DISTRIBUTION', { includedWarehouses: 5, includedOfficeUsers: 8 });
      await pay(who.tenantId);
      const after = await summary(who);
      expect(after.quantities.warehouses.limit).toBe(before.warehouses.limit);
      expect(after.quantities.seats.limit).toBe(before.seats.limit);
    });

    it('a never priced trial that pays gets a price and counts in MRR', async () => {
      await setGrid('DISTRIBUTION', { includedOfficeUsers: 1 });
      const who = await company();
      const before = await mrr();
      await pay(who.tenantId);
      const price = (await summary(who)).yearlyPrice;
      expect(Number(price)).toBeGreaterThan(0);
      expect(await mrr()).not.toBe(before);
    });

    it('refuses to store another price than the previewed one', async () => {
      const who = await paying();
      const preview = (
        await request(admin.accessToken, 'post', `${patchUrl(who.tenantId)}/preview`, {
          vehicles: 2,
        }).expect(200)
      ).body as SubscriptionPreview;
      const expected = preview.price.after.yearlyPrice;
      const stored = await summary(who);
      await setGrid('DISTRIBUTION', { vehicleYearlyPrice: '30000' });

      const res = await patch(who.tenantId, {
        vehicles: 2,
        expectedYearlyPrice: expected,
      }).expect(409);
      expect(res.body).toMatchObject({
        code: ErrorCode.CONFLICT,
        details: { expected, actual: '120000.00' },
      });
      expect(await summary(who)).toEqual(stored);
      await set(who.tenantId, { vehicles: 2, expectedYearlyPrice: '120000.00' });

      const reprice = `${patchUrl(who.tenantId)}/reprice`;
      await setGrid('DISTRIBUTION', { vehicleYearlyPrice: '31000' });
      await request(admin.accessToken, 'post', reprice, {
        expectedYearlyPrice: '120000.00',
      }).expect(409);
      expect((await summary(who)).yearlyPrice).toBe('120000.00');
      await request(admin.accessToken, 'post', reprice, {
        expectedYearlyPrice: '122000.00',
      }).expect(200);
      // A guard is not a change on its own.
      await patch(who.tenantId, { expectedYearlyPrice: '122000.00' }).expect(400);
    });

    it('saves a note or modules of a company below a raised base', async () => {
      const who = await paying();
      await setGrid('DISTRIBUTION', { includedOfficeUsers: 8 });
      await set(who.tenantId, { adminNote: 'note' });
      await set(who.tenantId, { featureGrants: ['IMPORT_COSTS'] });
    });

    it('two reactivations of the same truck at once both succeed', async () => {
      const who = await paying();
      await set(who.tenantId, { vehicles: 1 });
      const truck = (
        await owner(who, 'post', '/warehouses', { name: 'Camion', type: 'VEHICLE' }).expect(201)
      ).body as { id: string };
      for (let i = 0; i < 5; i++) {
        await owner(who, 'patch', `/warehouses/${truck.id}`, { active: false }).expect(200);
        const results = await Promise.all(
          [1, 2].map(() => owner(who, 'patch', `/warehouses/${truck.id}`, { active: true })),
        );
        expect(results.map((r) => r.status)).toEqual([200, 200]);
      }
    });

    it('audits the previous value of the AI key switch', async () => {
      const who = await company();
      for (const allowed of [true, false]) {
        await request(admin.accessToken, 'patch', `/admin/tenants/${who.tenantId}/ai-key`, {
          allowed,
        }).expect(204);
      }
      const { rows } = await db.query<{ detail: unknown }>(
        `SELECT detail FROM platform_audit_logs
         WHERE "tenantId" = $1::uuid AND action = 'AI_TENANT_KEY_ALLOWED' ORDER BY "createdAt"`,
        [who.tenantId],
      );
      expect(rows.map((r) => r.detail)).toEqual([
        { before: false, allowed: true },
        { before: true, allowed: false },
      ]);
    });

    // contract.sql (a later release) drops these columns while this one may still run.
    it('never selects a column of plans that the contract step drops', async () => {
      const statements: string[] = [];
      // eslint-disable-next-line @typescript-eslint/unbound-method -- applied to its client below
      const original = pg.Client.prototype.query;
      const spy = jest.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
        this: pg.Client,
        ...args: unknown[]
      ) {
        const [q] = args as [string | { text: string }];
        statements.push(typeof q === 'string' ? q : q.text);
        return (original as (...a: unknown[]) => never).apply(this, args);
      });
      try {
        const who = await company();
        await summary(who);
        await owner(who, 'post', '/warehouses', { name: 'Dépôt 2', type: 'SECONDARY' });
        await set(who.tenantId, { vehicles: 1 });
        await pay(who.tenantId);
        await tamper(t)`DELETE FROM subscriptions WHERE "tenantId" = ${who.tenantId}::uuid`;
        await summary(who);
        await set(who.tenantId, { vehicles: 1 });
      } finally {
        spy.mockRestore();
      }
      const plans = statements.filter((s) => /"public"\."plans"/.test(s));
      expect(plans.length).toBeGreaterThan(0);
      expect(
        plans.filter((s) => /"max[A-Z]|aiQuestionsPerMonth"/.test(s) && !/package_prices/.test(s)),
      ).toEqual([]);
    });
  });

  describe('access', () => {
    const adminRoutes = (tenantId: string): [Method, string, object?][] => [
      ['get', '/admin/package-prices'],
      ['patch', '/admin/package-prices/DISTRIBUTION', DEFAULT_PACKAGE_GRID],
      ['get', '/admin/overview'],
      ['get', '/admin/features'],
      ['get', '/admin/tenants'],
      ['get', `/admin/tenants/${tenantId}`],
      ['patch', `/admin/tenants/${tenantId}/subscription`, { isFree: true }],
      ['post', `/admin/tenants/${tenantId}/subscription/preview`, { isFree: true }],
      ['post', `/admin/tenants/${tenantId}/subscription/reprice`, {}],
      ['post', `/admin/tenants/${tenantId}/subscription/reprice/preview`, {}],
      [
        'post',
        `/admin/tenants/${tenantId}/payments`,
        { amount: '1', method: 'VIREMENT', months: 1 },
      ],
      ['get', `/admin/tenants/${tenantId}/usage`],
      ['get', `/admin/tenants/${tenantId}/audit`],
    ];

    it('refuses an impersonation token and a revoked session on every offer route', async () => {
      const who = await paying();
      const imp = (
        await request(
          admin.accessToken,
          'post',
          `/admin/tenants/${who.tenantId}/impersonate`,
        ).expect(200)
      ).body as ImpersonationResponse;
      const gone = await loginAdmin();
      await request(gone.accessToken, 'post', '/admin/auth/logout').expect(204);
      const before = await summary(who);
      for (const [method, url, body] of adminRoutes(who.tenantId)) {
        for (const [token, code] of [
          [imp.accessToken, ErrorCode.INVALID_TOKEN],
          [gone.accessToken, ErrorCode.SESSION_REVOKED],
        ] as const) {
          const res = await request(token, method, url, body);
          expect({ url, status: res.status, code: (res.body as { code?: string }).code }).toEqual({
            url,
            status: 401,
            code,
          });
        }
      }
      expect(await summary(who)).toEqual(before);
    });

    it('never puts the private note in any tenant answer', async () => {
      const NOTE = `secret-note-${randomUUID()}`;
      const who = await paying();
      await set(who.tenantId, { adminNote: NOTE });
      await set(who.tenantId, { vehicles: 1 });
      await pay(who.tenantId);
      await request(
        admin.accessToken,
        'post',
        `/admin/tenants/${who.tenantId}/subscription/reprice`,
      ).expect(200);
      const imp = (
        await request(
          admin.accessToken,
          'post',
          `/admin/tenants/${who.tenantId}/impersonate`,
        ).expect(200)
      ).body as ImpersonationResponse;

      // Every GET of the API without a path parameter, as the owner and as support.
      const express = t.app.getHttpAdapter().getInstance() as {
        router: { stack: { route?: { path: string; methods: Record<string, boolean> } }[] };
      };
      const gets = express.router.stack
        .flatMap((l) => (l.route?.methods['get'] ? [l.route.path] : []))
        .filter((p) => !p.includes(':') && !p.includes('*') && !p.startsWith('/admin'));
      expect(gets).toEqual(expect.arrayContaining(['/tenant/subscription', '/audit-logs']));
      let answered = 0;
      for (const url of [...gets, '/audit-logs?limit=100']) {
        for (const token of [who.auth.accessToken, imp.accessToken]) {
          const res = await request(token, 'get', url);
          if (res.status === 200) answered += 1;
          const text = res.text ?? '';
          expect({ url, leaked: text.includes(NOTE) || text.includes('"adminNote"') }).toEqual({
            url,
            leaked: false,
          });
        }
      }
      expect(answered).toBeGreaterThan(40);
    }, 120_000);

    it('usage and history of a company never hold another one', async () => {
      const a = await paying('A');
      const b = await paying('B');
      await set(b.tenantId, { vehicles: 2, adminNote: 'only B' });
      await owner(b, 'post', '/warehouses', { name: 'Camion B', type: 'VEHICLE' }).expect(201);

      const usage = await adminGet<AdminTenantUsage>(`/admin/tenants/${a.tenantId}/usage`);
      expect(usage.quantities.vehicles).toEqual({ used: 0, limit: 0 });
      const history = await adminGet<AdminAuditPage>(`/admin/tenants/${a.tenantId}/audit`);
      expect(history.items.map((i) => i.action)).toEqual(['SUBSCRIPTION_PAYMENT_RECORDED']);
      expect(JSON.stringify(history)).not.toContain(b.tenantId);
      expect(JSON.stringify(history)).not.toContain('only B');

      const bRows = await adminGet<AdminAuditPage>(`/admin/tenants/${b.tenantId}/audit`);
      await request(
        admin.accessToken,
        'get',
        `/admin/tenants/${a.tenantId}/audit?cursor=${bRows.items[0]!.id}`,
      ).expect(400);
    });
  });

  describe('preview', () => {
    const snapshot = async (tenantId: string) => {
      const one = async (sql: string) =>
        (await db.query<Record<string, unknown>>(sql, [tenantId])).rows;
      return {
        subscription: await one(`SELECT * FROM subscriptions WHERE "tenantId" = $1::uuid`),
        tenant: await one(`SELECT * FROM tenants WHERE id = $1::uuid`),
        platform: await one(`SELECT count(*) FROM platform_audit_logs WHERE "tenantId" = $1::uuid`),
        journal: await one(`SELECT count(*) FROM audit_logs WHERE "tenantId" = $1::uuid`),
        payments: await one(
          `SELECT count(*) FROM subscription_payments WHERE "tenantId" = $1::uuid`,
        ),
        grids: (await db.query(`SELECT * FROM package_prices ORDER BY edition`)).rows,
      };
    };
    const EVERYTHING = {
      edition: 'ENTREPRISE',
      vehicles: 5,
      officeUsers: 9,
      warehouses: 4,
      customYearlyPrice: '1000',
      adminNote: 'preview only',
      featureGrants: ['IMPORT_COSTS'],
      featureRevokes: ['SALES_FORCE'],
      isFree: true,
      extendTrialDays: 30,
    };

    it('writes nothing, for a full change and for a reprice', async () => {
      const who = await company();
      const before = await snapshot(who.tenantId);
      const base = `/admin/tenants/${who.tenantId}/subscription`;
      await request(admin.accessToken, 'post', `${base}/preview`, EVERYTHING).expect(200);
      await request(admin.accessToken, 'post', `${base}/reprice/preview`).expect(200);
      expect(await snapshot(who.tenantId)).toEqual(before);
    });

    it('creates no subscription for a company that has none yet', async () => {
      const who = await company();
      await tamper(t)`DELETE FROM subscriptions WHERE "tenantId" = ${who.tenantId}::uuid`;
      const base = `/admin/tenants/${who.tenantId}/subscription`;
      await request(admin.accessToken, 'post', `${base}/preview`, { vehicles: 2 }).expect(200);
      expect((await snapshot(who.tenantId)).subscription).toEqual([]);
    });
  });

  describe('data step on seeded and used companies', () => {
    const migration = readFileSync(
      path.join(API_DIR, 'prisma', 'migrations', '20261213090000_single_package', 'migration.sql'),
      'utf8',
    );
    const UNDO = `
      UPDATE "subscriptions" SET "planId" = (SELECT "id" FROM "plans" WHERE "code" = 'PRO')
      WHERE "planId" = (SELECT "id" FROM "plans" WHERE "code" = 'PACKAGE');
      DELETE FROM "plans" WHERE "code" = 'PACKAGE';
      DROP TABLE "package_prices";
      ALTER TABLE "subscriptions"
        DROP COLUMN "vehicles", DROP COLUMN "officeUsers", DROP COLUMN "warehouses",
        DROP COLUMN "yearlyPrice", DROP COLUMN "priceIsCustom", DROP COLUMN "adminNote";`;

    it('leaves no company above what it is given', async () => {
      execFileSync(path.join(API_DIR, 'node_modules', '.bin', 'tsx'), ['prisma/seed.ts'], {
        cwd: API_DIR,
        env: { ...process.env, SEED_OWNER_PASSWORD: 'Demo1234!' },
        stdio: 'pipe',
      });
      await db.query('BEGIN');
      try {
        await db.query(UNDO);
        await db.query(migration);
        const { rows } = await db.query<{
          name: string;
          vehicles: number;
          warehouses: number;
          officeUsers: number;
          trucks: number;
          depots: number;
          office: number;
          field: number;
          yearlyPrice: string;
        }>(`
          SELECT t.name, s.vehicles, s.warehouses, s."officeUsers", s."yearlyPrice"::text,
            (SELECT count(*)::int FROM warehouses w WHERE w."tenantId" = t.id
              AND w.type = 'VEHICLE' AND w.active AND w."deletedAt" IS NULL) AS trucks,
            (SELECT count(*)::int FROM warehouses w WHERE w."tenantId" = t.id
              AND w.type IN ('MAIN', 'SECONDARY') AND w.active AND w."deletedAt" IS NULL) AS depots,
            (SELECT count(*)::int FROM users u WHERE u."tenantId" = t.id AND u."deletedAt" IS NULL
              AND u.role IN ('OWNER', 'MANAGER', 'STOREKEEPER', 'SUPERVISOR', 'AREA_MANAGER')) AS office,
            (SELECT count(*)::int FROM users u WHERE u."tenantId" = t.id AND u."deletedAt" IS NULL
              AND u.role IN ('SELLER', 'LIVREUR', 'PREVENDEUR')) AS field
          FROM subscriptions s JOIN tenants t ON t.id = s."tenantId"`);
        expect(rows.map((r) => r.name)).toContain('Grossiste Demo');
        const short = rows.filter(
          (r) =>
            r.vehicles < r.trucks ||
            r.warehouses < r.depots ||
            seatsUsed(r, r, DEFAULT_PACKAGE_GRID) > r.officeUsers,
        );
        expect(short).toEqual([]);
        const wrongPrice = rows.filter(
          (r) => r.yearlyPrice !== toMoneyString(computeYearlyPrice(DEFAULT_PACKAGE_GRID, r).total),
        );
        expect(wrongPrice).toEqual([]);
      } finally {
        await db.query('ROLLBACK');
      }
    }, 120_000);
  });
});
