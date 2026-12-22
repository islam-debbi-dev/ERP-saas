/**
 * Every action code the API writes to the platform audit log (apps/api/src). Each one has a label
 * in `admin.actions` (ar, fr, en). A test fails when the API logs a code that is missing here.
 */
export const ADMIN_ACTIONS = [
  'ADMIN_CREATED',
  'ADMIN_RESET',
  'ADMIN_LOGIN',
  'ADMIN_LOGIN_FAILED',
  'ADMIN_LOGOUT',
  'ADMIN_IMPERSONATION_STARTED',
  'IMPERSONATION_REQUEST',
  'IMPERSONATION_STARTED',
  'AI_CONFIG_UPDATED',
  'AI_TENANT_KEY_ALLOWED',
  'PACKAGE_PRICE_UPDATED',
  'PAYROLL_RATE_SET_ADDED',
  'SUBSCRIPTION_UPDATED',
  'SUBSCRIPTION_REPRICED',
  'SUBSCRIPTION_PAYMENT_RECORDED',
  'SUBSCRIPTION_PAYMENT_CANCELLED',
  'PARTNER_CREATED',
  'PARTNER_UPDATED',
  'PARTNER_SUSPENDED',
  'PARTNER_REACTIVATED',
  'PARTNER_DELETED',
  'PARTNER_PASSWORD_RESET',
  'PARTNER_ASSIGNED',
  'PARTNER_ASSIGNMENT_CHANGED',
  'PARTNER_UNASSIGNED',
  'PARTNER_REFERRAL_ASSIGNED',
  'PARTNER_REMITTANCE_RECORDED',
  'PARTNER_PAYOUT_RECORDED',
  'PARTNER_ENTRY_REVERSED',
] as const;
export type AdminAction = (typeof ADMIN_ACTIONS)[number];

/** The label key of a code, or null for a code this version does not know (shown raw). */
export function knownAdminAction(code: string): AdminAction | null {
  return ADMIN_ACTIONS.find((a) => a === code) ?? null;
}
