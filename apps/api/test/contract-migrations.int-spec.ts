import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { type ClientDto, type PurchaseDto, type SaleResultDto } from '@erp/shared';
import {
  bearer,
  catalogOf,
  createProduct,
  createTestApp,
  registerTenant,
  type RegisteredTenant,
  type TestApp,
} from './helpers';
import { loadTestEnv } from './load-test-env';
import { disableFiscalLocks } from './owner-fixture';

const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date());
const MIGRATIONS = path.join(__dirname, '..', 'prisma', 'migrations');
const WAREHOUSES = '20261209090000_warehouses_contract';
const UNITS = '20261209090100_units_contract';
const sqlOf = (name: string) => readFileSync(path.join(MIGRATIONS, name, 'migration.sql'), 'utf8');

/** The six columns the two contract migrations make required. */
const REQUIRED = [
  'stock_movements',
  'sale_returns',
  'purchase_returns',
  'inventories',
  'payments',
  'client_ledger_entries',
];

/** Puts the schema back as it was before the two migrations (inside a rolled-back transaction). */
const UNDO = `
  ${REQUIRED.map((t) => `ALTER TABLE "${t}" ALTER COLUMN "warehouseId" DROP NOT NULL;`).join('\n')}
  ALTER TABLE "sales" DROP CONSTRAINT "sales_warehouse_when_not_draft_check";
  ALTER TABLE "purchases" DROP CONSTRAINT "purchases_warehouse_when_not_draft_check";
  ALTER TABLE "warehouses" DROP CONSTRAINT "warehouses_vehicle_has_parent_check";`;

/**
 * Copies row $1 of `table` with a new id and the columns of $2 (jsonb) changed, so only
 * those columns can make the insert fail.
 */
const copyOf = (table: string) => `
  INSERT INTO "${table}"
  SELECT (jsonb_populate_record(NULL::"${table}",
    to_jsonb(x) || jsonb_build_object('id', gen_random_uuid()) || $2::jsonb)).*
  FROM "${table}" x WHERE x.id = $1::uuid`;

