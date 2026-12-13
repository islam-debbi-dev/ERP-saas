'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { NavGroupKey } from './navigation';

const STORAGE_KEY = 'erp.nav.groups';

const listeners = new Set<() => void>();
/** The last choice when the browser refuses to store it (private mode, full storage). */
let unsaved: string | null = null;

function read(): string | null {
  if (unsaved !== null) return unsaved;
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function write(value: string) {
  try {
    window.localStorage.setItem(STORAGE_KEY, value);
    unsaved = null;
  } catch {
    unsaved = value;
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
 * The sections the user folded or unfolded, kept in this browser. The server render knows
 * none of them, so they apply after mount.
 */
export function useStoredNavGroups() {
  const raw = useSyncExternalStore(subscribe, read, () => null);
  const stored = useMemo(() => parse(raw), [raw]);
  const setGroupOpen = useCallback((key: NavGroupKey, open: boolean) => {
    write(JSON.stringify({ ...parse(read()), [key]: open }));
  }, []);
  return { stored, setGroupOpen };
}
