import {
  type AdminTenantDetail,
  type AdminTenantsQuery,
  type Edition,
  money,
  parseDA,
  type PackageQuantitiesInput,
  toMoneyString,
  type UpdateSubscriptionInput,
} from '@erp/shared';

/** The companies list filter as a query string (API and page URL use the same keys). */
export function tenantsSearch(filter: AdminTenantsQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filter)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return params.toString();
}

export function tenantsHref(filter: AdminTenantsQuery): string {
  const qs = tenantsSearch(filter);
  return qs ? `/admin/societes?${qs}` : '/admin/societes';
}

export interface OfferForm extends PackageQuantitiesInput {
  edition: Edition;
  custom: boolean;
  /** The negotiated price as typed. */
  amount: string;
}

/** The typed negotiated price as `"99000.00"`, or null when it is not a valid price. */
export function parsePrice(typed: string): string | null {
  const value = parseDA(typed);
  return value !== null && value.gt(0) && value.decimalPlaces() <= 2 ? toMoneyString(value) : null;
}

/**
 * What the offer form changes: the body of the preview and of the PATCH, or null when
 * there is nothing to send (or the negotiated price is not valid).
 */
export function offerPatch(
  d: Pick<AdminTenantDetail, 'edition' | 'quantities' | 'yearlyPrice' | 'priceIsCustom' | 'isFree'>,
  form: OfferForm,
): UpdateSubscriptionInput | null {
  const patch: UpdateSubscriptionInput = {};
  if (form.edition !== d.edition.edition) patch.edition = form.edition;
  for (const key of ['vehicles', 'warehouses'] as const) {
    if (form[key] !== d.quantities[key].limit) patch[key] = form[key];
  }
  if (form.officeUsers !== d.quantities.seats.limit) patch.officeUsers = form.officeUsers;
  if (form.custom) {
    const amount = parsePrice(form.amount);
    if (amount === null) return null;
    if (!d.priceIsCustom || !money(amount).eq(money(d.yearlyPrice))) {
      patch.customYearlyPrice = amount;
    }
  } else if (d.priceIsCustom) {
    patch.customYearlyPrice = null;
  } else if (money(d.yearlyPrice).isZero() && !d.isFree) {
    // A trial never priced: sending the quantities sets its price.
    patch.vehicles = form.vehicles;
    patch.officeUsers = form.officeUsers;
    patch.warehouses = form.warehouses;
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/** The fields of the subscription an audit row changed, in the order they are shown. */
export const AUDIT_FIELDS = [
  'edition',
  'vehicles',
  'officeUsers',
  'warehouses',
  'yearlyPrice',
  'priceIsCustom',
  'featureGrants',
  'featureRevokes',
  'status',
  'isFree',
  'currentPeriodEnd',
  'adminNote',
] as const;
export type AuditField = (typeof AUDIT_FIELDS)[number];

export interface AuditChange {
  field: AuditField;
  before: unknown;
  after: unknown;
}

/** `detail.before` against `detail.after`; empty for a row that has neither. */
export function auditChanges(detail: unknown): AuditChange[] {
  const { before, after } = (detail ?? {}) as {
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
  };
  if (!before || !after) return [];
  return AUDIT_FIELDS.filter(
    (field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]),
  ).map((field) => ({ field, before: before[field], after: after[field] }));
}
