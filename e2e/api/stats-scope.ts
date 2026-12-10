/**
 * Test 37, part B: scope, isolation and security of the distribution statistics.
 *
 *   API=http://localhost:3371 DB=postgresql://erp:erp@127.0.0.1:5441/erp_test37 pnpm test:stats:scope
 *
 * Needs the fixture of `pnpm test:stats:seed` (e2e/.auth/stats-fixture.json). Reads tenants A,
 * B, E and D only. Every write (hostile bodies, cache headers of writes) goes to a company of
 * its own, named `T37B-...`, created through the API. Writes aimed at tenant B from tenant A
 * are expected to be refused, and the database is read to prove nothing changed.
 * `T37B_ONLY=iso,scope,gate,hostile,headers` runs some areas only.
 * Expected sets of ids come from SQL written here, never from the service under test.
 * Proofs: e2e/artifacts/test-37/part-b/.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adminToken, Api, PASSWORD, uniq } from '../lib/audit.ts';
import { ARTIFACTS } from '../lib/config.ts';
import { closeDb, query } from '../lib/db.ts';
import { area, assert, check, record, summary, writeSummary } from '../lib/harness.ts';
import { type ApiResponse, call, request, register } from '../lib/http.ts';
import { assertT37Db, loadStatsFixture, type StatsTenant } from '../lib/stats-fixture.ts';

assertT37Db();
const only = (process.env['T37B_ONLY'] ?? '').split(',').filter(Boolean);
const on = (name: string): boolean => only.length === 0 || only.includes(name);
const OUT = `${ARTIFACTS}test-37/part-b/`;
mkdirSync(OUT, { recursive: true });
process.env['AUDIT_RUN'] = 'test-37/part-b';

const F = loadStatsFixture();
const A: StatsTenant = F.a;
const B: StatsTenant = F.b;
const Q = 'from=2026-11-01&to=2026-11-30';
const SLOW_MS = 600;

// ---------------------------------------------------------------- helpers

type Res = ApiResponse<unknown>;
interface Cell {
  measure: string;
  value: string | null;
}
const timings: { path: string; ms: number; status: number; who: string }[] = [];
const proofs: Record<string, unknown> = {};

async function get(token: string | null, path: string, who = 'user'): Promise<Res> {
  const t0 = Date.now();
  const r = await request(path, { token });
  timings.push({ path: path.slice(0, 160), ms: Date.now() - t0, status: r.status, who });
  return r;
}
const brief = (r: Res): string => `HTTP ${r.status} ${r.raw.slice(0, 200)}`;
const codeOf = (r: Res): string | undefined => (r.body as { code?: string } | null)?.code;
const is4xx = (r: Res): boolean => r.status >= 400 && r.status < 500;
const tokenOf = (t: StatsTenant, u: string): string => t.users[u]!.token;
const sorted = (xs: (string | null | undefined)[]): string[] =>
  [...new Set(xs.filter((x): x is string => !!x))].sort();

function sameSet(actual: string[], expected: string[], what: string): void {
  const a = sorted(actual);
  const e = sorted(expected);
  const extra = a.filter((x) => !e.includes(x));
  const missing = e.filter((x) => !a.includes(x));
  assert(
    extra.length === 0 && missing.length === 0,
    `${what}: ${extra.length} extra ${JSON.stringify(extra)}, ${missing.length} missing ${JSON.stringify(missing)}`,
  );
}
function subset(actual: string[], allowed: string[], what: string): void {
  const extra = sorted(actual).filter((x) => !allowed.includes(x));
  assert(extra.length === 0, `${what}: ${extra.length} not allowed ${JSON.stringify(extra)}`);
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
function uuidsIn(x: unknown, into: Set<string> = new Set()): Set<string> {
  if (typeof x === 'string') {
    for (const m of x.match(UUID) ?? []) into.add(m);
  } else if (Array.isArray(x)) x.forEach((v) => uuidsIn(v, into));
  else if (x && typeof x === 'object') Object.values(x).forEach((v) => uuidsIn(v, into));
  return into;
}
/** Every id of company B and its tenant id: none may ever appear in an answer to A. */
const B_IDS = uuidsIn(B);
const B_AMOUNTS = ['104720.00', '12345.67'];
const bLeak = (raw: string): string[] => [
  ...[...B_IDS].filter((id) => raw.includes(id)),
  ...B_AMOUNTS.filter((a) => raw.includes(a)),
];

const cellsOf = (x: unknown): Cell[] => {
  const o = x as { cells?: Cell[] } | Cell[] | null;
  return Array.isArray(o) ? o : (o?.cells ?? []);
};
const val = (cells: Cell[], m: string): string | null =>
  cells.find((c) => c.measure === m)?.value ?? null;
const tilesOf = (r: Res): Cell[] => (r.body as { tiles: Cell[] }).tiles;
const totalsOf = (r: Res): Cell[] => (r.body as { totals: Cell[] }).totals;
interface BvRow {
  vehicle: { id: string; code: string; depot: { id: string } | null } | null;
  cells: Cell[];
  link?: string | null;
}
const rowsOf = (r: Res): BvRow[] => (r.body as { rows: BvRow[] }).rows;
const money = (v: string | null): number => (v === null ? 0 : Number(v));

// ---------------------------------------------------------------- SQL truth

const tenantA = A.tenantId;
async function allTrucks(): Promise<
  { id: string; code: string; parent: string | null; driver: string | null }[]
> {
  return query(
    `SELECT id, code, "parentWarehouseId" AS parent, "assignedUserId" AS driver FROM warehouses
      WHERE "tenantId"=$1 AND type='VEHICLE' AND "deletedAt" IS NULL`,
    [tenantA],
  );
}
/** Trucks and dépôts a non-lead office user may see, from user_warehouse_access. */
async function officeReach(
  userId: string,
  viewAll: boolean,
): Promise<{ trucks: string[]; depots: string[] }> {
  const trucks = await allTrucks();
  if (viewAll) {
    const depots = await query<{ id: string }>(
      `SELECT id FROM warehouses WHERE "tenantId"=$1 AND type<>'VEHICLE' AND "deletedAt" IS NULL`,
      [tenantA],
    );
    return { trucks: trucks.map((t) => t.id), depots: depots.map((d) => d.id) };
  }
  const rows = await query<{ warehouseId: string }>(
    `SELECT "warehouseId" FROM user_warehouse_access WHERE "tenantId"=$1 AND "userId"=$2`,
    [tenantA, userId],
  );
  const depots = rows.map((r) => r.warehouseId);
  return {
    depots,
    trucks: trucks
      .filter((t) => (t.parent && depots.includes(t.parent)) || t.driver === userId)
      .map((t) => t.id),
  };
}
async function teamTrucks(leadId: string): Promise<string[]> {
  const team = await query<{ id: string }>(
    `WITH RECURSIVE team AS (
       SELECT id FROM users WHERE id=$1 AND "tenantId"=$2
       UNION SELECT u.id FROM users u JOIN team t ON u."managerId"=t.id WHERE u."tenantId"=$2)
     SELECT id FROM team`,
    [leadId, tenantA],
  );
  const ids = team.map((t) => t.id);
  return (await allTrucks()).filter((t) => t.driver && ids.includes(t.driver)).map((t) => t.id);
}
/** Ids of the counted-sale documents of a truck set in November 2026 (Algiers days). */
async function salesOf(warehouses: string[]): Promise<string[]> {
  return (await salesFacts(warehouses)).ids;
}
/** Counted sales (validated, not a facture grouping BLs) of some warehouses, and the CA TTC net of avoirs. */
async function salesFacts(warehouses: string[]): Promise<{ ids: string[]; ca: number }> {
  const rows = await query<{ id: string; total: string }>(
    `SELECT id, "totalTtc" total FROM sales s WHERE s."tenantId"=$1 AND s.status='VALIDATED' AND s."warehouseId" = ANY($2::uuid[])
        AND NOT EXISTS (SELECT 1 FROM sales c WHERE c."invoiceId" = s.id)
        AND (s."validatedAt" AT TIME ZONE 'Africa/Algiers')::date BETWEEN '2026-11-01' AND '2026-11-30'`,
    [tenantA, warehouses],
  );
  const ret = await query<{ total: string }>(
    `SELECT r."totalTtc" total FROM sale_returns r JOIN sales s ON s.id = r."saleId"
      WHERE r."tenantId"=$1 AND s.status='VALIDATED' AND s."warehouseId" = ANY($2::uuid[])
        AND NOT EXISTS (SELECT 1 FROM sales c WHERE c."invoiceId" = s.id)
        AND (r."createdAt" AT TIME ZONE 'Africa/Algiers')::date BETWEEN '2026-11-01' AND '2026-11-30'`,
    [tenantA, warehouses],
  );
  const ca =
    rows.reduce((t, r) => t + Number(r.total), 0) - ret.reduce((t, r) => t + Number(r.total), 0);
  return { ids: rows.map((r) => r.id), ca };
}
async function listIds(
  token: string,
  link: string,
): Promise<{ ids: string[]; status: number; n: number }> {
  const url = link.replace(/^\/ventes/, '/sales');
  const ids: string[] = [];
  let cursor: string | null = null;
  let status = 200;
  for (let i = 0; i < 20; i += 1) {
    const r: Res = await get(token, `${url}&limit=100${cursor ? `&cursor=${cursor}` : ''}`);
    status = r.status;
    if (r.status !== 200) break;
    const b = r.body as { items: { id: string; type: string }[]; nextCursor: string | null };
    ids.push(...b.items.map((x) => x.id));
    if (!b.nextCursor) break;
    cursor = b.nextCursor;
  }
  return { ids, status, n: ids.length };
}

