import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import fr from '@/messages/fr.json';
import type { StatsState } from '@/lib/distribution-stats';
import { ZonesView } from './views-other';

const queries: string[] = [];
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/auth', () => ({
  useAuth: () => ({ state: { status: 'authenticated', user: { role: 'OWNER' } } }),
  usePermission: () => true,
  useFeature: () => true,
}));
vi.mock('@/lib/use-communes', () => ({ useCommunes: () => ({ data: undefined }) }));
vi.mock('@/lib/distribution-stats', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  downloadStats: () => Promise.resolve(),
  useStats: (_path: string, query: string) => {
    queries.push(query);
    const dimension = new URLSearchParams(query).get('dimension');
    const cell = { measure: 'caTtc', unit: 'DA', value: '100.00', estimated: false };
    return {
      isError: false,
      data: {
        dimension,
        rows: [
          dimension === 'supervisorPost'
            ? {
                key: 'z1',
                label: "Superviseur · M'Sila",
                labels: { ar: 'x', fr: "Superviseur · M'Sila", en: 'x' },
                holder: null,
                holders: [],
                cells: [cell],
                link: null,
              }
            : { key: 'u1', label: 'Karim', cells: [cell], link: null },
        ],
        totals: [cell],
        others: null,
        notApplicable: {},
        weightUnknownLines: 0,
      },
    };
  },
}));

afterEach(() => {
  cleanup();
  queries.length = 0;
});

const state = {
  view: 'zones',
  period: 'month',
  range: { from: '2027-02-01', to: '2027-02-10' },
  compare: 'previous',
  groupBy: 'day',
  filters: {},
  vehicleId: '',
  date: '2027-02-10',
} as StatsState;

function show() {
  render(
    <NextIntlClientProvider locale="fr" messages={fr}>
      <ZonesView state={state} />
    </NextIntlClientProvider>,
  );
}

describe('the posts view of /statistiques (phase 41b)', () => {
  it('opens by post, with the holder small under the post ("Poste vacant")', () => {
    show();
    expect(
      screen
        .getByRole('button', { name: fr.stats.dim_supervisorPost })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(queries.every((q) => new URLSearchParams(q).get('dimension') === 'supervisorPost')).toBe(
      true,
    );
    fireEvent.click(screen.getAllByRole('button', { name: fr.stats.showTable })[0]!);
    expect(screen.getAllByText(fr.stats.vacantPost).length).toBeGreaterThan(0);
  });

  it('"Par personne" switches to the people and back', () => {
    show();
    fireEvent.click(screen.getByTestId('rows-by-person'));
    expect(
      screen.getByRole('button', { name: fr.stats.dim_supervisor }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(new URLSearchParams(queries.at(-1)).get('dimension')).toBe('supervisor');
    expect(screen.queryByRole('button', { name: fr.stats.dim_supervisorPost })).toBeNull();
    fireEvent.click(screen.getByTestId('rows-by-carrier'));
    expect(new URLSearchParams(queries.at(-1)).get('dimension')).toBe('supervisorPost');
  });
});
