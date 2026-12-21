import { cleanup, render, renderHook, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Permission } from '@erp/shared';
import fr from '@/messages/fr.json';
import type * as StockLib from '@/lib/stock';
import { useCanOpenTransfers } from '@/lib/stock';
import { WarehousesManager } from './warehouses-manager';

let granted: string[] = [];

vi.mock('@/lib/auth', () => ({
  useAuth: () => ({
    state: { status: 'authenticated', user: { permissions: granted, features: [] } },
  }),
  usePermission: (p: string) => granted.includes(p),
  useFeature: () => true,
}));
vi.mock('@/components/shared/feature-gate', () => ({
  FeatureGate: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('@/components/shared/page-header', () => ({
  PageHeader: ({ more }: { more?: Array<{ label: string; href?: string } | false> }) => (
    <nav>
      {(more ?? []).flatMap((m) => (m && m.href ? [<a key={m.label} href={m.href}>{m.label}</a>] : []))}
    </nav>
  ),
}));
vi.mock('@/lib/stock', async (original) => ({
  ...(await original<typeof StockLib>()),
  useWarehouses: () => ({ data: [], isPending: false }),
  useSaveWarehouse: () => ({ mutate: vi.fn(), isPending: false }),
  useArchiveWarehouse: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/lib/sales-force', () => ({ useSellers: () => ({ data: [] }) }));

afterEach(cleanup);

function wrap({ children }: { children: React.ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="fr" messages={fr}>
        {children}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

describe('links to /stock/transferts', () => {
  it('the shared rule is STOCK_TRANSFER', () => {
    granted = [Permission.STOCK_TRANSFER];
    expect(renderHook(() => useCanOpenTransfers()).result.current).toBe(true);
    granted = [Permission.STOCK_ADJUST];
    expect(renderHook(() => useCanOpenTransfers()).result.current).toBe(false);
  });

  it('Dépôts shows the link with STOCK_TRANSFER', () => {
    granted = [Permission.STOCK_TRANSFER];
    const { container } = render(<WarehousesManager />, { wrapper: wrap });
    expect(container.querySelector('a[href="/stock/transferts"]')).not.toBeNull();
    expect(screen.getAllByText(fr.warehouses.transfers).length).toBeGreaterThan(0);
  });

  it('Dépôts hides the link without STOCK_TRANSFER', () => {
    granted = [Permission.SETTINGS_EDIT];
    const { container } = render(<WarehousesManager />, { wrapper: wrap });
    expect(container.querySelector('a[href="/stock/transferts"]')).toBeNull();
  });
});