// ---------------------------------------------------------------- an own company for the writes

interface Own {
  tenantId: string;
  api: Api;
  truck: string;
  main: string;
}
async function ownTenant(): Promise<Own> {
  const tag = uniq('t37b');
  const session = await register(
    `T37B-${tag}`,
    'Owner T37B',
    `${tag}@audit.local`,
    PASSWORD,
    'DISTRIBUTEUR',
  );
  await call(`/admin/tenants/${session.tenantId}/subscription`, {
    method: 'PATCH',
    token: await adminToken(),
    body: { isFree: true, edition: 'DISTRIBUTION' },
  });
  const api = new Api(session.token, 'owner(T37B)');
  const wh = await api.read<{ id: string; type: string }[]>('/warehouses');
  const main = wh.find((w) => w.type === 'MAIN')!.id;
  const type = await api.ok<{ id: string }>('POST', '/vehicle-types', {
    code: 'MXT',
    name: 'MXT',
    activity: 'CASH_VAN',
  });
  const truck = await api.ok<{ id: string }>('POST', '/warehouses', {
    name: 'T37B-V1',
    code: 'T37B-V1',
    type: 'VEHICLE',
    vehicleTypeId: type.id,
    wilayaCode: 5,
  });
  await api.ok('PATCH', `/warehouses/${truck.id}`, { parentWarehouseId: main });
  return { tenantId: session.tenantId, api, truck: truck.id, main };
}

// ---------------------------------------------------------------- the routes

interface Route {
  name: string;
  path: (extra: string) => string;
}
const sep = (p: string): string => (p.includes('?') ? '&' : '?');
const ROUTES: Route[] = [
  { name: 'overview', path: (e) => `/stats/distribution/overview?${Q}${e}` },
  { name: 'by-vehicle', path: (e) => `/stats/distribution/by-vehicle?${Q}${e}` },
  {
    name: 'by-dimension(client)',
    path: (e) => `/stats/distribution/by-dimension?${Q}&dimension=client${e}`,
  },
  {
    name: 'by-dimension(depot)',
    path: (e) => `/stats/distribution/by-dimension?${Q}&dimension=depot${e}`,
  },
  {
    name: 'by-dimension(product)',
    path: (e) => `/stats/distribution/by-dimension?${Q}&dimension=product${e}`,
  },
  { name: 'timeline', path: (e) => `/stats/distribution/timeline?${Q}&measure=caTtc${e}` },
  { name: 'visits', path: (e) => `/stats/distribution/visits?${Q}${e}` },
  { name: 'dispersion', path: (e) => `/stats/distribution/dispersion?${Q}${e}` },
  { name: 'lost-clients', path: (e) => `/stats/distribution/lost-clients?${Q}${e}` },
  { name: 'export.xlsx', path: (e) => `/stats/distribution/export.xlsx?view=overview&${Q}${e}` },
];
const ids = (m: Record<string, string>): string => Object.values(m).join(',');
const bUsers = Object.values(B.users).map((u) => u.id);
const FOREIGN: Record<string, string> = {
  warehouseIds: [...Object.values(B.depots), ...Object.values(B.trucks)].join(','),
  vehicleIds: ids(B.trucks),
  vehicleTypeIds: ids(B.types),
  brandIds: ids(B.brands),
  categoryIds: ids(B.categories),
  productIds: ids(B.products),
  segmentIds: ids(B.segments),
  sectorIds: ids(B.sectors),
  clientIds: ids(B.clients),
  routeIds: ids(B.routes),
  zoneIds: ids(B.zones),
  memberIds: bUsers.join(','),
  supervisorIds: bUsers.join(','),
  areaManagerIds: bUsers.join(','),
};
const OWN_OF: Record<string, string> = {
  warehouseIds: A.depots['BAT']!,
  vehicleIds: A.trucks['VAN-01']!,
  vehicleTypeIds: A.types['MXT']!,
  brandIds: A.brands['ALPHA']!,
  categoryIds: A.categories['Boissons']!,
  productIds: A.products['T37-P1']!,
  segmentIds: A.segments['DET']!,
  clientIds: A.clients['K1']!,
};

// ================================================================ 1. isolation

