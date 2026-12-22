'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AssignTenantPartnerInput,
  CancelSubscriptionPaymentInput,
  CreatePartnerInput,
  PartnerDetailDto,
  PartnerDto,
  PartnerLedgerPageDto,
  PartnerMovementDto,
  PartnerOverviewDto,
  PartnerResetLinkDto,
  RecordPayoutInput,
  RecordRemittanceInput,
  ReversePartnerEntryInput,
  SubscriptionSummary,
  UpdatePartnerInput,
} from '@erp/shared';
import { adminApi, adminKeys } from './admin';

export const partnerKeys = {
  all: ['admin', 'partners'] as const,
  list: ['admin', 'partners', 'list'] as const,
  overview: ['admin', 'partners', 'overview'] as const,
  one: (id: string) => ['admin', 'partners', 'one', id] as const,
  ledger: (id: string) => ['admin', 'partners', 'ledger', id] as const,
};

export function usePartners(enabled: boolean) {
  return useQuery({
    queryKey: partnerKeys.list,
    queryFn: () => adminApi.request<PartnerDto[]>('/admin/partners'),
    enabled,
  });
}

export function usePartnersOverview(enabled: boolean) {
  return useQuery({
    queryKey: partnerKeys.overview,
    queryFn: () => adminApi.request<PartnerOverviewDto>('/admin/partners/overview'),
    enabled,
  });
}

export function usePartner(id: string, enabled: boolean) {
  return useQuery({
    queryKey: partnerKeys.one(id),
    queryFn: () => adminApi.request<PartnerDetailDto>(`/admin/partners/${id}`),
    enabled,
  });
}

export function usePartnerLedger(id: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: partnerKeys.ledger(id),
    queryFn: ({ pageParam }) =>
      adminApi.request<PartnerLedgerPageDto>(
        `/admin/partners/${id}/ledger?limit=30${pageParam ? `&cursor=${pageParam}` : ''}`,
      ),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor,
    enabled,
  });
}

/** Every partner screen reads again after a change: the list, the totals, the page, the account. */
function useRefreshPartners() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: partnerKeys.all });
}

export function useCreatePartner() {
  const refresh = useRefreshPartners();
  return useMutation({
    mutationFn: async (body: CreatePartnerInput) => {
      const partner = await adminApi.request<PartnerDto>('/admin/partners', {
        method: 'POST',
        body,
      });
      // The create call returns no password link: ask for one right away.
      const link = await adminApi
        .request<PartnerResetLinkDto>(`/admin/partners/${partner.id}/reset-password`, {
          method: 'POST',
        })
        .catch(() => null);
      return { partner, link };
    },
    onSuccess: refresh,
  });
}

export function useUpdatePartner(id: string) {
  const refresh = useRefreshPartners();
  return useMutation({
    mutationFn: (body: UpdatePartnerInput) =>
      adminApi.request<PartnerDto>(`/admin/partners/${id}`, { method: 'PATCH', body }),
    onSuccess: refresh,
  });
}

export function useResetPartnerPassword(id: string) {
  const refresh = useRefreshPartners();
  return useMutation({
    mutationFn: () =>
      adminApi.request<PartnerResetLinkDto>(`/admin/partners/${id}/reset-password`, {
        method: 'POST',
      }),
    onSuccess: refresh,
  });
}

/** A remittance (the partner paid Debvora) or a payout (Debvora paid the partner). */
export function usePartnerMovement(id: string, kind: 'remittances' | 'payouts') {
  const refresh = useRefreshPartners();
  return useMutation({
    mutationFn: ({ body, key }: { body: RecordRemittanceInput | RecordPayoutInput; key: string }) =>
      adminApi.request<PartnerMovementDto>(`/admin/partners/${id}/${kind}`, {
        method: 'POST',
        body,
        idempotencyKey: key,
      }),
    onSuccess: refresh,
  });
}

export function useReversePartnerEntry(id: string) {
  const refresh = useRefreshPartners();
  return useMutation({
    mutationFn: ({
      entryId,
      body,
      key,
    }: {
      entryId: string;
      body: ReversePartnerEntryInput;
      key: string;
    }) =>
      adminApi.request<PartnerMovementDto>(`/admin/partners/${id}/entries/${entryId}/reverse`, {
        method: 'POST',
        body,
        idempotencyKey: key,
      }),
    onSuccess: refresh,
  });
}

/** Give a company to a partner, change his role or rate, or take it back (`partnerId: null`). */
export function useAssignPartner(tenantId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      partnerId: string | null;
      role: AssignTenantPartnerInput['role'];
      ratePercent?: string;
      reason?: string;
    }) => adminApi.request<unknown>(`/admin/tenants/${tenantId}/partner`, { method: 'PUT', body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.tenant(tenantId) });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'tenants'] });
      void queryClient.invalidateQueries({ queryKey: partnerKeys.all });
    },
  });
}

export function useCancelPayment(tenantId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      paymentId,
      body,
      key,
    }: {
      paymentId: string;
      body: CancelSubscriptionPaymentInput;
      key: string;
    }) =>
      adminApi.request<SubscriptionSummary>(
        `/admin/tenants/${tenantId}/payments/${paymentId}/cancel`,
        { method: 'POST', body, idempotencyKey: key },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.tenant(tenantId) });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'tenants'] });
      void queryClient.invalidateQueries({ queryKey: adminKeys.overview });
      void queryClient.invalidateQueries({ queryKey: partnerKeys.all });
    },
  });
}
