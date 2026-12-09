import { tenantContext } from '../src/common/tenant-context';
import {
  WarehouseBackfillMismatch,
  WarehouseBackfillService,
} from '../src/stock/warehouse-backfill.service';
import {
  catalogOf,
  createProduct,
  createTestApp,
  registerTenant,
  tamper,
  type TestApp,
} from './helpers';

/**
 * Phase 15, step 2: the one-off backfill of data written before warehouses existed.
 * Since the contract migration (20261209090000) the database refuses a movement or a
 * validated document without a dépôt, so the backfill finds nothing to fill: it must
 * change nothing, and still stop on a tenant whose stock disagrees with its ledger.
 */
describe('warehouse backfill (phase 15)', () => {
  let t: TestApp;
  let backfill: WarehouseBackfillService;

  /** A tenant with stock written by the app: every movement has its dépôt. */
  async function stockedTenant(name: string) {
    const who = await registerTenant(t, name);
    const cat = await catalogOf(t, who);
    const p = await createProduct(t, who, cat);
    await t
      .http()
      .post('/stock/adjustments')
      .set('Authorization', `Bearer ${who.auth.accessToken}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ reason: 'AUTRE', lines: [{ productId: p.id, unitId: p.baseUnitId, qty: '12' }] })
      .expect(201);
    return { who, p };
  }

  /** Everything the backfill touches for one tenant, to compare two runs. */
  const snapshot = (tenantId: string) =>
    tenantContext.runAsSystem(async () => ({
      warehouses: await t.prisma.db.warehouse.findMany({
        where: { tenantId },
        select: { id: true, type: true, isDefault: true },
      }),
      stocks: (
        await t.prisma.db.warehouseStock.findMany({
          where: { tenantId },
          select: { warehouseId: true, productId: true, qtyBase: true },
          orderBy: [{ productId: 'asc' }, { warehouseId: 'asc' }],
        })
      ).map((r) => ({ ...r, qtyBase: r.qtyBase.toFixed(3) })),
    }));

  beforeAll(async () => {
    t = await createTestApp();
    backfill = t.app.get(WarehouseBackfillService);
  });
  afterAll(() => t.close());

  it('finds nothing to fill once the dépôt is required, and a second run changes nothing', async () => {
    const { who } = await stockedTenant('Apres Contrat');
    const before = await snapshot(who.tenantId);

    const first = await backfill.run({ tenantIds: [who.tenantId] });
    expect(first).toMatchObject({
      tenants: 1,
      stockRows: 0,
      totalBefore: '12.000',
      totalAfter: '12.000',
    });
    expect(Object.values(first.filled).every((n) => n === 0)).toBe(true);
    expect(await snapshot(who.tenantId)).toEqual(before);

    const second = await backfill.run({ tenantIds: [who.tenantId] });
    expect(second.stockRows).toBe(0);
    expect(Object.values(second.filled).every((n) => n === 0)).toBe(true);
    expect(await snapshot(who.tenantId)).toEqual(before);
  });

  it('aborts and writes nothing for a tenant whose cache disagrees with its ledger', async () => {
    const { who, p } = await stockedTenant('Cache Faux');
    // The dépôt row and ProductStock say 13, the ledger says 12: the backfill must not paper over it.
    await tamper(t)`
      UPDATE warehouse_stocks SET "qtyBase" = "qtyBase" + 1
      WHERE "tenantId" = ${who.tenantId}::uuid AND "productId" = ${p.id}::uuid`;
    await tamper(t)`
      UPDATE product_stocks SET "qtyBase" = "qtyBase" + 1
      WHERE "tenantId" = ${who.tenantId}::uuid AND "productId" = ${p.id}::uuid`;
    const before = await snapshot(who.tenantId);
    const err = await backfill.run({ tenantIds: [who.tenantId] }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WarehouseBackfillMismatch);
    expect((err as WarehouseBackfillMismatch).problems).toEqual([
      { check: 'warehouse_equals_ledger', productId: p.id, expected: '12.000', found: '13.000' },
    ]);
    expect(await snapshot(who.tenantId)).toEqual(before);
  });
});
