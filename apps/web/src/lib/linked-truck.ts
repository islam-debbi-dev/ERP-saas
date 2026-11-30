'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ErrorCode, type LinkedVehicleDto, type LinkedVehicleRef } from '@erp/shared';
import { useTranslations } from 'next-intl';
import { api, ApiError } from './api-client';
import { salesForceKeys } from './sales-force';
import { useErrorMessage } from './use-error-message';
import { userKeys } from './users';

/** The delivery truck of a pré-vendeur (phase 40d). */
export const linkableKey = (userId: string) => ['users', userId, 'linkable-vehicles'] as const;

/** The trucks the caller may give this pré-vendeur: what the save accepts. */
export function useLinkableVehicles(userId: string, enabled = true) {
  return useQuery({
    queryKey: linkableKey(userId),
    queryFn: ({ signal }) =>
      api.request<LinkedVehicleRef[]>(`/users/${userId}/linkable-vehicles`, { signal }),
    enabled,
    // Today's drivers change during the day.
    staleTime: 0,
  });
}

export function useSetLinkedVehicle(userId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vehicleId: string | null) =>
      api.request<LinkedVehicleDto>(`/users/${userId}/linked-vehicle`, {
        method: 'PUT',
        body: { vehicleId },
      }),
    // Awaited, after a refusal too: the screen then shows what is really stored.
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: salesForceKeys.sellers }),
        queryClient.invalidateQueries({ queryKey: userKeys.all }),
      ]),
  });
}

/** A refused truck link, saying which of the two (the person or the truck) is the problem. */
export function useLinkedTruckError(): (err: unknown) => string {
  const t = useTranslations('linkedTruck');
  const errorMessage = useErrorMessage();
  return (err) => {
    if (err instanceof ApiError) {
      const details = err.details as { field?: string; rule?: string } | undefined;
      if (err.code === ErrorCode.FORBIDDEN && details?.field === 'vehicleId') {
        return t('refusedTruck');
      }
      if (err.code === ErrorCode.FORBIDDEN && details?.field === 'userId') {
        return t('refusedPerson');
      }
      if (err.code === ErrorCode.WAREHOUSE_INVALID && details?.rule === 'inactive') {
        return t('refusedInactive');
      }
      if (err.code === ErrorCode.WAREHOUSE_INVALID && details?.rule === 'not_a_vehicle') {
        return t('refusedNotTruck');
      }
    }
    return errorMessage(err);
  };
}
