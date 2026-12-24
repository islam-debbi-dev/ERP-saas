import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import {
  Feature,
  type LoadRequestCountDto,
  type LoadRequestDto,
  type LoadRequestPage,
  Permission,
} from '@erp/shared';
import { api } from './api-client';
import { useAuth, useFeatures } from './auth';

export type LoadRequestListStatus = 'PENDING' | 'HANDLED';

export const loadRequestKeys = {
  all: ['load-requests'] as const,
  count: ['load-requests', 'count'] as const,
  list: (status: LoadRequestListStatus) => ['load-requests', 'list', status] as const,
  detail: (id: string) => ['load-requests', 'detail', id] as const,
};

const COUNT_REFRESH_MS = 60_000;

/**
 * How many requests wait for a decision. One query for every badge; nothing is sent without
 * the module and STOCK_TRANSFER.
 */
export function usePendingLoadRequests(): number {
  const features = useFeatures();
  const permissions = useAuth().state.user?.permissions;
  const enabled =
    features.includes(Feature.WAREHOUSES) &&
    (permissions?.includes(Permission.STOCK_TRANSFER) ?? false);
  const query = useQuery({
    queryKey: loadRequestKeys.count,
    queryFn: ({ signal }) => api.request<LoadRequestCountDto>('/load-requests/count', { signal }),
    enabled,
    refetchInterval: COUNT_REFRESH_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always',
  });
  return enabled ? (query.data?.pending ?? 0) : 0;
}

/** PENDING comes oldest first, HANDLED newest first: each list pages on its own. */
export function useLoadRequestPages(status: LoadRequestListStatus) {
  return useInfiniteQuery({
    queryKey: loadRequestKeys.list(status),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ status, limit: '50' });
      if (pageParam) params.set('cursor', pageParam);
      return api.request<LoadRequestPage>(`/load-requests?${params.toString()}`, { signal });
    },
    getNextPageParam: (last) => last.nextCursor,
    // The waiting list keeps up with the red number, so the two never disagree for long.
    ...(status === 'PENDING'
      ? {
          refetchInterval: COUNT_REFRESH_MS,
          refetchIntervalInBackground: false,
          refetchOnWindowFocus: 'always' as const,
        }
      : {}),
  });
}

export function useLoadRequest(id: string) {
  return useQuery({
    queryKey: loadRequestKeys.detail(id),
    queryFn: ({ signal }) => api.request<LoadRequestDto>(`/load-requests/${id}`, { signal }),
  });
}

/** After an action: the count, both lists and the detail. */
export function useInvalidateLoadRequests(): () => void {
  const queryClient = useQueryClient();
  return useCallback(
    () => void queryClient.invalidateQueries({ queryKey: loadRequestKeys.all }),
    [queryClient],
  );
}
