/**
 * Applies the pending migrations with the repo's `prisma migrate deploy` while a probe asks,
 * every few ms, for the lock an ordinary write (ROW EXCLUSIVE) and read (ACCESS SHARE)
 * would take on the busy tables. Prints the time of each migration (from
 * _prisma_migrations) and the longest wait over 20 ms a writer or reader saw during it.
 *
 *   DB=postgresql://erp:erp@127.0.0.1:5443/erp_test37_upg tsx test-37/part-d-lock.ts
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { closeSql, DBURL, save, sql } from './part-d-lib.ts';

const TABLES = [
  'sales',
  'sale_lines',
  'sale_return_lines',
  'stock_transfers',
  'stock_transfer_lines',
  'payments',
  'client_ledger_entries',
  'stock_movements',
  'visits',
  'clients',
  'warehouses',
  'users',
  'tenants',
];
const before = new Set(
  (await sql<{ m: string }>(`SELECT migration_name AS m FROM _prisma_migrations`)).map((r) => r.m),
);

interface Wait {
  table: string;
  kind: 'read' | 'write';
  start: number;
  ms: number;
}
const waits: Wait[] = [];
let running = true;
const probes = TABLES.flatMap((table) =>
  (['write', 'read'] as const).map(async (kind) => {
    const c = new Client({ connectionString: DBURL });
    await c.connect();
    const mode = kind === 'write' ? 'ROW EXCLUSIVE' : 'ACCESS SHARE';
    while (running) {
      const start = Date.now();
      await c.query(`BEGIN; LOCK TABLE "${table}" IN ${mode} MODE; ROLLBACK`);
      const ms = Date.now() - start;
      if (ms > 20) waits.push({ table, kind, start, ms });
      await new Promise((r) => setTimeout(r, 15));
    }
    await c.end();
  }),
);

const t0 = Date.now();
const output = await new Promise<{ code: number; text: string }>((resolve) => {
  let text = '';
  const p = spawn('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: fileURLToPath(new URL('../../apps/api/', import.meta.url)),
    env: { ...process.env, DATABASE_URL: DBURL, DATABASE_URL_MIGRATE: DBURL },
  });
  p.stdout.on('data', (d) => (text += d));
  p.stderr.on('data', (d) => (text += d));
  p.on('close', (code) => resolve({ code: code ?? 1, text }));
});
const total = Date.now() - t0;
running = false;
await Promise.all(probes);

const applied = await sql<{ name: string; a: string; b: string; logs: string | null }>(
  `SELECT migration_name AS name, (extract(epoch FROM started_at) * 1000)::bigint::text AS a,
          (extract(epoch FROM finished_at) * 1000)::bigint::text AS b, logs
   FROM _prisma_migrations ORDER BY started_at`,
);
const rows = applied
  .filter((m) => !before.has(m.name))
  .map((m) => {
    const [a, b] = [Number(m.a), Number(m.b)];
    // The container's clock and this one may differ by a few ms.
    const during = waits.filter((w) => w.start < b + 20 && w.start + w.ms > a - 20);
    const worst = (kind: string) =>
      during.filter((w) => w.kind === kind).sort((x, y) => y.ms - x.ms)[0];
    const show = (w?: Wait) => (w ? `${w.ms} ms (${w.table})` : '');
    return {
      migration: m.name,
      ms: b - a,
      writerWaited: show(worst('write')),
      readerWaited: show(worst('read')),
    };
  });
const lines = [
  `prisma migrate deploy exit ${output.code}, ${total} ms in all, ${rows.length} migrations`,
  'migration | ms | longest writer wait | longest reader wait',
  ...rows.map((r) => `${r.migration} | ${r.ms} | ${r.writerWaited} | ${r.readerWaited}`),
  '',
  output.text,
];
save('migrate-upgrade.txt', lines.join('\n'));
console.log(lines.slice(0, rows.length + 2).join('\n'));
await closeSql();
if (output.code !== 0) process.exit(1);
