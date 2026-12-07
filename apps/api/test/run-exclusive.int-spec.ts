import type { AppConfig } from '../src/config/app-config';
import { JobLockService } from '../src/common/run-exclusive';
import { loadTestEnv } from './load-test-env';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('runExclusive against a real Postgres', () => {
  const svc = new JobLockService({ DATABASE_URL: loadTestEnv().app } as AppConfig);

  it('lets one of two concurrent callers run, then frees the lock', async () => {
    const name = `job:test-${Date.now()}`;
    let runs = 0;
    const hold = async () => {
      runs++;
      await sleep(200);
      return 'done';
    };
    const [a, b] = await Promise.all([svc.runExclusive(name, hold), svc.runExclusive(name, hold)]);
    expect([a.ran, b.ran].sort()).toEqual([false, true]);
    expect(runs).toBe(1);
    const third = await svc.runExclusive(name, hold);
    expect(third).toEqual({ ran: true, value: 'done' });
    expect(runs).toBe(2);
  });
});
