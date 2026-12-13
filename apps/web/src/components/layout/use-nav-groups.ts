'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { NavGroupKey } from './navigation';

const STORAGE_PREFIX = 'erp.nav.groups.';

const listeners = new Set<() => void>();
/** The last choice when the browser refuses to store it (private mode, full storage). */
const unsaved = new Map<string, string>();

function read(key: string): string | null {
  const kept = unsaved.get(key);
  if (kept !== undefined) return kept;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, value);
  }
  listeners.forEach((notify) => notify());
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

function parse(raw: string | null): Partial<Record<NavGroupKey, boolean>> {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return {};
    return Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v === 'boolean'));
  } catch {
    return {};
  }
}

/**
 * The sections this user folded or unfolded, kept in this browser; a shared computer keeps
 * one choice per user. Without a user nothing is read or written. The server render knows
 * none of them, so they apply after mount.
 */
export function useStoredNavGroups(userId: string | undefined) {
  const key = userId ? `${STORAGE_PREFIX}${userId}` : null;
  const snapshot = useCallback(() => (key ? read(key) : null), [key]);
  const raw = useSyncExternalStore(subscribe, snapshot, () => null);
  const stored = useMemo(() => parse(raw), [raw]);
  const setGroupOpen = useCallback(
    (group: NavGroupKey, open: boolean) => {
      if (key) write(key, JSON.stringify({ ...parse(read(key)), [group]: open }));
    },
    [key],
  );
  return { stored, setGroupOpen };
}
