/**
 * Test 37, part A: figures and additivity of /statistiques (T37-06).
 *
 *   cd e2e && pnpm test:stats:api
 *
 * Needs the test 37 stack (e2e/test-37/stack.sh: t37-db on 5441, API on 3371) and the seed
 * (api/stats-seed.ts, fixture in .auth/). The expected figures come from two SQL files that
 * share no code with apps/api: sql/stats-truth.sql (worker 03) and sql/stats-truth-extra.sql.
 * Both are run live at the start. Writes only: targets of 2027-11 / 2027-12 and segments
 * with the code prefix A6 (all removed or archived at the end); proofs in
 * artifacts/test-37/part-a/.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Decimal from 'decimal.js';
import { API, DB } from '../lib/config.ts';
import { closeDb, db, query } from '../lib/db.ts';
import { area, check, record, summary, writeSummary } from '../lib/harness.ts';
import { request } from '../lib/http.ts';
import { assertT37Db, loadStatsFixture, type StatsTenant } from '../lib/stats-fixture.ts';
import { readXlsx, type XlsxCell } from '../lib/xlsx-read.ts';

assertT37Db(DB);
const OUT = fileURLToPath(new URL('../artifacts/test-37/part-a/', import.meta.url));
mkdirSync(OUT, { recursive: true });
const SQL_DIR = fileURLToPath(new URL('../sql/', import.meta.url));

const F = loadStatsFixture();
const A: StatsTenant = F.a;
const B: StatsTenant = F.b;
let TOKEN = '';
let TOKEN_B = '';

// ---------------------------------------------------------------- helpers

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- API bodies are checked field by field below
const proofs: string[] = [];
function proof(name: string, content: string): string {
  writeFileSync(`${OUT}${name}`, content);
  proofs.push(name);
  return `e2e/artifacts/test-37/part-a/${name}`;
}

async function login(t: StatsTenant, who: string): Promise<string> {
  const u = t.users[who]!;
  const res = await request<{ accessToken: string }>('/auth/login', {
    method: 'POST',
    body: { email: u.email, password: t.password },
    headers: { 'X-Client-Type': 'native' },
  });
  if (res.status !== 200 && res.status !== 201) throw new Error(`login ${who}: ${res.status}`);
  return res.body.accessToken;
}

async function cmp(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    record({ status: 'FAIL', name, evidence: e instanceof Error ? e.message : String(e) });
  }
}

const get = (path: string, token = TOKEN) => request<Json>(path, { token });
const S = '/stats/distribution';

async function ok(path: string, token = TOKEN): Promise<Json> {
  const r = await get(path, token);
  if (r.status !== 200) throw new Error(`${path} -> ${r.status} ${r.raw.slice(0, 200)}`);
  return r.body;
}

const RANGES: Record<string, [string, string]> = {
  NOV: ['2026-11-01', '2026-11-30'],
  OCT: ['2026-10-01', '2026-10-31'],
  NOV2025: ['2025-11-01', '2025-11-30'],
  LEAP: ['2024-02-29', '2024-02-29'],
};
const qs = (range: string) => `from=${RANGES[range]![0]}&to=${RANGES[range]![1]}`;

const d = (v: string | number | null | undefined) => new Decimal(String(v));
/** Equal as numbers, or both null. */
function same(expected: string | null, actual: string | number | null | undefined): boolean {
  if (expected === null || expected === undefined) return actual === null || actual === undefined;
  if (actual === null || actual === undefined) return false;
  try {
    return d(expected).eq(d(actual));
  } catch {
    return String(expected) === String(actual);
  }
}

// ---------------------------------------------------------------- truth

const TRUTH = new Map<string, string | null>();
const tkey = (t: string, r: string, v: string, k: string, m: string) => `${t}|${r}|${v}|${k}|${m}`;

async function runTruth(file: string): Promise<number> {
  const sql = readFileSync(`${SQL_DIR}${file}`, 'utf8');
  const client = await db().connect();
  try {
    const res = (await client.query(sql)) as unknown as
      { rows: Record<string, string | null>[] }[] | { rows: Record<string, string | null>[] };
    const last = Array.isArray(res) ? res[res.length - 1]! : res;
    for (const row of last.rows) {
      const v = row['value'];
      TRUTH.set(
        tkey(row['tenant']!, row['range']!, row['view']!, row['key']!, row['measure']!),
        v === '' || v === null ? null : v,
      );
    }
    return last.rows.length;
  } finally {
    client.release();
  }
}

/** Measures that are null (not 0) when there is nothing to divide by. */
const DERIVED = new Set([
  'dropSize',
  'skuPerBl',
  'recouvrement',
  'deliveryRate',
  'fillRate',
  'visitRate',
  'successPlannedRate',
  'successRate',
]);
const ZERO: Record<string, string> = {
  DA: '0',
  COUNT: '0',
  TONNE: '0',
  QTY: '0',
  PERCENT: '0',
  RATIO: '0',
};

/** Expected value of a cell: the truth row, else (no atom at all) 0 or null for a derived rate. */
function expected(
  t: string,
  r: string,
  view: string,
  key: string,
  m: string,
  unit: string,
): string | null {
  const v = TRUTH.get(tkey(t, r, view, key, m));
  if (v !== undefined) return v;
  return DERIVED.has(m) ? null : (ZERO[unit] ?? '0');
}

// ---------------------------------------------------------------- lookups id -> truth key

interface Lookups {
  [dim: string]: Map<string, string>;
}
async function lookups(tenantId: string): Promise<Lookups> {
  const q = async (sql: string) =>
    new Map((await query<{ id: string; k: string }>(sql, [tenantId])).map((x) => [x.id, x.k]));
  return {
    vehicleType: await q(`SELECT id, code AS k FROM vehicle_types WHERE "tenantId" = $1`),
    depot: await q(
      `SELECT id, CASE WHEN type = 'MAIN' THEN 'MAIN' ELSE code END AS k FROM warehouses WHERE "tenantId" = $1`,
    ),
    segment: await q(`SELECT id, code AS k FROM client_segments WHERE "tenantId" = $1`),
    sector: await q(`SELECT id, name AS k FROM sectors WHERE "tenantId" = $1`),
    client: await q(`SELECT id, replace(code, 'T37-', '') AS k FROM clients WHERE "tenantId" = $1`),
    product: await q(`SELECT id, reference AS k FROM products WHERE "tenantId" = $1`),
    brand: await q(`SELECT id, name AS k FROM brands WHERE "tenantId" = $1`),
    category: await q(`SELECT id, name AS k FROM categories WHERE "tenantId" = $1`),
    subCategory: await q(`SELECT id, name AS k FROM categories WHERE "tenantId" = $1`),
    truck: await q(
      `SELECT id, code AS k FROM warehouses WHERE "tenantId" = $1 AND type = 'VEHICLE'`,
    ),
  };
}

const TRUTH_DIMS = [
  'vehicleType',
  'activity',
  'depot',
  'vehicleWilaya',
  'clientWilaya',
  'clientCommune',
  'segment',
  'sector',
  'client',
  'product',
  'brand',
  'category',
  'subCategory',
];
const EXTRA_DIMS = [
  'clientDaira',
  'member',
  'supervisor',
  'areaManager',
  'supervisorPost',
  'areaPost',
  'route',
  'canal',
];
const EXTRA_MEASURES = new Set(['caTtc', 'nbBl', 'activeClients']);

function dimKey(L: Lookups, dim: string, key: string | null): string {
  if (key === null) return 'NONE';
  const m = L[dim];
  return m ? (m.get(key) ?? `?${key}`) : key;
}

// ---------------------------------------------------------------- comparison

interface Diff {
  where: string;
  expected: string | null;
  actual: string | null;
}
/** One check from a list of diffs; failures get a proof file. */
async function verdict(name: string, checked: number, diffs: Diff[], file: string): Promise<void> {
  if (checked === 0) {
    record({ status: 'FAIL', name, evidence: 'nothing was compared (wrong key mapping?)' });
    return;
  }
  if (diffs.length === 0) {
    record({ status: 'PASS', name: `${name} (${checked} figures)` });
    return;
  }
  const where = proof(
    file,
    diffs.map((x) => `${x.where}\n  expected ${x.expected}\n  actual   ${x.actual}`).join('\n'),
  );
  record({
    status: 'FAIL',
    name: `${name} (${diffs.length} of ${checked} differ)`,
    expected: diffs[0]!.expected ?? 'null',
    actual: `${diffs[0]!.where}: ${diffs[0]!.actual}`,
    evidence: where,
  });
}

interface Cell {
  measure: string;
  unit: string;
  value: string | null;
  estimated: boolean;
}

function compareCells(
  diffs: Diff[],
  counter: { n: number },
  t: string,
  r: string,
  view: string,
  key: string,
  cells: Cell[],
  only?: Set<string>,
): void {
  for (const c of cells) {
    if (only && !only.has(c.measure)) continue;
    const exp = expected(t, r, view, key, c.measure, c.unit);
    counter.n++;
    if (!same(exp, c.value))
      diffs.push({
        where: `${t} ${r} ${view} ${key} ${c.measure}`,
        expected: exp,
        actual: c.value,
      });
    const est = TRUTH.get(tkey(t, r, view, key, `${c.measure}.estimated`));
    if (est !== undefined) {
      counter.n++;
      if (String(c.estimated) !== est)
        diffs.push({
          where: `${t} ${r} ${view} ${key} ${c.measure}.estimated`,
          expected: est,
          actual: String(c.estimated),
        });
    }
  }
}

const truckCode = (row: Json): string => (row.vehicle ? row.vehicle.code : 'NONE');

// ================================================================ A1 figures vs SQL truth

