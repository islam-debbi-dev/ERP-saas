import { describe, expect, it } from 'vitest';
import { FIELD_ROLES, OFFICE_ROLES, ROLES } from './enums';
import {
  computeYearlyPrice,
  DEFAULT_PACKAGE_GRID,
  effectiveLimits,
  monthlyEquivalent,
  PACKAGE_TRIAL,
  type PackageGrid,
  seatsUsed,
  validatePackageQuantities,
} from './offer';
import { packageGridSchema, packageQuantitiesSchema } from './schemas/offer';

const grid: PackageGrid = DEFAULT_PACKAGE_GRID;
const base = { warehouses: 1, officeUsers: 3, vehicles: 0 };

const lines = (qty: typeof base, g: PackageGrid = grid) => {
  const price = computeYearlyPrice(g, qty);
  return {
    base: price.base.toFixed(2),
    vehicles: price.vehicles.toFixed(2),
    officeUsers: price.officeUsers.toFixed(2),
    warehouses: price.warehouses.toFixed(2),
    total: price.total.toFixed(2),
  };
};

describe('computeYearlyPrice', () => {
  it('is the base alone for the included quantities', () => {
    expect(lines(base)).toEqual({
      base: '40000.00',
      vehicles: '0.00',
      officeUsers: '0.00',
      warehouses: '0.00',
      total: '40000.00',
    });
  });

  it('adds 4 trucks: 40 000 + 72 000 = 112 000', () => {
    expect(lines({ ...base, vehicles: 4 })).toMatchObject({
      vehicles: '72000.00',
      total: '112000.00',
    });
  });

  it('adds extra office users and dépôts', () => {
    expect(lines({ warehouses: 2, officeUsers: 5, vehicles: 3 })).toEqual({
      base: '40000.00',
      vehicles: '54000.00',
      officeUsers: '10000.00',
      warehouses: '20000.00',
      total: '124000.00',
    });
  });

  it('never makes a negative line below the included amounts', () => {
    expect(lines({ warehouses: 0, officeUsers: 1, vehicles: 0 }).total).toBe('40000.00');
  });

  it('keeps the decimals of a grid price exact', () => {
    const decimals = { ...grid, baseYearlyPrice: '39999.90', vehicleYearlyPrice: '0.10' };
    expect(lines({ ...base, vehicles: 3 }, decimals)).toMatchObject({
      vehicles: '0.30',
      total: '40000.20',
    });
  });
});

describe('effectiveLimits', () => {
  it('allows 2 field users per truck bought', () => {
    expect(effectiveLimits({ warehouses: 2, officeUsers: 4, vehicles: 3 }, grid)).toEqual({
      warehouses: 2,
      officeUsers: 4,
      vehicles: 3,
      fieldUsers: 6,
      seats: 4,
      aiQuestionsPerMonth: 1000,
    });
    expect(effectiveLimits(PACKAGE_TRIAL, grid).fieldUsers).toBe(0);
  });
});

describe('seatsUsed', () => {
  it('counts no seat for field users within 2 per truck', () => {
    expect(seatsUsed({ office: 3, field: 0 }, { vehicles: 2 }, grid)).toBe(3);
    expect(seatsUsed({ office: 3, field: 4 }, { vehicles: 2 }, grid)).toBe(3);
  });

  it('gives a seat to each field user beyond the allowance', () => {
    expect(seatsUsed({ office: 3, field: 5 }, { vehicles: 2 }, grid)).toBe(4);
    expect(seatsUsed({ office: 1, field: 1 }, { vehicles: 0 }, grid)).toBe(2);
  });

  it('never gives back a seat for an unused allowance', () => {
    expect(seatsUsed({ office: 2, field: 0 }, { vehicles: 10 }, grid)).toBe(2);
  });

  it('follows the grid allowance', () => {
    const one = { ...grid, fieldUsersPerVehicle: 1 };
    expect(seatsUsed({ office: 1, field: 3 }, { vehicles: 2 }, one)).toBe(2);
  });
});

describe('monthlyEquivalent', () => {
  it.each([
    ['120000.00', '10000.00'],
    ['40000.00', '3333.33'],
    ['100.00', '8.33'],
    ['0.06', '0.01'],
    ['0.00', '0.00'],
  ])('%s a year is %s a month', (yearly, monthly) => {
    expect(monthlyEquivalent(yearly).toFixed(2)).toBe(monthly);
  });
});

describe('package quantities', () => {
  it('refuses a quantity below the included amount, except on a trial', () => {
    expect(validatePackageQuantities(grid, base, { trial: false })).toBeNull();
    expect(validatePackageQuantities(grid, PACKAGE_TRIAL, { trial: false })).toEqual({
      field: 'officeUsers',
      min: 3,
    });
    expect(validatePackageQuantities(grid, { ...base, warehouses: 0 }, { trial: false })).toEqual({
      field: 'warehouses',
      min: 1,
    });
    expect(
      validatePackageQuantities({ ...grid, includedVehicles: 2 }, base, { trial: false }),
    ).toEqual({ field: 'vehicles', min: 2 });
    expect(validatePackageQuantities(grid, PACKAGE_TRIAL, { trial: true })).toBeNull();
  });

  it('refuses negative, fractional and oversized quantities', () => {
    expect(packageQuantitiesSchema.safeParse(base).success).toBe(true);
    for (const bad of [
      { vehicles: -1 },
      { warehouses: 0 },
      { officeUsers: 0 },
      { officeUsers: 2.5 },
      { vehicles: 1000 },
    ]) {
      expect(packageQuantitiesSchema.safeParse({ ...base, ...bad }).success).toBe(false);
    }
  });
});

describe('package grid schema', () => {
  const input = { ...DEFAULT_PACKAGE_GRID };

  it('accepts the defaults and writes prices canonically', () => {
    expect(packageGridSchema.parse({ ...input, baseYearlyPrice: '45 000,5' })).toMatchObject({
      baseYearlyPrice: '45000.5',
    });
  });

  it('refuses negative prices and counts, and a truck without field users', () => {
    for (const bad of [
      { baseYearlyPrice: '-1' },
      { vehicleYearlyPrice: '1.001' },
      { extraWarehouseYearlyPrice: '100000000' },
      { includedOfficeUsers: -1 },
      { fieldUsersPerVehicle: 0 },
      { aiQuestionsPerMonth: -1 },
    ]) {
      expect(packageGridSchema.safeParse({ ...input, ...bad }).success).toBe(false);
    }
  });
});

describe('role lists of the offer', () => {
  it('put every role in office or field, exactly once', () => {
    expect([...OFFICE_ROLES, ...FIELD_ROLES].sort()).toEqual([...ROLES].sort());
  });

  it('count the owner and the superviseur as office, the vendeur and livreur as field', () => {
    expect(OFFICE_ROLES).toEqual(expect.arrayContaining(['OWNER', 'SUPERVISOR', 'STOREKEEPER']));
    expect(FIELD_ROLES).toEqual(['SELLER', 'LIVREUR', 'PREVENDEUR']);
  });
});
