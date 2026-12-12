/**
 * Local test data: the money and stock of "SVP Octobre 2019.xlsx" (opening stock, loads, BL
 * paid cash, visits, history of January to September) and the company, vendeur and truck
 * objectives, all through the running API, so the real services write ledger, stock, caisse,
 * numbering and audit. Idempotent: fixed Idempotency-Keys; a second run creates nothing.
 *
 *   pnpm --filter @erp/api db:seed:svp            # master data first
 *   pnpm build && apps/api/prisma/seed-svp/api-local.sh   # in another terminal
 *   pnpm --filter @erp/api db:seed:svp:activity [--dry-run]
 *
 * The API must run with the fake clock (api-local.sh): statistics date a sale by its
 * validation, so without it October 2019 would be empty. The script checks this first.
 *
 * With `SVP_TENANT_OWNER_EMAIL` it works in that company: the owner's own password is asked
 * (hidden) unless `SVP_OWNER_PASSWORD` is set.
 * Env: DATABASE_URL (see target-guard.ts), SVP_TARGET, API_URL, SVP_XLSX, SVP_OUT,
 * SEED_OWNER_PASSWORD (the SVP users).
 */
import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Decimal } from 'decimal.js';
import { type Activity, algiers, buildActivity, type TruckDay } from './activity-plan';
import { ApiClient } from './api-client';
import {
  assertNoOther2019Sale,
  assertOldUnchanged,
  confirmTarget,
  existingOwner,
  openDb,
  printSnapshot,
  snapshot,
  type SvpRows,
} from './existing';
import { SVP_OWNER_EMAIL, svpId } from './ids';
import { buildPlan, type Plan, truckTargets } from './plan';
import { loadSvp, type SvpData } from './read-svp';
import { ask, assertFakeClock } from './staging';
import { checkTarget } from './target-guard';

const API_DIR = resolve(__dirname, '../..');
const DEFAULT_XLSX = resolve(API_DIR, '../../../data/SVP Octobre 2019.xlsx');
const DEFAULT_OUT = resolve(API_DIR, '../../../seed-svp/out');
// Functions: the ids change when the seed works in an existing company.
/** The dépôt SVP's stock starts from: the main one, or SVP's own in an existing company. */
const depotId = (): string => svpId('warehouse', 'main');
const caisseUnitId = (): string => svpId('unit', 'caisse');
const CONCURRENCY = 4;
const PERIOD = '2019-10';
const OPENING_AT = algiers('2018-12-31', 12 * 60);
const TARGETS_AT = algiers('2019-10-01', 7 * 60);

/** Company objective: label of the file to family category. */
const COMPANY_FAMILIES: [string, string][] = [
  ['Total SODA', 'SODA'],
  ["Total O'JU", "O'JU"],
  ['Total verre', 'VERRE'],
  ['Total Canette', 'CANETTE'],
  ['SIROP', 'SIROP'],
];

interface Count {
  created: number;
  replayed: number;
}
const counts = new Map<string, Count>();
function count(label: string, replayed: boolean, n = 1): void {
  const c = counts.get(label) ?? { created: 0, replayed: 0 };
  if (replayed) c.replayed += n;
  else c.created += n;
  counts.set(label, c);
}

const lines = (list: { productId: string; qty: number }[]) =>
  list.map((l) => ({ productId: l.productId, unitId: caisseUnitId(), qty: String(l.qty) }));