async function isolation(): Promise<void> {
  area('1 isolation: tenant A with the ids of tenant B');
  const owner = tokenOf(A, 'owner');
  const base = await get(owner, ROUTES[0]!.path(''), 'owner');
  const baseCa = money(val(tilesOf(base), 'caTtc'));
  proofs['baseA'] = { caTtc: baseCa };

  for (const route of ROUTES) {
    for (const [param, value] of Object.entries(FOREIGN)) {
      if (!value) continue;
      await check(`${route.name} ${param}=<B ids>: no row, no id, no amount of B`, async () => {
        const r = await get(owner, route.path(`&${param}=${value}`), 'owner');
        assert(r.status < 500, `server error: ${brief(r)}`);
        assert(r.status === 200 || is4xx(r), `unexpected ${brief(r)}`);
        const leak = r.headers.get('content-type')?.includes('json') ? bLeak(r.raw) : [];
        assert(
          leak.length === 0,
          `B data in the answer: ${JSON.stringify(leak)} in ${r.raw.slice(0, 300)}`,
        );
        if (r.status === 200 && route.name === 'overview') {
          const ca = money(val(tilesOf(r), 'caTtc'));
          assert(
            ca <= baseCa,
            `total with B ids (${ca}) above the unfiltered total of A (${baseCa})`,
          );
          assert(ca === 0, `B ids as a filter must match nothing in A: caTtc ${ca}`);
        }
      });
    }
  }

  // A id + B ids must give exactly the answer of the A id alone (a leak inside a sum shows).
  for (const [param, mine] of Object.entries(OWN_OF)) {
    await check(`overview + by-vehicle ${param}: A id plus B ids = A id alone`, async () => {
      for (const route of [ROUTES[0]!, ROUTES[1]!]) {
        const alone = await get(owner, route.path(`&${param}=${mine}`), 'owner');
        const mixed = await get(owner, route.path(`&${param}=${mine},${FOREIGN[param]}`), 'owner');
        assert(
          alone.status === mixed.status,
          `${route.name}: ${alone.status} alone, ${mixed.status} mixed: ${mixed.raw.slice(0, 200)}`,
        );
        if (alone.status === 200) {
          const flat = (c: Cell[]): string => JSON.stringify(c.map((x) => [x.measure, x.value]));
          const a = flat(route.name === 'overview' ? tilesOf(alone) : totalsOf(alone));
          const m = flat(route.name === 'overview' ? tilesOf(mixed) : totalsOf(mixed));
          assert(
            a === m,
            `${route.name}: totals differ with B ids: ${a.slice(0, 160)} vs ${m.slice(0, 160)}`,
          );
        }
      }
    });
  }

  await check(
    'vehicle-day and vehicles/:id/months with a truck of B: 4xx, nothing of B',
    async () => {
      for (const code of Object.keys(B.trucks)) {
        const id = B.trucks[code]!;
        for (const p of [
          `/stats/distribution/vehicle-day?vehicleId=${id}&date=2026-11-10`,
          `/stats/distribution/vehicles/${id}/months`,
          `/stats/distribution/vehicles/${id}/months?to=2026-11-01`,
        ]) {
          const r = await get(owner, p, 'owner');
          assert(is4xx(r) && r.status !== 401, `${p}: expected 404, got ${brief(r)}`);
          assert(bLeak(r.raw).length === 0, `${p}: B data in ${r.raw.slice(0, 200)}`);
        }
      }
    },
  );

  await check(
    'vehicle-targets GET: no truck of B; PUT / copy-previous with a truck of B refuse and write nothing',
    async () => {
      const r = await get(owner, '/vehicle-targets?period=2026-11-01', 'owner');
      assert(r.status === 200 && bLeak(r.raw).length === 0, `GET leaks: ${brief(r)}`);
      const before = await query<{ n: string }>(
        `SELECT count(*) n FROM vehicle_targets WHERE "tenantId"=$1`,
        [B.tenantId],
      );
      const w = await request('/vehicle-targets', {
        method: 'PUT',
        token: owner,
        body: {
          period: '2026-11-01',
          targets: [{ vehicleId: B.trucks['VAN-01'], metric: 'CA_TTC', targetValue: '1' }],
        },
      });
      assert(is4xx(w) && w.status !== 401, `PUT with a B truck: expected 4xx, got ${brief(w)}`);
      const after = await query<{ n: string }>(
        `SELECT count(*) n FROM vehicle_targets WHERE "tenantId"=$1`,
        [B.tenantId],
      );
      assert(before[0]!.n === after[0]!.n, `rows of B changed: ${before[0]!.n} -> ${after[0]!.n}`);
      const strayA = await query<{ n: string }>(
        `SELECT count(*) n FROM vehicle_targets WHERE "tenantId"=$1 AND "vehicleId"=$2`,
        [A.tenantId, B.trucks['VAN-01']],
      );
      assert(strayA[0]!.n === '0', 'a target of A now points to a truck of B');
    },
  );

  await check(
    'client-segments: PATCH / archive of a segment of B is refused and B is unchanged',
    async () => {
      const seg = B.segments['DET']!;
      const before = await query(
        `SELECT name, code, "deletedAt" FROM client_segments WHERE id=$1`,
        [seg],
      );
      const p = await request(`/client-segments/${seg}`, {
        method: 'PATCH',
        token: owner,
        body: { name: 'HIJACK' },
      });
      const a = await request(`/client-segments/${seg}/archive`, {
        method: 'POST',
        token: owner,
        body: {},
      });
      for (const r of [p, a]) assert(is4xx(r) && r.status !== 401, `expected 404, got ${brief(r)}`);
      const after = await query(`SELECT name, code, "deletedAt" FROM client_segments WHERE id=$1`, [
        seg,
      ]);
      assert(
        JSON.stringify(before) === JSON.stringify(after),
        `segment of B changed: ${JSON.stringify(after)}`,
      );
      const list = await get(owner, '/client-segments?archived=true', 'owner');
      assert(bLeak(list.raw).length === 0, 'GET /client-segments lists a segment of B');
    },
  );

  const sellerB = B.users['seller1']!.id;
  const zoneB = Object.values(B.zones)[0];
  const subjects: [string, string][] = [
    [
      'kpi scope=member id=<B seller>',
      `/stats/kpi/caTtc?period=2026-11&scope=member&id=${sellerB}`,
    ],
    ['kpi scope=team id=<B seller>', `/stats/kpi/caTtc?period=2026-11&scope=team&id=${sellerB}`],
    [
      'kpi scope=area id=<B owner>',
      `/stats/kpi/nbBl?period=2026-11&scope=area&id=${B.users['owner']!.id}`,
    ],
    [
      'objectives scope=member id=<B seller>',
      `/stats/objectives?period=2026-11&scope=member&id=${sellerB}`,
    ],
    [
      'objectives scope=team id=<B seller>',
      `/stats/objectives?period=2026-11&scope=team&id=${sellerB}`,
    ],
    ['members/<B seller>', `/stats/members/${sellerB}?period=2026-11`],
    ['members/<B owner>', `/stats/members/${B.users['owner']!.id}?period=2026-11`],
    ['home (A owner)', `/stats/home?period=2026-11`],
    ['targets teamOf=<B seller>', `/targets?period=2026-11&teamOf=${sellerB}`],
    ...(zoneB
      ? ([
          ['kpi scope=area id=<B zone>', `/stats/kpi/caTtc?period=2026-11&scope=area&id=${zoneB}`],
        ] as [string, string][])
      : []),
  ];
  for (const [name, path] of subjects) {
    await check(`${name}: 4xx or empty, no id or amount of B`, async () => {
      const r = await get(owner, path, 'owner');
      assert(r.status < 500, `server error: ${brief(r)}`);
      const leak = bLeak(r.raw).filter((x) => !(name.startsWith('home') && false));
      assert(leak.length === 0, `B data: ${JSON.stringify(leak)} in ${r.raw.slice(0, 300)}`);
      if (r.status === 200 && !name.startsWith('home')) {
        assert(
          !/"fullName":"[^"]*"/.test(r.raw) || !r.raw.includes(sellerB),
          `member of B is described: ${r.raw.slice(0, 200)}`,
        );
      }
    });
  }

  await check('no token: every stats and targets route answers 401', async () => {
    for (const r of ROUTES) {
      const x = await get(null, r.path(''), 'anon');
      assert(x.status === 401, `${r.name}: ${brief(x)}`);
    }
    for (const p of [
      '/vehicle-targets?period=2026-11-01',
      '/client-segments',
      '/stats/kpi/caTtc?period=2026-11',
      '/stats/objectives?period=2026-11',
    ]) {
      const x = await get(null, p, 'anon');
      assert(x.status === 401, `${p}: ${brief(x)}`);
    }
  });
}

// ================================================================ 2. scope inside the tenant

