import { describe, expect, it } from 'vitest';
import { auditChanges, offerPatch, tenantsHref, tenantsSearch } from './admin-offer';

const detail = {
  edition: { edition: 'DISTRIBUTION' as const, features: [] },
  quantities: {
    vehicles: { used: 0, limit: 2 },
    warehouses: { used: 1, limit: 1 },
    seats: { used: 1, limit: 3, office: 1, field: 0, freeField: 4 },
  },
  yearlyPrice: '76000.00',
  priceIsCustom: false,
  isFree: false,
};
const form = {
  edition: 'DISTRIBUTION' as const,
  vehicles: 2,
  warehouses: 1,
  officeUsers: 3,
  custom: false,
  amount: '',
};

describe('tenantsSearch', () => {
  it('writes only the filters that are set', () => {
    expect(tenantsSearch({ status: 'ACTIVE', free: false, q: '' })).toBe(
      'status=ACTIVE&free=false',
    );
    expect(tenantsHref({})).toBe('/admin/societes');
    expect(tenantsHref({ atLimit: true })).toBe('/admin/societes?atLimit=true');
  });
});

describe('offerPatch', () => {
  it('sends only what changed', () => {
    expect(offerPatch(detail, form)).toBeNull();
    expect(offerPatch(detail, { ...form, vehicles: 3 })).toEqual({ vehicles: 3 });
  });

  it('sets, keeps and drops a negotiated price', () => {
    expect(offerPatch(detail, { ...form, custom: true, amount: '99 000' })).toEqual({
      customYearlyPrice: '99000.00',
    });
    const custom = { ...detail, priceIsCustom: true, yearlyPrice: '99000.00' };
    expect(offerPatch(custom, { ...form, custom: true, amount: '99000' })).toBeNull();
    expect(offerPatch(custom, form)).toEqual({ customYearlyPrice: null });
    expect(offerPatch(detail, { ...form, custom: true, amount: 'x' })).toBeNull();
  });

  it('sends the quantities of a trial that has no price yet', () => {
    expect(offerPatch({ ...detail, yearlyPrice: '0.00' }, form)).toEqual({
      vehicles: 2,
      officeUsers: 3,
      warehouses: 1,
    });
  });
});

describe('auditChanges', () => {
  it('lists the fields that differ', () => {
    expect(
      auditChanges({
        before: { vehicles: 1, featureGrants: [] },
        after: { vehicles: 2, featureGrants: [] },
      }),
    ).toEqual([{ field: 'vehicles', before: 1, after: 2 }]);
    expect(auditChanges({ allowed: true })).toEqual([]);
    expect(auditChanges(null)).toEqual([]);
  });
});
