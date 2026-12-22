import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import type { Test } from 'supertest';
import {
  Activity,
  algiersDay,
  type ApiError,
  type AuthResponse,
  type ClientDto,
  ErrorCode,
  type LatLng,
  type OrderDto,
  type ProductDto,
  type Role,
  type TenantSettingsResponse,
} from '@erp/shared';
import {
  asTenant,
  bearer,
  catalogOf,
  createTestApp,
  grantAllWarehouses,
  type RegisteredTenant,
  registerTenant,
  tamper,
  type TestApp,
  uniqueEmail,
} from './helpers';

const errorOf = (res: { body: unknown }) => res.body as ApiError;
type Who = { auth: { accessToken: string } };
interface Member {
  id: string;
  auth: AuthResponse;
}
interface Checked {
  geoCheck: { status: string } | null;
}
/** One field operation, ready to be sent with or without a position, under a chosen key. */
type Send = (by: Who, geo: object | undefined, key: string) => Test;

const SHOP: LatLng = { lat: 36.7538, lng: 3.0588 };
const NOTE_ONLY = { isMocked: false, note: 'Pas de réseau ici' };

/**
 * `geoPositionRequired`: the owner decides if a field operation without a position passes.
 * Off (default) nothing changes; on, it is refused in FLAG and BLOCK inside the
 * document's transaction, so nothing at all is left behind.
 */
