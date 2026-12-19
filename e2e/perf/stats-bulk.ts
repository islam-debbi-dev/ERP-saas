/**
 * Test 37 part C: the speed data set. Three Distribution tenants made through the API (every
 * user invited and accepting), then one year of activity (2025-12-01 to 2026-11-30) written
 * by stats-bulk.sql as the owner role.
 *
 *   e2e/perf/stack.sh db && e2e/perf/stack.sh migrate && e2e/perf/stack.sh api   (3381)
 *   pnpm --filter erp-e2e test:stats:perf:bulk          (once, on an empty database)
 *
 * P1: 40 trucks, 16 BL per truck and working day (200 320 BL). P2 and P3: 10 trucks.
 * Months are loaded newest first, so a stopped load keeps whole recent months. The load stops
 * when the Mac has less than 1.5 GB free.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Api, invite, patchSettings, PASSWORD, type Company, type Staff } from '../lib/audit.ts';
import { communesOf } from '../../packages/shared/src/communes.ts';
import { API, ARTIFACTS } from '../lib/config.ts';
import { assertThrowawayTarget } from '../lib/fiscal-fixture.ts';
import { call, register } from '../lib/http.ts';
import { freshTotp } from '../lib/totp.ts';

const CONTAINER = 't37-perf-db';
const DBNAME = 'erp_test37_perf';
const OWNER_URL = `postgresql://erp:erp@127.0.0.1:5442/${DBNAME}?schema=public`;
// The load turns the sale_lines lock off in its own transactions: throwaway database only.
assertThrowawayTarget(OWNER_URL, true);
const MIN_FREE_MB = 1536;
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** The first ten real ONS commune codes of a wilaya (an area only covers real communes). */
const communes = (w: number): number[] =>
  communesOf(w)
    .slice(0, 10)
    .map((c) => c.code);
const SQL = readFileSync(new URL('./stats-bulk.sql', import.meta.url), 'utf8');
const OUT = `${ARTIFACTS}test-37/perf/`;
const AUTH = fileURLToPath(new URL('../.auth/', import.meta.url));
const MONTHS = [
  '2026-11',
  '2026-10',
  '2026-09',
  '2026-08',
  '2026-07',
  '2026-06',
  '2026-05',
  '2026-04',
  '2026-03',
  '2026-02',
  '2026-01',
  '2025-12',
].map((m) => `${m}-01`);

interface Spec {
  label: string;
  trucks: number;
  wilayas: number[];
  areas: number[][];
  perDay: number;
  stops: number;
}
const small = Number(process.env['SMALL_PER_DAY'] ?? 6);
const SPECS: Spec[] = [
  {
    label: 'P1',
    trucks: 40,
    wilayas: [28, 5, 34, 19],
    areas: [
      [28, 5],
      [34, 19],
    ],
    perDay: 16,
    stops: 25,
  },
  { label: 'P2', trucks: 10, wilayas: [28, 5], areas: [[28, 5]], perDay: small, stops: 10 },
  { label: 'P3', trucks: 10, wilayas: [28, 5], areas: [[28, 5]], perDay: small, stops: 10 },
];

function psql(vars: Record<string, string | number>, input = SQL): string {
  const flags = Object.entries(vars).flatMap(([k, v]) => ['-v', `${k}=${v}`]);
  return execFileSync(
    'docker',
    [
      'exec',
      '-i',
      CONTAINER,
      'psql',
      '-U',
      'erp',
      '-d',
      DBNAME,
      '-XAt',
      '-v',
      'ON_ERROR_STOP=1',
      ...flags,
      '-f',
      '-',
    ],
    { input, encoding: 'utf8', maxBuffer: 1 << 26 },
  ).trim();
}

/** Free space on the Mac, in MB (OrbStack's disk grows on it). */
function freeMb(): number {
  const line = execFileSync('df', ['-k', '/'], { encoding: 'utf8' }).trim().split('\n').pop()!;
  return Math.floor(Number(line.split(/\s+/)[3]) / 1024);
}

