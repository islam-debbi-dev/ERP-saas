import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientDto, PriceLevelDto, ProductDto, TenantSettingsResponse } from '@erp/shared';
import type * as ApiClient from '@/lib/api-client';
import { ApiError } from '@/lib/api-client';
import type * as Settings from '@/lib/settings';
import messages from '@/messages/fr.json';
import { SaleScreenLoader } from './sale-screen-loader';
import { SaleScreen, type ScreenLine } from './sale-screen';

const request = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}));

vi.mock('@/lib/api-client', async (original) => ({
  ...(await original<typeof ApiClient>()),
  api: { request },
}));
vi.mock('sonner', () => ({ toast }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('@/lib/auth', () => ({
  useAuth: () => ({
    state: { status: 'authenticated', user: { role: 'OWNER', permissions: [], features: [] } },
  }),
  usePermission: () => true,
  useFeature: () => false,
}));
vi.mock('@/lib/warehouse-scope', () => ({
  useWarehouseFilter: () => '',
  useWarehouseReady: () => true,
}));
vi.mock('@/lib/settings', async (original) => ({
  ...(await original<typeof Settings>()),
  useTenantSettings: () => ({ data: settings, error: null }),
}));

const settings = {
  assujettiTva: false,
  timbreEnabled: false,
  timbreThreshold: '300',
  timbreTranches: [],
  timbreMin: '5',
  timbreMax: '2500',
  creditLimitMode: 'WARN',
  defaultPrintFormat: 'A4',
} as unknown as TenantSettingsResponse;
const levels = [{ id: 'l1', position: 1, name: 'Gros' }] as unknown as PriceLevelDto[];
const client = {
  id: 'c1',
  code: 'C-1',
  name: 'Superette El Baraka',
  priceLevelId: 'l1',
  creditLimit: null,
  assignedSeller: null,
  balance: '0.00',
} as unknown as ClientDto;
const product = {
  id: 'p1',
  reference: 'REF-1',
  designation: 'Huile',
  baseUnitId: 'u1',
  tvaRate: '0',
  units: [{ unitId: 'u1', unitCode: 'PIECE', unitName: null, factorToBase: '1' }],
  prices: [{ unitId: 'u1', priceLevelId: 'l1', priceHt: '1000.00' }],
} as unknown as ProductDto;
const line = (over: Partial<ScreenLine> = {}): ScreenLine => ({
  key: 'k1',
  product,
  unitId: 'u1',
  qty: '1',
  price: '1000',
  discount: '0',
  freeQty: null,
  ...over,
});

const wrap = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <NextIntlClientProvider locale="fr" messages={messages}>
        {ui}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
const screenWith = (lines: ScreenLine[]) =>
  wrap(
    <SaleScreen
      draft={null}
      initialLines={lines}
      initialClient={client}
      levels={levels}
      settings={settings}
    />,
  );
const validerButton = () => screen.getByRole('button', { name: /^Valider/ });
const posts = () => request.mock.calls.filter(([path]) => path === '/sales/quick');

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  request.mockImplementation((path: string) => {
    if (path === '/clients/c1') return Promise.resolve(client);
    if (path === '/price-levels') return Promise.resolve(levels);
    if (path === '/sales/quick') return new Promise(() => undefined);
    if (path.startsWith('/clients?')) return Promise.resolve({ items: [], nextCursor: null });
    return Promise.resolve([]);
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('Valider on a new sale', () => {
  it('the first click sends the sale, a double click sends it once', async () => {
    screenWith([line()]);
    fireEvent.click(validerButton());
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(validerButton().hasAttribute('disabled')).toBe(true);
    fireEvent.click(validerButton());
    expect(posts()).toHaveLength(1);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each([
    ['no line', [], messages.sales.noLines],
    ['a quantity of 0', [line({ qty: '0' })], messages.sales.badQty],
  ])('with %s, the click and F9 say why nothing is validated', (_name, lines, reason) => {
    screenWith(lines);
    expect(validerButton().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(validerButton());
    expect(toast.error).toHaveBeenLastCalledWith(reason, expect.anything());
    fireEvent.keyDown(window, { key: 'F9' });
    expect(toast.error).toHaveBeenCalledTimes(2);
    expect(posts()).toHaveLength(0);
  });

  it('an amount that is not a number is named', () => {
    screenWith([line()]);
    fireEvent.change(screen.getByLabelText(/^Montant payé/), { target: { value: 'abc' } });
    fireEvent.click(validerButton());
    expect(toast.error).toHaveBeenCalledWith(messages.sales.paidInvalid, expect.anything());
  });
});

describe('/ventes/nouvelle?client=', () => {
  it('waits for the client and opens with it selected', async () => {
    let answer: (c: ClientDto) => void = () => undefined;
    const others = request.getMockImplementation()!;
    request.mockImplementation((path: string) =>
      path === '/clients/c1'
        ? new Promise<ClientDto>((resolve) => (answer = resolve))
        : (others(path) as Promise<unknown>),
    );
    wrap(<SaleScreenLoader draftId={null} clientId="c1" />);
    await waitFor(() => expect(request).toHaveBeenCalledWith('/price-levels'));
    await new Promise((r) => setTimeout(r, 20));
    // Used to open here already, without the client.
    expect(screen.queryByRole('button', { name: /^Valider/ })).toBeNull();
    answer(client);
    expect(await screen.findByText('Superette El Baraka')).toBeTruthy();
    expect(validerButton()).toBeTruthy();
  });

  it('says so when the client is unknown or not allowed', async () => {
    const others = request.getMockImplementation()!;
    request.mockImplementation((path: string) =>
      path === '/clients/x'
        ? Promise.reject(new ApiError(404, 'NOT_FOUND', 'Client not found'))
        : (others(path) as Promise<unknown>),
    );
    wrap(<SaleScreenLoader draftId={null} clientId="x" />);
    expect(await screen.findByText(messages.sales.clientUnavailable)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Valider/ })).toBeNull();
    expect(
      screen.getByRole('link', { name: messages.sales.newWithoutClient }).getAttribute('href'),
    ).toBe('/ventes/nouvelle');
  });
});
