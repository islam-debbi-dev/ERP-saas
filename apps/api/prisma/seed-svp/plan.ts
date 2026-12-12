/**
 * What the SVP seed creates, worked out from the parsed workbook. Pure (no database), so
 * the activity and check scripts find the same trucks, sellers, clients and products.
 * Ids are derived from codes (and, for gros clients, from the file's name), so they do not
 * change with `--real-names`.
 */
import { Decimal } from 'decimal.js';
import { svpEmail, svpId } from './ids';
import { MSILA_COMMUNE, placeOf, type Place } from './places';
import { type SvpCanal, type SvpData, type SvpRoute, type SvpWeekday } from './read-svp';

/** Weekday numbers of `Route.weekdays`: 0 = Sunday … 6 = Saturday. */
export const WEEKDAY_NUMBERS: Record<SvpWeekday, number> = {
  samedi: 6,
  dimanche: 0,
  lundi: 1,
  mardi: 2,
  mercredi: 3,
  jeudi: 4,
};
const WEEKDAY_NAMES = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];

/** Price level positions; the tenant shows 4 levels. */
export const PRICE_LEVELS: { position: number; name: string; canal: SvpCanal }[] = [
  { position: 1, name: 'Super-gros', canal: 'GROS' },
  { position: 2, name: 'Demi-gros', canal: 'DEMI_GROS' },
  { position: 3, name: 'Détail', canal: 'DETAIL' },
  { position: 4, name: 'Self-service', canal: 'SELF' },
];

/** The level each canal sells at; Horeca and Exclusif have no list and use Détail. */
export const LEVEL_OF_CANAL: Record<SvpCanal, number> = {
  GROS: 1,
  DEMI_GROS: 2,
  DETAIL: 3,
  HORECA: 3,
  EXCLUSIF: 3,
  SELF: 4,
};

export const SEGMENTS: { code: SvpCanal; name: string; vehicleType: string; prefix: string }[] = [
  { code: 'DETAIL', name: 'Détail', vehicleType: 'Détail mixte', prefix: 'D-M' },
  { code: 'EXCLUSIF', name: 'Exclusif', vehicleType: 'Exclusif', prefix: 'EXC' },
  { code: 'HORECA', name: 'Horeca', vehicleType: 'Horeca', prefix: 'HO' },
  { code: 'SELF', name: 'Self-service', vehicleType: 'Self-service', prefix: 'SS' },
  { code: 'DEMI_GROS', name: 'Demi-gros', vehicleType: 'Demi-gros', prefix: 'DG' },
  { code: 'GROS', name: 'Gros', vehicleType: 'Gros', prefix: 'GROS' },
];

export const CATEGORY_FAMILIES = ['SODA', 'VERRE', 'CANETTE', "O'JU", 'SIROP', 'ALMA'] as const;
export type CategoryFamily = (typeof CATEGORY_FAMILIES)[number];
export const BRANDS = ['SODA', "O'JU", 'ALMA', 'LIM ON', 'SIROP'] as const;

const FORMATS: Record<string, { family: CategoryFamily; name: string }> = {
  SODA_PET_2L: { family: 'SODA', name: 'SODA PET 2L' },
  SODA_PET_1L: { family: 'SODA', name: 'SODA PET 1L' },
  SODA_PET_33CL: { family: 'SODA', name: 'SODA PET 33CL' },
  SODA_VERRE_1L: { family: 'VERRE', name: 'SODA VERRE 1L' },
  SODA_VERRE_25CL: { family: 'VERRE', name: 'SODA VERRE 25CL' },
  OJU_VERRE_1L: { family: 'VERRE', name: "O'JU VERRE 1L" },
  OJU_VERRE_25CL: { family: 'VERRE', name: "O'JU VERRE 25CL" },
  CANETTE_33CL: { family: 'CANETTE', name: 'CANETTE 33CL' },
  LIMON_25CL: { family: 'CANETTE', name: 'LIM ON 25CL' },
  OJU_PET_2L: { family: "O'JU", name: "O'JU PET 2L" },
  OJU_PET_1L: { family: "O'JU", name: "O'JU PET 1L" },
  ALMA_PET_5L: { family: 'ALMA', name: 'ALMA PET 5L' },
  ALMA_PET_2L: { family: 'ALMA', name: 'ALMA PET 2L' },
  ALMA_PET_1_5L: { family: 'ALMA', name: 'ALMA PET 1,5L' },
  ALMA_PET_0_5L: { family: 'ALMA', name: 'ALMA PET 0,5L' },
  SIROP_VERRE_1L: { family: 'SIROP', name: 'SIROP VERRE 1L' },
};

