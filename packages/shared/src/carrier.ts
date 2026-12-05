/**
 * The carrier of a row (phase 41c): a truck, a post or a person. One rule, read by the web
 * and the app, for what a carrier with nobody on it says:
 * - a post with no holder is vacant ("Poste vacant");
 * - a truck with no driver has no driver ("Sans chauffeur"): a truck is not a post;
 * - a person row has no second line, unless a holder is given: a truck drawn as plain text
 *   (KPI "code · name", a seller's route without a code) still shows its driver.
 */
export type CarrierKind = 'vehicle' | 'post' | 'person';
export type CarrierHolderState = 'held' | 'vacant' | 'noDriver' | 'none';

export function carrierHolderState(
  kind: CarrierKind,
  holder: string | null | undefined,
): CarrierHolderState {
  if (holder) return 'held';
  if (kind === 'person') return 'none';
  return kind === 'post' ? 'vacant' : 'noDriver';
}

/** A row about a truck has its code; a seller with no truck is a person row. */
export function carrierKindOf(vehicle: { code?: string | null }): 'vehicle' | 'person' {
  return vehicle.code ? 'vehicle' : 'person';
}
