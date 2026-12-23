/**
 * Partners (apporteurs d'affaires), phase 46. Pure functions and the request schemas.
 *
 * The partner account is a ledger of signed amounts: positive means the partner owes
 * Debvora, negative means Debvora owes the partner. The balance is the sum.
 */
import { z } from 'zod';
import { algiersDay, addDays } from './periods';
import { money, type Money, parseDA, sum, toMoneyString, ZERO } from './money';
import { emailField, passwordField } from './schemas/auth';
import { amountString, normalizeDecimal } from './schemas/common';
import { ACTIVITIES, type Activity, EDITIONS, type Edition } from './features';
import { SUBSCRIPTION_PAYMENT_METHODS, type SubscriptionPaymentMethod } from './subscription';

export const PartnerRole = { APPORT: 'APPORT', APPORT_SUPPORT: 'APPORT_SUPPORT' } as const;
export type PartnerRole = (typeof PartnerRole)[keyof typeof PartnerRole];
export const PARTNER_ROLES = Object.values(PartnerRole);

export const PartnerStatus = { ACTIVE: 'ACTIVE', SUSPENDED: 'SUSPENDED' } as const;
export type PartnerStatus = (typeof PartnerStatus)[keyof typeof PartnerStatus];
export const PARTNER_STATUSES = Object.values(PartnerStatus);

export const PartnerEntryKind = {
  COLLECTED: 'COLLECTED',
  COMMISSION: 'COMMISSION',
  REMITTED: 'REMITTED',
  PAID_OUT: 'PAID_OUT',
  REVERSAL: 'REVERSAL',
} as const;
export type PartnerEntryKind = (typeof PartnerEntryKind)[keyof typeof PartnerEntryKind];

/** Default rates per role (percent). The super-admin may type another rate, 0 to 50. */
export const PARTNER_RATES: Record<PartnerRole, string> = {
  APPORT: '10.00',
  APPORT_SUPPORT: '20.00',
};
export const PARTNER_RATE_MAX = 50;
/** Editions a partner may use when creating a company, until the super-admin says otherwise. */
export const DEFAULT_PARTNER_EDITIONS: readonly Edition[] = ['ESSENTIEL', 'DISTRIBUTION'];
export const DEFAULT_PARTNER_MAX_BALANCE = '300000.00';
export const DEFAULT_PARTNER_SETTLEMENT_DAYS = 30;
/** A raise made by a partner is undone when its prorata is not paid within this many days. */
export const PARTNER_HOLD_DAYS = 15;

/** Commission on one client payment: half-up, 2 decimals. */
export function commissionOf(amount: string, ratePercent: string): string {
  return toMoneyString(money(amount).times(money(ratePercent)).div(100));
}

export interface PartnerEntryLike {
  id?: string;
  kind: PartnerEntryKind;
  /** Signed, as stored. */
  amount: string;
  createdAt: Date | string;
  reversesId?: string | null;
}

/** Signed sum of the account. Reversal rows are ordinary rows: they already carry the opposite sign. */
export function partnerBalance(entries: readonly Pick<PartnerEntryLike, 'amount'>[]): string {
  return toMoneyString(sum(entries.map((e) => e.amount)));
}

export type SettlementBlockReason = 'OVER_MAX' | 'OVERDUE';
export interface SettlementBlock {
  reason: SettlementBlockReason;
  /** OVER_MAX: the day the balance was last computed over the limit is unknown, so null. OVERDUE: day of the oldest uncovered collection. */
  since: string | null;
}

/**
 * Whether a partner may record a new collection. Blocked when he holds more than
 * `maxBalance` for Debvora, or when the oldest money he collected is not yet covered by
 * what he handed over plus his own commissions after `settlementDays` (Algiers days).
 * A partner Debvora owes money to is never blocked.
 */
