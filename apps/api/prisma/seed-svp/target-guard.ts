/**
 * Which database and API the SVP seed scripts may write to (local test data only, plus one
 * named staging target). Pure: the caller does the staging health call and the typed
 * confirmation. Never puts a URL or a password in a message: host and port only.
 */

export type SeedTarget = 'local' | 'staging';

export type TargetCheck =
  | { ok: true; target: SeedTarget; dbHost: string; dbPort: string; apiUrl: string }
  | { ok: false; error: string };

export const DEFAULT_API_URL = 'http://localhost:3001';
export const STAGING_API_URL = 'https://staging.debvora.com/api';
/** The local end of the SSH tunnel to the staging database. */
export const STAGING_DB_PORT = '15432';

/** `db` is the compose service name. */
const LOCAL_DB_HOSTS = ['localhost', '127.0.0.1', 'db'];
const FORBIDDEN = ['neon', 'vercel', 'aws'];
const STAGING_FORBIDDEN = ['app.debvora.com', 'production', ...FORBIDDEN];
const DB_VARIABLES = ['DATABASE_URL', 'DATABASE_URL_MIGRATE'] as const;

type Env = Readonly<Record<string, string | undefined>>;

const refuse = (error: string): TargetCheck => ({ ok: false, error });

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

export function checkTarget(env: Env): TargetCheck {
  const target = env['SVP_TARGET'] || 'local';
  if (target !== 'local' && target !== 'staging') {
    return refuse('SVP_TARGET must be "local" or "staging"');
  }
  if (!env['DATABASE_URL']) return refuse('DATABASE_URL is not set');
  const apiUrl = env['API_URL'] || (target === 'local' ? DEFAULT_API_URL : '');

  const forbidden = target === 'staging' ? STAGING_FORBIDDEN : FORBIDDEN;
  for (const name of [...DB_VARIABLES, 'API_URL']) {
    const value = (name === 'API_URL' ? apiUrl : (env[name] ?? '')).toLowerCase();
    const word = forbidden.find((w) => value.includes(w));
    if (word) return refuse(`${name} contains "${word}"`);
  }

  // The seed writes through DATABASE_URL_MIGRATE when it is set: both must pass.
  let db: { host: string; port: string } | null = null;
  for (const name of DB_VARIABLES) {
    const value = env[name];
    if (!value) continue;
    const url = parse(value);
    if (!url || !['postgresql:', 'postgres:'].includes(url.protocol)) {
      return refuse(`${name} is not a PostgreSQL URL`);
    }
    // node-postgres lets these query parameters replace the host in the URL.
    if (['host', 'hostaddr', 'port'].some((p) => url.searchParams.has(p))) {
      return refuse(`${name} must not set host or port as a query parameter`);
    }
    const port = url.port || '5432';
    const where = `${name} points to ${url.hostname}:${port}`;
    if (target === 'staging') {
      if (url.hostname !== '127.0.0.1' || port !== STAGING_DB_PORT) {
        return refuse(`${where}; staging needs 127.0.0.1:${STAGING_DB_PORT}`);
      }
    } else {
      if (!LOCAL_DB_HOSTS.includes(url.hostname)) return refuse(`${where}, not a local database`);
      if (port === STAGING_DB_PORT) return refuse(`${where}, the staging tunnel port`);
    }
    // The last one read is DATABASE_URL_MIGRATE when set, the one the seed writes through.
    db = { host: url.hostname, port };
  }
  if (!db) return refuse('DATABASE_URL is not set');

  if (target === 'staging') {
    if (apiUrl !== STAGING_API_URL) return refuse(`API_URL must be exactly ${STAGING_API_URL}`);
    const password = env['SEED_OWNER_PASSWORD'];
    if (!password || password === 'Demo1234!') {
      return refuse('SEED_OWNER_PASSWORD must be set and must not be the demo password');
    }
  } else {
    const api = parse(apiUrl);
    if (!api || api.protocol !== 'http:' || api.hostname !== 'localhost' || api.username) {
      return refuse('API_URL must start with http://localhost');
    }
  }
  return { ok: true, target, dbHost: db.host, dbPort: db.port, apiUrl };
}
