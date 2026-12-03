import { money, sum } from './money';

/**
 * "Reste à répartir" of one column of the SVP targets grid (phase 40e): what the team
 * received from the company on that column, minus what the members already hold on that
 * same column. It may be negative (more given than received) and never blocks anything.
 * null when the team has no target on the column, or when it is not a number.
 *
 * Values are decimal strings; `decimals` is 3 for caisses and 2 for DA.
 */
export function remainingToSplit(
  received: string | null,
  members: readonly (string | null)[],
  decimals: number,
): string | null {
  if (received === null) return null;
  const given = sum(members.filter((v): v is string => v !== null));
  return money(received).minus(given).toFixed(decimals);
}

/** A row of the company view on one column and one figure. */
export interface CompanyRowValue {
  id: string;
  /** The chef de zone whose area target holds this row; null when no row above holds it. */
  under: string | null;
  value: string | null;
}

/**
 * "Reste à répartir" of the company line (phase 40f), on one column: the company target minus
 * the rows shown under it, no row counted twice. A supervisor under a chef de zone is already
 * in the chef's area target, so he counts only when the chef has none on that same column.
 */
export function companyRemaining(
  received: string | null,
  rows: readonly CompanyRowValue[],
  decimals: number,
): string | null {
  const typed = new Set(rows.filter((r) => r.value !== null).map((r) => r.id));
  return remainingToSplit(
    received,
    rows.filter((r) => r.under === null || !typed.has(r.under)).map((r) => r.value),
    decimals,
  );
}
