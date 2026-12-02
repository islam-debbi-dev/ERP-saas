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
