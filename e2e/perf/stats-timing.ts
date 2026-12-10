/**
 * Test 37 part C: every statistics endpoint on the bulk data, cold and warm, 10 runs each.
 * Budget 600 ms.
 *
 *   e2e/perf/stack.sh db            (the data of test:stats:perf:bulk)
 *   pnpm --filter erp-e2e test:stats:perf                 (starts and stops the API itself)
 *
 * Env: RUNS (10), ONLY=<regexp on the name>, SKIP_COLD=1, SKIP_WARM=1, FORCE=1 (measure again what
 * timing.json already holds). Run it under `caffeinate -i`: a sleeping Mac gives hours-long samples.
 * Cold = before every run, `docker restart` of Postgres and a new API process: shared buffers,
 * backend caches and the API are empty. The page cache of Docker's VM is not dropped (it is
 * shared with other containers), so cold is not "from disk".
 * Warm = one unrecorded call, then the runs back to back on the running stack.
 * Writes artifacts/test-37/perf/timing.json and timing.md.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fixture, load, OUT, pct, restartCold, startApi, stopApi, timed, tokens } from './lib.ts';
import { endpoints, type Endpoint } from './stats-endpoints.ts';

const RUNS = Number(process.env['RUNS'] ?? 10);
const BUDGET = 600;

interface Phase {
  p50: number;
  p95: number;
  runs: number[];
  loadAvg: number;
}
interface Result extends Endpoint {
  status: number;
  bytes: number;
  error?: string;
  cold?: Phase;
  warm?: Phase;
}

const FILE = `${OUT}timing.json`;

function save(results: Result[]): void {
  writeFileSync(FILE, JSON.stringify({ budgetMs: BUDGET, runs: RUNS, results }, null, 2));
  const names = [...new Set(results.map((r) => r.name))];
  const find = (name: string, period: string) =>
    results.find((r) => r.name === name && r.period === period);
  const cell = (p?: Phase) => (p ? `${p.p50} / ${p.p95}` : 'not run');
  const flag = (r?: Result) => {
    const worst = Math.max(r?.cold?.p95 ?? 0, r?.warm?.p95 ?? 0);
    if (r?.error) return `HTTP ${r.status}`;
    return worst > 2 * BUDGET ? 'over 2x' : worst > BUDGET ? 'over' : 'ok';
  };
  const row = (name: string, period: string, label: string) => {
    const r = find(name, period);
    return r ? `| ${name} | ${label} | ${cell(r.cold)} | ${cell(r.warm)} | ${flag(r)} |` : null;
  };
  const lines = [
    '| Endpoint | Period | Cold p50 / p95 (ms) | Warm p50 / p95 (ms) | Budget 600 ms |',
    '|---|---|---|---|---|',
    ...names.flatMap((n) =>
      [row(n, '1m', '1 month'), row(n, '1y', '1 year'), row(n, 'fixed', 'its own')].filter(Boolean),
    ),
  ];
  writeFileSync(`${OUT}timing.md`, `${lines.join('\n')}\n`);
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const p1 = fixture()[0]!;
  const only = process.env['ONLY'] ? new RegExp(process.env['ONLY']) : null;
  const list = endpoints(p1).filter((e) => !only || only.test(e.name));
  const old: Result[] = existsSync(FILE)
    ? (JSON.parse(readFileSync(FILE, 'utf8')) as { results: Result[] }).results
    : [];
  const key = (e: { name: string; period: string }) => `${e.name}@${e.period}`;
  const results = new Map(old.map((r) => [key(r), r]));
  const ordered = () =>
    endpoints(p1).flatMap((e) => (results.has(key(e)) ? [results.get(key(e))!] : []));

  await startApi();
  const auth = await tokens(p1);

  const measure = async (e: Endpoint, cold: boolean): Promise<void> => {
    const r = results.get(key(e)) ?? { ...e, status: 0, bytes: 0 };
    if (r[cold ? 'cold' : 'warm'] && !process.env['FORCE']) return;
    results.set(key(e), r);
    const runs: number[] = [];
    if (!cold) await timed(e.path, auth[e.who]);
    for (let i = 0; i < RUNS; i++) {
      if (cold) await restartCold();
      const t = await timed(e.path, auth[e.who]);
      r.status = t.status;
      r.bytes = t.bytes;
      if (t.status !== 200) r.error = t.head;
      else delete r.error;
      runs.push(Math.round(t.ms));
    }
    r[cold ? 'cold' : 'warm'] = { p50: pct(runs, 50), p95: pct(runs, 95), runs, loadAvg: load() };
    console.log(
      `${cold ? 'cold' : 'warm'} ${key(e)}: p50 ${pct(runs, 50)} p95 ${pct(runs, 95)} (HTTP ${r.status}, load ${load()})`,
    );
    save(ordered());
  };

  if (!process.env['SKIP_WARM']) for (const e of list) await measure(e, false);
  if (!process.env['SKIP_COLD']) for (const e of list) await measure(e, true);
  await stopApi();
}

await main().catch(async (err) => {
  await stopApi();
  throw err;
});
