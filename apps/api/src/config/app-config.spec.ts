import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXAMPLE_SECRETS, loadConfig } from './app-config';

const EXAMPLE_JWT = 'change-me-local-only-secret-32chars-min';
const production: NodeJS.ProcessEnv = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://erp_app:x@db:5432/erp',
  JWT_ACCESS_SECRET: 'a-real-secret-that-no-example-file-prints-0123',
  COOKIE_SECURE: 'true',
};

describe('production configuration (audit-02 B-12)', () => {
  it('accepts a real secret and a Secure cookie', () => {
    expect(loadConfig(production)).toMatchObject({ NODE_ENV: 'production', COOKIE_SECURE: true });
  });

  it.each([undefined, '', 'false'])('refuses COOKIE_SECURE=%p', (value) => {
    expect(() => loadConfig({ ...production, COOKIE_SECURE: value })).toThrow(/COOKIE_SECURE/);
  });

  it.each([
    ['JWT_ACCESS_SECRET', EXAMPLE_JWT],
    ['SEED_OWNER_PASSWORD', 'Demo1234!'],
    ['POSTGRES_PASSWORD', 'erp'],
    ['APP_DB_PASSWORD', 'erp_app'],
  ])('refuses the example %s, naming it without printing it', (key, value) => {
    let message = '';
    try {
      loadConfig({ ...production, [key]: value });
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain(key);
    expect(message.split(/\s+/)).not.toContain(value);
  });

  it.each(['development', 'test'])('leaves %s alone', (NODE_ENV) => {
    const env = { ...production, NODE_ENV, COOKIE_SECURE: 'false', JWT_ACCESS_SECRET: EXAMPLE_JWT };
    expect(() => loadConfig(env)).not.toThrow();
  });
});

const ENV_EXAMPLES = [
  '.env.example',
  'apps/api/.env.example',
  'apps/web/.env.example',
  'infra/.env.stack.example',
  'infra/deploy/env.example',
];
/** Named like a secret, but a duration, a size or a format. */
const NOT_SECRETS = [
  'ACCESS_TOKEN_TTL_SECONDS',
  'REFRESH_TOKEN_TTL_DAYS',
  'AI_MAX_OUTPUT_TOKENS',
  'WALG_LIBSODIUM_KEY_TRANSFORM',
];

describe('env example files', () => {
  it.each(ENV_EXAMPLES)('%s holds no secret missing from EXAMPLE_SECRETS', (file) => {
    const text = readFileSync(join(__dirname, '../../../..', file), 'utf8');
    const unlisted = [...text.matchAll(/^([A-Z0-9_]+)=(.*)$/gm)]
      .map(([, key = '', value = '']) => ({ key, value: value.trim() }))
      .filter(({ key }) => /SECRET|PASSWORD|KEY|TOKEN/.test(key) && !NOT_SECRETS.includes(key))
      .filter(({ key, value }) => value !== '' && EXAMPLE_SECRETS[key] !== value)
      .map(({ key }) => key);
    expect(unlisted).toEqual([]);
  });
});
