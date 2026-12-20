'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  FiscalClosingsPageDto,
  FiscalOpenDaysDto,
  FiscalPeriod,
  FiscalStatusDto,
  FiscalVerifyResultDto,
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

/**
 * The last verification of this session. The API keeps no result, so it lives in the
 * query cache: it survives leaving the page, not a reload.
 */
export function useLastVerification() {
  return useQuery({
    queryKey: fiscalKeys.verify,
    queryFn: () => Promise.resolve<FiscalVerifyResultDto | null>(null),
    enabled: false,
    staleTime: Infinity,
    gcTime: Infinity,
  });
}

/** `GET /fiscal/verify` can take seconds; a second call answers 429 FISCAL_VERIFY_BUSY. */
export function useVerifyNow() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.request<FiscalVerifyResultDto>('/fiscal/verify'),
    onSuccess: (result) => queryClient.setQueryData(fiscalKeys.verify, result),
  });
}
