import { randomUUID } from 'node:crypto';
import {
  Activity,
  type ApiError,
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
  type StockTransferPage,
  type StockTransferResultDto,
  type WarehouseDto,
} from '@erp/shared';
import { tenantContext } from '../src/common/tenant-context';
import { ReconcileService } from '../src/reconcile/reconcile.service';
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

type Who = { auth: { accessToken: string } };
type Member = Who & { id: string };
type Item = { id: string; piece: string; carton: string };

/** Keys no load request answer may carry: a vendeur or livreur never sees money figures. */
const FORBIDDEN_KEY = /cost|cump|avg|margin|value|price/i;
/** Rounds of each race, so both orderings get a chance to happen. */
const ROUNDS = 6;

/**
 * Head start per round, in ms, for [the first call, the second]. The first two rounds make
 * each side win once for certain; the others are sent together or nearly so.
 */
const STAGGER: [number, number][] = [
  [200, 0],
  [0, 200],
  [0, 0],
  [0, 5],
  [0, 10],
  [0, 20],
];

/** Sends both calls of a race; answers in the order the calls were given. */
const race = <A, B>(round: number, a: () => PromiseLike<A>, b: () => PromiseLike<B>) => {
  const after = <T>(ms: number, call: () => PromiseLike<T>) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms)).then(call);
  const [delayA, delayB] = STAGGER[round]!;
  return Promise.all([after(delayA, a), after(delayB, b)]);
};

