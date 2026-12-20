/**
 * Test-37 part D, after the upgrade, on the new API: frozen weight, "estimé", "poids
 * inconnu", and figures against e2e/sql/stats-upgrade.sql and the old code's own figures.
 * Every expected weight is computed by hand in the comments. PASS / FAIL lines decide the
 * exit code; FINDING lines are gaps this run proves.
 */
import { algiersToday } from '../lib/audit.ts';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import Decimal from 'decimal.js';
import { closeSql, load, loadFixture, loginApi, OUT, save, sql } from './part-d-lib.ts';

const f = loadFixture();
const owner = await loginApi(f.ownerEmail);
const D = (v: string | number) => new Decimal(v);
const kg = (tonnes: string) => D(tonnes).times(1000);
const PRE = 'from=2026-10-01&to=2026-11-30';
const today = algiersToday();
const NOW = `from=${today}&to=${today}`;

let failed = 0;
function check(name: string, actual: unknown, expected: unknown): void {
  const norm = (v: unknown) =>
    Decimal.isDecimal(v) ? (v as Decimal).toString() : JSON.stringify(v);
  const ok = norm(actual) === norm(expected);
  if (!ok) failed += 1;
  console.log(
    `${ok ? 'PASS' : 'FAIL'} | ${name} | expected ${norm(expected)} | got ${norm(actual)}`,
  );
}
const finding = (id: string, text: string) => console.log(`FINDING ${id} | ${text}`);

type Cell = { measure: string; value: string | null; estimated: boolean };
const cell = (cells: Cell[], m: string): Cell => cells.find((c) => c.measure === m)!;
const overview = (q: string) => owner.get(`/stats/distribution/overview?${q}`);
const byVehicle = (q: string) => owner.get(`/stats/distribution/by-vehicle?${q}`);
const vehicleDay = (truck: string, date: string) =>
  owner.get(`/stats/distribution/vehicle-day?vehicleId=${truck}&date=${date}`);
const truckRow = (dto: any, code: string) => dto.rows.find((r: any) => r.vehicle?.code === code);
/** [kg, estimated, poids inconnu] of an overview. */
async function weight(q: string): Promise<[string, boolean, number]> {
  const o = await overview(q);
  const w = cell(o.tiles, 'weightT');
  return [kg(w.value!).toString(), w.estimated, o.weightUnknownLines];
}
const truckWeight = async (q: string, code: string): Promise<[string, boolean]> => {
  const w = cell(truckRow(await byVehicle(q), code).cells, 'weightT');
  return [kg(w.value!).toString(), w.estimated];
};

