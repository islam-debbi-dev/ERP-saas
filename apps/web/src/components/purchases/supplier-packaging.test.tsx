import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Permission, type PurchaseDto, Role, type SupplierDto } from '@erp/shared';
import messages from '@/messages/fr.json';
import { PurchaseEditor } from './purchase-editor';
import { SupplierPackagingCard } from './supplier-packaging-card';

const state = vi.hoisted(() => ({
  permissions: [] as string[],
  packaging: true,
  request: vi.fn(),
  warning: vi.fn(),
}));

vi.mock('@/lib/api-client', () => ({ api: { request: state.request } }));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: state.warning },
}));
vi.mock('@/lib/auth', () => ({
  useAuth: () => ({ state: { status: 'authenticated', user: { role: Role.OWNER } } }),
  usePermission: (p: string) => state.permissions.includes(p),
  useFeature: (f: string) => f === 'PACKAGING' && state.packaging,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));
vi.mock('@/lib/purchases', () => ({
  purchaseKeys: { all: ['purchases'], one: (id: string) => ['purchases', id] },
  useSuppliers: () => ({ data: { items: [{ id: 's1', name: 'Cevital', currency: 'DZD' }] } }),
}));
vi.mock('@/lib/distribution', () => ({
  usePackagingTypes: () => ({
    isPending: false,
    isError: false,
    data: [{ id: 't1', name: 'Palette bois' }],
  }),
}));
vi.mock('@/lib/catalog', () => ({ useUnitLabel: () => () => 'Carton' }));
vi.mock('@/lib/import-files', () => ({ useOpenImportFiles: () => ({ data: undefined }) }));
vi.mock('@/components/products/product-code-search', () => ({ ProductCodeSearch: () => null }));
vi.mock('@/components/stock/warehouse-select', () => ({ WarehouseSelect: () => null }));

function show(node: ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="fr" messages={messages} timeZone="Africa/Algiers">
        {node}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  state.permissions = [];
  state.packaging = true;
  state.request.mockReset();
  state.warning.mockReset();
});

const draft = (packagingReceived: PurchaseDto['packagingReceived']) =>
  ({ id: 'p1', version: 3, packagingReceived }) as PurchaseDto;

function editor(purchase: PurchaseDto) {
  state.request.mockResolvedValue({ ...purchase, version: 4 });
  show(
    <PurchaseEditor
      purchase={purchase}
      initialLines={[]}
      initialHeader={{
        supplierId: 's1',
        documentDate: '2026-12-26',
        supplierRef: '',
        warehouseId: '',
        note: '',
        paidAmount: '',
        paidMode: 'ESPECES',
        paidCashAccountId: '',
        exchangeRate: '',
        importFileId: '',
      }}
      assujettiTva
      levels={[]}
    />,
  );
}

async function savedBody() {
  fireEvent.click(screen.getByRole('button', { name: messages.purchases.saveDraft }));
  await waitFor(() => expect(state.request).toHaveBeenCalled());
  return (state.request.mock.calls[0]![1] as { body: Record<string, unknown> }).body;
}

const type = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('BR editor packaging', () => {
  it('sends the typed counts, whole numbers only', async () => {
    editor(draft([]));
    type(/Palette bois/, '1a2');
    expect(await savedBody()).toMatchObject({
      packagingReceived: [{ packagingTypeId: 't1', qty: 12 }],
    });
  });

  it('sends [] when the count is cleared', async () => {
    editor(draft([{ packagingTypeId: 't1', name: 'Palette bois', qty: 5 }]));
    type(/Palette bois/, '');
    expect(await savedBody()).toMatchObject({ packagingReceived: [] });
  });

  it('omits the field when the module is off', async () => {
    state.packaging = false;
    editor(draft([{ packagingTypeId: 't1', name: 'Palette bois', qty: 5 }]));
    expect(screen.queryByText(messages.supplierPackaging.received)).toBeNull();
    expect(await savedBody()).not.toHaveProperty('packagingReceived');
  });

  it('keeps a saved row whose type was archived since', async () => {
    editor(draft([{ packagingTypeId: 'old', name: 'Ancienne palette', qty: 3 }]));
    expect(screen.getByText(messages.supplierPackaging.archived)).toBeTruthy();
    expect(await savedBody()).toMatchObject({
      packagingReceived: [{ packagingTypeId: 'old', qty: 3 }],
    });
  });
});