async function targets(api: ApiClient, token: string, data: SvpData, plan: Plan): Promise<void> {
  const at = TARGETS_AT;
  const values = data.companyObjectives.values;
  if (!data.companyObjectives.caTtc) throw new Error('No company CA objective in the file');
  const cells = [
    {
      company: true,
      metric: 'CA_TTC',
      scope: null,
      value: new Decimal(data.companyObjectives.caTtc).toFixed(2),
    },
    ...COMPANY_FAMILIES.map(([label, family]) => {
      const value = values[label];
      if (value === null || value === undefined) throw new Error(`No objective "${label}"`);
      return {
        company: true,
        metric: 'CAISSES',
        scope: { categoryId: svpId('category', family) },
        value: new Decimal(value).toDecimalPlaces(2).toString(),
      };
    }),
  ];
  const grid = await api.call<{ created: number; updated: number }>(
    'PUT',
    `/targets?period=${PERIOD}`,
    { token, at, body: { cells } },
  );
  count('company objectives', false, grid.data.created + grid.data.updated);
  count('company objectives', true, cells.length - grid.data.created - grid.data.updated);

  const visits = plan.trucks.flatMap((t) => {
    const target = truckTargets(data, t.code).find((x) => x.metric === 'VISITS');
    return t.sellerId && target ? [{ userId: t.sellerId, value: target.value.toString() }] : [];
  });
  const before = await api.call<{ userId: string | null; value: string }[]>(
    'GET',
    `/sales-targets?period=${PERIOD}&metric=VISITS`,
    { token },
  );
  const same = visits.filter((v) =>
    before.data.some((b) => b.userId === v.userId && new Decimal(b.value).equals(v.value)),
  );
  if (same.length < visits.length) {
    await api.call('PUT', '/sales-targets/bulk', {
      token,
      at,
      body: { period: PERIOD, metric: 'VISITS', rows: visits },
    });
  }
  count('vendeur VISITS', false, visits.length - same.length);
  count('vendeur VISITS', true, same.length);

  const vehicles = plan.trucks.flatMap((t) => {
    const target = truckTargets(data, t.code).find((x) => x.metric === 'NB_BL');
    return target
      ? [{ vehicleId: t.id, metric: 'NB_BL', targetValue: target.value.toString() }]
      : [];
  });
  const set = await api.call<{
    targets: { vehicleId: string; metric: string; targetValue: string }[];
  }>('GET', `/vehicle-targets?period=${PERIOD}-01`, { token });
  const kept = vehicles.filter((v) =>
    set.data.targets.some(
      (s) =>
        s.vehicleId === v.vehicleId &&
        s.metric === v.metric &&
        new Decimal(s.targetValue).equals(v.targetValue),
    ),
  );
  if (kept.length < vehicles.length) {
    await api.call('PUT', '/vehicle-targets', {
      token,
      at,
      body: { period: `${PERIOD}-01`, targets: vehicles },
    });
  }
  count('truck NB_BL', false, vehicles.length - kept.length);
  count('truck NB_BL', true, kept.length);
}

async function openingStock(api: ApiClient, token: string, plan: Activity): Promise<void> {
  for (let i = 0; i * 200 < plan.opening.length; i += 1) {
    const batch = plan.opening.slice(i * 200, (i + 1) * 200);
    const { replayed } = await api.call('POST', '/stock/opening', {
      token,
      at: OPENING_AT,
      key: `svp-2019-opening-${i + 1}`,
      body: {
        warehouseId: depotId(),
        lines: batch.map((l) => ({
          productId: l.productId,
          unitId: caisseUnitId(),
          qty: String(l.qty),
          unitCost: l.unitCost,
        })),
      },
    });
    count('opening stock batch', replayed);
  }
}

interface Warning {
  kind: string;
}

/** Sent with a sale or visit of an existing company that checks positions (GEO_CHECK). */
let position: { geo?: { note: string } } = {};

