import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as WilayaModule from './wilaya-filter';
import { STATS_URL_FILTERS, useStatsState } from './distribution-stats';

const setUrl = vi.fn();
const setCodes = vi.fn();
let urlWilayas = '';
let filter = { available: [5, 16], codes: [] as number[], ready: true, setCodes };
vi.mock('./url-filters', () => ({
  useUrlFilters: () => [
    {
      ...Object.fromEntries(Object.keys(STATS_URL_FILTERS).map((k) => [k, ''])),
      wilayaCodes: urlWilayas,
    },
    setUrl,
  ],
}));
vi.mock('./wilaya-filter', async (orig) => ({
  ...(await orig<typeof WilayaModule>()),
  useWilayaFilter: () => filter,
}));

/** Phase 41c fix task: a link's wilayas are cut to the allowed ones, stored once, then removed. */
describe('statistics page and the wilaya of a link', () => {
  beforeEach(() => {
    setUrl.mockClear();
    setCodes.mockClear();
    filter = { available: [5, 16], codes: [], ready: true, setCodes };
  });

  it('keeps only the wilayas the user may pick, stores them once, clears the URL key', () => {
    urlWilayas = '16,28';
    const { result } = renderHook(() => useStatsState());
    expect(setCodes).toHaveBeenCalledTimes(1);
    expect(setCodes).toHaveBeenCalledWith([16]);
    expect(setUrl).toHaveBeenCalledWith({ wilayaCodes: '' });
    expect(result.current[0].filters.wilayaCodes).toBeUndefined();
  });

  it('waits for /wilayas/mine before reading the link', () => {
    urlWilayas = '16';
    filter = { ...filter, ready: false };
    renderHook(() => useStatsState());
    expect(setCodes).not.toHaveBeenCalled();
    expect(setUrl).not.toHaveBeenCalled();
  });

  it('the filters come from the stored choice only, not merged again', () => {
    urlWilayas = '';
    filter = { ...filter, codes: [5] };
    const { result } = renderHook(() => useStatsState());
    expect(result.current[0].filters.wilayaCodes).toEqual(['5']);
    expect(setCodes).not.toHaveBeenCalled();
  });
});
