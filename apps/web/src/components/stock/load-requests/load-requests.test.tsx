import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Feature, type LoadRequestDto, Permission } from '@erp/shared';
import { SidebarProvider } from '@/components/ui/sidebar';
import { AppSidebar } from '@/components/layout/app-sidebar';
import { ApiError } from '@/lib/api-client';
import fr from '@/messages/fr.json';
import { LoadRequestPage } from './load-request-page';
import { LoadRequestLists } from './load-request-list';

interface Sent {
  method?: string;
  body?: unknown;
  idempotencyKey?: string;
}

const env = vi.hoisted(() => ({
  features: [] as string[],
  permissions: [] as string[],
  request: vi.fn<(path: string, options?: Sent) => Promise<unknown>>(),
  toastError: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/stock/transferts',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), warning: vi.fn(), error: env.toastError },
}));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/lib/overview', () => ({ useHasOverview: () => false }));
vi.mock('@/lib/todo', () => ({ useVisibleTodo: () => ({ count: 0 }) }));
vi.mock('@/lib/auth', () => ({
  useFeatures: () => env.features,
  useFeature: (f: string) => env.features.includes(f),
  usePermission: (p: string) => env.permissions.includes(p),
  useAuth: () => ({
    state: {
      status: 'authenticated',
      user: {
        id: 'u1',
        role: 'OWNER',
        permissions: env.permissions,
        fullName: 'Owner',
        tenantName: 'Demo',
        email: 'owner@example.test',
      },
    },
    logout: vi.fn(),
  }),
}));
vi.mock('@/lib/catalog', () => ({
  useUnits: () => ({
    data: [
      { code: 'CARTON', name: null, allowsDecimal: false },
      { code: 'KG', name: null, allowsDecimal: true },
    ],
  }),
  useUnitLabel: () => (u?: { code: string }) => u?.code ?? '',
}));
vi.mock('@/components/shared/feature-gate', () => ({
  FeatureGate: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('@/components/shared/print-button', () => ({
  PrintButton: ({ path }: { path: string }) => <button data-path={path}>print</button>,
}));
vi.mock('@/lib/api-client', async (original) => ({
  ...(await original<object>()),
  api: { request: env.request },
}));

const t = fr.loadRequests;

const line = (productId: string, designation: string, extra: object = {}) => ({
  productId,
  reference: `R-${productId}`,
  designation,
  unitId: `unit-${productId}`,
  unitCode: 'CARTON',
  qty: '10',
  loadedQty: null,
  factorToBase: '12',
  available: '600',
  ...extra,
});

const request = (extra: Partial<LoadRequestDto> = {}): LoadRequestDto => ({
  id: 'r1',
  status: 'PENDING',
  truck: { id: 't1', name: 'Camion Amine', code: 'VAN-01' },
  requester: { id: 's1', fullName: 'Amine' },
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  version: 1,
  decidedAt: null,
  warehouse: { id: 'w1', name: 'Dépôt principal' },
  note: 'Avant 8 h',
  refuseReason: null,
  cancelledAt: null,
  transfer: null,
  lines: [line('a', 'Huile'), line('b', 'Sucre', { available: '30' })],
  ...extra,
});

let detail = request();

function view(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <NextIntlClientProvider locale="fr" messages={fr} timeZone="Africa/Algiers">
      <QueryClientProvider client={client}>{ui}</QueryClientProvider>
    </NextIntlClientProvider>,
  );
}

const posts = () =>
  env.request.mock.calls.flatMap(([path, o]) => (o?.method === 'POST' ? [[path, o] as const] : []));
const input = (name: string) =>
  screen.getByLabelText<HTMLInputElement>(new RegExp(`${t.toLoad} ${name}`));
const acceptButton = () => screen.getByRole<HTMLButtonElement>('button', { name: t.accept });
const rowOf = (name: string) =>
  screen.getAllByTestId('request-line').find((r) => r.textContent?.includes(name))!;

beforeEach(() => {
  // jsdom has none; the sticky bar measures itself with it.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  env.features = Object.values(Feature);
  env.permissions = [Permission.STOCK_TRANSFER];
  detail = request();
  env.toastError.mockReset();
  env.request.mockReset();
  env.request.mockImplementation((path: string) => {
    if (path === '/load-requests/r1') return Promise.resolve(detail);
    if (path === '/load-requests/count') return Promise.resolve({ pending: 0 });
    return Promise.resolve({ items: [], nextCursor: null });
  });
});
afterEach(cleanup);

describe('menu badge', () => {
  const sidebar = (pending: number) => {
    env.request.mockResolvedValue({ pending });
    return view(
      <SidebarProvider defaultOpen>
        <AppSidebar />
      </SidebarProvider>,
    );
  };
  const item = () => screen.getByRole('link', { name: fr.nav.transfers }).closest('li')!;
  const badge = () => item().querySelector('[data-sidebar="menu-badge"]');

  it('shows nothing when no request waits', async () => {
    sidebar(0);
    await waitFor(() => expect(env.request).toHaveBeenCalledTimes(1));
    expect(badge()).toBeNull();
  });

  it('shows the number, with a sentence for screen readers', async () => {
    sidebar(3);
    await waitFor(() => expect(badge()).not.toBeNull());
    expect(badge()!.textContent).toBe('33 demandes en attente');
    expect(badge()!.querySelector('[aria-hidden]')!.textContent).toBe('3');
    expect(env.request).toHaveBeenCalledWith('/load-requests/count', expect.anything());
  });

  it('shows 9+ above 9', async () => {
    sidebar(12);
    await waitFor(() => expect(badge()?.querySelector('[aria-hidden]')?.textContent).toBe('9+'));
  });

  it('sends no request without STOCK_TRANSFER', async () => {
    env.permissions = [];
    sidebar(3);
    await new Promise((r) => setTimeout(r, 20));
    expect(env.request).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: fr.nav.transfers })).toBeNull();
  });

  it('sends no request without the module', async () => {
    env.features = env.features.filter((f) => f !== Feature.WAREHOUSES);
    sidebar(3);
    await new Promise((r) => setTimeout(r, 20));
    expect(env.request).not.toHaveBeenCalled();
  });
});

