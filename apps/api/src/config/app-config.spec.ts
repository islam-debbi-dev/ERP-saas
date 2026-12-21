import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXAMPLE_SECRETS, loadConfig, softwareVersion } from './app-config';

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

describe('softwareVersion', () => {
  const base = { DATABASE_URL: 'postgresql://x', JWT_ACCESS_SECRET: 'x'.repeat(32) };
  const of = (env: NodeJS.ProcessEnv) => softwareVersion(loadConfig({ ...base, ...env }));

  it('is APP_VERSION when set', () => {
    expect(of({ APP_VERSION: '2026.12.20-0b1d183', SENTRY_RELEASE: 'abcdef0123' })).toBe(
      '2026.12.20-0b1d183',
    );
  });
  it('is dev-<7 characters of the sha> without APP_VERSION, and an empty one counts as unset', () => {
    expect(of({ SENTRY_RELEASE: '0b1d183ffee' })).toBe('dev-0b1d183');
    expect(of({ APP_VERSION: '', SENTRY_RELEASE: '0b1d183ffee' })).toBe('dev-0b1d183');
  });
  it('is dev-unknown with nothing, or with the image default "dev"', () => {
    expect(of({})).toBe('dev-unknown');
    expect(of({ SENTRY_RELEASE: 'dev' })).toBe('dev-unknown');
  });
  it('never passes 40 characters', () => {
    expect(() => of({ APP_VERSION: 'v'.repeat(41) })).toThrow();
  });
});

describe('mobile self-update settings', () => {
  const url = 'https://app.debvora.com/downloads/debvora-latest.apk';
  const load = (vars: NodeJS.ProcessEnv) => () => loadConfig({ ...production, ...vars });

  it('is off when nothing, or only empty values, are set', () => {
    const config = loadConfig({
      ...production,
      MOBILE_LATEST_VERSION: '',
      MOBILE_MIN_VERSION: '',
      MOBILE_APK_URL: '',
      MOBILE_RELEASE_NOTES: '',
    });
    expect(config.MOBILE_LATEST_VERSION).toBeUndefined();
    expect(config.MOBILE_MIN_VERSION).toBeUndefined();
    expect(config.MOBILE_APK_URL).toBeUndefined();
    expect(config.MOBILE_RELEASE_NOTES).toBeUndefined();
  });

  it.each([
    ['1.9.0', '1.10.0'],
    ['1.10.0', '1.10.0'],
    ['1.99.99', '2.0.0'],
  ])('accepts min %s with latest %s', (min, latest) => {
    const vars = { MOBILE_MIN_VERSION: min, MOBILE_LATEST_VERSION: latest, MOBILE_APK_URL: url };
    expect(load(vars)).not.toThrow();
  });

  it.each([
    ['1.10.0', '1.9.0'],
    ['2.0.0', '1.99.99'],
    ['1.0.1', '1.0.0'],
  ])('refuses min %s newer than latest %s', (min, latest) => {
    const vars = { MOBILE_MIN_VERSION: min, MOBILE_LATEST_VERSION: latest, MOBILE_APK_URL: url };
    expect(load(vars)).toThrow(/MOBILE_MIN_VERSION must not be newer than MOBILE_LATEST_VERSION/);
  });

  it('refuses a minimum without a latest version, in development too', () => {
    const vars = { NODE_ENV: 'development', MOBILE_MIN_VERSION: '1.0.0', MOBILE_APK_URL: url };
    expect(load(vars)).toThrow(/MOBILE_MIN_VERSION needs MOBILE_LATEST_VERSION/);
  });

  it('refuses a latest version with nothing to download', () => {
    expect(load({ MOBILE_LATEST_VERSION: '1.2.0' })).toThrow(/needs MOBILE_APK_URL/);
  });

  it.each(['1.2', '1.2.3+4', 'v1.2.3', 'latest'])('refuses the version %s', (version) => {
    const vars = { MOBILE_LATEST_VERSION: version, MOBILE_APK_URL: url };
    expect(load(vars)).toThrow(/MOBILE_LATEST_VERSION/);
  });

  it.each(['http://app.debvora.com/a.apk', 'ftp://x/a.apk', '/downloads/a.apk'])(
    'refuses the APK URL %s',
    (value) => {
      expect(load({ MOBILE_APK_URL: value })).toThrow(/MOBILE_APK_URL/);
    },
  );

  it('refuses release notes over 500 characters', () => {
    expect(load({ MOBILE_RELEASE_NOTES: 'a'.repeat(500) })).not.toThrow();
    expect(load({ MOBILE_RELEASE_NOTES: 'a'.repeat(501) })).toThrow(/MOBILE_RELEASE_NOTES/);
  });
});
