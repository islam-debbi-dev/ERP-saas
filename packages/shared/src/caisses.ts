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

/**
 * The share of a line's frozen caisses for `partQtyBase` of its `lineQtyBase` (a return,
 * or the kept part of a BL line on a facture). Null when the line has none.
 */
export function partCaisses(
  lineCaisses: MoneyInput | null,
  lineQtyBase: MoneyInput,
  partQtyBase: MoneyInput,
): string | null {
  if (lineCaisses === null) return null;
  const whole = money(lineQtyBase);
  if (whole.isZero()) return null;
  return money(lineCaisses).times(money(partQtyBase)).div(whole).toFixed(3);
}
