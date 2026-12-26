import { z } from 'zod';
import { EDITIONS, type Edition, type Feature, FEATURES } from '../features';
import { parseDA } from '../money';
import {
  SUBSCRIPTION_PAYMENT_KINDS,
  SUBSCRIPTION_PAYMENT_METHODS,
  type SubscriptionPaymentKind,
  type SubscriptionPaymentMethod,
  type SubscriptionStatus,
  SubscriptionStatus as Status,
} from '../subscription';
import type { AdminTenantPartner } from '../partners';
import { emailField } from './auth';
import type {
  EditionInfo,
  OfferQuantities,
  PlanUsage,
  PriceBreakdownInfo,
  SubscriptionSummary,
} from './billing';
import { amountString, normalizeDecimal } from './common';
import {
  type PackageGridInput,
  packageQuantitiesSchema,
  type PackageQuantitiesInput,
} from './offer';

/** Super-admin login: password and the 6-digit code of the authenticator app (TOTP). */
export const adminLoginSchema = z.object({
  email: emailField,
  password: z.string().min(1).max(128),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'invalid_code'),
  deviceName: z.string().trim().max(100).optional(),
});
export type AdminLoginInput = z.infer<typeof adminLoginSchema>;

export interface AdminInfo {
  id: string;
  email: string;
  fullName: string;
}

export interface AdminAuthResponse {
  accessToken: string;
  expiresIn: number;
  admin: AdminInfo;
}

const editionSchema = z.enum(EDITIONS as [Edition, ...Edition[]]);
const queryFlag = z.enum(['true', 'false']).transform((v) => v === 'true');
const queryDays = z.coerce.number().int().min(1).max(365);

/** Every filter is also the filter behind a figure of the platform overview. */
export const adminTenantsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(Object.values(Status) as [SubscriptionStatus, ...SubscriptionStatus[]]).optional(),
  edition: editionSchema.optional(),
  /** true: free (pilot) companies only; false: paying ones only. */
  free: queryFlag.optional(),
  /** Trucks, dépôts or seats used up (a free company is never at a limit). */
  atLimit: queryFlag.optional(),
  /** No request of any user for this many days. */
  inactiveDays: queryDays.optional(),
  /** In trial, ending within this many days. */
  trialEndingDays: queryDays.optional(),
  /** Companies this partner has now. */
  partnerId: z.uuid().optional(),
});
export type AdminTenantsQuery = z.infer<typeof adminTenantsQuerySchema>;

export interface AdminTenantRow {
  id: string;
  name: string;
  edition: Edition;
  status: SubscriptionStatus;
  isFree: boolean;
  currentPeriodEnd: string;
  /** Bought quantities (the limits). */
  vehicles: number;
  officeUsers: number;
  warehouses: number;
  /** DZD per year, `"40000.00"`. */
  yearlyPrice: string;
  priceIsCustom: boolean;
  /** Office seats taken (`seatsUsed`), against `officeUsers`. */
  seatsUsed: number;
  usage: PlanUsage;
  createdAt: string;
  /** Last request of any user of the tenant (session lastUsedAt). */
  lastActivityAt: string | null;
  /** Current partner, role and rate (phase 46). Optional for older fixtures. */
  partner?: AdminTenantPartner | null;
}

export interface AdminTenantDetail extends SubscriptionSummary {
  id: string;
  name: string;
  raisonSociale: string;
  telephone: string | null;
  /** May this company use its own AI key (phase 30)? */
  allowTenantAiKey: boolean;
  owner: { fullName: string; email: string | null; phone: string | null } | null;
  createdAt: string;
  lastActivityAt: string | null;
  /** The super-admin's private note. Never in a tenant DTO. */
  adminNote: string | null;
  /** The stored quantities priced with today's grid ("tarif actuel"), `"112000.00"`. */
  currentGridPrice: string;
  editions: AdminEditionInfo[];
  partner?: AdminTenantPartner | null;
}

