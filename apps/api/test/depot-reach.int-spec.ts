import { randomUUID } from 'node:crypto';
import {
  Activity,
  type AuditLogDto,
  type AuditLogPage,
  type AuthResponse,
  type CashAccountDto,
  type ClientDto,
  type ClientStatementDto,
  type EmployeeDto,
  type ExpenseCategoryDto,
  type InventoryDto,
  type InviteResultDto,
  type ProductDto,
  type SaleResultDto,
  type StockMovementPage,
  type UnpaidDocumentDto,
  type WarehouseDto,
} from '@erp/shared';
import {
  bearer,
  catalogOf,
  createTestApp,
  registerTenant,
  type RegisteredTenant,
  type TenantCatalog,
  type TestApp,
  uniqueEmail,
  withoutGeoCheck,
} from './helpers';

// The Algiers day, as the API counts it (a UTC date is the next day's from 23:00 UTC).
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date());
type Who = { auth: { accessToken: string } };
interface Member {
  id: string;
  auth: AuthResponse;
}

/** Audit 02, B-5 / B-6 / B-14: what a user reads stays within his dépôts and his documents. */
describe('dépôt reach and seller scope (audit 02)', () => {
  let t: TestApp;
  let d: RegisteredTenant;
  let cat: TenantCatalog;
  let seq = 0;

  let mainId: string;
  let annexe: WarehouseDto;
  let other: WarehouseDto;
  let product: { id: string; carton: string };
  let client: ClientDto;
  let categoryId: string;
  /** Manager who works in the annexe only. */
  let manager: Member;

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

  const invite = async (role: 'SELLER' | 'MANAGER'): Promise<Member> => {
    const email = uniqueEmail(role.toLowerCase());
    const res = await as(d)
      .post(
        '/users/invite',
        {
          fullName: `${role} ${++seq}`,
          email,
          role,
          mode: 'PASSWORD',
          password: 'Password123!',
        },
        null,
      )
      .expect(201);
    const user = (res.body as InviteResultDto).user;
    // A temporary password must be changed first: set a real one straight away.
    const login = await t
      .http()
      .post('/auth/login')
      .send({ email, password: 'Password123!' })
      .expect(200);
    const first = login.body as AuthResponse;
    await t
      .http()
      .post('/auth/password')
      .set(...bearer(first.accessToken))
      .send({ currentPassword: 'Password123!', newPassword: 'Password456!' })
      .expect((r) => {
        if (r.status >= 300) throw new Error(`password change: ${r.status}`);
      });
    const relog = await t
      .http()
      .post('/auth/login')
      .send({ email, password: 'Password456!' })
      .expect(200);
    return { id: user.id, auth: relog.body as AuthResponse };
  };

  const setAccess = (userId: string, access: [string, 'OPERATE' | 'VIEW_STATS'][]) =>
    as(d)
      .put(`/users/${userId}/access`, {
        access: access.map(([warehouseId, level]) => ({ warehouseId, level })),
      })
      .expect(200);

  const warehouse = async (name: string) =>
    (await as(d).post('/warehouses', { name, type: 'SECONDARY' }, null).expect(201))
      .body as WarehouseDto;

  /** A credit sale of one carton to the shared client. */
  const sell = async (who: Who, warehouseId?: string) =>
    (
      await as(who)
        .post('/sales/quick', {
          type: 'BL',
          documentDate: TODAY,
          clientId: client.id,
          lines: [{ productId: product.id, unitId: product.carton, qty: '1' }],
          paidAmount: '0',
          ...(warehouseId ? { warehouseId } : {}),
        })
        .expect(201)
    ).body as SaleResultDto;

  beforeAll(async () => {
    t = await createTestApp();
    d = await registerTenant(t, 'Distrib Portée', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    cat = await catalogOf(t, d);
    await as(d).patch('/tenant/settings', { negativeStockMode: 'ALLOW' }).expect(200);
    const list = (await as(d).get('/warehouses').expect(200)).body as WarehouseDto[];
    mainId = list.find((w) => w.isDefault)!.id;
    annexe = await warehouse('Annexe');
    other = await warehouse('Autre dépôt');

    const piece = cat.units['PIECE']!.id;
    const carton = cat.units['CARTON']!.id;
    const created = await as(d)
      .post(
        '/products',
        {
          reference: `DR-${Date.now()}`,
          designation: 'Article',
          baseUnitId: piece,
          tvaRate: '19',
          units: [
            {
              unitId: piece,
              factorToBase: '1',
              barcode: null,
              isDefaultSale: false,
              isDefaultPurchase: false,
            },
            {
              unitId: carton,
              factorToBase: '24',
              barcode: null,
              isDefaultSale: true,
              isDefaultPurchase: true,
            },
          ],
          prices: cat.levels
            .slice(0, 3)
            .map((l) => ({ unitId: carton, priceLevelId: l.id, priceHt: '2400' })),
        },
        null,
      )
      .expect(201);
    product = { id: (created.body as ProductDto).id, carton };
    client = (await as(d).post('/clients', { code: 'DR1', name: 'Client' }, null).expect(201))
      .body as ClientDto;
    categoryId = (
      (await as(d).get('/expense-categories').expect(200)).body as ExpenseCategoryDto[]
    ).find((c) => c.key === 'OTHER')!.id;

    manager = await invite('MANAGER');
    await setAccess(manager.id, [[annexe.id, 'OPERATE']]);
  });

  afterAll(async () => {
    await t.close();
  });

  describe('B-5: the journal follows the dépôts', () => {
    /** Ids of what was written in one dépôt, by audit entity. */
    interface Written {
      Sale: string;
      Expense: string;
      Inventory: string;
      CashAccount: string;
      Employee: string;
    }
    let inAnnexe: Written;
    let inMain: Written;
    let toAnnexe: string;
    let elsewhere: string;
    let adjustmentWarehouses: string[];

    const write = async (warehouseId: string): Promise<Written> => {
      const sale = await sell(d, warehouseId);
      const expense = (
        await as(d)
          .post('/expenses', { categoryId, amount: '700', mode: 'ESPECES', warehouseId })
          .expect(201)
      ).body as { id: string };
      const inventory = (await as(d).post('/inventories', { warehouseId }).expect(201))
        .body as InventoryDto;
      const account = (
        await as(d)
          .post('/cash-accounts', { name: `Compte ${++seq}`, type: 'BANQUE', warehouseId }, null)
          .expect(201)
      ).body as CashAccountDto;
      const employee = (
        await as(d)
          .post(
            '/employees',
            {
              fullName: `Employé ${++seq}`,
              hireDate: '2026-01-01',
              contract: 'CDI',
              warehouseId,
            },
            null,
          )
          .expect(201)
      ).body as EmployeeDto;
      await as(d)
        .post('/stock/adjustments', {
          warehouseId,
          reason: 'ERREUR',
          lines: [{ productId: product.id, unitId: product.carton, qty: '1' }],
        })
        .expect(201);
      return {
        Sale: sale.sale.id,
        Expense: expense.id,
        Inventory: inventory.id,
        CashAccount: account.id,
        Employee: employee.id,
      };
    };

    const transfer = async (fromWarehouseId: string, toWarehouseId: string) =>
      (
        (
          await as(d)
            .post('/stock-transfers', {
              type: 'TRANSFER',
              fromWarehouseId,
              toWarehouseId,
              lines: [{ productId: product.id, unitId: product.carton, qty: '1' }],
            })
            .expect(201)
        ).body as { id: string }
      ).id;

    /** Every page of the journal, two lines at a time, so the cursor is walked too. */
    const journal = async (who: Who, extra = ''): Promise<AuditLogDto[]> => {
      const rows: AuditLogDto[] = [];
      let cursor: string | null = null;
      do {
        const url: string = `/audit-logs?limit=2${extra}${cursor ? `&cursor=${cursor}` : ''}`;
        const page = (await as(who).get(url).expect(200)).body as AuditLogPage;
        rows.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor);
      return rows;
    };

    beforeAll(async () => {
      inAnnexe = await write(annexe.id);
      inMain = await write(mainId);
      toAnnexe = await transfer(mainId, annexe.id);
      elsewhere = await transfer(mainId, other.id);
      // Only the dépôt principal has a rent contract: its entity must not be a facet.
      await as(d)
        .post(
          '/rent-contracts',
          {
            warehouseId: mainId,
            landlordName: 'Bailleur',
            amount: '1000',
            period: 'MONTHLY',
            startDate: '2026-01-01',
          },
          null,
        )
        .expect(201);
      adjustmentWarehouses = [annexe.id, mainId];
    });

    it('shows the manager of the annexe its lines and none of another dépôt', async () => {
      const rows = await journal(manager);
      const seen = (entity: string) =>
        rows.filter((r) => r.entity === entity).map((r) => r.entityId);
      for (const [entity, id] of Object.entries(inAnnexe)) expect(seen(entity)).toContain(id);
      for (const [entity, id] of Object.entries(inMain)) expect(seen(entity)).not.toContain(id);
      expect(seen('StockTransfer')).toContain(toAnnexe);
      expect(seen('StockTransfer')).not.toContain(elsewhere);
      expect(seen('RentContract')).toEqual([]);
      expect(seen('Warehouse')).not.toContain(other.id);
      const adjusted = rows
        .filter((r) => r.entity === 'Stock')
        .map((r) => (r.after as { warehouseId: string }).warehouseId);
      expect(adjusted).toEqual([adjustmentWarehouses[0]]);
      // Company-wide lines stay.
      expect(seen('Client')).toContain(client.id);
      expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    });

    it('applies the filters inside the reach, newest first', async () => {
      const rows = await journal(manager, `&entity=Sale&from=${TODAY}&to=${TODAY}`);
      expect(new Set(rows.map((r) => r.entityId))).toEqual(new Set([inAnnexe.Sale]));
      const dates = rows.map((r) => r.createdAt);
      expect(dates).toEqual([...dates].sort().reverse());
    });

    it('shows the owner everything', async () => {
      const rows = await journal(d);
      const ids = new Set(rows.map((r) => r.entityId));
      const written: string[] = [inAnnexe, inMain].flatMap((w) => Object.values(w) as string[]);
      for (const id of [...written, elsewhere]) {
        expect(ids).toContain(id);
      }
    });

    it('offers as filters only what the reader can list', async () => {
      const facets = (await as(manager).get('/audit-logs/facets').expect(200)).body as {
        entities: string[];
        actions: string[];
      };
      const rows = await journal(manager);
      expect(facets.entities).toEqual([...new Set(rows.map((r) => r.entity))].sort());
      expect(facets.actions).toEqual([...new Set(rows.map((r) => r.action))].sort());
      expect(facets.entities).not.toContain('RentContract');
      const all = (await as(d).get('/audit-logs/facets').expect(200)).body as {
        entities: string[];
      };
      expect(all.entities).toContain('RentContract');
    });
  });

  describe('B-6: statistics access reads no document', () => {
    /** Sees the annexe's figures and works nowhere. */
    let viewer: Member;
    let annexeSale: SaleResultDto;
    let otherSale: SaleResultDto;
    const period = `from=${TODAY}&to=${TODAY}`;

    beforeAll(async () => {
      annexeSale = await sell(d, annexe.id);
      otherSale = await sell(d, other.id);
      viewer = await invite('MANAGER');
      await setAccess(viewer.id, [[annexe.id, 'VIEW_STATS']]);
    });

    it('refuses the statement, the unpaid documents and the users', async () => {
      await as(viewer).get(`/clients/${client.id}/statement?${period}`).expect(404);
      await as(viewer).get(`/clients/${client.id}/statement/pdf?${period}`).expect(404);
      await as(viewer)
        .post('/share-links', { docType: 'RELEVE', docId: client.id, from: TODAY, to: TODAY }, null)
        .expect(404);
      await as(viewer).get(`/clients/${client.id}/unpaid-documents`).expect(404);
      await as(viewer).get('/users').expect(403);
      await as(viewer).get(`/users/${manager.id}`).expect(404);
    });

    it('refuses single documents, supplier payments included', async () => {
      const supplier = (await as(d).post('/suppliers', { name: 'Fournisseur' }, null).expect(201))
        .body as { id: string };
      const paid = (
        await as(d)
          .post('/supplier-payments', {
            supplierId: supplier.id,
            amount: '10',
            mode: 'ESPECES',
            warehouseId: annexe.id,
          })
          .expect(201)
      ).body as { id: string };
      await as(viewer).get(`/sales/${annexeSale.sale.id}`).expect(404);
      await as(viewer).get(`/supplier-payments/${paid.id}`).expect(404);
      await as(viewer).get('/supplier-payments').expect(403);
      await as(manager).get(`/supplier-payments/${paid.id}`).expect(200);
    });

    it('lists as unpaid only the documents of the dépôts he works in', async () => {
      const url = `/clients/${client.id}/unpaid-documents`;
      const mine = (await as(manager).get(url).expect(200)).body as UnpaidDocumentDto[];
      const ids = mine.map((u) => u.saleId);
      expect(ids).toContain(annexeSale.sale.id);
      expect(ids).not.toContain(otherSale.sale.id);
      const all = (await as(d).get(url).expect(200)).body as UnpaidDocumentDto[];
      expect(all.map((u) => u.saleId)).toEqual(
        expect.arrayContaining([annexeSale.sale.id, otherSale.sale.id]),
      );

      // The relevé stays whole: the other dépôt's line is there, without a link.
      const statement = (
        await as(manager).get(`/clients/${client.id}/statement?${period}`).expect(200)
      ).body as ClientStatementDto;
      const line = statement.entries.find((e) => e.label === otherSale.sale.number)!;
      expect(line).toMatchObject({ reduced: true, refId: null });
      await as(manager).get('/users').expect(200);
      await as(manager).get(`/users/${viewer.id}`).expect(200);
    });
  });

  describe('B-14: the stock card under ASSIGNED_ONLY', () => {
    let first: Member;
    let second: Member;
    let mine: SaleResultDto;
    let theirs: SaleResultDto;
    let theirReturn: { id: string; number: string };

    const card = async (who: Who) =>
      (await as(who).get(`/stock/${product.id}/movements?limit=100`).expect(200))
        .body as StockMovementPage;

    beforeAll(async () => {
      first = await invite('SELLER');
      second = await invite('SELLER');
      for (const s of [first, second]) await setAccess(s.id, [[annexe.id, 'OPERATE']]);
      await as(d).patch('/tenant/settings', { sellerScope: 'ASSIGNED_ONLY' }).expect(200);
      const clientOf = async (sellerId: string) =>
        (
          await as(d)
            .post(
              '/clients',
              { code: `DR${++seq}`, name: `Client ${seq}`, assignedSellerId: sellerId },
              null,
            )
            .expect(201)
        ).body as ClientDto;
      const sellTo = async (who: Member) => {
        client = await clientOf(who.id);
        return sell(who, annexe.id);
      };
      const shared = client;
      mine = await sellTo(first);
      theirs = await sellTo(second);
      client = shared;
      const returned = await as(d)
        .post(`/sales/${theirs.sale.id}/returns`, {
          disposition: 'RESTOCK',
          reason: 'client',
          lines: [{ saleLineId: theirs.sale.lines[0]!.id, qty: '1' }],
        })
        .expect(201);
      theirReturn = (returned.body as SaleResultDto).sale.returns[0]!;
    });

    it("keeps another seller's movements, without the document id and number", async () => {
      const page = await card(first);
      const own = page.items.find((m) => m.refId === mine.sale.id)!;
      expect(own).toMatchObject({ refType: 'Sale', note: mine.sale.number });
      const ids = page.items.map((m) => m.refId);
      const notes = page.items.map((m) => m.note);
      for (const id of [theirs.sale.id, theirReturn.id]) expect(ids).not.toContain(id);
      for (const n of [theirs.sale.number, theirReturn.number]) expect(notes).not.toContain(n);
      const all = await card(d);
      const hidden = all.items.find((m) => m.refId === theirs.sale.id)!;
      expect(page.items.find((m) => m.id === hidden.id)).toMatchObject({
        qtyBase: hidden.qtyBase,
        createdAt: hidden.createdAt,
        warehouseId: annexe.id,
        refType: 'Sale',
        refId: null,
        note: null,
      });
      expect(all.items.map((m) => m.refId)).toContain(theirReturn.id);
    });

    it('gives the seller his own documents', async () => {
      const page = await card(second);
      expect(page.items.map((m) => m.refId)).toEqual(
        expect.arrayContaining([theirs.sale.id, theirReturn.id]),
      );
      expect(page.items.map((m) => m.refId)).not.toContain(mine.sale.id);
    });
  });
});
