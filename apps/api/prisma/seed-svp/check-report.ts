/**
 * The markdown of e2e/REPORT-SVP.md. No name from the workbook: trucks are route codes,
 * routing labels are places, and the PA / P-H text is redacted (or left out).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { communeByCode } from '@erp/shared/communes';
import { Decimal } from 'decimal.js';
import { type Checks } from './check-rows';
import { formatOf, type Plan, PRICE_LEVELS } from './plan';
import { type SvpData } from './read-svp';

interface Input {
  checks: Checks;
  data: SvpData;
  plan: Plan;
  /** Folder outside the repo; holds `redact.txt`, one name per line. */
  out: string;
  /** The month `/me/objectives` answers without the fake clock. */
  phonePeriod: string;
  /** Which company the figures were read from. */
  company: string;
}

const table = (head: string[], rows: (string | number)[][]): string[] => [
  `| ${head.join(' | ')} |`,
  `|${head.map(() => '---').join('|')}|`,
  ...rows.map((r) => `| ${r.join(' | ')} |`),
];

const APP_BUGS = [
  '## App bugs',
  '',
  '1. **Planned visits are not attributed to the post.** Screens: Objectifs of the owner ' +
    '(`GET /stats/objectives?period=2019-10&scope=company`) and of the chef de zone, and the ' +
    'chef de zone home (`GET /stats/home`). Expected: one row per post, with its planned ' +
    'visits. Shown: the post rows have 0 planned visits (so no coverage), and every truck with ' +
    'a route is listed a second time beside them with 0 BL, 0 caisses, 0 visits done and only ' +
    'its planned visits. The superviseur screens are right. Suspected cause: ' +
    '`apps/api/src/distribution-stats/registry.ts`, measure source `planned` (about line 417) ' +
    'selects `NULL::uuid AS "fSupZone"` and `"fAreaZone"`, so in `carrierRowSpecs` ' +
    '(`objectives-stats.service.ts`) those rows have no post and become truck rows.',
  '',
  '### Observations (the app follows its own definition)',
  '',
  "* Univers clients of a team is the clients in the communes of its post's zones. In this " +
    "seed the Horeca trucks (post M'Sila sud / Gros) sell in communes of M'Sila ville, so " +
    'the sud superviseur shows more active clients than univers (activation above 100 %).',
  '* `/me/objectives` ignores `period` and answers the current month only.',
  '',
];

/** Which price lists give each route's CA to the centime, route-day by route-day. */
function priceProof(data: SvpData): (string | number)[][] {
  const column = new Map(data.products.map((p) => [p.column, p.key]));
  const familyOfKey = (key: string): string => {
    if (key.startsWith('LIMON')) return 'LIMON';
    if (key.startsWith('OJU_PET')) return 'OJU';
    const family = formatOf(key).family;
    return family === "O'JU" ? 'OJU' : family;
  };
  const rows: (string | number)[][] = [];
  for (const route of data.routes) {
    const days = route.days.filter((d) => d.totalCaisses > 0);
    if (days.length === 0) continue;
    const gaps = data.priceLists.map((list) => {
      let cells = 0;
      let off = 0;
      for (const day of days) {
        const sums = new Map<string, Decimal>();
        for (const [c, qty] of Object.entries(day.caisses)) {
          const key = column.get(c)!;
          const family = familyOfKey(key);
          const value = new Decimal(list.prices[key] ?? 0).times(qty);
          sums.set(family, value.plus(sums.get(family) ?? 0));
        }
        for (const [family, value] of sums) {
          cells += 1;
          if (
            value
              .minus(day.ca[family] ?? 0)
              .abs()
              .gt('0.01')
          )
            off += 1;
        }
      }
      return { canal: list.canal, cells, off };
    });
    const match = gaps.filter((g) => g.off === 0).map((g) => g.canal);
    rows.push([
      route.code,
      match.join(', ') || 'none',
      gaps[0]?.cells ?? 0,
      gaps.map((g) => `${g.canal} ${g.off}`).join(', '),
    ]);
  }
  return rows;
}

const columnNumber = (letters: string): number =>
  [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);

