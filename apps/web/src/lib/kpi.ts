'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  Feature,
  formatDA,
  isTeamLead,
  type KpiMeasure,
  type KpiPageDto,
  type ObjectiveScope,
  Role,
  type StatUnit,
} from '@erp/shared';
import { api } from './api-client';
import { useAuth, useFeature } from './auth';
import { formatStat } from './distribution-stats';
import { formatFigure } from './objectives';

/** KPI cards and KPI pages (phase 40f). Every figure comes from the API; this only formats. */
export const kpiKeys = {
  page: (measure: KpiMeasure, query: string) => ['kpi', 'page', measure, query] as const,
};

export function kpiQueryString(q: {
  period: string;
  scope?: ObjectiveScope | '';
  id?: string;
}): string {
  const params = new URLSearchParams({ period: q.period });
  if (q.scope) params.set('scope', q.scope);
  if (q.id) params.set('id', q.id);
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

/** Who the API gives a company, area or team KPI page to (`ScopeService.objectivesSubject`). */
export function useOpensKpiPages(): boolean {
  const { state } = useAuth();
  if (state.status !== 'authenticated') return false;
  const { role } = state.user;
  return role === Role.OWNER || role === Role.MANAGER || isTeamLead(role);
}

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
