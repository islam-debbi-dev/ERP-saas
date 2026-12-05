import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWilayaFilter, wilayaQuery } from './wilaya-filter';

let available: number[] = [5, 16, 28];
let userId: string | undefined = 'u1';
vi.mock('./auth', () => ({ useAuth: () => ({ state: { user: userId ? { id: userId } : null } }) }));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: { wilayaCodes: available } }),
}));

/** Phase 41c, task 04q: two users on one browser, stale and hostile stored values. */
describe('wilaya filter memory (QA 41c)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    available = [5, 16, 28];
    userId = 'u1';
  });

  it('two users on one browser keep their own choice, in one mounted page', () => {
    const hook = renderHook(() => useWilayaFilter());
    act(() => hook.result.current.setCodes([5]));
    userId = 'u2';
    hook.rerender();
    expect(hook.result.current.codes).toEqual([]);
    act(() => hook.result.current.setCodes([28, 16]));
    expect(window.localStorage.getItem('erp:wilayas:u1')).toBe('5');
    expect(window.localStorage.getItem('erp:wilayas:u2')).toBe('16,28');
    userId = 'u1';
    hook.rerender();
    expect(hook.result.current.codes).toEqual([5]);
  });

  it('nothing is stored or applied while nobody is signed in', () => {
    userId = undefined;
    const hook = renderHook(() => useWilayaFilter());
    act(() => hook.result.current.setCodes([5]));
    expect(hook.result.current.codes).toEqual([]);
    expect(window.localStorage.length).toBe(0);
  });

  it.each(['', 'abc', '0', '99', '28,,5,x', '-5', '5.5', ' ', 'null', '[5]'])(
    'a stale or odd stored value %j never reaches the URL as junk',
    (raw) => {
      window.localStorage.setItem('erp:wilayas:u1', raw);
      const { codes, param } = renderHook(() => useWilayaFilter()).result.current;
      for (const c of codes) expect([5, 16, 28]).toContain(c);
      expect(param).toMatch(/^(\d+(,\d+)*)?$/);
    },
  );

  it('a value of u1 never filters u2 when u2 has none', () => {
    window.localStorage.setItem('erp:wilayas:u1', '5,28');
    userId = 'u2';
    expect(renderHook(() => useWilayaFilter()).result.current.codes).toEqual([]);
  });

  it('follows a change made in another tab (storage event)', () => {
    const hook = renderHook(() => useWilayaFilter());
    expect(hook.result.current.codes).toEqual([]);
    act(() => {
      window.localStorage.setItem('erp:wilayas:u1', '16');
      window.dispatchEvent(new StorageEvent('storage', { key: 'erp:wilayas:u1' }));
    });
    expect(hook.result.current.codes).toEqual([16]);
  });

  it('what is stored is wilaya numbers only, no name or id of a person in the value', () => {
    const hook = renderHook(() => useWilayaFilter());
    act(() => hook.result.current.setCodes([28, 5, 5]));
    expect(window.localStorage.getItem('erp:wilayas:u1')).toBe('5,28');
    expect(Object.keys(window.localStorage)).toEqual(['erp:wilayas:u1']);
  });

  it('a choice that shrinks with the user rights is dropped, then comes back if they return', () => {
    window.localStorage.setItem('erp:wilayas:u1', '5,28');
    available = [28];
    const hook = renderHook(() => useWilayaFilter());
    expect(hook.result.current.codes).toEqual([28]);
    // The stored text is kept as typed: only the applied list narrows.
    expect(window.localStorage.getItem('erp:wilayas:u1')).toBe('5,28');
    available = [5, 28];
    hook.rerender();
    expect(hook.result.current.codes).toEqual([5, 28]);
  });

  it('builds the query string', () => {
    expect(wilayaQuery([])).toBe('');
    expect(wilayaQuery([5, 28])).toBe('wilayaCodes=5,28');
  });
});
