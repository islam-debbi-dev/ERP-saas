'use client';

import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  SupplierPackagingDto,
  SupplierPackagingMovementInput,
  SupplierPackagingMovementResultDto,
} from '@erp/shared';
import { api } from './api-client';

/** Under ['suppliers'], so whatever refreshes the suppliers refreshes their packaging too. */
export const supplierPackagingKey = (supplierId: string) =>
  ['suppliers', supplierId, 'packaging'] as const;

/** The supplier's packaging we hold and its entries (newest first, "load more"). */
export function useSupplierPackaging(supplierId: string) {
  return useInfiniteQuery({
    queryKey: supplierPackagingKey(supplierId),
    queryFn: ({ pageParam, signal }) =>
      api.request<SupplierPackagingDto>(
        `/suppliers/${supplierId}/packaging?limit=30${pageParam ? `&cursor=${pageParam}` : ''}`,
        { signal },
      ),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function useSupplierPackagingMovement() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ body, key }: { body: SupplierPackagingMovementInput; key: string }) =>
      api.request<SupplierPackagingMovementResultDto>('/supplier-packaging-movements', {
        method: 'POST',
        body,
        idempotencyKey: key,
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['suppliers'] }),
  });
}
