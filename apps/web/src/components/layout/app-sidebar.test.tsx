import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Feature, Role, ROLE_PERMISSIONS } from '@erp/shared';
import { SidebarProvider } from '@/components/ui/sidebar';
import fr from '@/messages/fr.json';
import { AppSidebar } from './app-sidebar';

const nav = vi.hoisted(() => ({
  path: '/commandes',
  push: vi.fn(),
  mobile: false,
  userId: 'user-a',
}));

vi.mock('next/navigation', () => ({
  usePathname: () => nav.path,
  useRouter: () => ({ push: nav.push, replace: vi.fn() }),
}));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => nav.mobile }));
vi.mock('@/lib/auth', () => ({
  useFeatures: () => Object.values(Feature),
  useAuth: () => ({
    state: {
      status: 'authenticated',
      user: {
        id: nav.userId,
        role: Role.OWNER,
        permissions: ROLE_PERMISSIONS[Role.OWNER],
        fullName: 'Owner',
        tenantName: 'Demo',
        email: 'owner@example.test',
      },
    },
    logout: vi.fn(),
  }),
}));
vi.mock('@/lib/overview', () => ({ useHasOverview: () => false }));
vi.mock('@/lib/load-requests', () => ({ usePendingLoadRequests: () => 0 }));
vi.mock('@/lib/todo', () => ({ useVisibleTodo: () => ({ count: 0 }) }));

function renderSidebar(defaultOpen = true) {
  return render(
    <NextIntlClientProvider locale="fr" messages={fr}>
      <SidebarProvider defaultOpen={defaultOpen}>
        <AppSidebar />
      </SidebarProvider>
    </NextIntlClientProvider>,
  );
}

const link = (name: string) => screen.queryByRole('link', { name });
const trigger = (group: string) => screen.getByTestId(`nav-group-${group}`);
const search = () => screen.getByTestId<HTMLInputElement>('nav-search');
const ctrlK = () => fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
const tick = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 10)));

beforeEach(() => {
  nav.path = '/commandes';
  nav.mobile = false;
  nav.userId = 'user-a';
  nav.push.mockReset();
  window.localStorage.clear();
});
afterEach(cleanup);

describe('AppSidebar sections', () => {
  it('folds a section, remembers it, and never closes the current one', () => {
    renderSidebar();
    expect(link('Ventes')).not.toBeNull();
    fireEvent.click(trigger('groupSales'));
    expect(trigger('groupSales').getAttribute('aria-expanded')).toBe('false');
    expect(link('Ventes')).toBeNull();
    fireEvent.click(trigger('groupField'));
    expect(trigger('groupField').getAttribute('aria-expanded')).toBe('true');
    expect(JSON.parse(window.localStorage.getItem('erp.nav.groups.user-a')!)).toEqual({
      groupSales: false,
    });
    cleanup();
    renderSidebar();
    expect(link('Ventes')).toBeNull();
  });

  it('keeps the folded sections of two users apart', () => {
    renderSidebar();
    fireEvent.click(trigger('groupSales'));
    cleanup();

    nav.userId = 'user-b';
    renderSidebar();
    expect(link('Ventes')).not.toBeNull();
    fireEvent.click(trigger('groupStock'));
    cleanup();

    nav.userId = 'user-a';
    renderSidebar();
    expect(trigger('groupSales').getAttribute('aria-expanded')).toBe('false');
    expect(trigger('groupStock').getAttribute('aria-expanded')).toBe('true');
  });

  it('neither reads nor writes the folded sections without a user', () => {
    window.localStorage.setItem('erp.nav.groups', '{"groupSales":false}');
    nav.userId = '';
    renderSidebar();
    expect(link('Ventes')).not.toBeNull();
    fireEvent.click(trigger('groupSales'));
    expect(trigger('groupSales').getAttribute('aria-expanded')).toBe('true');
    expect(window.localStorage.length).toBe(1);
  });

  it('shows a lone item without a title, and settings at the bottom', () => {
    renderSidebar();
    expect(screen.queryByTestId('nav-group-groupHome')).toBeNull();
    expect(link('Tableau de bord')).not.toBeNull();
    expect(link('Paramètres')!.closest('[data-sidebar="footer"]')).not.toBeNull();
  });

  it('shows every item without titles or search on the icon rail', () => {
    window.localStorage.setItem('erp.nav.groups.user-a', '{"groupSales":false}');
    renderSidebar(false);
    expect(screen.queryByTestId('nav-group-groupSales')).toBeNull();
    expect(screen.queryByTestId('nav-search')).toBeNull();
    expect(link('Ventes')).not.toBeNull();
  });
});

