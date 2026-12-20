'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  FiscalClosingsPageDto,
  FiscalOpenDaysDto,
  FiscalPeriod,
  FiscalStatusDto,
  FiscalVerifyStateDto,
} from '@erp/shared';
import { api } from './api-client';

/** Phase 45 F3: Paramètres > Intégrité des données. */
export interface ClosingFilters {
  period: FiscalPeriod | '';
  from: string;
  to: string;
}

export const fiscalKeys = {
  all: ['fiscal'] as const,
  status: ['fiscal', 'status'] as const,
  closings: (f: ClosingFilters) => ['fiscal', 'closings', f] as const,
  openDays: ['fiscal', 'open-days'] as const,
  verify: ['fiscal', 'verify'] as const,
};

/** The first 8 characters of a hash, the fingerprint printed on documents. */
export const shortHash = (hash: string | null | undefined): string => (hash ?? '').slice(0, 8);

export function useFiscalStatus() {
  return useQuery({
    queryKey: fiscalKeys.status,
    queryFn: ({ signal }) => api.request<FiscalStatusDto>('/fiscal/status', { signal }),
  });
}

export function useFiscalOpenDays() {
  return useQuery({
    queryKey: fiscalKeys.openDays,
    queryFn: ({ signal }) => api.request<FiscalOpenDaysDto>('/fiscal/open-days', { signal }),
  });
}

export function useFiscalClosings(filters: ClosingFilters) {
  return useInfiniteQuery({
    queryKey: fiscalKeys.closings(filters),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ limit: '30' });
      if (filters.period) params.set('period', filters.period);
      if (filters.from) params.set('from', filters.from);
      if (filters.to) params.set('to', filters.to);
      if (pageParam) params.set('cursor', pageParam);
      return api.request<FiscalClosingsPageDto>(`/fiscal/closings?${params.toString()}`, {
        signal,
      });
    },
    getNextPageParam: (last) => last.nextCursor,
  });
}

/** How often the page asks again while a verification runs. */
export const VERIFY_POLL_MS = 2000;

/** Poll every 2 s while a run is in progress, stop otherwise. */
export const verifyRefetchInterval = (state: FiscalVerifyStateDto | undefined): number | false =>
  state?.running ? VERIFY_POLL_MS : false;

/**
 * The verification in progress and the last stored result. While one runs the query polls every
 * 2 s; it stops by itself when the run is done or the page is left (the query has no observer).
 */
export function useVerifyState() {
  return useQuery({
    queryKey: fiscalKeys.verify,
    queryFn: ({ signal }) => api.request<FiscalVerifyStateDto>('/fiscal/verify', { signal }),
    refetchInterval: (query) => verifyRefetchInterval(query.state.data),
  });
}

/** `POST /fiscal/verify`: starts a run, or answers with the one already running (never an error). */
export function useStartVerify() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.request<FiscalVerifyStateDto>('/fiscal/verify', { method: 'POST' }),
    onSuccess: (state) => queryClient.setQueryData(fiscalKeys.verify, state),
  });
}
