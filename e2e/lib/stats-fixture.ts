/**
 * What the test 37 seed (api/stats-seed.ts) leaves for the later suites, and the guard that
 * keeps them on their own local database. The fixture holds access tokens, so it lives in
 * .auth/ (git-ignored).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DB } from './config.ts';

const AUTH_DIR = fileURLToPath(new URL('../.auth/', import.meta.url));
export const STATS_FIXTURE = `${AUTH_DIR}stats-fixture.json`;

export function assertT37Db(url: string = DB): void {
  const u = new URL(url);
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (!local || !u.pathname.startsWith('/erp_test37')) {
    throw new Error(`Refusing to run on ${u.hostname}${u.pathname}: set DB to a local erp_test37*`);
  }
}

export interface StatsUser {
  id: string;
  email: string;
  role: string;
  /** Access token (12 h with e2e/test-37/stack.sh). Log in again with `password`. */
  token: string;
}

export interface StatsTenant {
  tenantId: string;
  password: string;
  users: Record<string, StatsUser>;
  /** MAIN, BAT, MSI. */
  depots: Record<string, string>;
  /** Vehicle types by code. */
  types: Record<string, string>;
  /** Trucks by code (VAN-01 ...). */
  trucks: Record<string, string>;
  /** Products by reference (T37-P1 ...). */
  products: Record<string, string>;
  brands: Record<string, string>;
  categories: Record<string, string>;
  /** Segments by code. */
  segments: Record<string, string>;
  sectors: Record<string, string>;
  clients: Record<string, string>;
  routes: Record<string, string>;
  zones: Record<string, string>;
  sales: Record<string, string>;
  returns: Record<string, string>;
  orders: Record<string, string>;
  payments: Record<string, string>;
  transfers: Record<string, string>;
  visits: Record<string, string>;
  sessions: Record<string, string>;
}

export interface StatsFixture {
  db: string;
  api: string;
  createdAt: string;
  a: StatsTenant;
  b: StatsTenant;
  essentiel: StatsTenant;
  revoked: StatsTenant;
}

export function saveStatsFixture(f: StatsFixture): void {
  mkdirSync(AUTH_DIR, { recursive: true });
  writeFileSync(STATS_FIXTURE, JSON.stringify(f, null, 2));
}

export function loadStatsFixture(): StatsFixture {
  return JSON.parse(readFileSync(STATS_FIXTURE, 'utf8')) as StatsFixture;
}
