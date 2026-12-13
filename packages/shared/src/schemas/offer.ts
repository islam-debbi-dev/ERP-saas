import { z } from 'zod';
import { parseDA } from '../money';
import { amountString, normalizeDecimal } from './common';

/** The largest quantity of one item a company can buy. */
export const MAX_PACKAGE_QUANTITY = 999;
/**
 * The largest unit price of a grid. With `MAX_PACKAGE_QUANTITY` of each item, the yearly
 * price still fits `Decimal(14,2)`.
 */
export const MAX_PACKAGE_PRICE = '99999999.99';

const quantity = (min: number) => z.number().int().min(min).max(MAX_PACKAGE_QUANTITY);

/** What a company bought. The included minimums depend on the grid: see offer.ts. */
export const packageQuantitiesSchema = z.object({
  warehouses: quantity(1),
  officeUsers: quantity(1),
  vehicles: quantity(0),
});
export type PackageQuantitiesInput = z.infer<typeof packageQuantitiesSchema>;

const price = amountString
  .transform(normalizeDecimal)
  .refine((v) => parseDA(v)?.lte(MAX_PACKAGE_PRICE) === true, 'invalid_amount');

/** The price grid of one edition, as the super-admin sends it. */
export const packageGridSchema = z.object({
  baseYearlyPrice: price,
  includedWarehouses: quantity(0),
  includedOfficeUsers: quantity(0),
  includedVehicles: quantity(0),
  vehicleYearlyPrice: price,
  extraOfficeUserYearlyPrice: price,
  extraWarehouseYearlyPrice: price,
  fieldUsersPerVehicle: z.number().int().min(1).max(20),
  aiQuestionsPerMonth: z.number().int().min(0).max(1_000_000),
});
export type PackageGridInput = z.infer<typeof packageGridSchema>;