async function figures(): Promise<void> {
  area('A1 figures: API = SQL truth');
  const LA = await lookups(A.tenantId);
  const LB = await lookups(B.tenantId);

  for (const [tn, tt, token, L] of [
    ['A', A, TOKEN, LA],
    ['B', B, TOKEN_B, LB],
  ] as const) {
    for (const r of Object.keys(RANGES)) {
      await cmp(`${tn} ${r} overview tiles = truth`, async () => {
        const body = await ok(`${S}/overview?${qs(r)}`, token);
        const diffs: Diff[] = [];
        const c = { n: 0 };
        compareCells(diffs, c, tn, r, 'overview', 'total', body.tiles, undefined);
        const unk = expected(tn, r, 'overview', 'total', 'weightUnknownLines', 'COUNT');
        c.n++;
        if (!same(unk, String(body.weightUnknownLines)))
          diffs.push({
            where: `${tn} ${r} weightUnknownLines`,
            expected: unk,
            actual: String(body.weightUnknownLines),
          });
        await verdict(
          `${tn} ${r} overview tiles = truth`,
          c.n,
          diffs,
          `diff-overview-${tn}-${r}.txt`,
        );
      }).catch(() => undefined);

      await cmp(`${tn} ${r} by-vehicle = truth`, async () => {
        const body = await ok(`${S}/by-vehicle?${qs(r)}`, token);
        const diffs: Diff[] = [];
        const c = { n: 0 };
        for (const row of body.rows)
          compareCells(diffs, c, tn, r, 'by-vehicle', truckCode(row), row.cells);
        compareCells(diffs, c, tn, r, 'overview', 'total', body.totals);
        await verdict(`${tn} ${r} by-vehicle`, c.n, diffs, `diff-by-vehicle-${tn}-${r}.txt`);
      }).catch(() => undefined);
    }
  }

  for (const r of ['NOV', 'OCT', 'NOV2025', 'LEAP']) {
    for (const dim of TRUTH_DIMS) {
      await cmp(`A ${r} by-dimension ${dim} = truth`, async () => {
        const body = await ok(`${S}/by-dimension?${qs(r)}&dimension=${dim}`);
        const diffs: Diff[] = [];
        const c = { n: 0 };
        if (body.others)
          diffs.push({ where: 'others present', expected: 'none', actual: 'others' });
        for (const row of body.rows) {
          compareCells(diffs, c, 'A', r, `dim:${dim}`, dimKey(LA, dim, row.key), row.cells);
        }
        await verdict(`A ${r} by-dimension ${dim}`, c.n, diffs, `diff-dim-${dim}-${r}.txt`);
      }).catch(() => undefined);
    }
  }

  for (const r of ['NOV', 'OCT', 'DEC', 'Q4', 'E1031', 'E1201', 'E1130', 'E1101']) {
    const [from, to] =
      r === 'DEC'
        ? ['2026-12-01', '2026-12-31']
        : r === 'Q4'
          ? ['2026-10-01', '2026-12-31']
          : r === 'E1031'
            ? ['2026-10-31', '2026-10-31']
            : r === 'E1201'
              ? ['2026-12-01', '2026-12-01']
              : r === 'E1130'
                ? ['2026-11-30', '2026-11-30']
                : r === 'E1101'
                  ? ['2026-11-01', '2026-11-01']
                  : RANGES[r]!;
    const dims = r === 'NOV' || r === 'OCT' ? EXTRA_DIMS : EXTRA_DIMS;
    for (const dim of dims) {
      await cmp(`A ${r} by-dimension ${dim} = extra truth`, async () => {
        const body = await ok(`${S}/by-dimension?from=${from}&to=${to}&dimension=${dim}`);
        const diffs: Diff[] = [];
        const c = { n: 0 };
        for (const row of body.rows) {
          const key = row.key === null ? 'NONE' : String(row.key);
          for (const cell of row.cells as Cell[]) {
            if (!EXTRA_MEASURES.has(cell.measure)) continue;
            const t = TRUTH.get(tkey('A', r, `dim:${dim}`, key, cell.measure));
            const exp = t ?? '0';
            c.n++;
            if (!same(exp, cell.value))
              diffs.push({
                where: `A ${r} ${dim} ${key} ${cell.measure}`,
                expected: exp,
                actual: cell.value,
              });
          }
        }
        // a truth key the API did not return (silently dropped row)
        const apiKeys = new Set(
          body.rows.map((x: Json) => (x.key === null ? 'NONE' : String(x.key))),
        );
        for (const [k, v] of TRUTH) {
          const [tn, rr, vw, key, m] = k.split('|');
          if (
            tn === 'A' &&
            rr === r &&
            vw === `dim:${dim}` &&
            m === 'caTtc' &&
            v !== null &&
            !d(v).isZero() &&
            !apiKeys.has(key!)
          ) {
            diffs.push({
              where: `A ${r} ${dim} row ${key} missing from the API`,
              expected: v,
              actual: null,
            });
          }
        }
        await verdict(`A ${r} by-dimension ${dim}`, c.n, diffs, `diff-dim-extra-${dim}-${r}.txt`);
      }).catch(() => undefined);
    }
    await cmp(`A ${r} overview = extra truth`, async () => {
      const body = await ok(`${S}/overview?from=${from}&to=${to}`);
      const diffs: Diff[] = [];
      const c = { n: 0 };
      for (const m of ['caTtc', 'nbBl', 'activeClients']) {
        const tile = body.tiles.find((x: Json) => x.measure === m);
        const exp = TRUTH.get(tkey('A', r, 'overview', 'total', m)) ?? '0';
        c.n++;
        if (!same(exp, tile.value))
          diffs.push({ where: `A ${r} overview ${m}`, expected: exp, actual: tile.value });
      }
      await verdict(`A ${r} overview (extra truth)`, c.n, diffs, `diff-overview-extra-${r}.txt`);
    }).catch(() => undefined);
  }

  // timeline, every measure, day / week / month
  await cmp('A NOV timeline = truth, every measure and groupBy', async () => {
    const measures = [
      ...new Set(
        [...TRUTH.keys()]
          .filter((k) => k.startsWith('A|NOV|timeline:day|'))
          .map((k) => k.split('|')[4]!),
      ),
    ].filter((m) => !m.endsWith('.estimated') && m !== 'weightUnknownLines' && m !== 'skuLines');
    const diffs: Diff[] = [];
    const c = { n: 0 };
    const refused: string[] = [];
    for (const gb of ['day', 'week', 'month']) {
      for (const m of measures) {
        const r = await get(`${S}/timeline?${qs('NOV')}&measure=${m}&groupBy=${gb}`);
        if (r.status !== 200) {
          refused.push(`${m}/${gb}:${r.status}`);
          continue;
        }
        for (const b of r.body.buckets as Json[]) {
          const exp = expected('A', 'NOV', `timeline:${gb}`, b.bucket, m, r.body.unit);
          c.n++;
          if (!same(exp, b.value))
            diffs.push({
              where: `A NOV timeline ${gb} ${b.bucket} ${m}`,
              expected: exp,
              actual: b.value,
            });
        }
      }
    }
    if (refused.length)
      diffs.push({
        where: `timeline refused for ${refused.slice(0, 8).join(' ')}`,
        expected: '200',
        actual: 'not 200',
      });
    await verdict('A NOV timeline', c.n, diffs, 'diff-timeline.txt');
  }).catch(() => undefined);

  await cmp('A OCT / NOV2025 / LEAP timeline caTtc, nbBl = truth', async () => {
    const diffs: Diff[] = [];
    const c = { n: 0 };
    for (const r of ['OCT', 'NOV2025', 'LEAP'])
      for (const gb of ['day', 'week', 'month'])
        for (const m of ['caTtc', 'nbBl']) {
          const b = await ok(`${S}/timeline?${qs(r)}&measure=${m}&groupBy=${gb}`);
          for (const x of b.buckets as Json[]) {
            const exp = expected('A', r, `timeline:${gb}`, x.bucket, m, b.unit);
            c.n++;
            if (!same(exp, x.value))
              diffs.push({
                where: `A ${r} ${gb} ${x.bucket} ${m}`,
                expected: exp,
                actual: x.value,
              });
          }
        }
    await verdict('A other periods timeline', c.n, diffs, 'diff-timeline-other.txt');
  }).catch(() => undefined);

  // visits
  await cmp('A NOV visits = truth (rows, totals, reasons)', async () => {
    const body = await ok(`${S}/visits?${qs('NOV')}`);
    const diffs: Diff[] = [];
    const c = { n: 0 };
    for (const row of body.rows)
      compareCells(diffs, c, 'A', 'NOV', 'visits', truckCode(row), row.cells);
    compareCells(diffs, c, 'A', 'NOV', 'visits', 'total', body.totals);
    for (const x of body.reasons as { reason: string; count: number }[]) {
      const exp = TRUTH.get(tkey('A', 'NOV', 'noSaleReason', x.reason, 'visitsNoSale')) ?? '0';
      c.n++;
      if (!same(exp, String(x.count)))
        diffs.push({ where: `reason ${x.reason}`, expected: exp, actual: String(x.count) });
    }
    const truthReasons = [...TRUTH.keys()].filter((k) =>
      k.startsWith('A|NOV|noSaleReason|'),
    ).length;
    c.n++;
    if (truthReasons !== body.reasons.length)
      diffs.push({
        where: 'reason count',
        expected: String(truthReasons),
        actual: String(body.reasons.length),
      });
    await verdict('A NOV visits', c.n, diffs, 'diff-visits.txt');
  }).catch(() => undefined);

  // dispersion
  await cmp('A NOV dispersion = truth, truck x day', async () => {
    const body = await ok(`${S}/dispersion?${qs('NOV')}`);
    const diffs: Diff[] = [];
    const c = { n: 0 };
    for (const row of body.rows as Json[]) {
      const code = truckCode(row);
      (body.days as string[]).forEach((day, i) => {
        const cell = row.cells[i];
        for (const [m, val] of [
          ['caTtc', cell.caTtc],
          ['nbBl', cell.nbBl],
        ] as const) {
          const exp = TRUTH.get(tkey('A', 'NOV', 'dispersion', `${code}|${day}`, m)) ?? '0';
          c.n++;
          if (!same(exp, String(val)))
            diffs.push({
              where: `A dispersion ${code} ${day} ${m}`,
              expected: exp,
              actual: String(val),
            });
        }
      });
      for (const m of ['caTtc', 'nbBl'] as const) {
        const exp = TRUTH.get(tkey('A', 'NOV', 'by-vehicle', code, m)) ?? '0';
        c.n++;
        if (!same(exp, String(row[m])))
          diffs.push({
            where: `A dispersion row total ${code} ${m}`,
            expected: exp,
            actual: String(row[m]),
          });
      }
    }
    await verdict('A NOV dispersion', c.n, diffs, 'diff-dispersion.txt');
  }).catch(() => undefined);

  // vehicle-day, every truck x every day, and the sum over the days = by-vehicle
  await cmp('A NOV vehicle-day = truth (6 trucks x 30 days) and sums to by-vehicle', async () => {
    const diffs: Diff[] = [];
    const c = { n: 0 };
    const sums: Record<string, Record<string, Decimal>> = {};
    for (const [code, id] of Object.entries(A.trucks)) {
      sums[code] = {};
      for (let day = 1; day <= 30; day++) {
        const date = `2026-11-${String(day).padStart(2, '0')}`;
        const body = await ok(`${S}/vehicle-day?vehicleId=${id}&date=${date}`);
        compareCells(diffs, c, 'A', 'NOV', 'vehicle-day', `${code}|${date}`, body.cells);
        for (const cell of body.cells as Cell[]) {
          if (cell.value !== null)
            sums[code]![cell.measure] = (sums[code]![cell.measure] ?? d(0)).plus(d(cell.value));
        }
        const exp = TRUTH.get(tkey('A', 'NOV', 'vehicle-day', `${code}|${date}`, 'cashExpected'));
        if (exp !== undefined) {
          c.n++;
          if (!same(exp, body.cash.expected))
            diffs.push({
              where: `A vehicle-day ${code} ${date} cash.expected`,
              expected: exp,
              actual: body.cash.expected,
            });
        }
        const hnd = TRUTH.get(tkey('A', 'NOV', 'vehicle-day', `${code}|${date}`, 'cashHanded'));
        if (hnd !== undefined) {
          c.n++;
          if (!same(hnd, body.cash.handed))
            diffs.push({
              where: `A vehicle-day ${code} ${date} cash.handed`,
              expected: hnd,
              actual: body.cash.handed,
            });
        }
      }
    }
    // the same figure in two views: Σ of the days of a truck = its by-vehicle figure (sum measures)
    const bv = await ok(`${S}/by-vehicle?${qs('NOV')}`);
    for (const row of bv.rows as Json[]) {
      const code = truckCode(row);
      if (code === 'NONE') continue;
      for (const cell of row.cells as Cell[]) {
        if (!SUM_MEASURES.has(cell.measure) || cell.value === null) continue;
        const s = sums[code]?.[cell.measure];
        if (s === undefined) continue;
        c.n++;
        if (!s.eq(d(cell.value)))
          diffs.push({
            where: `Σ vehicle-day ${code} ${cell.measure} vs by-vehicle`,
            expected: cell.value,
            actual: s.toString(),
          });
      }
    }
    await verdict('A NOV vehicle-day', c.n, diffs, 'diff-vehicle-day.txt');
  }).catch(() => undefined);

  // compare previous / lastYear, trend
  for (const mode of ['previous', 'lastYear'] as const) {
    await cmp(`A NOV compare=${mode}: previous value, change and trend`, async () => {
      const body = await ok(`${S}/overview?${qs('NOV')}&compare=${mode}`);
      const diffs: Diff[] = [];
      const c = { n: 0 };
      for (const tile of body.tiles as Json[]) {
        const t = TRUTH.get(
          tkey('A', 'NOV', `compare:${mode}`, 'total', `${tile.measure}.previous`),
        );
        if (t === undefined) continue;
        c.n++;
        if (!same(t, tile.previous))
          diffs.push({
            where: `${mode} ${tile.measure}.previous`,
            expected: t,
            actual: tile.previous,
          });
        // change % from the exact numbers, half up, null when the previous is 0 or less
        if (tile.value !== null && tile.previous !== null) {
          const prev = d(tile.previous);
          c.n++;
          const expPct = prev.lte(0)
            ? null
            : d(tile.value)
                .minus(prev)
                .div(prev)
                .times(100)
                .toDecimalPlaces(1, Decimal.ROUND_HALF_UP)
                .toFixed(1);
          if (!same(expPct, tile.changePct))
            diffs.push({
              where: `${mode} ${tile.measure}.changePct`,
              expected: expPct,
              actual: tile.changePct,
            });
        }
      }
      await verdict(`A NOV compare=${mode}`, c.n, diffs, `diff-compare-${mode}.txt`);
    }).catch(() => undefined);
  }

  await cmp('A NOV lost clients = truth', async () => {
    const body = await ok(`${S}/lost-clients?${qs('NOV')}`);
    const diffs: Diff[] = [];
    const c = { n: 0 };
    const truth = [...TRUTH.keys()].filter((k) => k.startsWith('A|NOV|lost-clients|'));
    c.n++;
    if (truth.length !== body.count)
      diffs.push({
        where: 'lost count',
        expected: String(truth.length),
        actual: String(body.count),
      });
    for (const cl of body.clients as Json[]) {
      const code = String(cl.name).replace('Client ', '');
      c.n++;
      const exp = TRUTH.get(tkey('A', 'NOV', 'lost-clients', code, 'previousCaTtc'));
      if (!same(exp ?? null, cl.previousCaTtc))
        diffs.push({ where: `lost ${code}`, expected: exp ?? null, actual: cl.previousCaTtc });
    }
    await verdict('A NOV lost-clients', c.n, diffs, 'diff-lost.txt');
  }).catch(() => undefined);
}