const FINANCE_KEY = /cost|cump|margin|marge|achat|purchase/i;
function financeKeys(x: unknown, path = '', hits: string[] = []): string[] {
  if (Array.isArray(x)) x.forEach((v, i) => financeKeys(v, `${path}[${i}]`, hits));
  else if (x && typeof x === 'object') {
    for (const [k, v] of Object.entries(x)) {
      if (FINANCE_KEY.test(k) && v !== null && typeof v !== 'object' && v !== false && v !== 0)
        hits.push(`${path}.${k}=${String(v)}`);
      financeKeys(v, `${path}.${k}`, hits);
    }
  }
  return hits;
}
function xlsxText(buf: Buffer): string {
  const dir = mkdtempSync(join(tmpdir(), 't37b-'));
  const file = join(dir, 'x.xlsx');
  writeFileSync(file, buf);
  const out = execFileSync(
    'unzip',
    ['-p', file, 'xl/worksheets/sheet1.xml', 'xl/sharedStrings.xml'],
    { maxBuffer: 50_000_000 },
  );
  return out.toString('utf8');
}
async function xlsx(
  token: string,
  path: string,
): Promise<{ status: number; text: string; headers: Headers }> {
  const res = await fetch(`${process.env['API']}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const buf = Buffer.from(await res.arrayBuffer());
  return {
    status: res.status,
    text: res.status === 200 ? xlsxText(buf) : buf.toString('utf8'),
    headers: res.headers,
  };
}

async function scope(): Promise<void> {
  area('2 scope inside tenant A');
  const owner = tokenOf(A, 'owner');
  const ownerBv = await get(owner, `/stats/distribution/by-vehicle?${Q}`, 'owner');
  const ownerRows = rowsOf(ownerBv).filter((r) => r.vehicle);
  const truckCode = new Map(Object.entries(A.trucks).map(([c, id]) => [id, c]));
  const ownerClient = await get(
    owner,
    `/stats/distribution/by-dimension?${Q}&dimension=client`,
    'owner',
  );
  const ownerClientKeys = (ownerClient.body as { rows: { key: string }[] }).rows.map((r) => r.key);
  const active = (r: BvRow): boolean =>
    money(val(r.cells, 'caTtc')) !== 0 ||
    money(val(r.cells, 'nbBl')) !== 0 ||
    money(val(r.cells, 'versements')) !== 0;

  const officeUsers = [
    'managerViewBatna',
    'managerOperateMsila',
    'noFinance',
    'supervisor',
    'storekeeper',
  ];
  for (const u of ['owner', ...officeUsers]) {
    const user = A.users[u]!;
    const token = user.token;
    const me = (await get(token, '/auth/me', u)).body as { permissions: string[] };
    const viewAll = u === 'owner' || me.permissions.includes('VIEW_ALL_WAREHOUSES');
    const lead = u === 'supervisor';
    const reach = lead
      ? { trucks: await teamTrucks(user.id), depots: [] as string[] }
      : await officeReach(user.id, viewAll);
    proofs[`reach-${u}`] = { trucks: reach.trucks.map((t) => truckCode.get(t)), viewAll };

    const storekeeperRefused = u === 'storekeeper';
    const bv = await get(token, `/stats/distribution/by-vehicle?${Q}`, u);
    if (storekeeperRefused && bv.status === 403) {
      await check(`${u}: by-vehicle refused (no REPORTS_VIEW)`, () => {});
      continue;
    }
    await check(`${u}: by-vehicle rows are exactly the trucks in reach (SQL)`, () => {
      assert(bv.status === 200, brief(bv));
      const got = rowsOf(bv)
        .filter((r) => r.vehicle)
        .map((r) => r.vehicle!.id);
      if (lead) {
        subset(got, reach.trucks, `${u} rows`);
        sameSet(
          got.filter((id) => active(ownerRows.find((r) => r.vehicle!.id === id)!)),
          reach.trucks.filter((id) => active(ownerRows.find((r) => r.vehicle!.id === id)!)),
          `${u} rows with activity`,
        );
      } else sameSet(got, reach.trucks, `${u} rows`);
    });
    await check(
      `${u}: the total (nbBl, caTtc) equals the counted sales of the trucks and dépôts in reach (SQL)`,
      async () => {
        const ov = totalsOf(bv);
        const wh = viewAll
          ? [...Object.values(A.trucks), ...Object.values(A.depots)]
          : [...reach.trucks, ...reach.depots];
        const facts = await salesFacts(wh);
        if (viewAll) {
          // The sales of no truck and no dépôt (warehouse null) are in the owner's total too.
          const noWh = await query<{ n: string }>(
            `SELECT count(*) n FROM sales s WHERE s."tenantId"=$1 AND s.status='VALIDATED' AND s."warehouseId" IS NULL`,
            [tenantA],
          );
          proofs[`noWarehouseSales-${u}`] = noWh[0]!.n;
        }
        proofs[`totalTruth-${u}`] = {
          nbBl: facts.ids.length,
          ca: facts.ca,
          api: [val(ov, 'nbBl'), val(ov, 'caTtc')],
        };
        assert(
          Number(val(ov, 'nbBl')) === facts.ids.length,
          `nbBl: total ${val(ov, 'nbBl')}, SQL ${facts.ids.length}`,
        );
        assert(
          Math.abs(money(val(ov, 'caTtc')) - facts.ca) < 0.005,
          `caTtc: total ${val(ov, 'caTtc')}, SQL ${facts.ca.toFixed(2)}`,
        );
      },
    );
    await check(
      `${u}: overview tiles equal the by-vehicle total (same reach in both)`,
      async () => {
        const ov = await get(token, `/stats/distribution/overview?${Q}`, u);
        for (const m of ['caTtc', 'nbBl', 'versements']) {
          assert(
            val(tilesOf(ov), m) === val(totalsOf(bv), m),
            `${m}: overview ${val(tilesOf(ov), m)} vs by-vehicle ${val(totalsOf(bv), m)}`,
          );
        }
      },
    );
    await check(`${u}: by-dimension depot and client rows stay inside the reach`, async () => {
      const dep = await get(token, `/stats/distribution/by-dimension?${Q}&dimension=depot`, u);
      assert(dep.status === 200, brief(dep));
      const depKeys = (dep.body as { rows: { key: string }[] }).rows.map((r) => r.key);
      if (!viewAll && !lead) subset(depKeys, reach.depots, `${u} depots`);
      const cl = await get(token, `/stats/distribution/by-dimension?${Q}&dimension=client`, u);
      const keys = (cl.body as { rows: { key: string }[] }).rows.map((r) => r.key);
      subset(keys, ownerClientKeys, `${u} clients`);
      if (!viewAll) {
        const truth = await query<{ id: string }>(
          `SELECT DISTINCT "clientId" id FROM sales WHERE "tenantId"=$1 AND "warehouseId"=ANY($2::uuid[])
           UNION SELECT DISTINCT "clientId" FROM payments WHERE "tenantId"=$1 AND "warehouseId"=ANY($2::uuid[])
           UNION SELECT DISTINCT "clientId" FROM orders WHERE "tenantId"=$1 AND ("warehouseId"=ANY($2::uuid[]) OR "deliveryVehicleId"=ANY($2::uuid[]))
           UNION SELECT DISTINCT "clientId" FROM visits WHERE "tenantId"=$1 AND "vehicleId"=ANY($2::uuid[])`,
          [tenantA, [...reach.trucks, ...reach.depots]],
        );
        subset(
          keys.filter((k) => k !== null),
          truth.map((t) => t.id),
          `${u} client rows vs clients of the trucks in reach`,
        );
      }
    });
    if (!viewAll) {
      await check(
        `${u}: timeline, visits, dispersion and lost-clients carry no truck outside the reach`,
        async () => {
          for (const p of [
            `/stats/distribution/visits?${Q}`,
            `/stats/distribution/dispersion?${Q}`,
            `/stats/distribution/timeline?${Q}&measure=caTtc&splitBy=vehicle&vehicleIds=${Object.values(A.trucks).slice(0, 6).join(',')}`,
          ]) {
            const r = await get(token, p, u);
            assert(r.status === 200 || is4xx(r), brief(r));
            const outside = Object.values(A.trucks).filter(
              (t) => !reach.trucks.includes(t) && r.raw.includes(t),
            );
            assert(
              outside.length === 0,
              `${p.split('?')[0]}: trucks outside the reach ${JSON.stringify(outside.map((t) => truckCode.get(t)))}`,
            );
          }
        },
      );
      await check(`${u}: vehicle-day and months of a truck outside the reach refuse`, async () => {
        const out = Object.values(A.trucks).find((t) => !reach.trucks.includes(t))!;
        const d = await get(
          token,
          `/stats/distribution/vehicle-day?vehicleId=${out}&date=2026-11-10`,
          u,
        );
        const m = await get(token, `/stats/distribution/vehicles/${out}/months`, u);
        for (const r of [d, m])
          assert(
            is4xx(r) && r.status !== 401,
            `${truckCode.get(out)}: expected 404, got ${brief(r)}`,
          );
      });
    }

    // Drill-down: the list a link opens must show the documents the figure counts.
    await check(
      `${u}: sales link of each truck row opens exactly the sales of that truck (SQL)`,
      async () => {
        const problems: string[] = [];
        for (const row of rowsOf(bv).filter((r) => r.vehicle && r.link)) {
          const list = await listIds(token, row.link!);
          const truth = await salesOf([row.vehicle!.id]);
          const nb = Number(val(row.cells, 'nbBl'));
          if (list.status !== 200) {
            problems.push(`${row.vehicle!.code}: link ${row.link} -> HTTP ${list.status}`);
            continue;
          }
          const missing = truth.filter((id) => !list.ids.includes(id));
          const extra = list.ids.filter((id) => !truth.includes(id));
          if (missing.length || extra.length) {
            problems.push(
              `${row.vehicle!.code}: figure counts ${nb} BL, SQL ${truth.length}, list shows ${list.n} (${missing.length} missing, ${extra.length} extra)`,
            );
          }
        }
        assert(problems.length === 0, problems.join(' | '));
      },
    );
    await check(
      `${u}: the overview CA link opens a list with the same documents as the figure`,
      async () => {
        const ov = await get(token, `/stats/distribution/overview?${Q}`, u);
        const link = (ov.body as { tiles: { measure: string; link?: string }[] }).tiles.find(
          (t) => t.measure === 'nbBl',
        )!.link!;
        const list = await listIds(token, link);
        const expected = viewAll ? null : await salesOf([...reach.trucks, ...reach.depots]);
        const nb = Number(val(tilesOf(ov), 'nbBl'));
        assert(list.status === 200, `HTTP ${list.status} on ${link}`);
        if (expected) {
          const missing = expected.filter((id) => !list.ids.includes(id));
          assert(
            missing.length === 0 && list.n > 0 === nb > 0,
            `figure ${nb} BL; list opened by ${link} shows ${list.n}, SQL says ${expected.length}; ${missing.length} missing`,
          );
        } else {
          assert(list.n >= nb, `figure ${nb} BL, list shows ${list.n}`);
        }
      },
    );
  }

  // Without REPORTS_FINANCE.
  const nfTok = tokenOf(A, 'noFinance');
  await check(
    'noFinance: every cost cell is null in JSON (overview, by-vehicle, by-dimension, timeline, vehicle-day, months)',
    async () => {
      const paths = [
        `/stats/distribution/overview?${Q}`,
        `/stats/distribution/by-vehicle?${Q}`,
        `/stats/distribution/by-dimension?${Q}&dimension=product`,
        `/stats/distribution/by-dimension?${Q}&dimension=vehicle`.replace(
          'dimension=vehicle',
          'dimension=brand',
        ),
        `/stats/distribution/timeline?${Q}&measure=loadValueCost`,
        `/stats/distribution/vehicle-day?vehicleId=${A.trucks['LIV-01']}&date=2026-11-02`,
        `/stats/distribution/vehicle-day?vehicleId=${A.trucks['VAN-01']}&date=2026-11-10`,
        `/stats/distribution/vehicles/${A.trucks['VAN-01']}/months`,
      ];
      const bad: string[] = [];
      for (const p of paths) {
        const o = await get(owner, p, 'owner');
        const n = await get(nfTok, p, 'noFinance');
        if (n.status !== 200) {
          if (!is4xx(n)) bad.push(`${p}: ${brief(n)}`);
          continue;
        }
        bad.push(...financeKeys(n.body, p.split('?')[0]).map((h) => `${p.split('?')[0]} ${h}`));
        // A cell that is non null for the owner and also non null here, whose measure is a cost.
        const oc = JSON.stringify(o.body);
        for (const m of ['loadValueCost']) {
          const re = new RegExp(`"measure":"${m}"[^}]*?"value":"[0-9.\\-]+"`);
          if (re.test(n.raw)) bad.push(`${p.split('?')[0]}: ${m} has a value`);
        }
        void oc;
      }
      assert(bad.length === 0, bad.slice(0, 6).join(' | '));
    },
  );
  await check(
    'noFinance: the xlsx holds no cost value (by-vehicle, timeline loadValueCost; the overview carries no cost tile)',
    async () => {
      const views = [
        `/stats/distribution/export.xlsx?view=by-vehicle&${Q}`,
        `/stats/distribution/export.xlsx?view=timeline&${Q}&measure=loadValueCost`,
      ];
      const bad: string[] = [];
      for (const p of views) {
        const o = await xlsx(owner, p);
        const n = await xlsx(nfTok, p);
        assert(
          o.status === 200 && n.status === 200,
          `export HTTP ${o.status} / ${n.status}: ${n.text.slice(0, 120)}`,
        );
        // The owner's cost cells: LIV-01 6000, VAN-01/02 loads. Take every number only the owner has.
        const num = (t: string): Set<string> =>
          new Set([...t.matchAll(/<v>(-?[0-9.]+)<\/v>/g)].map((m) => m[1]!));
        const only = [...num(o.text)].filter((v) => !num(n.text).has(v) && Number(v) >= 100);
        const costHeader = /Co[uû]t|cost/i.test(n.text);
        proofs[`xlsx-${p.split('?')[1]!.split('&')[0]}`] = {
          onlyOwnerNumbers: only.slice(0, 10),
          costHeaderInNoFinance: costHeader,
        };
        if (only.length === 0)
          bad.push(
            `${p}: the owner's sheet shows no number the noFinance sheet lacks, so the test cannot tell (cost column not exported?)`,
          );
        if (num(n.text).has('6000') || num(n.text).has('6000.00'))
          bad.push(`${p}: cost 6000 present for noFinance`);
      }
      assert(bad.length === 0, bad.join(' | '));
    },
  );

  // Road roles: only "Mon véhicule".
  const road = ['seller1', 'seller2', 'seller3', 'livreur1', 'livreur2'];
  for (const u of road) {
    const token = tokenOf(A, u);
    const myId = A.users[u]!.id;
    const drive = (await allTrucks()).find((t) => t.driver === myId);
    await check(
      `${u}: every office route is 403, and Mon véhicule shows only ${drive ? truckCode.get(drive.id) : 'no truck'}`,
      async () => {
        for (const r of ROUTES.slice(0, 9)) {
          const x = await get(token, r.path(''), u);
          assert(x.status === 403, `${r.name}: expected 403, got ${brief(x)}`);
        }
        const mv = await get(token, '/stats/distribution/my-vehicle', u);
        assert(mv.status === 200, brief(mv));
        const seen = Object.values(A.trucks).filter((t) => mv.raw.includes(t));
        sameSet(seen, drive ? [drive.id] : [], 'trucks in my-vehicle');
        const names = Object.values(A.users)
          .filter((x) => x.id !== myId)
          .map((x) => x.id)
          .filter((id) => mv.raw.includes(id));
        assert(names.length === 0, `other users in my-vehicle: ${JSON.stringify(names)}`);
        assert(
          !/ranking|rang|classement|top/i.test(Object.keys(mv.body as object).join(',')),
          'a ranking key in my-vehicle',
        );
      },
    );
    await check(
      `${u}: another truck's day and months, targets, segments and export refuse`,
      async () => {
        const other = Object.values(A.trucks).find((t) => t !== drive?.id)!;
        const checks: [string, number[]][] = [
          [`/stats/distribution/vehicle-day?vehicleId=${other}&date=2026-11-10`, [403, 404]],
          [`/stats/distribution/vehicles/${other}/months`, [403, 404]],
          [`/stats/distribution/export.xlsx?view=overview&${Q}`, [403]],
          [`/vehicle-targets?period=2026-11-01`, [403]],
        ];
        for (const [p, ok] of checks) {
          const x = await get(token, p, u);
          assert(ok.includes(x.status), `${p}: expected ${ok.join('/')}, got ${brief(x)}`);
        }
      },
    );
  }
  await check(
    'seller / livreur: the menu entry is hidden (navigation roles) and /auth/me carries no REPORTS_VIEW-less leak',
    async () => {
      for (const u of road) {
        const me = (await get(tokenOf(A, u), '/auth/me', u)).body as {
          role: string;
          permissions: string[];
        };
        // navigation.ts: statistics roles are PLANNERS + STOREKEEPER, permission REPORTS_VIEW.
        assert(
          !['OWNER', 'MANAGER', 'AREA_MANAGER', 'SUPERVISOR', 'STOREKEEPER'].includes(me.role),
          `${u} has the office role ${me.role}`,
        );
      }
    },
  );
  await check(
    'seller1 reads the member page of seller3 (outside any team) and the KPI of another member: refused or own data only',
    async () => {
      const t = tokenOf(A, 'seller1');
      const other = A.users['seller3']!.id;
      const m = await get(t, `/stats/members/${other}?period=2026-11`, 'seller1');
      const k = await get(t, `/stats/kpi/caTtc?period=2026-11&scope=member&id=${other}`, 'seller1');
      for (const r of [m, k])
        assert(is4xx(r) && r.status !== 401, `expected 403/404, got ${brief(r)}`);
    },
  );
}

