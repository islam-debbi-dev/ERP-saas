/**
 * The one offer (phase 38): a yearly price per company, from what it really uses (trucks,
 * office accounts, dépôts). Pure: the API and the web compute the same figures from here.
 * The edition still decides the modules (features.ts); each edition has its own grid.
 */
import { money, round2, type Money, type MoneyInput } from './money';

/** The hidden plan every subscription of the new offer points to (plans are retired). */
export const PACKAGE_PLAN_CODE = 'PACKAGE';

/** The price grid of one edition, DZD per year. */
export interface PackageGrid {
  baseYearlyPrice: MoneyInput;
  includedWarehouses: number;
  includedOfficeUsers: number;
  includedVehicles: number;
  vehicleYearlyPrice: MoneyInput;
  extraOfficeUserYearlyPrice: MoneyInput;
  extraWarehouseYearlyPrice: MoneyInput;
  /** Field accounts (vendeur, livreur, pré-vendeur) allowed per truck bought. */
  fieldUsersPerVehicle: number;
  aiQuestionsPerMonth: number;
}

/** What a company bought. */
export interface PackageQuantities {
  warehouses: number;
  officeUsers: number;
  vehicles: number;
}

/** The yearly price, line by line. */
export interface YearlyPriceBreakdown {
  base: Money;
  vehicles: Money;
  officeUsers: Money;
  warehouses: Money;
  total: Money;
}

export interface OfferLimits extends PackageQuantities {
  /** Field accounts that take no seat: the free allowance of the trucks. */
  fieldUsers: number;
  /** Office seats bought; compare with `seatsUsed`. */
  seats: number;
  aiQuestionsPerMonth: number;
}

/** The grid the migration inserts for every edition and the seed upserts. */
export const DEFAULT_PACKAGE_GRID = {
  baseYearlyPrice: '40000.00',
  includedWarehouses: 1,
  includedOfficeUsers: 3,
  includedVehicles: 0,
  vehicleYearlyPrice: '18000.00',
  extraOfficeUserYearlyPrice: '5000.00',
  extraWarehouseYearlyPrice: '20000.00',
  fieldUsersPerVehicle: 2,
  aiQuestionsPerMonth: 1000,
} as const satisfies PackageGrid;

/** A new company's 30-day trial: a dépôt and a magasin, the owner, no truck, free. */
export const PACKAGE_TRIAL: Readonly<PackageQuantities> = {
  warehouses: 2,
  officeUsers: 1,
  vehicles: 0,
};

/** Each line is (bought above the included amount) × unit price, never negative. */
export function computeYearlyPrice(
  grid: PackageGrid,
  qty: PackageQuantities,
): YearlyPriceBreakdown {
  const extra = (bought: number, included: number, unitPrice: MoneyInput) =>
    money(unitPrice).times(Math.max(0, bought - included));
  const base = money(grid.baseYearlyPrice);
  const vehicles = extra(qty.vehicles, grid.includedVehicles, grid.vehicleYearlyPrice);
  const officeUsers = extra(
    qty.officeUsers,
    grid.includedOfficeUsers,
    grid.extraOfficeUserYearlyPrice,
  );
  const warehouses = extra(qty.warehouses, grid.includedWarehouses, grid.extraWarehouseYearlyPrice);
  return {
    base,
    vehicles,
    officeUsers,
    warehouses,
    total: base.plus(vehicles).plus(officeUsers).plus(warehouses),
  };
}

/** What the company may create: what it bought, and what follows from it. */
export function effectiveLimits(qty: PackageQuantities, grid: PackageGrid): OfferLimits {
  return {
    warehouses: qty.warehouses,
    officeUsers: qty.officeUsers,
    vehicles: qty.vehicles,
    fieldUsers: qty.vehicles * grid.fieldUsersPerVehicle,
    seats: qty.officeUsers,
    aiQuestionsPerMonth: grid.aiQuestionsPerMonth,
  };
}

/**
 * Office seats a company's accounts take. Field accounts (FIELD_ROLES) are free up to
 * `fieldUsersPerVehicle` per truck bought; each one beyond takes a seat like an office
 * account. The one user limit: `seatsUsed <= officeUsers bought`.
 */
export function seatsUsed(
  usage: { office: number; field: number },
  qty: Pick<PackageQuantities, 'vehicles'>,
  grid: Pick<PackageGrid, 'fieldUsersPerVehicle'>,
): number {
  return usage.office + Math.max(0, usage.field - qty.vehicles * grid.fieldUsersPerVehicle);
}

/** For MRR: a yearly price per month, rounded once. Sum the yearly prices first. */
export function monthlyEquivalent(yearly: MoneyInput): Money {
  return round2(money(yearly).dividedBy(12));
}

/**
 * The first quantity below what the base includes, or null when the set can be sold. A
 * trial may stay below (PACKAGE_TRIAL has one office user).
 */
export function validatePackageQuantities(
  grid: PackageGrid,
  qty: PackageQuantities,
  { trial }: { trial: boolean },
): { field: keyof PackageQuantities; min: number } | null {
  if (trial) return null;
  const minimums: [keyof PackageQuantities, number][] = [
    ['warehouses', grid.includedWarehouses],
    ['officeUsers', grid.includedOfficeUsers],
    ['vehicles', grid.includedVehicles],
  ];
  for (const [field, min] of minimums) {
    if (qty[field] < min) return { field, min };
  }
  return null;
}
