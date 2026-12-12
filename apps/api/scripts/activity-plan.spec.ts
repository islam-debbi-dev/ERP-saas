import { algiers, allocate, prng, splitLines } from '../prisma/seed-svp/activity-plan';

const total = (lines: { qty: number }[]): number => lines.reduce((n, l) => n + l.qty, 0);

describe('SVP activity plan helpers', () => {
  it('allocates integers that add up, by largest remainder', () => {
    expect(allocate(10, [1, 1, 1])).toEqual([4, 3, 3]);
    expect(allocate(7, [0, 2, 1])).toEqual([0, 5, 2]);
    expect(() => allocate(3, [0, 0])).toThrow('no weight');
  });

  it('splits every product over the BL and leaves none empty', () => {
    const quantities = [
      { productId: 'a', qty: 3 },
      { productId: 'b', qty: 9 },
    ];
    const bls = splitLines(quantities, 12, prng('x'));
    expect(bls).toHaveLength(12);
    for (const bl of bls) expect(total(bl)).toBe(1);
    const sum = (id: string): number => total(bls.flat().filter((l) => l.productId === id));
    expect([sum('a'), sum('b')]).toEqual([3, 9]);
  });

  it('gives the same split for the same seed', () => {
    const quantities = [{ productId: 'a', qty: 50 }];
    expect(splitLines(quantities, 7, prng('d'))).toEqual(splitLines(quantities, 7, prng('d')));
  });

  it('refuses more BL than caisses', () => {
    expect(() => splitLines([{ productId: 'a', qty: 2 }], 3, prng('x'))).toThrow('2 caisses');
  });

  it('turns an Algiers time into UTC', () => {
    expect(algiers('2019-10-01', 8 * 60)).toBe('2019-10-01T07:00:00.000Z');
    expect(algiers('2019-01-01', 0)).toBe('2018-12-31T23:00:00.000Z');
  });
});
