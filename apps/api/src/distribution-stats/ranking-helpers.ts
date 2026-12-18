import {
  achievementPercent,
  compareFigures,
  compareRank,
  ErrorCode,
  money,
  type RankFigures,
  toMoneyString,
} from '@erp/shared';
import { AppException } from '../common/app-exception';
import { type StatsRow } from './stats-query.service';

/** The one figure the tops are ranked on: CA TTC. */
export const CA = 'caTtc';

/** The value of a measure of each keyed row; a row without a key (a "Sans ...") is left out. */
export function valuesByKey(rows: StatsRow[], measure: string = CA): Map<string, string> {
  return new Map(
    rows.flatMap((r) =>
      r.keys[0] ? [[r.keys[0], r.cells.find((c) => c.measure === measure)?.value ?? '0.00']] : [],
    ),
  );
}

/** A row's CA, its objective and the % of it; the objective counts only when it is positive. */
export interface ObjectiveFigure extends RankFigures {
  id: string;
  objectif: string | null;
}

export function objectiveFigure(
  id: string,
  ca: ReadonlyMap<string, string>,
  objective: ReadonlyMap<string, string>,
): ObjectiveFigure {
  const ttc = toMoneyString(ca.get(id) ?? '0');
  const target = objective.get(id);
  const positive = target !== undefined && money(target).gt(0);
  return {
    id,
    ttc,
    objectif: positive ? toMoneyString(target) : null,
    percent: positive ? achievementPercent(ttc, target) : null,
  };
}

/** By % of the objective (those without one last), then CA: the part of the order the figures give. */
export const byFigure = compareFigures;

/** By the figures (`byFigure`), then label, then id; the first `limit` rows only. */
export function rank<T extends RankFigures & { label: string; id: string }>(
  rows: T[],
  limit: number,
): T[] {
  return rows.sort(compareRank).slice(0, limit);
}

/**
 * The ids of the first `limit` rows by the figures. Rows tied with the last one kept stay:
 * their labels decide (see `rank`).
 */
export function keepTop(figures: ObjectiveFigure[], limit: number): string[] {
  const sorted = [...figures].sort(byFigure);
  const edge = sorted[limit - 1];
  return (edge ? sorted.filter((f) => byFigure(f, edge) <= 0) : sorted).map((f) => f.id);
}

interface CursorBody {
  /** Rank of the last row of the page. */
  r: number;
  p: string | null;
  t: string;
  l: string;
  i: string;
}

const cursorError = () =>
  new AppException(ErrorCode.VALIDATION_FAILED, 'Invalid cursor', {
    issues: [{ path: 'cursor', code: 'invalid_cursor', message: 'invalid_cursor' }],
  });

/** An opaque cursor: the last row of the page (its figures, label, id) and its rank. */
export function encodeCursor(body: CursorBody): string {
  return Buffer.from(JSON.stringify(body)).toString('base64url');
}

export function decodeCursor(text: string): CursorBody {
  try {
    const body = JSON.parse(Buffer.from(text, 'base64url').toString('utf8')) as Partial<CursorBody>;
    const decimal = /^-?\d+(\.\d+)?$/;
    if (
      !Number.isInteger(body.r) ||
      (body.r as number) < 0 ||
      (body.p !== null && !(typeof body.p === 'string' && decimal.test(body.p))) ||
      typeof body.t !== 'string' ||
      !decimal.test(body.t) ||
      typeof body.l !== 'string' ||
      typeof body.i !== 'string'
    ) {
      throw cursorError();
    }
    return body as CursorBody;
  } catch (error) {
    throw error instanceof AppException ? error : cursorError();
  }
}

export interface RankedPage<T, F> {
  rows: { item: T; facts: F; rank: number }[];
  nextCursor: string | null;
}

/**
 * One page of a board, by keyset: each row of the board comes exactly once over the pages,
 * in the order of `compareRank`. Only the figures are sorted for the whole board; the facts
 * (label, holder...) are read for the window of the page, plus the rows tied with its edges,
 * because the label decides between equal figures.
 */
export async function pageRanked<
  T extends RankFigures & { id: string },
  F extends { label: string },
>(
  items: readonly T[],
  options: {
    limit: number;
    cursor?: string;
    facts: (ids: string[]) => Promise<Map<string, F>>;
  },
): Promise<RankedPage<T, F>> {
  const sorted = [...items].sort((a, b) => byFigure(a, b) || a.id.localeCompare(b.id));
  const cursor = options.cursor ? decodeCursor(options.cursor) : null;
  const sameFigures = (a: RankFigures, b: RankFigures) => byFigure(a, b) === 0;

  // The first row not strictly before the cursor's figures: its tie group may hold rows
  // already given (a smaller label) and rows still to give.
  let start = 0;
  if (cursor) {
    const at = { percent: cursor.p, ttc: cursor.t };
    start = sorted.findIndex((r) => byFigure(r, at) >= 0);
    if (start === -1) start = sorted.length;
  }
  let tie = start;
  while (tie < sorted.length && sameFigures(sorted[tie]!, sorted[start]!)) tie += 1;
  let end = Math.min(sorted.length, start + (tie - start) + options.limit);
  while (end < sorted.length && end > 0 && sameFigures(sorted[end]!, sorted[end - 1]!)) end += 1;

  const window = sorted.slice(start, end);
  const facts = await options.facts(window.map((r) => r.id));
  let ordered = window
    .flatMap((item) => {
      const fact = facts.get(item.id);
      return fact ? [{ item, facts: fact, label: fact.label }] : [];
    })
    .sort((a, b) => compareRank({ ...a.item, label: a.label }, { ...b.item, label: b.label }));
  if (cursor) {
    const after = { percent: cursor.p, ttc: cursor.t, label: cursor.l, id: cursor.i };
    ordered = ordered.filter((r) => compareRank({ ...r.item, label: r.label }, after) > 0);
  }
  const page = ordered.slice(0, options.limit);
  const more = ordered.length > options.limit || end < sorted.length;
  const base = cursor?.r ?? 0;
  const last = page.at(-1);
  return {
    rows: page.map((r, index) => ({ item: r.item, facts: r.facts, rank: base + index + 1 })),
    nextCursor:
      more && last
        ? encodeCursor({
            r: base + page.length,
            p: last.item.percent,
            t: last.item.ttc,
            l: last.label,
            i: last.item.id,
          })
        : null,
  };
}
