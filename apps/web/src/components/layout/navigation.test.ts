import { describe, expect, it } from 'vitest';
import { Feature, Permission, Role, ROLE_PERMISSIONS } from '@erp/shared';
import ar from '@/messages/ar.json';
import fr from '@/messages/fr.json';
import { filterNavItems, normalizeSearch } from './nav-search';
import {
  currentNavItem,
  groupOfPath,
  isActive,
  initialOpenGroups,
  NAV_FOOTER_ITEM,
  NAV_GROUPS,
  NAV_ITEMS,
  routeForbidden,
  showGroupTitle,
  visibleNavGroups,
} from './navigation';

const ALL = Object.values(Feature);
const closed = (path: string, role: Role, features: readonly Feature[] = ALL) =>
  routeForbidden(path, features, role, ROLE_PERMISSIONS[role]);

describe('routeForbidden', () => {
  it("closes the planners' screens to a livreur, pages under them included", () => {
    for (const path of [
      '/tournees',
      '/tournees/0fcc2d81-d142-4313-9844-914ed6bfd762',
      '/tournees/aujourdhui',
      '/commandes',
      '/commandes/abc',
      '/promotions',
      '/operations-signalees',
      '/primes',
      '/primes/plans/abc',
      '/achats/dossiers',
      '/depenses',
      '/tresorerie',
      '/rh/paie',
    ]) {
      expect(closed(path, Role.LIVREUR), path).toBe(true);
    }
  });

  it('leaves a livreur his own screens and the ones every role has', () => {
    for (const path of [
      '/livraisons',
      '/livraisons/abc',
      '/clients',
      '/clients/abc',
      '/clients/carte',
      '/ventes',
      '/produits',
      '/achats',
      '/stock',
      '/rapports',
      '/parametres',
      '/mon-pointage',
      '/tableau-de-bord',
      '/',
      '/mot-de-passe',
    ]) {
      expect(closed(path, Role.LIVREUR), path).toBe(false);
    }
  });

  it('follows the menu for the other roles', () => {
    expect(closed('/tournees/aujourdhui', Role.SELLER)).toBe(false);
    expect(closed('/tournees', Role.SELLER)).toBe(true);
    expect(closed('/commandes/abc', Role.SELLER)).toBe(false);
    expect(closed('/tournees/abc', Role.SUPERVISOR)).toBe(false);
    expect(closed('/primes', Role.SUPERVISOR)).toBe(true);
    for (const path of ['/tournees', '/commandes', '/primes', '/depenses', '/rh', '/tresorerie']) {
      expect(closed(path, Role.OWNER), path).toBe(false);
    }
  });

  it("lets the planners open a seller's and a livreur's screens, which their menu leaves out", () => {
    for (const role of [Role.OWNER, Role.MANAGER, Role.SUPERVISOR]) {
      for (const path of ['/tournees/aujourdhui', '/livraisons', '/livraisons/abc']) {
        expect(closed(path, role), `${role} ${path}`).toBe(false);
      }
    }
    expect(closed('/livraisons', Role.STOREKEEPER)).toBe(true);
    expect(closed('/tournees/aujourdhui', Role.STOREKEEPER)).toBe(true);
  });

  it('goes by the permission, not the role, where the menu does', () => {
    const perms = (extra: Permission[]) => [...ROLE_PERMISSIONS[Role.LIVREUR], ...extra];
    expect(routeForbidden('/depenses', ALL, Role.LIVREUR, perms([Permission.EXPENSES_VIEW]))).toBe(
      false,
    );
    const noClients = ROLE_PERMISSIONS[Role.SELLER].filter((p) => p !== Permission.CLIENTS_VIEW);
    expect(routeForbidden('/clients/carte', ALL, Role.SELLER, noClients)).toBe(true);
  });

  it('opens /objectifs by TARGETS_VIEW or TARGETS_EDIT, not by the role (phase 40e)', () => {
    for (const role of [
      Role.OWNER,
      Role.MANAGER,
      Role.AREA_MANAGER,
      Role.SUPERVISOR,
      Role.SELLER,
      Role.PREVENDEUR,
    ]) {
      expect(closed('/objectifs', role), role).toBe(false);
    }
    expect(closed('/objectifs', Role.STOREKEEPER)).toBe(true);
    expect(closed('/objectifs', Role.LIVREUR)).toBe(true);
    const keeper = (extra: Permission[]) => [...ROLE_PERMISSIONS[Role.STOREKEEPER], ...extra];
    expect(
      routeForbidden('/objectifs', ALL, Role.STOREKEEPER, keeper([Permission.TARGETS_VIEW])),
    ).toBe(false);
    const noView = ROLE_PERMISSIONS[Role.SELLER].filter((p) => p !== Permission.TARGETS_VIEW);
    expect(routeForbidden('/objectifs', ALL, Role.SELLER, noView)).toBe(true);
    // The menu shows it to a permission holder outside the six roles, and hides it otherwise.
    const items = (role: Role, perms: readonly Permission[]) =>
      visibleNavGroups(ALL, NAV_GROUPS, role, perms).flatMap((g) => g.items.map((i) => i.url));
    expect(items(Role.STOREKEEPER, keeper([Permission.TARGETS_VIEW]))).toContain('/objectifs');
    expect(items(Role.STOREKEEPER, ROLE_PERMISSIONS[Role.STOREKEEPER])).not.toContain('/objectifs');
    expect(items(Role.SELLER, noView)).not.toContain('/objectifs');
  });

  it('keeps the follow-up /objectifs/suivi on its own rule: the six roles, whatever TARGETS_VIEW', () => {
    const noView = ROLE_PERMISSIONS[Role.SELLER].filter((p) => p !== Permission.TARGETS_VIEW);
    expect(routeForbidden('/objectifs/suivi', ALL, Role.SELLER, noView)).toBe(false);
    expect(closed('/objectifs/suivi', Role.SUPERVISOR)).toBe(false);
    expect(closed('/objectifs/suivi', Role.LIVREUR)).toBe(true);
    // Its module gate is its own page.
    expect(closed('/objectifs/suivi', Role.LIVREUR, [Feature.INCENTIVES])).toBe(false);
  });

  it('leaves a module the company lacks to its own "not in your edition" page', () => {
    expect(closed('/tournees', Role.LIVREUR, [])).toBe(false);
    expect(closed('/primes', Role.LIVREUR, [Feature.TOURNEES])).toBe(false);
  });

  it('closes every sale, versement, delivery, truck, caisse and stock page to a pre-vendeur', () => {
    for (const path of [
      '/ventes',
      '/ventes/nouvelle',
      '/ventes/abc',
      '/versements',
      '/livraisons',
      '/livraisons/abc',
      '/stock',
      '/stock/vehicules',
      '/stock/transferts',
      '/achats',
      '/tresorerie',
      '/tournees',
      '/tournees/cloture',
      '/zones',
      '/primes',
    ]) {
      expect(closed(path, Role.PREVENDEUR), path).toBe(true);
    }
    for (const path of [
      '/tableau-de-bord',
      '/clients',
      '/clients/abc',
      '/clients/nouveau',
      '/tournees/aujourdhui',
      '/commandes',
      '/commandes/abc',
      '/produits',
    ]) {
      expect(closed(path, Role.PREVENDEUR), path).toBe(false);
    }
  });

  it('opens to a chef de zone what a supervisor opens, the zones included', () => {
    for (const path of [
      '/zones',
      '/tournees',
      '/tournees/abc',
      '/commandes',
      '/livraisons',
      '/stock/vehicules',
      '/ventes',
      '/versements',
    ]) {
      expect(closed(path, Role.AREA_MANAGER), path).toBe(false);
      expect(closed(path, Role.SUPERVISOR), path).toBe(false);
    }
    expect(closed('/primes', Role.AREA_MANAGER)).toBe(true);
    for (const role of [Role.SELLER, Role.LIVREUR, Role.STOREKEEPER]) {
      expect(closed('/zones', role), role).toBe(true);
    }
  });
});

