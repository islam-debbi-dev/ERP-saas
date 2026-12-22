/**
 * Subscription lifecycle (phase 13). Only TRIAL and ACTIVE are stored; PAST_DUE and
 * SUSPENDED are derived from the period end and the current time, so no scheduled job
 * has to move a tenant from one state to the next.
 */

import { MoneyDecimal, money, toMoneyString, type MoneyInput } from './money';
import { algiersDay } from './periods';

export const SubscriptionStatus = {
  TRIAL: 'TRIAL',
  ACTIVE: 'ACTIVE',
  PAST_DUE: 'PAST_DUE',
  SUSPENDED: 'SUSPENDED',
} as const;
export type SubscriptionStatus = (typeof SubscriptionStatus)[keyof typeof SubscriptionStatus];

/** The statuses written in the database. */
export type StoredSubscriptionStatus = 'TRIAL' | 'ACTIVE';

export const SubscriptionPaymentKind = {
  RENEWAL: 'RENEWAL',
  PRORATA: 'PRORATA',
} as const;
export type SubscriptionPaymentKind =
  (typeof SubscriptionPaymentKind)[keyof typeof SubscriptionPaymentKind];
export const SUBSCRIPTION_PAYMENT_KINDS = Object.values(SubscriptionPaymentKind);

export const SubscriptionPaymentMethod = {
  BARIDIMOB: 'BARIDIMOB',
  VIREMENT: 'VIREMENT',
  ESPECES: 'ESPECES',
} as const;
export type SubscriptionPaymentMethod =
  (typeof SubscriptionPaymentMethod)[keyof typeof SubscriptionPaymentMethod];
export const SUBSCRIPTION_PAYMENT_METHODS = Object.values(SubscriptionPaymentMethod);

export const TRIAL_DAYS = 30;
/** Days after the period end during which the tenant can still write (PAST_DUE). */
export const GRACE_DAYS = 7;
/** A trial ending within this many days shows a banner. */
export const TRIAL_WARNING_DAYS = 7;

const DAY_MS = 24 * 3600 * 1000;

export interface SubscriptionDates {
  status: StoredSubscriptionStatus;
  isFree: boolean;
  currentPeriodEnd: Date;
}

/**
 * The status a tenant is in at `now`. A free (pilot) tenant is always ACTIVE.
 * PAST_DUE lasts GRACE_DAYS after the period end; then the tenant is SUSPENDED
 * (read-only, never locked out of its data).
 */
export function effectiveSubscriptionStatus(sub: SubscriptionDates, now: Date): SubscriptionStatus {
  if (sub.isFree) return SubscriptionStatus.ACTIVE;
  const end = sub.currentPeriodEnd.getTime();
  if (now.getTime() <= end) return sub.status;
  if (now.getTime() <= end + GRACE_DAYS * DAY_MS) return SubscriptionStatus.PAST_DUE;
  return SubscriptionStatus.SUSPENDED;
}

/** When a PAST_DUE tenant becomes SUSPENDED. */
export function graceEndsAt(currentPeriodEnd: Date): Date {
  return new Date(currentPeriodEnd.getTime() + GRACE_DAYS * DAY_MS);
}

/** Whole days from `now` until `until`, rounded up, never negative. */
export function daysUntil(until: Date, now: Date): number {
  return Math.max(0, Math.ceil((until.getTime() - now.getTime()) / DAY_MS));
}

/** Adds calendar months in UTC, clamping to the last day (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(from: Date, months: number): Date {
  const d = new Date(from.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

/**
 * The new period of a payment of `months`: it starts at the current period end if that is
 * still ahead (paying early loses nothing), otherwise now (a late payer does not pay for
 * the days spent suspended).
 */
export function extendPeriod(
  currentPeriodEnd: Date,
  months: number,
  now: Date,
): { from: Date; to: Date } {
  const from = currentPeriodEnd.getTime() > now.getTime() ? currentPeriodEnd : now;
  return { from, to: addMonths(from, months) };
}

const algiersDate = (day: string): Date => new Date(`${day}T00:00:00.000Z`);

/**
 * The time left until `periodEnd`, on Algiers calendar days: whole months M (addMonths,
 * month-end clamp) then the leftover days D. 0 and 0 when the period has ended.
 */
export function remainingPeriod(now: Date, periodEnd: Date): { months: number; days: number } {
  const start = algiersDate(algiersDay(now));
  const end = algiersDate(algiersDay(periodEnd));
  if (end.getTime() <= start.getTime()) return { months: 0, days: 0 };
  let months = 0;
  while (addMonths(start, months + 1).getTime() <= end.getTime()) months += 1;
  const days = Math.round((end.getTime() - addMonths(start, months).getTime()) / DAY_MS);
  return { months, days };
}

/** From this many leftover days, the days are billed too (a day = 1/30 of a month). */
export const PRORATA_DAYS_THRESHOLD = 10;

/**
 * What is owed now when the yearly price goes up mid-period, up to the same renewal date.
 * Months left: delta x M / 12. With D >= 10 leftover days: plus delta / 12 / 30 x D.
 * Rounded half-up to 2 decimals. Zero when the price does not go up or the period ended.
 */
export function prorataAmount(
  oldYearly: MoneyInput,
  newYearly: MoneyInput,
  now: Date,
  periodEnd: Date,
): { months: number; days: number; amount: string } {
  const { months, days } = remainingPeriod(now, periodEnd);
  const delta = money(newYearly).minus(money(oldYearly));
  if (delta.lte(0) || (months === 0 && days === 0)) return { months, days, amount: '0.00' };
  let total = delta.times(months).dividedBy(12);
  if (days >= PRORATA_DAYS_THRESHOLD) {
    total = total.plus(delta.dividedBy(12).dividedBy(30).times(days));
  }
  return { months, days, amount: toMoneyString(new MoneyDecimal(total)) };
}