// ================================================================ 3. feature gate

async function gate(): Promise<void> {
  area('3 feature gate');
  const gated: [string, string, 'GET' | 'PUT' | 'POST' | 'PATCH', unknown?][] = [
    ...ROUTES.map((r): [string, string, 'GET'] => [r.name, r.path(''), 'GET']),
    ['my-vehicle', '/stats/distribution/my-vehicle', 'GET'],
    [
      'vehicle-day',
      `/stats/distribution/vehicle-day?vehicleId=${A.trucks['VAN-01']}&date=2026-11-10`,
      'GET',
    ],
    ['months', `/stats/distribution/vehicles/${A.trucks['VAN-01']}/months`, 'GET'],
    ['vehicle-targets GET', '/vehicle-targets?period=2026-11-01', 'GET'],
    ['vehicle-targets PUT', '/vehicle-targets', 'PUT', { period: '2026-11-01', targets: [] }],
    ['copy-previous', '/vehicle-targets/copy-previous', 'POST', { period: '2026-11-01' }],
    ['client-segments GET', '/client-segments', 'GET'],
    ['client-segments POST', '/client-segments', 'POST', { code: 'GATE', name: 'Gate' }],
    ['kpi', '/stats/kpi/caTtc?period=2026-11', 'GET'],
    ['objectives', '/stats/objectives?period=2026-11', 'GET'],
    ['members', `/stats/members/${A.users['seller1']!.id}?period=2026-11`, 'GET'],
    ['home', '/stats/home?period=2026-11', 'GET'],
  ];
  for (const [label, t] of [
    ['E (Essentiel)', F.essentiel],
    ['D (revoked)', F.revoked],
  ] as const) {
    const token = tokenOf(t, 'owner');
    const bad: string[] = [];
    await check(
      `tenant ${label}: every statistics, targets and segments route is refused`,
      async () => {
        for (const [name, path, method, body] of gated) {
          const r = await request(path, { method, token, ...(body !== undefined ? { body } : {}) });
          const roleGated = name === 'home';
          if (
            !(r.status === 403 || r.status === 402 || r.status === 404) ||
            (!roleGated && r.status !== 404 && !/FEATURE|EDITION|MODULE/i.test(codeOf(r) ?? ''))
          ) {
            bad.push(`${method} ${name}: ${brief(r)}`);
          }
        }
        assert(bad.length === 0, bad.join(' | '));
      },
    );
    await check(
      `tenant ${label}: /auth/me lists no DISTRIBUTION_STATS, so the menu entry (navigation.ts:240-247) is hidden`,
      async () => {
        const me = (await get(token, '/auth/me', 'owner')).body as { features: string[] };
        assert(!me.features.includes('DISTRIBUTION_STATS'), `features: ${me.features.join(',')}`);
      },
    );
  }
  const aMe = (await get(tokenOf(A, 'owner'), '/auth/me', 'owner')).body as { features: string[] };
  await check(
    'tenant A: /auth/me lists DISTRIBUTION_STATS (the menu entry is shown to the owner)',
    () => {
      assert(aMe.features.includes('DISTRIBUTION_STATS'), aMe.features.join(','));
    },
  );
  await check(
    'STATS_FILTER_NOT_APPLICABLE: a filter that cannot apply is a 400 with that code, never ignored',
    async () => {
      const cases: [string, string][] = [
        ['visits productIds', `/stats/distribution/visits?${Q}&productIds=${A.products['T37-P1']}`],
        ['visits brandIds', `/stats/distribution/visits?${Q}&brandIds=${A.brands['ALPHA']}`],
        [
          'timeline bcCount splitBy product',
          `/stats/distribution/timeline?${Q}&measure=bcCount&splitBy=product`,
        ],
        [
          'timeline visitsDone splitBy brand',
          `/stats/distribution/timeline?${Q}&measure=visitsDone&splitBy=brand`,
        ],
      ];
      const bad: string[] = [];
      const seen: string[] = [];
      for (const [name, p] of cases) {
        const r = await get(tokenOf(A, 'owner'), p, 'owner');
        seen.push(`${name}: ${r.status} ${codeOf(r) ?? ''}`);
        if (r.status === 200)
          bad.push(`${name}: accepted with 200 (filter ignored): ${r.raw.slice(0, 120)}`);
        else if (r.status !== 400 || codeOf(r) !== 'STATS_FILTER_NOT_APPLICABLE')
          bad.push(`${name}: ${brief(r)}`);
      }
      proofs['notApplicable'] = seen;
      assert(bad.length === 0, bad.join(' | '));
    },
  );
}

