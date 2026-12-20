/**
 * Data of rankings-42b.spec.ts, on top of the test 37 stats seed (company A, November 2026).
 * Everything goes through the real API as the company owner; nothing touches the database
 * directly. Test names only ("P42 ..."). What it adds, once (a marker file keeps it from
 * running twice on the same fixture):
 *
 * - a chef de zone, holder of the area post "Zone Est" (the seed leaves it vacant), so the
 *   boards of a chef de zone have a supervisor post and no area post;
 * - 27 clients "P42 Client NN" with one validated sale each, dated now (the current month),
 *   so the clients board has more than one page of 25 rows in the current month.
 *
 * The November figures of the seed are not changed.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { algiersToday } from '../lib/audit.ts';
import { loadStatsFixture, type StatsTenant } from '../lib/stats-fixture.ts';

const API = process.env['API'] ?? 'http://localhost:3003';
const MARKER = fileURLToPath(new URL('../.auth/p42-rankings.json', import.meta.url));
export const EXTRA_CLIENTS = 27;

export interface RankingsData {
  a: StatsTenant;
  chef: { id: string; email: string };
  password: string;
}

async function call<T>(token: string | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-client-type': 'native',
  };
  if (token) headers['authorization'] = `Bearer ${token}`;
  if (method === 'POST') headers['idempotency-key'] = crypto.randomUUID();
  const r = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await r.json().catch(() => null)) as T;
  if (r.status >= 300) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(json)}`);
  return json;
}

const tokens = new Map<string, string>();
/** One login per user and run: the API throttles repeated logins of the same account. */
export async function loginToken(email: string, password: string): Promise<string> {
  const known = tokens.get(email);
  if (known) return known;
  const r = await call<{ accessToken: string }>(null, 'POST', '/auth/login', { email, password });
  tokens.set(email, r.accessToken);
  return r.accessToken;
}

export async function apiAs<T>(email: string, password: string, path: string): Promise<T> {
  return call<T>(await loginToken(email, password), 'GET', path);
}

/** CA objectives for the members and the supervisor's team, November and the current month. */
async function ensureTargets(a: StatsTenant, owner: string): Promise<void> {
  const u = (k: string) => a.users[k]!.id;
  const month = new Date(Date.now() + 3600_000).toISOString().slice(0, 7);
  for (const period of ['2026-11', month]) {
    await call(owner, 'PUT', `/targets?period=${period}`, {
      cells: [
        { userId: u('seller1'), metric: 'CA_TTC', value: '10000' },
        { userId: u('seller2'), metric: 'CA_TTC', value: '9000' },
        { userId: u('seller3'), metric: 'CA_TTC', value: '12000' },
        { teamManagerId: u('supervisor'), metric: 'CA_TTC', value: '30000' },
      ],
    });
  }
}

export async function prepareRankingsData(): Promise<RankingsData> {
  const a = loadStatsFixture().a;
  if (existsSync(MARKER)) {
    const saved = JSON.parse(readFileSync(MARKER, 'utf8')) as RankingsData;
    if (saved.a.tenantId === a.tenantId) {
      await ensureTargets(a, await loginToken(a.users['owner']!.email, a.password));
      return { ...saved, a };
    }
  }
  const owner = await loginToken(a.users['owner']!.email, a.password);
  await ensureTargets(a, owner);

  const email = `p42chef${Date.now().toString(36)}@audit.local`;
  const inv = await call<{ inviteUrl: string; user: { id: string } }>(
    owner,
    'POST',
    '/users/invite',
    { fullName: 'P42 Chef de zone', email, role: 'AREA_MANAGER', managerId: null, mode: 'LINK' },
  );
  await call(null, 'POST', `/auth/invitations/${inv.inviteUrl.split('/').pop()}/accept`, {
    password: a.password,
  });
  await call(owner, 'POST', `/field-zones/${a.zones['area']}/holder`, {
    userId: inv.user.id,
    reason: null,
  });

  const units = await call<{ id: string; code?: string; name?: string }[]>(owner, 'GET', '/units');
  const unit = units.find((u) => u.code === 'PIECE' || u.name === 'Pièce') ?? units[0]!;
  for (let i = 1; i <= EXTRA_CLIENTS; i++) {
    const nn = String(i).padStart(2, '0');
    const client = await call<{ id: string }>(owner, 'POST', '/clients', {
      code: `P42-${nn}`,
      name: `P42 Client ${nn}`,
      type: 'PARTICULIER',
      wilayaCode: i % 2 ? 28 : 5,
      communeCode: i % 2 ? 2801 : 501,
    });
    await call(owner, 'POST', '/sales/quick', {
      type: 'BL',
      clientId: client.id,
      documentDate: algiersToday(),
      // Distinct amounts so the order is stable: client NN buys NN pieces.
      lines: [{ productId: a.products['T37-P1']!, unitId: unit.id, qty: String(i) }],
    });
  }
  const data: RankingsData = { a, chef: { id: inv.user.id, email }, password: a.password };
  writeFileSync(MARKER, JSON.stringify(data));
  return data;
}