export function formatOf(key: string): { family: CategoryFamily; name: string } {
  const format = FORMATS[key];
  if (!format) throw new Error(`Unknown format ${key}`);
  return format;
}

function brandOf(formatKey: string): (typeof BRANDS)[number] {
  if (formatKey.startsWith('OJU')) return "O'JU";
  if (formatKey.startsWith('ALMA')) return 'ALMA';
  if (formatKey.startsWith('LIMON')) return 'LIM ON';
  if (formatKey.startsWith('SIROP')) return 'SIROP';
  return 'SODA';
}

const plain = (s: string): string =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/\s+/g, ' ').trim();

const slug = (s: string): string =>
  plain(s)
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** `D-M 01` → `dm01`. */
export const codeSlug = (code: string): string => code.replace(/[^A-Za-z0-9]/g, '').toLowerCase();

export type PostKey = 'area' | 'ville' | 'sud';

export interface PlannedTruck {
  id: string;
  code: string;
  canal: SvpCanal;
  post: Exclude<PostKey, 'area'>;
  sellerId: string | null;
}

export type FieldRole = 'AREA_MANAGER' | 'SUPERVISOR' | 'SELLER';

export interface PlannedUser {
  id: string;
  email: string;
  role: FieldRole;
  fullName: string;
  managerId: string | null;
}

export interface PlannedClient {
  id: string;
  code: string;
  name: string;
  truckCode: string;
  canal: SvpCanal;
  priceLevel: number;
  sellerId: string | null;
  /** Null for gros / demi-gros clients and for a day without a secteur. */
  sector: string | null;
  communeCode: number;
  /** The file's name of a gros / demi-gros client. */
  fileName: string | null;
}

export interface PlannedRoute {
  id: string;
  name: string;
  truckCode: string;
  canal: SvpCanal;
  weekday: number;
  sellerId: string | null;
  /** In stop order. */
  clientIds: string[];
}

export interface PlannedProduct {
  id: string;
  reference: string;
  designation: string;
  column: string;
  formatKey: string;
  brand: (typeof BRANDS)[number];
  category: string;
}

export interface SectorLabel {
  label: string;
  place: Place;
}

export interface Plan {
  trucks: PlannedTruck[];
  users: PlannedUser[];
  aides: { truckCode: string; fullName: string }[];
  sectors: Place[];
  /** Every routing label met, for the report. */
  labels: SectorLabel[];
  routes: PlannedRoute[];
  clients: PlannedClient[];
  products: PlannedProduct[];
}

export const chefId = (): string => svpId('user', 'chef');
export const supervisorId = (post: 'ville' | 'sud'): string => svpId('user', `supervisor-${post}`);
export const sellerUserId = (truckCode: string): string => svpId('user', `seller-${truckCode}`);
export const truckId = (code: string): string => svpId('truck', code);

const postOf = (canal: SvpCanal): 'ville' | 'sud' =>
  canal === 'DETAIL' || canal === 'EXCLUSIF' || canal === 'SELF' ? 'ville' : 'sud';

/** A truck has a seller when the file names one; GROS sells too and gets one. */
const hasSeller = (route: SvpRoute): boolean => route.vendeur !== null || route.canal === 'GROS';

export function productsOf(data: SvpData): PlannedProduct[] {
  return data.products.map((p) => {
    const reference = [p.key.replace(/_/g, '-'), p.parfum ? slug(p.parfum) : '']
      .filter(Boolean)
      .join('-');
    const category = formatOf(p.key).name;
    return {
      id: svpId('product', reference),
      reference,
      designation: p.parfum ? `${category} ${p.parfum}` : category,
      column: p.column,
      formatKey: p.key,
      brand: brandOf(p.key),
      category,
    };
  });
}

