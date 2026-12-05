'use client';

import { useQuery } from '@tanstack/react-query';
import {
  caissesValueString,
  companyRemaining,
  daValueString,
  Feature,
  isFieldSeller,
  money,
  nbBlValueString,
  type ObjectiveScope,
  type ObjectivesDto,
  type PutTargetsInput,
  qty,
  remainingToSplit,
  THOUSANDS_SEPARATOR,
  type TargetsColumnDto,
  type TargetsGridDto,
  type TargetsRowDto,
} from '@erp/shared';
import { api } from './api-client';
import { useFeature } from './auth';
import { wilayaParam, wilayaQuery } from './wilaya-query';

/** Objectifs SVP (phase 40e): the targets grid and the figures against it. */
export const objectiveKeys = {
  all: ['objectives'] as const,
  grid: (period: string, teamOf: string | null) => ['objectives', 'grid', period, teamOf] as const,
  figures: (period: string, scope: string, id: string | null) =>
    ['objectives', 'figures', period, scope, id] as const,
};

const MONTH = /^\d{4}-\d{2}$/;

export function useTargetsGrid(period: string, teamOf: string | null) {
  const on = useFeature(Feature.INCENTIVES);
  return useQuery({
    queryKey: objectiveKeys.grid(period, teamOf),
    queryFn: ({ signal }) =>
      api.request<TargetsGridDto>(`/targets?period=${period}${teamOf ? `&teamOf=${teamOf}` : ''}`, {
        signal,
      }),
    enabled: on && MONTH.test(period),
  });
}

export function useObjectives(
  period: string,
  scope: ObjectiveScope | null,
  id: string | null,
  by: 'carrier' | 'person' = 'carrier',
  wilayaCodes?: readonly number[],
) {
  const on = useFeature(Feature.DISTRIBUTION_STATS);
  const wilayas = wilayaParam(wilayaCodes);
  return useQuery({
    queryKey: [...objectiveKeys.figures(period, scope ?? 'default', id), by, wilayas],
    queryFn: ({ signal }) =>
      api.request<ObjectivesDto>(
        `/stats/objectives?period=${period}${scope ? `&scope=${scope}` : ''}${id ? `&id=${id}` : ''}${by === 'person' ? '&by=person' : ''}${wilayas ? `&${wilayaQuery(wilayaCodes)}` : ''}`,
        { signal },
      ),
    enabled: on && MONTH.test(period),
  });
}

// ---------------------------------------------------------------------------
// Grid model (pure, tested in objectives.test.ts)
// ---------------------------------------------------------------------------

/** Caisses, DA, and Nb BL (the "objectif factures", on the total column only). */
export type Figure = 'C' | 'D' | 'N';
export const DECIMALS: Record<Figure, number> = { C: 3, D: 2, N: 0 };
const FIELD = { C: 'caisses', D: 'da', N: 'nbBl' } as const;
const METRIC = { C: 'CAISSES', D: 'CA_TTC', N: 'NB_BL' } as const;
const FORMAT = { C: caissesValueString, D: daValueString, N: nbBlValueString } as const;

/** The figures a column holds. */
export const figuresOf = (col: Pick<TargetsColumnDto, 'kind'>): readonly Figure[] =>
  col.kind === 'TOTAL' ? ['C', 'D', 'N'] : ['C', 'D'];

/**
 * `t:<id>` is a lead's team target (also "objectif reçu"), `u:<id>` a member's own,
 * `company` the company's own target (the office's company view, phase 40f).
 */
export type RowKey = `t:${string}` | `u:${string}` | 'company';

/** The top line of the grid: the lead's received target, the company's, or none. */
export const topRowOf = (grid: TargetsGridDto): RowKey | null =>
  grid.lead ? `t:${grid.lead.id}` : grid.received ? 'company' : null;

export const rowKeyOf = (r: Pick<TargetsRowDto, 'id' | 'team'>): RowKey =>
  r.team ? `t:${r.id}` : `u:${r.id}`;

/** The key of one typed value. */
export const editKey = (row: RowKey, col: string, fig: Figure): string => `${row}|${col}|${fig}`;

/** A typed value as the API wants it: trimmed, comma as the decimal sign, no spaces. */
export const cleanValue = (v: string): string => v.trim().replace(/\s/g, '').replace(',', '.');

export function isValidValue(fig: Figure, v: string): boolean {
  const c = cleanValue(v);
  if (c === '') return true;
  return FORMAT[fig].safeParse(c).success;
}

/** What the server holds for a cell (null when empty). */
export function savedValue(
  grid: TargetsGridDto,
  row: RowKey,
  col: string,
  fig: Figure,
): string | null {
  const key = FIELD[fig];
  if (row === topRowOf(grid)) return grid.received?.[col]?.[key] ?? null;
  const r = grid.rows.find((x) => rowKeyOf(x) === row);
  return r?.cells[col]?.[key] ?? null;
}

const sameNumber = (a: string, b: string): boolean => {
  if (a === '' || b === '') return a === b;
  return money(a).eq(money(b));
};

/** The value to show: what was typed, else what is saved. */
export function currentValue(
  grid: TargetsGridDto,
  edits: ReadonlyMap<string, string>,
  row: RowKey,
  col: string,
  fig: Figure,
): string {
  const typed = edits.get(editKey(row, col, fig));
  return typed ?? savedValue(grid, row, col, fig) ?? '';
}

