/**
 * Test 37 part C: index trials, nothing is kept.
 *
 *   tsx perf/stats-index-trial.ts
 *
 * For the slowest statement of a few endpoints: EXPLAIN (ANALYZE, BUFFERS) before, then
 * BEGIN; CREATE INDEX ...; EXPLAIN (ANALYZE, BUFFERS) ...; ROLLBACK; in the same database
 * (owner decision: no throwaway copy). The plans run as erp_app (SET LOCAL ROLE) so RLS is in
 * the plan. Each plan is run twice and the second one is kept (warm). Writes
 * artifacts/test-37/perf/index-trials.json and index-trials.txt.
 */
import { writeFileSync } from 'node:fs';
import { fixture, OUT, startApi, stopApi, tokens } from './lib.ts';
import { capture, explainSql, psql, type Statement } from './stats-explain.ts';
import { endpoints } from './stats-endpoints.ts';

interface Trial {
  id: string;
  endpoint: string; // name@period
  fact: string; // which fact CTE of the statement
  ddl: string[];
  note: string;
}

const TRIALS: Trial[] = [
  {
    id: 'saleLines-covering',
    endpoint: 'overview@1y',
    fact: 'fact_saleLines',
    ddl: [
      'CREATE INDEX t37_sale_lines_cover ON sale_lines ("tenantId", "saleId") INCLUDE ("productId", "lineHt", "tvaRate", "qtyBase", "weightKg", caisses)',
    ],
    note: 'index-only scan of the lines instead of reading the 1 M row heap',
  },
  {
    id: 'saleLines-covering-plus-sales',
    endpoint: 'overview@1y',
    fact: 'fact_saleLines',
    ddl: [
      'CREATE INDEX t37_sale_lines_cover ON sale_lines ("tenantId", "saleId") INCLUDE ("productId", "lineHt", "tvaRate", "qtyBase", "weightKg", caisses)',
      `CREATE INDEX t37_sales_cover ON sales ("tenantId", "validatedAt") INCLUDE ("warehouseId", "clientId", "sellerId", "createdBy", "supervisorId", "areaManagerId", "teamFrozenAt", "supervisorZoneId", "areaZoneId", "routeId", "assujettiTva") WHERE status = 'VALIDATED'`,
    ],
    note: 'both sides of the join as index-only scans',
  },
  {
    id: 'saleDuplicateLines-pos',
    endpoint: 'overview@1y',
    fact: 'fact_saleDuplicateLines',
    ddl: [
      'CREATE INDEX t37_sale_lines_dup ON sale_lines ("tenantId", "saleId", "productId", position, id)',
    ],
    note: 'lets the EXISTS (same sale, same product, earlier line) probe the index instead of hashing 1 M lines a second time',
  },
  {
    id: 'planned-route_stops',
    endpoint: 'by-vehicle@1y',
    fact: 'fact_planned',
    ddl: [
      'CREATE INDEX t37_route_stops_cover ON route_stops ("routeId") INCLUDE ("clientId", "createdAt")',
    ],
    note: 'the stops of a route read from the index only',
  },
  {
    id: 'planned-visits',
    endpoint: 'by-vehicle@1y',
    fact: 'fact_planned',
    ddl: [
      'CREATE INDEX t37_visits_cover ON visits ("tenantId", "startedAt") INCLUDE ("vehicleId", "clientId", outcome, "sellerId", "supervisorId", "areaManagerId", "teamFrozenAt", "supervisorZoneId", "areaZoneId", "routeId")',
    ],
    note: 'the visit grouping of the planned fact as an index-only scan',
  },
];

const execMs = (plan: string): number => {
  const m = /Execution Time: ([\d.]+) ms/.exec(plan);
  return m ? Number(m[1]) : NaN;
};

function run(tenantId: string, st: Statement, ddl: string[]): { ms: number; plan: string } {
  const after = ddl.length > 0;
  const sql = (): string =>
    after
      ? [
          'BEGIN;',
          ...ddl.map((d) => `${d};`),
          'SET LOCAL ROLE erp_app;',
          explainSql(tenantId, st),
          'ROLLBACK;',
        ].join('\n')
      : explainSql(tenantId, st);
  const user = after ? 'erp' : 'erp_app';
  psql(sql(), user); // warm up
  const plan = psql(sql(), user);
  return { ms: execMs(plan), plan };
}

async function main(): Promise<void> {
  const keepAlive = setInterval(() => {}, 1000);
  const p1 = fixture()[0]!;
  await startApi();
  const auth = await tokens(p1);
  const cache = new Map<string, Statement[]>();
  const out: unknown[] = [];
  const text: string[] = [];
  for (const t of TRIALS) {
    const e = endpoints(p1).find((x) => `${x.name}@${x.period}` === t.endpoint)!;
    if (!cache.has(t.endpoint))
      cache.set(t.endpoint, (await capture(e.path, auth[e.who])).statements);
    const st = cache
      .get(t.endpoint)!
      .filter((s) => s.sql.includes(`"${t.fact}"`))
      .sort((a, b) => b.ms - a.ms)[0];
    if (!st) throw new Error(`no statement for ${t.id}`);
    const before = run(p1.tenantId, st, []);
    const after = run(p1.tenantId, st, t.ddl);
    const row = {
      id: t.id,
      endpoint: t.endpoint,
      fact: t.fact,
      ddl: t.ddl,
      note: t.note,
      beforeMs: before.ms,
      afterMs: after.ms,
    };
    out.push(row);
    console.log(JSON.stringify(row));
    text.push(
      `##### ${t.id} (${t.endpoint}, ${t.fact})\n${t.ddl.join(';\n')};\n${t.note}\nbefore ${before.ms} ms, after ${after.ms} ms\n\n--- plan before ---\n${before.plan}\n--- plan after (index created inside BEGIN, rolled back) ---\n${after.plan}\n`,
    );
  }
  writeFileSync(`${OUT}index-trials.json`, JSON.stringify(out, null, 2));
  writeFileSync(`${OUT}index-trials.txt`, text.join('\n'));
  await stopApi();
  clearInterval(keepAlive);
}

await main().catch(async (err) => {
  await stopApi();
  throw err;
});
