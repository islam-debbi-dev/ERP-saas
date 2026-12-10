import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_KEYS, loadConfig } from './app-config';

const repoRoot = join(__dirname, '../../../..');
const read = (rel: string): string => readFileSync(join(repoRoot, rel), 'utf8');

/** Keys under `environment:` of the `api:` service in the production compose file. */
function composeApiEnvKeys(): string[] {
  const lines = read('infra/deploy/compose.yml').split('\n');
  const start = lines.findIndex((l) => /^ {2}api:\s*$/.test(l));
  if (start < 0) throw new Error('api service not found in compose.yml');
  const keys: string[] = [];
  let inEnv = false;
  for (const line of lines.slice(start + 1)) {
    if (/^ {2}\S/.test(line)) break; // next service
    if (/^ {4}environment:\s*$/.test(line)) {
      inEnv = true;
      continue;
    }
    if (inEnv && /^ {4}\S/.test(line)) break; // next key of the service
    const m = inEnv ? /^ {6}([A-Z][A-Z0-9_]*):/.exec(line) : null;
    if (m?.[1]) keys.push(m[1]);
  }
  return keys;
}

/** The `db:` service of the production compose file. */
function composeDbService(): string {
  const m = /^ {2}db:\n([\s\S]*?)^ {2}\S/m.exec(read('infra/deploy/compose.yml'));
  if (!m?.[1]) throw new Error('db service not found in compose.yml');
  return m[1];
}

/** Keys listed between the dev-only markers of the runbook. */
function devOnlyKeys(): string[] {
  const md = read('docs/runbook.md');
  const m = /<!-- dev-only-env:start -->([\s\S]*?)<!-- dev-only-env:end -->/.exec(md);
  const body = m?.[1];
  if (body === undefined) throw new Error('dev-only-env markers not found in docs/runbook.md');
  return [...body.matchAll(/^- `([A-Z][A-Z0-9_]*)`:/gm)].flatMap((x) => (x[1] ? [x[1]] : []));
}

describe('env drift', () => {
  it('every schema key reaches the production api or is listed as dev only', () => {
    const covered = new Set([...composeApiEnvKeys(), ...devOnlyKeys()]);
    const missing = CONFIG_KEYS.filter((k) => !covered.has(k));
    expect(missing).toEqual([]);
  });

  it('keeps the platform AI settings out of the production compose', () => {
    const keys = composeApiEnvKeys();
    for (const k of ['AI_PROVIDER', 'AI_MODEL', 'AI_API_KEY', 'AI_BASE_URL']) {
      expect(keys).not.toContain(k);
    }
  });

  // 37-C1: without these, ten large statistics queries at once fail with SQLSTATE 53100.
  it('keeps the shared memory and the parallel cap of the production db', () => {
    const db = composeDbService();
    const shm = /^ {4}shm_size: (?:\$\{PG_SHM_SIZE:-)?(\d+)(mb|gb)/m.exec(db);
    expect(shm).not.toBeNull();
    expect(Number(shm![1]) * (shm![2] === 'gb' ? 1024 : 1)).toBeGreaterThanOrEqual(512);
    expect(db).toMatch(/^ {6}- max_parallel_workers_per_gather=/m);
    expect(db).toMatch(/^ {6}- max_parallel_workers=/m);
  });

  it('lists only real schema keys as dev only', () => {
    expect(devOnlyKeys().filter((k) => !CONFIG_KEYS.includes(k))).toEqual([]);
  });

  it('refuses an empty environment and names the required keys', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL[\s\S]*JWT_ACCESS_SECRET/);
  });
});
