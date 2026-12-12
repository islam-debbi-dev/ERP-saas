import { checkTarget, STAGING_API_URL } from '../prisma/seed-svp/target-guard';

const local = {
  DATABASE_URL: 'postgresql://erp:secret-pw@localhost:5432/erp?schema=public',
};
const PRIVATE_API = 'http://127.0.0.1:3901';
const staging = {
  SVP_TARGET: 'staging',
  DATABASE_URL: 'postgresql://erp:secret-pw@127.0.0.1:15432/erp',
  API_URL: PRIVATE_API,
  SEED_OWNER_PASSWORD: 'A-long-password-9',
  SVP_TENANT_OWNER_EMAIL: 'owner@example.test',
};

describe('SVP seed target guard', () => {
  it('accepts the local database, with the default API URL', () => {
    expect(checkTarget(local)).toEqual({
      ok: true,
      target: 'local',
      dbHost: 'localhost',
      dbPort: '5432',
      apiUrl: 'http://localhost:3001',
    });
    expect(checkTarget({ DATABASE_URL: 'postgresql://erp:x@db:5432/erp' }).ok).toBe(true);
  });

  it('accepts staging writes through the tunnel, on the private API', () => {
    expect(checkTarget(staging)).toMatchObject({ ok: true, target: 'staging', dbPort: '15432' });
  });

  it('accepts the public staging API for reads only', () => {
    const env = { ...staging, API_URL: STAGING_API_URL };
    expect(checkTarget(env, { readOnly: true }).ok).toBe(true);
    expect(checkTarget(env)).toMatchObject({
      ok: false,
      error: expect.stringContaining('never the public one') as string,
    });
  });

  it.each([
    ['staging with the production API', { ...staging, API_URL: 'https://app.debvora.com/api' }],
    [
      'staging with port 5432',
      { ...staging, DATABASE_URL: 'postgresql://erp:secret-pw@127.0.0.1:5432/erp' },
    ],
    ['staging with the demo password', { ...staging, SEED_OWNER_PASSWORD: 'Demo1234!' }],
    ['staging with no existing company', { ...staging, SVP_TENANT_OWNER_EMAIL: undefined }],
    [
      'staging with a private API on the tunnel port',
      { ...staging, API_URL: 'http://127.0.0.1:15432' },
    ],
    ['staging with a private API elsewhere', { ...staging, API_URL: 'http://10.0.0.4:3901' }],
    ['staging with a private API path', { ...staging, API_URL: `${PRIVATE_API}/api` }],
    ['staging without a password', { ...staging, SEED_OWNER_PASSWORD: undefined }],
    [
      'staging with another owner URL',
      { ...staging, DATABASE_URL_MIGRATE: 'postgresql://erp:secret-pw@127.0.0.1:5432/erp' },
    ],
    ['a Neon database', { DATABASE_URL: 'postgresql://u:secret-pw@ep-x.neon.tech/erp' }],
    ['a Vercel API', { ...local, API_URL: 'http://localhost.vercel.app' }],
    ['an AWS database', { DATABASE_URL: 'postgresql://u:secret-pw@db.eu.aws.example/erp' }],
    ['a remote owner URL', { ...local, DATABASE_URL_MIGRATE: 'postgresql://u:p@10.0.0.4/erp' }],
    ['a remote API', { ...local, API_URL: 'http://example.org' }],
    [
      'a local run into the tunnel port',
      { DATABASE_URL: 'postgresql://erp:secret-pw@127.0.0.1:15432/erp' },
    ],
    [
      'a host given as a query parameter',
      { DATABASE_URL: 'postgresql://erp:secret-pw@localhost/erp?host=10.0.0.4' },
    ],
    ['an unknown target', { ...local, SVP_TARGET: 'prod' }],
    ['no database URL', {}],
  ])('refuses %s, without printing a password', (_name, env) => {
    const result = checkTarget(env);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('secret-pw');
  });
});
