/** The speed stack of test 37 part C: restart Postgres and the API, log in, time a GET. */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { openSync, readFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { fileURLToPath } from 'node:url';
import { PASSWORD } from '../lib/audit.ts';
import { API, ARTIFACTS } from '../lib/config.ts';
import { call } from '../lib/http.ts';
import { type PerfTenant, type Who } from './stats-endpoints.ts';

export const CONTAINER = 't37-perf-db';
export const OUT = `${ARTIFACTS}test-37/perf/`;
const STACK = fileURLToPath(new URL('./stack.sh', import.meta.url));
// The same secret across restarts, so the tokens of the first login stay valid.
const SECRET = randomBytes(32).toString('hex');
let api: ChildProcess | null = null;

export const fixture = (): PerfTenant[] =>
  (
    JSON.parse(readFileSync(new URL('../.auth/stats-perf.json', import.meta.url), 'utf8')) as {
      tenants: PerfTenant[];
    }
  ).tenants;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function stopApi(): Promise<void> {
  if (!api) return;
  const child = api;
  api = null;
  const gone = new Promise((r) => child.once('exit', r));
  child.kill('SIGTERM');
  await gone;
}

export async function startApi(): Promise<void> {
  const log = openSync(`${OUT}api.log`, 'a');
  api = spawn(STACK, ['api'], {
    env: { ...process.env, E2E_JWT_ACCESS_SECRET: SECRET },
    stdio: ['ignore', log, log],
  });
  for (let i = 0; i < 300; i++) {
    try {
      if ((await fetch(`${API}/health`)).ok) return;
    } catch {
      /* not listening yet */
    }
    await pause(100);
  }
  throw new Error('the API did not answer /health in 30 s (see api.log)');
}

/** Cold: Postgres restarted (empty shared buffers, no backend caches) and a new API process. */
export async function restartCold(): Promise<void> {
  await stopApi();
  execFileSync('docker', ['restart', CONTAINER], { stdio: 'ignore' });
  for (let i = 0; i < 300; i++) {
    try {
      execFileSync('docker', ['exec', CONTAINER, 'pg_isready', '-h', '127.0.0.1', '-U', 'erp'], {
        stdio: 'ignore',
      });
      break;
    } catch {
      await pause(100);
    }
  }
  await startApi();
}

export async function ownerToken(t: PerfTenant): Promise<string> {
  return (await tokens(t, ['owner'])).owner;
}

export async function tokens(t: PerfTenant, only?: Who[]): Promise<Record<Who, string>> {
  const login = async (email: string, who: Who) =>
    only && !only.includes(who)
      ? ''
      : (
          await call<{ accessToken: string }>('/auth/login', {
            method: 'POST',
            body: { email, password: PASSWORD },
            headers: { 'X-Client-Type': 'native' },
          })
        ).body.accessToken;
  return {
    owner: await login(t.ownerEmail, 'owner'),
    supervisor: await login(t.supervisorEmail, 'supervisor'),
    area: await login(t.areaEmail, 'area'),
    seller: await login(t.sellerEmail, 'seller'),
  };
}

export interface Timed {
  ms: number;
  status: number;
  bytes: number;
  head: string;
}

export async function timed(path: string, token: string, init: RequestInit = {}): Promise<Timed> {
  const start = performance.now();
  try {
    const res = await fetch(`${API}${path}`, {
      ...init,
      signal: AbortSignal.timeout(180_000),
      headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
    });
    const body = Buffer.from(await res.arrayBuffer());
    return {
      ms: performance.now() - start,
      status: res.status,
      bytes: body.length,
      head: res.ok ? '' : body.toString('utf8').slice(0, 300),
    };
  } catch (err) {
    // A request over 180 s counts as a failure of its own (status 0), not as a crash.
    return { ms: performance.now() - start, status: 0, bytes: 0, head: String(err).slice(0, 200) };
  }
}

/** Nearest-rank percentile (the p95 of 10 runs is the slowest one). */
export function pct(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!);
}

export const load = () => Number(loadavg()[0]!.toFixed(1));
