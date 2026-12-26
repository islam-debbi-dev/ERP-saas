import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Permission, type PurchaseDto } from '@erp/shared';
import messages from '@/messages/fr.json';
import { PurchaseView } from './purchase-view';
import { PurchasesList } from './purchases-list';
import { SuppliersManager } from './suppliers-manager';

/** audit-02 B-7: a figure the user may not read has no column, label or "0,00 DA". */
const auth = vi.hoisted(() => ({ permissions: [] as string[] }));

vi.mock('@/lib/auth', () => ({
  useAuth: () => ({
    state: { status: 'authenticated', user: { role: 'SELLER', permissions: auth.permissions } },
  }),
  usePermission: (p: string) => auth.permissions.includes(p),
  useFeature: () => false,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
  usePathname: () => '/achats',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/purchases', () => ({
  purchaseKeys: { all: ['purchases'], one: (id: string) => ['purchases', id] },
  useSuppliers: () => ({
    isPending: false,
    data: {
      items: [{ id: 's1', name: 'Cevital', currency: 'DZD', balance: '1234.00' }],
    },
  }),
  usePurchasePages: () => ({
    isPending: false,
    isError: false,
    hasNextPage: false,
    data: {
      pages: [
        {
          items: [
            {
              id: 'p1',
              number: 'BR-2026-000001',
              status: 'VALIDATED',
              supplier: { id: 's1', name: 'Cevital' },
              documentDate: '2026-10-20',
              totalTtc: null,
              currency: 'DZD',
              totalCurrency: null,
              lineCount: 1,
            },
          ],
        },
      ],
    },
  }),
}));
vi.mock('@/lib/catalog', () => ({ useUnitLabel: () => () => 'Carton' }));

const hidden: PurchaseDto = {
  id: 'p1',
  number: 'BR-2026-000001',
  status: 'VALIDATED',
  supplier: { id: 's1', name: 'Cevital' },
  warehouse: null,
  documentDate: '2026-10-20',
  supplierRef: null,
  note: null,
  totalHt: null,
  totalTva: null,
  totalTtc: null,
  tvaByRate: null,
  paidAmount: null,
  paidMode: 'ESPECES',
  paidCashAccount: null,
  currency: 'EUR',
  exchangeRate: '150',
  totalCurrency: null,
  importFile: null,
  version: 2,
  createdAt: '2026-10-20T10:00:00.000Z',
  validatedAt: '2026-10-20T10:00:00.000Z',
  cancelledAt: null,
  lines: [
    {
      id: 'l1',
      position: 1,
      productId: 'x',
      unitId: 'u',
      designation: 'Huile 5 L',
      unitCode: 'CARTON',
      unitName: null,
      factorToBase: '4.000',
      tvaRate: '19.00',
      qty: '10.000',
      qtyBase: '40.000',
      unitCost: null,
      lineHt: null,
      unitCostCurrency: null,
      landedUnitCostBase: null,
      returnedQtyBase: '4.000',
    },
  ],
  packagingReceived: [],
  returns: [
    {
      id: 'r1',
      number: 'RF-2026-000001',
      note: null,
      totalHt: null,
      totalTva: null,
      totalTtc: null,
      createdAt: '2026-10-21T10:00:00.000Z',
      lines: [{ purchaseLineId: 'l1', qty: '1.000', qtyBase: '4.000', lineHt: null }],
    },
  ],
};

function show(node: ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="fr" messages={messages} timeZone="Africa/Algiers">
        {node}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const t = messages.purchases;

// The list picks cards or a table from the screen width.
window.matchMedia = () =>
  ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }) as unknown as MediaQueryList;

afterEach(() => {
  cleanup();
  auth.permissions = [];
});

describe('bon de réception without VIEW_COST_AND_MARGIN', () => {
  it('keeps quantities and returns, with no cost column, total or currency line', () => {
    const { container } = show(<PurchaseView purchase={hidden} />);
    expect(screen.getByText('Huile 5 L')).toBeTruthy();
    expect(screen.getByText('RF-2026-000001')).toBeTruthy();
    for (const label of [t.colCost, t.colLineHt, t.totalHt, t.totalTtc, t.paid, t.currencyRate]) {
      expect(container.textContent).not.toContain(label);
    }
    expect(container.textContent).not.toMatch(/NaN|0,00|DA\b|null/);
  });

  it('says a draft shown read-only is a draft, not a cancelled one', () => {
    show(<PurchaseView purchase={{ ...hidden, status: 'DRAFT', number: null, returns: [] }} />);
    expect(screen.getByRole('status').textContent).toBe(
      (t as Record<string, string>)['readOnlyDraft'],
    );
  });

  it('shows the columns to who may read costs', () => {
    auth.permissions = [Permission.VIEW_COST_AND_MARGIN];
    const { container } = show(<PurchaseView purchase={{ ...hidden, totalTtc: '13090.00' }} />);
    for (const label of [t.colCost, t.colLineHt, t.totalTtc]) {
      expect(container.textContent).toContain(label);
    }
  });
});

describe('purchases list', () => {
  it('has no total column without the right to costs', () => {
    show(<PurchasesList />);
    expect(screen.queryByText(t.colTotal)).toBeNull();
  });

  it.each([Permission.VIEW_COST_AND_MARGIN, Permission.PURCHASES_CREATE])(
    'has it with %s (who enters BRs reads the totals of drafts)',
    (permission) => {
      auth.permissions = [permission];
      show(<PurchasesList />);
      expect(screen.getAllByText(t.colTotal).length).toBeGreaterThan(0);
    },
  );
});

describe('suppliers list', () => {
  it('shows balances with SUPPLIERS_ACCOUNT, whatever the role', () => {
    auth.permissions = [Permission.SUPPLIERS_ACCOUNT];
    const { container } = show(<SuppliersManager />);
    expect(container.textContent).toMatch(/234,00/);
  });

  it('shows none without it', () => {
    const { container } = show(<SuppliersManager />);
    expect(container.textContent).not.toMatch(/234,00/);
  });
});
