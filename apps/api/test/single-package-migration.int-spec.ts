import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { createTestApp, registerTenant, type RegisteredTenant, type TestApp } from './helpers';
import { loadTestEnv } from './load-test-env';

const PRISMA = path.join(__dirname, '..', 'prisma');
const MIGRATION = readFileSync(
  path.join(PRISMA, 'migrations', '20261213090000_single_package', 'migration.sql'),
  'utf8',
);
const CONTRACT = readFileSync(path.join(PRISMA, 'contract', 'phase-38', 'contract.sql'), 'utf8');

/** Puts the schema back as it was before the migration (inside a rolled-back transaction). */
const UNDO = `
  UPDATE "subscriptions" SET "planId" = (SELECT "id" FROM "plans" WHERE "code" = 'PRO')
  WHERE "planId" = (SELECT "id" FROM "plans" WHERE "code" = 'PACKAGE');
  DELETE FROM "plans" WHERE "code" = 'PACKAGE';
  DROP TABLE "package_prices";
  ALTER TABLE "subscriptions"
    DROP COLUMN "vehicles", DROP COLUMN "officeUsers", DROP COLUMN "warehouses",
    DROP COLUMN "yearlyPrice", DROP COLUMN "priceIsCustom", DROP COLUMN "adminNote";`;

/** Copies row $1 of `table` with a new id and the columns of $2 (jsonb) changed. */
const copyOf = (table: string) => `
  INSERT INTO "${table}"
  SELECT (jsonb_populate_record(NULL::"${table}",
    to_jsonb(x) || jsonb_build_object('id', gen_random_uuid()) || $2::jsonb)).*
  FROM "${table}" x WHERE x.id = $1::uuid`;

interface Bought {
  vehicles: number;
  warehouses: number;
  officeUsers: number;
  yearlyPrice: string;
  priceIsCustom: boolean;
  planCode: string;
}

