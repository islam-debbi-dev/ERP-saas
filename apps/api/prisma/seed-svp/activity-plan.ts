/**
 * What the SVP activity seed sends to the API: per truck and day one load, its BL and its
 * visits, from the parsed workbook. Pure and deterministic (no database, no API, no clock),
 * so a second run sends the same bodies under the same keys.
 */
import { createHash } from 'node:crypto';
import { Decimal } from 'decimal.js';
import {
  codeSlug,
  LEVEL_OF_CANAL,
  openingUnitCost,
  type Plan,
  type PlannedTruck,
  pricesOf,
} from './plan';
import { type SvpCanal, type SvpData } from './read-svp';

export type NoSale = 'CLOSED' | 'HAS_STOCK' | 'NO_MONEY' | 'REFUSED';
const NO_SALE: NoSale[] = ['CLOSED', 'HAS_STOCK', 'NO_MONEY', 'REFUSED'];
const FRIDAY = 5;
const HISTORY_CANALS: SvpCanal[] = ['DETAIL', 'HORECA', 'SELF'];

export interface Line {
  productId: string;
  qty: number;
}

export interface PlannedBl {
  key: string;
  clientId: string;
  at: string;
  lines: Line[];
  /** Σ qty × list price of the canal: paid in full, in cash. */
  total: string;
}

export interface PlannedVisit {
  key: string;
  clientId: string;
  routeId: string | null;
  at: string;
  /** Key of the BL of a productive visit, else null (no sale, with `reason`). */
  blKey: string | null;
  reason: NoSale | null;
}

export interface TruckDay {
  truckId: string;
  truckCode: string;
  sellerId: string;
  date: string;
  loadKey: string;
  loadAt: string;
  load: Line[];
  bls: PlannedBl[];
  visits: PlannedVisit[];
}

export interface MonthFigure {
  canal: SvpCanal;
  month: string;
  factures: number;
  caisses: number;
  ca: string;
  fileFactures: number | null;
  fileCaisses: number | null;
  fileCa: string | null;
}

export interface Activity {
  /** One batch of days per history month, in date order. */
  history: { month: string; days: TruckDay[] }[];
  october: TruckDay[];
  opening: { productId: string; qty: number; unitCost: string }[];
  months: MonthFigure[];
  /** Special days, gaps and choices, for the report. */
  notes: string[];
}

/** mulberry32, seeded from a string. */
export function prng(seed: string): () => number {
  let a = createHash('sha256').update(seed, 'utf8').digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Largest remainder: integers proportional to `weights` that add up to `total`. */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) throw new Error('allocate: no weight');
  const exact = weights.map((w) => (total * w) / sum);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact
    .map((x, i) => ({ i, rest: x - Math.floor(x) }))
    .sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    out[i]! += 1;
    left -= 1;
  }
  return out;
}

/**
 * Splits each product's quantity over `parts` BL (largest remainder on random weights), then
 * moves single caisses so that every BL has at least one. Keeps each product's total.
 * `weightOf` lets a BL prefer some products (gros clients).
 */
export function splitLines(
  quantities: Line[],
  parts: number,
  rng: () => number,
  weightOf?: (part: number, productId: string) => number,
): Line[][] {
  const total = quantities.reduce((n, q) => n + q.qty, 0);
  if (parts < 1 || total < parts) throw new Error(`splitLines: ${total} caisses in ${parts} BL`);
  const sizes = Array.from({ length: parts }, () => 0.5 + rng());
  const bls = Array.from({ length: parts }, () => new Map<string, number>());
  const sums = new Array<number>(parts).fill(0);
  for (const { productId, qty } of quantities) {
    const weights = sizes.map(
      (size, i) => (weightOf ? weightOf(i, productId) : size) * (0.5 + rng()),
    );
    allocate(qty, weights).forEach((q, i) => {
      if (q === 0) return;
      bls[i]!.set(productId, q);
      sums[i]! += q;
    });
  }
  for (let i = 0; i < parts; i += 1) {
    if (sums[i]! > 0) continue;
    const from = sums.indexOf(Math.max(...sums));
    const [productId, qty] = [...bls[from]!].sort((a, b) => b[1] - a[1])[0]!;
    if (qty === 1) bls[from]!.delete(productId);
    else bls[from]!.set(productId, qty - 1);
    bls[i]!.set(productId, 1);
    sums[from]! -= 1;
    sums[i] = 1;
  }
  return bls.map((m) => [...m].map(([productId, qty]) => ({ productId, qty })));
}

