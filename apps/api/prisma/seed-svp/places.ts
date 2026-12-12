/**
 * Routing secteur labels of the workbook mapped to an official commune (phase 40a codes).
 * `sure`: the label names the commune (spelling aside). Everything else is a guess, and a
 * label that is not listed falls back to M'Sila city, guessed.
 */

export interface Place {
  /** Sector name; labels of the same quartier share it. */
  sector: string;
  communeCode: number;
  sure: boolean;
}

export const MSILA_COMMUNE = 2801;

const plain = (s: string): string =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

const sure = (sector: string, communeCode: number): Place => ({ sector, communeCode, sure: true });
const guess = (sector: string, communeCode = MSILA_COMMUNE): Place => ({
  sector,
  communeCode,
  sure: false,
});

const PLACES: Record<string, Place> = {
  "m'sila": sure("M'Sila", 2801),
  sonitex: guess('Sonitex'),
  '1000 logts': guess('1000 Logts'),
  'cite 1000 logts': guess('1000 Logts'),
  '700 logts': guess('700 Logts'),
  'cite 700 logts': guess('700 Logts'),
  'cite 608 logts': guess('Cité 608 Logts'),
  'cite 5 juillet': guess('Cité 5 Juillet'),
  'cite dubai': guess('Cité Dubaï'),
  ichbilia: guess('Ichbilia'),
  targui: guess('Targui'),
  laroukad: guess('Laroukad'),
  'o. madani': guess('O. Madani', 2810),
  bba: sure('BBA', 3401),
  lhamel: guess('El Hamel', 2827),
  'rn boussaada': guess('RN Boussaada', 2820),
  'ain lmelh': sure('Aïn El Meleh', 2841),
  "m'djadel": sure('Medjedel', 2842),
  salman: guess('Slim', 2843),
  barhoum: sure('Berhoum', 2812),
  'sidi amer': sure('Sidi Ameur', 2822),
  magra: sure('Magra', 2811),
  'hammam dalaa': sure('Hammam Dhalaa', 2803),
  'sidi aissa': sure('Sidi Aïssa', 2816),
  'sidi aissa 1': sure('Sidi Aïssa', 2816),
  'ain lahdjel': sure('Aïn El Hadjel', 2817),
  'ain khadra': sure('Aïn Khadra', 2813),
  ouanougha: sure('Ouanougha', 2819),
  "m'cif": sure("M'Cif", 2808),
  bensrour: sure('Ben Srour', 2824),
  chelal: sure('Chellal', 2809),
  boussaada: sure('Boussaada', 2820),
  'boussaada detail': sure('Boussaada', 2820),
  belaiba: sure('Belaïba', 2815),
};

export function placeOf(label: string): Place {
  return PLACES[plain(label)] ?? guess(label.trim());
}