/** The text of every XML part of an xlsx (a zip), enough to look for a header. */
async function xlsxText(path: string): Promise<string> {
  const res = await fetch(`${process.env['API']}${path}`, {
    headers: { Authorization: `Bearer ${owner.token}` },
  });
  if (res.status !== 200) throw new Error(`${path}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  let text = '';
  // Walk the central directory (sizes are reliable there).
  let p = buf.readUInt32LE(buf.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1')) + 16);
  while (buf.readUInt32LE(p) === 0x02014b50) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const local = buf.readUInt32LE(p + 42);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    text += (method === 8 ? inflateRawSync(data) : data).toString('utf8');
    p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return text;
}

function truth(from: string, to: string): Map<string, string> {
  const out = execFileSync(
    'docker',
    [
      'exec',
      '-i',
      't37-upg-db',
      'psql',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'erp',
      '-d',
      'erp_test37_upg',
      '-v',
      `tenant=${f.tenantId}`,
      '-v',
      `from=${from}`,
      '-v',
      `to=${to}`,
      '-At',
      '-F',
      '|',
    ],
    {
      input: readFileSync(fileURLToPath(new URL('../sql/stats-upgrade.sql', import.meta.url))),
      encoding: 'utf8',
    },
  );
  save(`truth-${from}-${to}.txt`, out);
  return new Map(
    out
      .trim()
      .split('\n')
      .map((l) => {
        const [fig, truck, v] = l.split('|');
        return [`${fig}:${truck}`, v!];
      }),
  );
}

// ------------------------------------------------------------ 1. right after the upgrade
const before = load<Record<string, any>>('figures-before.json');
const after = load<Record<string, any>>('figures-after.json');
for (const key of Object.keys(before)) {
  check(
    `old figure unchanged by the upgrade: ${key}`,
    JSON.stringify(after[key]) === JSON.stringify(before[key]),
    true,
  );
}
for (const t of ['sale_lines', 'sale_return_lines', 'stock_transfer_lines']) {
  const [r] = await sql<{ n: string; frozen: string }>(
    `SELECT COUNT(*) AS n, COUNT("weightKg") AS frozen FROM ${t}`,
  );
  check(`${t}: no pre-upgrade row has a weight (of ${r!.n})`, r!.frozen, '0');
}
const t = truth('2026-10-01', '2026-11-30');
const o = await overview(PRE);
for (const m of ['caTtc', 'nbBl', 'activeClients', 'versements', 'bcCount']) {
  check(`overview ${m} = SQL truth`, D(cell(o.tiles, m).value!), D(t.get(`${m}:`)!));
}
check(
  'overview caTtc = old dashboard',
  D(cell(o.tiles, 'caTtc').value!),
  D(before['dashboard'].current.ttc),
);
check(
  'overview nbBl = old dashboard',
  Number(cell(o.tiles, 'nbBl').value),
  before['dashboard'].current.count,
);
// P1 59 x 0.5 + P2 15 x 2.25 + P4 31 x 1 = 94.25 kg; P3 (no weight): 1 sale line.
check('overview weight (kg, estimé, inconnu)', await weight(PRE), ['94.25', true, 1]);
check(
  'SQL truth weight',
  [D(t.get('weightKg:')!).toString(), t.get('weightEstimated:'), t.get('weightUnknownLines:')],
  ['94.25', 'true', '1'],
);
const bv = await byVehicle(PRE);
let sum = D(0);
for (const r of bv.rows) {
  const w = cell(r.cells, 'weightT');
  sum = sum.plus(kg(w.value!));
  if (!r.vehicle) continue;
  const code = r.vehicle.code;
  check(
    `by-vehicle ${code} caTtc = SQL`,
    D(cell(r.cells, 'caTtc').value!),
    D(t.get(`caTtc:${code}`)!),
  );
  check(
    `by-vehicle ${code} weight = SQL, estimé`,
    [kg(w.value!).toString(), w.estimated],
    [D(t.get(`weightKg:${code}`)!).toString(), true],
  );
}
check('Σ by-vehicle weight (incl. Sans véhicule) = overview', sum, D('94.25'));
const bd = await owner.get(`/stats/distribution/by-dimension?dimension=product&${PRE}`);
const byRef = (ref: string) => bd.rows.find((r: any) => r.label.startsWith(ref));
for (const [ref, expected] of [
  ['P1', '29.5'],
  ['P2', '33.75'],
  ['P4', '31'],
] as const) {
  const w = cell(byRef(ref).cells, 'weightT');
  check(
    `by-dimension product ${ref} weight, estimé`,
    [kg(w.value!).toString(), w.estimated],
    [expected, true],
  );
}
check(
  'by-dimension P3: poids inconnu 1 line, not a silent 0',
  cell(byRef('P3').cells, 'weightUnknownLines').value,
  '1',
);
const tl = await owner.get(`/stats/distribution/timeline?measure=weightT&groupBy=month&${PRE}`);
check(
  'timeline months (kg, estimé)',
  tl.buckets.map((b: any) => [kg(b.value).toString(), b.estimated]),
  [
    ['25.5', true],
    ['68.75', true],
  ],
);
check(
  'xlsx by-vehicle says (estimé)',
  (await xlsxText(`/stats/distribution/export.xlsx?view=by-vehicle&${PRE}`)).includes('(estimé)'),
  true,
);
const ovx = await xlsxText(`/stats/distribution/export.xlsx?view=overview&${PRE}`);
check('xlsx overview says (estimé)', ovx.includes('(estimé)'), true);
if (!ovx.includes('Lignes sans poids'))
  finding(
    'D-4',
    'overview xlsx gives the tonnes without the "poids inconnu (N lignes)" the screen shows (N = 1 here)',
  );

// Loads of a pre-upgrade day: P1 100 x 0.5 + P2 40 x 2.25 + P4 60 x 1 = 200 kg; 20 P3 pieces have no weight.
const d5 = await vehicleDay(f.trucks.T1, '2026-10-05');
const load5 = cell(d5.cells, 'loadWeightT');
check(
  'vehicle-day load weight of old transfer, estimé',
  [kg(load5.value!).toString(), load5.estimated],
  ['200', true],
);
const t5 = truth('2026-10-05', '2026-10-05');
if (
  t5.get('loadLinesWithoutWeight:T1') === '1' &&
  cell(d5.cells, 'weightUnknownLines').value === '0'
) {
  finding(
    'D-2',
    `load of 2026-10-05 has 1 line without weight (20 P3); loadWeightT ${load5.value} t, fillRate ${cell(d5.cells, 'fillRate').value} %, weightUnknownLines 0`,
  );
  save('D-2-vehicle-day.json', d5);
}
const d6 = await vehicleDay(f.trucks.T1, '2026-10-06');
const doc = d6.sales[0];
if (doc.weightKg === '14.000' && !('estimated' in doc) && !('weightUnknownLines' in doc)) {
  finding(
    'D-3',
    `vehicle-day document ${doc.number}: weightKg "14.000" is estimated and leaves out its P3 line, with neither flag on the document`,
  );
  save('D-3-vehicle-day.json', d6);
}

// A weight target on a pre-upgrade month.
await owner.send('PUT', '/vehicle-targets', {
  period: '2026-11-01',
  targets: [{ vehicleId: f.trucks.T1, metric: 'POIDS_KG', targetValue: '100' }],
});
const nov = truckRow(await byVehicle('from=2026-11-01&to=2026-11-30'), 'T1');
const obj = nov.objectives[0];
check('November T1 weight cell is estimé', cell(nov.cells, 'weightT').estimated, true);
if (obj && !('estimated' in obj)) {
  finding(
    'D-1',
    `objective POIDS_KG of T1: ${JSON.stringify(obj)} rests on estimated weights and has no "estimated" flag`,
  );
  save('D-1-objective.json', nov);
}

// ------------------------------------------------------------ 2. the catalogue moves old figures only
const levels = (await owner.get<{ id: string; position: number }[]>('/price-levels')).sort(
  (a, b) => a.position - b.position,
);
const PRICE = { P1: '100', P2: '200', P3: '300', P4: '400' } as const;
async function setWeight(ref: keyof typeof PRICE, weightKg: string | null): Promise<void> {
  const p = await owner.get(`/products/${f.products[ref]}`);
  const piece = f.units['PIECE']!;
  await owner.send('PATCH', `/products/${p.id}`, {
    version: p.version,
    reference: ref,
    designation: `Article ${ref}`,
    baseUnitId: piece,
    tvaRate: '19',
    minStock: '0',
    weightKg,
    units: [
      {
        unitId: piece,
        factorToBase: '1',
        barcode: null,
        isDefaultSale: true,
        isDefaultPurchase: true,
      },
    ],
    prices: levels
      .slice(0, 3)
      .map((l) => ({ unitId: piece, priceLevelId: l.id, priceHt: PRICE[ref] })),
  });
}
await setWeight('P4', '3.000');
// 94.25 + 31 x (3 - 1) = 156.25
check('P4 1 -> 3 kg before any new document: old months follow, still estimé', await weight(PRE), [
  '156.25',
  true,
  1,
]);

// ------------------------------------------------------------ 3. documents written after the upgrade
const piece = f.units['PIECE']!;
const lines = (q: Record<string, string>) =>
  Object.entries(q).map(([k, qty]) => ({ productId: f.products[k as 'P1'], unitId: piece, qty }));
const sale = async (
  type: string,
  wh: string,
  client: string,
  q: Record<string, string>,
): Promise<string> =>
  (
    await owner.post('/sales/quick', {
      type,
      clientId: client,
      documentDate: today,
      warehouseId: wh,
      lines: lines(q),
      paidAmount: '0',
      paymentMode: 'ESPECES',
    })
  ).sale.id;
const transfer = async (
  type: string,
  from: string,
  to: string,
  q: Record<string, string>,
): Promise<string> => {
  const d = await owner.post('/stock-transfers', {
    type,
    fromWarehouseId: from,
    toWarehouseId: to,
    lines: lines(q),
  });
  await owner.post(`/stock-transfers/${d.id}/validate`);
  return d.id;
};
const giveBack = async (saleId: string, ref: 'P4', qty: string) => {
  const [l] = await sql<{ id: string }>(
    `SELECT id FROM sale_lines WHERE "saleId" = $1 AND "productId" = $2`,
    [saleId, f.products[ref]],
  );
  await owner.post(`/sales/${saleId}/returns`, {
    disposition: 'RESTOCK',
    reason: 't37 retour',
    lines: [{ saleLineId: l!.id, qty }],
  });
};

// Phase 45 F2: a sale validates on today only; the draft may be a day old if the seed ran earlier.
await sql(`UPDATE sales SET "documentDate" = $1::date WHERE id = $2::uuid AND status = 'DRAFT'`, [
  today,
  f.old.draftSale,
]);
await owner.post(`/sales/${f.old.draftSale}/validate`, { paidAmount: '0', paymentMode: 'ESPECES' }); // P4 10, P1 2 on T1
await owner.post(`/stock-transfers/${f.old.draftLoad}/validate`); // P4 6 to T1
const n1 = await sale('BL', f.trucks.T1, f.clients.C1, { P4: '5', P2: '2', P3: '1' });
const n2 = await sale('FACTURE', f.main, f.clients.C4, { P1: '4' });
const ord = await owner.post('/orders', {
  clientId: f.clients.C3,
  sellerId: f.sellers.S1.id,
  warehouseId: f.trucks.T1,
  lines: lines({ P4: '4' }),
});
const confirmed = await owner.post(`/orders/${ord.id}/confirm`);
await owner.post(`/orders/${ord.id}/deliver`, {
  lines: [{ orderLineId: confirmed.lines[0].id, qty: '3' }],
  paidAmount: '0',
  paymentMode: 'ESPECES',
});
const n3 = await sale('BL', f.trucks.T2, f.clients.C2, { P4: '2' });
const load2 = await transfer('LOAD', f.main, f.trucks.T2, { P4: '10', P1: '8' });
const unload = await transfer('UNLOAD', f.trucks.T1, f.main, { P4: '1' });
await giveBack(n1, 'P4', '2');
await giveBack(f.old.bl7, 'P4', '3'); // an avoir today on a BL from before the upgrade
const facture = (
  await owner.post('/invoices/from-bls', { saleIds: [f.old.bl8, n3], documentDate: today })
).sale.id;

const w = async (table: string, parent: string, id: string): Promise<(string | null)[]> =>
  (
    await sql<{ w: string | null }>(
      `SELECT l."weightKg"::text AS w FROM ${table} l JOIN products p ON p.id = l."productId" WHERE l."${parent}" = $1 ORDER BY p.reference, l."weightKg"`,
      [id],
    )
  ).map((r) => r.w);
check(
  'pre-upgrade draft validated now: weight frozen (P1, P4)',
  await w('sale_lines', 'saleId', f.old.draftSale),
  ['1.000', '30.000'],
);
check(
  'pre-upgrade draft transfer validated now: frozen',
  await w('stock_transfer_lines', 'transferId', f.old.draftLoad),
  ['18.000'],
);
check('new BL: frozen (P2, P3 without weight = null, P4)', await w('sale_lines', 'saleId', n1), [
  '4.500',
  null,
  '15.000',
]);
check('new direct facture: frozen', await w('sale_lines', 'saleId', n2), ['2.000']);
const [ordSale] = await sql<{ id: string }>(`SELECT "saleId" AS id FROM orders WHERE id = $1`, [
  ord.id,
]);
check(
  'order delivery: frozen on the delivered quantity',
  await w('sale_lines', 'saleId', ordSale!.id),
  ['9.000'],
);
check('new LOAD: frozen', await w('stock_transfer_lines', 'transferId', load2), [
  '4.000',
  '30.000',
]);
check('new UNLOAD: frozen', await w('stock_transfer_lines', 'transferId', unload), ['3.000']);
const returnWeights = async (saleId: string) =>
  (
    await sql<{ w: string | null }>(
      `SELECT l."weightKg"::text AS w FROM sale_return_lines l JOIN sale_returns r ON r.id = l."returnId" WHERE r."saleId" = $1 AND r."createdAt" > now() - interval '1 day'`,
      [saleId],
    )
  ).map((r) => r.w);
check('return of a new line: its share of the frozen weight (2/5 of 15)', await returnWeights(n1), [
  '6.000',
]);
check('return of a pre-upgrade line: null (stays estimé)', await returnWeights(f.old.bl7), [null]);
check(
  'facture of an old BL + a new BL: null kept, frozen kept',
  await w('sale_lines', 'saleId', facture),
  ['6.000', null],
);

// Today: sales 31 + 19.5 + 2 + 9 + 6 = 67.5; avoirs 6 (frozen) + 3 x 3 (estimé) = 15; net 52.5.
check('today overview (kg, estimé, inconnu)', await weight(NOW), ['52.5', true, 1]);
check('today T2: frozen only, not estimé', await truckWeight(NOW, 'T2'), ['6', false]);
const dayT1 = await vehicleDay(f.trucks.T1, today);
check(
  'today T1 load weight (draft transfer), not estimé',
  [
    kg(cell(dayT1.cells, 'loadWeightT').value!).toString(),
    cell(dayT1.cells, 'loadWeightT').estimated,
  ],
  ['18', false],
);

// ------------------------------------------------------------ 4. change every weight: frozen rows do not move
const snapshot = async () =>
  (
    await sql<{ s: string }>(
      `SELECT string_agg(x, ',' ORDER BY x) AS s FROM (
       SELECT 's' || id || ':' || COALESCE("weightKg"::text, '-') AS x FROM sale_lines
       UNION ALL SELECT 'r' || id || ':' || COALESCE("weightKg"::text, '-') FROM sale_return_lines
       UNION ALL SELECT 't' || id || ':' || COALESCE("weightKg"::text, '-') FROM stock_transfer_lines) q`,
    )
  )[0]!.s;
const rows = await snapshot();
const docsBefore = dayT1.sales.map((d: any) => [d.number, d.weightKg]);
await setWeight('P4', '7.000');
await setWeight('P1', '9.000');
await setWeight('P2', '4.000');
check(
  'stored weights of sales, returns and transfers unchanged',
  (await snapshot()) === rows,
  true,
);
// Only the avoir of the old BL moves: 3 x (7 - 3) = 12 less.
check('today overview moves only by the estimé avoir', await weight(NOW), ['40.5', true, 1]);
check('today T2 unchanged', await truckWeight(NOW, 'T2'), ['6', false]);
const dayT1b = await vehicleDay(f.trucks.T1, today);
check('today T1 load unchanged', kg(cell(dayT1b.cells, 'loadWeightT').value!).toString(), '18');
check(
  'today T1 sale documents unchanged',
  dayT1b.sales.map((d: any) => [d.number, d.weightKg]),
  docsBefore,
);
const dayT2 = await vehicleDay(f.trucks.T2, today);
check(
  'today T2 load unchanged, not estimé',
  [
    kg(cell(dayT2.cells, 'loadWeightT').value!).toString(),
    cell(dayT2.cells, 'loadWeightT').estimated,
  ],
  ['34', false],
);
// Old months follow the catalogue: 59 x 9 + 15 x 4 + 31 x 7 = 808, estimé.
check('old months follow the new weights, estimé', await weight(PRE), ['808', true, 1]);

// A weight typed later on a product that had none: the null line of the new BL is estimated too.
await setWeight('P3', '2.000');
check('P3 gets 2 kg: today +2, estimé, nothing unknown', await weight(NOW), ['42.5', true, 0]);
// A weight removed: old lines become "inconnu", frozen ones keep theirs.
await setWeight('P4', null);
const gone = await weight(PRE);
// 59 x 9 + 15 x 4 + 2 x 2 (P3) = 595; P4 sale lines of Oct/Nov: BL2, BL6, BL7, BL8 = 4 unknown.
check('P4 weight removed: old months 4 unknown lines, not 0 in silence', gone, ['595', true, 4]);
check('P4 weight removed: frozen T2 sale keeps 6 kg', await truckWeight(NOW, 'T2'), ['6', false]);

// ------------------------------------------------------------ 5. read only so far
const [targets] = await sql<{ n: string }>(`SELECT COUNT(*) AS n FROM vehicle_targets`);
check('the one target this run wrote', targets!.n, '1');

console.log(`part-d-checks: ${failed} FAIL`);
writeFileSync(`${OUT}today.txt`, `${today}\n`);
await closeSql();
if (failed) process.exit(1);