export const recordSubscriptionPaymentSchema = z
  .object({
    amount: amountString
      .transform(normalizeDecimal)
      .refine((v) => parseDA(v)?.gt(0) === true, 'invalid_amount'),
    method: z.enum(
      SUBSCRIPTION_PAYMENT_METHODS as [SubscriptionPaymentMethod, ...SubscriptionPaymentMethod[]],
    ),
    kind: z
      .enum(SUBSCRIPTION_PAYMENT_KINDS as [SubscriptionPaymentKind, ...SubscriptionPaymentKind[]])
      .default('RENEWAL'),
    /** Required for a RENEWAL; ignored for a PRORATA (the period is not extended). */
    months: z.number().int().min(1).max(24).optional(),
    reference: z
      .string()
      .trim()
      .max(80)
      .transform((v) => (v === '' ? null : v))
      .nullable()
      .default(null),
  })
  .refine((v) => v.kind === 'PRORATA' || v.months !== undefined, {
    path: ['months'],
    message: 'months_required',
  });
export type RecordSubscriptionPaymentInput = z.infer<typeof recordSubscriptionPaymentSchema>;

const featureList = z
  .array(z.enum(FEATURES as [Feature, ...Feature[]]))
  .max(FEATURES.length)
  .transform((v) => [...new Set(v)]);

const customYearlyPrice = amountString
  .transform(normalizeDecimal)
  .refine((v) => parseDA(v)?.gt(0) === true, 'invalid_amount');

/** The yearly price the preview showed: the change is refused if it would store another. */
const expectedYearlyPrice = amountString.transform(normalizeDecimal).optional();

export const repriceSubscriptionSchema = z.object({ expectedYearlyPrice }).default({});
export type RepriceSubscriptionInput = z.infer<typeof repriceSubscriptionSchema>;

/**
 * Change the edition or the bought quantities, set or drop a negotiated yearly price,
 * write the private note, grant or revoke single modules, switch free (pilot) on or off,
 * or give more trial days. Grants and revokes replace the stored lists. The preview takes
 * the same body.
 */
export const updateSubscriptionSchema = z
  .object({
    edition: editionSchema.optional(),
    vehicles: packageQuantitiesSchema.shape.vehicles.optional(),
    officeUsers: packageQuantitiesSchema.shape.officeUsers.optional(),
    warehouses: packageQuantitiesSchema.shape.warehouses.optional(),
    /** A negotiated price; null: back to the price computed from the grid. */
    customYearlyPrice: customYearlyPrice.nullable().optional(),
    adminNote: z
      .string()
      .trim()
      .max(1000)
      .transform((v) => (v === '' ? null : v))
      .nullable()
      .optional(),
    featureGrants: featureList.optional(),
    featureRevokes: featureList.optional(),
    isFree: z.boolean().optional(),
    extendTrialDays: z.number().int().min(1).max(90).optional(),
    expectedYearlyPrice,
  })
  .refine(
    ({ expectedYearlyPrice: _guard, ...change }) =>
      Object.values(change).some((x) => x !== undefined),
    { message: 'empty' },
  )
  .refine((v) => !(v.featureGrants ?? []).some((f) => (v.featureRevokes ?? []).includes(f)), {
    message: 'grant_and_revoke',
    path: ['featureRevokes'],
  });
export type UpdateSubscriptionInput = z.infer<typeof updateSubscriptionSchema>;

export interface ImpersonationResponse {
  accessToken: string;
  expiresIn: number;
  tenantName: string;
}

/** An edition, its modules and its current price grid. */
export interface AdminEditionInfo extends EditionInfo {
  grid: PackageGridInput;
}

export interface PackagePriceDto {
  edition: Edition;
  grid: PackageGridInput;
  updatedAt: string;
  /** Companies whose stored price (not negotiated) differs from this grid's. */
  companiesOnOlderPrice: number;
  example: { quantities: PackageQuantitiesInput; total: string };
}

/** The set of quantities the price grid page shows as an example. */
export const PRICE_EXAMPLE_QUANTITIES: Readonly<PackageQuantitiesInput> = {
  warehouses: 1,
  officeUsers: 3,
  vehicles: 4,
};

