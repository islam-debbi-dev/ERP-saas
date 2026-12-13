'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type {
  AdminAuditPage,
  AdminAuthResponse,
  AdminInfo,
  AdminLoginInput,
  AdminOverview,
  AdminTenantDetail,
  AdminTenantRow,
  AdminTenantsQuery,
  AdminTenantUsage,
  Edition,
  ImpersonationResponse,
  PackageGridInput,
  PackagePriceDto,
  RecordSubscriptionPaymentInput,
  SubscriptionPreview,
  SubscriptionSummary,
  UpdateSubscriptionInput,
} from '@erp/shared';
import { tenantsSearch } from './admin-offer';
import { ApiClient, ApiError } from './api-client';

/**
 * The super-admin's own client: admin token in memory, refresh cookie scoped to
 * /admin/auth. It never shares a token with the company client (`api`).
 */
export const adminApi = new ApiClient({
  baseUrl: process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:3001',
  authPath: '/admin/auth',
  onSessionEnd: () => {
    if (typeof window !== 'undefined' && window.location.pathname !== '/admin/login') {
      // Full reload on purpose: drops the admin token and every cached admin query.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign('/admin/login');
    }
  },
});

/** Like `sessionHint`: only ask for an admin refresh when this browser has signed in. */
const ADMIN_HINT = 'erp_admin_hint';
function adminHint(value?: boolean): boolean {
  try {
    if (value !== undefined) window.localStorage.setItem(ADMIN_HINT, value ? '1' : '0');
    return window.localStorage.getItem(ADMIN_HINT) === '1';
  } catch {
    return true;
  }
}

type AdminState =
  | { status: 'loading'; admin: null }
  | { status: 'authenticated'; admin: AdminInfo }
  | { status: 'anonymous'; admin: null };

interface AdminAuthValue {
  state: AdminState;
  login: (input: AdminLoginInput) => Promise<void>;
  logout: () => Promise<void>;
}

const AdminAuthContext = createContext<AdminAuthValue | null>(null);

export function AdminAuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AdminState>({ status: 'loading', admin: null });

  const accept = useCallback((auth: AdminAuthResponse) => {
    adminApi.setAccessToken(auth.accessToken);
    adminHint(true);
    setState({ status: 'authenticated', admin: auth.admin });
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!adminHint()) {
      queueMicrotask(() => setState({ status: 'anonymous', admin: null }));
      return;
    }
    adminApi
      .refresh()
      .then((auth) => {
        // The admin refresh answers an AdminAuthResponse.
        if (!cancelled) accept(auth as unknown as AdminAuthResponse);
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 401) adminHint(false);
        if (!cancelled) setState({ status: 'anonymous', admin: null });
      });
    return () => {
      cancelled = true;
    };
  }, [accept]);

  const value = useMemo<AdminAuthValue>(
    () => ({
      state,
      login: async (input) => {
        accept(
          await adminApi.request<AdminAuthResponse>('/admin/auth/login', {
            method: 'POST',
            body: input,
          }),
        );
      },
      logout: async () => {
        try {
          await adminApi.request('/admin/auth/logout', { method: 'POST' });
        } catch (err) {
          if (!(err instanceof ApiError)) throw err;
        }
        adminApi.setAccessToken(null);
        adminHint(false);
        queryClient.removeQueries({ queryKey: adminKeys.all });
        setState({ status: 'anonymous', admin: null });
      },
    }),
    [state, accept, queryClient],
  );

  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>;
}

export function useAdminAuth(): AdminAuthValue {
  const ctx = useContext(AdminAuthContext);
  if (!ctx) throw new Error('useAdminAuth must be used inside AdminAuthProvider');
  return ctx;
}

export const adminKeys = {
  all: ['admin'] as const,
  tenants: (q: AdminTenantsQuery) => ['admin', 'tenants', q] as const,
  tenant: (id: string) => ['admin', 'tenant', id] as const,
  usage: (id: string) => ['admin', 'tenant', id, 'usage'] as const,
  history: (id: string) => ['admin', 'tenant', id, 'history'] as const,
  overview: ['admin', 'overview'] as const,
  prices: ['admin', 'package-prices'] as const,
};

export function useAdminTenants(query: AdminTenantsQuery, enabled: boolean) {
  const qs = tenantsSearch(query);
  return useQuery({
    queryKey: adminKeys.tenants(query),
    queryFn: () => adminApi.request<AdminTenantRow[]>(`/admin/tenants${qs ? `?${qs}` : ''}`),
    enabled,
  });
}

