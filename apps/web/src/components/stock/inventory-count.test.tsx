import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { InventoryDto } from '@erp/shared';
import type * as Stock from '@/lib/stock';
import messages from '@/messages/fr.json';
import { InventoryCount } from './inventory-count';

const inventory = vi.hoisted(() => ({ data: undefined as InventoryDto | undefined }));
const apiRequest = vi.hoisted(() => ({
  current: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
}));
vi.mock('@/lib/api-client', () => ({
  api: { request: (...args: unknown[]) => apiRequest.current(...args) },
}));
vi.mock('@/lib/stock', async (original) => ({
  ...(await original<typeof Stock>()),
  useInventory: () => ({ data: inventory.data, isError: false }),
}));
vi.mock('@/lib/auth', () => ({ usePermission: () => false, useFeature: () => false }));
vi.mock('@/lib/catalog', () => ({ useUnitLabel: () => () => 'pièce' }));
vi.mock('@/components/products/product-code-search', () => ({ ProductCodeSearch: () => null }));

const count = (over: Partial<InventoryDto>): InventoryDto => ({
  id: 'i1',
  number: 'INV-2026-000004',
  status: 'OPEN',
  warehouseId: 'd1',
  note: null,
  createdAt: '2026-12-22T07:00:00.000Z',
  validatedAt: null,
  cancelledAt: null,
  canCancel: false,
  lines: [],
  ...over,
});
const show = (over: Partial<InventoryDto>) => {
  inventory.data = count(over);
  render(
    <NextIntlClientProvider locale="fr" messages={messages}>
      <QueryClientProvider client={new QueryClient()}>
        <InventoryCount id="i1" />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
};
const button = () => screen.queryByRole('button', { name: messages.inventory.cancelInventory });

beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(cleanup);

describe('cancel button of a count', () => {
  it('shows when the API says this user may cancel it', () => {
    show({ canCancel: true });
    expect(button()).not.toBeNull();
  });

  it('is absent for the others, and on a closed count', () => {
    show({ canCancel: false });
    expect(button()).toBeNull();
    cleanup();
    show({ status: 'CANCELLED', canCancel: false });
    expect(button()).toBeNull();
  });
});

describe('cancel dialog of a count', () => {
  const line = (n: number) =>
    ({
      productId: `p${n}`,
      designation: `Produit ${n}`,
      reference: `REF${n}`,
      countedQtyBase: '2.000',
      expectedQtyBase: null,
      diffQtyBase: null,
    }) as unknown as InventoryDto['lines'][number];

  it('says how many counted lines will be lost', () => {
    show({ canCancel: true, lines: [line(1), line(2)] });
    fireEvent.click(button()!);
    expect(screen.getByText(/2 lignes comptées seront perdues/)).not.toBeNull();
  });

  it('keeps the plain text when nothing is counted', () => {
    show({ canCancel: true });
    fireEvent.click(button()!);
    expect(screen.getByText(/Le comptage sera abandonné/)).not.toBeNull();
    expect(screen.queryByText(/perdue/)).toBeNull();
  });

  it('still cancels on confirm', () => {
    const request = vi.fn(() => Promise.resolve(count({})));
    apiRequest.current = request;
    show({ canCancel: true, lines: [line(1)] });
    fireEvent.click(button()!);
    const confirm = screen.getAllByRole('button', { name: messages.inventory.cancelInventory });
    fireEvent.click(confirm[confirm.length - 1]!);
    return vi.waitFor(() =>
      expect(request).toHaveBeenCalledWith('/inventories/i1/cancel', expect.anything()),
    );
  });
});