/** `AJ184 AK184 AL184` as `AJ184:AL184`: neighbours on one row, in the order given. */
function ranges(cells: string[]): string {
  const out: { from: string; to: string }[] = [];
  const split = (cell: string) => /^([A-Z]+)(\d+)$/.exec(cell);
  for (const cell of cells) {
    const last = out.at(-1);
    const a = last ? split(last.to) : null;
    const b = split(cell);
    if (last && a && b && a[2] === b[2] && columnNumber(b[1]!) === columnNumber(a[1]!) + 1) {
      last.to = cell;
    } else {
      out.push({ from: cell, to: cell });
    }
  }
  return out.map((r) => (r.from === r.to ? r.from : `${r.from}:${r.to}`)).join(' ');
}

function redacted(data: SvpData, out: string, lines: string[]): string[] | null {
  const file = join(out, 'redact.txt');
  if (!existsSync(file)) return null;
  const names = [
    ...readFileSync(file, 'utf8').split('\n'),
    ...data.routes.flatMap((r) => [r.vendeur, r.aide]),
    ...data.routing.flatMap((r) => [r.vendeur, r.aide]),
    ...data.univers.flatMap((u) => u.clients),
    ...data.grosClients.map((c) => c.client),
    ...data.grosSales.map((s) => s.client),
  ]
    .map((n) => (n ?? '').trim())
    .filter((n) => n.length > 3)
    // Longest first, so a full name goes before one of its words.
    .sort((a, b) => b.length - a.length);
  const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const any = new RegExp(
    `(?<![\\p{L}])(?<!sidi )(${names.map(escape).join('|')})(?![\\p{L}])`,
    'giu',
  );
  // The file's long dashes and arrows become plain characters.
  return lines.map((l) => l.replace(any, '[nom]').replace(/[\u2013\u2014]/g, '-'));
}

