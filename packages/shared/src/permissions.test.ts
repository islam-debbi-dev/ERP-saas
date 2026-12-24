import { describe, expect, it } from 'vitest';
import { Role } from './enums';
import {
  effectivePermissions,
  Permission,
  PERMISSION_GROUPS,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  SENSITIVE_PERMISSIONS,
} from './permissions';

const sensitive = (ps: readonly string[]) =>
  ps.filter((p) => SENSITIVE_PERMISSIONS.includes(p as Permission));

describe('effectivePermissions', () => {
  it('uses the role defaults', () => {
    // The phase 1–23 sensitive permissions keep their old defaults.
    expect(sensitive(effectivePermissions(Role.MANAGER))).toEqual(
      SENSITIVE_PERMISSIONS.filter((p) => p !== Permission.INCENTIVE_APPROVE),
    );
    expect(sensitive(effectivePermissions(Role.SELLER))).toEqual([]);
    expect(sensitive(effectivePermissions(Role.STOREKEEPER))).toEqual([]);
    expect(sensitive(effectivePermissions(Role.SUPERVISOR))).toEqual([]);
    expect(sensitive(effectivePermissions(Role.LIVREUR))).toEqual([]);
    expect(effectivePermissions(Role.STOREKEEPER, [Permission.STOCK_ADJUST])).toContain(
      Permission.STOCK_ADJUST,
    );
  });

  it('adds grants and removes revokes', () => {
    expect(effectivePermissions(Role.SELLER, [Permission.PRICE_OVERRIDE])).toContain(
      Permission.PRICE_OVERRIDE,
    );
    expect(effectivePermissions(Role.SELLER, [], [Permission.SALES_CREATE])).not.toContain(
      Permission.SALES_CREATE,
    );
    expect(effectivePermissions(Role.MANAGER, [], [Permission.SALE_CANCEL])).not.toContain(
      Permission.SALE_CANCEL,
    );
    // A revoke wins over a grant of the same permission.
    expect(
      effectivePermissions(Role.SELLER, [Permission.EXPORT_DATA], [Permission.EXPORT_DATA]),
    ).not.toContain(Permission.EXPORT_DATA);
  });

  it('never reduces the owner', () => {
    expect(effectivePermissions(Role.OWNER, [], PERMISSIONS)).toEqual(PERMISSIONS);
  });

  it('ignores unknown strings and keeps a stable order', () => {
    const withGrants = effectivePermissions(Role.LIVREUR, [
      'NOPE',
      Permission.EXPORT_DATA,
      Permission.PRICE_OVERRIDE,
    ]);
    expect(withGrants).not.toContain('NOPE');
    expect(sensitive(withGrants)).toEqual([Permission.PRICE_OVERRIDE, Permission.EXPORT_DATA]);
    expect(withGrants).toEqual(PERMISSIONS.filter((p) => withGrants.includes(p)));
  });
});

describe('module permissions (phase 24)', () => {
  it('keeps the dépôt and access permissions to the owner', () => {
    for (const role of [
      Role.MANAGER,
      Role.SUPERVISOR,
      Role.SELLER,
      Role.STOREKEEPER,
      Role.LIVREUR,
    ]) {
      for (const p of [
        Permission.SELL_ANY_PRODUCT,
        Permission.WAREHOUSE_ACCESS_MANAGE,
        Permission.VIEW_ALL_WAREHOUSES,
        Permission.USERS_MANAGE,
      ]) {
        expect(ROLE_PERMISSIONS[role]).not.toContain(p);
      }
    }
  });

  it('lets every role read, the road roles sell, the storekeeper receive', () => {
    for (const role of [Role.SELLER, Role.SUPERVISOR, Role.STOREKEEPER, Role.LIVREUR]) {
      expect(ROLE_PERMISSIONS[role]).toContain(Permission.SALES_VIEW);
    }
    expect(ROLE_PERMISSIONS[Role.SELLER]).toContain(Permission.SALES_CREATE);
    expect(ROLE_PERMISSIONS[Role.STOREKEEPER]).not.toContain(Permission.SALES_CREATE);
    expect(ROLE_PERMISSIONS[Role.STOREKEEPER]).toContain(Permission.PURCHASES_CREATE);
    expect(ROLE_PERMISSIONS[Role.STOREKEEPER]).not.toContain(Permission.PURCHASES_VALIDATE);
    expect(ROLE_PERMISSIONS[Role.LIVREUR]).not.toContain(Permission.PAYMENTS_CREATE);
  });

  it('puts every permission in exactly one group of the grid', () => {
    const grouped = Object.values(PERMISSION_GROUPS).flat();
    expect([...grouped].sort()).toEqual([...PERMISSIONS].sort());
  });
});

