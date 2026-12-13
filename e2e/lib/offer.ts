/**
 * Phase 38: a new company has no truck and one seat. The specs set what it bought through
 * the super-admin API, as in production, with the admin the global setup made.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { call } from './http.ts';
import { freshTotp } from './totp.ts';

export const ADMIN_FILE = fileURLToPath(new URL('../.auth/admin.json', import.meta.url));

export interface AdminAccount {
  email: string;
  password: string;
  secret: string;
}

export const adminAccount = (): AdminAccount =>
  JSON.parse(readFileSync(ADMIN_FILE, 'utf8')) as AdminAccount;

let token: string | null = null;

async function adminToken(): Promise<string> {
  if (token) return token;
  const admin = adminAccount();
  const login = await call<{ accessToken: string }>('/admin/auth/login', {
    method: 'POST',
    body: { email: admin.email, password: admin.password, code: await freshTotp(admin.secret) },
  });
  token = login.body.accessToken;
  return token;
}

export async function setOffer(tenantId: string, body: Record<string, unknown>): Promise<void> {
  await call(`/admin/tenants/${tenantId}/subscription`, {
    method: 'PATCH',
    token: await adminToken(),
    body,
  });
}
