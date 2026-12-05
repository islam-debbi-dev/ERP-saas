'use client';

import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { type MyWilayasDto, WILAYA_MAX, WILAYA_MIN } from '@erp/shared';
import { api } from './api-client';
import { useAuth } from './auth';

/**
 * The wilaya filter (phase 41c): one choice of wilayas, remembered per user on this browser
 * and shared by every screen of a responsable. Which wilayas may be picked comes from the API
 * (`GET /wilayas/mine`: the company's, or those of the posts of a chef de zone or a
 * superviseur). The remembered value only ever narrows; the API limits to the caller's scope.
 */
const EVENT = 'erp:wilaya-change';
const keyOf = (userId: string) => `erp:wilayas:${userId}`;

/** The wilayas of a stored text (`28,5`): valid numbers, once each, ascending. */
export function parseWilayas(raw: string | null | undefined): number[] {
  if (!raw) return [];
  const codes = raw
    .split(',')
    .map((p) => Number(p.trim()))
    .filter((n) => Number.isInteger(n) && n >= WILAYA_MIN && n <= WILAYA_MAX);
  return [...new Set(codes)].sort((a, b) => a - b);
}

/** What is applied: the remembered wilayas that the user may still pick (the list can shrink). */
export function effectiveWilayas(
  stored: readonly number[],
  available: readonly number[],
): number[] {
  const allowed = new Set(available);
  return stored.filter((c) => allowed.has(c));
}

function read(userId: string | undefined): string {
  if (!userId) return '';
  try {
    return window.localStorage.getItem(keyOf(userId)) ?? '';
  } catch {
    return '';
  }
}

function write(userId: string, codes: readonly number[]): void {
  try {
    if (codes.length > 0) window.localStorage.setItem(keyOf(userId), codes.join(','));
    else window.localStorage.removeItem(keyOf(userId));
  } catch {
    // Private mode or blocked storage: the choice lasts until the page is reloaded.
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

export const wilayaKeys = { mine: ['wilayas', 'mine'] as const };

/** The wilayas the user may filter on. */
export function useMyWilayas() {
  const userId = useAuth().state.user?.id;
  return useQuery({
    queryKey: wilayaKeys.mine,
    queryFn: ({ signal }) => api.request<MyWilayasDto>('/wilayas/mine', { signal }),
    enabled: !!userId,
    staleTime: 5 * 60_000,
  });
}

export interface WilayaFilter {
  /** The wilayas that can be picked, ascending. */
  available: number[];
  /** The wilayas applied (empty = all). Always among `available`. */
  codes: number[];
  setCodes: (codes: readonly number[]) => void;
  /** The filter shows only when there is a choice to make (two wilayas or more). */
  show: boolean;
  /** `/wilayas/mine` has answered (or failed): `available` is final. */
  ready: boolean;
  /** `28,5` for a query string, '' for all. */
  param: string;
}

export function useWilayaFilter(): WilayaFilter {
  const userId = useAuth().state.user?.id;
  const mine = useMyWilayas();
  const available = useMemo(() => mine.data?.wilayaCodes ?? [], [mine.data]);
  const stored = useSyncExternalStore(
    subscribe,
    () => read(userId),
    () => '',
  );
  // While `mine` is pending the remembered wilayas apply as they are: a list then asks once,
  // already filtered, instead of once unfiltered and again when `mine` answers. The API limits
  // to the caller's scope anyway, so a stale value can only narrow. If `mine` fails (an older
  // API) nothing applies and the filter is hidden: the lists load unfiltered.
  const pending = mine.isPending;
  const codes = useMemo(
    () => (pending ? parseWilayas(stored) : effectiveWilayas(parseWilayas(stored), available)),
    [pending, stored, available],
  );
  const setCodes = useCallback(
    (next: readonly number[]) => {
      if (!userId) return;
      write(
        userId,
        [...new Set(next)].sort((a, b) => a - b),
      );
      window.dispatchEvent(new Event(EVENT));
    },
    [userId],
  );
  return {
    available,
    codes,
    setCodes,
    show: available.length >= 2,
    ready: !pending,
    param: codes.join(','),
  };
}

export { wilayaQuery } from './wilaya-query';
