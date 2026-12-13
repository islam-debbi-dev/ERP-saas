import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type AdminAuditPage,
  type AdminAuthResponse,
  type AdminFeatureRow,
  type AdminOverview,
  type AdminTenantDetail,
  type AdminTenantRow,
  type AdminTenantUsage,
  type AuditLogPage,
  DEFAULT_PACKAGE_GRID,
  ErrorCode,
  FEATURES,
  money,
  type PackagePriceDto,
  type SubscriptionPreview,
  type SubscriptionSummary,
  toMoneyString,
} from '@erp/shared';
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

const PASSWORD = 'Admin-Password-1!';
/** The default grid: 40 000 + 4 trucks = 112 000. */
const FOUR_TRUCKS = { vehicles: 4, officeUsers: 3, warehouses: 1 };

describe('super-admin: the one offer, usage and overview (phase 38)', () => {
  let t: TestApp;
  let admin: AdminAuthResponse;

  const system = <T>(fn: () => Promise<T>) => tenantContext.runAsSystem(fn);

  const loginAdmin = async () => {
    const email = `admin-${randomUUID().slice(0, 8)}@platform.dz`;
    const secret = newTotpSecret();
    const passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
    await system(() =>
      t.prisma.db.platformAdmin.create({
        data: { email, fullName: 'Super Admin', passwordHash, totpSecret: secret },
      }),
    );
    const res = await t
      .http()
      .post('/admin/auth/login')
      .set('X-Forwarded-For', `10.38.${Math.floor(Math.random() * 250)}.1`)
      .send({ email, password: PASSWORD, code: totp(secret) })
      .expect(200);
    return res.body as AdminAuthResponse;
  };

  type Method = 'get' | 'post' | 'patch';
  const request = (token: string | null, method: Method, url: string, body?: object) => {
    const req = t.http()[method](url);
    if (token) req.set(...bearer(token));
    if (method === 'post') req.set('Idempotency-Key', randomUUID());
    return body ? req.send(body) : req;
  };
  const get = <T>(url: string) =>
    request(admin.accessToken, 'get', url)
      .expect(200)
      .then((r) => r.body as T);
  const post = <T>(url: string, body: object = {}) =>
    request(admin.accessToken, 'post', url, body)
      .expect(200)
      .then((r) => r.body as T);
  const patch = (tenantId: string, body: object) =>
    request(admin.accessToken, 'patch', `/admin/tenants/${tenantId}/subscription`, body);
  const set = async (tenantId: string, body: object) =>
    (await patch(tenantId, body).expect(200)).body as SubscriptionSummary;

  const owner = (who: RegisteredTenant, method: Method, url: string, body?: object) =>
    request(who.auth.accessToken, method, url, body);
  const tenantSummary = async (who: RegisteredTenant) =>
    (await owner(who, 'get', '/tenant/subscription').expect(200)).body as SubscriptionSummary;

  /** A distributor in its trial. */
  const company = (name = 'Offre') =>
    registerTenant(t, `${name} ${randomUUID().slice(0, 8)}`, {
      trial: true,
      activity: Activity.DISTRIBUTEUR,
    });

  /** A distributor that has paid once (ACTIVE, quantities raised to what the base includes). */
  const paying = async (name = 'Payante') => {
    const who = await company(name);
    await request(admin.accessToken, 'post', `/admin/tenants/${who.tenantId}/payments`, {
      amount: '40000',
      method: 'VIREMENT',
      months: 12,
    }).expect(201);
    return who;
  };

  const detail = (tenantId: string) => get<AdminTenantDetail>(`/admin/tenants/${tenantId}`);
  const prices = () => get<PackagePriceDto[]>('/admin/package-prices');
  const priceRow = async (edition: string) => (await prices()).find((p) => p.edition === edition)!;
  const setGrid = async (edition: string, change: object) =>
    (
      await request(admin.accessToken, 'patch', `/admin/package-prices/${edition}`, {
        ...DEFAULT_PACKAGE_GRID,
        ...change,
      }).expect(200)
    ).body as PackagePriceDto;

  const platformRows = (tenantId: string | null, action: string) =>
    system(() =>
      t.prisma.db.platformAuditLog.findMany({
        where: { tenantId, action },
        orderBy: { createdAt: 'desc' },
      }),
    );

  const truck = (who: RegisteredTenant) =>
    owner(who, 'post', '/warehouses', { name: `T ${randomUUID().slice(0, 8)}`, type: 'VEHICLE' });
  const sector = (who: RegisteredTenant) =>
    owner(who, 'post', '/sectors', { name: `S ${randomUUID().slice(0, 8)}` });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await loginAdmin();
  });
  afterAll(async () => {
    // The grids are shared by every suite of the run.
    for (const edition of ['ESSENTIEL', 'IMPORT', 'DISTRIBUTION', 'ENTREPRISE']) {
      await setGrid(edition, {});
    }
    await t.close();
  });

  describe('price grids and frozen prices', () => {
    it('lists the four editions with an example price', async () => {
      const rows = await prices();
      expect(rows.map((r) => r.edition)).toEqual([
        'ESSENTIEL',
        'IMPORT',
        'DISTRIBUTION',
        'ENTREPRISE',
      ]);
      expect(rows[0]).toMatchObject({
        grid: { baseYearlyPrice: '40000.00', vehicleYearlyPrice: '18000.00' },
        example: { quantities: FOUR_TRUCKS, total: '112000.00' },
      });
    });

    it('keeps a price when the grid changes, until it is recomputed', async () => {
      const who = await paying();
      const bought = await set(who.tenantId, FOUR_TRUCKS);
      expect(bought).toMatchObject({
        yearlyPrice: '112000.00',
        priceIsCustom: false,
        priceFromOlderGrid: false,
        priceBreakdown: { base: '40000.00', vehicles: '72000.00', total: '112000.00' },
      });

      const before = (await priceRow('DISTRIBUTION')).companiesOnOlderPrice;
      const updated = await setGrid('DISTRIBUTION', { vehicleYearlyPrice: '20000' });
      expect(updated.grid.vehicleYearlyPrice).toBe('20000.00');
      expect(updated.companiesOnOlderPrice).toBeGreaterThan(before);
      const [log] = await platformRows(null, 'PACKAGE_PRICE_UPDATED');
      expect(log?.detail).toMatchObject({
        edition: 'DISTRIBUTION',
        before: { vehicleYearlyPrice: '18000.00' },
        after: { vehicleYearlyPrice: '20000.00' },
      });

      // Nothing moved, and neither does a save that changes nothing of the offer.
      await set(who.tenantId, { ...FOUR_TRUCKS, edition: 'DISTRIBUTION', adminNote: 'Contrat' });
      const older = await tenantSummary(who);
      expect(older).toMatchObject({
        yearlyPrice: '112000.00',
        priceBreakdown: null,
        priceFromOlderGrid: true,
      });
      expect(await detail(who.tenantId)).toMatchObject({
        yearlyPrice: '112000.00',
        currentGridPrice: '120000.00',
        priceFromOlderGrid: true,
      });

      const url = `/admin/tenants/${who.tenantId}/subscription/reprice`;
      const preview = await post<SubscriptionPreview>(`${url}/preview`);
      expect(preview.price).toMatchObject({
        before: { yearlyPrice: '112000.00' },
        after: { yearlyPrice: '120000.00', priceBreakdown: { vehicles: '80000.00' } },
      });
      expect((await tenantSummary(who)).yearlyPrice).toBe('112000.00');
      expect(await platformRows(who.tenantId, 'SUBSCRIPTION_REPRICED')).toHaveLength(0);

      const repriced = await post<SubscriptionSummary>(url);
      expect(repriced).toMatchObject({
        yearlyPrice: '120000.00',
        priceFromOlderGrid: false,
        priceBreakdown: { vehicles: '80000.00', total: '120000.00' },
      });
      const [logged] = await platformRows(who.tenantId, 'SUBSCRIPTION_REPRICED');
      expect(logged?.detail).toMatchObject({
        before: { yearlyPrice: '112000.00' },
        after: { yearlyPrice: '120000.00' },
      });
      const journal = (
        await owner(who, 'get', '/audit-logs?action=SUBSCRIPTION_REPRICED&limit=10').expect(200)
      ).body as AuditLogPage;
      expect(journal.items).toHaveLength(1);
      await setGrid('DISTRIBUTION', {});
    });

    it('refuses a grid that is not one, and an unknown edition', async () => {
      await request(admin.accessToken, 'patch', '/admin/package-prices/DISTRIBUTION', {
        ...DEFAULT_PACKAGE_GRID,
        vehicleYearlyPrice: '-1',
      }).expect(400);
      await request(
        admin.accessToken,
        'patch',
        '/admin/package-prices/PRO',
        DEFAULT_PACKAGE_GRID,
      ).expect(400);
    });

    it('shows a negotiated price everywhere, counts it in MRR, and leaves free companies out', async () => {
      const who = await paying();
      await set(who.tenantId, FOUR_TRUCKS);
      const arr = async () => money((await get<AdminOverview>('/admin/overview')).arr.value);
      const start = await arr();

      const custom = await set(who.tenantId, { customYearlyPrice: '99000' });
      expect(custom).toMatchObject({
        yearlyPrice: '99000.00',
        priceIsCustom: true,
        priceBreakdown: null,
        monthlyEquivalent: '8250.00',
      });
      expect(await tenantSummary(who)).toMatchObject({
        yearlyPrice: '99000.00',
        priceIsCustom: true,
      });
      expect(toMoneyString((await arr()).minus(start))).toBe('-13000.00');
      const overview = await get<AdminOverview>('/admin/overview');
      expect(overview.mrr.value).toBe(
        toMoneyString(money(overview.arr.value).dividedBy(12).toDecimalPlaces(2)),
      );

      // More quantities keep the negotiated price, and it cannot be recomputed.
      expect((await set(who.tenantId, { vehicles: 6 })).yearlyPrice).toBe('99000.00');
      const refused = await request(
        admin.accessToken,
        'post',
        `/admin/tenants/${who.tenantId}/subscription/reprice`,
      ).expect(400);
      expect(refused.body).toMatchObject({
        code: ErrorCode.VALIDATION_FAILED,
        details: { rule: 'custom_price' },
      });

      await set(who.tenantId, { isFree: true });
      expect(toMoneyString((await arr()).minus(start))).toBe('-112000.00');
      await set(who.tenantId, { isFree: false });

      const computed = await set(who.tenantId, { customYearlyPrice: null });
      expect(computed).toMatchObject({ yearlyPrice: '148000.00', priceIsCustom: false });
    });

    it('refuses a quantity below the base for a paying company, not for a trial', async () => {
      const trial = await company();
      expect(await set(trial.tenantId, { officeUsers: 2, vehicles: 2 })).toMatchObject({
        status: 'TRIAL',
        yearlyPrice: '96000.00',
        quantities: { seats: { limit: 2 }, vehicles: { limit: 2 } },
      });

      const who = await paying();
      const res = await patch(who.tenantId, { officeUsers: 2 }).expect(400);
      expect(res.body).toMatchObject({
        code: ErrorCode.PACKAGE_QUANTITY_INVALID,
        details: { field: 'officeUsers', min: 3 },
      });
      await patch(who.tenantId, { warehouses: 0 }).expect(400);
      await patch(who.tenantId, { vehicles: 1000 }).expect(400);
      await patch(who.tenantId, { customYearlyPrice: '0' }).expect(400);
    });
  });

  describe('preview and modules', () => {
    it('writes nothing, warns below usage and counts what a lost module holds', async () => {
      const who = await paying();
      await set(who.tenantId, { vehicles: 2 });
      await truck(who).expect(201);
      await truck(who).expect(201);
      await sector(who).expect(201);
      const rows = await platformRows(who.tenantId, 'SUBSCRIPTION_UPDATED');
      const stored = await tenantSummary(who);

      const preview = await post<SubscriptionPreview>(
        `/admin/tenants/${who.tenantId}/subscription/preview`,
        { vehicles: 1, featureRevokes: ['SALES_FORCE'], featureGrants: ['IMPORT_COSTS'] },
      );
      expect(preview.price).toMatchObject({
        before: { yearlyPrice: '96000.00' },
        after: { yearlyPrice: '78000.00', priceIsCustom: false },
      });
      expect(preview.quantities.vehicles).toEqual({
        before: 2,
        after: 1,
        used: 2,
        belowUsage: true,
      });
      expect(preview.quantities.officeUsers).toMatchObject({ used: 1, belowUsage: false });
      expect(preview.modules.gained).toEqual(['IMPORT_COSTS']);
      expect(preview.modules.lost).toEqual([
        {
          feature: 'SALES_FORCE',
          counts: [
            { key: 'sectors', count: 1 },
            { key: 'fieldZones', count: 0 },
          ],
        },
      ]);
      expect(await tenantSummary(who)).toEqual(stored);
      expect(await platformRows(who.tenantId, 'SUBSCRIPTION_UPDATED')).toHaveLength(rows.length);
    });

    it('a revoked module hides its routes and keeps its rows; granting brings them back', async () => {
      const who = await paying();
      await sector(who).expect(201);
      await set(who.tenantId, { featureRevokes: ['SALES_FORCE'] });
      await owner(who, 'get', '/sectors').expect(403);
      const usage = await get<AdminTenantUsage>(`/admin/tenants/${who.tenantId}/usage`);
      const module = usage.modules.find((m) => m.feature === 'SALES_FORCE')!;
      expect(module).toMatchObject({ enabled: false });
      expect(module.counts[0]).toEqual({ key: 'sectors', count: 1 });

      await set(who.tenantId, { featureRevokes: [] });
      const sectors = (await owner(who, 'get', '/sectors').expect(200)).body as unknown[];
      expect(sectors).toHaveLength(1);
    });
  });

  describe('usage, overview and catalogue', () => {
    it('counts one company only', async () => {
      const a = await paying();
      const b = await paying();
      await set(a.tenantId, { vehicles: 1 });
      await set(b.tenantId, { vehicles: 3 });
      await truck(a).expect(201);
      for (let i = 0; i < 3; i++) await truck(b).expect(201);
      await sector(b).expect(201);

      const usage = await get<AdminTenantUsage>(`/admin/tenants/${a.tenantId}/usage`);
      expect(usage).toMatchObject({
        quantities: {
          vehicles: { used: 1, limit: 1 },
          warehouses: { used: 1, limit: 2 },
          seats: { used: 1, limit: 3, office: 1, field: 0, freeField: 2 },
        },
        officeUsers: 1,
        fieldUsers: 0,
        products: 0,
        documentsThisMonth: 0,
        aiQuestionsThisMonth: 0,
        aiQuestionsPerMonth: 1000,
        lastValidatedDocumentAt: null,
      });
      expect(usage.lastLoginAt).not.toBeNull();
      expect(usage.modules.map((m) => m.feature)).toEqual(FEATURES);
      const counts = (feature: string) => usage.modules.find((m) => m.feature === feature)!.counts;
      // The main dépôt every company is given is not counted: the truck only.
      expect(counts('WAREHOUSES')[0]).toEqual({ key: 'warehouses', count: 1 });
      expect(counts('SALES_FORCE')[0]).toEqual({ key: 'sectors', count: 0 });
      await request(admin.accessToken, 'get', `/admin/tenants/${randomUUID()}/usage`).expect(404);
    });

    it('counts each overview figure like the list its filter shows', async () => {
      const figures = () => get<AdminOverview>('/admin/overview');
      const before = await figures();

      const trial = await company('Essai');
      await tamper(t)`UPDATE subscriptions SET "currentPeriodEnd" = now() + interval '3 days'
        WHERE "tenantId" = ${trial.tenantId}::uuid`;
      const full = await paying('Pleine');
      await set(full.tenantId, { vehicles: 1 });
      await truck(full).expect(201);
      const idle = await paying('Inactive');
      await set(idle.tenantId, { vehicles: 5 });
      await tamper(t)`UPDATE sessions SET "lastUsedAt" = now() - interval '20 days'
        WHERE "tenantId" = ${idle.tenantId}::uuid`;

      const after = await figures();
      const delta = (pick: (o: AdminOverview) => number) => pick(after) - pick(before);
      expect(delta((o) => o.companies.total)).toBe(3);
      expect(delta((o) => o.companies.byStatus.TRIAL.value)).toBe(1);
      expect(delta((o) => o.companies.byStatus.ACTIVE.value)).toBe(2);
      expect(delta((o) => o.companies.byEdition.DISTRIBUTION.value)).toBe(3);
      expect(delta((o) => o.trucksSold.value)).toBe(6);
      expect(delta((o) => o.trialsEnding.value)).toBe(1);
      expect(delta((o) => o.inactive.value)).toBe(1);
      expect(
        toMoneyString(money(after.arr.value).minus(money(before.arr.value))),
        // 78 000 + 150 000 (both keep the trial's second dépôt)
      ).toBe('228000.00');

      const ids = async (filter: AdminOverview['atLimit']['filter']) => {
        const query = new URLSearchParams(
          Object.entries(filter).map(([k, v]): [string, string] => [k, String(v)]),
        ).toString();
        return (await get<AdminTenantRow[]>(`/admin/tenants?${query}`)).map((r) => r.id);
      };
      expect(await ids(after.trialsEnding.filter)).toContain(trial.tenantId);
      expect(await ids(after.atLimit.filter)).toContain(full.tenantId);
      expect(await ids(after.atLimit.filter)).not.toContain(idle.tenantId);
      expect(await ids(after.inactive.filter)).toContain(idle.tenantId);
      expect(await ids(after.inactive.filter)).not.toContain(full.tenantId);
      expect(await ids(after.mrr.filter)).not.toContain(trial.tenantId);
      for (const figure of [after.atLimit, after.inactive, after.trialsEnding]) {
        expect(await ids(figure.filter)).toHaveLength(figure.value);
      }
      expect(await ids({ edition: 'DISTRIBUTION' })).toHaveLength(
        after.companies.byEdition.DISTRIBUTION.value,
      );

      const row = (await get<AdminTenantRow[]>(`/admin/tenants?atLimit=true`)).find(
        (r) => r.id === full.tenantId,
      );
      expect(row).toMatchObject({
        vehicles: 1,
        officeUsers: 3,
        warehouses: 2,
        yearlyPrice: '78000.00',
        priceIsCustom: false,
        seatsUsed: 1,
        usage: { vehicles: 1 },
      });
    });

    it('lists every module with its editions and how many companies have it', async () => {
      const count = async (feature: string) =>
        (await get<AdminFeatureRow[]>('/admin/features')).find((f) => f.feature === feature)!;
      const before = await count('IMPORT_COSTS');
      expect(before.editions).toEqual(['IMPORT', 'ENTREPRISE']);
      const who = await company();
      await set(who.tenantId, { featureGrants: ['IMPORT_COSTS'] });
      expect((await count('IMPORT_COSTS')).companies).toBe(before.companies + 1);
      expect(await get<AdminFeatureRow[]>('/admin/features')).toHaveLength(FEATURES.length);
    });
  });

  describe('note, history and access', () => {
    const NOTE = 'Remise promise au patron';

    it('never shows the private note to the company, and pages the history', async () => {
      const who = await paying();
      await set(who.tenantId, { adminNote: NOTE });
      expect((await detail(who.tenantId)).adminNote).toBe(NOTE);

      for (const url of [
        '/tenant/subscription',
        '/auth/me',
        '/audit-logs?limit=100',
        '/onboarding',
      ]) {
        const res = await owner(who, 'get', url);
        expect(res.text).not.toContain(NOTE);
        expect(res.text).not.toContain('"adminNote"');
      }
      const journal = (
        await owner(who, 'get', '/audit-logs?action=SUBSCRIPTION_UPDATED&limit=10').expect(200)
      ).body as AuditLogPage;
      expect(journal.items[0]?.after).toMatchObject({ adminNoteChanged: true });

      const base = `/admin/tenants/${who.tenantId}/audit`;
      const first = await get<AdminAuditPage>(`${base}?limit=1`);
      expect(first.items).toHaveLength(1);
      expect(first.items[0]).toMatchObject({
        action: 'SUBSCRIPTION_UPDATED',
        adminName: 'Super Admin',
        detail: { before: { adminNote: null }, after: { adminNote: NOTE } },
      });
      const second = await get<AdminAuditPage>(`${base}?limit=1&cursor=${first.nextCursor}`);
      expect(second.items.map((i) => i.action)).toEqual(['SUBSCRIPTION_PAYMENT_RECORDED']);
      expect(second.nextCursor).toBeNull();
      await request(admin.accessToken, 'get', `${base}?limit=101`).expect(400);
    });

    it('opens every new route to a signed-in super-admin only', async () => {
      const who = await company();
      const id = who.tenantId;
      const routes: [Method, string, object?][] = [
        ['get', '/admin/package-prices'],
        ['patch', '/admin/package-prices/DISTRIBUTION', DEFAULT_PACKAGE_GRID],
        ['get', '/admin/overview'],
        ['get', '/admin/features'],
        ['post', `/admin/tenants/${id}/subscription/preview`, { isFree: true }],
        ['post', `/admin/tenants/${id}/subscription/reprice`, {}],
        ['post', `/admin/tenants/${id}/subscription/reprice/preview`, {}],
        ['get', `/admin/tenants/${id}/usage`],
        ['get', `/admin/tenants/${id}/audit`],
      ];
      const expired = await loginAdmin();
      await tamper(t)`UPDATE platform_admin_sessions SET "expiresAt" = now() - interval '1 hour'
        WHERE id = (SELECT id FROM platform_admin_sessions ORDER BY "createdAt" DESC LIMIT 1)`;

      for (const [method, url, body] of routes) {
        for (const [token, code] of [
          [null, ErrorCode.UNAUTHENTICATED],
          [who.auth.accessToken, ErrorCode.INVALID_TOKEN],
          [expired.accessToken, ErrorCode.SESSION_EXPIRED],
        ] as const) {
          const res = await request(token, method, url, body);
          expect({ url, status: res.status, code: (res.body as { code?: string }).code }).toEqual({
            url,
            status: 401,
            code,
          });
        }
      }
      expect(await platformRows(id, 'SUBSCRIPTION_REPRICED')).toHaveLength(0);
    });
  });
});
