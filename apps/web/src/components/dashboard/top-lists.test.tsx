import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DashboardTopDto } from '@erp/shared';
import fr from '@/messages/fr.json';
import { TopLists } from './top-lists';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/components/layout/use-visible-nav', () => ({ useCanOpen: () => () => true }));
vi.mock('@/lib/catalog', () => ({ useUnitLabel: () => () => 'u' }));

afterEach(cleanup);

const base: DashboardTopDto = { products: [], dormant: [] };
const truck = {
  id: 't1',
  label: 'CAM-01',
  holder: 'Karim',
  ttc: '1000.00',
  objectif: '2000.00',
  percent: '50.0',
};
const post = {
  id: 'z1',
  label: "Superviseur · M'Sila",
  holder: null,
  ttc: '500.00',
  objectif: null,
  percent: null,
};

function show(top: DashboardTopDto) {
  render(
    <NextIntlClientProvider locale="fr" messages={fr}>
      <TopLists top={top} />
    </NextIntlClientProvider>,
  );
}
const titles = () => screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);

describe('TopLists of a responsable home (phase 41b)', () => {
  it('shows the top trucks and the top supervisor posts, in the order the API sent, no top clients', () => {
    show({
      ...base,
      trucks: [truck, { ...truck, id: 't2', label: 'CAM-02' }],
      supervisorPosts: [post],
    });
    expect(titles()).toEqual([
      fr.dashboard.topProducts,
      fr.dashboard.topTrucks,
      fr.dashboard.topSupervisorPosts,
      fr.dashboard.dormantTitle,
    ]);
    expect(screen.queryByText(fr.dashboard.topClients)).toBeNull();
    const trucks = screen
      .getByText(fr.dashboard.topTrucks)
      .closest('[data-slot="card"]') as HTMLElement;
    const names = within(trucks)
      .getAllByRole('link')
      .map((l) => l.textContent);
    expect(names[0]).toContain('CAM-01');
    expect(names[1]).toContain('CAM-02');
    expect(names[0]).toContain('Karim');
    expect(names[0]).toContain('50,0');
  });

  it('says "Poste vacant" and "Sans objectif" on a post nobody holds', () => {
    show({ ...base, supervisorPosts: [post] });
    const card = screen
      .getByText(fr.dashboard.topSupervisorPosts)
      .closest('[data-slot="card"]') as HTMLElement;
    expect(card.textContent).toContain(fr.stats.vacantPost);
    expect(card.textContent).toContain(fr.dashboard.topNoObjective);
  });

  it('keeps the top clients and no truck card for an owner or a manager', () => {
    show({ ...base, clients: [{ id: 'c1', name: 'Client A', ttc: '10.00', count: 2 }] });
    expect(titles()).toEqual([
      fr.dashboard.topProducts,
      fr.dashboard.topClients,
      fr.dashboard.dormantTitle,
    ]);
  });
});
