/**
 * The figures both the old and the new code can show for October and November 2026
 * (dashboard, sales and payments reports), saved to figures-<label>.json.
 */
import { closeSql, loadFixture, loginApi, save } from './part-d-lib.ts';

const label = process.argv[2]!;
const owner = await loginApi(loadFixture().ownerEmail);
const range = 'from=2026-10-01&to=2026-11-30';
const dash = await owner.get(`/dashboard?period=custom&${range}`);
const out: Record<string, unknown> = {
  dashboard: {
    current: dash.sales.current,
    series: dash.sales.series,
    margin: dash.sales.margin,
  },
};
for (const [name, groupBy] of [
  ['sales', 'day'],
  ['sales', 'product'],
  ['sales', 'client'],
  ['sales', 'seller'],
  ['payments', 'mode'],
  ['stock-movements', 'type'],
] as const) {
  const r = await owner.get(`/reports/${name}?${range}&groupBy=${groupBy}`);
  out[`${name} by ${groupBy}`] = { rows: r.rows, totals: r.totals };
}
save(`figures-${label}.json`, out);
console.log(`figures-${label}.json written`);
await closeSql();