async function adminToken(): Promise<string> {
  const email = `t37-perf-admin-${Date.now().toString(36)}@platform.dz`;
  const out = execFileSync('pnpm', ['--filter', '@erp/api', 'admin:create', '--email', email], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: OWNER_URL, DATABASE_URL_MIGRATE: OWNER_URL },
  });
  const password = /Password \(shown once\):\s+(\S+)/.exec(out)?.[1];
  const secret = /TOTP secret:\s+(\S+)/.exec(out)?.[1];
  if (!password || !secret) throw new Error('admin:create gave no credentials');
  const res = await call<{ accessToken: string }>('/admin/auth/login', {
    method: 'POST',
    body: { email, password, code: await freshTotp(secret) },
  });
  return res.body.accessToken;
}

async function tenant(spec: Spec, admin: string) {
  const tag = `t37perf-${spec.label.toLowerCase()}-${Date.now().toString(36)}`;
  const ownerEmail = `${tag}@audit.local`;
  const session = await register(
    `T37 ${spec.label} ${tag}`,
    `Owner ${spec.label}`,
    ownerEmail,
    PASSWORD,
    'DISTRIBUTEUR',
  );
  await call(`/admin/tenants/${session.tenantId}/subscription`, {
    method: 'PATCH',
    token: admin,
    body: { isFree: true, edition: 'DISTRIBUTION' },
  });
  const owner = new Api(session.token, spec.label);
  await patchSettings(owner, await owner.read('/tenant/settings'), { geoCheckMode: 'OFF' });
  const units = await owner.read<{ id: string; code: string }[]>('/units');
  const unit = (code: string) => units.find((u) => u.code === code)!.id;
  const levels = (await owner.read<{ id: string; position: number }[]>('/price-levels'))
    .sort((a, b) => a.position - b.position)
    .map((l) => l.id);
  const main = (await owner.read<{ id: string; type: string }[]>('/warehouses')).find(
    (w) => w.type === 'MAIN',
  )!.id;
  const company: Company = {
    session,
    tenantId: session.tenantId,
    owner,
    units: Object.fromEntries(units.map((u) => [u.code, u.id])),
    levels,
    mainWarehouseId: main,
  };

  const areaManagers: Staff[] = [];
  for (let a = 0; a < spec.areas.length; a++)
    areaManagers.push(await invite(company, 'AREA_MANAGER'));
  const supervisors: Staff[] = [];
  for (const w of spec.wilayas) {
    const a = spec.areas.findIndex((x) => x.includes(w));
    supervisors.push(await invite(company, 'SUPERVISOR', areaManagers[a]!.id));
  }
  const sellers: Staff[] = [];
  for (let k = 0; k < spec.trucks; k++) {
    sellers.push(await invite(company, 'SELLER', supervisors[k % spec.wilayas.length]!.id));
  }

  const areaZones: string[] = [];
  for (let a = 0; a < spec.areas.length; a++) {
    const z = await owner.post<{ id: string }>('/field-zones', {
      name: `Zone ${a + 1}`,
      kind: 'AREA',
      wilayaCodes: spec.areas[a],
      responsibleUserId: areaManagers[a]!.id,
    });
    areaZones.push(z.id);
  }
  const cityZones: string[] = [];
  for (let c = 0; c < spec.wilayas.length; c++) {
    const w = spec.wilayas[c]!;
    const z = await owner.post<{ id: string }>('/field-zones', {
      name: `Ville ${w}`,
      kind: 'CITY',
      parentZoneId: areaZones[spec.areas.findIndex((x) => x.includes(w))],
      communeCodes: communes(w),
      responsibleUserId: supervisors[c]!.id,
    });
    cityZones.push(z.id);
  }
  for (let k = 0; k < spec.trucks; k++) {
    await owner.post(`/users/${sellers[k]!.id}/zone-assignment`, {
      zoneId: cityZones[k % spec.wilayas.length],
    });
  }

  const depots = [main];
  for (const name of ['Depot Est', 'Depot Ouest']) {
    depots.push((await owner.post<{ id: string }>('/warehouses', { name, type: 'SECONDARY' })).id);
  }
  const types: string[] = [];
  for (const [code, activity] of [
    ['MXT', 'CASH_VAN'],
    ['DD', 'PRESALE'],
    ['LIV', 'DELIVERY'],
  ] as const) {
    types.push(
      (await owner.post<{ id: string }>('/vehicle-types', { code, name: code, activity })).id,
    );
  }
  const trucks: string[] = [];
  for (let k = 0; k < spec.trucks; k++) {
    const t = await owner.post<{ id: string }>('/warehouses', {
      name: `Camion ${String(k + 1).padStart(2, '0')}`,
      type: 'VEHICLE',
      code: `VAN-${String(k + 1).padStart(2, '0')}`,
      assignedUserId: sellers[k]!.id,
      vehicleTypeId: types[k % 3],
      wilayaCode: spec.wilayas[k % spec.wilayas.length],
      ...(k % 10 === 9 ? {} : { capacityKg: 3500 }),
    });
    if (k % 3) await owner.patch(`/warehouses/${t.id}`, { parentWarehouseId: depots[k % 3] });
    trucks.push(t.id);
  }

  for (let i = 1; i <= 6; i++)
    await owner.post('/client-segments', { code: `SEG${i}`, name: `Segment ${i}` });
  for (let i = 1; i <= 8; i++) await owner.post('/sectors', { name: `Secteur ${i}` });
  const brands: string[] = [];
  for (let i = 1; i <= 6; i++)
    brands.push((await owner.post<{ id: string }>('/brands', { name: `Marque ${i}` })).id);
  const categories: string[] = [];
  for (let i = 1; i <= 3; i++) {
    const family = (await owner.post<{ id: string }>('/categories', { name: `Famille ${i}` })).id;
    for (let j = 1; j <= 3; j++) {
      categories.push(
        (
          await owner.post<{ id: string }>('/categories', {
            name: `Sous ${i}.${j}`,
            parentId: family,
          })
        ).id,
      );
    }
  }
  let productId = '';
  for (let i = 1; i <= 120; i++) {
    const priceHt = String(50 + ((i * 37) % 400));
    const p = await owner.post<{ id: string }>('/products', {
      reference: `BP-${String(i).padStart(3, '0')}`,
      designation: `Produit bulk ${i}`,
      baseUnitId: unit('PIECE'),
      tvaRate: i % 8 === 0 ? '9' : '19',
      minStock: '0',
      brandId: brands[i % brands.length],
      categoryId: categories[i % categories.length],
      ...(i % 40 === 0 ? {} : { weightKg: String(((i % 20) + 1) / 4) }),
      units: [
        {
          unitId: unit('PIECE'),
          factorToBase: '1',
          barcode: null,
          isDefaultSale: true,
          isDefaultPurchase: true,
        },
        {
          unitId: unit('CARTON'),
          factorToBase: '12',
          barcode: null,
          isDefaultSale: false,
          isDefaultPurchase: false,
        },
      ],
      prices: levels
        .slice(0, 3)
        .map((priceLevelId) => ({ unitId: unit('PIECE'), priceLevelId, priceHt })),
    });
    if (i === 1) productId = p.id;
  }
  // The small sale timed next to the statistics: its own client and a deep stock.
  await owner.post('/stock/opening', {
    note: 'test 37 perf',
    lines: [{ productId, unitId: unit('PIECE'), qty: '100000', unitCost: '40' }],
  });
  const client = await owner.post<{ id: string }>('/clients', {
    code: 'T37-POS',
    name: 'Client POS',
    type: 'PARTICULIER',
  });

  console.log(
    `${spec.label}: tenant ${session.tenantId}, users invited ${sellers.length + supervisors.length + areaManagers.length}`,
  );
  return {
    label: spec.label,
    tenantId: session.tenantId,
    ownerEmail,
    supervisorEmail: supervisors[0]!.email,
    areaEmail: areaManagers[0]!.email,
    sellerEmail: sellers[0]!.email,
    supervisorId: supervisors[0]!.id,
    sellerId: sellers[0]!.id,
    vehicleId: trucks[0]!,
    saleClientId: client.id,
    saleProductId: productId,
    saleUnitId: unit('PIECE'),
  };
}

