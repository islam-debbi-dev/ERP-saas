/**
 * Phase 45 F3: the cost of the fiscal journal and the audit chain on the sale p95.
 * Times `POST /sales/quick` end to end (counter sale, paid in cash, two lines):
 * 50 warm-up sales, then 300 sales with 10 concurrent clients of ONE company, then 100 in
 * sequence. Prints p50/p95/p99 and writes JSON to `e2e/artifacts/f3-perf/<label>.json`.
 *
 *   API=http://127.0.0.1:3391 LABEL=B npx tsx e2e/perf/sale-p95.ts
 *
 * Run it through `e2e/perf/sale-p95.sh`, which makes the scratch database and the API.
 * It registers its own company, so it never touches existing data.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { ARTIFACTS } from '../lib/config.ts';
import { call, idemKey, register } from '../lib/http.ts';
import { pct } from './lib.ts';

const LABEL = process.env['LABEL'] ?? 'run';
const WARMUP = 50;
const CONCURRENT = 300;
const CLIENTS = 10;
const SEQUENTIAL = 100;
const PRODUCTS = 20;
const PASSWORD = 'Perf1234!x';

interface Stats {
  n: number;
  failures: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  wallMs: number;
}

const stats = (ms: number[], failures: number, wallMs: number): Stats => ({
  n: ms.length,
  failures,
  p50: pct(ms, 50),
  p95: pct(ms, 95),
  p99: pct(ms, 99),
  max: Math.round(Math.max(...ms)),
  wallMs: Math.round(wallMs),
});

async function main(): Promise<void> {
  const tag = Date.now().toString(36);
  const session = await register(`F3 perf ${tag}`, 'Perf Owner', `perf-${tag}@perf.local`, PASSWORD, 'DISTRIBUTEUR');
  const token = session.token;
  const get = async <T>(path: string): Promise<T> => (await call<T>(path, { token })).body;
  const post = async <T>(path: string, body: unknown): Promise<T> =>
    (await call<T>(path, { method: 'POST', token, body, idempotencyKey: idemKey('perf') })).body;

  const units = await get<{ id: string; code: string }[]>('/units');
  const levels = await get<{ id: string; position: number }[]>('/price-levels');
  const piece = units.find((u) => u.code === 'PIECE')!.id;
  const level = [...levels].sort((a, b) => a.position - b.position)[0]!.id;

  const productIds: string[] = [];
  for (let i = 0; i < PRODUCTS; i++) {
    const p = await post<{ id: string }>('/products', {
      reference: `PF-${tag}-${i}`,
      designation: `Perf article ${i}`,
      baseUnitId: piece,
      tvaRate: '19',
      minStock: '0',
      units: [{ unitId: piece, factorToBase: '1', barcode: null, isDefaultSale: true, isDefaultPurchase: true }],
      prices: [{ unitId: piece, priceLevelId: level, priceHt: '1000' }],
    });
    productIds.push(p.id);
  }
  await post('/stock/opening', {
    note: 'f3 perf opening',
    lines: productIds.map((productId) => ({ productId, unitId: piece, qty: '100000', unitCost: '600' })),
  });

  let counter = 0;
  const sale = async (): Promise<{ ms: number; ok: boolean; head: string }> => {
    const k = counter++;
    const a = productIds[k % PRODUCTS]!;
    const b = productIds[(k * 7 + 3) % PRODUCTS]!;
    const lines = a === b ? [{ productId: a, unitId: piece, qty: '2' }] : [
      { productId: a, unitId: piece, qty: '1' },
      { productId: b, unitId: piece, qty: '2' },
    ];
    const start = performance.now();
    const res = await fetch(`${process.env['API']}/sales/quick`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': idemKey('perfsale'),
      },
      body: JSON.stringify({ clientId: null, lines, paidAmount: '99999', paymentMode: 'ESPECES' }),
    });
    const text = await res.text();
    return { ms: performance.now() - start, ok: res.ok, head: res.ok ? '' : text.slice(0, 200) };
  };

  for (let i = 0; i < WARMUP; i++) {
    const r = await sale();
    if (!r.ok) throw new Error(`warm-up sale failed: ${r.head}`);
  }
  const loadBefore = Number(loadavg()[0]!.toFixed(1));

  // Concurrent: CLIENTS workers share a queue of CONCURRENT sales.
  const times: number[] = [];
  let failures = 0;
  let firstFailure = '';
  let left = CONCURRENT;
  const t0 = performance.now();
  await Promise.all(
    Array.from({ length: CLIENTS }, async () => {
      while (left > 0) {
        left -= 1;
        const r = await sale();
        if (r.ok) times.push(r.ms);
        else {
          failures += 1;
          firstFailure ||= r.head;
        }
      }
    }),
  );
  const concurrent = stats(times, failures, performance.now() - t0);

  const seqTimes: number[] = [];
  let seqFailures = 0;
  const t1 = performance.now();
  for (let i = 0; i < SEQUENTIAL; i++) {
    const r = await sale();
    if (r.ok) seqTimes.push(r.ms);
    else seqFailures += 1;
  }
  const sequential = stats(seqTimes, seqFailures, performance.now() - t1);
  const loadAfter = Number(loadavg()[0]!.toFixed(1));

  const out = { label: LABEL, at: new Date().toISOString(), warmup: WARMUP, clients: CLIENTS, concurrent, sequential, firstFailure, load: { before: loadBefore, after: loadAfter } };
  const dir = `${ARTIFACTS}f3-perf/`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}${LABEL}.json`, JSON.stringify(out, null, 2) + '\n');
  const row = (name: string, s: Stats) =>
    console.log(`${name.padEnd(11)} n=${s.n} fail=${s.failures} p50=${s.p50} p95=${s.p95} p99=${s.p99} max=${s.max} ms (wall ${s.wallMs} ms)`);
  console.log(`[${LABEL}] load avg ${loadBefore} -> ${loadAfter}`);
  row('concurrent', concurrent);
  row('sequential', sequential);
  if (firstFailure) console.log(`first failure: ${firstFailure}`);
  process.exit(concurrent.failures + sequential.failures > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
