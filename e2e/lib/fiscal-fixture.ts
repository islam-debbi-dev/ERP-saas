/**
 * E2E FIXTURES ONLY. Since phase 45 F1 the database refuses to change a validated sale, its
 * lines, an avoir or a versement. A few e2e fixtures still backdate or blank a column to build
 * an old-data scenario (last month's sales, lines from before phase 37). They do it here, on
 * the owner connection of a THROWAWAY database, with the five lock triggers off for one
 * transaction (same form as test/owner-fixture.ts in the API):
 *  - superuser: SET LOCAL session_replication_role = replica (ends with the transaction);
 *  - otherwise: ALTER TABLE ... DISABLE TRIGGER, then ENABLE before COMMIT.
 * Nothing the app role can call is involved. The target guard refuses anything that is not
 * named on purpose or that looks like production, and names host and port only.
 */
import type { PoolClient, QueryResultRow } from 'pg';
import { DB } from './config.ts';
import { db } from './db.ts';

const LOCK_TRIGGERS: readonly (readonly [string, string])[] = [
  ['sales', 'sales_fiscal_lock'],
  ['sale_lines', 'sale_lines_fiscal_lock'],
  ['sale_returns', 'sale_returns_no_update_delete'],
  ['sale_return_lines', 'sale_return_lines_no_update_delete'],
  ['payments', 'payments_fiscal_lock'],
];
const FORBIDDEN_WORDS = ['debvora', 'production', 'neon', 'vercel', 'aws', 'amazonaws'];
const DEFAULT_DATABASES = ['erp', 'erp_test', 'erp_dev'];

/** Throws unless `DB` was set on purpose and points at a local-looking throwaway database. */
export function assertThrowawayTarget(url: string = DB, explicit = !!process.env['DB']): void {
  let host = '?';
  let port = '?';
  let name = '';
  try {
    const u = new URL(url);
    host = u.hostname;
    port = u.port || '5432';
    name = u.pathname.replace(/^\//, '');
  } catch {
    throw new Error('fiscal fixture: DB is not a valid URL');
  }
  const where = `${host}:${port}`;
  const lower = url.toLowerCase();
  if (!explicit)
    throw new Error(`fiscal fixture: DB is not set (default target ${where}); refused`);
  if (FORBIDDEN_WORDS.some((w) => lower.includes(w))) {
    throw new Error(`fiscal fixture: target ${where} looks like production; refused`);
  }
  if (DEFAULT_DATABASES.includes(name)) {
    throw new Error(
      `fiscal fixture: target ${where} is a default database, not a throwaway; refused`,
    );
  }
}

/** Turns the locks off in a transaction already opened; returns the function that turns them on. */
export async function disableFiscalLocks(client: PoolClient): Promise<() => Promise<void>> {
  const { rows } = await client.query<{ rolsuper: boolean }>(
    'SELECT rolsuper FROM pg_roles WHERE rolname = current_user',
  );
  if (rows[0]?.rolsuper === true) {
    await client.query('SET LOCAL session_replication_role = replica');
    return () => Promise.resolve();
  }
  for (const [table, trigger] of LOCK_TRIGGERS) {
    await client.query(`ALTER TABLE "${table}" DISABLE TRIGGER "${trigger}"`);
  }
  return async () => {
    for (const [table, trigger] of LOCK_TRIGGERS) {
      await client.query(`ALTER TABLE "${table}" ENABLE TRIGGER "${trigger}"`);
    }
  };
}

/** One owner transaction with the locks off. */
export async function withFiscalFixture<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  assertThrowawayTarget();
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    const enable = await disableFiscalLocks(client);
    const out = await fn(client);
    await enable();
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Runs one statement through `withFiscalFixture` and returns its rows. */
export async function fixtureQuery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  return withFiscalFixture(async (c) => (await c.query<T>(text, params as never[])).rows);
}