async function main(): Promise<void> {
  if (!API.endsWith(':3381')) throw new Error(`API must be the perf API on 3381, not ${API}`);
  if (Number(psql({}, 'SELECT count(*) FROM sales;')) > 0) {
    throw new Error(`${DBNAME} already holds sales: this script loads an empty database`);
  }
  mkdirSync(OUT, { recursive: true });
  mkdirSync(AUTH, { recursive: true });
  const admin = await adminToken();
  const tenants = [];
  for (const spec of SPECS) tenants.push(await tenant(spec, admin));
  writeFileSync(`${AUTH}stats-perf.json`, JSON.stringify({ tenants }, null, 2));

  const log: string[] = [];
  const say = (s: string) => {
    log.push(s);
    console.log(s);
  };
  let stopped = false;
  for (const [i, spec] of SPECS.entries()) {
    const t = tenants[i]!;
    if (stopped) break;
    const list = spec.wilayas.flatMap((w) => communes(w).map((c) => `${w}:${c}`)).join(';');
    say(
      `${spec.label} setup: ${psql({ step: 'setup', tenant: t.tenantId, stops: spec.stops, communes: list })}`,
    );
    for (const [m, month] of MONTHS.entries()) {
      const free = freeMb();
      if (free < MIN_FREE_MB) {
        say(
          `STOP before ${spec.label} ${month}: ${free} MB free on the Mac (floor ${MIN_FREE_MB})`,
        );
        stopped = true;
        break;
      }
      const started = Date.now();
      const out = psql({
        step: 'month',
        tenant: t.tenantId,
        month,
        perday: spec.perDay,
        stops: spec.stops,
        seed: ((i * 12 + m + 1) / 100).toFixed(2),
      });
      const size = psql({}, 'SELECT pg_size_pretty(pg_database_size(current_database()));');
      say(
        `${spec.label} ${month.slice(0, 7)}: ${out} | ${((Date.now() - started) / 1000).toFixed(0)} s | db ${size} | free ${freeMb()} MB`,
      );
    }
  }
  psql({ step: 'finish' });

  const tables = [
    'sales',
    'sale_lines',
    'sale_returns',
    'sale_return_lines',
    'payments',
    'visits',
    'orders',
    'order_lines',
    'stock_transfers',
    'stock_transfer_lines',
    'stock_movements',
    'seller_sessions',
    'clients',
    'routes',
    'route_stops',
    'products',
    'users',
    'vehicle_targets',
    'sales_targets',
  ];
  const counts: Record<string, Record<string, number>> = {};
  for (const t of tenants) {
    counts[t.label] = Object.fromEntries(
      tables.map((name) => [
        name,
        Number(psql({}, `SELECT count(*) FROM ${name} WHERE "tenantId" = '${t.tenantId}';`)),
      ]),
    );
  }
  const size = psql({}, 'SELECT pg_size_pretty(pg_database_size(current_database()));');
  writeFileSync(`${OUT}counts.json`, JSON.stringify({ counts, size, stopped }, null, 2));
  writeFileSync(`${OUT}bulk.log`, `${log.join('\n')}\n`);
  say(`done: db ${size}, free ${freeMb()} MB`);
}

await main();
