import { describe, expect, it } from 'vitest';
import { Feature, Permission, Role, ROLE_PERMISSIONS } from '@erp/shared';
import { NAV_GROUPS, routeForbidden, visibleNavGroups } from './navigation';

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
