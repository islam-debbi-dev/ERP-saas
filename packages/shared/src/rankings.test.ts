import { describe, expect, it } from 'vitest';
import { Role } from './enums';
import {
  compareFigures,
  compareRank,
  rankChange,
  RANKING_BOARDS,
  rankingBoardsFor,
  selectToHelp,
} from './rankings';
import { rankingBoardQuerySchema, rankingsQuerySchema } from './schemas';

const row = (id: string, label: string, percent: string | null, ttc: string) => ({
  id,
  label,
  percent,
  ttc,
});
const order = (rows: ReturnType<typeof row>[]) => [...rows].sort(compareRank).map((r) => r.id);

describe('rankings: order', () => {
  it('ranks by % of the objective, the rows without one after, then by CA', () => {
    expect(
      order([
        row('a', 'A', null, '900.00'),
        row('b', 'B', '80.0', '100.00'),
        row('c', 'C', '120.5', '50.00'),
        row('d', 'D', null, '1000.00'),
      ]),
    ).toEqual(['c', 'b', 'd', 'a']);
  });

  it('a board without objectives is ranked by CA', () => {
    expect(order([row('a', 'A', null, '10.00'), row('b', 'B', null, '30.00')])).toEqual(['b', 'a']);
  });

  it('breaks ties by label, then by id', () => {
    expect(
      order([
        row('3', 'Zed', '50.0', '10.00'),
        row('2', 'Alpha', '50.0', '10.00'),
        row('1', 'Alpha', '50.0', '10.00'),
        row('4', 'Mid', '50.0', '10.00'),
      ]),
    ).toEqual(['1', '2', '4', '3']);
  });

  it('compareFigures is 0 for equal figures whatever the label', () => {
    expect(compareFigures({ percent: '10.0', ttc: '5.00' }, { percent: '10.0', ttc: '5.00' })).toBe(
      0,
    );
    expect(compareFigures({ percent: null, ttc: '5.00' }, { percent: null, ttc: '5.00' })).toBe(0);
  });
});

describe('rankings: change', () => {
  it('is the change of the CA from the previous period', () => {
    expect(rankChange('120.00', '100.00')).toBe('20.0');
    expect(rankChange('80.00', '100.00')).toBe('-20.0');
  });

  it('is null when the previous period is 0, negative or unknown', () => {
    expect(rankChange('80.00', '0.00')).toBeNull();
    expect(rankChange('80.00', '-5.00')).toBeNull();
    expect(rankChange('80.00', undefined)).toBeNull();
  });
});

describe('rankings: toHelp', () => {
  it('keeps the 5 lowest % of the objective, rows without an objective never', () => {
    const rows = [
      row('a', 'A', '90.0', '10.00'),
      row('b', 'B', '10.0', '500.00'),
      row('c', 'C', null, '0.00'),
      row('d', 'D', '10.0', '20.00'),
      row('e', 'E', '0.0', '0.00'),
      row('f', 'F', '55.5', '1.00'),
      row('g', 'G', '120.0', '1.00'),
      row('h', 'H', '30.0', '1.00'),
    ];
    // d before b: same %, the lower CA is further from the goal.
    expect(selectToHelp(rows).map((r) => r.id)).toEqual(['e', 'd', 'b', 'h', 'f']);
    expect(selectToHelp(rows, 2).map((r) => r.id)).toEqual(['e', 'd']);
  });

  it('breaks a full tie by label, then id', () => {
    const rows = [
      row('2', 'B', '10.0', '1.00'),
      row('1', 'B', '10.0', '1.00'),
      row('3', 'A', '10.0', '1.00'),
    ];
    expect(selectToHelp(rows).map((r) => r.id)).toEqual(['3', '1', '2']);
  });
});

describe('rankings: who sees which board', () => {
  it('gives the clients board to the owner and the manager only', () => {
    expect(rankingBoardsFor(Role.OWNER)).toEqual([...RANKING_BOARDS]);
    expect(rankingBoardsFor(Role.MANAGER)).toContain('clients');
    for (const role of [Role.AREA_MANAGER, Role.SUPERVISOR, Role.STOREKEEPER]) {
      expect(rankingBoardsFor(role)).not.toContain('clients');
    }
  });

  it('gives the area posts to the owner and the manager, the supervisor posts also to the chef de zone', () => {
    expect(rankingBoardsFor(Role.AREA_MANAGER)).toContain('supervisorPosts');
    expect(rankingBoardsFor(Role.AREA_MANAGER)).not.toContain('areaPosts');
    expect(rankingBoardsFor(Role.SUPERVISOR)).toEqual([
      'trucks',
      'products',
      'families',
      'communes',
      'wilayas',
      'toHelp',
    ]);
  });
});

describe('rankings: query', () => {
  const base = { from: '2026-11-01', to: '2026-11-30' };

  it('takes the usual filters and ignores compare and groupBy', () => {
    const q = rankingsQuerySchema.parse({ ...base, wilayaCodes: '28,5', compare: 'lastYear' });
    expect(q.wilayaCodes).toEqual([28, 5]);
    expect('compare' in q).toBe(false);
  });

  it('limits a page to 100 rows', () => {
    expect(rankingBoardQuerySchema.parse({ ...base }).limit).toBe(25);
    expect(rankingBoardQuerySchema.safeParse({ ...base, limit: '100' }).success).toBe(true);
    expect(rankingBoardQuerySchema.safeParse({ ...base, limit: '101' }).success).toBe(false);
    expect(rankingBoardQuerySchema.safeParse({ ...base, limit: '0' }).success).toBe(false);
  });
});