describe('position required (owner setting)', () => {
  let t: TestApp;
  let d: RegisteredTenant;
  let other: RegisteredTenant;
  let seller: Member;
  let livreur: Member;
  let otherSeller: Member;
  const product: Record<string, { id: string; carton: string }> = {};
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
  });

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
    const login = await t
      .http()
      .post('/auth/login')
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  const at = (p: LatLng = SHOP) => ({
    ...p,
    accuracyM: 15,
    isMocked: false,
    capturedAt: new Date().toISOString(),
  });

  const client = async (who: RegisteredTenant = d) => {
    const c = (
      await as(who)
        .post('/clients', { code: `PR${++seq}`, name: `Client ${seq}` }, null)
        .expect(201)
    ).body as ClientDto;
    await as(who).patch(`/clients/${c.id}/location`, SHOP).expect(200);
    return c;
  };

  const set = (body: object, who: RegisteredTenant = d) =>
    as(who).patch('/tenant/settings', body).expect(200);

  /** Everything an operation could leave behind, the document numbers included. */
  const traces = () =>
    asTenant(d.tenantId, async () => {
      const db = t.prisma.db;
      const sequences = await db.documentSequence.findMany({
        orderBy: [{ docType: 'asc' }, { year: 'asc' }],
      });
      return {
        sales: await db.sale.count(),
        saleLines: await db.saleLine.count(),
        payments: await db.payment.count(),
        visits: await db.visit.count(),
        checks: await db.geoCheck.count(),
        stock: await db.stockMovement.count(),
        ledger: await db.clientLedgerEntry.count(),
        cash: await db.cashMovement.count(),
        journal: await db.fiscalJournal.count(),
        audit: await db.auditLog.count(),
        numbers: sequences.map((s) => `${s.docType}-${s.year}-${s.lastNumber}`),
      };
    });
  const keysOf = (key: string) =>
    asTenant(d.tenantId, () => t.prisma.db.idempotencyKey.count({ where: { key } }));

  const quickSale = (clientId: string | undefined, geo?: object, tenant = d) => ({
    ...(clientId ? { clientId } : { paidAmount: '2856' }),
    documentDate: algiersDay(),
    lines: [
      {
        productId: product[tenant.tenantId]!.id,
        unitId: product[tenant.tenantId]!.carton,
        qty: '1',
      },
    ],
    ...(geo ? { geo } : {}),
  });

  /** The four operations of the field that run the check, each made ready then sent. */
  const operations: [string, number, () => Who, () => Promise<Send>][] = [
    [
      'sale',
      201,
      () => seller,
      async () => {
        const c = await client();
        const body = quickSale(c.id);
        return (by, geo, key) => as(by).post('/sales/quick', { ...body, ...(geo && { geo }) }, key);
      },
    ],
    [
      'delivery',
      200,
      () => livreur,
      async () => {
        const c = await client();
        const p = product[d.tenantId]!;
        const draft = (
          await as(d)
            .post('/orders', {
              clientId: c.id,
              lines: [{ productId: p.id, unitId: p.carton, qty: '2' }],
            })
            .expect(201)
        ).body as OrderDto;
        await as(d).post(`/orders/${draft.id}/confirm`).expect(200);
        const order = (
          await as(d).patch(`/orders/${draft.id}/livreur`, { livreurId: livreur.id }).expect(200)
        ).body as OrderDto;
        const body = { lines: [{ orderLineId: order.lines[0]!.id, qty: '2' }] };
        return (by, geo, key) =>
          as(by).post(`/orders/${order.id}/deliver`, { ...body, ...(geo && { geo }) }, key);
      },
    ],
    [
      'versement',
      201,
      () => seller,
      async () => {
        const body = { clientId: (await client()).id, amount: '1000' };
        return (by, geo, key) => as(by).post('/payments', { ...body, ...(geo && { geo }) }, key);
      },
    ],
    [
      'visit',
      201,
      () => seller,
      async () => {
        const body = {
          clientId: (await client()).id,
          startedAt: new Date().toISOString(),
          outcome: 'NO_SALE',
          reason: 'CLOSED',
        };
        return (by, geo, key) => as(by).post('/visits', { ...body, ...(geo && { geo }) }, key);
      },
    ],
  ];

  beforeAll(async () => {
    t = await createTestApp();
    d = await registerTenant(t, 'Distrib Position', { activity: Activity.DISTRIBUTEUR });
    other = await registerTenant(t, 'Autre Position', { activity: Activity.DISTRIBUTEUR });
    seller = await member(d, 'SELLER');
    livreur = await member(d, 'LIVREUR');
    otherSeller = await member(other, 'SELLER');
    for (const who of [d, other]) {
      const cat = await catalogOf(t, who);
      const piece = cat.units['PIECE']!.id;
      const carton = cat.units['CARTON']!.id;
      const unit = (unitId: string, factorToBase: string, isDefault: boolean) => ({
        unitId,
        factorToBase,
        barcode: null,
        isDefaultSale: isDefault,
        isDefaultPurchase: isDefault,
      });
      const p = (
        await as(who)
          .post(
            '/products',
            {
              reference: `PR-${Date.now()}`,
              designation: 'Article position',
              baseUnitId: piece,
              tvaRate: '19',
              units: [unit(piece, '1', false), unit(carton, '24', true)],
              prices: cat.levels
                .slice(0, 3)
                .map((l) => ({ unitId: carton, priceLevelId: l.id, priceHt: '2400' })),
            },
            null,
          )
          .expect(201)
      ).body as ProductDto;
      product[who.tenantId] = { id: p.id, carton };
      await as(who)
        .post('/stock/opening', {
          lines: [{ productId: p.id, unitId: piece, qty: '24000', unitCost: '80' }],
        })
        .expect(201);
    }
  });
  afterAll(() => t.close());
  afterEach(async () => {
    await set({ geoCheckMode: 'FLAG', geoPositionRequired: false });
  });

  it('is off by default, and a change is audited with its before and after', async () => {
    const s = (await as(d).get('/tenant/settings').expect(200)).body as TenantSettingsResponse;
    expect(s.geoPositionRequired).toBe(false);
    const after = (await set({ geoPositionRequired: true })).body as TenantSettingsResponse;
    expect(after.geoPositionRequired).toBe(true);
    const log = await asTenant(d.tenantId, () =>
      t.prisma.db.auditLog.findFirstOrThrow({
        where: { action: 'TENANT_SETTINGS_UPDATED' },
        orderBy: { createdAt: 'desc' },
      }),
    );
    expect(log.before).toMatchObject({ geoPositionRequired: false });
    expect(log.after).toMatchObject({ geoPositionRequired: true });
    // Only whoever may edit the settings changes it.
    await as(seller).patch('/tenant/settings', { geoPositionRequired: false }).expect(403);
  });

  describe.each(operations)('%s', (_name, okStatus, field, prepare) => {
    it.each(['FLAG', 'BLOCK'] as const)('off in %s: a note is enough, as today', async (mode) => {
      await set({ geoCheckMode: mode });
      const send = await prepare();
      const key = randomUUID();
      const asked = await send(field(), undefined, key).expect(409);
      expect(errorOf(asked).code).toBe(ErrorCode.GEO_NOTE_REQUIRED);
      const ok = await send(field(), NOTE_ONLY, key).expect(okStatus);
      expect((ok.body as Checked).geoCheck).toMatchObject({ status: 'NO_SIGNAL' });
    });

    it.each(['FLAG', 'BLOCK'] as const)(
      'on in %s: refused with nothing left behind, then the same key works with a position',
      async (mode) => {
        await set({ geoCheckMode: mode, geoPositionRequired: true });
        const send = await prepare();
        const key = randomUUID();
        const before = await traces();
        // Neither silence nor a note replaces the position.
        for (const geo of [undefined, NOTE_ONLY]) {
          const refused = await send(field(), geo, key).expect(409);
          expect(errorOf(refused)).toMatchObject({
            code: ErrorCode.GEO_POSITION_REQUIRED,
            details: { status: 'NO_SIGNAL', distanceM: null },
          });
          expect(await traces()).toEqual(before);
          expect(await keysOf(key)).toBe(0);
        }
        const ok = await send(field(), at(), key).expect(okStatus);
        expect(ok.headers['idempotent-replayed']).toBeUndefined();
        expect((ok.body as Checked).geoCheck).toMatchObject({ status: 'OK' });
        expect((await traces()).checks).toBe(before.checks + 1);
      },
    );

    it('on: GEO_OVERRIDE still passes, with the note', async () => {
      await set({ geoCheckMode: 'BLOCK', geoPositionRequired: true });
      const send = await prepare();
      const key = randomUUID();
      await tamper(
        t,
      )`UPDATE users SET "permissionGrants" = ARRAY['GEO_OVERRIDE'] WHERE id IN (${seller.id}::uuid, ${livreur.id}::uuid)`;
      try {
        const asked = await send(field(), undefined, key).expect(409);
        expect(errorOf(asked).code).toBe(ErrorCode.GEO_NOTE_REQUIRED);
        const ok = await send(field(), NOTE_ONLY, key).expect(okStatus);
        expect((ok.body as Checked).geoCheck).toMatchObject({ status: 'NO_SIGNAL' });
      } finally {
        await tamper(
          t,
        )`UPDATE users SET "permissionGrants" = '{}' WHERE id IN (${seller.id}::uuid, ${livreur.id}::uuid)`;
      }
    });

    it('mode OFF ignores the setting', async () => {
      await set({ geoCheckMode: 'OFF', geoPositionRequired: true });
      const send = await prepare();
      const ok = await send(field(), undefined, randomUUID()).expect(okStatus);
      expect((ok.body as Checked).geoCheck).toBeNull();
    });

    it('on: the office is not checked', async () => {
      await set({ geoCheckMode: 'BLOCK', geoPositionRequired: true });
      const send = await prepare();
      const ok = await send(d, undefined, randomUUID()).expect(okStatus);
      expect((ok.body as Checked).geoCheck).toBeNull();
    });
  });

  it('on: an imprecise position and a client without a point pass as before', async () => {
    await set({ geoCheckMode: 'BLOCK', geoPositionRequired: true });
    const located = await client();
    const low = await as(seller)
      .post('/sales/quick', quickSale(located.id, { ...at(), accuracyM: 900, note: 'En sous-sol' }))
      .expect(201);
    expect((low.body as Checked).geoCheck).toMatchObject({ status: 'LOW_ACCURACY' });
    const bare = (
      await as(d)
        .post('/clients', { code: `PR${++seq}`, name: 'Sans point' }, null)
        .expect(201)
    ).body as ClientDto;
    const noPoint = await as(seller).post('/sales/quick', quickSale(bare.id, at())).expect(201);
    expect((noPoint.body as Checked).geoCheck).toMatchObject({ status: 'NO_CLIENT_GPS' });
    // The client comptoir has no place to compare with: not checked, as before.
    const counter = await as(seller).post('/sales/quick', quickSale(undefined)).expect(201);
    expect((counter.body as Checked).geoCheck).toBeNull();
  });

  it('keeps tenants apart: one owner’s choice does not touch the other', async () => {
    await set({ geoCheckMode: 'BLOCK', geoPositionRequired: true });
    const theirs = (await as(other).get('/tenant/settings').expect(200))
      .body as TenantSettingsResponse;
    expect(theirs.geoPositionRequired).toBe(false);
    const c = await client(other);
    const ok = await as(otherSeller)
      .post('/sales/quick', quickSale(c.id, NOTE_ONLY, other))
      .expect(201);
    expect((ok.body as Checked).geoCheck).toMatchObject({ status: 'NO_SIGNAL' });
  });
});
