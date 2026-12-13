/**
 * A company whose menu shows every section (phase 42a): all the modules, a second dépôt
 * (Vue d'ensemble) and an employee file per user ("Mon pointage", "Mes bulletins").
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildFixture, today, uniq } from '../api/fixture.ts';
import { call, idemKey } from '../lib/http.ts';
import { freshTotp } from '../lib/totp.ts';

const ADMIN_FILE = fileURLToPath(new URL('../.auth/admin.json', import.meta.url));
export const PASSWORD = 'Audit1234!';

export interface MenuTenant {
  ownerId: string;
  owner: string;
  supervisor: string;
  seller: string;
}

export async function buildMenuTenant(): Promise<MenuTenant> {
  const fixture = await buildFixture('Menu audit', 'DISTRIBUTEUR');
  const { token, tenantId, email } = fixture.session;
  await allModules(tenantId);
  const depot = await call<{ id: string }>('/warehouses', {
    method: 'POST',
    token,
    idempotencyKey: idemKey('wh'),
    body: { name: `Dépôt ${uniq('')}`, type: 'SECONDARY' },
  });

  const supervisor = await invite(token, 'SUPERVISOR', 'Superviseur', null);
  const seller = await invite(token, 'SELLER', 'Vendeur', supervisor.id);
  for (const userId of [fixture.session.userId, supervisor.id, seller.id]) {
    await call('/employees', {
      method: 'POST',
      token,
      idempotencyKey: idemKey('emp'),
      body: {
        fullName: `Employé ${uniq('')}`,
        userId,
        warehouseId: depot.body.id,
        hireDate: today(),
        contract: 'CDI',
      },
    });
  }
  return {
    ownerId: fixture.session.userId,
    owner: email,
    supervisor: supervisor.email,
    seller: seller.email,
  };
}

/** The top edition, free of plan limits, through the super-admin of the global setup. */
async function allModules(tenantId: string): Promise<void> {
  const admin = JSON.parse(readFileSync(ADMIN_FILE, 'utf8')) as {
    email: string;
    password: string;
    secret: string;
  };
  const login = await call<{ accessToken: string }>('/admin/auth/login', {
    method: 'POST',
    body: { email: admin.email, password: admin.password, code: await freshTotp(admin.secret) },
  });
  await call(`/admin/tenants/${tenantId}/subscription`, {
    method: 'PATCH',
    token: login.body.accessToken,
    body: { isFree: true, edition: 'ENTREPRISE' },
  });
}

async function invite(token: string, role: string, name: string, managerId: string | null) {
  const email = `${uniq('menu')}@audit.local`;
  const invited = await call<{ user: { id: string }; inviteUrl: string }>('/users/invite', {
    method: 'POST',
    token,
    idempotencyKey: idemKey('invite'),
    body: { fullName: `${name} ${uniq('')}`, email, role, managerId, mode: 'LINK' },
  });
  await call(`/auth/invitations/${invited.body.inviteUrl.split('/').pop()!}/accept`, {
    method: 'POST',
    body: { password: PASSWORD },
    headers: { 'X-Client-Type': 'native' },
  });
  return { id: invited.body.user.id, email };
}
