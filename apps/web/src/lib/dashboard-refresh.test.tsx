// @vitest-environment jsdom
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDashboard } from './reports';
import { todoKeys, useTodo } from './todo';

const request = vi.hoisted(() => vi.fn((_path: string) => Promise.resolve({ items: [] })));
vi.mock('./api-client', () => ({ api: { request } }));
vi.mock('./auth', () => ({ useAuth: () => ({ state: { user: null } }) }));
vi.mock('./warehouse-scope', () => ({
  useWarehouseFilter: () => '',
  useWarehouseReady: () => true,
}));

const MINUTE = 60_000;
const calls = (path: string) => request.mock.calls.filter(([p]) => p === path).length;
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const focus = (visible: boolean) =>
  act(async () => {
    focusManager.setFocused(visible);
    await vi.advanceTimersByTimeAsync(0);
  });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(QueryClientProvider, { client }, children);

beforeEach(() => {
  vi.useFakeTimers();
  request.mockClear();
  // The app's default (providers.tsx).
  client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
  focusManager.setFocused(true);
});
afterEach(() => {
  cleanup();
  client.clear();
  focusManager.setFocused(undefined);
  vi.useRealTimers();
});

describe('dashboard and todo refresh', () => {
  it('neither polls while the tab is hidden', async () => {
    renderHook(() => [useDashboard(), useTodo()], { wrapper });
    await pass(0);
    await focus(false);
    await pass(30 * MINUTE);

    expect(calls('/dashboard')).toBe(1);
    expect(calls('/dashboard/todo')).toBe(1);
  });

  it('refreshes the dashboard every minute and the todo every five while visible', async () => {
    renderHook(() => [useDashboard(), useTodo()], { wrapper });
    await pass(0);
    await pass(5 * MINUTE - 1);
    expect(calls('/dashboard')).toBe(5);
    expect(calls('/dashboard/todo')).toBe(1);
    await pass(1);
    expect(calls('/dashboard/todo')).toBe(2);
  });

  it('keeps the todo for five minutes across focus changes and page moves', async () => {
    const first = renderHook(() => useTodo(), { wrapper });
    await pass(0);
    first.unmount();
    await pass(2 * MINUTE);
    renderHook(() => useTodo(), { wrapper });
    await focus(false);
    await focus(true);
    expect(calls('/dashboard/todo')).toBe(1);

    await focus(false);
    await pass(4 * MINUTE);
    await focus(true);
    expect(calls('/dashboard/todo')).toBe(2);
  });

  it('refetches the todo at once when it is invalidated', async () => {
    renderHook(() => useTodo(), { wrapper });
    await pass(0);
    await act(async () => {
      await client.invalidateQueries({ queryKey: todoKeys.all });
    });
    expect(calls('/dashboard/todo')).toBe(2);
  });
});