/** What a company stores in each module; the web has a label per key. */
export const MODULE_DATA_KEYS = [
  'sectors',
  'fieldZones',
  'warehouses',
  'stockTransfers',
  'loadRequests',
  'routes',
  'visits',
  'geoChecks',
  'incentivePlans',
  'incentiveRuns',
  'salesTargets',
  'phoneSessions',
  'promotions',
  'packagingTypes',
  'packagingEntries',
  'supplierPackagingEntries',
  'importFiles',
  'warehouseAccess',
  'warehouseBrands',
  'expenses',
  'rentContracts',
  'employees',
  'attendanceDays',
  'leaveRequests',
  'payslips',
  'payrollRuns',
  'assistantConversations',
  'cashAccounts',
  'cashMovements',
] as const;
export type ModuleDataKey = (typeof MODULE_DATA_KEYS)[number];

export interface ModuleRowCount {
  key: ModuleDataKey;
  count: number;
}

export interface SubscriptionPriceState {
  yearlyPrice: string;
  priceIsCustom: boolean;
  /** Null for a negotiated price, an unset one, or a price from an older grid. */
  priceBreakdown: PriceBreakdownInfo | null;
}

export interface QuantityChange {
  before: number;
  after: number;
  /** What the company uses now (seats: with the trucks as they would be). */
  used: number;
  /** Allowed: nothing is removed, but nothing more can be added. */
  belowUsage: boolean;
}

/** What a change of a subscription would do. Nothing is written. */
export interface SubscriptionPreview {
  edition: { before: Edition; after: Edition };
  price: { before: SubscriptionPriceState; after: SubscriptionPriceState };
  quantities: {
    vehicles: QuantityChange;
    warehouses: QuantityChange;
    officeUsers: QuantityChange;
  };
  modules: {
    before: Feature[];
    after: Feature[];
    gained: Feature[];
    lost: { feature: Feature; counts: ModuleRowCount[] }[];
  };
  /**
   * What is owed now up to the renewal date, when the yearly price goes up on a paid,
   * running subscription. Null otherwise.
   */
  prorata: { months: number; days: number; amount: string; until: string } | null;
}

export interface AdminTenantUsage {
  quantities: OfferQuantities;
  officeUsers: number;
  fieldUsers: number;
  products: number;
  documentsThisMonth: number;
  /** Questions on the platform's AI key this month, as the quota counts them. */
  aiQuestionsThisMonth: number;
  aiQuestionsPerMonth: number;
  /** Newest sign-in and newest request of any user. */
  lastLoginAt: string | null;
  lastActivityAt: string | null;
  /** Newest validation of a BL or facture still valid. */
  lastValidatedDocumentAt: string | null;
  modules: { feature: Feature; enabled: boolean; counts: ModuleRowCount[] }[];
}

/** A figure of the overview, with the companies list filter that shows its companies. */
export interface OverviewFigure<T = number> {
  value: T;
  filter: AdminTenantsQuery;
}

export interface AdminOverview {
  companies: {
    total: number;
    byStatus: Record<SubscriptionStatus, OverviewFigure>;
    byEdition: Record<Edition, OverviewFigure>;
  };
  /** Yearly prices of the ACTIVE, not free companies; MRR = a twelfth of it. */
  mrr: OverviewFigure<string>;
  arr: OverviewFigure<string>;
  trucksSold: OverviewFigure;
  trialsEnding: OverviewFigure;
  atLimit: OverviewFigure;
  inactive: OverviewFigure;
}

export interface AdminFeatureRow {
  feature: Feature;
  editions: Edition[];
  /** Companies that have it effective (edition, grants and revokes). */
  companies: number;
}

export const adminAuditQuerySchema = z.object({
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type AdminAuditQuery = z.infer<typeof adminAuditQuerySchema>;

export interface AdminAuditRow {
  id: string;
  action: string;
  detail: unknown;
  adminName: string | null;
  createdAt: string;
}

export interface AdminAuditPage {
  items: AdminAuditRow[];
  nextCursor: string | null;
}