/** An Algiers wall-clock time (UTC+1, no summer time), as an ISO instant. */
export function algiers(date: string, minutes: number): string {
  const at = Date.parse(`${date}T00:00:00.000Z`) + (minutes - 60) * 60_000;
  return new Date(at).toISOString();
}

/** Spread from 08:00 to 15:00. */
const timeOf = (date: string, i: number, n: number): string =>
  algiers(date, 8 * 60 + Math.floor((i * 7 * 60) / Math.max(n, 1)));

const weekdayOf = (date: string): number => new Date(`${date}T00:00:00.000Z`).getUTCDay();

function workingDates(month: string): string[] {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from(
    { length: last },
    (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`,
  ).filter((d) => weekdayOf(d) !== FRIDAY);
}

const sumLines = (lists: Line[][]): Line[] => {
  const sums = new Map<string, number>();
  for (const l of lists.flat()) sums.set(l.productId, (sums.get(l.productId) ?? 0) + l.qty);
  return [...sums]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([productId, qty]) => ({ productId, qty }));
};

const plain = (s: string): string =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/\s+/g, ' ').trim();

export function buildActivity(data: SvpData, plan: Plan): Activity {
  const notes: string[] = [];
  const byColumn = new Map(plan.products.map((p) => [p.column, p]));
  const byId = new Map(plan.products.map((p) => [p.id, p]));
  const prices = new Map<string, Decimal>();
  for (const p of plan.products) {
    for (const { position, price } of pricesOf(data, p.formatKey)) {
      prices.set(`${p.id}|${position}`, new Decimal(price));
    }
  }
  const totalOf = (lines: Line[], canal: SvpCanal): Decimal =>
    lines.reduce(
      (sum, l) => sum.plus(prices.get(`${l.productId}|${LEVEL_OF_CANAL[canal]}`)!.times(l.qty)),
      new Decimal(0),
    );
  const clientsOf = (code: string) => plan.clients.filter((c) => c.truckCode === code);

  const day = (
    truck: PlannedTruck,
    date: string,
    keyMonth: string,
    bls: Omit<PlannedBl, 'key' | 'total'>[],
  ): TruckDay => {
    const prefix = `svp-${keyMonth}-${codeSlug(truck.code)}-${date.replace(/-/g, '')}`;
    return {
      truckId: truck.id,
      truckCode: truck.code,
      sellerId: truck.sellerId!,
      date,
      loadKey: `${prefix}-load`,
      loadAt: algiers(date, 7 * 60),
      load: sumLines(bls.map((b) => b.lines)),
      bls: bls.map((b, i) => ({
        ...b,
        key: `${prefix}-${i + 1}`,
        total: totalOf(b.lines, truck.canal).toFixed(2),
      })),
      visits: [],
    };
  };

  // ---------------------------------------------------------------- October

  const october: TruckDay[] = [];
  for (const route of data.routes) {
    if (route.canal === 'GROS') continue;
    const truck = plan.trucks.find((t) => t.code === route.code)!;
    const perf = data.performances.find((p) => p.code === route.code);
    const sales = new Map(route.days.map((d) => [d.date, d]));
    const visits = new Map((perf?.days ?? []).map((d) => [d.date, d]));
    const own = clientsOf(route.code);
    const noRoutes = route.canal === 'DEMI_GROS';
    let cursor = 0;
    for (const date of [...new Set([...sales.keys(), ...visits.keys()])].sort()) {
      const quantities = Object.entries(sales.get(date)?.caisses ?? {}).map(([column, qty]) => {
        const product = byColumn.get(column);
        if (!product) throw new Error(`No product for column ${column}`);
        if (!Number.isInteger(qty)) throw new Error(`${route.code} ${date}: ${qty} caisses`);
        return { productId: product.id, qty };
      });
      const caisses = quantities.reduce((n, q) => n + q.qty, 0);
      const realisees = visits.get(date)?.realisees ?? 0;
      const productives = visits.get(date)?.productives ?? 0;
      if (caisses === 0 && realisees === 0 && productives === 0) continue;
      const where = `${route.code} ${date}`;
      if (!truck.sellerId) throw new Error(`${where}: activity on a truck without a vendeur`);

      let parts = productives;
      if (caisses > 0 && productives === 0) {
        parts = 1;
        notes.push(`${where}: ${caisses} caisses and 0 productive visits: 1 BL without a visit.`);
      } else if (caisses === 0 && productives > 0) {
        parts = 0;
        notes.push(`${where}: ${productives} productive visits and 0 caisses: no BL.`);
      } else if (productives > caisses) {
        parts = caisses;
        notes.push(`${where}: ${productives} productive visits for ${caisses} caisses.`);
      }

      const weekday = weekdayOf(date);
      const planned = plan.routes.find((r) => r.truckCode === route.code && r.weekday === weekday);
      const stops = noRoutes ? own.map((c) => c.id) : (planned?.clientIds ?? []);
      if ((realisees > 0 || parts > 0) && stops.length === 0) {
        throw new Error(`${where}: no client to visit`);
      }
      if (realisees > stops.length) {
        notes.push(`${where}: ${realisees} visits for ${stops.length} stops, some clients twice.`);
      }
      const start = noRoutes ? cursor : 0;
      const visited = Array.from(
        { length: realisees },
        (_, i) => stops[(start + i) % stops.length]!,
      );
      if (noRoutes) cursor += Math.max(realisees, parts);

      const rng = prng(where);
      // Which of the visited stops buy: a random set, kept in stop order.
      const chosen = visited
        .map((_, i) => ({ i, at: rng() }))
        .sort((a, b) => a.at - b.at)
        .slice(0, productives)
        .map((x) => x.i)
        .sort((a, b) => a - b);
      if (productives > realisees) {
        notes.push(`${where}: ${productives} productive for ${realisees} realised visits.`);
      }
      const split = parts > 0 ? splitLines(quantities, parts, rng) : [];
      const built = day(
        truck,
        date,
        '201910',
        split.map((lines, i) => {
          const visit = chosen[i];
          return {
            clientId: visit === undefined ? stops[(start + i) % stops.length]! : visited[visit]!,
            at: visit === undefined ? timeOf(date, i, parts) : timeOf(date, visit, realisees),
            lines,
          };
        }),
      );
      built.visits = visited.map((clientId, i) => {
        const bl = chosen.indexOf(i);
        const sale = bl >= 0 ? built.bls[bl] : undefined;
        return {
          key: `svp-201910-${codeSlug(route.code)}-${date.replace(/-/g, '')}-v${i + 1}`,
          clientId,
          routeId: noRoutes ? null : planned!.id,
          at: timeOf(date, i, realisees),
          blKey: sale?.key ?? null,
          reason: sale ? null : NO_SALE[Math.floor(rng() * NO_SALE.length)]!,
        };
      });
      october.push(built);
    }
  }

  // ---------------------------------------------------------------- GROS, October

  const gros = data.routes.find((r) => r.canal === 'GROS')!;
  const grosTruck = plan.trucks.find((t) => t.code === gros.code)!;
  const grosClients = clientsOf(gros.code);
  const suivi = new Map<string, Record<string, number>>();
  for (const sale of data.grosSales.filter((s) => s.code === gros.code)) {
    const byFormat = suivi.get(plain(sale.client)) ?? {};
    for (const [format, qty] of Object.entries(sale.caisses)) {
      byFormat[format] = (byFormat[format] ?? 0) + qty;
    }
    suivi.set(plain(sale.client), byFormat);
  }
  const active = [...suivi]
    .map(([name, byFormat]) => {
      const client = grosClients.find((c) => c.fileName !== null && plain(c.fileName) === name);
      if (!client) throw new Error('A Suivi Gros client is not among the seeded clients');
      return { client, byFormat, weight: Object.values(byFormat).reduce((a, b) => a + b, 0) };
    })
    .filter((c) => c.weight > 0)
    .sort((a, b) => b.weight - a.weight || (a.client.code < b.client.code ? -1 : 1));
  const grosDays = gros.days
    .filter((d) => d.totalCaisses > 0)
    .map((d) => ({ ...d, clients: [] as typeof active, assigned: 0 }));
  const monthCaisses = grosDays.reduce((n, d) => n + d.totalCaisses, 0);
  const suiviCaisses = active.reduce((n, c) => n + c.weight, 0);
  // One BL per active client: each goes to the day that lacks the most, biggest client first.
  for (const c of active) {
    const lack = (d: (typeof grosDays)[number]): number =>
      (d.totalCaisses / monthCaisses) * suiviCaisses - d.assigned;
    const target =
      grosDays.find((d) => d.clients.length === 0) ??
      [...grosDays].sort((a, b) => lack(b) - lack(a))[0]!;
    target.clients.push(c);
    target.assigned += c.weight;
  }
  for (const d of grosDays) {
    const quantities = Object.entries(d.caisses).map(([column, qty]) => ({
      productId: byColumn.get(column)!.id,
      qty,
    }));
    const split = splitLines(
      quantities,
      d.clients.length,
      prng(`${gros.code} ${d.date}`),
      (i, productId) => {
        const c = d.clients[i]!;
        // Mostly the client's own formats, in his size; a small share of the others.
        return (c.byFormat[byId.get(productId)!.formatKey] ?? 0) + c.weight * 0.02;
      },
    );
    october.push(
      day(
        grosTruck,
        d.date,
        '201910',
        split.map((lines, i) => ({
          clientId: d.clients[i]!.client.id,
          at: timeOf(d.date, i, split.length),
          lines,
        })),
      ),
    );
  }
  notes.push(
    `GROS October: ${active.length} active Suivi Gros clients, one BL each. Suivi totals ` +
      `${suiviCaisses} caisses, Ventes days ${monthCaisses} caisses (Ventes wins, gap ` +
      `${monthCaisses - suiviCaisses}), scaled over the clients.`,
  );
  const grosCa = october
    .filter((d) => d.truckCode === gros.code)
    .flatMap((d) => d.bls)
    .reduce((s, b) => s.plus(b.total), new Decimal(0));
  notes.push(
    `GROS October CA: ${grosCa.toFixed(2)} seeded, ${gros.fileTotal.ca} in the file ` +
      `(2-decimal prices, accepted).`,
  );

  // ---------------------------------------------------------------- history, January to September

  const historyMonths = Array.from(
    { length: 9 },
    (_, i) => `2019-${String(i + 1).padStart(2, '0')}`,
  );
  const cursors = new Map<string, number>();
  const nextClient = (code: string): string => {
    const own = clientsOf(code);
    const i = cursors.get(code) ?? 0;
    cursors.set(code, i + 1);
    return own[i % own.length]!.id;
  };
  // October's product mix of a canal, to split a format's caisses over its parfums.
  const mix = new Map<string, number>();
  for (const route of data.routes) {
    for (const d of route.days) {
      for (const [column, qty] of Object.entries(d.caisses)) {
        const key = `${route.canal}|${byColumn.get(column)!.id}`;
        mix.set(key, (mix.get(key) ?? 0) + qty);
      }
    }
  }
  const months: MonthFigure[] = [];
  const history: Activity['history'] = [];

  /** `factures` BL of one canal-month, evenly over the working days and the canal's trucks. */
  const spread = (
    canal: SvpCanal,
    month: string,
    quantities: Line[],
    factures: number,
    trucks: PlannedTruck[],
  ): { days: TruckDay[]; caisses: number; ca: Decimal } => {
    const dates = workingDates(month);
    const split = splitLines(quantities, factures, prng(`${canal} ${month}`));
    const slots = new Map<string, { truck: PlannedTruck; date: string; lines: Line[][] }>();
    split.forEach((lines, i) => {
      const date = dates[Math.floor(((i + 0.5) * dates.length) / factures)]!;
      const truck = trucks[i % trucks.length]!;
      const key = `${date}|${truck.code}`;
      const slot = slots.get(key) ?? { truck, date, lines: [] };
      slot.lines.push(lines);
      slots.set(key, slot);
    });
    const days = [...slots.values()]
      .sort((a, b) => (`${a.date}|${a.truck.code}` < `${b.date}|${b.truck.code}` ? -1 : 1))
      .map(({ truck, date, lines }) =>
        day(
          truck,
          date,
          month.replace('-', ''),
          lines.map((l, i) => ({
            clientId: nextClient(truck.code),
            at: timeOf(date, i, lines.length),
            lines: l,
          })),
        ),
      );
    return {
      days,
      caisses: quantities.reduce((n, q) => n + q.qty, 0),
      ca: totalOf(sumLines(split), canal),
    };
  };

  const grosMonthly = data.performances.find((p) => p.code === gros.code)?.clientMonthly ?? [];
  const octoberActifs = grosMonthly.find((m) => m.month === '2019-10')?.actifs;
  const grosOctober = sumLines(october.filter((d) => d.truckCode === gros.code).map((d) => d.load));
  const grosAverage = totalOf(grosOctober, 'GROS').div(monthCaisses);

  for (const month of historyMonths) {
    const days: TruckDay[] = [];
    for (const canal of HISTORY_CANALS) {
      const line = data.canalMonths.find((m) => m.canal === canal && m.month === month);
      if (!line || !line.factures || !line.caisses) {
        notes.push(`${canal} ${month}: not in the file, not seeded.`);
        continue;
      }
      const trucks = plan.trucks.filter((t) => t.canal === canal && t.sellerId !== null);
      const formats = Object.entries(line.dropSizeByFormat).filter(([, v]) => v > 0);
      const perFormat = allocate(
        line.caisses,
        formats.map(([, v]) => v),
      );
      const fromDrops = formats.reduce((n, [, v]) => n + v * line.factures!, 0);
      if (Math.abs(fromDrops - line.caisses) > 1) {
        notes.push(
          `${canal} ${month}: drop sizes give ${fromDrops.toFixed(0)} caisses, volume says ` +
            `${line.caisses}; the volume is seeded, in the drop size mix.`,
        );
      }
      const quantities = formats.flatMap(([format], f) => {
        const products = plan.products.filter((p) => p.formatKey === format);
        if (products.length === 0) throw new Error(`No product of format ${format}`);
        let weights = products.map((p) => mix.get(`${canal}|${p.id}`) ?? 0);
        if (weights.every((w) => w === 0)) weights = products.map(() => 1);
        return allocate(perFormat[f]!, weights).map((qty, i) => ({
          productId: products[i]!.id,
          qty,
        }));
      });
      const built = spread(
        canal,
        month,
        quantities.filter((q) => q.qty > 0),
        line.factures,
        trucks,
      );
      days.push(...built.days);
      months.push({
        canal,
        month,
        factures: line.factures,
        caisses: built.caisses,
        ca: built.ca.toFixed(2),
        fileFactures: line.factures,
        fileCaisses: line.caisses,
        fileCa: line.ca,
      });
    }
    const value = grosMonthly.find((m) => m.month === month);
    if (!value?.value) {
      notes.push(`GROS ${month}: not in the file, not seeded.`);
    } else {
      // The file gives the CA and sometimes the active clients, no volume.
      const caisses = new Decimal(value.value).div(grosAverage).toDecimalPlaces(0).toNumber();
      const factures = value.actifs ?? octoberActifs;
      if (!factures) throw new Error(`GROS ${month}: no number of active clients`);
      if (!value.actifs) {
        notes.push(`GROS ${month}: no active clients in the file, ${factures} BL (as October).`);
      }
      const quantities = allocate(
        caisses,
        grosOctober.map((l) => l.qty),
      ).map((qty, i) => ({ productId: grosOctober[i]!.productId, qty }));
      const built = spread(
        'GROS',
        month,
        quantities.filter((q) => q.qty > 0),
        factures,
        [grosTruck],
      );
      days.push(...built.days);
      months.push({
        canal: 'GROS',
        month,
        factures,
        caisses: built.caisses,
        ca: built.ca.toFixed(2),
        fileFactures: value.actifs,
        fileCaisses: null,
        fileCa: value.value,
      });
    }
    if (days.length > 0) history.push({ month, days });
  }
  notes.push('GROS history: caisses are the file CA divided by the October GROS average price.');
  notes.push('Demi-gros history: unusable in the file, not seeded.');

  // ---------------------------------------------------------------- opening stock

  const need = sumLines([...history.flatMap((h) => h.days), ...october].map((d) => d.load));
  const opening = need.map((l) => ({
    productId: l.productId,
    qty: Math.ceil((l.qty * 11) / 10),
    unitCost: openingUnitCost(data, byId.get(l.productId)!.formatKey),
  }));

  return { history, october, opening, months, notes };
}
