import { PrintSlots } from './print-slots';

describe('PrintSlots', () => {
  it('runs at most `max` tasks at once, in order, and a failure frees its slot', async () => {
    const slots = new PrintSlots(2);
    let running = 0;
    let peak = 0;
    const started: number[] = [];
    const results = await Promise.allSettled(
      [0, 1, 2, 3, 4, 5].map((i) =>
        slots.run(async () => {
          started.push(i);
          peak = Math.max(peak, ++running);
          await new Promise((r) => setTimeout(r, 5));
          running--;
          if (i === 1) throw new Error('render failed');
          return i;
        }),
      ),
    );
    expect(peak).toBe(2);
    expect(started).toEqual([0, 1, 2, 3, 4, 5]);
    expect(results.map((r) => r.status)).toEqual([
      'fulfilled',
      'rejected',
      'fulfilled',
      'fulfilled',
      'fulfilled',
      'fulfilled',
    ]);
    await expect(slots.run(() => Promise.resolve('free'))).resolves.toBe('free');
  });
});