describe('request list', () => {
  const summary = (id: string, extra: object = {}) => ({
    id,
    status: 'PENDING',
    truck: { id: 't1', name: 'Camion Amine', code: 'VAN-01' },
    requester: { id: 's1', fullName: 'Amine' },
    createdAt: new Date(Date.now() - 20 * 60_000).toISOString(),
    updatedAt: new Date().toISOString(),
    version: 1,
    lineCount: 2,
    decidedAt: null,
    ...extra,
  });

  it('loads each list on its own, dates an old request and pages with Charger plus', async () => {
    env.request.mockImplementation((path: string) =>
      Promise.resolve(
        path.includes('status=PENDING')
          ? {
              items: [summary('old', { createdAt: '2026-01-05T09:00:00.000Z' })],
              nextCursor: path.includes('cursor') ? null : 'old',
            }
          : { items: [summary('done', { status: 'REFUSED' })], nextCursor: null },
      ),
    );
    view(<LoadRequestLists />);
    const pending = await screen.findByTestId('load-requests-PENDING');
    await within(pending).findByRole('link');
    expect(within(pending).getByRole('link').getAttribute('href')).toBe(
      '/stock/transferts/demandes/old',
    );
    expect(within(pending).getByTestId('sent-earlier-day').textContent).toContain('5 janvier');
    expect(within(pending).getByRole('link').textContent).toContain('2 articles');
    const handled = screen.getByTestId('load-requests-HANDLED');
    expect((await within(handled).findByRole('link')).textContent).toContain(t.statusREFUSED);
    expect(within(handled).queryByTestId('sent-earlier-day')).toBeNull();
    fireEvent.click(within(pending).getByRole('button', { name: t.loadMore }));
    await waitFor(() =>
      expect(env.request).toHaveBeenCalledWith(
        '/load-requests?status=PENDING&limit=50&cursor=old',
        expect.anything(),
      ),
    );
  });
});

