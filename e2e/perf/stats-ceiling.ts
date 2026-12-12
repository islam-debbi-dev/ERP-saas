/**
 * Test 37 PR C: the one-year overview on the bulk data must stay under a ceiling.
 * Not part of `pnpm test` (it needs the perf stack: e2e/perf/stack.sh db, the data of
 * test:stats:perf:bulk).
 *
 *   pnpm test:stats:perf:ceiling            (CEILING_MS to override the default)
 *
 * One warm call, then RUNS (10) calls of the one-year overview; fails when the p50 is over
 * the ceiling. The ceiling is the measured p50 of the branch rounded up, not the 600 ms
 * target: see the notes of PR C.
 */
import { fixture, pct, startApi, stopApi, timed, tokens } from './lib.ts';
import { endpoints } from './stats-endpoints.ts';

const RUNS = Number(process.env['RUNS'] ?? 10);
const CEILING_MS = Number(process.env['CEILING_MS'] ?? 2200);

const p1 = fixture()[0]!;
const overview = endpoints(p1).find((e) => e.name === 'overview' && e.period === '1y')!;
await startApi();
let failed = false;
try {
  const auth = await tokens(p1);
  await timed(overview.path, auth[overview.who]);
  const runs: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const t = await timed(overview.path, auth[overview.who]);
    if (t.status !== 200) throw new Error(`overview answered ${t.status}`);
    runs.push(Math.round(t.ms));
  }
  const p50 = pct(runs, 50);
  console.log(JSON.stringify({ runs, p50, p95: pct(runs, 95), ceilingMs: CEILING_MS }));
  if (p50 > CEILING_MS) {
    console.error(`one-year overview p50 ${p50} ms is over the ceiling of ${CEILING_MS} ms`);
    failed = true;
  }
} finally {
  await stopApi();
}
process.exit(failed ? 1 : 0);
