/** Shared pieces of test-37 part D (upgrade). Only ever runs on its own local container. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { call, idemKey } from '../lib/http.ts';

export const DBURL = process.env['DB'] ?? '';
const u = new URL(DBURL || 'postgresql://invalid/invalid');
if (
  !['127.0.0.1', 'localhost'].includes(u.hostname) ||
  u.port !== '5443' ||
  !u.pathname.startsWith('/erp_test37_upg')
) {
  throw new Error('Part D runs only on 127.0.0.1:5443/erp_test37_upg*');
}

export const OUT = fileURLToPath(new URL('../artifacts/test-37/part-d/', import.meta.url));
const AUTH = fileURLToPath(new URL('../.auth/', import.meta.url));
mkdirSync(OUT, { recursive: true });
mkdirSync(AUTH, { recursive: true });

export const save = (name: string, data: unknown): void =>
  writeFileSync(
    `${OUT}${name}`,
    typeof data === 'string' ? data : `${JSON.stringify(data, null, 2)}\n`,
  );
export const load = <T>(name: string): T => JSON.parse(readFileSync(`${OUT}${name}`, 'utf8')) as T;
/** Passwords and ids of the scratch company: git-ignored. */
export const saveFixture = (f: Fixture): void =>
  writeFileSync(`${AUTH}t37-upg.json`, JSON.stringify(f, null, 2));
export const loadFixture = (): Fixture =>
  JSON.parse(readFileSync(`${AUTH}t37-upg.json`, 'utf8')) as Fixture;

export const PASSWORD = 'Audit1234!';

export interface Fixture {
  tenantId: string;
  ownerEmail: string;
  main: string;
  units: Record<string, string>;
  products: Record<'P1' | 'P2' | 'P3' | 'P4', string>;
  trucks: Record<'T1' | 'T2', string>;
  sellers: Record<'S1' | 'S2', { id: string; email: string }>;
  clients: Record<'C1' | 'C2' | 'C3' | 'C4', string>;
  /** Pre-upgrade documents used again after the upgrade. */
  old: { bl7: string; bl8: string; draftSale: string; draftLoad: string };
}

let db: Client | null = null;
export async function sql<T = Record<string, string>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  if (!db) {
    db = new Client({ connectionString: DBURL });
    await db.connect();
  }
  return (await db.query(text, params as never[])).rows as T[];
}
export async function closeSql(): Promise<void> {
  await db?.end();
  db = null;
}

export class Api {
  constructor(readonly token: string) {}
  async get<T = any>(path: string): Promise<T> {
    return (await call<T>(path, { token: this.token })).body;
  }
  async send<T = any>(
    method: 'POST' | 'PUT' | 'PATCH',
    path: string,
    body: unknown = {},
  ): Promise<T> {
    return (
      await call<T>(path, { method, token: this.token, body, idempotencyKey: idemKey('t37d') })
    ).body;
  }
  post<T = any>(path: string, body: unknown = {}): Promise<T> {
    return this.send<T>('POST', path, body);
  }
}

export async function loginApi(email: string): Promise<Api> {
  const res = await call<{ accessToken: string }>('/auth/login', {
    method: 'POST',
    body: { email, password: PASSWORD },
    headers: { 'X-Client-Type': 'native' },
  });
  return new Api(res.body.accessToken);
}