describe('request page', () => {
  it('prefills the asked quantity and marks a line above the stock', async () => {
    view(<LoadRequestPage id="r1" />);
    await screen.findByText('Huile');
    expect(input('Huile').value).toBe('10');
    expect(rowOf('Huile').dataset.over).toBeUndefined();
    // 30 pieces are 2,5 cartons: 2 whole cartons can be loaded.
    expect(rowOf('Sucre').dataset.over).toBe('true');
    expect(rowOf('Sucre').textContent).toContain(t.overStock);
    expect(rowOf('Sucre').textContent).toContain(`${t.available}2 CARTON`);
    fireEvent.click(within(rowOf('Sucre')).getByRole('button', { name: t.useAvailable }));
    expect(input('Sucre').value).toBe('2');
    expect(rowOf('Sucre').dataset.over).toBeUndefined();
  });

  it('never prefills below zero from a negative stock', async () => {
    detail = request({ lines: [line('a', 'Huile', { available: '-24' })] });
    view(<LoadRequestPage id="r1" />);
    await screen.findByText('Huile');
    fireEvent.click(screen.getByRole('button', { name: t.useAvailable }));
    expect(input('Huile').value).toBe('0');
  });

  it('asks to refuse when everything is at 0', async () => {
    view(<LoadRequestPage id="r1" />);
    await screen.findByText('Huile');
    fireEvent.change(input('Huile'), { target: { value: '0' } });
    fireEvent.change(input('Sucre'), { target: { value: '0' } });
    expect(acceptButton().disabled).toBe(true);
    expect(screen.getByText(t.allZero)).not.toBeNull();
  });

  it('confirms with the truck and the counts, sends the body, keeps the key on a retry', async () => {
    env.request.mockImplementation((path: string, o?: { method?: string }) => {
      if (o?.method === 'POST') return Promise.reject(new ApiError(0, 'NETWORK', 'down'));
      return Promise.resolve(detail);
    });
    view(<LoadRequestPage id="r1" />);
    await screen.findByText('Huile');
    fireEvent.change(input('Huile'), { target: { value: '8,5' } });
    fireEvent.change(input('Sucre'), { target: { value: '0' } });
    const send = async (count: number) => {
      fireEvent.click(acceptButton());
      const dialog = await screen.findByRole('alertdialog');
      expect(dialog.textContent).toContain('1 article sera chargé dans le camion VAN-01');
      expect(dialog.textContent).toContain('1 article « Non chargé ».');
      fireEvent.click(within(dialog).getByRole('button', { name: t.accept }));
      await waitFor(() => expect(posts()).toHaveLength(count));
      await waitFor(() => expect(acceptButton().disabled).toBe(false));
    };
    await send(1);
    await send(2);
    fireEvent.change(input('Huile'), { target: { value: '7' } });
    await send(3);
    const [first, retry, changed] = posts().map(([, o]) => o);
    expect(posts()[0]![0]).toBe('/load-requests/r1/accept');
    expect(first!.body).toEqual({
      version: 1,
      lines: [
        { productId: 'a', qty: '8.5' },
        { productId: 'b', qty: '0' },
      ],
    });
    expect(retry!.idempotencyKey).toBe(first!.idempotencyKey);
    expect(changed!.idempotencyKey).not.toBe(first!.idempotencyKey);
  });

  it('after a change by the requester: says it, marks the lines, keeps what was typed', async () => {
    env.request.mockImplementation((path: string, o?: { method?: string }) => {
      if (o?.method === 'POST') {
        detail = request({
          version: 2,
          lines: [line('a', 'Huile'), line('b', 'Sucre', { qty: '4' }), line('c', 'Café')],
        });
        return Promise.reject(new ApiError(409, 'LOAD_REQUEST_CHANGED', 'changed', { version: 2 }));
      }
      return Promise.resolve(detail);
    });
    detail = request({
      lines: [line('a', 'Huile'), line('b', 'Sucre'), line('d', 'Thé')],
    });
    view(<LoadRequestPage id="r1" />);
    await screen.findByText('Huile');
    fireEvent.change(input('Huile'), { target: { value: '6' } });
    fireEvent.change(input('Sucre'), { target: { value: '9' } });
    fireEvent.click(acceptButton());
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: t.accept }),
    );
    await screen.findByText(t.changedTitle);
    expect(input('Huile').value).toBe('6');
    expect(input('Sucre').value).toBe('4');
    expect(rowOf('Huile').dataset.changed).toBeUndefined();
    expect(rowOf('Sucre').dataset.changed).toBe('true');
    expect(rowOf('Sucre').textContent).toContain('Modifié : 10 CARTON → 4 CARTON');
    expect(rowOf('Café').textContent).toContain(t.newLine);
    expect(screen.getByText('Article retiré : Thé')).not.toBeNull();
  });

  it('shows the final state when the request was already handled', async () => {
    env.request.mockImplementation((path: string, o?: { method?: string }) => {
      if (o?.method === 'POST') {
        detail = request({ status: 'CANCELLED', cancelledAt: new Date().toISOString() });
        return Promise.reject(new ApiError(409, 'LOAD_REQUEST_NOT_PENDING', 'no'));
      }
      return Promise.resolve(detail);
    });
    view(<LoadRequestPage id="r1" />);
    await screen.findByText('Huile');
    fireEvent.click(acceptButton());
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: t.accept }),
    );
    await screen.findByText(t.notPending);
    await screen.findByText(/Annulée le/);
    expect(screen.queryByRole('button', { name: t.accept })).toBeNull();
  });

  it('names the product when the stock is short, and keeps what was typed', async () => {
    env.request.mockImplementation((path: string, o?: { method?: string }) =>
      o?.method === 'POST'
        ? Promise.reject(new ApiError(409, 'STOCK_INSUFFICIENT', 'no', { productId: 'b' }))
        : Promise.resolve(detail),
    );
    view(<LoadRequestPage id="r1" />);
    await screen.findByText('Huile');
    fireEvent.change(input('Huile'), { target: { value: '3' } });
    fireEvent.click(acceptButton());
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: t.accept }),
    );
    await screen.findByText('Stock insuffisant pour « Sucre ». Rien n’a été chargé.');
    expect(input('Huile').value).toBe('3');
  });

  it('refuses without a reason', async () => {
    env.request.mockImplementation((path: string, o?: { method?: string }) => {
      if (o?.method === 'POST') {
        detail = request({ status: 'REFUSED', decidedAt: new Date().toISOString() });
      }
      return Promise.resolve(detail);
    });
    view(<LoadRequestPage id="r1" />);
    await screen.findByText('Huile');
    fireEvent.click(screen.getByRole('button', { name: t.refuse }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: t.refuse }));
    await screen.findByText(t.noReason);
    expect(posts()[0]![0]).toBe('/load-requests/r1/refuse');
    expect(posts()[0]![1].body).toEqual({ version: 1, reason: undefined });
    expect(posts()[0]![1].idempotencyKey).toBeTruthy();
  });

  const accepted = (transferStatus: 'VALIDATED' | 'CANCELLED') =>
    request({
      status: 'ACCEPTED',
      transfer: { id: 'tr1', number: 'TR-2026-000007', status: transferStatus },
      lines: [
        line('a', 'Huile', { loadedQty: '10' }),
        line('b', 'Sucre', { loadedQty: '8' }),
        line('c', 'Café', { loadedQty: '0' }),
      ],
    });

  it('shows asked and loaded, marks what changed, links the chargement and its bon', async () => {
    detail = accepted('VALIDATED');
    view(<LoadRequestPage id="r1" />);
    await screen.findByText('Huile');
    expect(rowOf('Huile').dataset.changed).toBeUndefined();
    expect(rowOf('Sucre').dataset.changed).toBe('true');
    expect(rowOf('Sucre').querySelector('svg')).not.toBeNull();
    expect(rowOf('Café').textContent).toContain(t.notLoaded);
    expect(
      screen.getByRole('link', { name: new RegExp(t.openTransfer) }).getAttribute('href'),
    ).toBe('/stock/transferts/tr1');
    expect(screen.getByRole('button', { name: 'print' }).dataset.path).toBe(
      '/documents/TR/tr1/pdf',
    );
    expect(screen.queryByText(t.transferCancelled)).toBeNull();
    expect(screen.queryByRole('button', { name: t.accept })).toBeNull();
  });

  it('says the chargement was cancelled later', async () => {
    detail = accepted('CANCELLED');
    view(<LoadRequestPage id="r1" />);
    expect(await screen.findByText(t.transferCancelled)).not.toBeNull();
  });
});
