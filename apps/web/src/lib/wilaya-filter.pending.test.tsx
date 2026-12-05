import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWilayaFilter } from './wilaya-filter';
import { appendWilayas, withWilayas, wilayaQuery } from './wilaya-query';

type Mine = { data?: { wilayaCodes: number[] }; isPending: boolean; isError: boolean };
let mine: Mine = { isPending: true, isError: false };
vi.mock('./auth', () => ({ useAuth: () => ({ state: { user: { id: 'u1' } } }) }));
vi.mock('@tanstack/react-query', () => ({ useQuery: () => mine }));

/** Phase 41c fix task: the filter while `/wilayas/mine` is pending or has failed. */
describe('wilaya filter while /wilayas/mine loads or fails', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem('erp:wilayas:u1', '16');
  });

  it('applies the stored wilayas while mine is pending: no request without wilayaCodes', () => {
    mine = { isPending: true, isError: false };
    const f = renderHook(() => useWilayaFilter()).result.current;
    expect(f.codes).toEqual([16]);
    expect(wilayaQuery(f.codes)).toBe('wilayaCodes=16');
    expect(f.show).toBe(false);
  });

  it('narrows to what is allowed once mine answers', () => {
    mine = { data: { wilayaCodes: [5, 28] }, isPending: false, isError: false };
    expect(renderHook(() => useWilayaFilter()).result.current.codes).toEqual([]);
    mine = { data: { wilayaCodes: [5, 16] }, isPending: false, isError: false };
    expect(renderHook(() => useWilayaFilter()).result.current.codes).toEqual([16]);
  });

  it('when mine fails (older API): filter hidden, lists load unfiltered', () => {
    mine = { isPending: false, isError: true };
    const f = renderHook(() => useWilayaFilter()).result.current;
    expect(f.show).toBe(false);
    expect(f.codes).toEqual([]);
    expect(f.param).toBe('');
    expect(withWilayas('/orders?limit=50', f.codes)).toBe('/orders?limit=50');
  });
});

describe('wilaya query helper', () => {
  it('appends with ? or &, and nothing for no wilaya', () => {
    expect(withWilayas('/routes', [28, 5])).toBe('/routes?wilayaCodes=28,5');
    expect(withWilayas('/warehouses?type=VEHICLE', [28])).toBe(
      '/warehouses?type=VEHICLE&wilayaCodes=28',
    );
    expect(withWilayas('/routes', [])).toBe('/routes');
    const p = new URLSearchParams();
    appendWilayas(p, []);
    expect(p.toString()).toBe('');
    appendWilayas(p, [28, 5]);
    expect(p.get('wilayaCodes')).toBe('28,5');
  });
});