describe('AppSidebar look', () => {
  it('draws an icon in each section button, whose text is the label only', () => {
    renderSidebar();
    expect(trigger('groupSales').querySelector('svg.lucide-shopping-cart')).not.toBeNull();
    expect(trigger('groupSales').textContent).toBe('Ventes et clients');
  });

  it('marks only the current page', () => {
    renderSidebar();
    const current = screen
      .getAllByRole('link')
      .filter((a) => a.getAttribute('aria-current') === 'page');
    expect(current).toEqual([link('Bons de commande')]);
  });

  it('keeps the icon but no chevron on search titles', () => {
    renderSidebar();
    fireEvent.change(search(), { target: { value: 'ventes' } });
    const title = trigger('groupSales');
    expect(title.tagName).not.toBe('BUTTON');
    expect(title.querySelector('svg.lucide-shopping-cart')).not.toBeNull();
    expect(title.querySelector('svg.lucide-chevron-down')).toBeNull();
  });

  it('hides the Ctrl K hint while the search has text', () => {
    renderSidebar();
    expect(screen.queryByText('Ctrl K')).not.toBeNull();
    fireEvent.change(search(), { target: { value: 'v' } });
    expect(screen.queryByText('Ctrl K')).toBeNull();
  });
});

describe('AppSidebar search', () => {
  it('keeps the sections of the matches, unfolded, with only the matching pages', () => {
    window.localStorage.setItem('erp.nav.groups.user-a', '{"groupSales":false}');
    renderSidebar();
    fireEvent.change(search(), { target: { value: 'ventés' } });
    expect(link('Ventes')).not.toBeNull();
    expect(link('Clients')).toBeNull();
    expect(trigger('groupSales').textContent).toBe('Ventes et clients');
    expect(screen.queryByTestId('nav-group-groupStock')).toBeNull();

    // A lone page still shows its section, and Enter takes the first match in menu order.
    fireEvent.change(search(), { target: { value: 'tableau' } });
    expect(trigger('groupHome').textContent).toBe('Accueil');
    fireEvent.change(search(), { target: { value: 'client' } });
    fireEvent.keyDown(search(), { key: 'Enter' });
    expect(nav.push).toHaveBeenCalledWith('/clients');
  });

  it('lists the matches, opens the first on Enter, clears on Escape', () => {
    renderSidebar();
    fireEvent.change(search(), { target: { value: 'depenses' } });
    expect(link('Dépenses')).not.toBeNull();
    expect(link('Ventes')).toBeNull();
    fireEvent.keyDown(search(), { key: 'Enter' });
    expect(nav.push).toHaveBeenCalledWith('/depenses');
    expect(search().value).toBe('');

    fireEvent.change(search(), { target: { value: 'zzz' } });
    expect(screen.getByRole('status').textContent).toBe('Aucune page');
    fireEvent.keyDown(search(), { key: 'Escape' });
    expect(search().value).toBe('');
  });

  it('is focused by Ctrl K, the folded sidebar opening first', async () => {
    renderSidebar(false);
    ctrlK();
    await tick();
    expect(document.activeElement).toBe(search());
  });

  it('is focused by Ctrl K with an Arabic keyboard layout (the key types "ن")', async () => {
    renderSidebar(false);
    fireEvent.keyDown(window, { key: 'ن', code: 'KeyK', ctrlKey: true });
    await tick();
    expect(document.activeElement).toBe(search());
  });

  it('opens the sheet on a phone for Ctrl K, and Escape keeps it open while clearing', async () => {
    nav.mobile = true;
    renderSidebar();
    expect(screen.queryByTestId('nav-search')).toBeNull();
    ctrlK();
    await tick();
    expect(document.activeElement).toBe(search());
    // Only the current section is unfolded on a phone.
    expect(trigger('groupSales').getAttribute('aria-expanded')).toBe('false');
    fireEvent.change(search(), { target: { value: 'ventes' } });
    fireEvent.keyDown(search(), { key: 'Escape' });
    expect(search().value).toBe('');
    fireEvent.keyDown(search(), { key: 'Escape' });
    await tick();
    expect(screen.queryByTestId('nav-search')).toBeNull();
  });
});
