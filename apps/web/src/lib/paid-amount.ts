import { money, parseDA, type Money } from '@erp/shared';

/**
 * "Montant payé" as typed on the sale screen. An empty field means nothing was
 * handed over (0), the same as the API default. Text that is not an amount
 * returns null so the screen can say so.
 */
export function parsePaid(text: string): Money | null {
  if (text.trim() === '') return money(0);
  return parseDA(text);
}
