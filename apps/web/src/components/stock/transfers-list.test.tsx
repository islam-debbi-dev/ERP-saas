import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WarehouseType } from '@erp/shared';
import fr from '@/messages/fr.json';
import { TransfersList } from './transfers-list';
import { WarehouseSelect } from './warehouse-select';

let allowed = true;
const wh = (id: string, name: string, type: string, extra: object = {}) => ({
  id,
  name,
  type,
  isDefault: false,
  active: true,
  assignedUser: null,
  ...extra,
});
const warehouses = [
  wh('main', 'Dépôt principal', WarehouseType.MAIN, { isDefault: true }),
  wh('truck', 'Camion Amine', WarehouseType.VEHICLE),
  wh('depot2', 'Dépôt annexe', WarehouseType.SECONDARY),
];

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/auth', () => ({
  useAuth: () => ({ state: { status: 'authenticated', user: { role: 'OWNER' } } }),
  usePermission: () => allowed,
  useFeature: () => true,
}));
vi.mock('@/lib/stock', () => ({
  stockKeys: { transfers: ['stock-transfers'] },
  useWarehouses: () => ({ data: warehouses, isPending: false }),
  useTransferPages: () => ({
    isPending: false,
    isError: false,
    hasNextPage: false,
    data: { pages: [{ items: [] }] },
  }),
}));

function view(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="fr" messages={fr} timeZone="Africa/Algiers">
      <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  allowed = true;
});

describe('transfer dialog', () => {
  it('picking the truck in De sets Vers to the main dépôt: Déchargement, Start enabled', () => {
    view(<TransfersList />);
    fireEvent.click(screen.getByRole('button', { name: fr.transfers.new }));
    const fromSel = screen.getByLabelText<HTMLSelectElement>(fr.transfers.from);
    const toSel = screen.getByLabelText<HTMLSelectElement>(fr.transfers.to);
    expect(fromSel.value).toBe('main');
    expect(toSel.value).toBe('truck');
    expect(screen.getByRole('status').textContent).toContain(fr.transfers.typeLOAD);

    fireEvent.change(fromSel, { target: { value: 'truck' } });
    expect(screen.getByLabelText<HTMLSelectElement>(fr.transfers.to).value).toBe('main');
    expect(screen.getByRole('status').textContent).toContain(fr.transfers.typeUNLOAD);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: fr.transfers.start }).disabled,
    ).toBe(false);
  });

  it('without STOCK_TRANSFER there is no new-transfer button', () => {
    allowed = false;
    view(<TransfersList />);
    expect(screen.queryByRole('button', { name: fr.transfers.new })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('WarehouseSelect', () => {
  it('shows an empty option when the value is not among the options', () => {
    view(<WarehouseSelect id="w" label="Dépôt" value="gone" onChange={() => undefined} />);
    const sel = screen.getByLabelText<HTMLSelectElement>('Dépôt');
    expect(sel.value).toBe('');
  });
});