describe('phase 40b roles', () => {
  it('gives the chef de zone exactly the supervisor defaults', () => {
    expect(effectivePermissions(Role.AREA_MANAGER)).toEqual(effectivePermissions(Role.SUPERVISOR));
  });

  it('lets the pré-vendeur read and keep client files, nothing about money or stock', () => {
    const held = effectivePermissions(Role.PREVENDEUR);
    expect(held).toContain('CLIENTS_CREATE');
    expect(held).toContain('CLIENTS_EDIT');
    expect(held).not.toContain('SALES_CREATE');
    expect(held).not.toContain('PAYMENTS_CREATE');
    expect(held).not.toContain('STOCK_TRANSFER');
  });

  it('never gives a pré-vendeur a forbidden permission, even granted', () => {
    const forbidden = [
      'SALES_CREATE',
      'SALES_RETURN',
      'SALE_CANCEL',
      'PAYMENTS_CREATE',
      'PAYMENT_CANCEL',
      'PAYMENTS_BOUNCE',
      'STOCK_TRANSFER',
      'STOCK_ADJUST',
    ];
    const held = effectivePermissions(Role.PREVENDEUR, [...forbidden, 'EXPORT_DATA']);
    expect(held.filter((p) => forbidden.includes(p))).toEqual([]);
    expect(held).toContain('EXPORT_DATA');
  });
});

describe('TARGETS_EDIT (phase 40e)', () => {
  it('is held by the supervisor, the chef de zone, the manager and the owner', () => {
    for (const role of [Role.SUPERVISOR, Role.AREA_MANAGER, Role.MANAGER, Role.OWNER]) {
      expect(effectivePermissions(role)).toContain(Permission.TARGETS_EDIT);
    }
  });

  it('is not held by the other roles, but can be granted and revoked like the others', () => {
    for (const role of [Role.SELLER, Role.PREVENDEUR, Role.STOREKEEPER, Role.LIVREUR]) {
      expect(effectivePermissions(role)).not.toContain(Permission.TARGETS_EDIT);
    }
    expect(effectivePermissions(Role.STOREKEEPER, [Permission.TARGETS_EDIT])).toContain(
      Permission.TARGETS_EDIT,
    );
    expect(effectivePermissions(Role.SUPERVISOR, [], [Permission.TARGETS_EDIT])).not.toContain(
      Permission.TARGETS_EDIT,
    );
  });
});

describe('TARGETS_VIEW (phase 40e)', () => {
  it('is held by the six roles of the grid and not by a storekeeper or a livreur', () => {
    for (const role of [
      Role.OWNER,
      Role.MANAGER,
      Role.AREA_MANAGER,
      Role.SUPERVISOR,
      Role.SELLER,
      Role.PREVENDEUR,
    ]) {
      expect(effectivePermissions(role)).toContain(Permission.TARGETS_VIEW);
    }
    for (const role of [Role.STOREKEEPER, Role.LIVREUR]) {
      expect(effectivePermissions(role)).not.toContain(Permission.TARGETS_VIEW);
    }
  });

  it('is in the reports group, grantable and revocable', () => {
    expect(PERMISSION_GROUPS.reports).toContain(Permission.TARGETS_VIEW);
    expect(effectivePermissions(Role.LIVREUR, [Permission.TARGETS_VIEW])).toContain(
      Permission.TARGETS_VIEW,
    );
    expect(effectivePermissions(Role.SELLER, [], [Permission.TARGETS_VIEW])).not.toContain(
      Permission.TARGETS_VIEW,
    );
  });

  it('comes with TARGETS_EDIT, even when revoked alone', () => {
    expect(effectivePermissions(Role.STOREKEEPER, [Permission.TARGETS_EDIT])).toContain(
      Permission.TARGETS_VIEW,
    );
    expect(effectivePermissions(Role.SUPERVISOR, [], [Permission.TARGETS_VIEW])).toContain(
      Permission.TARGETS_VIEW,
    );
  });
});

describe('LOAD_REQUEST (phase 48)', () => {
  it('is held by the seller, the livreur, the manager and the owner', () => {
    for (const role of [Role.SELLER, Role.LIVREUR, Role.MANAGER, Role.OWNER]) {
      expect(effectivePermissions(role)).toContain(Permission.LOAD_REQUEST);
    }
    for (const role of [Role.STOREKEEPER, Role.SUPERVISOR, Role.AREA_MANAGER, Role.PREVENDEUR]) {
      expect(effectivePermissions(role)).not.toContain(Permission.LOAD_REQUEST);
    }
  });

  it("can be revoked, is never a pré-vendeur's, and never brings STOCK_TRANSFER", () => {
    expect(effectivePermissions(Role.SELLER, [], [Permission.LOAD_REQUEST])).not.toContain(
      Permission.LOAD_REQUEST,
    );
    expect(effectivePermissions(Role.PREVENDEUR, [Permission.LOAD_REQUEST])).not.toContain(
      Permission.LOAD_REQUEST,
    );
    for (const role of [Role.SELLER, Role.LIVREUR]) {
      expect(effectivePermissions(role)).not.toContain(Permission.STOCK_TRANSFER);
    }
    expect(PERMISSION_GROUPS.stock).toContain(Permission.LOAD_REQUEST);
  });
});
