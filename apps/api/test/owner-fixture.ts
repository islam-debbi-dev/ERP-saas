/**
 * TEST FIXTURES ONLY. Never imported by src/ and never callable by the app role.
 *
 * Since phase 45 F1 the database refuses to change a validated sale, its lines, an avoir or a
 * versement (triggers `*_fiscal_lock`, `*_no_update_delete`). Some tests must still backdate a
 * row or null a column to build an old-data scenario. They do it here, on the OWNER connection
 * of the test database (loadTestEnv().owner, never the erp_app URL), with the triggers off for
 * that one transaction:
 *  - superuser owner (local container, CI service user `erp`): SET LOCAL session_replication_role
 *    = replica, which ends with the transaction;
 *  - non superuser owner: ALTER TABLE ... DISABLE TRIGGER for the five lock triggers, ENABLE
 *    again before COMMIT, same transaction (a ROLLBACK restores them too).
 * No GUC or flag is read by a trigger, so there is nothing erp_app can call to get the same.
 */
import pg from 'pg';
import { loadTestEnv } from './load-test-env';

const LOCK_TRIGGERS: readonly (readonly [table: string, trigger: string])[] = [
  ['sales', 'sales_fiscal_lock'],
  ['sale_lines', 'sale_lines_fiscal_lock'],
  ['sale_returns', 'sale_returns_no_update_delete'],
  ['sale_return_lines', 'sale_return_lines_no_update_delete'],
  ['payments', 'payments_fiscal_lock'],
];

let pool: pg.Pool | undefined;

function ownerPool(): pg.Pool {
  pool ??= new pg.Pool({ connectionString: loadTestEnv().owner, max: 2 });
  return pool;
}

/** Closes the shared owner pool (call from afterAll when a suite wants a clean exit). */
export async function closeOwnerFixturePool(): Promise<void> {
  const p = pool;
  pool = undefined;
  await p?.end();
}

/**
 * Turns the locks off inside a transaction the caller already opened on the owner connection.
 * Returns the function that turns them back on (call it before COMMIT; a ROLLBACK needs nothing).
 */
export async function disableFiscalLocks(db: pg.ClientBase): Promise<() => Promise<void>> {
  const { rows } = await db.query<{ rolsuper: boolean }>(
    'SELECT rolsuper FROM pg_roles WHERE rolname = current_user',
  );
  if (rows[0]?.rolsuper === true) {
    await db.query('SET LOCAL session_replication_role = replica');
    return () => Promise.resolve();
  }
  for (const [table, trigger] of LOCK_TRIGGERS) {
    await db.query(`ALTER TABLE "${table}" DISABLE TRIGGER "${trigger}"`);
  }
  return async () => {
    for (const [table, trigger] of LOCK_TRIGGERS) {
      await db.query(`ALTER TABLE "${table}" ENABLE TRIGGER "${trigger}"`);
    }
  };
}

/** Runs `fn` in one owner transaction with the fiscal lock triggers off. */
export async function withOwnerFixture<T>(fn: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const db = await ownerPool().connect();
  try {
    await db.query('BEGIN');
    const enableLocks = await disableFiscalLocks(db);
    const result = await fn(db);
    await enableLocks();
    await db.query('COMMIT');
    return result;
  } catch (e) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    db.release();
  }
}

/**
 * Same call shape as `tamper(t)` in helpers.ts, but on the owner connection with the locks off:
 * ownerTamper`UPDATE sales SET ... WHERE id = ${id}::uuid`. Returns the number of rows changed.
 */
export async function ownerTamper(
  sql: TemplateStringsArray,
  ...values: unknown[]
): Promise<number> {
  const text = sql.reduce(
    (acc, part, i) => acc + part + (i < values.length ? `$${i + 1}` : ''),
    '',
  );
  return withOwnerFixture(async (db) => (await db.query(text, values)).rowCount ?? 0);
}

/**
 * Phase 45 F2: the API only validates a sale dated today (or yesterday with a reason), so a
 * test that needs an old document validates it today and dates it back here, on the owner
 * connection. `validatedAt` stays "now", as the old fixtures had it.
 */
export async function backdateSale(saleId: string, day: string): Promise<void> {
  await ownerTamper`UPDATE sales SET "documentDate" = ${day}::date WHERE id = ${saleId}::uuid`;
}
