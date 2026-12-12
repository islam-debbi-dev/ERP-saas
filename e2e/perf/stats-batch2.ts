/**
 * Batch 2 baseline and after-PR comparison (REPORT-37 section 10 rows 4 to 6): speed, statements
 * per call and figures of every statistics endpoint on the bulk data. Reuses lib.ts and
 * stats-endpoints.ts; stats-timing.ts is untouched.
 *
 *   e2e/perf/stack.sh db            (the data of test:stats:perf:bulk, already loaded)
 *   OUT_FILE=<path> pnpm test:stats:perf:batch2 timing
 *   OUT_FILE=<path> pnpm test:stats:perf:batch2 figures
 *
 * It starts and stops the API itself. Run it under `caffeinate -i` on a quiet machine.
 * OUT_FILE is required, so a later PR writes batch2-after-<pr>.json and never the baseline.
 * Env: RUNS (10, recorded runs after one unrecorded warm call), ONLY=<regexp on the name>.
 *
 * timing:  per endpoint, pg_stat_statements is reset (owner role, env DB), one warm call, then
 *          RUNS recorded calls: p50 / p95 (same nearest-rank `pct` as stats-timing), status, bytes.
 *          statementsPerCall = calls of the app role (erp_app) / (RUNS + 1), without
 *            - the RLS `set_config` statement: session plumbing of the tenant pool, not a query,
 *            - BEGIN / COMMIT / ROLLBACK: transaction plumbing of those statements,
 *            - pg_stat_statements itself, DEALLOCATE / DISCARD / SET / SHOW (session plumbing).
 *          Every other statement counts, including the auth and scope lookups of the request.
 *          The excluded calls are written next to the count (excludedCallsPerCall) so they stay visible.
 * figures: per endpoint, the parsed JSON body (keys sorted, JSON.stringify(..., null, 2)); an xlsx
 *          export is its SHA-256 over the cell values (all sheet XML and sharedStrings read with
 *          `unzip -p`, as e2e/api/stats-scope.ts does), not the zip bytes. Each endpoint is called
 *          twice first: a field that differs between the two identical calls and is not in VOLATILE
 *          stops the run (so nothing volatile slips into the dump).
 *
 * Today's date: the API has no fixed-clock setting (ClockService.now() is new Date(), no env).
 * Every range here ends before today, so a figure does not move with the date, except the
 * "Mon vehicule" card (my-vehicle), which is bound to today: its `date` is dropped (VOLATILE)
 * and its `today` cells are read as they are (no sale of the seller's truck is dated today).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import pg from 'pg';
import { fixture, load, pct, startApi, stopApi, timed, tokens } from './lib.ts';
import { API } from '../lib/config.ts';
import { type Endpoint, endpoints } from './stats-endpoints.ts';

const RUNS = Number(process.env['RUNS'] ?? 10);
const APP_ROLE = 'erp_app';

/** Fields dropped from the figures dump because they follow the clock, by endpoint name. */
const VOLATILE: Record<string, string[]> = { 'my-vehicle': ['date'] };

const key = (e: { name: string; period: string }) => `${e.name}@${e.period}`;
const isXlsx = (e: Endpoint) => e.path.includes('/export.xlsx');

function classify(query: string): string | null {
  if (/set_config/i.test(query)) return 'rls-set_config';
  if (/^\s*(BEGIN|COMMIT|ROLLBACK|START TRANSACTION|END)\b/i.test(query)) return 'transaction';
  if (/pg_stat_statements/i.test(query)) return 'pg_stat_statements';
  if (/^\s*(DEALLOCATE|DISCARD|SET|SHOW|RESET)\b/i.test(query)) return 'session';
  return null;
}

async function timing(out: string): Promise<void> {
  const owner = new pg.Client({ connectionString: process.env['DB'] });
  await owner.connect();
  const p1 = fixture()[0];
  const only = process.env['ONLY'] ? new RegExp(process.env['ONLY']) : null;
  const list = endpoints(p1).filter((e) => !only || only.test(e.name));
  await startApi();
  const auth = await tokens(p1);
  const loadBefore = load();
  const results: unknown[] = [];
  const excludedTexts = new Map<string, string>();

  for (const e of list) {
    await owner.query('SELECT pg_stat_statements_reset()');
    await timed(e.path, auth[e.who]); // warm, not recorded
    const runs: number[] = [];
    let status = 0;
    let bytes = 0;
    let head = '';
    for (let i = 0; i < RUNS; i++) {
      const t = await timed(e.path, auth[e.who]);
      status = t.status;
      bytes = t.bytes;
      head = t.head;
      runs.push(Math.round(t.ms));
    }
    const { rows } = await owner.query<{ query: string; calls: string }>(
      `SELECT s.query, s.calls FROM pg_stat_statements s
         JOIN pg_roles r ON r.oid = s.userid
        WHERE r.rolname = $1 AND s.dbid = (SELECT oid FROM pg_database WHERE datname = current_database())`,
      [APP_ROLE],
    );
    let counted = 0;
    const excluded: Record<string, number> = {};
    for (const r of rows) {
      const why = classify(r.query);
      if (why) {
        excluded[why] = (excluded[why] ?? 0) + Number(r.calls);
        if (!excludedTexts.has(why)) excludedTexts.set(why, r.query.slice(0, 160));
      } else counted += Number(r.calls);
    }
    const per = (n: number) => Math.round((n / (RUNS + 1)) * 100) / 100;
    const row = {
      name: e.name,
      period: e.period,
      who: e.who,
      path: e.path,
      status,
      bytes,
      p50: pct(runs, 50),
      p95: pct(runs, 95),
      runs,
      statementsPerCall: per(counted),
      excludedCallsPerCall: Object.fromEntries(
        Object.entries(excluded).map(([k, v]) => [k, per(v)]),
      ),
      loadAvg: load(),
      ...(status === 200 ? {} : { error: head }),
    };
    results.push(row);
    console.log(
      `${key(e)}: p50 ${row.p50} p95 ${row.p95} stmts ${row.statementsPerCall} (HTTP ${status}, ${bytes} B, load ${row.loadAvg})`,
    );
  }
  await stopApi();
  await owner.end();
  const meta = {
    runs: RUNS,
    warmCallsUnrecorded: 1,
    appRole: APP_ROLE,
    excludedStatements: Object.fromEntries(excludedTexts),
    loadAvgBefore: loadBefore,
    loadAvgAfter: load(),
    date: new Date().toISOString(),
  };
  writeFileSync(out, JSON.stringify({ meta, results }, null, 2));
}

