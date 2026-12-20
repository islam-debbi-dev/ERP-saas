import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProductDto } from '@erp/shared';
import type * as ApiClient from '@/lib/api-client';
import messages from '@/messages/fr.json';
import { ProductCodeSearch } from './product-code-search';

const request = vi.hoisted(() => vi.fn());
const findProductByCode = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api-client', async (original) => ({
  ...(await original<typeof ApiClient>()),
  api: { request },
}));
vi.mock('@/lib/catalog', () => ({ findProductByCode }));
vi.mock('sonner', () => ({ toast: { error: toastError } }));

function product(id: string, designation: string): ProductDto {
  return {
    id,
    reference: `REF-${id}`,
    designation,
    categoryId: null,
    brandId: null,
    brandName: null,
    baseUnitId: 'u1',
    tvaRate: '19',
    minStock: '0',
    weightKg: null,
    volumeM3: null,
    statsUnit: null,
    active: true,
    version: 1,
    archivedAt: null,
    units: [],
    prices: [],
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
}

const items = [product('a', 'Lait entier'), product('b', 'Lait demi'), product('c', 'Lait cacao')];

function setup(props: { warehouseId?: string | null } = {}) {
  const onPick = vi.fn();
  render(
    <NextIntlClientProvider locale="fr" messages={messages}>
      <ProductCodeSearch
        id="s"
        label="Article"
        placeholder="Code ou nom"
        resultsLabel="Résultats"
        notFound={(code) => `introuvable ${code}`}
        onPick={onPick}
        {...props}
      />
    </NextIntlClientProvider>,
  );
  const input = screen.getByRole('combobox');
  return { onPick, input };
}

afterEach(() => {
  cleanup();
  request.mockReset();
  findProductByCode.mockReset();
  toastError.mockReset();
});

describe('ProductCodeSearch', () => {
  it('adds a barcode or reference hit at once with the typed code', async () => {
    findProductByCode.mockResolvedValue({ product: items[0], unitId: 'u1' });
    const { onPick, input } = setup();
    fireEvent.change(input, { target: { value: '613000' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(onPick).toHaveBeenCalledTimes(1));
    expect(onPick).toHaveBeenCalledWith(items[0], '613000');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect((input as HTMLInputElement).value).toBe('');
  });

  it('lists name matches and picks the second with the arrow keys and Enter', async () => {
    findProductByCode.mockResolvedValue(null);
    request.mockResolvedValue({ items, nextCursor: null });
    const { onPick, input } = setup();
    fireEvent.change(input, { target: { value: 'lait' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByRole('listbox');
    expect(screen.getAllByRole('option')).toHaveLength(3);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith(items[1], '');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect((input as HTMLInputElement).value).toBe('');
  });

  it('shows an error toast when nothing matches', async () => {
    findProductByCode.mockResolvedValue(null);
    request.mockResolvedValue({ items: [], nextCursor: null });
    const { onPick, input } = setup();
    fireEvent.change(input, { target: { value: 'zzz' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('introuvable zzz'));
    expect(onPick).not.toHaveBeenCalled();
  });

  it('closes the list and clears the field on Escape', async () => {
    findProductByCode.mockResolvedValue(null);
    request.mockResolvedValue({ items, nextCursor: null });
    const { input } = setup();
    fireEvent.change(input, { target: { value: 'lait' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByRole('listbox');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect((input as HTMLInputElement).value).toBe('');
  });

  it('sends the warehouse in the name search', async () => {
    findProductByCode.mockResolvedValue(null);
    request.mockResolvedValue({ items, nextCursor: null });
    const { input } = setup({ warehouseId: 'w9' });
    fireEvent.change(input, { target: { value: 'lait' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByRole('listbox');
    expect(request).toHaveBeenCalledWith('/products?search=lait&limit=8&warehouseId=w9');
  });

  it('ignores a second Enter while the first lookup runs', async () => {
    let release: (v: null) => void = () => {};
    findProductByCode.mockReturnValue(new Promise((r) => (release = r)));
    request.mockResolvedValue({ items, nextCursor: null });
    const { input } = setup();
    fireEvent.change(input, { target: { value: 'lait' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter' });
    release(null);
    await screen.findByRole('listbox');
    expect(findProductByCode).toHaveBeenCalledTimes(1);
  });

  it('picks a clicked row with an empty typed code', async () => {
    findProductByCode.mockResolvedValue(null);
    request.mockResolvedValue({ items, nextCursor: null });
    const { onPick, input } = setup();
    fireEvent.change(input, { target: { value: 'lait' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    const rows = await screen.findAllByRole('option');
    fireEvent.click(rows[2] as HTMLElement);
    expect(onPick).toHaveBeenCalledWith(items[2], '');
  });
});
