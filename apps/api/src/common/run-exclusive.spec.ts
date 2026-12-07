import { JobLockService, type LockClient } from './run-exclusive';
import type { AppConfig } from '../config/app-config';

class FakeDb {
  held = new Set<string>();
  ended = 0;
  unlocked: string[] = [];
  failUnlock = false;
  failConnect = false;
}

class FakeLockService extends JobLockService {
  constructor(private readonly db: FakeDb) {
    super({ DATABASE_URL: 'x' } as AppConfig);
  }
  protected override createClient(): LockClient {
    const db = this.db;
    return {
      connect: () =>
        db.failConnect ? Promise.reject(new Error('connect boom')) : Promise.resolve(),
      query: (text: string, values?: unknown[]) => {
        const name = String(values?.[0]);
        if (text.includes('pg_try_advisory_lock')) {
          const free = !db.held.has(name);
          if (free) db.held.add(name);
          return Promise.resolve({ rows: [{ locked: free }] });
        }
        if (db.failUnlock) return Promise.reject(new Error('unlock boom'));
        db.held.delete(name);
        db.unlocked.push(name);
        return Promise.resolve({ rows: [{}] });
      },
      end: () => {
        db.ended++;
        return Promise.resolve();
      },
    };
  }
}

const gate = () => {
  let open!: () => void;
  const p = new Promise<void>((r) => (open = r));
  return { p, open };
};

describe('JobLockService.runExclusive', () => {
  it('runs fn once for two concurrent callers on the same name', async () => {
    const db = new FakeDb();
    const svc = new FakeLockService(db);
    const g = gate();
    const fn = jest.fn(async () => {
      await g.p;
      return 7;
    });
    const first = svc.runExclusive('job:a', fn);
    const second = await svc.runExclusive('job:a', fn);
    g.open();
    expect(second).toEqual({ ran: false });
    expect(await first).toEqual({ ran: true, value: 7 });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('rethrows fn error, unlocks, ends, and the next call runs', async () => {
    const db = new FakeDb();
    const svc = new FakeLockService(db);
    await expect(
      svc.runExclusive('job:a', () => Promise.reject(new Error('fn boom'))),
    ).rejects.toThrow('fn boom');
    expect(db.unlocked).toEqual(['job:a']);
    expect(db.ended).toBe(1);
    expect(await svc.runExclusive('job:a', () => Promise.resolve(1))).toEqual({
      ran: true,
      value: 1,
    });
  });

  it('an unlock error never hides the fn error', async () => {
    const db = new FakeDb();
    db.failUnlock = true;
    const svc = new FakeLockService(db);
    await expect(
      svc.runExclusive('job:a', () => Promise.reject(new Error('fn boom'))),
    ).rejects.toThrow('fn boom');
    expect(db.ended).toBe(1);
  });

  it('a failed connect still ends the client and throws', async () => {
    const db = new FakeDb();
    db.failConnect = true;
    const svc = new FakeLockService(db);
    const fn = jest.fn(() => Promise.resolve(1));
    await expect(svc.runExclusive('job:a', fn)).rejects.toThrow('connect boom');
    expect(db.ended).toBe(1);
    expect(fn).not.toHaveBeenCalled();
    expect(db.unlocked).toEqual([]);
  });

  it('different names do not block each other', async () => {
    const db = new FakeDb();
    const svc = new FakeLockService(db);
    const g = gate();
    const first = svc.runExclusive('job:a', () => g.p);
    const other = await svc.runExclusive('job:b', () => Promise.resolve('b'));
    g.open();
    await first;
    expect(other).toEqual({ ran: true, value: 'b' });
  });
});
