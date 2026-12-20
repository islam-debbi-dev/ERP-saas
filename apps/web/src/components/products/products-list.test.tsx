import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/fr.json';
import { ProductsList } from './products-list';

const pagesState = vi.hoisted(() => ({
  value: {
    data: { pages: [{ items: [], nextCursor: null }] },
    isPending: false,
    isFetching: false,
    isFetchingNextPage: false,
    hasNextPage: false,
    fetchNextPage: () => Promise.resolve(),
  },
}));

vi.mock('@/lib/catalog', () => ({
  flattenCategories: () => [],
  useCategories: () => ({ data: [] }),
  usePriceLevels: () => ({ data: [] }),
  useUnitLabel: () => () => '',
  useProductPages: () => pagesState.value,
}));
vi.mock('@/lib/auth', () => ({ useFeature: () => false }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/shared/page-header', () => ({ PageHeader: () => null }));
vi.mock('@/components/table/data-table', () => ({ DataTable: () => null }));

function renderList() {
  return render(
    <NextIntlClientProvider locale="fr" messages={messages}>
      <ProductsList />
    </NextIntlClientProvider>,
  );
}

const search = () => screen.getByRole('searchbox', { name: messages.products.searchLabel });

afterEach(() => {
  cleanup();
  pagesState.value = { ...pagesState.value, isFetching: false };
});

describe('ProductsList search', () => {
  it('shows nothing busy while idle', () => {
    renderList();
    expect(search().getAttribute('aria-busy')).toBe('false');
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('shows the searching state while the request is pending, in the same slot', () => {
    pagesState.value = { ...pagesState.value, isFetching: true };
    renderList();
    expect(search().getAttribute('aria-busy')).toBe('true');
    expect(screen.getByRole('status').textContent).toBe(messages.products.searching);
  });

  it('shows it as soon as the user types, before the debounce fires', () => {
    renderList();
    fireEvent.change(search(), { target: { value: 'sucre' } });
    expect(search().getAttribute('aria-busy')).toBe('true');
  });
});
