import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Feature } from '@erp/shared';
import { useWarehouseScope } from './warehouse-scope';

interface WarehouseMock {
  data: unknown[] | undefined;
  isSuccess: boolean;
  isError: boolean;
}
const mocks = vi.hoisted<{ features: string[]; warehouses: WarehouseMock }>(() => ({
  features: [],
  warehouses: { data: undefined, isSuccess: false, isError: false },
}));
vi.mock('./auth', () => ({
  useAuth: () => ({ state: { user: { id: 'u1' } } }),
  useFeature: (f: string) => mocks.features.includes(f),
}));
vi.mock('./stock', () => ({ useWarehouses: () => mocks.warehouses }));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('useWarehouseScope ready gate', () => {
  it('waits for the dépôt list before the stored choice counts', () => {
    window.localStorage.setItem('erp:warehouse:u1', 'w1');
    mocks.features = [Feature.MULTI_UNIT, Feature.WAREHOUSES];
    mocks.warehouses = { data: undefined, isSuccess: false, isError: false };
    const loading = renderHook(() => useWarehouseScope());
    expect(loading.result.current.ready).toBe(false);
    expect(loading.result.current.warehouseId).toBe('');
    loading.unmount();

    const w = (id: string) => ({ id, name: id, type: 'WAREHOUSE', active: true });
    mocks.warehouses = { data: [w('w1'), w('w2')], isSuccess: true, isError: false };
    const loaded = renderHook(() => useWarehouseScope());
    expect(loaded.result.current.ready).toBe(true);
    expect(loaded.result.current.warehouseId).toBe('w1');
  });

  it('is ready at once without the multi-dépôt module', () => {
    mocks.features = [];
    mocks.warehouses = { data: undefined, isSuccess: false, isError: false };
    const { result } = renderHook(() => useWarehouseScope());
    expect(result.current.ready).toBe(true);
  });
});