export interface PendingCell {
  key: string;
  row: RowKey;
  col: TargetsColumnDto;
  fig: Figure;
  /** null clears the cell. */
  value: string | null;
  valid: boolean;
}

/** The typed values that differ from what is saved, in a stable order. */
export function pendingCells(
  grid: TargetsGridDto,
  edits: ReadonlyMap<string, string>,
): PendingCell[] {
  const cols = new Map(grid.columns.map((c) => [c.key, c]));
  const out: PendingCell[] = [];
  for (const [key, typed] of edits) {
    const [row, colKey, fig] = key.split('|') as [RowKey, string, Figure];
    const col = cols.get(colKey);
    if (!col) continue;
    const next = cleanValue(typed);
    const was = savedValue(grid, row, colKey, fig) ?? '';
    const valid = isValidValue(fig, typed);
    if (valid && sameNumber(next, was)) continue;
    out.push({ key, row, col, fig, value: next === '' ? null : next, valid });
  }
  return out;
}

/** The body of PUT /targets for the pending cells. Nothing is sent for an invalid cell. */
export function putBody(cells: readonly PendingCell[]): PutTargetsInput {
  return {
    cells: cells.map((c) => {
      const id = c.row.slice(2);
      return {
        ...(c.row === 'company'
          ? { company: true as const }
          : c.row.startsWith('u:')
            ? { userId: id }
            : { teamManagerId: id }),
        metric: METRIC[c.fig],
        scope: c.col.scope,
        value: c.value,
      };
    }),
  };
}

/**
 * "Reste à répartir" of a column, live: what the team received on it minus what its
 * members hold (typed values included); the company line by `companyRemaining`. null without a
 * received value.
 */
export function liveRemaining(
  grid: TargetsGridDto,
  edits: ReadonlyMap<string, string>,
  col: string,
  fig: Figure,
): string | null {
  const top = topRowOf(grid);
  if (!top) return null;
  const valid = (v: string): string | null =>
    v !== '' && isValidValue(fig, v) ? cleanValue(v) : null;
  const received = valid(currentValue(grid, edits, top, col, fig));
  // Two lines on one truck share one target (phase 41a): it is counted once, as the API does.
  const counted = new Set<string>();
  const rows = grid.rows.map((r) => {
    const carrier = r.on ? `${r.on.kind}:${r.on.id}` : null;
    const first = carrier === null || !counted.has(carrier);
    if (carrier) counted.add(carrier);
    return {
      id: r.id,
      under: r.under,
      value: first ? valid(currentValue(grid, edits, rowKeyOf(r), col, fig)) : null,
    };
  });
  if (top === 'company') return companyRemaining(received, rows, DECIMALS[fig]);
  return remainingToSplit(
    received,
    rows.map((r) => r.value),
    DECIMALS[fig],
  );
}

export type CarrierNoteKey = 'onTruck' | 'onPost' | 'noTruck' | 'noPost';

/**
 * The note under a grid line (phase 41a): its targets are on the truck (code) or the post
 * (name); a vendeur or pré-vendeur without a truck, or a team without a post, stays on the
 * person. null: no note (anyone else).
 */
export function carrierNote(
  row: TargetsRowDto,
): { key: CarrierNoteKey; label: string | null } | null {
  if (row.on) return { key: row.on.kind === 'VEHICLE' ? 'onTruck' : 'onPost', label: row.on.label };
  if (row.team) return { key: 'noPost', label: null };
  if (isFieldSeller(row.role)) return { key: 'noTruck', label: null };
  return null;
}

export interface ColumnNode {
  col: TargetsColumnDto;
  children: ColumnNode[];
}

/** The total column, and the families and loose products with what sits under them. */
export function columnTree(columns: readonly TargetsColumnDto[]): {
  total: TargetsColumnDto | null;
  roots: ColumnNode[];
} {
  const nodes = new Map<string, ColumnNode>();
  for (const c of columns) if (c.kind !== 'TOTAL') nodes.set(c.key, { col: c, children: [] });
  const roots: ColumnNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.col.parentKey ? nodes.get(node.col.parentKey) : undefined;
    (parent ? parent.children : roots).push(node);
  }
  return { total: columns.find((c) => c.kind === 'TOTAL') ?? null, roots };
}

/** Flat list of what the desktop grid shows: a family's children only when it is open. */
export function visibleColumns(
  roots: readonly ColumnNode[],
  open: ReadonlySet<string>,
): { node: ColumnNode; depth: number }[] {
  const out: { node: ColumnNode; depth: number }[] = [];
  const walk = (list: readonly ColumnNode[], depth: number) => {
    for (const n of list) {
      out.push({ node: n, depth });
      if (n.children.length > 0 && open.has(n.col.key)) walk(n.children, depth + 1);
    }
  };
  walk(roots, 0);
  return out;
}

/** `12 345,5`: decimals as needed (up to `max`), thin spaces between thousands. */
export function formatFigure(value: string | null | undefined, max = 3): string {
  if (value === null || value === undefined || value === '') return '-';
  const fixed = qty(value).toFixed(max);
  const [int = '0', frac = ''] = fixed.split('.');
  const neg = int.startsWith('-');
  const digits = neg ? int.slice(1) : int;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, THOUSANDS_SEPARATOR);
  const tail = frac.replace(/0+$/, '');
  return `${neg ? '-' : ''}${grouped}${tail ? `,${tail}` : ''}`;
}
