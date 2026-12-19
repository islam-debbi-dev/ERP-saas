import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RankingBoardDto, RankingRowDto } from '@erp/shared';
import fr from '@/messages/fr.json';
import { BoardCard } from './board-card';
import { FullList } from './full-list';

const request = vi.fn<(...args: unknown[]) => Promise<unknown>>();
vi.mock('@/lib/api-client', () => ({ api: { request: (...a: unknown[]) => request(...a) } }));
vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: React.ReactNode;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/use-communes', () => ({ useCommunes: () => ({ data: undefined }) }));

const row = (over: Partial<RankingRowDto> & { id: string; rank: number }): RankingRowDto => ({
  label: `T${over.id}`,
  holder: null,
  figures: { caTtc: '100.00', caisses: '4.000' },
  objectif: null,
  percent: null,
  change: null,
  href: `/ventes?warehouseId=${over.id}`,
  ...over,
});

const board = (over: Partial<RankingBoardDto> = {}): RankingBoardDto => ({
  board: 'products',
  byObjective: false,
  total: 3,
  nextCursor: null,
  rows: [
    row({ id: 'a', rank: 1, figures: { caTtc: '1000.00' }, change: '12.5' }),
    row({ id: 'b', rank: 2, figures: { caTtc: '500.00' }, change: '-8.0' }),
    row({ id: 'c', rank: 3, figures: { caTtc: '250.00' }, change: null }),
  ],
  ...over,
});

function wrap(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="fr" messages={fr}>
        {ui}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => request.mockReset());
afterEach(cleanup);

describe('BoardCard', () => {
  it('renders the title, the ranks and bars relative to row 1', () => {
    wrap(<BoardCard board={board()} onSeeAll={() => undefined} />);
    expect(screen.getByRole('heading', { name: 'Produits' })).toBeTruthy();
    expect(screen.getAllByTestId('rank-number').map((n) => n.textContent)).toEqual(['1', '2', '3']);
    const widths = screen.getAllByTestId('rank-bar').map((b) => b.style.width);
    expect(widths).toEqual(['100%', '50%', '25%']);
  });

  it('shows up and down arrows with the percent, and nothing when change is null', () => {
    wrap(<BoardCard board={board()} onSeeAll={() => undefined} />);
    const changes = screen.getAllByTestId('rank-change');
    expect(changes).toHaveLength(2);
    expect(changes[0]!.getAttribute('data-dir')).toBe('up');
    expect(changes[0]!.textContent).toContain('12,5');
    expect(changes[1]!.getAttribute('data-dir')).toBe('down');
    expect(changes[1]!.textContent).toContain('8,0');
    expect(changes[1]!.textContent).not.toContain('-');
  });

  it('links a truck row to its href and leaves a post row without a link', () => {
    const b = board({
      board: 'trucks',
      total: 2,
      rows: [
        row({ id: 't1', rank: 1, label: 'VAN-1' }),
        row({
          id: 'p1',
          rank: 2,
          label: "Superviseur · M'Sila",
          labels: { ar: 'م', fr: "Superviseur · M'Sila", en: 'S' },
          href: null,
        }),
      ],
    });
    wrap(<BoardCard board={b} onSeeAll={() => undefined} />);
    const rows = screen.getAllByTestId('rank-row');
    expect(rows[0]!.querySelector('a')?.getAttribute('href')).toBe('/ventes?warehouseId=t1');
    expect(rows[1]!.querySelector('a')).toBeNull();
  });

  it('marks truck and post rows of "À aider"', () => {
    const b = board({
      board: 'toHelp',
      byObjective: true,
      total: 2,
      rows: [
        row({ id: 't1', rank: 1, kind: 'truck', percent: '10.0', figures: { caTtc: '100.00' } }),
        row({
          id: 'p1',
          rank: 2,
          kind: 'post',
          percent: '40.0',
          href: null,
          figures: { caTtc: '200.00' },
        }),
      ],
    });
    wrap(<BoardCard board={b} onSeeAll={() => undefined} />);
    expect(screen.getAllByTestId('rank-kind').map((n) => n.textContent)).toEqual([
      'Camion',
      'Poste',
    ]);
    // "À aider" has no "Voir tout" and its widest bar is the highest percent.
    expect(screen.queryByText('Voir tout')).toBeNull();
    expect(screen.getAllByTestId('rank-bar').map((x) => x.style.width)).toEqual(['25%', '100%']);
  });

  it('offers "Voir tout" only when the board has more rows than shown', () => {
    const onSeeAll = vi.fn();
    const { rerender } = wrap(<BoardCard board={board({ total: 3 })} onSeeAll={onSeeAll} />);
    expect(screen.queryByText('Voir tout')).toBeNull();
    cleanup();
    wrap(<BoardCard board={board({ total: 30 })} onSeeAll={onSeeAll} />);
    fireEvent.click(screen.getByText('Voir tout'));
    expect(onSeeAll).toHaveBeenCalledWith('products');
    void rerender;
  });
});

describe('FullList', () => {
  it('loads the next page once when asked', async () => {
    request
      .mockResolvedValueOnce(
        board({
          total: 4,
          nextCursor: 'c1',
          rows: [row({ id: 'a', rank: 1 }), row({ id: 'b', rank: 2 })],
        }),
      )
      .mockResolvedValueOnce(
        board({
          total: 4,
          nextCursor: null,
          rows: [row({ id: 'c', rank: 3 }), row({ id: 'd', rank: 4 })],
        }),
      );
    wrap(
      <FullList board="products" query="from=2027-03-01&to=2027-03-31" onClose={() => undefined} />,
    );
    await waitFor(() => expect(screen.getAllByTestId('rank-row')).toHaveLength(2));
    fireEvent.click(screen.getByText('Afficher plus'));
    await waitFor(() => expect(screen.getAllByTestId('rank-row')).toHaveLength(4));
    expect(request).toHaveBeenCalledTimes(2);
    expect(String(request.mock.calls[1]![0])).toContain('cursor=c1');
    expect(screen.queryByText('Afficher plus')).toBeNull();
  });

  it('closes on Escape', async () => {
    request.mockResolvedValue(board({ total: 1, rows: [row({ id: 'a', rank: 1 })] }));
    const onClose = vi.fn();
    wrap(<FullList board="products" query="from=a&to=b" onClose={onClose} />);
    await waitFor(() => expect(screen.getAllByTestId('rank-row')).toHaveLength(1));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});
