'use client';

import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  type AuthUser,
  type DayRange,
  Feature,
  formatDA,
  isTeamLead,
  type KpiMeasure,
  type KpiPageDto,
  monthRange,
  type MyRouteDayPage,
  type ObjectiveScope,
  Role,
  type StatsHomeDto,
  type StatsMemberDto,
  type StatUnit,
} from '@erp/shared';
import { api } from './api-client';
import { useAuth, useFeature } from './auth';
import { formatStat } from './distribution-stats';
import { formatFigure } from './objectives';

/** KPI cards and KPI pages (phase 40f). Every figure comes from the API; this only formats. */
export const kpiKeys = {
  page: (measure: KpiMeasure, query: string) => ['kpi', 'page', measure, query] as const,
  home: (period: string, by: RowsBy = 'carrier') => ['kpi', 'home', period, by] as const,
  member: (userId: string, period: string) => ['kpi', 'member', userId, period] as const,
  memberRoutes: (userId: string, from: string, to: string) =>
    ['kpi', 'member-routes', userId, from, to] as const,
};

/** Phase 41b: the rows are carriers (trucks, posts) by default; `person` keeps the people. */
export type RowsBy = 'carrier' | 'person';

/** `wilayaCodes` as the API reads it (`28,5`); 41c adds the screen that sets it. */
export const wilayaCodesParam = (codes: readonly number[] | undefined): string =>
  (codes ?? []).join(',');

export function kpiQueryString(q: {
  period: string;
  scope?: ObjectiveScope | '';
  id?: string;
  by?: RowsBy;
  wilayaCodes?: readonly number[];
}): string {
  const params = new URLSearchParams({ period: q.period });
  if (q.scope) params.set('scope', q.scope);
  if (q.id) params.set('id', q.id);
  if (q.by === 'person') params.set('by', 'person');
  if (q.wilayaCodes && q.wilayaCodes.length > 0)
    params.set('wilayaCodes', wilayaCodesParam(q.wilayaCodes));
  return params.toString();
}

export const kpiHref = (measure: KpiMeasure, period: string): string =>
  `/statistiques/kpi/${measure}?${kpiQueryString({ period })}`;

/** One KPI page; the previous month stays on screen while the next one loads. */
export function useKpiPage(measure: KpiMeasure, query: string) {
  return useQuery({
    queryKey: kpiKeys.page(measure, query),
    queryFn: ({ signal }) => api.request<KpiPageDto>(`/stats/kpi/${measure}?${query}`, { signal }),
    enabled: useFeature(Feature.DISTRIBUTION_STATS),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

/** The team leads whose home is the one of phase 40f (`GET /stats/home`). */
export function useHasLeadHome(): boolean {
  const on = useFeature(Feature.DISTRIBUTION_STATS);
  const role = useAuth().state.user?.role;
  return on && !!role && isTeamLead(role);
}

/**
 * The map points of the answer may be a client's own position: they stay in this memory
 * cache, and are never logged, stored or put in a URL.
 */
export function useStatsHome(
  period: string,
  by: RowsBy = 'carrier',
  wilayaCodes?: readonly number[],
) {
  const query = kpiQueryString({ period, by, wilayaCodes });
  return useQuery({
    queryKey: [...kpiKeys.home(period, by), wilayaCodesParam(wilayaCodes)],
    queryFn: ({ signal }) => api.request<StatsHomeDto>(`/stats/home?${query}`, { signal }),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

export function useStatsMember(userId: string, period: string) {
  return useQuery({
    queryKey: kpiKeys.member(userId, period),
    queryFn: ({ signal }) =>
      api.request<StatsMemberDto>(`/stats/members/${userId}?period=${period}`, { signal }),
    enabled: useFeature(Feature.DISTRIBUTION_STATS),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

/** The dated routes of a member, newest first, as the API sends them. */
export function useMemberRoutes(userId: string, from: string, to: string) {
  return useInfiniteQuery({
    queryKey: kpiKeys.memberRoutes(userId, from, to),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ from, to, limit: '14' });
      if (pageParam) params.set('cursor', pageParam);
      return api.request<MyRouteDayPage>(`/users/${userId}/routes?${params.toString()}`, {
        signal,
      });
    },
    getNextPageParam: (last) => last.nextCursor,
    enabled: useFeature(Feature.TOURNEES),
  });
}

/** Who the API gives a company, area or team KPI page to (`ScopeService.objectivesSubject`). */
export function useOpensKpiPages(): boolean {
  const { state } = useAuth();
  if (state.status !== 'authenticated') return false;
  const { role } = state.user;
  return role === Role.OWNER || role === Role.MANAGER || isTeamLead(role);
}

/** A whole month, or the current one from the 1st to today: what a KPI page shows. */
export function isMonthToDate({ from, to }: DayRange, today: string): boolean {
  const month = monthRange(from);
  return from === month.from && (to === month.to || (to === today && to <= month.to));
}

/**
 * Whether /statistiques shows this user the same company as his KPI pages do. Those count every
 * dépôt; a lead's count the team frozen on the sales, /statistiques the trucks and dépôts of
 * today: another figure. `statsWarehouseIds` is null when the API gives him every dépôt.
 */
export const seesWholeCompany = (
  user: Pick<AuthUser, 'role' | 'statsWarehouseIds'> | null,
): boolean =>
  (user?.role === Role.OWNER || user?.role === Role.MANAGER) && user.statsWarehouseIds === null;

/** Only to choose between "visite" and "visites": the figure shown is the API's string. */
export const unitCount = (value: string): number => Number(value) || 0;

/** The figure alone, without its unit: `21 420,00`, `7,5`, `12`. */
export function kpiNumber(value: string, unit: StatUnit): string {
  if (unit === 'DA') return formatDA(value, { currency: false });
  return unit === 'QTY' ? formatFigure(value) : formatStat(value, unit);
}

/** The figure with the unit that belongs to the number (`DA`); null is a dash. */
export function kpiText(value: string | null, unit: StatUnit): string {
  if (value === null) return '-';
  return unit === 'DA' ? formatDA(value) : kpiNumber(value, unit);
}
