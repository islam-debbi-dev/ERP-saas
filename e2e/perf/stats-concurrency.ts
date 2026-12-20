/**
 * Test 37 part C: statistics under concurrency, and what it does to the rest of the API.
 *
 *   tsx perf/stats-concurrency.ts   (same env as test:stats:perf; starts and stops the API)
 *
 * Probes: a one-line BL (POST /sales then POST /sales/:id/validate, tenant P1, dated today so
 * it stays outside the timed ranges) and a cheap GET (/units), timed idle (20 times) and then
 * in a loop while each load scenario runs.
 */
import { writeFileSync } from 'node:fs';
import { algiersToday } from '../lib/audit.ts';
import { API } from '../lib/config.ts';
import { idemKey } from '../lib/http.ts';
import { fixture, load, OUT, pct, startApi, stopApi, timed, ownerToken } from './lib.ts';
import { MONTH, type PerfTenant, YEAR } from './stats-endpoints.ts';

const today = algiersToday();

async function post(
  path: string,
  token: string,
  body: unknown,
): Promise<{ ms: number; status: number; json: { id?: string } }> {
  const start = performance.now();
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': idemKey('perf'),
    },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { id?: string };
  return { ms: performance.now() - start, status: res.status, json };
}

interface Probe {
  create: number[];
  validate: number[];
  get: number[];
  errors: string[];
}

async function probeOnce(t: PerfTenant, token: string, into: Probe): Promise<void> {
  const draft = await post('/sales', token, {
    type: 'BL',
    clientId: t.saleClientId,
    documentDate: today,
    lines: [{ productId: t.saleProductId, unitId: t.saleUnitId, qty: '1', unitPriceHt: '100' }],
  });
  into.create.push(draft.ms);
  if (draft.status >= 300)
    into.errors.push(`create HTTP ${draft.status} ${JSON.stringify(draft.json)}`);
  else {
    const done = await post(`/sales/${draft.json.id}/validate`, token, {
      paidAmount: '0',
      paymentMode: 'ESPECES',
      forceCredit: true,
    });
    into.validate.push(done.ms);
    if (done.status >= 300)
      into.errors.push(`validate HTTP ${done.status} ${JSON.stringify(done.json)}`);
  }
  const get = await timed('/units', token);
  into.get.push(get.ms);
  if (get.status !== 200) into.errors.push(`GET /units HTTP ${get.status}`);
}

const summary = (v: number[]) =>
  v.length ? { n: v.length, p50: pct(v, 50), p95: pct(v, 95), max: pct(v, 100) } : null;
const probeSummary = (p: Probe) => ({
  postSales: summary(p.create),
  postSalesValidate: summary(p.validate),
  getUnits: summary(p.get),
  errors: [...new Set(p.errors)],
});

async function main(): Promise<void> {
  const tenants = fixture();
  await startApi();
  const auth: string[] = [];
  for (const t of tenants) auth.push(await ownerToken(t));
  const p1 = tenants[0]!;
  const overview = (range: string) => `/stats/distribution/overview?${range}`;
  for (const token of auth) await timed(overview(MONTH), token);

  const idle: Probe = { create: [], validate: [], get: [], errors: [] };
  for (let i = 0; i < 20; i++) await probeOnce(p1, auth[0]!, idle);

  const scenarios = [
    {
      name: '10 concurrent overview, P1, 1 year',
      rounds: 5,
      calls: Array.from({ length: 10 }, () => 0),
      range: YEAR,
    },
    {
      name: '10 concurrent overview, P1, 1 month',
      rounds: 5,
      calls: Array.from({ length: 10 }, () => 0),
      range: MONTH,
    },
    { name: '3 tenants at once, 1 call each, 1 year', rounds: 5, calls: [0, 1, 2], range: YEAR },
    {
      name: '3 tenants at once, 10 calls each, 1 year',
      rounds: 3,
      calls: Array.from({ length: 30 }, (_, i) => i % 3),
      range: YEAR,
    },
  ];
  const out = [];
  for (const s of scenarios) {
    const times: number[][] = tenants.map(() => []);
    const statuses: Record<number, number> = {};
    const probe: Probe = { create: [], validate: [], get: [], errors: [] };
    const roundMs: number[] = [];
    let running = true;
    const probes = (async () => {
      while (running) {
        await probeOnce(p1, auth[0]!, probe);
        await new Promise((r) => setTimeout(r, 100));
      }
    })();
    for (let round = 0; round < s.rounds; round++) {
      const start = performance.now();
      await Promise.all(
        s.calls.map(async (i) => {
          const r = await timed(overview(s.range), auth[i]!);
          times[i]!.push(r.ms);
          statuses[r.status] = (statuses[r.status] ?? 0) + 1;
        }),
      );
      roundMs.push(performance.now() - start);
    }
    running = false;
    await probes;
    const row = {
      name: s.name,
      all: summary(times.flat()),
      perTenant: tenants
        .map((t, i) => ({ tenant: t.label, ...summary(times[i]!) }))
        .filter((x) => x.n),
      round: summary(roundMs),
      statuses,
      probesDuring: probeSummary(probe),
      loadAvg: load(),
    };
    console.log(JSON.stringify(row));
    out.push(row);
  }
  writeFileSync(
    `${OUT}concurrency.json`,
    JSON.stringify({ idle: probeSummary(idle), scenarios: out }, null, 2),
  );
  console.log(JSON.stringify({ idle: probeSummary(idle) }));
  await stopApi();
}

await main().catch(async (err) => {
  await stopApi();
  throw err;
});