// ================================================================ 4. hostile input

const uuid1 = A.trucks['VAN-01']!;
function manyIds(n: number): string {
  return Array.from(
    { length: n },
    (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  ).join(',');
}
const enc = encodeURIComponent;

async function hostile(): Promise<void> {
  area('4 hostile input');
  const owner = tokenOf(A, 'owner');
  const dateCases: [string, string, string][] = [
    ['impossible day 2026-02-31', '2026-02-31', '2026-03-01'],
    ['month 13', '2026-13-01', '2026-13-02'],
    ['day 00', '2026-11-00', '2026-11-05'],
    ['negative year', '-2026-01-01', '2026-01-02'],
    ['year 99999', '99999-01-01', '99999-01-02'],
    ['year 0000', '0000-01-01', '0000-01-02'],
    ['text', 'yesterday', 'today'],
    ['injection', enc("2026-11-01' OR '1'='1"), '2026-11-30'],
    ['range reversed', '2026-11-30', '2026-11-01'],
    ['range over 366 days', '2025-01-01', '2026-11-30'],
    ['empty', '', ''],
    ['trailing time', enc('2026-11-01T00:00:00Z'), enc('2026-11-30T23:59:59Z')],
    ['array', '2026-11-01&from=2026-10-01', '2026-11-30'],
  ];
  const base: Route[] = ROUTES.filter((r) => r.name !== 'export.xlsx');
  const dateRoute = (r: Route, from: string, to: string): string =>
    r.path('').replace(Q, `from=${from}&to=${to}`);
  for (const [name, from, to] of dateCases) {
    await check(`dates "${name}": 400 on every route, never 500`, async () => {
      const bad: string[] = [];
      for (const r of [...base, ROUTES[ROUTES.length - 1]!]) {
        const x = await get(owner, dateRoute(r, from, to), 'owner');
        if (x.status >= 500) bad.push(`${r.name}: ${brief(x)}`);
        else if (x.status !== 400) bad.push(`${r.name}: expected 400, got ${x.status}`);
      }
      assert(bad.length === 0, bad.join(' | '));
    });
  }
  for (const [name, d] of [
    ['impossible day', '2026-02-31'],
    ['month 13', '2026-13-40'],
    ['text', 'abc'],
    ['injection', enc("2026-11-01';--")],
  ]) {
    await check(`vehicle-day date "${name}": 400, never 500 (lead L2)`, async () => {
      const x = await get(
        owner,
        `/stats/distribution/vehicle-day?vehicleId=${uuid1}&date=${d}`,
        'owner',
      );
      assert(x.status === 400, `expected 400, got ${brief(x)}`);
    });
  }
  await check('months `to` impossible or not the first of a month: 400', async () => {
    for (const to of ['2026-02-31', '2026-11-15', 'x', enc("2026-11-01';--")]) {
      const x = await get(owner, `/stats/distribution/vehicles/${uuid1}/months?to=${to}`, 'owner');
      assert(x.status === 400, `to=${to}: expected 400, got ${brief(x)}`);
    }
    const bad = await get(owner, `/stats/distribution/vehicles/not-a-uuid/months`, 'owner');
    assert(bad.status === 400, `bad id: ${brief(bad)}`);
  });

  const idParams = Object.keys(FOREIGN);
  await check('1 000 ids and 101 ids in every filter: 400 on every route', async () => {
    const bad: string[] = [];
    for (const n of [101, 1000]) {
      for (const p of idParams) {
        for (const r of [ROUTES[0]!, ROUTES[1]!, ROUTES[8]!]) {
          const x = await get(owner, r.path(`&${p}=${manyIds(n)}`), 'owner');
          // 1 000 ids are about 37 KB of URL: Node refuses the header itself with 431.
          if (x.status !== 400 && !(n === 1000 && x.status === 431))
            bad.push(`${r.name} ${p} x${n}: ${brief(x)}`);
        }
      }
    }
    assert(
      bad.length === 0,
      bad.slice(0, 6).join(' | ') + (bad.length > 6 ? ` ... ${bad.length} in all` : ''),
    );
  });
  await check(
    '100 ids is accepted (the limit is inclusive) and the same id repeated 200 times counts once',
    async () => {
      const x = await get(owner, ROUTES[0]!.path(`&vehicleIds=${manyIds(100)}`), 'owner');
      assert(x.status === 200, `100 ids: ${brief(x)}`);
      const dup = await get(
        owner,
        ROUTES[0]!.path(`&vehicleIds=${Array(200).fill(uuid1).join(',')}`),
        'owner',
      );
      const one = await get(owner, ROUTES[0]!.path(`&vehicleIds=${uuid1}`), 'owner');
      assert(
        dup.status === 200 && JSON.stringify(tilesOf(dup)) === JSON.stringify(tilesOf(one)),
        `duplicates: ${brief(dup)}`,
      );
      const rep = await get(
        owner,
        ROUTES[0]!.path(`&vehicleIds=${uuid1}&vehicleIds=${uuid1}`),
        'owner',
      );
      assert(
        rep.status === 200 && JSON.stringify(tilesOf(rep)) === JSON.stringify(tilesOf(one)),
        `repeated key: ${brief(rep)}`,
      );
    },
  );
  await check('malformed ids, wilayas and enums in filters: 400', async () => {
    const bad: string[] = [];
    const cases = [
      `vehicleIds=not-a-uuid`,
      `vehicleIds=${enc("' OR 1=1 --")}`,
      `vehicleIds=${enc('{"$ne":null}')}`,
      `vehicleWilayas=0`,
      `vehicleWilayas=70`,
      `vehicleWilayas=-1`,
      `vehicleWilayas=1.5`,
      `vehicleWilayas=abc`,
      `wilayaCodes=99`,
      `clientCommunes=0`,
      `clientCommunes=999999`,
      `clientCommunes=x`,
      `activities=NOPE`,
      `activities=${enc("CASH_VAN' OR '1'='1")}`,
      `compare=sideways`,
      `groupBy=year`,
      `groupBy=${enc('day;DROP TABLE sales')}`,
    ];
    for (const c of cases) {
      const x = await get(owner, ROUTES[0]!.path(`&${c}`), 'owner');
      if (x.status !== 400) bad.push(`${c}: ${brief(x)}`);
    }
    assert(bad.length === 0, bad.join(' | '));
  });
  await check(
    'unknown dimension, measure and splitBy: 400, never 500; SQL text stays text',
    async () => {
      const bad: string[] = [];
      const cases: [string, number[]][] = [
        [`/stats/distribution/by-dimension?${Q}&dimension=nope`, [400]],
        [`/stats/distribution/by-dimension?${Q}&dimension=vehicle`, [400]],
        [`/stats/distribution/by-dimension?${Q}`, [400]],
        [
          `/stats/distribution/by-dimension?${Q}&dimension=${enc('client;DROP TABLE sales;--')}`,
          [400],
        ],
        [`/stats/distribution/by-dimension?${Q}&dimension=${enc("client' OR '1'='1")}`, [400]],
        [`/stats/distribution/timeline?${Q}&measure=nope`, [400]],
        [`/stats/distribution/timeline?${Q}`, [400]],
        [`/stats/distribution/timeline?${Q}&measure=${enc("caTtc' OR 1=1--")}`, [400]],
        [`/stats/distribution/timeline?${Q}&measure=caTtc&splitBy=nope`, [400]],
        [`/stats/distribution/timeline?${Q}&measure=caTtc&splitBy=vehicle`, [400, 200]],
        [
          `/stats/distribution/timeline?${Q}&measure=caTtc&splitBy=vehicle&vehicleIds=${manyIds(9)}`,
          [400],
        ],
        [`/stats/distribution/export.xlsx?view=nope&${Q}`, [400]],
        [`/stats/distribution/export.xlsx?${Q}`, [400]],
        [`/stats/distribution/export.xlsx?view=by-dimension&${Q}`, [400]],
        [`/stats/distribution/export.xlsx?view=timeline&${Q}`, [400]],
        [`/stats/kpi/nope?period=2026-11`, [400, 404]],
        [`/stats/kpi/caTtc?period=2026-13`, [400]],
        [`/stats/kpi/caTtc?period=${enc("2026-11';--")}`, [400]],
        [`/stats/objectives?period=2026-00`, [400]],
        [`/stats/objectives?period=2026-11&scope=nope`, [400]],
        [`/stats/objectives?period=2026-11&scope=member&id=not-a-uuid`, [400]],
        [`/stats/members/not-a-uuid?period=2026-11`, [400]],
        [`/vehicle-targets?period=2026-11-15`, [400]],
        [`/vehicle-targets?period=2026-02-30`, [400]],
        [`/vehicle-targets?period=${enc("2026-11-01';--")}`, [400]],
        [`/client-segments?archived=${enc("x' OR 1=1")}`, [200, 400]],
        [`/targets?period=${enc("2026-11';--")}`, [400]],
      ];
      for (const [p, ok] of cases) {
        const x = await get(owner, p, 'owner');
        if (!ok.includes(x.status))
          bad.push(`${p.slice(0, 110)}: expected ${ok.join('/')}, got ${brief(x)}`);
      }
      assert(bad.length === 0, bad.join(' | '));
    },
  );
  await check(
    'strings: SQL text, a lone surrogate, NUL, an overlong value and invalid UTF-8 in free-text filters never give 500',
    async () => {
      const bad: string[] = [];
      const values = [
        enc("' OR 1=1 --"),
        enc("'; DROP TABLE sales; --"),
        '%ED%A0%80',
        '%00',
        '%C0%AF',
        enc('‮⁦abc'),
        'x'.repeat(5000),
        enc('Ünḯcødé 😀'),
        '%E0%A4%A',
        enc('${jndi:ldap://x}'),
      ];
      for (const v of values) {
        for (const p of ['clientWilayas', 'clientDairas']) {
          const x = await get(owner, ROUTES[1]!.path(`&${p}=${v}`), 'owner');
          if (x.status >= 500) bad.push(`${p}=${v.slice(0, 30)}: ${brief(x)}`);
          if (x.status === 200 && bLeak(x.raw).length) bad.push(`${p}: B data`);
        }
      }
      assert(bad.length === 0, bad.join(' | '));
    },
  );

  // Writes, on a company of our own.
  const own = await ownTenant();
  proofs['ownTenant'] = { tenantId: own.tenantId, truck: own.truck };
  const put = (body: unknown): Promise<Res> =>
    request('/vehicle-targets', { method: 'PUT', token: own.api.token, body });
  const T = (extra: Record<string, unknown>) => ({
    vehicleId: own.truck,
    metric: 'CA_TTC',
    targetValue: '1000',
    ...extra,
  });
  await check('PUT /vehicle-targets hostile bodies: 400, never 500, nothing stored', async () => {
    const bad: string[] = [];
    const cases: [string, unknown][] = [
      ['value 1e13', { period: '2026-11-01', targets: [T({ targetValue: '10000000000000' })] }],
      [
        'value 99999999999999999999',
        { period: '2026-11-01', targets: [T({ targetValue: '99999999999999999999' })] },
      ],
      ['value 1e400', { period: '2026-11-01', targets: [T({ targetValue: '1e400' })] }],
      ['value negative', { period: '2026-11-01', targets: [T({ targetValue: '-5' })] }],
      ['value zero', { period: '2026-11-01', targets: [T({ targetValue: '0' })] }],
      ['value 4 decimals', { period: '2026-11-01', targets: [T({ targetValue: '1.2345' })] }],
      ['value NaN', { period: '2026-11-01', targets: [T({ targetValue: 'NaN' })] }],
      ['value Infinity', { period: '2026-11-01', targets: [T({ targetValue: 'Infinity' })] }],
      ['value number not string', { period: '2026-11-01', targets: [T({ targetValue: 1000 })] }],
      [
        'value SQL',
        {
          period: '2026-11-01',
          targets: [T({ targetValue: "1'; DROP TABLE vehicle_targets;--" })],
        },
      ],
      ['metric unknown', { period: '2026-11-01', targets: [T({ metric: 'NOPE' })] }],
      ['vehicleId not a uuid', { period: '2026-11-01', targets: [T({ vehicleId: 'x' })] }],
      [
        'vehicleId unknown',
        {
          period: '2026-11-01',
          targets: [T({ vehicleId: '00000000-0000-4000-8000-000000000001' })],
        },
      ],
      ['vehicleId is the dépôt', { period: '2026-11-01', targets: [T({ vehicleId: own.main })] }],
      ['duplicate truck and metric', { period: '2026-11-01', targets: [T({}), T({})] }],
      [
        '1001 targets',
        { period: '2026-11-01', targets: Array.from({ length: 1001 }, () => T({})) },
      ],
      ['period not first of month', { period: '2026-11-15', targets: [T({})] }],
      ['period impossible', { period: '2026-02-30', targets: [T({})] }],
      ['extra key', { period: '2026-11-01', targets: [T({ tenantId: B.tenantId })] }],
      ['tenantId in body', { period: '2026-11-01', tenantId: B.tenantId, targets: [T({})] }],
      ['not an object', 'x'],
      ['targets not an array', { period: '2026-11-01', targets: {} }],
      ['null', null],
    ];
    for (const [name, body] of cases) {
      const x = await put(body);
      const lenient = ['extra key', 'tenantId in body'].includes(name); // unknown keys are dropped
      const notFound = ['vehicleId unknown', 'vehicleId is the dépôt'].includes(name);
      if (x.status !== 400 && !(lenient && x.status === 200) && !(notFound && x.status === 404))
        bad.push(`${name}: expected 400, got ${brief(x)}`);
    }
    const n = await query<{ n: string }>(
      `SELECT count(*) n FROM vehicle_targets WHERE "tenantId"=$1`,
      [own.tenantId],
    );
    if (Number(n[0]!.n) > 1)
      bad.push(
        `${n[0]!.n} rows stored by refused bodies (one is allowed: the two bodies with an extra key store the same truck once)`,
      );
    const wrongTenant = await query<{ n: string }>(
      `SELECT count(*) n FROM vehicle_targets WHERE "tenantId"=$1`,
      [B.tenantId],
    );
    proofs['tenantsAfterExtraKey'] = { own: n[0]!.n, b: wrongTenant[0]!.n };
    assert(bad.length === 0, bad.join(' | '));
  });
  await check(
    'PUT /vehicle-targets: a lone surrogate or NUL in the body gives 400, not 500',
    async () => {
      const raw = `{"period":"2026-11-01","targets":[{"vehicleId":"${own.truck}","metric":"CA_TTC","targetValue":"1\\ud800"}]}`;
      const r = await fetch(`${process.env['API']}/vehicle-targets`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${own.api.token}` },
        body: raw,
      });
      assert(
        r.status === 400,
        `lone surrogate: HTTP ${r.status} ${(await r.text()).slice(0, 160)}`,
      );
      const bad = await fetch(`${process.env['API']}/vehicle-targets`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${own.api.token}` },
        body: '{"period":"2026-11-01","targets":[',
      });
      assert(bad.status === 400, `broken JSON: HTTP ${bad.status}`);
    },
  );
  await check(
    'POST /client-segments hostile names and codes: never 500; a stored name is returned as text',
    async () => {
      const bad: string[] = [];
      const names: [string, string][] = [
        ['rtl override', 'Ab‮cd⁦ef'],
        ['lone surrogate', 'Seg\ud800x'],
        ['lone low surrogate', 'Seg\udfffx'],
        ['NUL', 'Seg\u0000x'],
        ['zero width', 'a​‍﻿b'],
        ['81 chars', 'x'.repeat(81)],
        ['formula', '=HYPERLINK("http://x","y")'],
        ['formula plus', "+cmd|' /C calc'!A0"],
        ['html', '<img src=x onerror=alert(1)>'],
        ['sql', "x'); DROP TABLE client_segments;--"],
        ['emoji', '😀 segment'],
        ['arabic', 'تجزئة'],
        ['control chars', 'a\u0007\u001bb'],
      ];
      let i = 0;
      for (const [label, name] of names) {
        i += 1;
        const x = await own.api.send('POST', '/client-segments', { code: `H${i}`, name }, null);
        if (x.status >= 500) bad.push(`${label}: ${brief(x)}`);
        else if (x.status < 300) {
          const id = (x.body as { id: string }).id;
          const row = await query<{ name: string }>(
            `SELECT name FROM client_segments WHERE id=$1`,
            [id],
          );
          proofs[`segment-${label}`] = { status: x.status, stored: row[0]?.name };
          if (
            /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(
              row[0]?.name ?? '',
            )
          )
            bad.push(`${label}: lone surrogate stored`);
          if ((row[0]?.name ?? '').includes('\u0000')) bad.push(`${label}: NUL stored`);
          if (label === 'rtl override' && /[‪-‮⁦-⁩]/.test(row[0]?.name ?? '')) {
            proofs['rtlStored'] = true;
          }
          if (label === '81 chars') bad.push(`${label}: accepted although the limit is 80`);
        } else if (x.status !== 400) bad.push(`${label}: expected 400 or 201, got ${brief(x)}`);
      }
      for (const code of ['x'.repeat(21), '', "A'B", 'a b', '‮AB']) {
        const x = await own.api.send('POST', '/client-segments', { code, name: 'ok' }, null);
        if (x.status >= 500) bad.push(`code ${JSON.stringify(code)}: ${brief(x)}`);
      }
      assert(bad.length === 0, bad.join(' | '));
    },
  );
  await check(
    'RTL override in a segment name: it reaches the screen and the xlsx only as text (stored form recorded as proof)',
    () => {
      record({
        status: 'INFO',
        name: `RTL override stored unchanged: ${proofs['rtlStored'] === true}. The stats screen must render it with bidi isolation (web part E).`,
      });
    },
  );
}