describe('menu sections', () => {
  it('puts every item in exactly one section, or in the footer', () => {
    const placed = [...NAV_GROUPS.flatMap((g) => g.items), NAV_FOOTER_ITEM].map((i) => i.key);
    expect(new Set(placed).size).toBe(placed.length);
    expect(NAV_ITEMS.map((i) => i.key)).toEqual(placed);
    expect([...placed].sort()).toEqual(
      Object.keys(fr.nav)
        .filter((key) => NAV_ITEMS.some((i) => i.key === key))
        .sort(),
    );
    expect(placed).toHaveLength(30);
  });

  it('keeps the sections and their items in order', () => {
    expect(NAV_GROUPS.map((g) => [g.key, g.items.map((i) => i.key)])).toEqual([
      ['groupHome', ['overview', 'dashboard']],
      ['groupSales', ['sales', 'versements', 'clients', 'clientsMap', 'promotions']],
      ['groupField', ['today', 'tournees', 'orders', 'deliveries', 'zones', 'flagged']],
      ['groupStats', ['statistics', 'rankings', 'objectives', 'reports']],
      ['groupStock', ['products', 'purchases', 'importFiles', 'stock', 'transfers', 'vehicles']],
      ['groupFinance', ['treasury', 'expenses', 'incentives']],
      ['groupTeam', ['hr', 'myAttendance', 'myPayslips']],
    ]);
  });

  it('gives every section an icon', () => {
    for (const group of NAV_GROUPS) expect(group.icon, group.key).toBeDefined();
  });

  it('gives no title to a section with one visible item', () => {
    const [home] = visibleNavGroups([], NAV_GROUPS, Role.OWNER, ROLE_PERMISSIONS[Role.OWNER]);
    expect(home!.items.map((i) => i.key)).toEqual(['dashboard']);
    expect(showGroupTitle(home!)).toBe(false);
    expect(showGroupTitle(NAV_GROUPS[0]!)).toBe(true);
  });

  it('finds the section of a page, sub-pages included', () => {
    expect(groupOfPath('/commandes/abc')).toBe('groupField');
    expect(groupOfPath('/achats/dossiers')).toBe('groupStock');
    expect(groupOfPath('/objectifs/suivi')).toBe('groupStats');
    expect(groupOfPath('/parametres')).toBeUndefined();
    expect(groupOfPath('/mot-de-passe')).toBeUndefined();
  });

  it('opens everything on a desktop, only the current section on a phone', () => {
    const openKeys = (state: Record<string, boolean>) =>
      Object.keys(state).filter((key) => state[key]);
    const all = NAV_GROUPS.map((g) => g.key);
    expect(openKeys(initialOpenGroups({}, 'groupField', false))).toEqual(all);
    expect(openKeys(initialOpenGroups({}, 'groupField', true))).toEqual(['groupField']);
    expect(openKeys(initialOpenGroups({}, undefined, true))).toEqual([]);
  });

  it("keeps the user's choice, except to close the current section", () => {
    const stored = { groupSales: false, groupStock: true, groupField: false };
    const desktop = initialOpenGroups(stored, 'groupField', false);
    expect(desktop.groupSales).toBe(false);
    expect(desktop.groupField).toBe(true);
    const phone = initialOpenGroups(stored, 'groupField', true);
    expect(phone.groupStock).toBe(true);
    expect(phone.groupField).toBe(true);
    expect(phone.groupTeam).toBe(false);
  });
});