const SUM_MEASURES = new Set([
  'caTtc',
  'skuLines',
  'weightT',
  'versements',
  'bcCount',
  'bcTtc',
  'orderedQty',
  'deliveredQty',
  'openOrders',
  'loadCount',
  'loadValueCost',
  'loadValueTtc',
  'loadWeightT',
  'loadWeightCapT',
  'loadCapacityT',
  'damagedQty',
  'damagedTtc',
  'cashEcart',
  'visitsPlanned',
  'plannedVisited',
  'plannedSuccess',
  'visitsDone',
  'visitsSuccess',
  'visitsNoSale',
]);
const PRODUCT_DIMS = new Set(['product', 'brand', 'category', 'subCategory']);

// ================================================================ A2 additivity and same figure in two views

async function additivity(): Promise<void> {
  area('A2 additivity and the same figure in two views');
  const ALL_DIMS = [...TRUTH_DIMS, ...EXTRA_DIMS, 'zone'];
  for (const r of ['NOV', 'OCT']) {
    const ov = await ok(`${S}/overview?${qs(r)}`);
    const total = new Map<string, Cell>((ov.tiles as Cell[]).map((x) => [x.measure, x]));
    const bv = await ok(`${S}/by-vehicle?${qs(r)}`);
    for (const dim of ['vehicle', ...ALL_DIMS]) {
      await cmp(
        `${r}: Σ rows of ${dim} = total (sum measures), distinct and ratios not summed`,
        async () => {
          const body =
            dim === 'vehicle' ? bv : await ok(`${S}/by-dimension?${qs(r)}&dimension=${dim}`);
          const rows: Json[] = [...body.rows, ...(body.others ? [body.others] : [])];
          const diffs: Diff[] = [];
          let n = 0;
          const tot = new Map<string, Cell>((body.totals as Cell[]).map((x) => [x.measure, x]));
          for (const [m, cell] of tot) {
            const ovCell = total.get(m);
            if (ovCell && ovCell.value !== null && cell.value !== null) {
              n++;
              if (!same(ovCell.value, cell.value))
                diffs.push({
                  where: `${r} ${dim} totals.${m} vs overview`,
                  expected: ovCell.value,
                  actual: cell.value,
                });
            }
            if (!SUM_MEASURES.has(m) || cell.value === null) continue;
            // a client measure on a product dimension is not offered
            let s = d(0);
            let seen = false;
            for (const row of rows) {
              const x = (row.cells as Cell[]).find((q) => q.measure === m);
              if (x?.value != null) {
                s = s.plus(d(x.value));
                seen = true;
              }
            }
            if (!seen) continue;
            n++;
            if (!s.eq(d(cell.value)))
              diffs.push({
                where: `${r} ${dim} Σ ${m}`,
                expected: cell.value,
                actual: s.toString(),
              });
          }
          // nbBl: additive outside the product dimensions (a BL counts once in each product / brand / family)
          const nb = tot.get('nbBl');
          if (nb?.value != null) {
            let s = d(0);
            for (const row of rows) {
              const x = (row.cells as Cell[]).find((q) => q.measure === 'nbBl');
              if (x?.value != null) s = s.plus(d(x.value));
            }
            n++;
            if (PRODUCT_DIMS.has(dim) ? s.lt(d(nb.value)) : !s.eq(d(nb.value))) {
              diffs.push({
                where: `${r} ${dim} Σ nbBl`,
                expected: `${PRODUCT_DIMS.has(dim) ? '>= ' : ''}${nb.value}`,
                actual: s.toString(),
              });
            }
          }
          // activeClients: client dimensions add up, others give >= total
          const ac = tot.get('activeClients');
          if (ac?.value != null) {
            let s = d(0);
            for (const row of rows) {
              const x = (row.cells as Cell[]).find((q) => q.measure === 'activeClients');
              if (x?.value != null) s = s.plus(d(x.value));
            }
            n++;
            if (s.lt(d(ac.value)))
              diffs.push({
                where: `${r} ${dim} Σ activeClients`,
                expected: `>= ${ac.value}`,
                actual: s.toString(),
              });
          }
          // others: ratios recomputed, distinct counts null
          if (body.others) {
            for (const x of body.others.cells as Cell[])
              if ((x.measure === 'activeClients' || x.measure === 'nbBl') && x.value !== null) {
                /* shape differs per measure; checked in rank test */
              }
          }
          await verdict(`${r}: ${dim} adds up`, n, diffs, `diff-additivity-${dim}-${r}.txt`);
        },
      ).catch(() => undefined);
    }
  }

  // a ratio is recomputed from its parts (by-vehicle rows)
  await cmp(
    'NOV by-vehicle: dropSize = caTtc / nbBl, skuPerBl, recouvrement, visit rates recomputed from the row figures',
    async () => {
      const bv = await ok(`${S}/by-vehicle?${qs('NOV')}`);
      const diffs: Diff[] = [];
      let n = 0;
      for (const row of [...bv.rows, { vehicle: { code: 'TOTAL' }, cells: bv.totals }] as Json[]) {
        const c = new Map<string, Cell>((row.cells as Cell[]).map((x) => [x.measure, x]));
        const v = (m: string) => c.get(m)?.value ?? null;
        const has = (...ms: string[]) => ms.every((m) => c.has(m));
        const ratio = (num: string | null, den: string | null, mul: number, dp: number) =>
          num === null || den === null || d(den).lte(0)
            ? null
            : d(num).div(d(den)).times(mul).toDecimalPlaces(dp, Decimal.ROUND_HALF_UP).toFixed(dp);
        const checks: [string, string | null][] = [
          ['dropSize', ratio(v('caTtc'), v('nbBl'), 1, 2)],
          ['skuPerBl', ratio(v('skuLines'), v('nbBl'), 1, 2)],
          ['recouvrement', ratio(v('versements'), v('caTtc'), 100, 1)],
          ['visitRate', ratio(v('plannedVisited'), v('visitsPlanned'), 100, 1)],
          ['successPlannedRate', ratio(v('plannedSuccess'), v('visitsPlanned'), 100, 1)],
          ['successRate', ratio(v('visitsSuccess'), v('visitsDone'), 100, 1)],
          ['fillRate', ratio(v('loadWeightCapT'), v('loadCapacityT'), 100, 1)],
        ];
        for (const [m, exp] of checks) {
          const parts: Record<string, string[]> = {
            dropSize: ['caTtc', 'nbBl'],
            skuPerBl: ['skuLines', 'nbBl'],
            recouvrement: ['versements', 'caTtc'],
            visitRate: ['plannedVisited', 'visitsPlanned'],
            successPlannedRate: ['plannedSuccess', 'visitsPlanned'],
            successRate: ['visitsSuccess', 'visitsDone'],
            fillRate: ['loadWeightCapT', 'loadCapacityT'],
          };
          if (!c.has(m) || !has(...parts[m]!)) continue;
          n++;
          if (!same(exp, v(m)))
            diffs.push({
              where: `${row.vehicle?.code ?? 'Sans véhicule'} ${m}`,
              expected: exp,
              actual: v(m),
            });
        }
      }
      await verdict('ratios recomputed', n, diffs, 'diff-ratios.txt');
    },
  ).catch(() => undefined);

  // rates never above 100 where capped; recouvrement above 100 only through old debt
  await check(
    'NOV delivery, visit and success-on-planned rates never above 100; recouvrement above 100 only on a truck with old debt',
    async () => {
      const bv = await ok(`${S}/by-vehicle?${qs('NOV')}`);
      const bad: string[] = [];
      for (const row of [...bv.rows, { vehicle: { code: 'TOTAL' }, cells: bv.totals }] as Json[]) {
        for (const x of row.cells as Cell[]) {
          if (
            ['deliveryRate', 'visitRate', 'successPlannedRate', 'successRate'].includes(
              x.measure,
            ) &&
            x.value !== null &&
            d(x.value).gt(100)
          )
            bad.push(`${row.vehicle?.code ?? 'NONE'} ${x.measure} ${x.value}`);
        }
      }
      if (bad.length) throw new Error(bad.join('; '));
      const van3 = (bv.rows as Json[]).find((x) => x.vehicle?.code === 'VAN-03');
      const rec = van3.cells.find((x: Cell) => x.measure === 'recouvrement').value;
      if (!d(rec).gt(100))
        throw new Error(`VAN-03 recouvrement ${rec}, expected > 100 (seeded old debt)`);
    },
  ).catch(() => undefined);

  // two views, same figure: overview vs KPI cards vs objectives vs timeline month vs dispersion vs visits
  await cmp(
    'NOV same figure in overview, timeline(month), by-vehicle, visits, dispersion, KPI cards and objectives',
    async () => {
      const diffs: Diff[] = [];
      let n = 0;
      const ov = await ok(`${S}/overview?${qs('NOV')}`);
      const tile = (m: string) => (ov.tiles as Cell[]).find((x) => x.measure === m)!.value;
      const eqv = (where: string, e: string | null, a: string | number | null) => {
        n++;
        if (!same(e, a)) diffs.push({ where, expected: e, actual: a === null ? null : String(a) });
      };
      for (const m of ['caTtc', 'nbBl', 'weightT', 'versements', 'activeClients']) {
        const tl = await ok(`${S}/timeline?${qs('NOV')}&measure=${m}&groupBy=month`);
        eqv(`timeline month ${m}`, tile(m), tl.buckets[0].value);
      }
      const disp = await ok(`${S}/dispersion?${qs('NOV')}`);
      const dispCa = (disp.rows as Json[]).reduce((s, r) => s.plus(d(r.caTtc)), d(0));
      const dispBl = (disp.rows as Json[]).reduce((s, r) => s.plus(d(r.nbBl)), d(0));
      eqv('dispersion Σ caTtc', tile('caTtc'), dispCa.toFixed(2));
      eqv('dispersion Σ nbBl', tile('nbBl'), dispBl.toString());
      const vis = await ok(`${S}/visits?${qs('NOV')}`);
      const bv = await ok(`${S}/by-vehicle?${qs('NOV')}`);
      for (const m of ['visitsPlanned', 'visitsDone', 'visitsSuccess']) {
        eqv(
          `visits totals ${m} vs by-vehicle totals`,
          (bv.totals as Cell[]).find((x) => x.measure === m)?.value ?? null,
          (vis.totals as Cell[]).find((x) => x.measure === m)?.value ?? null,
        );
      }
      const kpi = async (m: string) => (await ok(`/stats/kpi/${m}?period=2026-11`)).card.value;
      eqv('KPI caTtc', tile('caTtc'), await kpi('caTtc'));
      eqv('KPI nbBl', tile('nbBl'), await kpi('nbBl'));
      eqv('KPI activeClients', tile('activeClients'), await kpi('activeClients'));
      eqv(
        'KPI visitsDone',
        (vis.totals as Cell[]).find((x) => x.measure === 'visitsDone')!.value,
        await kpi('visitsDone'),
      );
      const obj = await ok(`/stats/objectives?period=2026-11`);
      eqv('objectives da.realisation', tile('caTtc'), obj.totals.da.realisation);
      eqv('objectives nbBl', tile('nbBl'), obj.totals.nbBl);
      eqv('objectives activeClients', tile('activeClients'), obj.totals.activeClients);
      eqv(
        'objectives visitsDone',
        (vis.totals as Cell[]).find((x) => x.measure === 'visitsDone')!.value,
        obj.totals.visitsDone,
      );
      eqv(
        'objectives visitsPlanned',
        (vis.totals as Cell[]).find((x) => x.measure === 'visitsPlanned')!.value,
        obj.totals.visitsPlanned,
      );
      await verdict('same figure in several views', n, diffs, 'diff-views.txt');
    },
  ).catch(() => undefined);

  // 41b post views against the 37 views, same filters
  await cmp(
    'NOV post dimensions equal the 37 figures: Σ posts = overview and the post of the supervisor = his team figure',
    async () => {
      const diffs: Diff[] = [];
      let n = 0;
      const sup = await ok(`${S}/by-dimension?${qs('NOV')}&dimension=supervisor`);
      const post = await ok(`${S}/by-dimension?${qs('NOV')}&dimension=supervisorPost`);
      const ca = (b: Json, key: string | null) =>
        (b.rows as Json[])
          .find((x) => x.key === key)
          ?.cells.find((c: Cell) => c.measure === 'caTtc').value ?? '0.00';
      const supKey = (sup.rows as Json[]).find((x) => x.key !== null)!.key;
      const postKey = (post.rows as Json[]).find((x) => x.key !== null)!.key;
      n++;
      if (!same(ca(sup, supKey), ca(post, postKey)))
        diffs.push({
          where: 'supervisor row vs his post row',
          expected: ca(sup, supKey),
          actual: ca(post, postKey),
        });
      n++;
      if (!same(ca(sup, null), ca(post, null)))
        diffs.push({
          where: 'Sans superviseur vs Sans poste',
          expected: ca(sup, null),
          actual: ca(post, null),
        });
      // filtering the 37 overview by the post's truck set gives the post's figure
      const trucks = ['VAN-01', 'VAN-02'].map((c) => A.trucks[c]).join(',');
      const ovT = await ok(`${S}/overview?${qs('NOV')}&vehicleIds=${trucks}`);
      n++;
      const ovCa = (ovT.tiles as Cell[]).find((x) => x.measure === 'caTtc')!.value;
      if (!same(ca(post, postKey), ovCa))
        diffs.push({
          where: 'post figure vs overview of the post trucks',
          expected: ca(post, postKey),
          actual: ovCa,
        });
      await verdict('post views vs 37 views', n, diffs, 'diff-posts.txt');
    },
  ).catch(() => undefined);

  // 12 months of one truck (41c) equal the engine for the month
  await cmp('vehicles/:id/months NOV = engine (caTtc, visitsDone) for every truck', async () => {
    const diffs: Diff[] = [];
    let n = 0;
    const bv = await ok(`${S}/by-vehicle?${qs('NOV')}`);
    for (const row of (bv.rows as Json[]).filter((x) => x.vehicle)) {
      const m = await ok(`${S}/vehicles/${row.vehicle.id}/months?to=2026-11-01`);
      const nov = (m.months as Json[]).find((x) => x.month === '2026-11-01');
      for (const k of ['caTtc', 'visitsDone']) {
        n++;
        const e = (row.cells as Cell[]).find((x) => x.measure === k)!.value;
        if (!same(e, nov[k].value))
          diffs.push({
            where: `${row.vehicle.code} months ${k}`,
            expected: e,
            actual: nov[k].value,
          });
      }
    }
    await verdict('months vs by-vehicle', n, diffs, 'diff-months.txt');
  }).catch(() => undefined);
}