export function buildReport(input: Input): string {
  const { checks, data, plan, out, phonePeriod, company } = input;
  const issues = new Map<string, string[]>();
  for (const i of data.issues) {
    const key = `${i.sheet}|${i.kind}`;
    issues.set(key, [...(issues.get(key) ?? []), i.cell]);
  }
  const notes = new Map<string, number>();
  for (const r of checks.rows.filter((x) => x.note)) {
    const key = `${r.status}|${r.note}`;
    notes.set(key, (notes.get(key) ?? 0) + 1);
  }
  const trucksOfLabel = (label: string): string =>
    data.routing
      .filter((r) => Object.values(r.secteurs).includes(label))
      .map((r) => r.code)
      .join(', ');
  const free = (lines: string[]): string[] => {
    const safe = redacted(data, out, lines);
    return safe
      ? ['```', ...safe, '```']
      : ['Left out: no `redact.txt` in the output folder to remove the names with.'];
  };

  return [
    '# SVP Octobre 2019: local test data against the file',
    '',
    `**${checks.rows.length} figures: ${checks.count('OK')} OK, ` +
      `${checks.count('KO-explained')} KO-explained, ${checks.count('KO-app-bug')} ` +
      `KO-app-bug, ${checks.count('KO')} unexplained.**`,
    '',
    `${company}. Written by \`pnpm --filter @erp/api ` +
      'db:seed:svp:checks` (read only). Stock and ledgers are checked with ' +
      '`pnpm --filter @erp/api reconcile`.',
    '',
    ...APP_BUGS,
    '## Why figures differ',
    '',
    ...table(
      ['Status', 'Rows', 'Reason'],
      [...notes].map(([key, n]) => {
        const [status, note] = key.split('|') as [string, string];
        return [status, n, note];
      }),
    ),
    '',
    '## Checks',
    '',
    ...table(
      ['Section', 'Figure', 'File', 'App', 'Result'],
      checks.rows.map((r) => [r.section, r.figure, r.file, r.app, r.status]),
    ),
    '',
    'Classements: not on main (no endpoint and no page), nothing to compare.',
    '',
    `On a phone, \`/me/objectives\` shows the current month (${phonePeriod} on the day of this ` +
      'run), by design: October is reachable only with the fake clock.',
    '',
    '## Routing secteurs to communes',
    '',
    ...table(
      ['Label in the file', 'Sector', 'Commune', 'Wilaya', 'Confidence', 'Trucks'],
      plan.labels.map(({ label, place }) => [
        label,
        place.sector,
        `${communeByCode(place.communeCode)!.fr} (${place.communeCode})`,
        communeByCode(place.communeCode)!.wilayaCode,
        place.sure ? 'sure' : 'guessed',
        trucksOfLabel(label),
      ]),
    ),
    '',
    "Gros and demi-gros clients have no secteur in the file: commune M'Sila (guessed).",
    '',
    '## Price list per canal',
    '',
    'Each route-day and family: sum of caisses x list price against the CA of the file. ' +
      '"Off" is the number of route-day x family figures a list does not reproduce.',
    '',
    ...table(['Route', 'Lists with 0 off', 'Figures', 'Off per list'], priceProof(data)),
    '',
    'Horeca has no list of its own: only Détail reproduces its CA. Exclusif had no sale and ' +
      `uses Détail. Levels: ${PRICE_LEVELS.map((l) => `${l.position} ${l.name}`).join(', ')}.`,
    '',
    '## Cells with errors, gaps or swaps in the file',
    '',
    'EMPTY is listed only where a figure is expected. SWAPPED rows had volume and factures in ' +
      "each other's column and are read the right way round.",
    '',
    ...table(
      ['Sheet', 'Kind', 'Cells', 'List'],
      [...issues].map(([key, cells]) => {
        const [sheet, kind] = key.split('|') as [string, string];
        const name = { REF: '#REF!', DIV0: '#DIV/0!' }[kind] ?? kind;
        return [sheet, name, cells.length, ranges(cells)];
      }),
    ),
    '',
    '## Prix: "retenu" per format (no model, kept here)',
    '',
    'Retenu = canal price minus Super-gros price, DA per caisse.',
    '',
    ...table(
      ['Format', ...data.retenu.map((r) => r.label)],
      Object.keys(data.retenu[0]?.values ?? {}).map((key) => [
        formatOf(key).name,
        ...data.retenu.map((r) => r.values[key] ?? ''),
      ]),
    ),
    '',
    "## PA (plan d'action, no model)",
    '',
    ...free(data.pa),
    '',
    '## P-H (planning hebdomadaire, no model)',
    '',
    ...free(data.ph),
    '',
    '## Not imported, and why',
    '',
    '* History August: not in the file for any canal. September: only GROS is in it.',
    '* Demi-gros history: unusable in the file (months with 0 factures, or 2 for 4 invoices).',
    '* `Detail mixte 6`: no sales, #REF! cells.',
    '* Q4 Y-1: an average of last year, not a month: not seeded.',
    '* GROS per client: `Suivi Gros` covers 7 850 of the 11 580 caisses of `Ventes`. `Ventes` ' +
      'wins; the gap is spread over the 13 active clients.',
    '* EXC 01 and HO 03: no vendeur in the file, so no user and no driver (EXC 01 has routes, ' +
      'no client).',
    '* `Atte`, `Consolidé wilaya` and the per-route copy sheets: used for checks only.',
    '* Visits of January to September: not seeded.',
    '* Stock cards and ledger rows show the day of the run: their `createdAt` is set by the ' +
      'database. Documents, payments and statistics are dated 2019 (fake clock, local only).',
    '',
    '## Decisions',
    '',
    '* Two CITY posts inside the AREA M\'Sila: "M\'Sila ville" (D-M, Exclusif, Self-service) ' +
      'and "M\'Sila sud / Gros" (Horeca, Demi-gros, Gros). A test choice.',
    '* Every BL is paid cash in full: client balances stay 0.',
    '* Cost price is not in the file: the opening CUMP is 85 % of the Super-gros price.',
    '* Posts, truck drivers and seller zones start on 2019-01-01, so history shows per post.',
    '* Communes use the official codes: Bou Saâda and its neighbours are wilaya 68, so ' +
      "by-commune statistics show them there while the file counts them in M'Sila.",
    '* Price level positions: ' +
      PRICE_LEVELS.map((l) => `${l.position} ${l.name}`).join(', ') +
      ' (Horeca and Exclusif sell at Détail).',
    '* The fake clock is a preload of the local API only; it is not in the app or the image.',
    '',
    '## Note on the name search',
    '',
    "The task's search for two words of the file still finds one official commune of Souk Ahras " +
      'in the two `communes.data.json` files. It was there before and is not from the workbook.',
    '',
  ].join('\n');
}
