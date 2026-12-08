import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  type AuthResponse,
  type PurchaseDto,
  type PurchasePage,
  type SupplierDto,
  type SupplierPage,
  type TodoItem,
} from '@erp/shared';
import type { CurrentUserInfo } from '../src/auth/auth.types';
import { PrintingService } from '../src/printing/printing.service';
import {
  asTenant,
  bearer,
  catalogOf,
  createProduct,
  createTestApp,
  grantAllWarehouses,
  registerTenant,
  type RegisteredTenant,
  tamper,
  type TenantCatalog,
  type TestApp,
  uniqueEmail,
} from './helpers';

const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date());

type Member = RegisteredTenant;
type Role = 'SELLER' | 'LIVREUR' | 'STOREKEEPER' | 'MANAGER';

/** audit-02 B-7: purchase costs need VIEW_COST_AND_MARGIN, supplier debts SUPPLIERS_ACCOUNT. */
describe('purchase costs and supplier balances', () => {
  let t: TestApp;
  let owner: RegisteredTenant;
  let cat: TenantCatalog;
  let seller: Member;
  let livreur: Member;
  let storekeeper: Member;
  let costViewer: Member;
  let accountViewer: Member;

  let supplier: SupplierDto;
  let foreignSupplier: SupplierDto;
  let validated: PurchaseDto;
  let foreign: PurchaseDto;
  let draft: PurchaseDto;
  let line: { productId: string; unitId: string };

  const as = (who: Member) => ({
    get: (url: string) =>
      t
        .http()
        .get(url)
        .set(...bearer(who.auth.accessToken)),
    post: (url: string, body: object = {}) =>
      t
        .http()
        .post(url)
        .set(...bearer(who.auth.accessToken))
        .set('Idempotency-Key', randomUUID())
        .send(body),
    put: (url: string, body: object) =>
      t
        .http()
        .put(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
    patch: (url: string, body: object) =>
      t
        .http()
        .patch(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
  });

  const login = async (role: Role, grants: string[] = []): Promise<Member> => {
    const email = uniqueEmail(role.toLowerCase());
    const user = await asTenant(owner.tenantId, async () =>
      t.prisma.db.user.create({
        data: {
          tenantId: owner.tenantId,
          email,
          passwordHash: await argon2.hash('Password123!'),
          fullName: `${role} costs`,
          role,
        },
      }),
    );
    await grantAllWarehouses(t, user.id);
    if (grants.length > 0) {
      await as(owner).put(`/users/${user.id}/permissions`, { grants, revokes: [] }).expect(200);
    }
    const res = await t
      .http()
      .post('/auth/login')
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { ...owner, email, auth: res.body as AuthResponse & { refreshToken: string } };
  };

  const read = async (who: Member, id: string) =>
    (await as(who).get(`/purchases/${id}`).expect(200)).body as PurchaseDto;
  const row = async (who: Member, id: string) =>
    ((await as(who).get('/purchases?limit=100').expect(200)).body as PurchasePage).items.find(
      (p) => p.id === id,
    )!;
  const supplierOf = async (who: Member, id: string) =>
    (await as(who).get(`/suppliers/${id}`).expect(200)).body as SupplierDto;
  const supplierRow = async (who: Member, id: string) =>
    ((await as(who).get('/suppliers?limit=100').expect(200)).body as SupplierPage).items.find(
      (s) => s.id === id,
    )!;

  const newSupplier = async (extra: object = {}) =>
    (
      await as(owner)
        .post('/suppliers', { name: `Fournisseur ${randomUUID().slice(0, 8)}`, ...extra })
        .expect(201)
    ).body as SupplierDto;
  const newDraft = async (who: Member, supplierId: string, extra: object = {}) =>
    (
      await as(who)
        .post('/purchases', {
          supplierId,
          documentDate: TODAY,
          lines: [{ ...line, qty: '10', unitCost: '1100' }],
          ...extra,
        })
        .expect(201)
    ).body as PurchaseDto;

  const expectNoCosts = (p: PurchaseDto) => {
    expect(p).toMatchObject({
      totalHt: null,
      totalTva: null,
      totalTtc: null,
      tvaByRate: null,
      paidAmount: null,
      totalCurrency: null,
    });
    expect(p.lines.length).toBeGreaterThan(0);
    for (const l of p.lines) {
      expect(l).toMatchObject({
        unitCost: null,
        lineHt: null,
        unitCostCurrency: null,
        landedUnitCostBase: null,
      });
    }
    for (const r of p.returns) {
      expect(r).toMatchObject({ totalHt: null, totalTva: null, totalTtc: null });
      for (const l of r.lines) expect(l.lineHt).toBeNull();
    }
  };

  beforeAll(async () => {
    t = await createTestApp();
    owner = await registerTenant(t, 'Couts SARL');
    await tamper(t)`
      UPDATE tenants SET "featureGrants" = array_append("featureGrants", 'IMPORT_COSTS')
      WHERE id = ${owner.tenantId}::uuid`;
    cat = await catalogOf(t, owner);
    const product = await createProduct(t, owner, cat);
    line = { productId: product.id, unitId: product.cartonUnitId };

    supplier = await newSupplier();
    foreignSupplier = await newSupplier({ currency: 'EUR' });

    const first = await newDraft(owner, supplier.id, { paidAmount: '500' });
    await as(owner).post(`/purchases/${first.id}/validate`).expect(200);
    validated = (
      await as(owner)
        .post(`/purchases/${first.id}/returns`, {
          lines: [{ purchaseLineId: (await read(owner, first.id)).lines[0]!.id, qty: '1' }],
        })
        .expect(201)
    ).body as PurchaseDto;

    const eur = await newDraft(owner, foreignSupplier.id, { exchangeRate: '150' });
    foreign = (await as(owner).post(`/purchases/${eur.id}/validate`).expect(200))
      .body as PurchaseDto;

    draft = await newDraft(owner, supplier.id, { paidAmount: '200' });

    seller = await login('SELLER');
    livreur = await login('LIVREUR');
    storekeeper = await login('STOREKEEPER');
    costViewer = await login('SELLER', ['VIEW_COST_AND_MARGIN']);
    accountViewer = await login('SELLER', ['SUPPLIERS_ACCOUNT']);
  });
  afterAll(() => t.close());

  it('the owner reads every figure', async () => {
    const p = await read(owner, validated.id);
    expect(p.totalHt).toBe('11000.00');
    expect(p.totalTtc).toBe('13090.00');
    expect(p.paidAmount).toBe('500.00');
    expect(p.tvaByRate).toHaveLength(1);
    expect(p.lines[0]).toMatchObject({ unitCost: '1100.0000', lineHt: '11000.00' });
    expect(p.returns[0]).toMatchObject({ totalHt: '1100.00', totalTtc: '1309.00' });
    expect(p.returns[0]!.lines[0]!.lineHt).toBe('1100.00');
    expect((await read(owner, foreign.id)).lines[0]!.unitCostCurrency).toBe('1100.0000');
    expect(await row(owner, validated.id)).toMatchObject({ totalTtc: '13090.00' });
    expect((await supplierOf(owner, supplier.id)).balance).toBe('11281.00');
    expect((await supplierRow(owner, foreignSupplier.id)).balanceCurrency).toBe('11000.00');
  });

  it.each(['SELLER', 'LIVREUR'])(
    'a %s reads no cost on a validated BR and no supplier balance',
    async (role) => {
      const who = role === 'SELLER' ? seller : livreur;
      for (const id of [validated.id, foreign.id]) {
        const p = await read(who, id);
        expectNoCosts(p);
        expect(p.supplier.name).toBeTruthy();
        expect(p.number).toBeTruthy();
        expect(p.lines[0]!.qty).toBe('10.000');
        expect(await row(who, id)).toMatchObject({
          totalTtc: null,
          totalCurrency: null,
          lineCount: 1,
        });
      }
      for (const id of [supplier.id, foreignSupplier.id]) {
        expect(await supplierOf(who, id)).toMatchObject({ balance: null, balanceCurrency: null });
        expect(await supplierRow(who, id)).toMatchObject({ balance: null, balanceCurrency: null });
      }
      // A draft is not theirs to enter: nothing either.
      expectNoCosts(await read(who, draft.id));
      expect(await row(who, draft.id)).toMatchObject({ totalTtc: null });
    },
  );

  it('VIEW_COST_AND_MARGIN gives costs, not the supplier balance', async () => {
    const p = await read(costViewer, validated.id);
    expect(p.totalTtc).toBe('13090.00');
    expect(p.lines[0]!.unitCost).toBe('1100.0000');
    expect(await row(costViewer, validated.id)).toMatchObject({ totalTtc: '13090.00' });
    expect(await supplierOf(costViewer, supplier.id)).toMatchObject({
      balance: null,
      balanceCurrency: null,
    });
  });

  it('SUPPLIERS_ACCOUNT gives the supplier balance, not the costs', async () => {
    expect((await supplierOf(accountViewer, supplier.id)).balance).toBe('11281.00');
    expectNoCosts(await read(accountViewer, validated.id));
  });

  it('who enters a BR reads its costs while it is a draft, not after', async () => {
    expect(await read(storekeeper, draft.id)).toMatchObject({
      totalTtc: '13090.00',
      paidAmount: '200.00',
    });
    expect(await row(storekeeper, draft.id)).toMatchObject({ totalTtc: '13090.00' });

    const own = await newDraft(storekeeper, supplier.id);
    expect(own.lines[0]!.unitCost).toBe('1100.0000');
    const edited = (
      await as(storekeeper)
        .put(`/purchases/${own.id}`, {
          supplierId: supplier.id,
          documentDate: TODAY,
          version: own.version,
          lines: [{ ...line, qty: '2', unitCost: '1200' }],
        })
        .expect(200)
    ).body as PurchaseDto;
    expect(edited.lines[0]!.unitCost).toBe('1200.0000');

    await as(owner).post(`/purchases/${own.id}/validate`).expect(200);
    expectNoCosts(await read(storekeeper, own.id));
    expectNoCosts(await read(storekeeper, validated.id));
  });

  it('the answers of validate, return and cancel hide the costs too', async () => {
    const grants = ['PURCHASES_VALIDATE', 'PURCHASES_CANCEL'];
    const who = await login('STOREKEEPER', grants);
    const d = await newDraft(who, supplier.id);
    const done = (await as(who).post(`/purchases/${d.id}/validate`).expect(200))
      .body as PurchaseDto;
    expectNoCosts(done);
    const returned = (
      await as(who)
        .post(`/purchases/${d.id}/returns`, {
          lines: [{ purchaseLineId: done.lines[0]!.id, qty: '1' }],
        })
        .expect(201)
    ).body as PurchaseDto;
    expect(returned.returns).toHaveLength(1);
    expectNoCosts(returned);
    expectNoCosts(
      (await as(who).post(`/purchases/${d.id}/cancel`).expect(200)).body as PurchaseDto,
    );
  });

  it('a supplier created or edited without SUPPLIERS_ACCOUNT answers no balance', async () => {
    const who = await login('SELLER', ['SUPPLIERS_CREATE', 'SUPPLIERS_EDIT']);
    const made = (await as(who).post('/suppliers', { name: 'Sans compte' }).expect(201))
      .body as SupplierDto;
    expect(made).toMatchObject({ balance: null, balanceCurrency: null });
    const edited = (await as(who).patch(`/suppliers/${supplier.id}`, { notes: 'x' }).expect(200))
      .body as SupplierDto;
    expect(edited).toMatchObject({ balance: null, balanceCurrency: null });
  });

  it('the printed bon de réception has no price without VIEW_COST_AND_MARGIN', async () => {
    const userOf = (who: Member): CurrentUserInfo => ({
      id: who.auth.user.id,
      tenantId: who.tenantId,
      sessionId: randomUUID(),
      role: who.auth.user.role,
      email: who.email,
      phone: null,
      fullName: who.auth.user.fullName,
      permissions: who.auth.user.permissions,
      mustChangePassword: false,
    });
    const htmlOf = async (who: Member) => {
      const doc = await asTenant(who.tenantId, () =>
        t.app.get(PrintingService).document('BR', validated.id, undefined, userOf(who)),
      );
      return doc.html.replace(/<style>[\s\S]*?<\/style>/, '');
    };
    expect(await htmlOf(owner)).toContain('Montant HT');
    const hidden = await htmlOf(seller);
    expect(hidden).toContain('BON DE RÉCEPTION');
    expect(hidden).toContain('Désignation');
    expect(hidden).not.toMatch(/P\.U\.|Montant|Total|TVA %|Montant payé/);
  });

  it('an old draft in "à faire" has no amount once its author cannot enter BRs', async () => {
    const who = await login('STOREKEEPER');
    const d = await newDraft(who, supplier.id);
    await tamper(t)`
      UPDATE purchases SET "createdAt" = now() - interval '3 days' WHERE id = ${d.id}::uuid`;
    const mine = async () =>
      ((await as(who).get('/dashboard/todo').expect(200)).body as { items: TodoItem[] }).items.find(
        (i) => i.id === d.id,
      );
    expect((await mine())?.amount).toBe('13090.00');
    await as(owner)
      .put(`/users/${who.auth.user.id}/permissions`, {
        grants: [],
        revokes: ['PURCHASES_CREATE'],
      })
      .expect(200);
    expect(await mine()).toMatchObject({ amount: null });
  });
});