/** Price per caisse on each level, from the four canal lists, rounded to the centime. */
export function pricesOf(data: SvpData, formatKey: string): { position: number; price: string }[] {
  return PRICE_LEVELS.map(({ position, canal }) => {
    const price = data.priceLists.find((l) => l.canal === canal)?.prices[formatKey];
    if (!price) throw new Error(`No ${canal} price for ${formatKey}`);
    return { position, price: new Decimal(price).toFixed(2) };
  });
}

/** Cost is not in the file: 85 % of the Super-gros price is the opening unit cost. */
export function openingUnitCost(data: SvpData, formatKey: string): string {
  const superGros = pricesOf(data, formatKey)[0]!.price;
  return new Decimal(superGros).times('0.85').toFixed(2);
}

export function buildPlan(data: SvpData, opts: { realNames: boolean }): Plan {
  const users: PlannedUser[] = [
    {
      id: chefId(),
      email: svpEmail('svp.chef'),
      role: 'AREA_MANAGER',
      fullName: 'Chef de zone SVP',
      managerId: null,
    },
    ...(['ville', 'sud'] as const).map((post, i): PlannedUser => ({
      id: supervisorId(post),
      email: svpEmail(`svp.superviseur${i + 1}`),
      role: 'SUPERVISOR',
      fullName: `Superviseur SVP ${i + 1}`,
      managerId: chefId(),
    })),
  ];
  const trucks: PlannedTruck[] = [];
  const aides: Plan['aides'] = [];
  const places = new Map<string, Place>();
  const labels = new Map<string, Place>();
  const routes: PlannedRoute[] = [];
  const clients: PlannedClient[] = [];
  const perSector = new Map<string, number>();
  let grosNumber = 0;

  const addClient = (c: Omit<PlannedClient, 'code' | 'priceLevel'>): PlannedClient => {
    const client = {
      ...c,
      code: `SVP-${String(clients.length + 1).padStart(5, '0')}`,
      priceLevel: LEVEL_OF_CANAL[c.canal],
    };
    clients.push(client);
    return client;
  };

  for (const route of data.routes) {
    const { code, canal } = route;
    const sellerId = hasSeller(route) ? sellerUserId(code) : null;
    const post = postOf(canal);
    trucks.push({ id: truckId(code), code, canal, post, sellerId });
    if (sellerId) {
      users.push({
        id: sellerId,
        email: svpEmail(`svp.vendeur.${codeSlug(code)}`),
        role: 'SELLER',
        fullName: opts.realNames && route.vendeur ? route.vendeur : `Vendeur ${code}`,
        managerId: supervisorId(post),
      });
    }
    if (route.aide) {
      aides.push({ truckCode: code, fullName: opts.realNames ? route.aide : `Aide ${code}` });
    }

    // One route per weekday that has a secteur, or visits without one.
    const routing = data.routing.find((r) => r.code === code);
    const performance = data.performances.find((p) => p.code === code);
    const visitsByWeekday = new Map<number, number>();
    for (const day of performance?.days ?? []) {
      const count = Math.max(day.objectif ?? 0, day.realisees ?? 0);
      const weekday = new Date(`${day.date}T00:00:00.000Z`).getUTCDay();
      visitsByWeekday.set(weekday, Math.max(count, visitsByWeekday.get(weekday) ?? 0));
    }
    const secteurs = new Map<number, string>();
    for (const [name, label] of Object.entries(routing?.secteurs ?? {})) {
      secteurs.set(WEEKDAY_NUMBERS[name as SvpWeekday], label);
    }
    // Gros and demi-gros have no secteurs: their clients come from the Suivi lists.
    const byRoute = canal !== 'GROS' && canal !== 'DEMI_GROS';
    const weekdays = byRoute
      ? [6, 0, 1, 2, 3, 4].filter((d) => secteurs.has(d) || (visitsByWeekday.get(d) ?? 0) > 0)
      : [];

    const days = weekdays.map((weekday) => {
      const label = secteurs.get(weekday);
      if (label === undefined) {
        return { weekday, key: `${code} ${WEEKDAY_NAMES[weekday]}`, place: null };
      }
      const place = placeOf(label);
      labels.set(label, place);
      places.set(place.sector, place);
      return { weekday, key: place.sector, place };
    });

    // The clients of a secteur on this truck: as many as its busiest day needs.
    const needed = new Map<string, { count: number; place: Place | null }>();
    for (const day of days) {
      const count = visitsByWeekday.get(day.weekday) ?? 0;
      const before = needed.get(day.key)?.count ?? 0;
      needed.set(day.key, { count: Math.max(before, count), place: day.place });
    }
    const idsOfKey = new Map<string, string[]>();
    for (const [key, { count, place }] of needed) {
      const ids: string[] = [];
      for (let i = 1; i <= count; i += 1) {
        const n = (perSector.get(key) ?? 0) + 1;
        perSector.set(key, n);
        ids.push(
          addClient({
            id: svpId('client', `${code}|${key}|${i}`),
            name: `Client ${key} ${String(n).padStart(3, '0')}`,
            truckCode: code,
            canal,
            sellerId,
            sector: place?.sector ?? null,
            communeCode: place?.communeCode ?? MSILA_COMMUNE,
            fileName: null,
          }).id,
        );
      }
      idsOfKey.set(key, ids);
    }
    for (const day of days) {
      routes.push({
        id: svpId('route', `${code}|${day.weekday}`),
        name: day.place ? day.place.sector : day.key,
        truckCode: code,
        canal,
        weekday: day.weekday,
        sellerId,
        clientIds: idsOfKey.get(day.key) ?? [],
      });
    }

    if (!byRoute) {
      const names = [
        ...(data.univers.find((u) => u.code === code)?.clients ?? []),
        ...data.grosSales.filter((s) => s.code === code).map((s) => s.client),
      ];
      const seen = new Set<string>();
      for (const name of names) {
        const key = plain(name);
        if (seen.has(key)) continue;
        seen.add(key);
        grosNumber += 1;
        addClient({
          id: svpId('client', `${code}|gros|${key}`),
          name: opts.realNames ? name : `Gros ${String(grosNumber).padStart(2, '0')}`,
          truckCode: code,
          canal,
          sellerId,
          sector: null,
          communeCode: MSILA_COMMUNE,
          fileName: name,
        });
      }
    }
  }

  return {
    trucks,
    users,
    aides,
    sectors: [...places.values()],
    labels: [...labels].map(([label, place]) => ({ label, place })),
    routes,
    clients,
    products: productsOf(data),
  };
}