export function useAdminOverview(enabled: boolean) {
  return useQuery({
    queryKey: adminKeys.overview,
    queryFn: () => adminApi.request<AdminOverview>('/admin/overview'),
    enabled,
  });
}

export function usePackagePrices(enabled: boolean) {
  return useQuery({
    queryKey: adminKeys.prices,
    queryFn: () => adminApi.request<PackagePriceDto[]>('/admin/package-prices'),
    enabled,
  });
}

export function useUpdatePackagePrice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ edition, grid }: { edition: Edition; grid: PackageGridInput }) =>
      adminApi.request<PackagePriceDto>(`/admin/package-prices/${edition}`, {
        method: 'PATCH',
        body: grid,
      }),
    // Every company page shows "tarif actuel" from the grid.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: adminKeys.all }),
  });
}

export function useTenantUsage(id: string, enabled: boolean) {
  return useQuery({
    queryKey: adminKeys.usage(id),
    queryFn: () => adminApi.request<AdminTenantUsage>(`/admin/tenants/${id}/usage`),
    enabled,
  });
}

export function useTenantHistory(id: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: adminKeys.history(id),
    queryFn: ({ pageParam }) =>
      adminApi.request<AdminAuditPage>(
        `/admin/tenants/${id}/audit?limit=20${pageParam ? `&cursor=${pageParam}` : ''}`,
      ),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor,
    enabled,
  });
}

/** What a change would do (`body`), or a recompute at the current grid (`null`). */
export function useSubscriptionPreview(id: string) {
  return useMutation({
    mutationFn: (body: UpdateSubscriptionInput | null) =>
      adminApi.request<SubscriptionPreview>(
        `/admin/tenants/${id}/subscription/${body ? 'preview' : 'reprice/preview'}`,
        { method: 'POST', ...(body ? { body } : {}) },
      ),
  });
}

export function useReprice(id: string) {
  const refresh = useRefreshTenant(id);
  const refetch = useRefetchTenant(id);
  return useMutation({
    mutationFn: (expectedYearlyPrice: string) =>
      adminApi.request<SubscriptionSummary>(`/admin/tenants/${id}/subscription/reprice`, {
        method: 'POST',
        body: { expectedYearlyPrice },
      }),
    onSuccess: refresh,
    onError: refetch,
  });
}

export function useAdminTenant(id: string, enabled: boolean) {
  return useQuery({
    queryKey: adminKeys.tenant(id),
    queryFn: () => adminApi.request<AdminTenantDetail>(`/admin/tenants/${id}`),
    enabled,
  });
}

/** A refused save may mean the rates changed: the page reads them again. */
function useRefetchTenant(id: string) {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: adminKeys.tenant(id) });
}

function useRefreshTenant(id: string) {
  const queryClient = useQueryClient();
  return (summary: SubscriptionSummary) => {
    queryClient.setQueryData<AdminTenantDetail>(adminKeys.tenant(id), (old) =>
      old ? { ...old, ...summary } : old,
    );
    // The note and the price at today's grid are only in the detail; usage and history
    // are under the same key.
    void queryClient.invalidateQueries({ queryKey: adminKeys.tenant(id) });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'tenants'] });
    void queryClient.invalidateQueries({ queryKey: adminKeys.overview });
    void queryClient.invalidateQueries({ queryKey: adminKeys.prices });
  };
}

export function useRecordPayment(id: string) {
  const refresh = useRefreshTenant(id);
  return useMutation({
    mutationFn: ({ body, key }: { body: RecordSubscriptionPaymentInput; key: string }) =>
      adminApi.request<SubscriptionSummary>(`/admin/tenants/${id}/payments`, {
        method: 'POST',
        body,
        idempotencyKey: key,
      }),
    onSuccess: refresh,
  });
}

export function useUpdateSubscription(id: string) {
  const refresh = useRefreshTenant(id);
  return useMutation({
    mutationFn: (body: UpdateSubscriptionInput) =>
      adminApi.request<SubscriptionSummary>(`/admin/tenants/${id}/subscription`, {
        method: 'PATCH',
        body,
      }),
    onSuccess: refresh,
    onError: useRefetchTenant(id),
  });
}

/** May this company use its own AI key (phase 30)? */
export function useAllowTenantAiKey(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (allowed: boolean) =>
      adminApi.request<void>(`/admin/tenants/${id}/ai-key`, {
        method: 'PATCH',
        body: { allowed },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: adminKeys.tenant(id) }),
  });
}

export function useImpersonate(id: string) {
  return useMutation({
    mutationFn: () =>
      adminApi.request<ImpersonationResponse>(`/admin/tenants/${id}/impersonate`, {
        method: 'POST',
      }),
  });
}
