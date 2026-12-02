/**
 * The days of a pré-vente commande (owner decision, phase 40e), written once:
 * - the day it was TAKEN = its confirmation day, else its creation day (Algiers). The
 *   statistics (days worked, the frozen route of its BL) and the rank of its client in
 *   the pré-vendeur's round use it;
 * - the LIVREUR's day = its delivery date (`requestedDate`), read as it is.
 * The SQL twin is `commandeTakenAtSql` in the API.
 */
import { algiersDay } from './periods';

export interface CommandeTimes {
  confirmedAt: Date | null;
  createdAt: Date;
}

/** The instant a commande was taken: confirmed, else created. */
export const commandeTakenAt = (o: CommandeTimes): Date => o.confirmedAt ?? o.createdAt;

/** The Algiers day a commande was taken. */
export const commandeTakenOn = (o: CommandeTimes): string => algiersDay(commandeTakenAt(o));