export type TargetMetric = 'NB_BL' | 'CAISSES' | 'VISITS';

export interface PlannedTarget {
  metric: TargetMetric;
  /** A format category, a family category, or null for the total. */
  category: string | null;
  value: Decimal;
}

/** October objectives of one truck, from the file's daily objectives. */
export function truckTargets(data: SvpData, code: string): PlannedTarget[] {
  const out: PlannedTarget[] = [];
  const workingDays = data.workingDays;
  if (workingDays === null) throw new Error('The workbook has no number of working days');
  const objective = data.objectives.find((o) => o.code === code);
  if (objective && objective.monthlyFactures !== null) {
    out.push({
      metric: 'NB_BL',
      category: null,
      value: new Decimal(objective.monthlyFactures).toDecimalPlaces(3),
    });
  }
  const formats = Object.entries(objective?.dailyByFormat ?? {});
  if (formats.length > 0) {
    const families = new Map<string, Decimal>();
    let total = new Decimal(0);
    for (const [key, daily] of formats) {
      const { family, name } = formatOf(key);
      const value = new Decimal(daily).times(workingDays);
      out.push({ metric: 'CAISSES', category: name, value: value.toDecimalPlaces(3) });
      families.set(family, value.plus(families.get(family) ?? 0));
      total = total.plus(value);
    }
    for (const [family, value] of families) {
      out.push({ metric: 'CAISSES', category: family, value: value.toDecimalPlaces(3) });
    }
    out.push({ metric: 'CAISSES', category: null, value: total.toDecimalPlaces(3) });
  }
  const visits = data.performances.find((p) => p.code === code)?.total.objectif;
  if (visits !== null && visits !== undefined) {
    out.push({ metric: 'VISITS', category: null, value: new Decimal(visits) });
  }
  return out;
}

/** A post's objectives: the sum of its trucks'. */
export function sumTargets(lists: PlannedTarget[][]): PlannedTarget[] {
  const sums = new Map<string, PlannedTarget>();
  for (const t of lists.flat()) {
    const key = `${t.metric}|${t.category ?? ''}`;
    const before = sums.get(key);
    sums.set(key, before ? { ...t, value: before.value.plus(t.value) } : t);
  }
  return [...sums.values()];
}
