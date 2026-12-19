'use client';

import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  type RankingBoard,
  type RankingBoardDto,
  type RankingFigure,
  type RankingsDto,
  StatUnit,
} from '@erp/shared';
import { api } from './api-client';
import { formatStat, type StatsState, statsKeys } from './distribution-stats';

/** Rows of one page of "Voir tout". */
export const RANKING_PAGE = 25;

/** The API query of the page: the period and the usual filters (no `compare`, no `groupBy`). */
export function rankingsQuery(state: Pick<StatsState, 'range' | 'filters'>): string {
  const q = new URLSearchParams({ from: state.range.from, to: state.range.to });
  for (const [key, values] of Object.entries(state.filters)) {
    if (values && values.length > 0) q.set(key, values.join(','));
  }
  return q.toString();
}

/** The top rows of every board the user may see, in one request. */
export function useRankings(query: string, enabled = true) {
  return useQuery({
    queryKey: statsKeys.one('rankings', query),
    queryFn: ({ signal }) =>
      api.request<RankingsDto>(`/stats/distribution/rankings?${query}`, { signal }),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

/** The whole of one board, a page at a time (the cursor is the API's, kept as it comes). */
export function useRankingBoard(board: RankingBoard, query: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: statsKeys.one(`rankings/${board}`, query),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      api.request<RankingBoardDto>(
        `/stats/distribution/rankings/${board}?${query}&limit=${RANKING_PAGE}${
          pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''
        }`,
        { signal },
      ),
    getNextPageParam: (last) => last.nextCursor,
    enabled,
    staleTime: 60_000,
  });
}

const FIGURE_UNITS: Record<RankingFigure, StatUnit> = {
  caTtc: StatUnit.DA,
  caisses: StatUnit.COUNT,
  activeClients: StatUnit.COUNT,
  successRate: StatUnit.PERCENT,
  dropSize: StatUnit.DA,
};

/** A figure of a row as the screen prints it: `1 234,50 DA`, `12 caisses`, `87,5 %`. */
export function figureText(figure: RankingFigure, value: string | null | undefined): string {
  return formatStat(value, FIGURE_UNITS[figure]);
}

/** Width of a row's bar in percent of the widest row (the first one on a ranked board). */
export function barWidth(value: string | null | undefined, base: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || base <= 0) return 0;
  return Math.min(100, Math.round((n / base) * 100));
}
