import { randomUUID } from 'node:crypto';
import {
  Activity,
  type InviteResultDto,
  type LoadRequestCountDto,
  type LoadRequestDto,
  type LoadRequestMineDto,
  type LoadRequestMineItemDto,
  type LoadRequestPage,
  type LoadRequestProductPage,
  type LoadRequestResultDto,
  type ProductDto,
  type StockLevelDto,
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
} from './helpers';

type Who = { auth: { accessToken: string } };

/** Phase 48, happy path: a truck asks, the magasinier decides, stock moves on accept only. */
describe('load requests (phase 48)', () => {
  let t: TestApp;
  let d: RegisteredTenant;
  let cat: TenantCatalog;
  let seq = 0;

  const as = (who: Who) => ({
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
  });

  const seller = async () => {
    const email = uniqueEmail('vendeur');
    const invited = (
      await as(d)
        .post('/users/invite', {
          fullName: `Vendeur ${++seq}`,
          email,
          role: 'SELLER',
          mode: 'PASSWORD',
          password: 'Password123!',
        })
        .expect(201)
    ).body as InviteResultDto;
    const login = (
      await t.http().post('/auth/login').send({ email, password: 'Password123!' }).expect(200)
    ).body as { accessToken: string };
    await t
      .http()
      .post('/auth/password')
      .set(...bearer(login.accessToken))
      .send({ currentPassword: 'Password123!', newPassword: 'Password456!' })
      .expect(200);
    return { id: invited.user.id, auth: login };
  };

  /** Carton of 24 pièces; `stock` pièces opened in the default dépôt. */
  const product = async (designation: string, stock: number) => {
    const piece = cat.units['PIECE']!.id;
    const carton = cat.units['CARTON']!.id;
    const unit = (unitId: string, factorToBase: string, main: boolean) => ({
      unitId,
      factorToBase,
      barcode: null,
      isDefaultSale: main,
      isDefaultPurchase: main,
    });
    const res = await as(d)
      .post('/products', {
        reference: `LR-${Date.now()}-${++seq}`,
        designation,
        baseUnitId: piece,
        tvaRate: '19',
        units: [unit(piece, '1', false), unit(carton, '24', true)],
        prices: [{ unitId: carton, priceLevelId: cat.levels[0]!.id, priceHt: '2400' }],
      })
      .expect(201);
    const id = (res.body as ProductDto).id;
    await as(d)
      .post('/stock/opening', {
        lines: [{ productId: id, unitId: piece, qty: String(stock), unitCost: '80' }],
      })
      .expect(201);
    return { id, piece, carton };
  };

  const levels = async (productId: string) => {
    const l = (await as(d).get(`/stock/${productId}`).expect(200)).body as StockLevelDto;
    return Object.fromEntries((l.byWarehouse ?? []).map((w) => [w.warehouseId, w.qtyBase]));
  };

  beforeAll(async () => {
    t = await createTestApp();
    d = await registerTenant(t, 'Distrib Demandes', { activity: Activity.DISTRIBUTEUR });
    cat = await catalogOf(t, d);
  });
  afterAll(() => t.close());

  it('create, edit, accept with changed quantities, refuse, cancel, count and lists', async () => {
    const v = await seller();
    const truck = (
      await as(d)
        .post('/warehouses', { name: 'Camion D', type: 'VEHICLE', assignedUserId: v.id })
        .expect(201)
    ).body as WarehouseDto;
    const main = ((await as(d).get('/warehouses').expect(200)).body as WarehouseDto[]).find(
      (w) => w.isDefault,
    )!;
    const a = await product('Article A', 480);
    const b = await product('Article B', 240);
    const count = async () =>
      ((await as(d).get('/load-requests/count').expect(200)).body as LoadRequestCountDto).pending;
    const mine = async () =>
      (await as(v).get('/load-requests/mine').expect(200)).body as LoadRequestMineDto;

    const found = (await as(v).get('/load-requests/products?q=Article%20A').expect(200))
      .body as LoadRequestProductPage;
    expect(found.items).toHaveLength(1);
    expect(found.items[0]).toMatchObject({ id: a.id, available: '480.000' });

    const created = (
      await as(v)
        .post('/load-requests', { lines: [{ productId: a.id, unitId: a.carton, qty: '10' }] })
        .expect(201)
    ).body as LoadRequestMineItemDto;
    expect(created).toMatchObject({ status: 'PENDING', version: 1, transfer: null });

    const edited = (
      await as(v)
        .put(`/load-requests/${created.id}`, {
          version: 1,
          note: 'Pour demain',
          lines: [
            { productId: a.id, unitId: a.carton, qty: '10' },
            { productId: b.id, unitId: b.carton, qty: '5' },
          ],
        })
        .expect(200)
    ).body as LoadRequestMineItemDto;
    expect(edited.version).toBe(2);
    expect(edited.lines.map((l) => l.designation)).toEqual(['Article A', 'Article B']);
    expect(await count()).toBe(1);
    expect((await mine()).pending?.id).toBe(created.id);
    const pending = (await as(d).get('/load-requests').expect(200)).body as LoadRequestPage;
    expect(pending.items).toMatchObject([{ id: created.id, lineCount: 2, version: 2 }]);
    // Nothing has moved yet.
    expect((await levels(a.id))[main.id]).toBe('480.000');

    const detail = (await as(d).get(`/load-requests/${created.id}`).expect(200))
      .body as LoadRequestDto;
    expect(detail.lines).toMatchObject([
      { qty: '10.000', factorToBase: '24.000', available: '480.000', loadedQty: null },
      { qty: '5.000', available: '240.000', loadedQty: null },
    ]);

    const accepted = (
      await as(d)
        .post(`/load-requests/${created.id}/accept`, {
          version: 2,
          lines: [
            { productId: a.id, qty: '8' },
            { productId: b.id, qty: '0' },
          ],
        })
        .expect(200)
    ).body as LoadRequestResultDto;
    expect(accepted.warnings).toEqual([]);
    expect(accepted.request.status).toBe('ACCEPTED');
    expect(accepted.request.transfer).toMatchObject({ status: 'VALIDATED' });
    expect(accepted.request.transfer!.number).toMatch(/^TR-\d{4}-000001$/);
    expect(accepted.request.lines.map((l) => [l.qty, l.loadedQty])).toEqual([
      ['10.000', '8.000'],
      ['5.000', '0.000'],
    ]);
    expect(await levels(a.id)).toMatchObject({ [main.id]: '288.000', [truck.id]: '192.000' });
    expect((await levels(b.id))[main.id]).toBe('240.000');

    const oneLine = { lines: [{ productId: b.id, unitId: b.carton, qty: '1' }] };
    const second = (await as(v).post('/load-requests', oneLine).expect(201))
      .body as LoadRequestMineItemDto;
    const refused = (
      await as(d).post(`/load-requests/${second.id}/refuse`, { version: 1, reason: '' }).expect(200)
    ).body as LoadRequestDto;
    expect(refused).toMatchObject({ status: 'REFUSED', refuseReason: null, transfer: null });

    const third = (await as(v).post('/load-requests', oneLine).expect(201))
      .body as LoadRequestMineItemDto;
    const cancelled = (await as(v).post(`/load-requests/${third.id}/cancel`).expect(200))
      .body as LoadRequestMineItemDto;
    expect(cancelled.status).toBe('CANCELLED');

    expect(await count()).toBe(0);
    const after = await mine();
    expect(after.pending).toBeNull();
    expect(after.warehouse?.id).toBe(main.id);
    expect(after.recent.map((r) => r.id)).toEqual([third.id, second.id, created.id]);

    // Handled: the last decided first, page by page.
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const page = (
        await as(d)
          .get(`/load-requests?status=HANDLED&limit=1${cursor ? `&cursor=${cursor}` : ''}`)
          .expect(200)
      ).body as LoadRequestPage;
      ids.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(ids).toEqual([third.id, second.id, created.id]);
  });

  it('without a truck: mine and products are empty, creating is refused', async () => {
    const v = await seller();
    const mine = (await as(v).get('/load-requests/mine').expect(200)).body as LoadRequestMineDto;
    expect(mine).toEqual({ vehicle: null, warehouse: null, pending: null, recent: [] });
    const found = (await as(v).get('/load-requests/products').expect(200))
      .body as LoadRequestProductPage;
    expect(found).toEqual({ items: [], nextCursor: null });
    const a = await product('Article C', 24);
    const res = await as(v)
      .post('/load-requests', { lines: [{ productId: a.id, unitId: a.piece, qty: '1' }] })
      .expect(409);
    expect(res.body).toMatchObject({ code: 'LOAD_REQUEST_NO_TRUCK' });
  });
});