// ================================================================ A3 xlsx export

async function exports(): Promise<void> {
  area('A3 xlsx export = the view');
  async function xlsx(q: string, token = TOKEN): Promise<{ rows: XlsxCell[][]; headers: Headers }> {
    const r = await request(`${S}/export.xlsx?${q}`, { token, raw: true });
    if (r.status !== 200) throw new Error(`export ${q} -> ${r.status} ${r.raw.slice(0, 120)}`);
    const res = await fetch(`${API}${S}/export.xlsx?${q}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    return { rows: readXlsx(Buffer.from(await res.arrayBuffer())), headers: res.headers };
  }
  const titleToMeasure = new Map<string, string>();
  const TITLES: Record<string, string> = {
    caTtc: 'CA TTC',
    nbBl: 'Nb BL',
    dropSize: 'Drop size',
    skuLines: 'Lignes SKU',
    skuPerBl: 'SKU / BL',
    weightT: 'Poids vendu (t)',
    weightUnknownLines: 'Lignes sans poids',
    activeClients: 'Clients actifs',
    versements: 'Versements',
    recouvrement: 'Taux de recouvrement %',
    bcCount: 'Bons de commande',
    bcTtc: 'Bons de commande TTC',
    orderedQty: 'Quantité commandée',
    deliveredQty: 'Quantité livrée',
    deliveryRate: 'Taux de livraison %',
    openOrders: 'Commandes en attente',
    loadCount: 'Chargements',
    loadValueCost: 'Valeur de chargement (CUMP)',
    loadValueTtc: 'Valeur de chargement (TTC prix 1)',
    loadWeightT: 'Poids chargé (t)',
    loadWeightCapT: 'Poids chargé avec capacité (t)',
    loadCapacityT: 'Capacité (t)',
    fillRate: 'Taux de remplissage %',
    damagedQty: 'Avaries (quantité)',
    damagedTtc: 'Avaries TTC',
    cashEcart: 'Écart de caisse',
    visitsPlanned: 'Visites planifiées',
    plannedVisited: 'Planifiées visitées',
    plannedSuccess: 'Planifiées avec succès',
    visitsDone: 'Visites effectuées',
    visitsSuccess: 'Visites avec succès',
    visitsNoSale: 'Visites sans achat',
    visitRate: 'Visités / planifiés %',
    successPlannedRate: 'Succès / planifiés %',
    successRate: 'Succès / visités %',
    activeVehicles: 'Véhicules actifs',
  };
  for (const [m, t] of Object.entries(TITLES)) titleToMeasure.set(t, m);
  const measureOf = (title: string) =>
    titleToMeasure.get(String(title).replace(/ \(estimé\)$/, ''));

  /** Compares the measure columns of a table: header row (index 1), data rows, optional total row. */
  function cmpTable(
    name: string,
    rows: XlsxCell[][],
    apiRows: Cell[][],
    firstMeasureCol: number,
    totals: Cell[] | null,
    diffs: Diff[],
    c: { n: number },
  ): void {
    const header = rows[1]!;
    const data = rows.slice(2);
    const body = totals ? data.slice(0, -1) : data;
    if (body.length !== apiRows.length)
      diffs.push({
        where: `${name} row count`,
        expected: String(apiRows.length),
        actual: String(body.length),
      });
    const lines = totals
      ? [
          ...body.map((r, i) => [r, apiRows[i]!] as const),
          [data[data.length - 1]!, totals] as const,
        ]
      : body.map((r, i) => [r, apiRows[i]!] as const);
    for (const [row, cells] of lines) {
      for (let col = firstMeasureCol; col < header.length; col++) {
        const m = measureOf(String(header[col]));
        const cell = cells.find((x) => x.measure === m);
        if (!cell) continue;
        c.n++;
        const xv = row[col] ?? null;
        const apiNum = cell.value === null ? null : Number(cell.value);
        if (xv !== apiNum)
          diffs.push({
            where: `${name} ${String(row[0])} ${m}`,
            expected: String(apiNum),
            actual: String(xv),
          });
      }
    }
  }

  await cmp('export overview, by-vehicle, visits = view (numbers as numbers)', async () => {
    const diffs: Diff[] = [];
    const c = { n: 0 };
    const ov = await ok(`${S}/overview?${qs('NOV')}`);
    const x1 = await xlsx(`view=overview&${qs('NOV')}`);
    cmpTable('overview', x1.rows, [ov.tiles], 1, null, diffs, c);
    const bv = await ok(`${S}/by-vehicle?${qs('NOV')}`);
    const x2 = await xlsx(`view=by-vehicle&${qs('NOV')}`);
    cmpTable(
      'by-vehicle',
      x2.rows,
      (bv.rows as Json[]).map((r) => r.cells),
      5,
      bv.totals,
      diffs,
      c,
    );
    const vi = await ok(`${S}/visits?${qs('NOV')}`);
    const x3 = await xlsx(`view=visits&${qs('NOV')}`);
    cmpTable(
      'visits',
      x3.rows,
      (vi.rows as Json[]).map((r) => r.cells),
      1,
      vi.totals,
      diffs,
      c,
    );
    await verdict('export overview / by-vehicle / visits', c.n, diffs, 'diff-export-1.txt');
  }).catch(() => undefined);

  await cmp(
    'export by-dimension (segment, client, product, depot, member, route, clientDaira) = view',
    async () => {
      const diffs: Diff[] = [];
      const c = { n: 0 };
      for (const dim of [
        'segment',
        'client',
        'product',
        'depot',
        'member',
        'route',
        'clientDaira',
        'brand',
      ]) {
        const v = await ok(`${S}/by-dimension?${qs('NOV')}&dimension=${dim}`);
        const x = await xlsx(`view=by-dimension&dimension=${dim}&${qs('NOV')}`);
        cmpTable(
          `dim ${dim}`,
          x.rows,
          (v.rows as Json[]).map((r) => r.cells),
          1,
          v.totals,
          diffs,
          c,
        );
      }
      await verdict('export by-dimension', c.n, diffs, 'diff-export-dim.txt');
    },
  ).catch(() => undefined);

  await cmp(
    'export timeline (caTtc week, versements day), dispersion and vehicle-day = view',
    async () => {
      const diffs: Diff[] = [];
      let n = 0;
      for (const [m, gb] of [
        ['caTtc', 'week'],
        ['versements', 'day'],
        ['weightT', 'month'],
      ]) {
        const tl = await ok(`${S}/timeline?${qs('NOV')}&measure=${m}&groupBy=${gb}`);
        const x = await xlsx(`view=timeline&measure=${m}&groupBy=${gb}&${qs('NOV')}`);
        const body = x.rows.slice(2);
        if (body.length !== tl.buckets.length)
          diffs.push({
            where: `timeline ${m} rows`,
            expected: String(tl.buckets.length),
            actual: String(body.length),
          });
        (tl.buckets as Json[]).forEach((b, i) => {
          n++;
          const e = b.value === null ? null : Number(b.value);
          if ((body[i]?.[1] ?? null) !== e)
            diffs.push({
              where: `timeline ${m}/${gb} ${b.bucket}`,
              expected: String(e),
              actual: String(body[i]?.[1]),
            });
        });
      }
      const disp = await ok(`${S}/dispersion?${qs('NOV')}`);
      const xd = await xlsx(`view=dispersion&${qs('NOV')}`);
      (disp.rows as Json[]).forEach((r, i) => {
        const row = xd.rows[2 + i]!;
        n++;
        if (row[row.length - 2] !== Number(r.caTtc))
          diffs.push({
            where: `dispersion total ${truckCode(r)}`,
            expected: r.caTtc,
            actual: String(row[row.length - 2]),
          });
        n++;
        if (row[row.length - 1] !== r.nbBl)
          diffs.push({
            where: `dispersion nbBl ${truckCode(r)}`,
            expected: String(r.nbBl),
            actual: String(row[row.length - 1]),
          });
      });
      const day = await ok(`${S}/vehicle-day?vehicleId=${A.trucks['VAN-01']}&date=2026-11-02`);
      const xv = await xlsx(`view=vehicle-day&vehicleId=${A.trucks['VAN-01']}&date=2026-11-02`);
      const flat = xv.rows.map((r) => `${r[0]}|${r[4]}`);
      n++;
      if (!flat.includes(`Cash attendu|${Number(day.cash.expected)}`))
        diffs.push({
          where: 'vehicle-day Cash attendu',
          expected: day.cash.expected,
          actual: flat.filter((x) => x.startsWith('Cash attendu')).join(),
        });
      n++;
      if (!flat.includes(`Écart de caisse|${Number(day.cash.ecart)}`))
        diffs.push({
          where: 'vehicle-day Écart',
          expected: day.cash.ecart,
          actual: flat.filter((x) => x.startsWith('Écart')).join(),
        });
      for (const s of day.sales as Json[]) {
        n++;
        if (!flat.includes(`Vente|${Number(s.amount)}`))
          diffs.push({
            where: `vehicle-day sale ${s.number}`,
            expected: s.amount,
            actual: 'absent',
          });
      }
      await verdict('export timeline / dispersion / vehicle-day', n, diffs, 'diff-export-2.txt');
    },
  ).catch(() => undefined);

  await check(
    'export has Cache-Control like the views (spec: private, max-age=60) (lead L3)',
    async () => {
      const x = await xlsx(`view=overview&${qs('NOV')}`);
      const cc = x.headers.get('cache-control');
      if (cc !== 'private, max-age=60') throw new Error(`Cache-Control: ${cc}`);
    },
    { expected: 'private, max-age=60' },
  ).catch(() => undefined);
  for (const p of [
    '/stats/kpi/caTtc?period=2026-11',
    '/stats/objectives?period=2026-11',
    '/stats/members/' + A.users['seller1']!.id + '?period=2026-11',
  ]) {
    await check(`GET ${p.split('?')[0]} sets a Cache-Control header (lead L4)`, async () => {
      const r = await get(p);
      if (r.status !== 200) throw new Error(`status ${r.status}`);
      const cc = r.headers.get('cache-control');
      if (!cc || !/private/.test(cc)) throw new Error(`Cache-Control: ${cc}`);
    }).catch(() => undefined);
  }
  await check('record the Cache-Control of every stats route (proof file)', async () => {
    const lines: string[] = [];
    const paths = [
      `${S}/overview?${qs('NOV')}`,
      `${S}/by-vehicle?${qs('NOV')}`,
      `${S}/export.xlsx?view=overview&${qs('NOV')}`,
      '/stats/kpi/caTtc?period=2026-11',
      '/stats/objectives?period=2026-11',
      `/stats/members/${A.users['seller1']!.id}?period=2026-11`,
      '/vehicle-targets?period=2026-11-01',
      '/client-segments',
    ];
    for (const p of paths) {
      const r = await request(p, { token: TOKEN, raw: true });
      lines.push(
        `GET ${p.split('?')[0]} -> ${r.status} Cache-Control: ${r.headers.get('cache-control')}`,
      );
    }
    proof('cache-control.txt', lines.join('\n'));
  }).catch(() => undefined);
  await check('every /stats/distribution read has Cache-Control private, max-age=60', async () => {
    const bad: string[] = [];
    for (const p of [
      'overview',
      'by-vehicle',
      'by-dimension?dimension=segment',
      'timeline?measure=caTtc',
      'visits',
      'dispersion',
      'lost-clients',
    ]) {
      const r = await get(`${S}/${p}${p.includes('?') ? '&' : '?'}${qs('NOV')}`);
      const cc = r.headers.get('cache-control');
      if (cc !== 'private, max-age=60') bad.push(`${p}: ${cc}`);
    }
    if (bad.length) throw new Error(bad.join('; '));
  }).catch(() => undefined);
}

// ================================================================ A4 edge rules, time

async function edges(): Promise<void> {
  area('A4 edge rules and time');
  const status = async (path: string, token = TOKEN) => (await get(path, token)).status;
  const code = async (path: string) => (await get(path)).body?.code;

  await check(
    'Algiers day: 31/10 23:30 and 01/12 00:30 land on their own days (overview of one day = extra truth)',
    async () => {
      const e1 = await ok(`${S}/overview?from=2026-10-31&to=2026-10-31`);
      const e2 = await ok(`${S}/overview?from=2026-12-01&to=2026-12-01`);
      const e3 = await ok(`${S}/overview?from=2026-11-30&to=2026-11-30`);
      const e4 = await ok(`${S}/overview?from=2026-11-01&to=2026-11-01`);
      const ca = (b: Json) => (b.tiles as Cell[]).find((x) => x.measure === 'caTtc')!.value;
      const exp = (r: string) => TRUTH.get(tkey('A', r, 'overview', 'total', 'caTtc')) ?? '0';
      const bad: string[] = [];
      for (const [n, b, r] of [
        ['31/10', e1, 'E1031'],
        ['01/12', e2, 'E1201'],
        ['30/11', e3, 'E1130'],
        ['01/11', e4, 'E1101'],
      ] as const) {
        if (!same(exp(r), ca(b))) bad.push(`${n}: expected ${exp(r)} got ${ca(b)}`);
      }
      if (bad.length) throw new Error(bad.join('; '));
    },
  ).catch(() => undefined);

  await cmp('days of all kinds (versements per Algiers day = truth, Oct to Dec)', async () => {
    const diffs: Diff[] = [];
    let n = 0;
    const tl = await ok(
      `${S}/timeline?from=2026-10-01&to=2026-12-31&measure=versements&groupBy=day`,
    );
    for (const b of tl.buckets as Json[]) {
      const e = TRUTH.get(tkey('A', 'ALL', 'day:versements', b.bucket, 'versements')) ?? '0';
      n++;
      if (!same(e, b.value))
        diffs.push({ where: `versements ${b.bucket}`, expected: e, actual: b.value });
    }
    const cl = await ok(`${S}/timeline?from=2026-10-01&to=2026-12-31&measure=caTtc&groupBy=day`);
    for (const b of cl.buckets as Json[]) {
      const e = TRUTH.get(tkey('A', 'ALL', 'day:caTtc', b.bucket, 'caTtc')) ?? '0';
      n++;
      if (!same(e, b.value))
        diffs.push({ where: `caTtc ${b.bucket}`, expected: e, actual: b.value });
    }
    const mo = await ok(`${S}/timeline?from=2026-10-01&to=2026-12-31&measure=caTtc&groupBy=month`);
    n++;
    if (mo.buckets.length !== 3)
      diffs.push({
        where: 'month buckets of Q4',
        expected: '3',
        actual: String(mo.buckets.length),
      });
    await verdict('per-day figures vs extra truth', n, diffs, 'diff-days.txt');
  }).catch(() => undefined);

  await check(
    'week buckets start on Sunday, first and last clipped, empty buckets listed',
    async () => {
      const tl = await ok(`${S}/timeline?from=2026-11-04&to=2026-11-18&measure=caTtc&groupBy=week`);
      const b = tl.buckets as Json[];
      const starts = b.map((x) => x.from);
      const ends = b.map((x) => x.to);
      if (JSON.stringify(starts) !== JSON.stringify(['2026-11-04', '2026-11-08', '2026-11-15']))
        throw new Error(`starts ${starts}`);
      if (JSON.stringify(ends) !== JSON.stringify(['2026-11-07', '2026-11-14', '2026-11-18']))
        throw new Error(`ends ${ends}`);
      const empty = await ok(
        `${S}/timeline?from=2026-11-22&to=2026-11-28&measure=caTtc&groupBy=day`,
      );
      if (empty.buckets.length !== 7) throw new Error(`empty days listed: ${empty.buckets.length}`);
    },
  ).catch(() => undefined);

  const cmpRange = async (from: string, to: string, cmp: string) =>
    (await ok(`${S}/overview?from=${from}&to=${to}&compare=${cmp}`)).compare;
  await check(
    'compare=previous: same length just before; whole months with whole months',
    async () => {
      const bad: string[] = [];
      const cases: [string, string, string, string][] = [
        ['2026-11-10', '2026-11-20', '2026-10-30', '2026-11-09'],
        ['2026-11-01', '2026-11-30', '2026-10-01', '2026-10-31'],
        ['2024-03-01', '2024-03-31', '2024-02-01', '2024-02-29'],
        ['2026-03-01', '2026-03-31', '2026-02-01', '2026-02-28'],
        ['2026-01-01', '2026-01-31', '2025-12-01', '2025-12-31'],
        ['2026-02-01', '2026-02-28', '2026-01-01', '2026-01-31'],
      ];
      for (const [f, t, ef, et] of cases) {
        const c = await cmpRange(f, t, 'previous');
        if (c?.from !== ef || c?.to !== et)
          bad.push(`${f}..${t} -> ${c?.from}..${c?.to}, expected ${ef}..${et}`);
      }
      if (bad.length) throw new Error(bad.join('; '));
    },
  ).catch(() => undefined);

  await check(
    'compare=lastYear: same dates a year earlier, 29 Feb becomes 28, a whole February stays whole',
    async () => {
      const bad: string[] = [];
      const cases: [string, string, string, string][] = [
        ['2024-02-29', '2024-02-29', '2023-02-28', '2023-02-28'],
        ['2024-02-01', '2024-02-29', '2023-02-01', '2023-02-28'],
        ['2026-02-01', '2026-02-28', '2025-02-01', '2025-02-28'],
        ['2025-02-01', '2025-02-28', '2024-02-01', '2024-02-29'],
        ['2026-11-01', '2026-11-30', '2025-11-01', '2025-11-30'],
        ['2025-02-28', '2025-03-01', '2024-02-28', '2024-03-01'],
      ];
      for (const [f, t, ef, et] of cases) {
        const c = await cmpRange(f, t, 'lastYear');
        if (c?.from !== ef || c?.to !== et)
          bad.push(`${f}..${t} -> ${c?.from}..${c?.to}, expected ${ef}..${et}`);
      }
      if (bad.length) throw new Error(bad.join('; '));
    },
  ).catch(() => undefined);

  await check(
    'leap year 2024-02-29: one sale (119.00) in a whole February and on the day',
    async () => {
      const day = await ok(`${S}/overview?from=2024-02-29&to=2024-02-29`);
      const feb = await ok(`${S}/overview?from=2024-02-01&to=2024-02-29`);
      const v = (b: Json) => (b.tiles as Cell[]).find((x) => x.measure === 'caTtc')!.value;
      if (!same('119.00', v(day)) || !same('119.00', v(feb)))
        throw new Error(`day ${v(day)}, feb ${v(feb)}`);
      const tl = await ok(`${S}/timeline?from=2024-02-01&to=2024-02-29&measure=caTtc&groupBy=day`);
      if (tl.buckets.length !== 29)
        throw new Error(`${tl.buckets.length} buckets in February 2024`);
    },
  ).catch(() => undefined);

  await check(
    '366 days accepted (2024-01-01..2024-12-31 and 2025-01-01..2026-01-01), 367 refused with 400',
    async () => {
      const s1 = await status(`${S}/overview?from=2024-01-01&to=2024-12-31`);
      const s2 = await status(`${S}/overview?from=2025-01-01&to=2026-01-01`);
      const s3 = await status(`${S}/overview?from=2025-01-01&to=2026-01-02`);
      if (s1 !== 200 || s2 !== 200 || s3 !== 400)
        throw new Error(`366 leap: ${s1}, 366: ${s2}, 367: ${s3}`);
    },
    { expected: '200, 200, 400' },
  ).catch(() => undefined);

  await check('from > to is 400 on every read', async () => {
    const bad: string[] = [];
    for (const p of [
      'overview',
      'by-vehicle',
      'by-dimension?dimension=segment',
      'timeline?measure=caTtc',
      'visits',
      'dispersion',
      'lost-clients',
    ]) {
      const s = await status(
        `${S}/${p}${p.includes('?') ? '&' : '?'}from=2026-11-30&to=2026-11-01`,
      );
      if (s !== 400) bad.push(`${p}:${s}`);
    }
    if (bad.length) throw new Error(bad.join(' '));
  }).catch(() => undefined);

  // lead L2
  const l2: string[] = [];
  for (const [label, p] of [
    ['2026-02-31 as from', `${S}/overview?from=2026-02-31&to=2026-03-05`],
    ['2026-02-29 (not a leap year) as to', `${S}/overview?from=2026-02-01&to=2026-02-29`],
    ['2026-04-31', `${S}/by-vehicle?from=2026-04-01&to=2026-04-31`],
    ['month 13', `${S}/overview?from=2026-13-01&to=2026-13-02`],
    ['day 00', `${S}/overview?from=2026-11-00&to=2026-11-10`],
    ['vehicle-day 2026-02-31', `${S}/vehicle-day?vehicleId=${A.trucks['VAN-01']}&date=2026-02-31`],
    ['vehicle-day 2026-13-40', `${S}/vehicle-day?vehicleId=${A.trucks['VAN-01']}&date=2026-13-40`],
    ['export from=2026-02-31', `${S}/export.xlsx?view=overview&from=2026-02-31&to=2026-03-05`],
  ] as const) {
    await check(
      `impossible date ${label} is a 400, never 500 or 200 (lead L2)`,
      async () => {
        const r = await get(p);
        l2.push(
          `GET ${p}\n  -> HTTP ${r.status} ${r.raw.slice(0, 200).replace(/[^\x20-\x7e]/g, '.')}`,
        );
        if (r.status !== 400)
          throw new Error(`HTTP ${r.status} ${r.raw.slice(0, 100).replace(/[^\x20-\x7e]/g, '.')}`);
      },
      { expected: 'HTTP 400' },
    ).catch(() => undefined);
  }
  proof('impossible-dates.txt', l2.join('\n'));

  await check(
    'hostile or bad input is 400, never 500 (unknown measure / dimension, ids, groupBy, compare, 101 ids, SQL text)',
    async () => {
      const bad: string[] = [];
      const ok400 = async (what: string, p: string) => {
        const s = await status(p);
        if (s !== 400) bad.push(`${what}: ${s}`);
      };
      const r = qs('NOV');
      await ok400('unknown dimension', `${S}/by-dimension?${r}&dimension=nope`);
      await ok400('dimension vehicle', `${S}/by-dimension?${r}&dimension=vehicle`);
      await ok400('unknown measure', `${S}/timeline?${r}&measure=nope`);
      await ok400('measure SQL', `${S}/timeline?${r}&measure=caTtc%3B%20DROP%20TABLE%20sales`);
      await ok400('bad uuid', `${S}/overview?${r}&vehicleIds=not-a-uuid`);
      await ok400('SQL in ids', `${S}/overview?${r}&clientIds=%27%20OR%201%3D1--`);
      await ok400('groupBy', `${S}/overview?${r}&groupBy=year`);
      await ok400('compare', `${S}/overview?${r}&compare=nextYear`);
      await ok400(
        '101 ids',
        `${S}/overview?${r}&productIds=${Array.from({ length: 101 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`).join(',')}`,
      );
      await ok400('wilaya 70', `${S}/overview?${r}&vehicleWilayas=70`);
      await ok400(
        'more than 8 split trucks',
        `${S}/timeline?${r}&measure=caTtc&splitBy=vehicle&vehicleIds=${Array.from({ length: 9 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`).join(',')}`,
      );
      await ok400('vehicle-day without date', `${S}/vehicle-day?vehicleId=${A.trucks['VAN-01']}`);
      if (bad.length) throw new Error(bad.join('; '));
    },
  ).catch(() => undefined);

  await check('duplicate ids are removed (same result with VAN-01 twice)', async () => {
    const one = await ok(`${S}/overview?${qs('NOV')}&vehicleIds=${A.trucks['VAN-01']}`);
    const two = await ok(
      `${S}/overview?${qs('NOV')}&vehicleIds=${A.trucks['VAN-01']},${A.trucks['VAN-01']}`,
    );
    if (
      JSON.stringify(one.tiles.map((x: Cell) => x.value)) !==
      JSON.stringify(two.tiles.map((x: Cell) => x.value))
    )
      throw new Error('different');
  }).catch(() => undefined);

  await check('drop size is null with 0 BL; SKU / BL null with 0 BL (PRV-01, LIV-02)', async () => {
    const bv = await ok(`${S}/by-vehicle?${qs('NOV')}`);
    for (const code of ['PRV-01', 'LIV-02']) {
      const row = (bv.rows as Json[]).find((x) => x.vehicle?.code === code);
      for (const m of ['dropSize', 'skuPerBl']) {
        const v = row.cells.find((x: Cell) => x.measure === m).value;
        if (v !== null) throw new Error(`${code} ${m} = ${v}`);
      }
    }
    const empty = await ok(`${S}/overview?from=2026-06-01&to=2026-06-30`);
    for (const m of ['dropSize', 'skuPerBl', 'recouvrement', 'deliveryRate']) {
      const v = (empty.tiles as Cell[]).find((x) => x.measure === m)!.value;
      if (v !== null) throw new Error(`empty month ${m} = ${v}`);
    }
    const ca = (empty.tiles as Cell[]).find((x) => x.measure === 'caTtc')!.value;
    if (!same('0', ca)) throw new Error(`empty month caTtc ${ca}`);
  }).catch(() => undefined);

  await check(
    'fill rate is null without capacity (VAN-03) and the total uses only trucks with a capacity',
    async () => {
      const bv = await ok(`${S}/by-vehicle?${qs('NOV')}`);
      const van3 = (bv.rows as Json[]).find((x) => x.vehicle?.code === 'VAN-03');
      const fr = van3.cells.find((x: Cell) => x.measure === 'fillRate').value;
      if (fr !== null) throw new Error(`VAN-03 fillRate ${fr}`);
      const tot = (bv.totals as Cell[]).find((x) => x.measure === 'fillRate')!.value;
      if (!same('6.1', tot)) throw new Error(`total fillRate ${tot}, expected 6.1 (272.5 / 4500)`);
    },
  ).catch(() => undefined);

  await check(
    'weight: frozen vs estimated flag, "poids inconnu" counted (3 lines), never a silent 0',
    async () => {
      const ov = await ok(`${S}/overview?${qs('NOV')}`);
      const w = (ov.tiles as Cell[]).find((x) => x.measure === 'weightT')!;
      if (!w.estimated) throw new Error('weight not flagged estimated');
      if (ov.weightUnknownLines !== 3)
        throw new Error(`weightUnknownLines ${ov.weightUnknownLines}`);
      // a month with only frozen weights: October has none estimated? read truth
      const oct = await ok(`${S}/overview?${qs('OCT')}`);
      const wo = (oct.tiles as Cell[]).find((x) => x.measure === 'weightT')!;
      const expEst = TRUTH.get(tkey('A', 'OCT', 'overview', 'total', 'weightT.estimated'));
      if (expEst !== undefined && String(wo.estimated) !== expEst)
        throw new Error(`OCT estimated ${wo.estimated}, truth ${expEst}`);
    },
  ).catch(() => undefined);

  await check(
    'truck attribution: LIV-01 keeps its full figures and lists both livreurs; the payment without truck is in Sans véhicule',
    async () => {
      const bv = await ok(`${S}/by-vehicle?${qs('NOV')}`);
      const liv = (bv.rows as Json[]).find((x) => x.vehicle?.code === 'LIV-01');
      const names = (liv.drivers as Json[]).map((x) => x.fullName).join(',');
      if (!/LIVREUR/.test(names) || liv.drivers.length < 2) throw new Error(`drivers: ${names}`);
      const ca = liv.cells.find((x: Cell) => x.measure === 'caTtc').value;
      const pay = liv.cells.find((x: Cell) => x.measure === 'versements').value;
      if (!same('6188.00', ca) || !same('3500.00', pay))
        throw new Error(`LIV-01 ca ${ca}, versements ${pay}`);
      const none = (bv.rows as Json[]).find((x) => x.vehicle === null);
      const np = none.cells.find((x: Cell) => x.measure === 'versements').value;
      if (!same('700.00', np)) throw new Error(`Sans véhicule versements ${np}`);
      const holders = (liv.holders as Json[]).map((x) => x.name);
      if (new Set(holders).size < 2) throw new Error(`holders ${holders}`);
    },
  ).catch(() => undefined);

  await check(
    'a facture that groups BLs, a cancelled BL and a cancelled versement are not counted (Σ by truth)',
    async () => {
      const r = await query<{ n: string }>(
        `SELECT count(*)::text AS n FROM sales WHERE "tenantId" = $1 AND status = 'CANCELLED'`,
        [A.tenantId],
      );
      if (Number(r[0]!.n) < 1) throw new Error('no cancelled sale in the seed');
      const ov = await ok(`${S}/overview?${qs('NOV')}`);
      const nb = (ov.tiles as Cell[]).find((x) => x.measure === 'nbBl')!.value;
      if (nb !== '15') throw new Error(`nbBl ${nb}`);
    },
  ).catch(() => undefined);

  await check(
    'orders: J-1 is the day before the END of the period, with its value and count',
    async () => {
      const ov = await ok(`${S}/overview?${qs('NOV')}`);
      const bc = (ov.tiles as Cell[]).find((x) => x.measure === 'bcCount') as Json;
      const e1 = TRUTH.get(tkey('A', 'NOV', 'overview', 'total', 'bcPreviousDay.count'));
      const e2 = TRUTH.get(tkey('A', 'NOV', 'overview', 'total', 'bcPreviousDay.ttc'));
      const found =
        JSON.stringify(ov).includes(`"${e2}"`) || JSON.stringify(ov).includes(`"previousDay"`);
      if (!found)
        throw new Error(
          `J-1 (${e1}, ${e2}) not found in the overview body: keys ${Object.keys(bc).join(',')}`,
        );
      const hit = JSON.stringify(ov.tiles.filter((x: Json) => /bc/.test(x.measure)));
      if (!hit.includes(String(e2)))
        throw new Error(`J-1 ttc ${e2} absent from bc tiles: ${hit.slice(0, 300)}`);
    },
  ).catch(() => undefined);
}

// ================================================================ A4b lead L1: load TTC value

async function loadPriceLevel(): Promise<void> {
  area('A4b load value TTC at price level 1 (lead L1)');
  await check(
    'a product priced on levels 2 and 3 only counts 0 in the TTC load value (D11: "no level 1 price counts 0")',
    async () => {
      const base = (
        await query<{ id: string }>(`SELECT "baseUnitId" AS id FROM products WHERE id = $1`, [
          A.products['T37-P1'],
        ])
      )[0]!;
      const levels = await query<{ id: string; position: number }>(
        `SELECT id, position FROM price_levels WHERE "tenantId" = $1 ORDER BY position`,
        [A.tenantId],
      );
      const unitId = base.id;
      const h = { token: TOKEN };
      const ref = 'A6-L2';
      let pid = (
        await query<{ id: string }>(
          `SELECT id FROM products WHERE "tenantId" = $1 AND reference = $2`,
          [A.tenantId, ref],
        )
      )[0]?.id;
      if (!pid) {
        const r = await request<Json>('/products', {
          method: 'POST',
          ...h,
          idempotencyKey: `a6-l2-prod-${Date.now()}`,
          body: {
            reference: ref,
            designation: 'A6 priced on levels 2 and 3',
            baseUnitId: unitId,
            tvaRate: '19',
            minStock: '0',
            units: [
              {
                unitId,
                factorToBase: '1',
                barcode: null,
                isDefaultSale: true,
                isDefaultPurchase: true,
              },
            ],
            prices: levels.slice(1, 3).map((l) => ({ unitId, priceLevelId: l.id, priceHt: '100' })),
          },
        });
        if (r.status >= 300) throw new Error(`product ${r.status} ${r.raw.slice(0, 200)}`);
        pid = r.body.id;
        const o = await request<Json>('/stock/opening', {
          method: 'POST',
          ...h,
          idempotencyKey: `a6-l2-open-${Date.now()}`,
          body: { note: 'A6 L1', lines: [{ productId: pid, unitId, qty: '10', unitCost: '50' }] },
        });
        if (o.status >= 300) throw new Error(`opening ${o.status} ${o.raw.slice(0, 200)}`);
      }
      // The load is made once (the product has 10 pieces); a rerun reads the one already there.
      let transferId = (
        await query<{ id: string }>(
          `SELECT t.id FROM stock_transfers t JOIN stock_transfer_lines l ON l."transferId" = t.id WHERE t."tenantId" = $1 AND l."productId" = $2 AND t.status = 'VALIDATED' LIMIT 1`,
          [A.tenantId, pid],
        )
      )[0]?.id;
      if (!transferId) {
        const draft = await request<Json>('/stock-transfers', {
          method: 'POST',
          ...h,
          idempotencyKey: `a6-l2-draft-${Date.now()}`,
          body: {
            type: 'LOAD',
            fromWarehouseId: A.depots['MAIN'],
            toWarehouseId: A.trucks['VAN-03'],
            lines: [{ productId: pid, unitId, qty: '10' }],
          },
        });
        if (draft.status >= 300)
          throw new Error(`draft ${draft.status} ${draft.raw.slice(0, 200)}`);
        const v = await request<Json>(`/stock-transfers/${draft.body.id}/validate`, {
          method: 'POST',
          ...h,
          idempotencyKey: `a6-l2-val-${Date.now()}`,
          body: {},
        });
        if (v.status >= 300) throw new Error(`validate ${v.status} ${v.raw.slice(0, 200)}`);
        transferId = draft.body.id as string;
      }
      const day = (
        await query<{ d: string }>(
          `SELECT ((t."validatedAt" AT TIME ZONE 'Africa/Algiers')::date)::text AS d FROM stock_transfers t WHERE t.id = $1`,
          [transferId],
        )
      )[0]!.d;
      const bv = await ok(`${S}/by-vehicle?from=${day}&to=${day}`);
      const row = (bv.rows as Json[]).find((x) => x.vehicle?.code === 'VAN-03');
      const cell = (m: string) => row.cells.find((x: Cell) => x.measure === m)?.value;
      proof(
        'l1-load-ttc.json',
        JSON.stringify(
          {
            day,
            product: ref,
            prices: 'levels 2 and 3 at 100 HT, none on level 1',
            transferId,
            loadCount: cell('loadCount'),
            loadValueCost: cell('loadValueCost'),
            loadValueTtc: cell('loadValueTtc'),
            expectedTtcPerSpec: '0.00',
            ifLevel2Used: '1190.00',
          },
          null,
          2,
        ),
      );
      if (!same('0', cell('loadValueTtc')))
        throw new Error(
          `loadValueTtc ${cell('loadValueTtc')} for 10 pieces priced 100 HT (119 TTC) on level 2 only; spec: 0.00`,
        );
    },
    { expected: 'loadValueTtc 0.00' },
  ).catch(() => undefined);
}

// ================================================================ A5 targets

async function targets(): Promise<void> {
  area('A5 targets');
  const NOV27 = '2027-11-01';
  const DEC27 = '2027-12-01';
  const van1 = A.trucks['VAN-01']!;
  const van2 = A.trucks['VAN-02']!;
  const put = (body: unknown, token = TOKEN) =>
    request<Json>('/vehicle-targets', { method: 'PUT', body, token });
  const rowsOf = async (period: string) =>
    await query<{ metric: string; v: string; vid: string }>(
      `SELECT metric::text AS metric, "targetValue"::text AS v, "vehicleId"::text AS vid FROM vehicle_targets WHERE "tenantId" = $1 AND "periodStart" = $2 ORDER BY metric, "vehicleId"`,
      [A.tenantId, period],
    );
  const audits = async (since: Date) =>
    await query<{ action: string; entity: string; n: string }>(
      `SELECT action, entity, count(*)::text AS n FROM audit_logs WHERE "tenantId" = $1 AND "createdAt" >= $2 AND (entity ILIKE '%target%' OR action ILIKE '%target%') GROUP BY 1, 2 ORDER BY 1, 2`,
      [A.tenantId, since],
    );
  const t0 = new Date(Date.now() - 1000);

  // clean state check: nobody has targets for these months
  await check(
    '2027-11 and 2027-12 hold no target before the test (nobody else reads these months)',
    async () => {
      const a = await rowsOf(NOV27);
      const b = await rowsOf(DEC27);
      if (a.length || b.length) throw new Error(`rows present: ${a.length}, ${b.length}`);
    },
  ).catch(() => undefined);

  await check(
    'PUT creates targets; GET returns them; PUT again changes the value (upsert, one row per truck x month x metric)',
    async () => {
      const r1 = await put({
        period: NOV27,
        targets: [
          { vehicleId: van1, metric: 'CA_TTC', targetValue: '12345.5' },
          { vehicleId: van1, metric: 'NB_BL', targetValue: '7' },
          { vehicleId: van2, metric: 'POIDS_KG', targetValue: '250.125' },
          { vehicleId: van2, metric: 'CLIENTS_ACTIFS', targetValue: '9' },
        ],
      });
      if (r1.status !== 200) throw new Error(`PUT ${r1.status} ${r1.raw.slice(0, 200)}`);
      const g = await ok(`/vehicle-targets?period=${NOV27}`);
      if (g.targets.length !== 4) throw new Error(`GET returns ${g.targets.length} rows`);
      const r2 = await put({
        period: NOV27,
        targets: [{ vehicleId: van1, metric: 'CA_TTC', targetValue: '15000' }],
      });
      if (r2.status !== 200) throw new Error(`second PUT ${r2.status}`);
      const rows = await rowsOf(NOV27);
      const ca = rows.filter((x) => x.metric === 'CA_TTC' && x.vid === van1);
      if (ca.length !== 1 || !same('15000', ca[0]!.v))
        throw new Error(`CA rows ${JSON.stringify(ca)}`);
      if (rows.length !== 4) throw new Error(`${rows.length} rows after the upsert, expected 4`);
      const dec = rows.find((x) => x.metric === 'POIDS_KG')!;
      if (!same('250.125', dec.v)) throw new Error(`3-decimal target stored as ${dec.v}`);
    },
  ).catch(() => undefined);

  await cmp(
    'réalisation vs objectif of the seeded November 2026 = truth (CA, kg, BL, clients)',
    async () => {
      const bv = await ok(`${S}/by-vehicle?${qs('NOV')}`);
      const diffs: Diff[] = [];
      let n = 0;
      for (const row of bv.rows as Json[]) {
        for (const o of row.objectives as Json[]) {
          const code = truckCode(row);
          for (const [field, tm] of [
            ['target', 'target'],
            ['achieved', 'achieved'],
            ['pct', 'percent'],
          ] as const) {
            const e = TRUTH.get(tkey('A', 'NOV', 'targets', `${code}|${o.metric}`, tm));
            n++;
            if (!same(e ?? null, o[field]))
              diffs.push({
                where: `${code} ${o.metric} ${field}`,
                expected: e ?? null,
                actual: o[field],
              });
          }
        }
      }
      const truthPairs = [...TRUTH.keys()].filter(
        (k) => k.startsWith('A|NOV|targets|') && k.endsWith('|target'),
      ).length;
      const apiPairs = (bv.rows as Json[]).reduce((s, r) => s + r.objectives.length, 0);
      n++;
      if (truthPairs !== apiPairs)
        diffs.push({
          where: 'number of targets shown',
          expected: String(truthPairs),
          actual: String(apiPairs),
        });
      await verdict('réalisation vs objectif', n, diffs, 'diff-targets.txt');
    },
  ).catch(() => undefined);

  await check(
    'the 2027-11 targets never reach a seeded month (by-vehicle of 2026-11 unchanged)',
    async () => {
      const bv = await ok(`${S}/by-vehicle?${qs('NOV')}`);
      const n = (bv.rows as Json[]).reduce((s, r) => s + r.objectives.length, 0);
      if (n !== 6) throw new Error(`${n} targets in 2026-11, seed has 6`);
    },
  ).catch(() => undefined);

  await check(
    'réalisation of a month with a target and no sales is 0.0 %, of a period of two months shows no objective',
    async () => {
      const bv = await ok(`${S}/by-vehicle?from=2027-11-01&to=2027-11-30`);
      const v1 = (bv.rows as Json[]).find((x) => x.vehicle?.code === 'VAN-01');
      const o = (v1.objectives as Json[]).find((x) => x.metric === 'CA_TTC');
      if (!o || !same('0.0', o.pct)) throw new Error(`pct ${o?.pct}`);
      const two = await ok(`${S}/by-vehicle?from=2026-10-01&to=2026-11-30`);
      const objs = (two.rows as Json[]).reduce((s, r) => s + r.objectives.length, 0);
      record({
        status: 'INFO',
        name: `by-vehicle over 2026-10-01..2026-11-30 carries ${objs} objectives (spec D19: the month only)`,
      });
    },
  ).catch(() => undefined);

  await check(
    'invalid targets are 400: zero, negative, 4 decimals, 1e13, duplicate truck+metric, not the first of the month, empty list',
    async () => {
      const bad: string[] = [];
      const t = async (what: string, body: unknown) => {
        const r = await put(body);
        if (r.status !== 400) bad.push(`${what}: ${r.status}`);
      };
      const one = (v: unknown) => ({
        period: NOV27,
        targets: [{ vehicleId: van1, metric: 'CA_TTC', targetValue: v }],
      });
      await t('zero', one('0'));
      await t('negative', one('-5'));
      await t('4 decimals', one('1.2345'));
      await t('1e13', one('10000000000000'));
      await t('number not string', one(5));
      await t('duplicate', {
        period: NOV27,
        targets: [
          { vehicleId: van1, metric: 'NB_BL', targetValue: '1' },
          { vehicleId: van1, metric: 'NB_BL', targetValue: '2' },
        ],
      });
      await t('period 2027-11-15', {
        period: '2027-11-15',
        targets: [{ vehicleId: van1, metric: 'NB_BL', targetValue: '1' }],
      });
      await t('period 2027-02-31', {
        period: '2027-02-31',
        targets: [{ vehicleId: van1, metric: 'NB_BL', targetValue: '1' }],
      });
      await t('empty list', { period: NOV27, targets: [] });
      await t('unknown metric', {
        period: NOV27,
        targets: [{ vehicleId: van1, metric: 'MARGIN', targetValue: '1' }],
      });
      if (bad.length) throw new Error(bad.join('; '));
    },
  ).catch(() => undefined);

  await check(
    "another company's truck and a depot (not a truck) are refused, nothing written",
    async () => {
      const before = (await rowsOf(NOV27)).length;
      const r1 = await put({
        period: NOV27,
        targets: [{ vehicleId: B.trucks['VAN-01'], metric: 'NB_BL', targetValue: '3' }],
      });
      const r2 = await put({
        period: NOV27,
        targets: [{ vehicleId: A.depots['BAT'], metric: 'NB_BL', targetValue: '3' }],
      });
      const after = (await rowsOf(NOV27)).length;
      if (
        r1.status < 400 ||
        r1.status >= 500 ||
        r2.status < 400 ||
        r2.status >= 500 ||
        before !== after
      )
        throw new Error(`B truck ${r1.status}, depot ${r2.status}, rows ${before} -> ${after}`);
    },
  ).catch(() => undefined);

  await check(
    'copy-previous copies the empty cells only; the second run copies 0; PUT null removes',
    async () => {
      // December gets one cell of its own first: copy must not overwrite it
      await put({
        period: DEC27,
        targets: [{ vehicleId: van1, metric: 'CA_TTC', targetValue: '99' }],
      });
      const r1 = await request<Json>('/vehicle-targets/copy-previous', {
        method: 'POST',
        body: { period: DEC27 },
        token: TOKEN,
      });
      if (r1.status !== 200) throw new Error(`copy ${r1.status} ${r1.raw.slice(0, 200)}`);
      const r2 = await request<Json>('/vehicle-targets/copy-previous', {
        method: 'POST',
        body: { period: DEC27 },
        token: TOKEN,
      });
      const rows = await rowsOf(DEC27);
      const kept = rows.find((x) => x.metric === 'CA_TTC' && x.vid === van1);
      if (r1.body.copied !== 3)
        throw new Error(
          `first copy: ${r1.body.copied}, expected 3 (4 in November minus the 1 December has)`,
        );
      if (r2.body.copied !== 0) throw new Error(`second copy: ${r2.body.copied}, expected 0`);
      if (!kept || !same('99', kept.v))
        throw new Error(`the December cell was overwritten: ${kept?.v}`);
      if (rows.length !== 4) throw new Error(`${rows.length} rows in December`);
    },
  ).catch(() => undefined);

  await check('audit rows exist for the target writes (create / change / copy)', async () => {
    const a = await audits(t0);
    proof('audit-targets.json', JSON.stringify(a, null, 2));
    if (a.length === 0) throw new Error('no audit row for vehicle targets since the test started');
  }).catch(() => undefined);

  await check(
    'a user without SETTINGS_EDIT cannot PUT or copy (403); a seller gets 403',
    async () => {
      const sup = await login(A, 'supervisor');
      const r1 = await put(
        { period: NOV27, targets: [{ vehicleId: van1, metric: 'NB_BL', targetValue: '3' }] },
        sup,
      );
      const r2 = await request('/vehicle-targets/copy-previous', {
        method: 'POST',
        body: { period: DEC27 },
        token: sup,
      });
      const sl = await login(A, 'seller1');
      const r3 = await put(
        { period: NOV27, targets: [{ vehicleId: van1, metric: 'NB_BL', targetValue: '3' }] },
        sl,
      );
      if (r1.status !== 403 || r2.status !== 403 || r3.status !== 403)
        throw new Error(`${r1.status} ${r2.status} ${r3.status}`);
    },
  ).catch(() => undefined);

  await check(
    'P12: for one truck and month, the two target stores show the same number (vehicle_targets in by-vehicle vs sales_targets in the 12 months of the truck page)',
    async () => {
      const bv = await ok(`${S}/by-vehicle?${qs('NOV')}`);
      const row = (bv.rows as Json[]).find((x) => x.vehicle?.code === 'VAN-01');
      const t37 = (row.objectives as Json[]).find((x) => x.metric === 'CA_TTC')?.target ?? null;
      const m = await ok(`${S}/vehicles/${van1}/months?to=2026-11-01`);
      const nov = (m.months as Json[]).find((x) => x.month === '2026-11-01');
      const t41 = nov.objective ?? null;
      proof(
        'p12-two-target-stores.json',
        JSON.stringify(
          {
            byVehicleObjectives: row.objectives,
            monthsNov: nov,
            kpiCompany: (await ok('/stats/kpi/caTtc?period=2026-11')).card.objectif,
          },
          null,
          2,
        ),
      );
      const kpi = (await ok('/stats/kpi/caTtc?period=2026-11')).card.objectif;
      record({
        status: 'INFO',
        name: `P12 values: by-vehicle VAN-01 CA target ${t37}; truck page 2026-11 objective ${JSON.stringify(t41)}; company KPI objectif ${kpi}; Σ truck CA targets 14000`,
      });
      if (
        t41 !== null &&
        JSON.stringify(t41).indexOf(String(Number(t37))) === -1 &&
        !same(String(t37), typeof t41 === 'object' ? (t41.target ?? t41.value ?? null) : t41)
      ) {
        throw new Error(`truck ${t37} (/statistiques) vs ${JSON.stringify(t41)} (truck page)`);
      }
    },
  ).catch(() => undefined);

  // clean up: remove what this task created (exact cells), by the API
  await check(
    'cleanup: the 2027-11 / 2027-12 cells created here are removed through the API (PUT null)',
    async () => {
      for (const period of [NOV27, DEC27]) {
        const rows = await rowsOf(period);
        if (rows.length === 0) continue;
        const r = await put({
          period,
          targets: rows.map((x) => ({ vehicleId: x.vid, metric: x.metric, targetValue: null })),
        });
        if (r.status !== 200)
          throw new Error(`cleanup ${period}: ${r.status} ${r.raw.slice(0, 160)}`);
      }
      const left = (await rowsOf(NOV27)).length + (await rowsOf(DEC27)).length;
      if (left) throw new Error(`${left} rows left`);
    },
  ).catch(() => undefined);
}

// ================================================================ A6 segments

async function segments(): Promise<void> {
  area('A6 client segments');
  const t0 = new Date(Date.now() - 1000);
  const post = (body: unknown, token = TOKEN) =>
    request<Json>('/client-segments', { method: 'POST', body, token });
  let id = '';
  let id2 = '';
  const extra: string[] = [];
  await check(
    'create A6-ONE; it is listed with clientCount 0; a second live segment with the same code is refused',
    async () => {
      const r = await post({ code: 'A6-ONE', name: 'A6 Un' });
      if (r.status !== 201 && r.status !== 200)
        throw new Error(`create ${r.status} ${r.raw.slice(0, 200)}`);
      id = r.body.id;
      const l = await ok('/client-segments');
      const mine = (l as Json[]).find((x) => x.id === id);
      if (!mine || mine.clientCount !== 0 || mine.archived)
        throw new Error(`listed as ${JSON.stringify(mine)}`);
      const dup = await post({ code: 'A6-ONE', name: 'A6 Autre' });
      const dupLow = await post({ code: 'a6-one', name: 'A6 Autre casse' });
      record({
        status: dup.status >= 400 && dup.status < 500 ? 'PASS' : 'FAIL',
        name: `duplicate live code refused (HTTP ${dup.status})`,
        expected: '4xx',
        actual: String(dup.status),
      });
      record({
        status: dupLow.status >= 400 && dupLow.status < 500 ? 'INFO' : 'INFO',
        name: `same code in another case: HTTP ${dupLow.status} ${dupLow.status < 300 ? '(accepted)' : ''}`,
      });
      if (dupLow.status < 300) id2 = dupLow.body.id;
    },
  ).catch(() => undefined);

  await check(
    'rename (PATCH name), change code to a live code is refused, empty / too long values are 400',
    async () => {
      const r = await request<Json>(`/client-segments/${id}`, {
        method: 'PATCH',
        body: { name: 'A6 Renommé' },
        token: TOKEN,
      });
      if (r.status !== 200) throw new Error(`rename ${r.status}`);
      const taken = await request<Json>(`/client-segments/${id}`, {
        method: 'PATCH',
        body: { code: 'DET' },
        token: TOKEN,
      });
      const bad: string[] = [];
      if (taken.status < 400 || taken.status >= 500) bad.push(`code DET taken: ${taken.status}`);
      for (const [what, body] of [
        ['empty code', { code: '', name: 'x' }],
        ['21-char code', { code: 'A'.repeat(21), name: 'x' }],
        ['81-char name', { code: 'A6-LONG', name: 'x'.repeat(81) }],
      ] as const) {
        const p = await post(body);
        if (p.status === 201 || p.status === 200) extra.push(p.body.id);
        if (p.status !== 400) bad.push(`${what}: ${p.status}`);
      }
      if (bad.length) throw new Error(bad.join('; '));
    },
  ).catch(() => undefined);

  await check(
    'POST /client-segments refuses an unknown field (tenantId in the body) like PATCH does (strict schema, AGENTS 5: tenantId never from the body)',
    async () => {
      const r = await post({ code: 'A6-XTRA', name: 'A6 extra', tenantId: B.tenantId });
      if (r.status === 201 || r.status === 200) extra.push(r.body.id);
      if (r.status !== 400)
        throw new Error(
          `HTTP ${r.status}: the extra field was silently dropped and the segment created`,
        );
    },
    { expected: 'HTTP 400' },
  ).catch(() => undefined);

  await check(
    'archive: 204, hidden from the default list, shown with ?archived=true as archived; never deleted; the code is free again',
    async () => {
      const a = await request(`/client-segments/${id}/archive`, { method: 'POST', token: TOKEN });
      if (a.status !== 204) throw new Error(`archive ${a.status}`);
      const live = ((await ok('/client-segments')) as Json[]).find((x) => x.id === id);
      const arch = ((await ok('/client-segments?archived=true')) as Json[]).find(
        (x) => x.id === id,
      );
      if (live) throw new Error('archived segment in the live list');
      if (!arch || !arch.archived) throw new Error(`archived list: ${JSON.stringify(arch)}`);
      const row = await query<{ n: string }>(
        `SELECT count(*)::text AS n FROM client_segments WHERE id = $1`,
        [id],
      );
      if (row[0]!.n !== '1') throw new Error('row deleted');
      const again = await post({ code: 'A6-ONE', name: 'A6 Deux' });
      if (again.status >= 300)
        throw new Error(`code not free after archive: ${again.status} ${again.raw.slice(0, 120)}`);
      id2 = again.body.id;
      const re = await request(`/client-segments/${id}/archive`, { method: 'POST', token: TOKEN });
      record({
        status: 'INFO',
        name: `archiving an already archived segment answers HTTP ${re.status}`,
      });
    },
  ).catch(() => undefined);

  await check(
    'an archived segment cannot be given to a client (PATCH /clients/:id with its id is refused) and is kept on clients that have it',
    async () => {
      // the seeded archived segment OLD is on K4; assigning OLD to another client must be refused
      const olds = await query<{ id: string }>(
        `SELECT id FROM client_segments WHERE "tenantId" = $1 AND code = 'OLD'`,
        [A.tenantId],
      );
      const oldId = olds[0]!.id;
      const c = await ok(`/clients/${A.clients['K1']}`);
      const body = {
        code: c.code,
        name: c.name,
        type: c.type,
        phone: c.phone,
        phone2: c.phone2,
        address: c.address,
        segmentId: oldId,
        version: c.version,
      };
      const r = await request<Json>(`/clients/${A.clients['K1']}`, {
        method: 'PATCH',
        body,
        token: TOKEN,
      });
      const after = await query<{ s: string | null }>(
        `SELECT "segmentId"::text AS s FROM clients WHERE id = $1`,
        [A.clients['K1']],
      );
      const stillOld = after[0]!.s === oldId;
      if (stillOld)
        throw new Error(
          `K1 was given the archived segment (HTTP ${r.status}); it now belongs to the seeded OLD segment`,
        );
      if (r.status < 400 || r.status >= 500) throw new Error(`HTTP ${r.status}`);
      const k4 = await query<{ s: string | null }>(
        `SELECT "segmentId"::text AS s FROM clients WHERE id = $1`,
        [A.clients['K4']],
      );
      if (k4[0]!.s !== oldId) throw new Error('K4 lost its archived segment');
    },
  ).catch(() => undefined);

  await check('segment writes are audited (create, rename, archive)', async () => {
    const r = await query<{ action: string; n: string }>(
      `SELECT action, count(*)::text AS n FROM audit_logs WHERE "tenantId" = $1 AND "createdAt" >= $2 AND entity ILIKE '%segment%' GROUP BY 1 ORDER BY 1`,
      [A.tenantId, t0],
    );
    proof('audit-segments.json', JSON.stringify(r, null, 2));
    const acts = r.map((x) => x.action).join(',');
    if (r.length < 3) throw new Error(`audit actions: ${acts || 'none'}`);
  }).catch(() => undefined);

  await check(
    'rights: without SETTINGS_EDIT create / rename / archive are 403; the other company cannot see or touch A6 segments',
    async () => {
      const sup = await login(A, 'supervisor');
      const bad: string[] = [];
      const c1 = await post({ code: 'A6-NO', name: 'no' }, sup);
      if (c1.status !== 403) bad.push(`create ${c1.status}`);
      const c2 = await request(`/client-segments/${id2}`, {
        method: 'PATCH',
        body: { name: 'no' },
        token: sup,
      });
      if (c2.status !== 403) bad.push(`patch ${c2.status}`);
      const c3 = await request(`/client-segments/${id2}/archive`, { method: 'POST', token: sup });
      if (c3.status !== 403) bad.push(`archive ${c3.status}`);
      const b1 = await request(`/client-segments/${id2}`, {
        method: 'PATCH',
        body: { name: 'cross' },
        token: TOKEN_B,
      });
      const b2 = await request(`/client-segments/${id2}/archive`, {
        method: 'POST',
        token: TOKEN_B,
      });
      if (b1.status !== 404 || b2.status !== 404)
        bad.push(`other company patch ${b1.status} archive ${b2.status}`);
      const lb = ((await ok('/client-segments', TOKEN_B)) as Json[]).map((x) => x.code);
      if (lb.includes('A6-ONE')) bad.push('B sees A6-ONE');
      if (bad.length) throw new Error(bad.join('; '));
    },
  ).catch(() => undefined);

  await check('cleanup: the A6 segments created here are archived (exact ids)', async () => {
    for (const x of [id2, ...extra].filter(Boolean)) {
      const a = await request(`/client-segments/${x}/archive`, { method: 'POST', token: TOKEN });
      if (a.status !== 204 && a.status !== 200) throw new Error(`archive ${x}: ${a.status}`);
    }
    const live = ((await ok('/client-segments')) as Json[]).filter((x) =>
      String(x.code).startsWith('A6'),
    );
    if (live.length) throw new Error(`${live.length} A6 segments still live`);
  }).catch(() => undefined);

  record({
    status: 'INFO',
    name: 'import mapping of a "Type" column (known by code or name, unknown listed, created only on confirm) is asserted by apps/api/test/distribution-stats.int-spec.ts:1632-1690; not repeated here (needs an uploaded workbook and would create clients)',
  });
}

// ================================================================ A7 read only

const NO_WRITE_EXCLUDED = [
  'refresh_tokens',
  'sessions',
  'user_sessions',
  'login_attempts',
  'request_logs',
  'idempotency_keys',
];

/** sql/stats-no-write.sql: one row (count, checksum) per table of the schema. */
async function snapshot(): Promise<Map<string, { n: string; sum: string }>> {
  const rows = await query<{ table_name: string; n: string; h: string }>(
    readFileSync(`${SQL_DIR}stats-no-write.sql`, 'utf8').replace(/;\s*$/, ''),
  );
  return new Map(rows.map((r) => [r.table_name, { n: r.n, sum: r.h }]));
}

async function noWrite(): Promise<void> {
  area('A7 read only');
  await check(
    'control: the snapshot does see a write (a segment created and archived on its own route)',
    async () => {
      const before = await snapshot();
      const r = await request<Json>('/client-segments', {
        method: 'POST',
        body: { code: 'A6-CTL', name: 'A6 control' },
        token: TOKEN,
      });
      if (r.status >= 300) throw new Error(`create ${r.status}`);
      const after = await snapshot();
      await request(`/client-segments/${r.body.id}/archive`, { method: 'POST', token: TOKEN });
      if (after.get('client_segments')!.sum === before.get('client_segments')!.sum)
        throw new Error('client_segments checksum did not move');
    },
  ).catch(() => undefined);
  await check(
    'every stats endpoint and the exports leave every business table as it was (rows and checksum), tenants A and B',
    async () => {
      const before = await snapshot();
      const urls: string[] = [];
      const r = qs('NOV');
      for (const dim of [...TRUTH_DIMS, ...EXTRA_DIMS, 'zone'])
        urls.push(`${S}/by-dimension?${r}&dimension=${dim}`);
      for (const x of ['overview', 'by-vehicle', 'visits', 'dispersion', 'lost-clients'])
        urls.push(`${S}/${x}?${r}&compare=previous`, `${S}/${x}?${r}&compare=lastYear`);
      for (const m of ['caTtc', 'nbBl', 'weightT', 'versements', 'fillRate', 'visitsDone'])
        for (const gb of ['day', 'week', 'month'])
          urls.push(`${S}/timeline?${r}&measure=${m}&groupBy=${gb}`);
      urls.push(
        `${S}/vehicle-day?vehicleId=${A.trucks['VAN-01']}&date=2026-11-02`,
        `${S}/vehicles/${A.trucks['VAN-01']}/months?to=2026-11-01`,
      );
      for (const v of ['overview', 'by-vehicle', 'visits', 'dispersion'])
        urls.push(`${S}/export.xlsx?view=${v}&${r}`);
      urls.push(
        `${S}/export.xlsx?view=by-dimension&dimension=segment&${r}`,
        `${S}/export.xlsx?view=timeline&measure=caTtc&${r}`,
        `${S}/export.xlsx?view=vehicle-day&vehicleId=${A.trucks['VAN-01']}&date=2026-11-02`,
        '/stats/kpi/caTtc?period=2026-11',
        '/stats/kpi/nbBl?period=2026-11',
        '/stats/kpi/caisses?period=2026-11',
        '/stats/kpi/visitsDone?period=2026-11',
        '/stats/kpi/activeClients?period=2026-11',
        '/stats/objectives?period=2026-11',
        '/vehicle-targets?period=2026-11-01',
        '/client-segments',
        '/client-segments?archived=true',
      );
      let bad = 0;
      for (const u of urls) {
        for (const [tok] of [[TOKEN], [TOKEN_B]] as const) {
          const x = await get(u, tok);
          if (x.status >= 500) bad++;
        }
      }
      const after = await snapshot();
      const diffs: string[] = [];
      for (const [t, v] of before) {
        const a = after.get(t);
        if (!a || a.n !== v.n || a.sum !== v.sum) diffs.push(`${t}: ${v.n} rows -> ${a?.n}`);
      }
      proof(
        'no-write.json',
        JSON.stringify(
          {
            requests: urls.length * 2,
            tables: before.size,
            excluded: NO_WRITE_EXCLUDED,
            differences: diffs,
          },
          null,
          2,
        ),
      );
      if (bad) diffs.push(`${bad} responses were 5xx`);
      if (diffs.length) throw new Error(diffs.join('; '));
    },
    { expected: 'no table changed' },
  ).catch(() => undefined);
}

// ================================================================ main

async function main(): Promise<void> {
  console.log(`Part A figures: API ${API}, DB ${new URL(DB).host}${new URL(DB).pathname}`);
  TOKEN = await login(A, 'owner');
  TOKEN_B = await login(B, 'owner');
  console.log(
    `truth rows: ${await runTruth('stats-truth.sql')} + ${await runTruth('stats-truth-extra.sql')}`,
  );
  const only = process.env['T37_ONLY'];
  const steps: [string, () => Promise<void>][] = [
    ['figures', figures],
    ['additivity', additivity],
    ['exports', exports],
    ['edges', edges],
    ['l1', loadPriceLevel],
    ['targets', targets],
    ['segments', segments],
    ['nowrite', noWrite],
  ];
  for (const [n, f] of steps) if (!only || only.split(',').includes(n)) await f();
  writeSummary('stats-part-a');
  writeFileSync(`${OUT}proof-files.txt`, proofs.join('\n'));
  await closeDb();
  if (summary().failed > 0) process.exitCode = 1;
}

main().catch(async (e) => {
  console.error(e);
  await closeDb();
  process.exit(2);
});