/** Phase 38 data step (migration 20261213090000) and its contract SQL. */
describe('single package migration', () => {
  let t: TestApp;
  let db: pg.Client;
  let big: RegisteredTenant;
  let small: RegisteredTenant;
  let free: RegisteredTenant;
  let counter: RegisteredTenant;

  /** Runs `fn` in a transaction that is always rolled back. */
  const rolledBack = async (fn: () => Promise<void>) => {
    await db.query('BEGIN');
    try {
      await fn();
    } finally {
      await db.query('ROLLBACK');
    }
  };

  const idOf = async (sql: string, tenantId: string) =>
    (await db.query<{ id: string }>(sql, [tenantId])).rows[0]!.id;

  const addWarehouses = async (tenantId: string, rows: object[]) => {
    const main = await idOf(
      `SELECT id FROM warehouses WHERE "tenantId" = $1::uuid AND "isDefault"`,
      tenantId,
    );
    for (const row of rows) {
      await db.query(copyOf('warehouses'), [
        main,
        JSON.stringify({ name: `W ${randomUUID()}`, isDefault: false, ...row }),
      ]);
    }
  };
  const truck = async (tenantId: string, more: object = {}) => {
    const main = await idOf(
      `SELECT id FROM warehouses WHERE "tenantId" = $1::uuid AND "isDefault"`,
      tenantId,
    );
    await addWarehouses(tenantId, [{ type: 'VEHICLE', parentWarehouseId: main, ...more }]);
  };

  const addUsers = async (tenantId: string, roles: string[], more: object = {}) => {
    const ownerId = await idOf(
      `SELECT id FROM users WHERE "tenantId" = $1::uuid AND role = 'OWNER'`,
      tenantId,
    );
    for (const role of roles) {
      await db.query(copyOf('users'), [
        ownerId,
        JSON.stringify({ role, email: `${randomUUID()}@migration.test`, phone: null, ...more }),
      ]);
    }
  };

  const bought = async (tenantId: string): Promise<Bought> =>
    (
      await db.query<Bought>(
        `SELECT s."vehicles", s."warehouses", s."officeUsers", s."yearlyPrice"::text,
                s."priceIsCustom", p."code" AS "planCode"
         FROM subscriptions s JOIN plans p ON p.id = s."planId"
         WHERE s."tenantId" = $1::uuid`,
        [tenantId],
      )
    ).rows[0]!;

  beforeAll(async () => {
    t = await createTestApp();
    db = new pg.Client({ connectionString: loadTestEnv().owner });
    await db.connect();
    big = await registerTenant(t, 'Offre Grande');
    small = await registerTenant(t, 'Offre Petite');
    free = await registerTenant(t, 'Offre Pilote');
    counter = await registerTenant(t, 'Offre Comptoir');
  });

  afterAll(async () => {
    await db.end();
    await t.close();
  });

  it('gives every company what it uses, never below the included amounts', async () => {
    await rolledBack(async () => {
      // Above the included amounts: 3 trucks, 2 dépôts, 5 office and 4 field users.
      await addWarehouses(big.tenantId, [{ type: 'SECONDARY' }]);
      for (let i = 0; i < 3; i++) await truck(big.tenantId);
      await addUsers(big.tenantId, ['MANAGER', 'STOREKEEPER', 'SUPERVISOR', 'AREA_MANAGER']);
      await addUsers(big.tenantId, ['SELLER', 'SELLER', 'LIVREUR', 'PREVENDEUR']);
      // None of these counts: inactive or deleted.
      const gone = { deletedAt: '2026-01-01T00:00:00Z' };
      await truck(big.tenantId, { active: false });
      await truck(big.tenantId, gone);
      await addWarehouses(big.tenantId, [
        { type: 'SECONDARY', active: false },
        { type: 'SECONDARY', ...gone },
      ]);
      await addUsers(big.tenantId, ['MANAGER'], gone);
      await db.query(`UPDATE subscriptions SET "isFree" = true WHERE "tenantId" = $1::uuid`, [
        free.tenantId,
      ]);
      await truck(free.tenantId);

      // More field users than the trucks allow: 1 truck (2 free), 5 sellers and a livreur,
      // so 4 of them take an office seat, with the owner: 5.
      await truck(counter.tenantId);
      await addUsers(counter.tenantId, ['SELLER', 'SELLER', 'SELLER', 'SELLER', 'SELLER']);
      await addUsers(counter.tenantId, ['LIVREUR']);
      await addUsers(counter.tenantId, ['SELLER'], gone);

      await db.query(UNDO);
      await db.query(MIGRATION);

      // 40 000 + 18 000 + 2 x 5 000.
      expect(await bought(counter.tenantId)).toMatchObject({
        vehicles: 1,
        warehouses: 1,
        officeUsers: 5,
        yearlyPrice: '68000.00',
      });

      // 40 000 + 3 x 18 000 + 2 x 5 000 + 1 x 20 000. The old plan is left in place.
      expect(await bought(big.tenantId)).toEqual({
        vehicles: 3,
        warehouses: 2,
        officeUsers: 5,
        yearlyPrice: '124000.00',
        priceIsCustom: false,
        planCode: 'PRO',
      });
      expect(await bought(small.tenantId)).toMatchObject({
        vehicles: 0,
        warehouses: 1,
        officeUsers: 3,
        yearlyPrice: '40000.00',
      });
      expect(await bought(free.tenantId)).toMatchObject({ vehicles: 1, yearlyPrice: '58000.00' });

      const grids = await db.query<{ edition: string; base: string }>(
        `SELECT edition::text, "baseYearlyPrice"::text AS base FROM package_prices ORDER BY edition`,
      );
      expect(grids.rows).toEqual(
        ['DISTRIBUTION', 'ENTREPRISE', 'ESSENTIEL', 'IMPORT'].map((edition) => ({
          edition,
          base: '40000.00',
        })),
      );
      const plan = await db.query(
        `SELECT active, "monthlyPrice"::text AS price, "maxUsers", "maxProducts",
                "maxMobileSellers", "aiQuestionsPerMonth"
         FROM plans WHERE code = 'PACKAGE'`,
      );
      expect(plan.rows).toEqual([
        {
          active: false,
          price: '0.00',
          maxUsers: null,
          maxProducts: null,
          maxMobileSellers: null,
          aiQuestionsPerMonth: null,
        },
      ]);
    });
  });

  it('has a contract step that repoints every company and keeps the old plans', async () => {
    await rolledBack(async () => {
      const plans = async () =>
        (await db.query<{ count: string }>(`SELECT count(*) FROM plans`)).rows;
      const before = await plans();
      await db.query(CONTRACT);
      expect(await bought(big.tenantId)).toMatchObject({ planCode: 'PACKAGE' });
      expect(await plans()).toEqual(before);
      const left = await db.query(`SELECT to_regclass('edition_prices') AS t`);
      expect(left.rows).toEqual([{ t: null }]);
    });
  });
});