// ================================================================ 5. headers

async function headers(): Promise<void> {
  area('5 headers');
  const owner = tokenOf(A, 'owner');
  const reads: [string, string][] = [
    ...ROUTES.filter((r) => r.name !== 'export.xlsx').map((r): [string, string] => [
      r.name,
      r.path(''),
    ]),
    [
      'vehicle-day',
      `/stats/distribution/vehicle-day?vehicleId=${A.trucks['VAN-01']}&date=2026-11-10`,
    ],
    ['months', `/stats/distribution/vehicles/${A.trucks['VAN-01']}/months`],
    ['my-vehicle', '/stats/distribution/my-vehicle'],
  ];
  await check('stats reads send Cache-Control: private, max-age=60', async () => {
    const bad: string[] = [];
    for (const [name, p] of reads) {
      const r = await get(owner, p, 'owner');
      const cc = r.headers.get('cache-control');
      if (r.status !== 200 || cc !== 'private, max-age=60')
        bad.push(`${name}: HTTP ${r.status} Cache-Control ${cc}`);
    }
    assert(bad.length === 0, bad.join(' | '));
  });
  const more: [string, string, string][] = [
    [
      'export.xlsx (lead L3)',
      `/stats/distribution/export.xlsx?view=overview&${Q}`,
      'private, max-age=60',
    ],
    ['kpi (lead L4)', '/stats/kpi/caTtc?period=2026-11', 'private, max-age=60'],
    ['objectives (lead L4)', '/stats/objectives?period=2026-11', 'private, max-age=60'],
    [
      'members (lead L4)',
      `/stats/members/${A.users['seller1']!.id}?period=2026-11`,
      'private, max-age=60',
    ],
  ];
  for (const [name, p, want] of more) {
    await check(
      `${name}: Cache-Control is "${want}" or at least private (never public, never shared-cacheable)`,
      async () => {
        const r = await fetch(`${process.env['API']}${p}`, {
          headers: { Authorization: `Bearer ${owner}` },
        });
        await r.arrayBuffer();
        const cc = r.headers.get('cache-control');
        assert(r.status === 200, `HTTP ${r.status}`);
        assert(
          !!cc && /private|no-store/.test(cc) && !/public|s-maxage/.test(cc),
          `Cache-Control is ${cc === null ? 'absent' : cc}: a browser or a proxy may store a personal figure with no stated rule (spec R31 asks "${want}")`,
        );
      },
      { expected: want },
    );
  }
  await check('stats/home: private, no-store', async () => {
    const r = await get(tokenOf(A, 'supervisor'), '/stats/home?period=2026-11', 'supervisor');
    assert(r.status === 200, brief(r));
    assert(
      /no-store/.test(r.headers.get('cache-control') ?? ''),
      `Cache-Control ${r.headers.get('cache-control')}`,
    );
  });
  const own = await ownTenant();
  const writes: [string, () => Promise<Response | Res>][] = [
    [
      'PUT /vehicle-targets',
      () =>
        request('/vehicle-targets', {
          method: 'PUT',
          token: own.api.token,
          body: {
            period: '2026-11-01',
            targets: [{ vehicleId: own.truck, metric: 'CA_TTC', targetValue: '1000' }],
          },
        }),
    ],
    [
      'POST /vehicle-targets/copy-previous',
      () =>
        request('/vehicle-targets/copy-previous', {
          method: 'POST',
          token: own.api.token,
          body: { period: '2026-12-01' },
        }),
    ],
    [
      'POST /client-segments',
      () =>
        request('/client-segments', {
          method: 'POST',
          token: own.api.token,
          body: { code: 'HDR', name: 'Headers' },
        }),
    ],
  ];
  for (const [name, fn] of writes) {
    await check(`${name}: no cache (no max-age above 0, not public)`, async () => {
      const r = (await fn()) as Res;
      assert(r.status < 300, `write failed: ${brief(r)}`);
      const cc = r.headers.get('cache-control') ?? '';
      assert(!/public|max-age=[1-9]|s-maxage/.test(cc), `Cache-Control ${cc}`);
      proofs[`cc-${name}`] = cc || 'absent';
    });
  }
  await check(
    'targets reads (GET /vehicle-targets, /targets, /client-segments): not stored for a long time',
    async () => {
      const bad: string[] = [];
      for (const p of [
        '/vehicle-targets?period=2026-11-01',
        '/targets?period=2026-11',
        '/client-segments',
      ]) {
        const r = await get(owner, p, 'owner');
        const cc = r.headers.get('cache-control') ?? '';
        proofs[`cc-${p}`] = cc || 'absent';
        if (/public|s-maxage|max-age=[1-9][0-9]{3,}/.test(cc)) bad.push(`${p}: ${cc}`);
      }
      assert(bad.length === 0, bad.join(' | '));
    },
  );
}

// ================================================================ run

async function main(): Promise<void> {
  if (on('iso')) await isolation();
  if (on('scope')) await scope();
  if (on('gate')) await gate();
  if (on('hostile')) await hostile();
  if (on('headers')) await headers();

  area('6 timing: every call above');
  const slow = timings.filter((t) => t.ms > SLOW_MS);
  await check(`no call took more than ${SLOW_MS} ms (${timings.length} calls timed)`, () => {
    const top = [...slow]
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 8)
      .map((t) => `${t.ms} ms ${t.status} ${t.who} ${t.path}`);
    assert(slow.length === 0, `${slow.length} calls over ${SLOW_MS} ms: ${top.join(' | ')}`);
  });
  const worst = [...timings].sort((a, b) => b.ms - a.ms).slice(0, 15);
  writeFileSync(
    `${OUT}proofs.json`,
    JSON.stringify({ proofs, slow, worst, calls: timings.length }, null, 2),
  );
  writeFileSync(`${OUT}timings.json`, JSON.stringify(timings, null, 2));
  writeSummary('stats-scope');
  void summary;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
