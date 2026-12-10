import { ErrorCode } from '@erp/shared';
import { StatsLimiter } from './stats-limiter';

const make = (max: number, timeoutMs = 1000) =>
  new StatsLimiter({ STATS_MAX_CONCURRENT: max, STATS_QUEUE_TIMEOUT_MS: timeoutMs });
const tick = () => new Promise((r) => setImmediate(r));

describe('StatsLimiter', () => {
  it('never runs more than the limit, and serves waiters in arrival order', async () => {
    const limiter = make(2);
    let running = 0;
    let peak = 0;
    const started: number[] = [];
    await Promise.all(
      Array.from({ length: 8 }, async (_, i) => {
        const release = await limiter.acquire();
        started.push(i);
        peak = Math.max(peak, ++running);
        await tick();
        running--;
        release();
      }),
    );
    expect(peak).toBe(2);
    expect(started).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(limiter.waiting).toBe(0);
  });

  it('frees the slot when the work throws, and a second release does nothing', async () => {
    const limiter = make(1);
    const work = async () => {
      const release = await limiter.acquire();
      try {
        throw new Error('boom');
      } finally {
        release();
        release();
      }
    };
    await expect(work()).rejects.toThrow('boom');
    const release = await limiter.acquire();
    let second = false;
    void limiter.acquire().then(() => (second = true));
    await tick();
    expect(second).toBe(false);
    release();
    await tick();
    expect(second).toBe(true);
  });

  it('answers STATS_BUSY after the timeout and leaves no waiter behind', async () => {
    const limiter = make(1, 20);
    const release = await limiter.acquire();
    await expect(limiter.acquire()).rejects.toMatchObject({ code: ErrorCode.STATS_BUSY });
    expect(limiter.waiting).toBe(0);
    release();
    // The timed out waiter did not take the freed slot.
    (await limiter.acquire())();
  });

  it('drops a waiter whose client left', async () => {
    const limiter = make(1);
    const release = await limiter.acquire();
    const gone = new AbortController();
    const waiter = limiter.acquire(gone.signal);
    gone.abort();
    await expect(waiter).rejects.toMatchObject({ code: ErrorCode.STATS_BUSY });
    expect(limiter.waiting).toBe(0);
    await expect(limiter.acquire(gone.signal)).rejects.toMatchObject({
      code: ErrorCode.STATS_BUSY,
    });
    release();
  });
});
