import { AppException } from '../common/app-exception';
import {
  decodeCursor,
  encodeCursor,
  keepTop,
  objectiveFigure,
  pageRanked,
  rank,
  valuesByKey,
} from './ranking-helpers';

const item = (id: string, percent: string | null, ttc: string) => ({ id, percent, ttc });
const labelled = (labels: Record<string, string>) => (ids: string[]) =>
  Promise.resolve(new Map(ids.map((id) => [id, { label: labels[id] ?? id }])));

describe('ranking helpers', () => {
  it('reads an objective only when it is positive', () => {
    const ca = new Map([
      ['a', '50'],
      ['b', '10'],
    ]);
    const objective = new Map([
      ['a', '200'],
      ['b', '0'],
    ]);
    expect(objectiveFigure('a', ca, objective)).toEqual({
      id: 'a',
      ttc: '50.00',
      objectif: '200.00',
      percent: '25.0',
    });
    expect(objectiveFigure('b', ca, objective)).toMatchObject({ objectif: null, percent: null });
    expect(objectiveFigure('c', ca, objective)).toMatchObject({ ttc: '0.00', percent: null });
  });

  it('keeps the rows tied with the last one kept, and ranks the first rows only', () => {
    const figures = [
      objectiveFigure('a', new Map([['a', '30']]), new Map()),
      objectiveFigure('b', new Map([['b', '20']]), new Map()),
      objectiveFigure('c', new Map([['c', '20']]), new Map()),
      objectiveFigure('d', new Map([['d', '10']]), new Map()),
    ];
    expect(keepTop(figures, 2).sort()).toEqual(['a', 'b', 'c']);
    const rows = rank(
      [
        { id: 'c', label: 'Z', percent: null, ttc: '20.00' },
        { id: 'b', label: 'A', percent: null, ttc: '20.00' },
        { id: 'a', label: 'M', percent: null, ttc: '30.00' },
      ],
      2,
    );
    expect(rows.map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('skips the row without a key', () => {
    const rows = [
      { keys: ['x'], cells: [{ measure: 'caTtc', value: '5.00' }] },
      { keys: [null], cells: [{ measure: 'caTtc', value: '9.00' }] },
    ] as never;
    expect([...valuesByKey(rows)]).toEqual([['x', '5.00']]);
  });

  it('refuses a cursor it did not write', () => {
    for (const bad of ['', 'x', Buffer.from('{"r":1}').toString('base64url')]) {
      expect(() => decodeCursor(bad)).toThrow(AppException);
    }
    const body = { r: 3, p: '10.0', t: '5.00', l: 'A', i: 'x' };
    expect(decodeCursor(encodeCursor(body))).toEqual(body);
  });

  describe('pageRanked', () => {
    // Ten rows: three tie on the figures (b, c, d) and are ordered by label, then id.
    const items = [
      item('a', '90.0', '1.00'),
      item('b', '50.0', '5.00'),
      item('c', '50.0', '5.00'),
      item('d', '50.0', '5.00'),
      item('e', '40.0', '5.00'),
      item('f', null, '9.00'),
      item('g', null, '9.00'),
      item('h', null, '2.00'),
    ];
    // d < c < b by label.
    const facts = labelled({ b: 'Zed', c: 'Mid', d: 'Alpha', f: 'Same', g: 'Same' });
    const expected = ['a', 'd', 'c', 'b', 'e', 'f', 'g', 'h'];

    it.each([1, 2, 3, 4, 8, 100])('gives every row once, in order, at %i a page', async (limit) => {
      const seen: string[] = [];
      const ranks: number[] = [];
      let cursor: string | undefined;
      for (let guard = 0; guard < 20; guard += 1) {
        const page = await pageRanked(items, { limit, cursor, facts });
        expect(page.rows.length).toBeLessThanOrEqual(limit);
        seen.push(...page.rows.map((r) => r.item.id));
        ranks.push(...page.rows.map((r) => r.rank));
        if (!page.nextCursor) break;
        cursor = page.nextCursor;
      }
      expect(seen).toEqual(expected);
      expect(ranks).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    });

    it('reads facts for the window only, not for the whole board', async () => {
      const asked: string[][] = [];
      await pageRanked(items, {
        limit: 2,
        facts: async (ids) => {
          asked.push(ids);
          return facts(ids);
        },
      });
      // a, then the whole tie group of the edge (b, c, d); never the rest.
      expect(asked).toHaveLength(1);
      expect(asked[0]!.sort()).toEqual(['a', 'b', 'c', 'd']);
    });

    it('is empty and without a next page on an empty board', async () => {
      expect(await pageRanked([], { limit: 5, facts })).toEqual({ rows: [], nextCursor: null });
    });
  });
});
