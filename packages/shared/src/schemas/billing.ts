import type { Edition, Feature } from '../features';
import type {
  StoredSubscriptionStatus,
  SubscriptionPaymentKind,
  SubscriptionPaymentMethod,
  SubscriptionStatus,
} from '../subscription';

/** An edition and the modules it includes. */
export interface EditionInfo {
  edition: Edition;
  features: Feature[];
}

/** What a `PLAN_LIMIT_REACHED` refusal is about (`details.resource`). */
export type PlanLimitResource = 'vehicles' | 'warehouses' | 'seats';

export interface PlanUsage {
  /** Every account not deactivated, office and field. */
  users: number;
  /** Trucks and dépôts / magasins, active and not deleted. */
  vehicles: number;
  warehouses: number;
  /** Accounts by OFFICE_ROLES / FIELD_ROLES, not deactivated. */
  officeUsers: number;
  fieldUsers: number;
  /** Shown, not limited. */
  products: number;
  /** Sales (BL + factures) created this calendar month, Algiers time. Not limited. */
  documentsThisMonth: number;
}

export interface QuantityUsage {
  used: number;
  /** What the company bought. A free company is not held to it. */
  limit: number;
}

/** What the company bought, against what it uses. */
export interface OfferQuantities {
  vehicles: QuantityUsage;
  warehouses: QuantityUsage;
  /**
   * Office seats: `used` = office accounts plus field accounts beyond `freeField`
   * (`seatsUsed`); `limit` = the office users bought.
   */
  seats: QuantityUsage & { office: number; field: number; freeField: number };
}

/** The yearly price line by line, `"40000.00"`. */
export interface PriceBreakdownInfo {
  base: string;
  vehicles: string;
  officeUsers: string;
  warehouses: string;
  total: string;
}

export interface SubscriptionPaymentInfo {
  id: string;
  amount: string;
  method: SubscriptionPaymentMethod;
  reference: string | null;
  kind: SubscriptionPaymentKind;
  /** 0 for a PRORATA payment. */
  months: number;
  periodFrom: string;
  periodTo: string;
  createdAt: string;
  /** Set when the super-admin cancelled the payment: it stays listed, struck through. */
  cancelledAt: string | null;
  cancelReason: string | null;
}

export interface SubscriptionSummary {
  edition: EditionInfo;
  /** Super-admin overrides on top of the edition. */
  featureGrants: Feature[];
  featureRevokes: Feature[];
  /** Edition + grants − revokes. */
  features: Feature[];
  quantities: OfferQuantities;
  /** DZD per year, frozen when the quantities were set; `"0.00"` until then (trial). */
  yearlyPrice: string;
  /**
   * The lines from today's grid, `total` = `yearlyPrice`. Null for a negotiated price,
   * while no price is set, and when the grid changed since the price was set.
   */
  priceBreakdown: PriceBreakdownInfo | null;
  /** The price was set on an earlier grid: show the total alone. */
  priceFromOlderGrid: boolean;
  priceIsCustom: boolean;
  monthlyEquivalent: string;
  /** Derived from the dates: TRIAL, ACTIVE, PAST_DUE or SUSPENDED. */
  status: SubscriptionStatus;
  storedStatus: StoredSubscriptionStatus;
  /** Pilot tenant: never billed, never suspended. */
  isFree: boolean;
  currentPeriodEnd: string;
  /** When PAST_DUE turns into SUSPENDED. */
  graceEndsAt: string;
  /** Days left in the period (TRIAL / ACTIVE) or in the grace (PAST_DUE). */
  daysLeft: number;
  usage: PlanUsage;
  payments: SubscriptionPaymentInfo[];
}

export const ONBOARDING_STEPS = [
  'companyInfo',
  'products',
  'clientBalances',
  'users',
  'firstSale',
] as const;
export type OnboardingStepKey = (typeof ONBOARDING_STEPS)[number];

export interface OnboardingStatus {
  steps: { key: OnboardingStepKey; done: boolean }[];
  completed: boolean;
  dismissed: boolean;
}