export function settlementBlock(input: {
  balance: string;
  maxBalance: string;
  settlementDays: number;
  entries: readonly PartnerEntryLike[];
  now: Date;
}): SettlementBlock | null {
  const balance = money(input.balance);
  if (balance.lte(0)) return null;
  if (balance.gt(money(input.maxBalance))) return { reason: 'OVER_MAX', since: null };

  const reversed = new Set<string>();
  for (const e of input.entries) {
    if (e.kind === 'REVERSAL' && e.reversesId) reversed.add(e.reversesId);
  }
  const live = input.entries
    .filter((e) => e.kind !== 'REVERSAL' && !(e.id && reversed.has(e.id)))
    .map((e) => ({ ...e, at: new Date(e.createdAt) }))
    .sort((a, b) => a.at.getTime() - b.at.getTime());

  // What covers collections: money handed over and commissions (both negative amounts).
  let cover: Money = ZERO;
  for (const e of live) {
    if (e.kind === 'REMITTED' || e.kind === 'COMMISSION') cover = cover.plus(money(e.amount).neg());
  }
  const today = algiersDay(input.now);
  for (const e of live) {
    if (e.kind !== 'COLLECTED') continue;
    const amount = money(e.amount);
    if (cover.gte(amount)) {
      cover = cover.minus(amount);
      continue;
    }
    // This collection is not fully covered: it is the oldest one still open.
    const day = algiersDay(e.at);
    return day < addDays(today, -input.settlementDays) ? { reason: 'OVERDUE', since: day } : null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

const rate = z
  .string()
  .trim()
  .refine((v) => {
    const d = parseDA(v);
    return d !== null && d.gte(0) && d.lte(PARTNER_RATE_MAX);
  }, 'invalid_rate')
  .transform((v) => toMoneyString(v));

const positiveAmount = amountString
  .transform(normalizeDecimal)
  .refine((v) => parseDA(v)?.gt(0) === true, 'invalid_amount');

const methodField = z.enum(
  SUBSCRIPTION_PAYMENT_METHODS as [SubscriptionPaymentMethod, ...SubscriptionPaymentMethod[]],
);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .default(null);

const phone = z.string().trim().min(6).max(30);

const editionField = z.enum(EDITIONS as [Edition, ...Edition[]]);

/** Admin: create a partner account. */
export const createPartnerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: emailField,
  phone,
  maxBalance: positiveAmount.optional(),
  settlementDays: z.number().int().min(1).max(365).optional(),
  allowedEditions: z.array(editionField).min(1).max(EDITIONS.length).optional(),
});
export type CreatePartnerInput = z.infer<typeof createPartnerSchema>;

/** Admin: edit a partner. */
export const updatePartnerSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    email: emailField.optional(),
    phone: phone.optional(),
    status: z.enum(PARTNER_STATUSES as [PartnerStatus, ...PartnerStatus[]]).optional(),
    maxBalance: positiveAmount.optional(),
    settlementDays: z.number().int().min(1).max(365).optional(),
    allowedEditions: z.array(editionField).min(1).max(EDITIONS.length).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'empty_update' });
export type UpdatePartnerInput = z.infer<typeof updatePartnerSchema>;

/** Admin: give a tenant to a partner, change role or rate, or remove the partner. */
export const assignTenantPartnerSchema = z
  .object({
    partnerId: z.uuid().nullable(),
    role: z.enum(PARTNER_ROLES as [PartnerRole, ...PartnerRole[]]).default('APPORT'),
    /** Defaults to the role's rate. */
    ratePercent: rate.optional(),
    reason: z.string().trim().max(200).optional(),
  })
  .transform((v) => ({ ...v, ratePercent: v.ratePercent ?? PARTNER_RATES[v.role] }));
export type AssignTenantPartnerInput = z.infer<typeof assignTenantPartnerSchema>;

const ledgerMovement = {
  amount: positiveAmount,
  method: methodField,
  reference: optionalText(80),
  note: optionalText(300),
};

/** Admin: the partner handed money to Debvora. */
export const recordRemittanceSchema = z.object(ledgerMovement);
export type RecordRemittanceInput = z.infer<typeof recordRemittanceSchema>;

/** Admin: Debvora paid the partner. */
export const recordPayoutSchema = z.object(ledgerMovement);
export type RecordPayoutInput = z.infer<typeof recordPayoutSchema>;

/** Admin: reverse one ledger entry. */
export const reversePartnerEntrySchema = z.object({ reason: z.string().trim().min(3).max(200) });
export type ReversePartnerEntryInput = z.infer<typeof reversePartnerEntrySchema>;

/** Admin: cancel a recorded subscription payment. */
export const cancelSubscriptionPaymentSchema = z.object({
  reason: z.string().trim().min(3).max(200),
});
export type CancelSubscriptionPaymentInput = z.infer<typeof cancelSubscriptionPaymentSchema>;

/** Partner login. */
export const partnerLoginSchema = z.object({
  email: emailField,
  password: z.string().min(1).max(128),
});
export type PartnerLoginInput = z.infer<typeof partnerLoginSchema>;

/** Partner: create a client company (P2). */
export const partnerCreateCompanySchema = z.object({
  companyName: z.string().trim().min(2).max(120),
  wilaya: z.string().trim().min(1).max(60),
  phone,
  ownerFullName: z.string().trim().min(2).max(120),
  ownerEmail: emailField,
  ownerPhone: phone.optional(),
  edition: editionField,
  activity: z.enum(ACTIVITIES as [Activity, ...Activity[]]).optional(),
});
export type PartnerCreateCompanyInput = z.infer<typeof partnerCreateCompanySchema>;