describe('page search', () => {
  const items = NAV_GROUPS.flatMap((g) => g.items);
  const find = (query: string, labels: Record<string, string> = fr.nav) =>
    filterNavItems(items, query, (i) => labels[i.key]!).map((i) => i.key);

  it('ignores case and French accents', () => {
    expect(find('depenses')).toEqual(['expenses']);
    expect(find('  DÉPENSES ')).toEqual(['expenses']);
    expect(find('vehicules')).toEqual(['vehicles']);
    // Settings is in the footer, not in the searched sections.
    expect(find('parametres')).toEqual([]);
  });

  it('ignores Arabic harakat, tatweel and letter variants', () => {
    const plain = find('المبيعات', ar.nav);
    expect(plain).toContain('sales');
    expect(find('المَبِيعَات', ar.nav)).toEqual(plain);
    expect(find('المبيـــعات', ar.nav)).toEqual(plain);
    expect(normalizeSearch('إدارة ٱلأولى آخر')).toBe('اداره الاولي اخر');
    expect(normalizeSearch('کیس')).toBe(normalizeSearch('كيس'));
  });

  it('finds Ventes by "ventes", "المبيعات" and "ventés"', () => {
    expect(find('ventes')).toContain('sales');
    expect(find('ventés')).toContain('sales');
    expect(find('المبيعات', ar.nav)).toContain('sales');
  });

  it('returns every item for an empty query', () => {
    expect(find('')).toHaveLength(items.length);
    expect(find('   ')).toHaveLength(items.length);
  });
});

describe('rankings item (phase 42b)', () => {
  const urls = (role: Role, features: readonly Feature[], perms: readonly Permission[]) =>
    visibleNavGroups(features, NAV_GROUPS, role, perms).flatMap((g) => g.items.map((i) => i.url));
  const URL = '/statistiques/classements';

  it('follows the statistics item: planners and storekeeper see it', () => {
    for (const role of [
      Role.OWNER,
      Role.MANAGER,
      Role.AREA_MANAGER,
      Role.SUPERVISOR,
      Role.STOREKEEPER,
    ]) {
      expect(urls(role, ALL, ROLE_PERMISSIONS[role]), role).toContain(URL);
    }
  });

  it('is hidden without the module or the reports permission, and for the road roles', () => {
    expect(urls(Role.OWNER, [], ROLE_PERMISSIONS[Role.OWNER])).not.toContain(URL);
    const noReports = ROLE_PERMISSIONS[Role.OWNER].filter((p) => p !== Permission.REPORTS_VIEW);
    expect(urls(Role.OWNER, ALL, noReports)).not.toContain(URL);
    for (const role of [Role.SELLER, Role.LIVREUR, Role.PREVENDEUR]) {
      expect(urls(role, ALL, ROLE_PERMISSIONS[role]), role).not.toContain(URL);
    }
  });

  it('sits right after the statistics and highlights itself, not the statistics', () => {
    const stats = NAV_GROUPS.find((g) => g.key === 'groupStats')!;
    expect(stats.items.map((i) => i.key).slice(0, 2)).toEqual(['statistics', 'rankings']);
    expect(isActive(URL, URL)).toBe(true);
    expect(isActive(URL, '/statistiques')).toBe(false);
    expect(isActive('/statistiques', '/statistiques')).toBe(true);
    expect(currentNavItem(URL)?.key).toBe('rankings');
  });
});