/** Phase 48: a truck asks, the magasinier decides, stock moves on accept only. */
describe('load requests (phase 48)', () => {
  let t: TestApp;
  let d: RegisteredTenant;
  let cat: TenantCatalog;
  let seq = 0;
  let logins = 0;

  const as = (who: Who) => ({
    get: (url: string) =>
      t
        .http()
        .get(url)
        .set(...bearer(who.auth.accessToken)),
    post: (url: string, body: object = {}, key: string = randomUUID()) =>
      t
        .http()
        .post(url)
        .set(...bearer(who.auth.accessToken))
        .set('Idempotency-Key', key)
        .send(body),
    patch: (url: string, body: object) =>
      t
        .http()
        .patch(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
    put: (url: string, body: object) =>
      t
        .http()
        .put(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
  });

  /** Every answer given to a load request route, to walk at the end for money keys. */
  const answers: { url: string; body: unknown }[] = [];
  const keep = <T>(url: string, res: { body: unknown }): T => {
    answers.push({ url, body: res.body });
    return res.body as T;
  };
  const errorOf = (res: { body: unknown }) => res.body as ApiError;

  const member = async (
    role: 'SELLER' | 'LIVREUR' | 'PREVENDEUR' | 'STOREKEEPER',
    who: RegisteredTenant = d,
  ): Promise<Member> => {
    const email = uniqueEmail(role.toLowerCase());
    const invited = (
      await as(who)
        .post('/users/invite', {
          fullName: `${role} ${++seq}`,
          email,
          role,
          mode: 'PASSWORD',
          password: 'Password123!',
        })
        .expect(201)
    ).body as InviteResultDto;
    const login = (
      await t
        .http()
        .post('/auth/login')
        // Each login from its own address: the login limiter is not what is tested here.
        .set('X-Forwarded-For', `10.48.0.${++logins}`)
        .send({ email, password: 'Password123!' })
        .expect(200)
    ).body as { accessToken: string };
    await t
      .http()
      .post('/auth/password')
      .set(...bearer(login.accessToken))
      .send({ currentPassword: 'Password123!', newPassword: 'Password456!' })
      .expect(200);
    return { id: invited.user.id, auth: login };
  };

  const createWarehouse = async (body: object, who: RegisteredTenant = d) =>
    (await as(who).post('/warehouses', body).expect(201)).body as WarehouseDto;

  const mainOf = async (who: RegisteredTenant = d) =>
    ((await as(who).get('/warehouses').expect(200)).body as WarehouseDto[]).find(
      (w) => w.isDefault,
    )!;

  const truckFor = (driver: Member, who: RegisteredTenant = d) =>
    createWarehouse({ name: `Camion ${++seq}`, type: 'VEHICLE', assignedUserId: driver.id }, who);

  /** A driver (vendeur unless said) with a truck of the given dépôt (default when omitted). */
  const rig = async (role: 'SELLER' | 'LIVREUR' = 'SELLER', parentId?: string) => {
    const v = await member(role);
    const truck = await truckFor(v);
    if (parentId) {
      await as(d).patch(`/warehouses/${truck.id}`, { parentWarehouseId: parentId }).expect(200);
    }
    return { v, truck };
  };

  /** Carton of 24 pièces; `stock` pièces opened in the default dépôt. */
  const product = async (
    stock: number,
    opts: { designation?: string; brandId?: string; who?: RegisteredTenant } = {},
  ): Promise<Item> => {
    const who = opts.who ?? d;
    const c = who === d ? cat : await catalogOf(t, who);
    const piece = c.units['PIECE']!.id;
    const carton = c.units['CARTON']!.id;
    const unit = (unitId: string, factorToBase: string, main: boolean) => ({
      unitId,
      factorToBase,
      barcode: null,
      isDefaultSale: main,
      isDefaultPurchase: main,
    });
    const n = ++seq;
    const res = await as(who)
      .post('/products', {
        reference: `LR-${Date.now()}-${n}`,
        designation: opts.designation ?? `Article ${String(n).padStart(4, '0')}`,
        baseUnitId: piece,
        brandId: opts.brandId,
        tvaRate: '19',
        units: [unit(piece, '1', false), unit(carton, '24', true)],
        prices: [{ unitId: carton, priceLevelId: c.levels[0]!.id, priceHt: '2400' }],
      })
      .expect(201);
    const id = (res.body as ProductDto).id;
    if (stock > 0) {
      await as(who)
        .post('/stock/opening', {
          lines: [{ productId: id, unitId: piece, qty: String(stock), unitCost: '80' }],
        })
        .expect(201);
    }
    return { id, piece, carton };
  };

  /** Company total and the split per dépôt, as the owner sees them. */
  const stockOf = async (productId: string, who: RegisteredTenant = d) => {
    const l = (await as(who).get(`/stock/${productId}`).expect(200)).body as StockLevelDto;
    return {
      total: l.qtyBase,
      by: Object.fromEntries((l.byWarehouse ?? []).map((w) => [w.warehouseId, w.qtyBase])),
    };
  };

  const sql = <T>(query: TemplateStringsArray, ...values: unknown[]) =>
    tenantContext.runAsSystem(() => t.prisma.db.$queryRaw<T>(query, ...values));

  /** What a request must not touch before acceptance: movements, transfers, TR counter. */
  const books = async (who: RegisteredTenant = d) => {
    const [row] = await sql<{ movements: number; transfers: number; tr: number }[]>`
      SELECT
        (SELECT COUNT(*)::int FROM stock_movements WHERE "tenantId" = ${who.tenantId}::uuid)
          AS movements,
        (SELECT COUNT(*)::int FROM stock_transfers WHERE "tenantId" = ${who.tenantId}::uuid)
          AS transfers,
        (SELECT COALESCE(SUM("lastNumber"), 0)::int FROM document_sequences
          WHERE "tenantId" = ${who.tenantId}::uuid AND "docType" = 'TR') AS tr`;
    return row!;
  };

  const trNumber = (n: number): unknown => expect.stringMatching(new RegExp(`^TR-\\d{4}-0*${n}$`));

  const line = (p: Item, cartons: string) => ({ productId: p.id, unitId: p.carton, qty: cartons });
  const all = (p: Item, cartons: string) => ({ productId: p.id, qty: cartons });

  // Requester routes.
  const create = (v: Who, lines: object[], extra: object = {}, key: string = randomUUID()) =>
    as(v).post('/load-requests', { lines, ...extra }, key);
  const created = async (v: Who, lines: object[]) =>
    keep<LoadRequestMineItemDto>('create', await create(v, lines).expect(201));
  const edit = (v: Who, id: string, version: number, lines: object[], extra: object = {}) =>
    as(v).put(`/load-requests/${id}`, { version, lines, ...extra });
  const cancel = (v: Who, id: string, body: object = {}) =>
    as(v).post(`/load-requests/${id}/cancel`, body);
  const mine = async (v: Who) =>
    keep<LoadRequestMineDto>('mine', await as(v).get('/load-requests/mine').expect(200));
  const search = async (v: Who, query = '') =>
    keep<LoadRequestProductPage>(
      'products',
      await as(v).get(`/load-requests/products?limit=100${query}`).expect(200),
    );

  // Magasinier routes.
  const accept = (
    who: Who,
    id: string,
    version: number,
    lines: object[],
    key: string = randomUUID(),
  ) => as(who).post(`/load-requests/${id}/accept`, { version, lines }, key);
  const refuse = (who: Who, id: string, version = 1, reason?: string) =>
    as(who).post(`/load-requests/${id}/refuse`, { version, reason });
  const detail = async (id: string, who: Who = d) =>
    keep<LoadRequestDto>('get', await as(who).get(`/load-requests/${id}`).expect(200));
  const list = async (query = '', who: Who = d) =>
    keep<LoadRequestPage>('list', await as(who).get(`/load-requests${query}`).expect(200));
  const count = async (who: Who = d) =>
    keep<LoadRequestCountDto>('count', await as(who).get('/load-requests/count').expect(200))
      .pending;

  const setMode = (mode: 'ALLOW' | 'WARN' | 'BLOCK') =>
    as(d).patch('/tenant/settings', { negativeStockMode: mode }).expect(200);

  const transferAction = (id: string, action: 'validate' | 'cancel', body: object = {}) =>
    as(d).post(`/stock-transfers/${id}/${action}`, body);

  beforeAll(async () => {
    t = await createTestApp();
    d = await registerTenant(t, 'Distrib Demandes', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    cat = await catalogOf(t, d);
  });
  afterAll(() => t.close());

  // A failed test must not leave a request open for the next one.
  afterEach(async () => {
    for (const r of (await list('?limit=100')).items) await refuse(d, r.id, r.version);
  });

  // ------------------------------------------------------------------ no effect before accept

  it('create, edit, cancel and refuse move no stock and take no TR number', async () => {
    const { v, truck } = await rig();
    const main = await mainOf();
    const a = await product(480);
    const before = await books();

    const first = await created(v, [line(a, '10')]);
    expect(first).toMatchObject({ status: 'PENDING', version: 1, transfer: null });
    const edited = keep<LoadRequestMineItemDto>(
      'edit',
      await edit(v, first.id, 1, [line(a, '12')], { note: 'Pour demain' }).expect(200),
    );
    expect(edited).toMatchObject({ version: 2, note: 'Pour demain' });
    expect(edited.lines).toMatchObject([{ qty: '12.000', loadedQty: null }]);
    expect(await count()).toBe(1);
    const cancelled = keep<LoadRequestMineItemDto>('cancel', await cancel(v, first.id).expect(200));
    expect(cancelled.status).toBe('CANCELLED');

    const second = await created(v, [line(a, '1')]);
    const refused = keep<LoadRequestDto>('refuse', await refuse(d, second.id, 1, '').expect(200));
    expect(refused).toMatchObject({ status: 'REFUSED', refuseReason: null, transfer: null });

    expect(await books()).toEqual(before);
    expect(before.tr).toBe(0);
    expect(await stockOf(a.id)).toEqual({
      total: '480.000',
      by: expect.objectContaining({ [main.id]: '480.000' }) as unknown,
    });
    expect((await stockOf(a.id)).by[truck.id] ?? '0.000').toBe('0.000');
    expect(await count()).toBe(0);
  });

  // ------------------------------------------------------------------ accept

  it('accept with changed quantities and a 0 line: levels, movements, one TR number', async () => {
    const { v, truck } = await rig();
    const main = await mainOf();
    const a = await product(480, { designation: 'Accept A' });
    const b = await product(240, { designation: 'Accept B' });
    const found = await search(v, '&q=Accept%20A');
    expect(found.items).toMatchObject([{ id: a.id, available: '480.000' }]);
    const before = await books();

    const request = await created(v, [line(a, '10'), line(b, '5')]);
    const open = await detail(request.id);
    expect(open.lines).toMatchObject([
      { qty: '10.000', factorToBase: '24.000', available: '480.000', loadedQty: null },
      { qty: '5.000', available: '240.000', loadedQty: null },
    ]);

    const done = keep<LoadRequestResultDto>(
      'accept',
      await accept(d, request.id, 1, [all(a, '8'), all(b, '0')]).expect(200),
    );
    expect(done.warnings).toEqual([]);
    expect(done.request.status).toBe('ACCEPTED');
    expect(done.request.transfer).toMatchObject({
      status: 'VALIDATED',
      number: trNumber(before.tr + 1),
    });
    // Asked quantities are unchanged, loaded ones are beside them.
    expect(done.request.lines.map((l) => [l.qty, l.loadedQty])).toEqual([
      ['10.000', '8.000'],
      ['5.000', '0.000'],
    ]);
    expect(await stockOf(a.id)).toMatchObject({
      total: '480.000',
      by: { [main.id]: '288.000', [truck.id]: '192.000' },
    });
    expect((await stockOf(b.id)).total).toBe('240.000');
    expect((await stockOf(b.id)).by[main.id]).toBe('240.000');
    // One TRANSFER_OUT and one TRANSFER_IN: the line at 0 writes nothing.
    expect(await books()).toEqual({
      movements: before.movements + 2,
      transfers: before.transfers + 1,
      tr: before.tr + 1,
    });
    const [row] = await sql<{ transferId: string; lines: number }[]>`
      SELECT r."transferId",
        (SELECT COUNT(*)::int FROM stock_transfer_lines l WHERE l."transferId" = r."transferId")
          AS lines
      FROM load_requests r WHERE r.id = ${request.id}::uuid`;
    expect(row).toEqual({ transferId: done.request.transfer!.id, lines: 1 });
    expect((await mine(v)).recent[0]).toMatchObject({ id: request.id, status: 'ACCEPTED' });
  });

  it('a replayed create or accept with the same key makes one request and one chargement', async () => {
    const { v, truck } = await rig();
    const a = await product(240);
    const before = await books();
    const createKey = randomUUID();
    const one = await create(v, [line(a, '2')], {}, createKey).expect(201);
    const two = await create(v, [line(a, '2')], {}, createKey).expect(201);
    expect(two.body).toEqual(one.body);
    const { id } = one.body as LoadRequestMineItemDto;
    const [n] = await sql<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM load_requests WHERE "vehicleId" = ${truck.id}::uuid`;
    expect(n!.n).toBe(1);

    const acceptKey = randomUUID();
    const first = await accept(d, id, 1, [all(a, '2')], acceptKey).expect(200);
    const replay = await accept(d, id, 1, [all(a, '2')], acceptKey).expect(200);
    expect(replay.body).toEqual(first.body);
    expect(await books()).toEqual({
      movements: before.movements + 2,
      transfers: before.transfers + 1,
      tr: before.tr + 1,
    });
    expect((await stockOf(a.id)).by[truck.id]).toBe('48.000');
  });

  it('accept refuses a missing, extra or duplicate product and all 0; still PENDING', async () => {
    const { v } = await rig();
    const a = await product(240);
    const b = await product(240);
    const other = await product(240);
    const request = await created(v, [line(a, '2'), line(b, '3')]);
    const before = await books();
    const cases: [object[], string, object | null][] = [
      [[all(a, '2')], 'VALIDATION_FAILED', { rule: 'lines_mismatch' }],
      [
        [all(a, '2'), all(b, '3'), all(other, '1')],
        'VALIDATION_FAILED',
        { rule: 'lines_mismatch' },
      ],
      [[all(a, '2'), all(other, '1')], 'VALIDATION_FAILED', { rule: 'lines_mismatch' }],
      [[all(a, '2'), all(a, '3')], 'VALIDATION_FAILED', null],
      [[all(a, '0'), all(b, '0')], 'LOAD_REQUEST_EMPTY', null],
    ];
    for (const [lines, code, details] of cases) {
      const res = await accept(d, request.id, 1, lines).expect(400);
      expect(errorOf(res).code).toBe(code);
      if (details) expect(errorOf(res).details).toEqual(details);
      expect(await detail(request.id)).toMatchObject({
        status: 'PENDING',
        version: 1,
        transfer: null,
      });
    }
    expect(await books()).toEqual(before);
    expect((await stockOf(a.id)).total).toBe('240.000');
  });

  it('BLOCK with short stock writes nothing; WARN and ALLOW behave as a normal chargement', async () => {
    const { v, truck } = await rig();
    const main = await mainOf();
    for (const mode of ['BLOCK', 'WARN', 'ALLOW'] as const) {
      await setMode(mode);
      const asked = await product(24);
      const normal = await product(24);

      // The reference: the same quantities through a normal chargement.
      const draft = (
        await as(d)
          .post('/stock-transfers', {
            type: 'LOAD',
            fromWarehouseId: main.id,
            toWarehouseId: truck.id,
            lines: [line(normal, '5')],
          })
          .expect(201)
      ).body as { id: string };
      const reference = await transferAction(draft.id, 'validate');

      const request = await created(v, [line(asked, '5')]);
      const before = await books();
      const res = await accept(d, request.id, 1, [all(asked, '5')]);
      expect(res.status).toBe(reference.status);

      if (mode === 'BLOCK') {
        expect(res.status).toBe(409);
        expect(errorOf(res).code).toBe('STOCK_INSUFFICIENT');
        expect(await books()).toEqual(before);
        expect(await detail(request.id)).toMatchObject({
          status: 'PENDING',
          version: 1,
          transfer: null,
        });
        expect((await stockOf(asked.id)).by[main.id]).toBe('24.000');
        const [audit] = await sql<{ n: number }[]>`
          SELECT COUNT(*)::int AS n FROM audit_logs
          WHERE "entityId" = ${request.id} AND action = 'LOAD_REQUEST_ACCEPTED'`;
        expect(audit!.n).toBe(0);
        await refuse(d, request.id).expect(200);
      } else {
        expect(res.status).toBe(200);
        const got = keep<LoadRequestResultDto>('accept', res).warnings;
        const expected = (reference.body as StockTransferResultDto).warnings;
        expect(got).toHaveLength(mode === 'WARN' ? 1 : expected.length);
        expect(got.map((w) => ({ ...w, productId: null }))).toEqual(
          expected.map((w) => ({ ...w, productId: null })),
        );
        const after = await stockOf(asked.id);
        expect(after.total).toBe('24.000');
        expect(after.by[main.id]).toBe('-96.000');
        expect(after.by[truck.id]).toBe('120.000');
        expect((await books()).tr).toBe(before.tr + 1);
      }
    }
    await setMode('WARN');
  });

  it('a cancelled chargement leaves the request ACCEPTED and shows CANCELLED', async () => {
    const { v, truck } = await rig();
    const main = await mainOf();
    const a = await product(240);
    const request = await created(v, [line(a, '2')]);
    const done = (await accept(d, request.id, 1, [all(a, '2')]).expect(200))
      .body as LoadRequestResultDto;
    const transferId = done.request.transfer!.id;
    await transferAction(transferId, 'cancel', { reason: 'Erreur de camion' }).expect(200);

    const after = await detail(request.id);
    expect(after).toMatchObject({
      status: 'ACCEPTED',
      transfer: { id: transferId, status: 'CANCELLED', number: done.request.transfer!.number },
    });
    expect((await mine(v)).recent[0]).toMatchObject({
      id: request.id,
      status: 'ACCEPTED',
      transfer: { status: 'CANCELLED' },
    });
    expect((await mine(v)).pending).toBeNull();
    expect(await count()).toBe(0);
    const stock = await stockOf(a.id);
    expect(stock.by[main.id]).toBe('240.000');
    expect(stock.by[truck.id]).toBe('0.000');
    const res = await accept(d, request.id, 1, [all(a, '2')]).expect(409);
    expect(errorOf(res)).toMatchObject({
      code: 'LOAD_REQUEST_NOT_PENDING',
      details: { status: 'ACCEPTED' },
    });
  });

  // ------------------------------------------------------------------ races

  it('creates at once: one PENDING, the others ALREADY_OPEN with its id, never 500', async () => {
    const { v, truck } = await rig();
    const a = await product(240);
    for (let round = 0; round < ROUNDS; round++) {
      const results = await Promise.all([1, 2, 3].map(() => create(v, [line(a, '1')])));
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
      const winner = results.find((r) => r.status === 201)!.body as LoadRequestMineItemDto;
      for (const r of results.filter((x) => x.status === 409)) {
        expect(errorOf(r)).toMatchObject({
          code: 'LOAD_REQUEST_ALREADY_OPEN',
          details: { id: winner.id },
        });
      }
      const [n] = await sql<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM load_requests
        WHERE "vehicleId" = ${truck.id}::uuid AND status = 'PENDING'`;
      expect(n!.n).toBe(1);
      await cancel(v, winner.id).expect(200);
    }
  });

  it('accept against edit: the edit wins (LOAD_REQUEST_CHANGED) or the accept wins', async () => {
    const { v, truck } = await rig();
    const a = await product(2400);
    const winners = new Set<string>();
    let onTruck = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const request = await created(v, [line(a, '1')]);
      const before = await books();
      const [accepted, edited] = await race(
        round,
        () => accept(d, request.id, 1, [all(a, '1')]),
        () => edit(v, request.id, 1, [line(a, '2')]),
      );
      winners.add(accepted.status === 200 ? 'accept' : 'edit');
      const state = await detail(request.id);
      if (accepted.status === 200) {
        expect(edited.status).toBe(409);
        expect(errorOf(edited).code).toBe('LOAD_REQUEST_NOT_PENDING');
        expect(state).toMatchObject({ status: 'ACCEPTED', version: 1 });
        expect(state.lines).toMatchObject([{ qty: '1.000', loadedQty: '1.000' }]);
        onTruck += 24;
        expect(await books()).toEqual({
          movements: before.movements + 2,
          transfers: before.transfers + 1,
          tr: before.tr + 1,
        });
      } else {
        expect(edited.status).toBe(200);
        expect(accepted.status).toBe(409);
        expect(errorOf(accepted)).toMatchObject({
          code: 'LOAD_REQUEST_CHANGED',
          details: { version: 2 },
        });
        expect(state).toMatchObject({ status: 'PENDING', version: 2, transfer: null });
        expect(state.lines).toMatchObject([{ qty: '2.000', loadedQty: null }]);
        expect(await books()).toEqual(before);
        await refuse(d, request.id, 2).expect(200);
      }
      const stock = await stockOf(a.id);
      expect(stock.total).toBe('2400.000');
      expect(stock.by[truck.id] ?? '0.000').toBe(`${onTruck}.000`);
    }
    expect([...winners].sort()).toEqual(['accept', 'edit']);
  });

  it('accept against accept: one chargement, the other gets LOAD_REQUEST_NOT_PENDING', async () => {
    const { v, truck } = await rig();
    const keeper = await member('STOREKEEPER');
    const a = await product(2400);
    for (let round = 0; round < ROUNDS; round++) {
      const request = await created(v, [line(a, '1')]);
      const before = await books();
      const results = await Promise.all([
        accept(d, request.id, 1, [all(a, '1')]),
        accept(keeper, request.id, 1, [all(a, '1')]),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(errorOf(results.find((r) => r.status === 409)!)).toMatchObject({
        code: 'LOAD_REQUEST_NOT_PENDING',
        details: { status: 'ACCEPTED' },
      });
      expect(await books()).toEqual({
        movements: before.movements + 2,
        transfers: before.transfers + 1,
        tr: before.tr + 1,
      });
      expect((await stockOf(a.id)).by[truck.id]).toBe(`${24 * (round + 1)}.000`);
    }
  });

  it('accept against cancel: exactly one wins and the stock matches it', async () => {
    const { v, truck } = await rig();
    const a = await product(2400);
    const winners = new Set<string>();
    let onTruck = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const request = await created(v, [line(a, '1')]);
      const before = await books();
      const [accepted, cancelled] = await race(
        round,
        () => accept(d, request.id, 1, [all(a, '1')]),
        () => cancel(v, request.id),
      );
      winners.add(accepted.status === 200 ? 'accept' : 'cancel');
      expect([accepted.status, cancelled.status].sort()).toEqual([200, 409]);
      const loser = accepted.status === 200 ? cancelled : accepted;
      expect(errorOf(loser).code).toBe('LOAD_REQUEST_NOT_PENDING');
      if (accepted.status === 200) {
        onTruck += 24;
        expect((await detail(request.id)).status).toBe('ACCEPTED');
        expect((await books()).tr).toBe(before.tr + 1);
      } else {
        expect(await detail(request.id)).toMatchObject({ status: 'CANCELLED', transfer: null });
        expect(await books()).toEqual(before);
      }
      expect((await stockOf(a.id)).by[truck.id] ?? '0.000').toBe(`${onTruck}.000`);
    }
    expect([...winners].sort()).toEqual(['accept', 'cancel']);
  });

  // ------------------------------------------------------------------ permissions and reach

  it('a vendeur with LOAD_REQUEST only gets 403 on every transfer route and on deciding', async () => {
    const { v, truck } = await rig();
    const main = await mainOf();
    const a = await product(240);
    const request = await created(v, [line(a, '1')]);
    const draftBody = {
      type: 'LOAD',
      fromWarehouseId: main.id,
      toWarehouseId: truck.id,
      lines: [line(a, '1')],
    };
    const draft = (await as(d).post('/stock-transfers', draftBody).expect(201)).body as {
      id: string;
    };
    const before = await books();
    const calls = [
      () => as(v).get('/stock-transfers'),
      () => as(v).get(`/stock-transfers/${draft.id}`),
      () => as(v).post('/stock-transfers', draftBody),
      () => as(v).put(`/stock-transfers/${draft.id}`, draftBody),
      () => as(v).post(`/stock-transfers/${draft.id}/validate`),
      () => as(v).post(`/stock-transfers/${draft.id}/cancel`, { reason: 'Non' }),
      () => accept(v, request.id, 1, [all(a, '1')]),
      () => refuse(v, request.id),
      () => as(v).get('/load-requests'),
      () => as(v).get('/load-requests/count'),
      () => as(v).get(`/load-requests/${request.id}`),
    ];
    for (const call of calls) await call().expect(403);
    expect(await books()).toEqual(before);
    expect((await detail(request.id)).status).toBe('PENDING');
    expect(
      ((await as(d).get('/stock-transfers').expect(200)).body as StockTransferPage).items,
    ).toEqual(expect.arrayContaining([expect.objectContaining({ id: draft.id, status: 'DRAFT' })]));
  });

  it('PREVENDEUR and STOREKEEPER get 403 on every requester route', async () => {
    const { v } = await rig();
    const a = await product(24);
    const request = await created(v, [line(a, '1')]);
    for (const role of ['PREVENDEUR', 'STOREKEEPER'] as const) {
      const who = await member(role);
      await as(who).get('/load-requests/mine').expect(403);
      await as(who).get('/load-requests/products').expect(403);
      await create(who, [line(a, '1')]).expect(403);
      await edit(who, request.id, 1, [line(a, '2')]).expect(403);
      await cancel(who, request.id).expect(403);
    }
    expect(await detail(request.id)).toMatchObject({ status: 'PENDING', version: 1 });
  });

  it('MULTI_UNIT: a magasinier of dépôt A cannot see or handle the request of dépôt B', async () => {
    const depotA = await createWarehouse({ name: `Dépôt A ${++seq}`, type: 'SECONDARY' });
    const depotB = await createWarehouse({ name: `Dépôt B ${++seq}`, type: 'SECONDARY' });
    const main = await mainOf();
    const a = await product(480);
    // 4 cartons go to B, the rest stays in the default dépôt.
    const move = (
      await as(d)
        .post('/stock-transfers', {
          type: 'TRANSFER',
          fromWarehouseId: main.id,
          toWarehouseId: depotB.id,
          lines: [line(a, '4')],
        })
        .expect(201)
    ).body as { id: string };
    await transferAction(move.id, 'validate').expect(200);

    const inA = await rig('SELLER', depotA.id);
    const inB = await rig('LIVREUR', depotB.id);
    const keeper = await member('STOREKEEPER');
    await as(d)
      .put(`/users/${keeper.id}/access`, {
        access: [{ warehouseId: depotA.id, level: 'OPERATE' }],
      })
      .expect(200);
    // The vendeur of B reaches nothing but the truck, and still reads B's quantities.
    await as(d).put(`/users/${inB.v.id}/access`, { access: [] }).expect(200);
    const found = await search(inB.v);
    expect(found.items.find((p) => p.id === a.id)?.available).toBe('96.000');
    expect((await mine(inB.v)).warehouse?.id).toBe(depotB.id);

    const reqA = await created(inA.v, [line(a, '1')]);
    const reqB = await created(inB.v, [line(a, '2')]);
    const seen = await list('', keeper);
    expect(seen.items.map((i) => i.id)).toEqual([reqA.id]);
    expect(await count(keeper)).toBe(1);
    expect(await count()).toBe(2);
    const before = await books();
    await as(keeper).get(`/load-requests/${reqB.id}`).expect(404);
    await accept(keeper, reqB.id, 1, [all(a, '2')]).expect(404);
    await refuse(keeper, reqB.id).expect(404);
    await as(keeper).get(`/load-requests?cursor=${reqB.id}`).expect(404);
    expect(await books()).toEqual(before);
    expect((await detail(reqB.id)).status).toBe('PENDING');

    await accept(d, reqB.id, 1, [all(a, '2')]).expect(200);
    const stock = await stockOf(a.id);
    expect(stock.total).toBe('480.000');
    expect(stock.by[depotB.id]).toBe('48.000');
    expect(stock.by[inB.truck.id]).toBe('48.000');
    expect(stock.by[main.id]).toBe('384.000');
    expect((await list('?status=HANDLED&limit=100', keeper)).items.map((i) => i.id)).not.toContain(
      reqB.id,
    );
    await refuse(d, reqA.id).expect(200);
  });

  it('driver change while pending: the new driver edits it, the old one no longer can', async () => {
    const { v: old, truck } = await rig();
    const next = await member('LIVREUR');
    const a = await product(240);
    const request = await created(old, [line(a, '1')]);
    await as(d).patch(`/warehouses/${truck.id}`, { assignedUserId: next.id }).expect(200);

    expect(await mine(old)).toEqual({ vehicle: null, warehouse: null, pending: null, recent: [] });
    await edit(old, request.id, 1, [line(a, '9')]).expect(404);
    await cancel(old, request.id).expect(404);
    // With another truck the old driver still cannot reach it.
    await truckFor(old);
    await edit(old, request.id, 1, [line(a, '9')]).expect(404);
    await cancel(old, request.id).expect(404);

    expect((await mine(next)).pending?.id).toBe(request.id);
    const edited = (await edit(next, request.id, 1, [line(a, '2')]).expect(200))
      .body as LoadRequestMineItemDto;
    expect(edited).toMatchObject({ version: 2, lines: [{ qty: '2.000' }] });
    await cancel(next, request.id).expect(200);
    expect((await stockOf(a.id)).total).toBe('240.000');
  });

  it('a tenant cannot reach the requests of another', async () => {
    const { v } = await rig();
    const a = await product(240);
    const request = await created(v, [line(a, '1')]);
    const before = await books();

    const other = await registerTenant(t, 'Autre Demandes', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, other);
    const stranger = await member('SELLER', other);
    await truckFor(stranger, other);

    await as(other).get(`/load-requests/${request.id}`).expect(404);
    await accept(other, request.id, 1, [all(a, '1')]).expect(404);
    await refuse(other, request.id).expect(404);
    await edit(stranger, request.id, 1, [line(a, '2')]).expect(404);
    await cancel(stranger, request.id).expect(404);
    expect((await list('', other)).items).toEqual([]);
    expect((await list('?status=HANDLED', other)).items).toEqual([]);
    await as(other).get(`/load-requests?cursor=${request.id}`).expect(404);
    expect(await count(other)).toBe(0);
    expect((await search(stranger)).items.map((p) => p.id)).not.toContain(a.id);
    const foreign = await create(stranger, [line(a, '1')]);
    expect(foreign.status).toBeGreaterThanOrEqual(400);
    expect(foreign.status).toBeLessThan(500);
    expect((await mine(stranger)).pending).toBeNull();

    expect(await books()).toEqual(before);
    expect(await detail(request.id)).toMatchObject({ status: 'PENDING', version: 1 });
  });

  // ------------------------------------------------------------------ rules of the routes

  it('without a truck: mine is empty (200), creating is LOAD_REQUEST_NO_TRUCK', async () => {
    const v = await member('SELLER');
    expect(await mine(v)).toEqual({ vehicle: null, warehouse: null, pending: null, recent: [] });
    expect(await search(v)).toEqual({ items: [], nextCursor: null });
    const a = await product(24);
    const res = await create(v, [line(a, '1')]).expect(409);
    expect(errorOf(res).code).toBe('LOAD_REQUEST_NO_TRUCK');
  });

  it('PRODUCT_NOT_IN_WAREHOUSE on create and edit, not on accept', async () => {
    const depot = await createWarehouse({ name: `Dépôt M ${++seq}`, type: 'SECONDARY' });
    const brand = async () =>
      (
        (
          await as(d)
            .post('/brands', { name: `Marque ${++seq}` })
            .expect(201)
        ).body as {
          id: string;
        }
      ).id;
    const [sold, unsold] = [await brand(), await brand()];
    const inside = await product(240, { brandId: sold });
    const outside = await product(240, { brandId: unsold });
    await as(d)
      .put(`/warehouses/${depot.id}/brands`, { brandIds: [sold] })
      .expect(200);
    const { v } = await rig('SELLER', depot.id);
    const ids = (await search(v)).items.map((p) => p.id);
    expect(ids).toContain(inside.id);
    expect(ids).not.toContain(outside.id);

    const refused = await create(v, [line(outside, '1')]).expect(422);
    expect(errorOf(refused).code).toBe('PRODUCT_NOT_IN_WAREHOUSE');
    const request = await created(v, [line(inside, '1')]);
    const editRefused = await edit(v, request.id, 1, [line(outside, '1')]).expect(422);
    expect(errorOf(editRefused).code).toBe('PRODUCT_NOT_IN_WAREHOUSE');
    expect(await detail(request.id)).toMatchObject({
      version: 1,
      lines: [{ productId: inside.id }],
    });

    // The dépôt stops selling it after the request was sent: it can still be loaded.
    await as(d)
      .put(`/warehouses/${depot.id}/brands`, { brandIds: [unsold] })
      .expect(200);
    const done = (await accept(d, request.id, 1, [all(inside, '1')]).expect(200))
      .body as LoadRequestResultDto;
    expect(done.request.status).toBe('ACCEPTED');
  });

  it('a vehicleId, fromWarehouseId or type in the body is never used', async () => {
    const { v, truck } = await rig();
    const victim = await rig();
    const depot = await createWarehouse({ name: `Dépôt X ${++seq}`, type: 'SECONDARY' });
    const main = await mainOf();
    const a = await product(240);
    const forged = {
      vehicleId: victim.truck.id,
      fromWarehouseId: depot.id,
      toWarehouseId: victim.truck.id,
      type: 'UNLOAD',
    };
    const where = async (id: string) => {
      const [row] = await sql<{ vehicleId: string; fromWarehouseId: string }[]>`
        SELECT "vehicleId", "fromWarehouseId" FROM load_requests WHERE id = ${id}::uuid`;
      return row;
    };
    const mineOnly = { vehicleId: truck.id, fromWarehouseId: main.id };

    const request = (await create(v, [line(a, '1')], forged).expect(201))
      .body as LoadRequestMineItemDto;
    expect(await where(request.id)).toEqual(mineOnly);
    await edit(v, request.id, 1, [line(a, '2')], forged).expect(200);
    expect(await where(request.id)).toEqual(mineOnly);
    expect((await mine(victim.v)).pending).toBeNull();

    const done = (
      await as(d)
        .post(`/load-requests/${request.id}/accept`, {
          version: 2,
          lines: [all(a, '2')],
          ...forged,
        })
        .expect(200)
    ).body as LoadRequestResultDto;
    expect(done.request.transfer).toMatchObject({ status: 'VALIDATED' });
    const [transfer] = await sql<{ type: string; from: string; to: string }[]>`
      SELECT type, "fromWarehouseId" AS "from", "toWarehouseId" AS "to"
      FROM stock_transfers WHERE id = ${done.request.transfer!.id}::uuid`;
    expect(transfer).toEqual({ type: 'LOAD', from: main.id, to: truck.id });

    const second = (await create(v, [line(a, '1')], forged).expect(201))
      .body as LoadRequestMineItemDto;
    await cancel(v, second.id, forged).expect(200);
    expect(await where(second.id)).toEqual(mineOnly);
    expect((await stockOf(a.id)).by[victim.truck.id] ?? '0.000').toBe('0.000');
  });

  it('lists PENDING oldest first and HANDLED newest first, complete while requests move', async () => {
    const rigs = [await rig(), await rig(), await rig(), await rig()];
    const a = await product(240);
    const ids: string[] = [];
    for (const r of rigs) ids.push((await created(r.v, [line(a, '1')])).id);
    const [r1, r2, r3, r4] = ids as [string, string, string, string];
    expect((await list()).items.map((i) => i.id)).toEqual(ids);

    // The request the cursor names is accepted between two pages.
    const first = await list('?limit=1');
    expect(first.items.map((i) => i.id)).toEqual([r1]);
    await accept(d, r1, 1, [all(a, '1')]).expect(200);
    const seen: string[] = [];
    let cursor = first.nextCursor;
    while (cursor) {
      const page = await list(`?limit=1&cursor=${cursor}`);
      seen.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor;
    }
    expect(seen).toEqual([r2, r3, r4]);

    await refuse(d, r3).expect(200);
    await cancel(rigs[1]!.v, r2).expect(200);
    // Newest decision first, whatever the order of creation; page by page.
    const handled: string[] = [];
    let next: string | null = null;
    do {
      const page: LoadRequestPage = await list(
        `?status=HANDLED&limit=1${next ? `&cursor=${next}` : ''}`,
      );
      handled.push(...page.items.map((i) => i.id));
      next = page.nextCursor;
      // A request handled while paging lands before the cursor and repeats nothing.
      if (handled.length === 1) await refuse(d, r4).expect(200);
    } while (next && handled.length < 3);
    expect(handled).toEqual([r2, r3, r1]);
    expect((await list('?status=HANDLED&limit=4')).items.map((i) => i.id)).toEqual([
      r4,
      r2,
      r3,
      r1,
    ]);
  });

  // ------------------------------------------------------------------ last: the whole run

  it('no answer carries a cost, CUMP, average, margin, value or price key', () => {
    const keysOf = (value: unknown): string[] =>
      Array.isArray(value)
        ? value.flatMap(keysOf)
        : value !== null && typeof value === 'object'
          ? Object.entries(value).flatMap(([k, v]) => [k, ...keysOf(v)])
          : [];
    const routes = new Set(answers.map((a) => a.url));
    expect([...routes].sort()).toEqual([
      'accept',
      'cancel',
      'count',
      'create',
      'edit',
      'get',
      'list',
      'mine',
      'products',
      'refuse',
    ]);
    const bad = answers.flatMap((a) =>
      keysOf(a.body)
        .filter((k) => FORBIDDEN_KEY.test(k))
        .map((k) => `${a.url}: ${k}`),
    );
    expect(bad).toEqual([]);
  });

  it('the reconcile service reports no mismatch', async () => {
    const result = await t.app.get(ReconcileService).run();
    expect(result.ran).toBe(true);
    expect(result.mismatches.filter((m) => m.tenantId === d.tenantId)).toEqual([]);
  });
});
