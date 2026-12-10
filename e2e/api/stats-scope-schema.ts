/**
 * Test 37 part B, proof for the date findings: feeds the shared zod schema of the stats
 * routes with bad dates and prints what it does (no server, no database).
 *   pnpm exec tsx api/stats-scope-schema.ts
 */
import { writeFileSync } from 'node:fs';
import { distributionStatsQuerySchema as schema } from '../../packages/shared/src/schemas/distribution-stats.ts';

const cases: [string, string][] = [
  ['', ''],
  ['-2026-01-01', '2026-01-02'],
  ['99999-01-01', '99999-01-02'],
  ['0000-01-01', '0000-01-02'],
  ['2026-13-01', '2026-13-02'],
  ['2026-02-31', '2026-03-01'],
  ['2026-11-00', '2026-11-05'],
  ['yesterday', 'today'],
];
const out: string[] = [];
for (const [from, to] of cases) {
  try {
    const r = schema.safeParse({ from, to });
    out.push(
      `${JSON.stringify([from, to])} -> ${r.success ? 'ACCEPTED' : `refused ${JSON.stringify(r.error.issues.map((i) => i.message))}`}`,
    );
  } catch (e) {
    out.push(
      `${JSON.stringify([from, to])} -> THROWS ${(e as Error).message} at ${((e as Error).stack ?? '').split('\n')[1]?.trim()}`,
    );
  }
}
console.log(out.join('\n'));
writeFileSync(
  new URL('../artifacts/test-37/part-b/schema-dates.txt', import.meta.url),
  out.join('\n') + '\n',
);