function xlsxHash(buf: Buffer): string {
  const dir = mkdtempSync(join(tmpdir(), 'b2x-'));
  try {
    const file = join(dir, 'x.xlsx');
    writeFileSync(file, buf);
    const names = execFileSync('unzip', ['-Z1', file]).toString('utf8').split('\n');
    const parts = names
      .filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n) || n === 'xl/sharedStrings.xml')
      .sort();
    const h = createHash('sha256');
    for (const p of parts) {
      h.update(`${p}\n`);
      h.update(execFileSync('unzip', ['-p', file, p], { maxBuffer: 200_000_000 }));
    }
    return h.digest('hex');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function sorted(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(sorted);
  if (x && typeof x === 'object')
    return Object.fromEntries(
      Object.entries(x as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, sorted(v)]),
    );
  return x;
}

function strip(x: unknown, drop: string[]): unknown {
  if (Array.isArray(x)) return x.map((v) => strip(v, drop));
  if (x && typeof x === 'object')
    return Object.fromEntries(
      Object.entries(x as Record<string, unknown>)
        .filter(([k]) => !drop.includes(k))
        .map(([k, v]) => [k, strip(v, drop)]),
    );
  return x;
}

async function fetchFigure(
  e: Endpoint,
  token: string,
): Promise<{ status: number; value: unknown }> {
  // A loaded machine can answer 503 STATS_BUSY (queue or statement timeout): that is not a
  // figure, so wait as the web does (Retry-After 5 s) and ask again, up to 5 times.
  let res = await fetch(`${API}${e.path}`, { headers: { Authorization: `Bearer ${token}` } });
  for (let i = 0; res.status === 503 && i < 5; i++) {
    await res.arrayBuffer();
    await new Promise((r) => setTimeout(r, 5000));
    res = await fetch(`${API}${e.path}`, { headers: { Authorization: `Bearer ${token}` } });
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (res.status !== 200) return { status: res.status, value: buf.toString('utf8').slice(0, 300) };
  if (isXlsx(e)) return { status: 200, value: { xlsxSha256: xlsxHash(buf) } };
  return {
    status: 200,
    value: sorted(strip(JSON.parse(buf.toString('utf8')), VOLATILE[e.name] ?? [])),
  };
}

async function figures(out: string): Promise<void> {
  const p1 = fixture()[0];
  const only = process.env['ONLY'] ? new RegExp(process.env['ONLY']) : null;
  const list = endpoints(p1).filter((e) => !only || only.test(e.name));
  await startApi();
  const auth = await tokens(p1);
  const dump: Record<string, unknown> = {};
  for (const e of list) {
    const a = await fetchFigure(e, auth[e.who]);
    const b = await fetchFigure(e, auth[e.who]);
    if (JSON.stringify(a) !== JSON.stringify(b))
      throw new Error(
        `${key(e)}: two identical calls differ (HTTP ${a.status} then ${b.status}); add the field to VOLATILE`,
      );
    dump[key(e)] = a;
    console.log(`${key(e)}: HTTP ${a.status}`);
  }
  await stopApi();
  writeFileSync(out, JSON.stringify(sorted(dump), null, 2));
}

async function main(): Promise<void> {
  const mode = process.argv[2];
  const out = process.env['OUT_FILE'];
  if (!out)
    throw new Error('OUT_FILE is required (e.g. e2e/artifacts/test-37/perf/batch2-after-a.json)');
  if (mode !== 'timing' && mode !== 'figures')
    throw new Error('usage: stats-batch2.ts timing|figures');
  mkdirSync(dirname(out), { recursive: true });
  if (mode === 'timing') await timing(out);
  else await figures(out);
}

await main().catch(async (err) => {
  await stopApi();
  throw err;
});
