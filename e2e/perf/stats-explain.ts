/**
 * Test 37 part C: the SQL of every endpoint over budget, with EXPLAIN (ANALYZE, BUFFERS).
 *
 *   tsx perf/stats-explain.ts [name@period ...]   (default: every p95 over 600 ms in timing.json)
 *
 * For each one: log_min_duration_statement=0, one call, then every statement of that call
 * above MIN_MS is run again as erp_app with the tenant set (RLS in the plan), parameters
 * included. Writes artifacts/test-37/perf/<name>-<period>.txt and explain-index.json.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { CONTAINER, fixture, OUT, startApi, stopApi, timed, tokens } from './lib.ts';
import { endpoints } from './stats-endpoints.ts';

const MIN_MS = Number(process.env['MIN_MS'] ?? 100);

export interface Statement {
  ms: number;
  sql: string;
  params: string;
}

export function psql(input: string, user = 'erp'): string {
  return execFileSync(
    'docker',
    [
      'exec',
      '-i',
      CONTAINER,
      'psql',
      '-U',
      user,
      '-d',
      'erp_test37_perf',
      '-XAt',
      '-v',
      'ON_ERROR_STOP=1',
      '-f',
      '-',
    ],
    { input, encoding: 'utf8', maxBuffer: 1 << 27 },
  );
}

/** The statements of the Postgres log: `duration: N ms  execute <x>: SQL`, then DETAIL. */
export function parseLog(log: string): Statement[] {
  const entries = log.split(/\n(?=\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})/);
  const out: Statement[] = [];
  // Pool connections log at the same time: the DETAIL line belongs to the last statement of its own backend pid.
  const last = new Map<string, Statement | null>();
  for (const e of entries) {
    const pid = /\[(\d+)\] /.exec(e)?.[1] ?? '0';
    const m =
      /LOG: {2}duration: ([\d.]+) ms {2}(execute|statement|parse|bind)[^:]*: ([\s\S]*)$/.exec(e);
    if (m) {
      if (m[2] === 'execute' || m[2] === 'statement') {
        const st = { ms: Number(m[1]), sql: m[3]!.replace(/\n\t/g, '\n').trim(), params: '' };
        out.push(st);
        last.set(pid, st);
      } else last.set(pid, null);
      continue;
    }
    const d = /DETAIL: {2}[Pp]arameters: ([\s\S]*)$/.exec(e);
    const st = last.get(pid);
    if (d && st) st.params = d[1]!.replace(/\n\t/g, '\n').trim();
  }
  return out;
}

/** `$1 = 'a', $2 = NULL` to `'a', NULL`. */
export const args = (params: string): string => params.replace(/(^|, )\$\d+ = /g, '$1').trim();

export function explainSql(tenantId: string, s: Statement, before = '', after = ''): string {
  const a = args(s.params);
  return [
    before,
    `SELECT set_config('app.tenant_id', '${tenantId}', false);`,
    `PREPARE q AS ${s.sql};`,
    `EXPLAIN (ANALYZE, BUFFERS) EXECUTE q${a ? `(${a})` : ''};`,
    'DEALLOCATE q;',
    after,
  ].join('\n');
}

/** Calls one endpoint with every statement logged and returns them. */
export async function capture(
  path: string,
  token: string,
): Promise<{ ms: number; statements: Statement[] }> {
  psql('ALTER SYSTEM SET log_min_duration_statement = 0;\n');
  // The -c flag of the container wins over ALTER SYSTEM: set it for the API's role instead.
  psql(
    "ALTER ROLE erp_app SET log_min_duration_statement = 0;\nSELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'erp_app';\n",
  );
  await stopApi();
  await startApi();
  await timed(path, token);
  const since = new Date().toISOString();
  const t = await timed(path, token);
  const log = execFileSync('sh', ['-c', `docker logs --since ${since} ${CONTAINER} 2>&1`], {
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  psql(
    'ALTER ROLE erp_app RESET log_min_duration_statement;\nALTER SYSTEM RESET log_min_duration_statement;\n',
  );
  return { ms: Math.round(t.ms), statements: parseLog(log) };
}

async function main(): Promise<void> {
  const keepAlive = setInterval(() => {}, 1000);
  const p1 = fixture()[0]!;
  const timing = JSON.parse(readFileSync(`${OUT}timing.json`, 'utf8')) as {
    results: { name: string; period: string; warm?: { p95: number }; cold?: { p95: number } }[];
  };
  const asked = process.argv.slice(2);
  const wanted = asked.length
    ? asked
    : timing.results
        .filter((r) => Math.max(r.warm?.p95 ?? 0, r.cold?.p95 ?? 0) > 600)
        .map((r) => `${r.name}@${r.period}`);
  await startApi();
  const auth = await tokens(p1);
  const index = [];
  for (const e of endpoints(p1).filter((x) => wanted.includes(`${x.name}@${x.period}`))) {
    const { ms, statements } = await capture(e.path, auth[e.who]);
    const slow = statements.filter((s) => s.ms >= MIN_MS).sort((a, b) => b.ms - a.ms);
    const total = Math.round(statements.reduce((n, s) => n + s.ms, 0));
    const parts = [
      `GET ${e.path} (as ${e.who}, tenant P1)`,
      `${ms} ms for the call with statement logging on; ${statements.length} statements, ${total} ms of SQL in total;`,
      `${slow.length} statements of ${MIN_MS} ms or more, slowest first.`,
    ];
    for (const [i, s] of slow.entries()) {
      parts.push(
        `\n===== statement ${i + 1}: ${s.ms} ms in the API call =====\n${s.sql}\n----- parameters -----\n${s.params.slice(0, 1500)}`,
      );
      try {
        parts.push(
          `----- EXPLAIN (ANALYZE, BUFFERS) -----\n${psql(explainSql(p1.tenantId, s), 'erp_app')}`,
        );
      } catch (err) {
        parts.push(`EXPLAIN failed: ${String(err).slice(0, 600)}`);
      }
    }
    const file = `${e.name}-${e.period}.txt`;
    writeFileSync(`${OUT}${file}`, `${parts.join('\n')}\n`);
    index.push({
      name: e.name,
      period: e.period,
      file,
      ms,
      statements: statements.length,
      sqlMs: total,
      slowest: slow.slice(0, 4).map((s) => ({
        ms: s.ms,
        fact:
          s.params.match(
            /'(sales|saleReturns|saleLines|saleLineRounding|saleDuplicateLines|returnLines|returnLineRounding|payments|visits|noSale|planned|workActivity|orders|openOrders|deliveries|loads|damages|sessions)'/,
          )?.[1] ?? s.sql.slice(0, 80),
      })),
    });
    console.log(JSON.stringify(index.at(-1)));
  }
  writeFileSync(`${OUT}explain-index.json`, JSON.stringify(index, null, 2));
  await stopApi();
  clearInterval(keepAlive);
}

if (process.argv[1]?.endsWith('stats-explain.ts')) {
  await main().catch(async (err) => {
    await stopApi();
    throw err;
  });
}