const supplier = { id: 's1', name: 'Cevital', archivedAt: null } as SupplierDto;
const balance = {
  packagingTypeId: 't1',
  name: 'Palette bois',
  balance: -2,
  hasOpening: false,
  depositValue: '500.00',
  indicativeValue: '-1000.00',
  archived: false,
};

function card(balances = [balance], entries: object[] = []) {
  state.request.mockImplementation((path: string) =>
    Promise.resolve(
      path === '/supplier-packaging-movements'
        ? { balance: -3, negative: true }
        : {
            supplierId: 's1',
            balances,
            indicativeTotal: '0.00',
            entries,
            nextCursor: null,
          },
    ),
  );
  show(<SupplierPackagingCard supplier={supplier} />);
}

const { actionRETURN, actionADJUST, actionOPENING } = messages.supplierPackaging;
const button = (name: string) => screen.queryByRole('button', { name });

describe('supplier packaging card', () => {
  it('lets a magasinier give back only', async () => {
    state.permissions = [Permission.PURCHASES_CREATE];
    card();
    await screen.findByText(messages.supplierPackaging.overReturned);
    expect(button(actionRETURN)).toBeTruthy();
    expect(button(actionADJUST)).toBeNull();
    expect(button(actionOPENING)).toBeNull();
  });

  it('gives the account holder every action', async () => {
    state.permissions = [Permission.PURCHASES_CREATE, Permission.SUPPLIERS_ACCOUNT];
    card();
    await screen.findByText(messages.supplierPackaging.overReturned);
    for (const name of [actionRETURN, actionADJUST, actionOPENING]) {
      expect(button(name)).toBeTruthy();
    }
  });

  it('warns when a return leaves the count below zero', async () => {
    state.permissions = [Permission.PURCHASES_CREATE];
    card();
    await screen.findByText(messages.supplierPackaging.overReturned);
    fireEvent.click(button(actionRETURN)!);
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(messages.supplierPackaging.qtyRETURN), {
      target: { value: '1' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: messages.common.save }));
    await waitFor(() =>
      expect(state.warning).toHaveBeenCalledWith(
        messages.supplierPackaging.negativeWarning,
        expect.anything(),
      ),
    );
    expect(state.request).toHaveBeenCalledWith(
      '/supplier-packaging-movements',
      expect.objectContaining({
        body: { supplierId: 's1', packagingTypeId: 't1', type: 'RETURN', qty: 1, note: null },
      }),
    );
  });

  it('keeps the counts readable with the module off, without buttons', async () => {
    state.packaging = false;
    state.permissions = [Permission.PURCHASES_CREATE, Permission.SUPPLIERS_ACCOUNT];
    card();
    await screen.findByText(messages.supplierPackaging.overReturned);
    expect(button(actionRETURN)).toBeNull();
  });

  it('words only receipts and returns, the rest is a signed count', async () => {
    const entry = (id: string, type: string, qty: number) => ({
      id,
      type,
      qty,
      balanceAfter: 0,
      packagingName: 'Palette bois',
      label: '',
      note: null,
      refType: null,
      refId: null,
      createdAt: '2026-12-26T10:00:00.000Z',
    });
    card(
      [balance],
      [
        entry('e1', 'RECEIPT', 7),
        entry('e2', 'RETURN', -3),
        entry('e3', 'OPENING', 12),
        entry('e4', 'ADJUST', -5),
        entry('e5', 'REVERSAL', -7),
      ],
    );
    await screen.findByText('Reçu : 7');
    expect(screen.getByText('Rendu : 3')).toBeTruthy();
    for (const signed of ['+12', '-5', '-7']) expect(screen.getByText(signed)).toBeTruthy();
    expect(screen.queryByText(/(Reçu|Rendu) : (12|5)$/)).toBeNull();
  });

  it('is hidden with the module off and nothing recorded', async () => {
    state.packaging = false;
    card([]);
    await waitFor(() => expect(state.request).toHaveBeenCalled());
    expect(screen.queryByText(messages.supplierPackaging.title)).toBeNull();
  });
});
