import { money, type MoneyInput } from './money';
import { type StatDimension, trendPercent } from './distribution-stats';
import { Role } from './enums';

/** The boards of the Classements page (phase 42b), in the order the page shows them. */
export const RANKING_BOARDS = [
  'trucks',
  'supervisorPosts',
  'areaPosts',
  'products',
  'families',
  'communes',
  'wilayas',
  'toHelp',
  'clients',
] as const;
export type RankingBoard = (typeof RANKING_BOARDS)[number];

/** Rows of a board in the one-request overview. */
export const RANKING_TOP_ROWS = 10;
/** Rows of the « À aider » board. */
export const RANKING_TO_HELP_ROWS = 5;
/** Most rows one page of "Voir tout" carries. */
export const RANKING_MAX_LIMIT = 100;

/** The figures a row can carry; a board carries the ones listed in `RANKING_BOARD_FIGURES`. */
export const RANKING_FIGURES = [
  'caTtc',
  'caisses',
  'activeClients',
  'successRate',
  'dropSize',
] as const;
export type RankingFigure = (typeof RANKING_FIGURES)[number];

/** What a board ranks: its dimension and the engine figures of a row. `toHelp` is derived. */
export const RANKING_BOARD_SPECS: Record<
  Exclude<RankingBoard, 'toHelp'>,
  { dimension: StatDimension; figures: readonly RankingFigure[]; objective: boolean }
> = {
  trucks: {
    dimension: 'vehicle',
    figures: ['caTtc', 'caisses', 'successRate', 'dropSize'],
    objective: true,
  },
  supervisorPosts: {
    dimension: 'supervisorPost',
    figures: ['caTtc', 'caisses'],
    objective: true,
  },
  areaPosts: { dimension: 'areaPost', figures: ['caTtc', 'caisses'], objective: true },
  products: { dimension: 'product', figures: ['caTtc', 'caisses'], objective: false },
  families: { dimension: 'category', figures: ['caTtc', 'caisses'], objective: false },
  communes: {
    dimension: 'clientCommune',
    figures: ['caTtc', 'activeClients'],
    objective: false,
  },
  wilayas: { dimension: 'clientWilaya', figures: ['caTtc', 'activeClients'], objective: false },
  clients: { dimension: 'client', figures: ['caTtc', 'caisses'], objective: false },
};

/**
 * The boards a role reads. The area posts are the owner's and the manager's (a chef de zone
 * has one area); the supervisor posts also the chef de zone's; a supervisor has one post;
 * the clients board is the owner's and the manager's only.
 */
export function rankingBoardsFor(role: Role): RankingBoard[] {
  const all = role === Role.OWNER || role === Role.MANAGER;
  return RANKING_BOARDS.filter((board) => {
    if (board === 'clients' || board === 'areaPosts') return all;
    if (board === 'supervisorPosts') return all || role === Role.AREA_MANAGER;
    return true;
  });
}

/** The figures a row is ordered by. `percent` is the % of the objective, null without one. */
export interface RankFigures {
  percent: string | null;
  ttc: string;
}

/**
 * By % of the objective (rows without one last), then CA, the biggest first: the part of the
 * order the figures give. A board without objectives has only null percents, so it is by CA.
 */
export function compareFigures(a: RankFigures, b: RankFigures): number {
  if (a.percent !== null && b.percent !== null) {
    const diff = money(b.percent).comparedTo(money(a.percent));
    if (diff !== 0) return diff;
  } else if (a.percent !== null || b.percent !== null) {
    return a.percent !== null ? -1 : 1;
  }
  return money(b.ttc).comparedTo(money(a.ttc));
}

/** The whole order of a board: the figures, then the label, then the id. */
export function compareRank(
  a: RankFigures & { label: string; id: string },
  b: RankFigures & { label: string; id: string },
): number {
  return compareFigures(a, b) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id);
}

/** Change of the CA from the previous period in percent; null when the previous is 0 or less. */
export function rankChange(
  current: MoneyInput,
  previous: MoneyInput | null | undefined,
): string | null {
  return previous === null || previous === undefined ? null : trendPercent(current, previous);
}

/** The order of « À aider »: the lowest % of the objective first, then the lowest CA. */
export function compareToHelpFigures(a: RankFigures, b: RankFigures): number {
  if (a.percent === null || b.percent === null) {
    return a.percent === b.percent ? 0 : a.percent === null ? 1 : -1;
  }
  return money(a.percent).comparedTo(money(b.percent)) || money(a.ttc).comparedTo(money(b.ttc));
}

/** The whole order of « À aider »: the figures, then the label, then the id. */
export function compareToHelp(
  a: RankFigures & { label: string; id: string },
  b: RankFigures & { label: string; id: string },
): number {
  return compareToHelpFigures(a, b) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id);
}

/** The rows to help: only those with an objective, the furthest from it first. */
export function selectToHelp<T extends RankFigures & { label: string; id: string }>(
  rows: readonly T[],
  limit = RANKING_TO_HELP_ROWS,
): T[] {
  return rows
    .filter((r) => r.percent !== null)
    .sort(compareToHelp)
    .slice(0, limit);
}

/** A row of a board. */
export interface RankingRowDto {
  /** 1-based place in the whole board, not in the page. */
  rank: number;
  /** The truck's, the post's, the product's... key. */
  id: string;
  label: string;
  /** A post only: its label in the three languages (`label` is the French one). */
  labels?: { ar: string; fr: string; en: string };
  /** The driver of a truck or the holder of a post now; null = nobody. */
  holder: string | null;
  /** `toHelp` only: what the row is. */
  kind?: 'truck' | 'post';
  /** The figures of the board; a figure the row cannot give is null. */
  figures: Partial<Record<RankingFigure, string | null>>;
  /** The CA objective of the period (the targets of every month it touches); null without one. */
  objectif: string | null;
  /** CA / objective in %; null without an objective. */
  percent: string | null;
  /** Change of the CA from the previous period in %; null when that was 0 or less. */
  change: string | null;
  /** The existing page the row opens; null for a post (no detail page). */
  href: string | null;
}

export interface RankingBoardDto {
  board: RankingBoard;
  /** True when the rows are ordered by % of the objective first. */
  byObjective: boolean;
  rows: RankingRowDto[];
  /** Rows of the whole board. */
  total: number;
  /** Pass it as `cursor` for the next page; null on the last one. */
  nextCursor: string | null;
}

export interface RankingsDto {
  from: string;
  to: string;
  /** The period the change is read against. */
  previous: { from: string; to: string };
  /** The boards the user may see; the others are absent. */
  boards: Partial<Record<RankingBoard, RankingBoardDto>>;
}