async function truckDay(
  api: ApiClient,
  owner: string,
  seller: string,
  day: TruckDay,
): Promise<void> {
  if (day.load.length > 0) {
    const load = await api.call<{ id: string }>('POST', '/stock-transfers', {
      token: owner,
      at: day.loadAt,
      key: day.loadKey,
      body: {
        type: 'LOAD',
        fromWarehouseId: depotId(),
        toWarehouseId: day.truckId,
        lines: lines(day.load),
      },
    });
    const valid = await api.call<{ warnings: Warning[] }>(
      'POST',
      `/stock-transfers/${load.data.id}/validate`,
      { token: owner, at: day.loadAt, key: `${day.loadKey}-v` },
    );
    if (valid.data.warnings.length > 0) {
      throw new Error(`${day.loadKey}: ${JSON.stringify(valid.data.warnings)}`);
    }
    count('loads', valid.replayed);
  }

  const sales = new Map<string, string>();
  for (const bl of day.bls) {
    const sale = await api.call<{
      sale: { id: string; totalTtc: string };
      warnings: Warning[];
      change: string;
    }>('POST', '/sales/quick', {
      token: seller,
      at: bl.at,
      key: bl.key,
      body: {
        type: 'BL',
        documentDate: day.date,
        clientId: bl.clientId,
        lines: lines(bl.lines),
        paidAmount: bl.total,
        paymentMode: 'ESPECES',
        ...position,
      },
    });
    const { data } = sale;
    if (data.warnings.some((w) => w.kind === 'NEGATIVE_STOCK')) {
      throw new Error(`${bl.key}: negative stock ${JSON.stringify(data.warnings)}`);
    }
    if (data.change !== '0.00' || !new Decimal(data.sale.totalTtc).equals(bl.total)) {
      throw new Error(
        `${bl.key}: total ${data.sale.totalTtc}, paid ${bl.total}, change ${data.change}`,
      );
    }
    for (const w of data.warnings) count(`warning ${w.kind}`, sale.replayed);
    sales.set(bl.key, data.sale.id);
    count('BL', sale.replayed);
  }

  for (const v of day.visits) {
    const { replayed } = await api.call('POST', '/visits', {
      token: seller,
      at: v.at,
      key: v.key,
      body: {
        clientId: v.clientId,
        routeId: v.routeId,
        startedAt: v.at,
        outcome: v.blKey ? 'SALE' : 'NO_SALE',
        reason: v.reason,
        saleId: v.blKey ? sales.get(v.blKey)! : null,
        ...position,
      },
    });
    count('visits', replayed);
  }
}

/** The days of one truck in order, several trucks at a time. */
async function run(
  api: ApiClient,
  owner: string,
  sellers: Map<string, string>,
  label: string,
  days: TruckDay[],
): Promise<void> {
  const byTruck = new Map<string, TruckDay[]>();
  for (const d of days) byTruck.set(d.truckCode, [...(byTruck.get(d.truckCode) ?? []), d]);
  const queue = [...byTruck];
  let failed: unknown;
  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next && !failed; next = queue.shift()) {
      const [code, list] = next;
      const started = Date.now();
      try {
        for (const d of list.sort((a, b) => (a.date < b.date ? -1 : 1))) {
          if (failed) return;
          await truckDay(api, owner, sellers.get(d.sellerId)!, d);
        }
      } catch (err) {
        failed ??= err;
        return;
      }
      const bls = list.reduce((n, d) => n + d.bls.length, 0);
      console.log(
        `${label} ${code}: ${list.length} days, ${bls} BL, ` +
          `${((Date.now() - started) / 1000).toFixed(0)} s`,
      );
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (failed) throw failed instanceof Error ? failed : new Error(JSON.stringify(failed));
}

function report(activity: Activity): string {
  return [
    '# SVP activity: history by canal and month',
    '',
    '| Canal | Month | BL | File | Caisses | File | CA | File CA | Gap |',
    '|---|---|---|---|---|---|---|---|---|',
    ...activity.months.map((m) =>
      [
        '',
        m.canal,
        m.month,
        m.factures,
        m.fileFactures ?? 'none',
        m.caisses,
        m.fileCaisses ?? 'none',
        m.ca,
        m.fileCa ?? 'none',
        m.fileCa === null ? '' : new Decimal(m.ca).minus(m.fileCa).toFixed(2),
        '',
      ]
        .join(' | ')
        .trim(),
    ),
    '',
    '# Special days, gaps and choices',
    '',
    ...activity.notes.map((n) => `* ${n}`),
    '',
  ].join('\n');
}