/** Phase 15 and phase 24 contract steps (migrations 20261209090000 and 20261209090100). */
describe('contract migrations 15 and 24', () => {
  let t: TestApp;
  let owner: RegisteredTenant;
  let db: pg.Client;
  let sale: SaleResultDto['sale'];
  let purchase: PurchaseDto;

  const post = (url: string, body: object = {}) =>
    t
      .http()
      .post(url)
      .set(...bearer(owner.auth.accessToken))
      .set('Idempotency-Key', randomUUID())
      .send(body);

  /** Runs `fn` in a transaction that is always rolled back. */
  const rolledBack = async (fn: () => Promise<void>) => {
    await db.query('BEGIN');
    try {
      // Owner connection, fiscal locks off for this rolled-back transaction (fixtures only).
      await disableFiscalLocks(db);
      await fn();
    } finally {
      await db.query('ROLLBACK');
    }
  };

  const one = async (sql: string, params: unknown[] = []) =>
    (await db.query<{ id: string }>(sql, params)).rows[0]!.id;

  beforeAll(async () => {
    t = await createTestApp();
    db = new pg.Client({ connectionString: loadTestEnv().owner });
    await db.connect();

    owner = await registerTenant(t, 'Contrat Depots');
    const cat = await catalogOf(t, owner);
    const product = await createProduct(t, owner, cat);
    const line = { productId: product.id, unitId: product.cartonUnitId };
    const supplier = (await post('/suppliers', { name: 'Fournisseur Contrat' }).expect(201))
      .body as { id: string };
    purchase = (
      await post('/purchases', {
        supplierId: supplier.id,
        documentDate: TODAY,
        lines: [{ ...line, qty: '10', unitCost: '1100' }],
      }).expect(201)
    ).body as PurchaseDto;
    await post(`/purchases/${purchase.id}/validate`).expect(200);
    const client = (await post('/clients', { code: 'CT1', name: 'Client Contrat' }).expect(201))
      .body as ClientDto;
    sale = (
      (
        await post('/sales/quick', {
          type: 'BL',
          documentDate: TODAY,
          clientId: client.id,
          lines: [{ ...line, qty: '1', unitPriceHt: '1500' }],
          paidAmount: '500',
        }).expect(201)
      ).body as SaleResultDto
    ).sale;
  });

  afterAll(async () => {
    await db.end();
    await t.close();
  });

  it('is applied, and every column it requires is NOT NULL', async () => {
    const applied = await db.query<{ migration_name: string }>(
      `SELECT migration_name FROM _prisma_migrations
       WHERE migration_name = ANY($1) AND finished_at IS NOT NULL AND rolled_back_at IS NULL`,
      [[WAREHOUSES, UNITS]],
    );
    expect(applied.rows.map((r) => r.migration_name).sort()).toEqual([WAREHOUSES, UNITS]);

    const cols = await db.query<{ table_name: string; is_nullable: string }>(
      `SELECT table_name, is_nullable FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'warehouseId' AND table_name = ANY($1)`,
      [[...REQUIRED, 'sales', 'purchases']],
    );
    const nullable = Object.fromEntries(cols.rows.map((r) => [r.table_name, r.is_nullable]));
    expect(nullable).toEqual({
      ...Object.fromEntries(REQUIRED.map((tb) => [tb, 'NO'])),
      sales: 'YES',
      purchases: 'YES',
    });
  });

  it('applies on a database where every row has a dépôt', async () => {
    await rolledBack(async () => {
      await db.query(UNDO);
      await db.query(sqlOf(WAREHOUSES));
      await db.query(sqlOf(UNITS));
    });
  });

  it('stops before changing anything when the warehouse backfill missed a row', async () => {
    await rolledBack(async () => {
      await db.query(UNDO);
      await db.query(`UPDATE sales SET "warehouseId" = NULL WHERE id = $1::uuid`, [sale.id]);
      await expect(db.query(sqlOf(WAREHOUSES))).rejects.toThrow(
        'Run db:backfill-warehouses first: 1 rows have no warehouse',
      );
    });
  });

  it('stops before changing anything when the units backfill missed a row', async () => {
    const payment = await one(`SELECT id FROM payments WHERE "saleId" = $1::uuid`, [sale.id]);
    await rolledBack(async () => {
      await db.query(UNDO);
      await db.query(`UPDATE payments SET "warehouseId" = NULL WHERE id = $1::uuid`, [payment]);
      await expect(db.query(sqlOf(UNITS))).rejects.toThrow(
        'Run db:backfill-units first: 1 rows have no dépôt',
      );
    });
  });

  it.each(['stock_movements', 'payments', 'client_ledger_entries'])(
    'refuses a %s row without a dépôt',
    async (table) => {
      const id = await one(`SELECT x.id FROM "${table}" x WHERE x."tenantId" = $1::uuid LIMIT 1`, [
        owner.tenantId,
      ]);
      await expect(
        db.query(copyOf(table), [id, JSON.stringify({ warehouseId: null })]),
      ).rejects.toMatchObject({ code: '23502', column: 'warehouseId' });
    },
  );

  it('refuses a validated sale or bon de réception without a dépôt', async () => {
    // The fiscal lock would refuse first; switch it off in a rolled-back transaction so the
    // CHECK constraint is what answers.
    await rolledBack(async () => {
      await expect(
        db.query(`UPDATE sales SET "warehouseId" = NULL WHERE id = $1::uuid`, [sale.id]),
      ).rejects.toMatchObject({
        code: '23514',
        constraint: 'sales_warehouse_when_not_draft_check',
      });
    });
    await expect(
      db.query(`UPDATE purchases SET "warehouseId" = NULL WHERE id = $1::uuid`, [purchase.id]),
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'purchases_warehouse_when_not_draft_check',
    });
  });

  it('refuses a live truck without a parent dépôt', async () => {
    const main = await one(`SELECT id FROM warehouses WHERE "tenantId" = $1::uuid LIMIT 1`, [
      owner.tenantId,
    ]);
    await expect(
      db.query(copyOf('warehouses'), [
        main,
        JSON.stringify({
          type: 'VEHICLE',
          isDefault: false,
          name: 'Camion sans dépôt',
          parentWarehouseId: null,
          deletedAt: null,
        }),
      ]),
    ).rejects.toMatchObject({ code: '23514', constraint: 'warehouses_vehicle_has_parent_check' });
  });

  it('keeps stock_movements and client_ledger_entries strictly append-only', async () => {
    for (const table of ['stock_movements', 'client_ledger_entries']) {
      const id = await one(`SELECT id FROM "${table}" WHERE "tenantId" = $1::uuid LIMIT 1`, [
        owner.tenantId,
      ]);
      await expect(
        db.query(`UPDATE "${table}" SET "warehouseId" = "warehouseId" WHERE id = $1::uuid`, [id]),
      ).rejects.toThrow(`${table} is append-only (UPDATE not allowed)`);
    }
  });
});
