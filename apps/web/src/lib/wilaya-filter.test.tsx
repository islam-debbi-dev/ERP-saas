import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectiveWilayas, parseWilayas, useWilayaFilter } from './wilaya-filter';

let available: number[] = [5, 16, 28];
let userId: string | undefined = 'u1';
vi.mock('./auth', () => ({ useAuth: () => ({ state: { user: userId ? { id: userId } : null } }) }));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: { wilayaCodes: available } }),
}));

describe('wilaya filter memory', () => {
  beforeEach(() => {
    window.localStorage.clear();
    available = [5, 16, 28];
    userId = 'u1';
  });
  afterEach(() => vi.restoreAllMocks());

  it('reads a stored text: valid wilayas, once, ascending', () => {
    expect(parseWilayas('28, 5,28,99,0,x,')).toEqual([5, 28]);
    expect(parseWilayas('')).toEqual([]);
    expect(parseWilayas(null)).toEqual([]);
  });

  it('keeps only the remembered wilayas the user may still pick', () => {
    expect(effectiveWilayas([5, 28, 31], [5, 28])).toEqual([5, 28]);
    expect(effectiveWilayas([31], [5, 28])).toEqual([]);
  });

  it('remembers the choice per user and restores it', () => {
    const first = renderHook(() => useWilayaFilter());
    expect(first.result.current.codes).toEqual([]);
    expect(first.result.current.show).toBe(true);
    act(() => first.result.current.setCodes([28, 5]));
    expect(first.result.current.codes).toEqual([5, 28]);
    expect(first.result.current.param).toBe('5,28');
    expect(window.localStorage.getItem('erp:wilayas:u1')).toBe('5,28');
    first.unmount();
    // A new mount (a reload) gets it back; another user does not.
    expect(renderHook(() => useWilayaFilter()).result.current.codes).toEqual([5, 28]);
    userId = 'u2';
    expect(renderHook(() => useWilayaFilter()).result.current.codes).toEqual([]);
  });

  it('forgets a wilaya the user cannot pick any more, and clears with an empty choice', () => {
    window.localStorage.setItem('erp:wilayas:u1', '5,31');
    const hook = renderHook(() => useWilayaFilter());
    expect(hook.result.current.codes).toEqual([5]);
    act(() => hook.result.current.setCodes([]));
    expect(hook.result.current.codes).toEqual([]);
    expect(window.localStorage.getItem('erp:wilayas:u1')).toBeNull();
  });

  it('shows the filter only when there is a choice to make', () => {
    available = [28];
    expect(renderHook(() => useWilayaFilter()).result.current.show).toBe(false);
    available = [];
    expect(renderHook(() => useWilayaFilter()).result.current.show).toBe(false);
  });

  it('survives a blocked storage (the choice lasts for the page)', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const hook = renderHook(() => useWilayaFilter());
    expect(hook.result.current.codes).toEqual([]);
    expect(() => act(() => hook.result.current.setCodes([5]))).not.toThrow();
  });
});