async function main(): Promise<void> {
  const started = Date.now();
  const target = checkTarget(process.env);
  if (!target.ok) throw new Error(`Refused: ${target.error}`);
  console.log(
    `Target: ${target.target} (db ${target.dbHost}:${target.dbPort}, api ${target.apiUrl})`,
  );

  const prisma = openDb();
  try {
    await confirmTarget(prisma, target);
    // Before the plan is built: it switches the ids and names to "into an existing company".
    const owner = await existingOwner(prisma);

    const data = await loadSvp(process.env['SVP_XLSX'] ?? DEFAULT_XLSX);
    // Ids do not depend on --real-names, so the activity never needs it.
    const plan = buildPlan(data, { realNames: false });
    const activity = buildActivity(data, plan);
    const out = process.env['SVP_OUT'] ?? DEFAULT_OUT;
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'activity.md'), report(activity));
    const history = activity.history.flatMap((h) => h.days);
    for (const [label, days] of [
      ['History', history],
      ['October', activity.october],
    ] as const) {
      console.log(
        `${label} plan: ${days.length} truck days, ` +
          `${days.reduce((n, d) => n + d.bls.length, 0)} BL, ` +
          `${days.reduce((n, d) => n + d.visits.length, 0)} visits`,
      );
    }
    if (process.argv.includes('--dry-run')) return;

    const rows: SvpRows = {
      productIds: plan.products.map((p) => p.id),
      clientIds: plan.clients.map((c) => c.id),
      userIds: plan.users.map((u) => u.id),
      cashAccountId: svpId('cash-account'),
    };
    if (owner) {
      const seeded = await prisma.product.count({ where: { id: { in: rows.productIds } } });
      if (seeded !== rows.productIds.length) {
        throw new Error('Refused: run db:seed:svp (master data) for this company first');
      }
      await assertNoOther2019Sale(prisma, owner.tenantId, rows);
    }

    const api = new ApiClient(target.apiUrl.replace(/\/$/, ''));
    await api.call('GET', '/health');
    const password = process.env['SEED_OWNER_PASSWORD'] ?? 'Demo1234!';
    const token = owner
      ? await api.login(
          owner.email,
          process.env['SVP_OWNER_PASSWORD'] ?? (await ask("Owner's password: ", { hidden: true })),
        )
      : await api.login(SVP_OWNER_EMAIL, password);
    await assertFakeClock(api, token);
    if (owner) {
      const me = await api.call<{ features: string[] }>('GET', '/auth/me', { token });
      if (me.data.features.includes('GEO_CHECK')) position = { geo: { note: 'seed-svp' } };
    }
    const before = owner ? await snapshot(prisma, owner.tenantId, rows) : null;
    if (before) printSnapshot('Before', before);

    const sellers = new Map<string, string>();
    for (const u of plan.users.filter((x) => x.role === 'SELLER')) {
      sellers.set(u.id, await api.login(u.email, password));
    }

    await targets(api, token, data, plan);
    await openingStock(api, token, activity);
    for (const h of activity.history) await run(api, token, sellers, h.month, h.days);
    await run(api, token, sellers, PERIOD, activity.october);

    let created = 0;
    let replayed = 0;
    for (const [label, c] of counts) {
      console.log(`${label}: ${c.created} created, ${c.replayed} existing`);
      created += c.created;
      replayed += c.replayed;
    }
    console.log(
      `SVP activity: ${created} created, ${replayed} existing, ${api.retries.length} retries, ` +
        `${((Date.now() - started) / 1000).toFixed(0)} s`,
    );
    if (before) {
      const after = await snapshot(prisma, owner!.tenantId, rows);
      printSnapshot('After', after);
      assertOldUnchanged(before, after);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