/** Partner: change the quantities of a client. Strict: any other key is refused (P2). */
export const partnerQuantitiesSchema = z
  .object({
    vehicles: z.number().int().min(0).max(1000).optional(),
    officeUsers: z.number().int().min(1).max(1000).optional(),
    warehouses: z.number().int().min(1).max(1000).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'empty_update' });
export type PartnerQuantitiesInput = z.infer<typeof partnerQuantitiesSchema>;

/** Partner: record a payment he collected. The amount is never typed by the partner (P2). */
export const partnerRecordPaymentSchema = z
  .object({
    kind: z.enum(['RENEWAL', 'PRORATA']).default('RENEWAL'),
    months: z.number().int().min(1).max(24).optional(),
    method: methodField,
    reference: optionalText(80),
  })
  .strict();
export type PartnerRecordPaymentInput = z.infer<typeof partnerRecordPaymentSchema>;

/** Partner: set a new password from a one-time link (P2). */
export const partnerSetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  password: passwordField,
});
export type PartnerSetPasswordInput = z.infer<typeof partnerSetPasswordSchema>;

// ---------------------------------------------------------------------------
// Admin responses (explicit DTOs, never a database row)
// ---------------------------------------------------------------------------

/** The partner who has a company now, as the company list and page show him. */
export interface AdminTenantPartner {
  id: string;
  code: string;
  name: string;
  role: PartnerRole;
  /** `"10.00"`, frozen on each commission. */
  ratePercent: string;
}

export interface PartnerDto {
  id: string;
  code: string;
  fullName: string;
  email: string;
  phone: string;
  status: PartnerStatus;
  maxBalance: string;
  settlementDays: number;
  allowedEditions: Edition[];
  /** False until he has set a password from the link. */
  hasPassword: boolean;
  /** Companies he has now. */
  clients: number;
  createdAt: string;
}

export interface PartnerClientDto {
  tenantId: string;
  name: string;
  status: string;
  currentPeriodEnd: string;
  role: PartnerRole;
  ratePercent: string;
  since: string;
}

export interface PartnerDetailDto extends PartnerDto {
  clientList: PartnerClientDto[];
}

export interface PartnerResetLinkDto {
  /** `/partenaire/mot-de-passe?token=...`, shown once. */
  url: string;
  expiresAt: string;
}

export interface PartnerLedgerEntryDto {
  id: string;
  kind: PartnerEntryKind;
  /** Signed: positive = the partner owes Debvora. */
  amount: string;
  baseAmount: string | null;
  ratePercent: string | null;
  tenantId: string | null;
  subscriptionPaymentId: string | null;
  reversesId: string | null;
  /** True when a REVERSAL row exists for this entry. */
  reversed: boolean;
  method: SubscriptionPaymentMethod | null;
  reference: string | null;
  note: string | null;
  createdByKind: 'ADMIN' | 'PARTNER' | 'SYSTEM';
  createdAt: string;
}

export interface PartnerLedgerPageDto {
  items: PartnerLedgerEntryDto[];
  nextCursor: string | null;
  /** Signed sum of the whole account. */
  balance: string;
  settlementBlock: SettlementBlock | null;
  maxBalance: string;
  settlementDays: number;
}

/** What a remittance, payout or reversal returns: the new entry only, so a replay is identical. */
export interface PartnerMovementDto {
  entry: PartnerLedgerEntryDto;
}

export interface PartnerOverviewRow {
  id: string;
  code: string;
  fullName: string;
  status: PartnerStatus;
  clients: { total: number; paying: number; trial: number; late: number };
  collectedThisMonth: string;
  commissionsThisMonth: string;
  balance: string;
  blocked: SettlementBlock | null;
}

export interface PartnerOverviewDto {
  partners: PartnerOverviewRow[];
  totals: {
    /** What Debvora owes the partners (sum of the negative balances), positive number. */
    commissionsDue: string;
    /** What the partners hold for Debvora (sum of the positive balances). */
    moneyHeld: string;
  };
}

export const adminPartnerLedgerQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type AdminPartnerLedgerQuery = z.infer<typeof adminPartnerLedgerQuerySchema>;

/** The partner code of a referral link, as typed or kept: letters and digits, any case. */
export const referralCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{3,20}$/);

/** What the sign-up page may learn about a referral code: the partner's name, nothing else. */
export interface ReferralInfoDto {
  name: string;
}
