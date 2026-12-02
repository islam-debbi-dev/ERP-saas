/**
 * Caisses (phase 40e): the product's "caisse" is one of its units, chosen for the
 * statistics. A sale line freezes `qtyBase / factor of that unit` when the document is
 * validated (rule 9), 3 decimals; a return line takes its share of it. Money and
 * quantities never go through `Number`.
 */
import { money, type MoneyInput } from './money';

/** Caisses of a quantity in base units; null when the product has no caisse unit. */
export function caissesOf(
  qtyBase: MoneyInput,
  statsFactorToBase: MoneyInput | null,
): string | null {
  if (statsFactorToBase === null) return null;
  const factor = money(statsFactorToBase);
  if (factor.lte(0)) return null;
  return money(qtyBase).div(factor).toFixed(3);
}

/** What the earlier return lines of the same sale line took (phase 40e). */
export interface EarlierPart {
  qtyBase: MoneyInput;
  caisses: MoneyInput;
}

/**
 * The share of a line's frozen caisses for `partQtyBase` of its `lineQtyBase` (a return,
 * or the kept part of a BL line on a facture). Null when the line has none.
 *
 * With `earlier` (the quantity and caisses the earlier returns of this line already took)
 * the share is cumulative: the line's caisses for everything returned so far, this part
 * included, rounded once, minus what the earlier returns took. The returns then never add
 * up to more than the line, and the last one closes it exactly. Never below 0.
 */
export function partCaisses(
  lineCaisses: MoneyInput | null,
  lineQtyBase: MoneyInput,
  partQtyBase: MoneyInput,
  earlier: EarlierPart = { qtyBase: 0, caisses: 0 },
): string | null {
  if (lineCaisses === null) return null;
  const whole = money(lineQtyBase);
  if (whole.isZero()) return null;
  const soFar = money(earlier.qtyBase).plus(money(partQtyBase));
  const cumulative = money(money(lineCaisses).times(soFar).div(whole).toFixed(3));
  const share = cumulative.minus(money(earlier.caisses));
  return (share.isNegative() ? money(0) : share).toFixed(3);
}
