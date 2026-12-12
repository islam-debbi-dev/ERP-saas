/**
 * Parser of the distributor workbook "SVP <month>.xlsx" (local test seed only). Pure:
 * no database, no API. Names are returned as written in the file; anonymising is the
 * seed's job. Blocks are found by their labels. Cached formula values are read.
 * Money is returned as decimal strings, counts and ratios as numbers.
 */
import { Decimal } from 'decimal.js';
import ExcelJS from 'exceljs';

export type SvpCanal = 'DETAIL' | 'EXCLUSIF' | 'HORECA' | 'SELF' | 'DEMI_GROS' | 'GROS';
export type SvpWeekday = 'samedi' | 'dimanche' | 'lundi' | 'mardi' | 'mercredi' | 'jeudi';
export const SVP_WEEKDAYS: SvpWeekday[] = [
  'samedi',
  'dimanche',
  'lundi',
  'mardi',
  'mercredi',
  'jeudi',
];

/** `SODA_PET_2L`, `CANETTE_33CL`, `ALMA_PET_1_5L`... */
export type FormatKey = string;
type Num = number | null;
type Money = string | null;

export interface SvpIssue {
  sheet: string;
  cell: string;
  kind: 'REF' | 'DIV0' | 'ERROR' | 'EMPTY' | 'SWAPPED';
}

export interface SvpProduct {
  column: string;
  key: FormatKey;
  family: string;
  contenant: string | null;
  format: string;
  parfum: string | null;
}

export interface SvpRouteDay {
  date: string;
  worked: boolean;
  /** Caisses by product column letter (only non-zero). */
  caisses: Record<string, number>;
  /** CA by family: SODA, OJU, VERRE, ALMA, CANETTE, LIMON, SIROP (only non-zero). */
  ca: Record<string, string>;
  totalCaisses: number;
  totalCa: string;
}

export interface SvpRoute {
  code: string;
  canal: SvpCanal;
  label: string;
  vendeur: string | null;
  aide: string | null;
  days: SvpRouteDay[];
  /** The "Total ventes" row of the block, as written in the file. */
  fileTotal: { jours: Num; caisses: Num; ca: Money };
}

export interface SvpPerfDay {
  date: string;
  worked: boolean;
  objectif: Num;
  realisees: Num;
  productives: Num;
}

export interface SvpKpi {
  joursPerdus: Num;
  joursTravailles: Num;
  programmees: Num;
  realisees: Num;
  factures: Num;
  moyenneFacture: Num;
  dropSize: Num;
  factureValeur: Num;
  tauxSucces: Num;
  couverture: Num;
}

export interface SvpPerformance {
  code: string;
  days: SvpPerfDay[];
  total: { jours: Num; objectif: Num; realisees: Num; productives: Num };
  /** Null for demi-gros and gros, which have `clientKpi` instead. */
  kpi: SvpKpi | null;
  sectors: (SvpKpi & { secteur: string })[];
  monthly: { month: string; moyenneFacture: Num; dropSize: Num; factureValeur: Num }[];
  clientKpi: { label: string; value: Num }[];
  clientMonthly: {
    month: string;
    univers: Num;
    actifs: Num;
    activation: Num;
    dropSize: Num;
    /** Column S: the month's CA for gros, the value of one invoice for demi-gros. */
    value: Money;
  }[];
}

/** One line of the per-canal "Kpi's par mois" table. */
export interface SvpCanalMonth {
  canal: SvpCanal;
  /** `MTD`, `Q4 Y-1` or `YYYY-MM`. */
  month: string;
  dropSizeByFormat: Record<FormatKey, number>;
  dropSize: Num;
  factureValeur: Num;
  caisses: Num;
  factures: Num;
  ca: Money;
  /** The file had volume and factures in each other's column; fixed here. */
  swapped: boolean;
}

export interface SvpObjective {
  code: string;
  dailyByFormat: Record<FormatKey, number>;
  dailyByFamily: Record<string, number>;
  dailyFactures: Num;
  monthlyByFamily: Record<string, number>;
  monthlyFactures: Num;
  monthlyTotal: Num;
}

export interface SvpRouting {
  code: string;
  canal: SvpCanal;
  vendeur: string | null;
  aide: string | null;
  secteurs: Partial<Record<SvpWeekday, string>>;
}

export interface SvpGrosSale {
  code: string;
  cell: string;
  client: string;
  type: string | null;
  caisses: Record<FormatKey, number>;
  /** The "Total" column: CA for gros. */
  total: Money;
}

export interface SvpConsolideRow {
  label: string;
  jours: Num;
  objectifFactures: Num;
  factures: Num;
  caisses: Record<
    'soda' | 'oju' | 'verre' | 'alma' | 'canette' | 'total',
    { objectif: Num; realise: Num }
  >;
}

export interface SvpData {
  month: string | null;
  workingDays: Num;
  offDay: 'vendredi';
  products: SvpProduct[];
  priceLists: { canal: SvpCanal; prices: Record<FormatKey, string> }[];
  routing: SvpRouting[];
  routes: SvpRoute[];
  skippedBlocks: { sheet: string; row: number; label: string; reason: string }[];
  /** Last "Total ventes" row of `Ventes` (whole wilaya). */
  wilayaTotal: { caisses: Num; ca: Money };
  performances: SvpPerformance[];
  canalMonths: SvpCanalMonth[];
  companyObjectives: { caTtc: Money; values: Record<string, number | null> };
  objectives: SvpObjective[];
  vans: { month: string; byCanal: Partial<Record<SvpCanal, number>> }[];
  univers: { code: string; declared: Num; clients: string[] }[];
  grosClients: { code: string; client: string; value: Money; active: boolean }[];
  grosSales: SvpGrosSale[];
  consolide: SvpConsolideRow[];
  retenu: { label: string; values: Record<FormatKey, string> }[];
  pa: string[];
  ph: string[];
  issues: SvpIssue[];
}

const MONTHS = [
  'janvier',
  'fevrier',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'aout',
  'septembre',
  'octobre',
  'novembre',
  'decembre',
];

const plain = (s: string): string =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

export function colNumber(letters: string): number {
  return [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
}

export function colLetters(n: number): string {
  let s = '';
  for (let v = n; v > 0; v = Math.floor((v - 1) / 26)) {
    s = String.fromCharCode(65 + ((v - 1) % 26)) + s;
  }
  return s;
}

/** Route code of a canal label such as "Canal : Détail mixte 01", or null. */
export function routeOfLabel(label: string): { code: string; canal: SvpCanal } | null {
  const l = plain(label).replace(/^canal ?: ?/, '');
  const n = /(\d+)$/.exec(l)?.[1];
  const nn = n?.padStart(2, '0');
  if (l.startsWith('detail mixte') && nn) return { code: `D-M ${nn}`, canal: 'DETAIL' };
  if (l.startsWith('exclusif')) return { code: 'EXC 01', canal: 'EXCLUSIF' };
  if (l.startsWith('horeca') && nn) return { code: `HO ${nn}`, canal: 'HORECA' };
  if (l.startsWith('self')) return { code: 'SS 01', canal: 'SELF' };
  if (l.startsWith('demi') && nn) return { code: `DG ${nn}`, canal: 'DEMI_GROS' };
  if (l === 'gros' || l.startsWith('super')) return { code: 'GROS 01', canal: 'GROS' };
  return null;
}

export function formatKey(family: string, contenant: string | null, format: string): FormatKey {
  const f = plain(family);
  const c = plain(contenant ?? '');
  const size = plain(format).replace(/ /g, '').replace(/^k/, '').replace(',', '.');
  const sizes: Record<string, string> = {
    '200cl': '2L',
    '2l': '2L',
    '100cl': '1L',
    '1l': '1L',
    '500cl': '5L',
    '5l': '5L',
    '150cl': '1_5L',
    '1.5l': '1_5L',
    '50cl': '0_5L',
    '0.5l': '0_5L',
    '33cl': '33CL',
    '25cl': '25CL',
  };
  const s = sizes[size] ?? size.toUpperCase();
  if (f.startsWith('lim')) return 'LIMON_25CL';
  if (f.startsWith('canette') || c.startsWith('cann') || c.startsWith('canet')) {
    return s === '25CL' ? 'LIMON_25CL' : 'CANETTE_33CL';
  }
  if (f.startsWith('sirop') || f.startsWith('siroup')) return 'SIROP_VERRE_1L';
  const name = f.startsWith('soda') ? 'SODA' : f.includes('ju') ? 'OJU' : 'ALMA';
  const box = c.startsWith('verre') || f.includes('verre') ? 'VERRE' : 'PET';
  return `${name}_${box}_${s}`;
}

/** A sheet read by address; merged cells show their value once (on the first cell). */
class Sheet {
  constructor(
    private readonly ws: ExcelJS.Worksheet,
    private readonly note: (issue: SvpIssue) => void,
  ) {}

  get name(): string {
    return this.ws.name;
  }

  get rows(): number {
    return this.ws.rowCount;
  }

  get cols(): number {
    return this.ws.columnCount;
  }

  value(row: number, col: number | string): unknown {
    if (row < 1) return null;
    const cell = this.ws.getCell(row, typeof col === 'number' ? col : colNumber(col));
    if (cell.isMerged && cell.master.address !== cell.address) return null;
    let v: unknown = cell.value;
    if (v && typeof v === 'object' && ('formula' in v || 'sharedFormula' in v)) {
      v = (v as { result?: unknown }).result;
    }
    if (v && typeof v === 'object') {
      if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
      if ('error' in v) {
        this.issue(cell.address, errorKind(String(v.error)));
        return null;
      }
      if ('richText' in v) {
        return (v as ExcelJS.CellRichTextValue).richText.map((t) => t.text).join('');
      }
      if ('text' in v) return v.text;
    }
    return v ?? null;
  }

  text(row: number, col: number | string): string | null {
    const v = this.value(row, col);
    if (typeof v !== 'string') return null;
    return v.trim() || null;
  }

  num(row: number, col: number | string): Num {
    const v = this.value(row, col);
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  }

  /** A number the file should have: an empty cell is listed in the issues. */
  need(row: number, col: number | string): Num {
    const n = this.num(row, col);
    if (n === null) {
      const letters = typeof col === 'number' ? colLetters(col) : col;
      this.issue(`${letters}${row}`, 'EMPTY');
    }
    return n;
  }

  money(row: number, col: number | string): Money {
    return toMoney(this.num(row, col));
  }

  date(row: number, col: number | string): Date | null {
    const v = this.value(row, col);
    return v instanceof Date ? v : null;
  }

  issue(cell: string, kind: SvpIssue['kind']): void {
    this.note({ sheet: this.name, cell, kind });
  }

  /** Every cell whose text matches, in reading order. */
  find(match: (text: string) => boolean): { row: number; col: number; text: string }[] {
    const found: { row: number; col: number; text: string }[] = [];
    this.ws.eachRow((row, r) => {
      row.eachCell((_cell, c) => {
        const t = this.text(r, c);
        if (t && match(plain(t))) found.push({ row: r, col: c, text: t });
      });
    });
    return found;
  }
}

function errorKind(error: string): SvpIssue['kind'] {
  if (error.includes('REF')) return 'REF';
  if (error.includes('DIV')) return 'DIV0';
  return 'ERROR';
}

function toMoney(n: Num): Money {
  return n === null ? null : new Decimal(n).toDecimalPlaces(6).toString();
}

function keep(target: Record<string, number>, key: string, n: Num): void {
  if (n !== null && n !== 0) target[key] = n;
}

/** Text of the header cells above a column range, carried to the right over empty cells. */
function spread(sheet: Sheet, row: number, from: number, to: number): Map<number, string> {
  const out = new Map<number, string>();
  let last: string | null = null;
  for (let c = from; c <= to; c++) {
    last = sheet.text(row, c) ?? last;
    if (last) out.set(c, last);
  }
  return out;
}

/** Format key of each column under a family / contenant / format header of three rows. */
function headerKeys(
  sheet: Sheet,
  rows: [number, number, number],
  from: number,
  to: number,
): Map<number, FormatKey> {
  const keys = new Map<number, FormatKey>();
  let family: string | null = null;
  let contenant: string | null = null;
  for (let c = from; c <= to; c++) {
    const newFamily = sheet.text(rows[0], c);
    if (newFamily) {
      family = newFamily;
      contenant = null;
    }
    contenant = sheet.text(rows[1], c) ?? contenant;
    if (!family) continue;
    const format = sheet.text(rows[2], c);
    const single = /^(siro|canette|lim)/.test(plain(family));
    if (format) keys.set(c, formatKey(family, contenant, format));
    else if (single) keys.set(c, formatKey(family, contenant, ''));
  }
  return keys;
}

interface VentesBlock {
  top: number;
  dateRow: number;
  end: number;
  label: string;
}

function ventesBlocks(sheet: Sheet): VentesBlock[] {
  return sheet
    .find((t) => t === 'journee')
    .map(({ row }) => {
      let end = row + 1;
      while (end <= sheet.rows && !plain(sheet.text(end, 'B') ?? '').startsWith('total')) end++;
      // The canal label is in column A or B; on the unused block B holds a name.
      const labels = [sheet.text(row - 3, 'B'), sheet.text(row - 3, 'A')];
      const label = labels.find((t) => t && routeOfLabel(t)) ?? labels[0] ?? '';
      return { top: row - 3, dateRow: row, end, label };
    });
}

function ventesProducts(sheet: Sheet, block: VentesBlock, totalCol: number): SvpProduct[] {
  const { top, dateRow } = block;
  const families = spread(sheet, top, 5, totalCol - 1);
  const products: SvpProduct[] = [];
  let family = '';
  let contenant: string | null = null;
  let format = '';
  let group = '';
  for (let c = 5; c < totalCol; c++) {
    const head = families.get(c);
    if (!head) continue;
    if (head !== group) {
      group = head;
      family = head;
      contenant = null;
    }
    contenant = sheet.text(top + 1, c) ?? contenant;
    const own = sheet.text(top + 2, c);
    if (own) {
      format = own;
      if (plain(own).startsWith('lim')) {
        family = 'LIM ON';
        contenant = null;
        format = own.replace(/lim ?on/i, '').trim();
      }
    }
    const parfum = sheet.text(dateRow, c);
    const water = plain(family) === 'eau';
    if (!parfum && !(water && own)) continue;
    const name = plain(family) === 'jus' ? "O'JU" : water ? 'ALMA' : family.toUpperCase();
    const box = name === 'CANETTE' || name === 'LIM ON' ? null : contenant;
    products.push({
      column: colLetters(c),
      key: formatKey(name, box, format),
      family: name,
      contenant: box,
      format,
      parfum,
    });
  }
  return products;
}

const CA_FAMILIES: Record<string, string> = {
  soda: 'SODA',
  "o'ju": 'OJU',
  verre: 'VERRE',
  alma: 'ALMA',
  canette: 'CANETTE',
  'canette 33cl': 'CANETTE',
  'lim on': 'LIMON',
  siroup: 'SIROP',
  sirop: 'SIROP',
};

function readVentes(sheet: Sheet, month: string | null, data: SvpData): void {
  const blocks = ventesBlocks(sheet);
  const first = blocks[0];
  if (!first) return;
  const totalCol = sheet.find((t) => t === 'total vente en caisse')[0]?.col ?? colNumber('CH');
  data.products = ventesProducts(sheet, first, totalCol);
  let caTotalCol = totalCol;

  for (const block of blocks) {
    const route = routeOfLabel(block.label);
    const vendeurLine = sheet.text(block.top + 1, 'B');
    const mixte6 = route?.code === 'D-M 06';
    if (!route || mixte6) {
      data.skippedBlocks.push({
        sheet: sheet.name,
        row: block.top,
        label: block.label,
        reason: mixte6 ? 'no sales, broken formulas' : 'unknown canal label',
      });
      // Still read the worked-day cells so their #REF! are listed.
      for (let r = block.dateRow + 1; r <= block.end; r++) sheet.value(r, 'D');
      continue;
    }

    const caCols = new Map<number, string>();
    for (let c = totalCol + 1; c <= totalCol + 10; c++) {
      const head = plain(sheet.text(block.dateRow, c) ?? '');
      const family = CA_FAMILIES[head];
      if (family) caCols.set(c, family);
      if (/^total ventes? en ca$/.test(plain(sheet.text(block.top, c) ?? ''))) caTotalCol = c;
    }

    const days: SvpRouteDay[] = [];
    for (let r = block.dateRow + 1; r < block.end; r++) {
      const date = sheet.date(r, 'B')?.toISOString().slice(0, 10);
      if (!date || (month && !date.startsWith(month))) continue;
      const worked = sheet.num(r, 'D') === 1;
      const caisses: Record<string, number> = {};
      for (const p of data.products) keep(caisses, p.column, sheet.num(r, p.column));
      const ca: Record<string, string> = {};
      for (const [c, family] of caCols) {
        const n = sheet.num(r, c);
        if (n !== null && n !== 0) ca[family] = new Decimal(n).toDecimalPlaces(6).toString();
      }
      const totalCaisses = worked ? sheet.need(r, totalCol) : sheet.num(r, totalCol);
      const totalCa = worked ? sheet.need(r, caTotalCol) : sheet.num(r, caTotalCol);
      days.push({
        date,
        worked,
        caisses,
        ca,
        totalCaisses: totalCaisses ?? 0,
        totalCa: toMoney(totalCa) ?? '0',
      });
    }

    data.routes.push({
      ...route,
      label: block.label,
      vendeur: afterColon(vendeurLine),
      aide: afterColon(sheet.text(block.top + 2, 'B')),
      days,
      fileTotal: {
        jours: sheet.num(block.end, 'D'),
        caisses: sheet.num(block.end, totalCol),
        ca: sheet.money(block.end, caTotalCol),
      },
    });
  }

  const grand = (blocks.at(-1) ?? first).end + 2;
  data.wilayaTotal = { caisses: sheet.num(grand, totalCol), ca: sheet.money(grand, caTotalCol) };
}

/** "Vendeur : X" gives X. */
function afterColon(line: string | null): string | null {
  if (!line) return null;
  const i = line.indexOf(':');
  return (i < 0 ? line : line.slice(i + 1)).trim() || null;
}

function readKpi(sheet: Sheet, row: number): SvpKpi {
  return {
    joursPerdus: sheet.num(row, 'J'),
    joursTravailles: sheet.num(row, 'K'),
    programmees: sheet.num(row, 'L'),
    realisees: sheet.num(row, 'M'),
    factures: sheet.num(row, 'N'),
    moyenneFacture: sheet.num(row, 'O'),
    dropSize: sheet.num(row, 'P'),
    factureValeur: sheet.num(row, 'Q'),
    tauxSucces: sheet.num(row, 'R'),
    couverture: sheet.num(row, 'S'),
  };
}

/** `Q4 Y-1` then the twelve months, on the thirteen rows from `q4Row`. */
function monthRows(q4Row: number, year: string): { row: number; month: string }[] {
  return Array.from({ length: 13 }, (_, i) => ({
    row: q4Row + i,
    month: i === 0 ? 'Q4 Y-1' : `${year}-${String(i).padStart(2, '0')}`,
  }));
}

function readPerformances(sheet: Sheet, month: string | null, data: SvpData): void {
  const year = month?.slice(0, 4) ?? '';
  const heads = sheet
    .find((t) => t.startsWith('canal :') || t === 'gros')
    .filter((c) => c.col === 1);
  heads.forEach((head, i) => {
    const route = routeOfLabel(head.text);
    if (!route) return;
    const end = (heads[i + 1]?.row ?? sheet.rows + 1) - 1;
    const perf: SvpPerformance = {
      code: route.code,
      days: [],
      total: { jours: null, objectif: null, realisees: null, productives: null },
      kpi: null,
      sectors: [],
      monthly: [],
      clientKpi: [],
      clientMonthly: [],
    };
    const visits = route.canal !== 'DEMI_GROS' && route.canal !== 'GROS';
    for (let r = head.row; r <= end; r++) {
      if (plain(sheet.text(r, 'B') ?? '') === 'total') {
        perf.total = {
          jours: sheet.num(r, 'D'),
          objectif: sheet.num(r, 'E'),
          realisees: sheet.num(r, 'F'),
          productives: sheet.num(r, 'G'),
        };
        continue;
      }
      const date = sheet.date(r, 'B')?.toISOString().slice(0, 10);
      if (!date || (month && !date.startsWith(month))) continue;
      const worked = sheet.num(r, 'D') === 1;
      const read = (col: string) => (worked && visits ? sheet.need(r, col) : sheet.num(r, col));
      perf.days.push({
        date,
        worked,
        objectif: read('E'),
        realisees: read('F'),
        productives: read('G'),
      });
    }

    for (let r = head.row; r <= end; r++) {
      const i9 = plain(sheet.text(r, 'I') ?? '');
      const j = sheet.text(r, 'J');
      if (i9 === "kpi's par route") {
        perf.kpi = readKpi(sheet, r);
        for (let s = r + 1; s <= end; s++) {
          const secteur = sheet.text(s, 'J');
          if (!secteur || plain(secteur) === 'mois') break;
          if (plain(sheet.text(s, 'I') ?? '') === "kpi's par mois") break;
          perf.sectors.push({ ...readKpi(sheet, s), joursPerdus: null, secteur });
        }
      }
      if (j && plain(j) === "kpi's") {
        for (let s = r + 1; s <= end && sheet.text(s, 'J'); s++) {
          perf.clientKpi.push({ label: sheet.text(s, 'J')!, value: sheet.num(s, 'K') });
        }
        if (plain(sheet.text(r, 'L') ?? '') === 'mois') {
          for (const m of monthRows(r + 1, year)) {
            const line = {
              month: m.month,
              univers: sheet.num(m.row, 'M'),
              actifs: sheet.num(m.row, 'N'),
              activation: sheet.num(m.row, 'O'),
              dropSize: sheet.num(m.row, 'R'),
              value: sheet.money(m.row, 'S'),
            };
            if (line.actifs !== null || line.value !== null) perf.clientMonthly.push(line);
          }
        }
      }
      if (j && plain(j) === 'q4 y-1') {
        for (const m of monthRows(r, year)) {
          const line = {
            month: m.month,
            moyenneFacture: sheet.num(m.row, 'K'),
            dropSize: sheet.num(m.row, 'L'),
            factureValeur: sheet.num(m.row, 'M'),
          };
          if (line.moyenneFacture !== null) perf.monthly.push(line);
        }
      }
    }
    data.performances.push(perf);
  });
}

const CANAL_NAMES: Record<string, SvpCanal> = {
  detail: 'DETAIL',
  horeca: 'HORECA',
  'self-service': 'SELF',
  'demi-gros': 'DEMI_GROS',
  gros: 'GROS',
  'super-gros': 'GROS',
};

function readCanalMonths(sheet: Sheet, month: string | null, data: SvpData): void {
  const year = month?.slice(0, 4) ?? '';
  // The canal table is on the right; the route tables on the left reuse some labels.
  const column = (label: string) =>
    sheet.find((t) => t === label).find((c) => c.row <= 6 && c.col > colNumber('T'))?.col;
  const volumeCol = column('total volume');
  const facturesCol = column('total facture');
  const caCol = column('total ca');
  const dropCol = column('drop zise');
  const valeurCol = column('facture en valeur');
  const canalHead = sheet.find((t) => t === 'canal')[0];
  if (!volumeCol || !facturesCol || !caCol || !dropCol || !canalHead) return;

  const formats = new Map<number, FormatKey>();
  const groups = spread(sheet, canalHead.row, canalHead.col + 2, dropCol - 1);
  for (const [c, group] of groups) {
    const size = sheet.text(canalHead.row + 1, c);
    if (size) formats.set(c, formatKey(group, group, size));
  }

  for (const start of sheet.find((t) => t === 'mtd')) {
    const name = sheet.text(start.row, start.col - 1);
    const canal = name ? CANAL_NAMES[plain(name)] : undefined;
    if (!canal) continue;
    const lines = [{ row: start.row, month: 'MTD' }, ...monthRows(start.row + 1, year)];
    for (const line of lines) {
      const volume = sheet.num(line.row, volumeCol);
      const factures = sheet.num(line.row, facturesCol);
      const ca = sheet.money(line.row, caCol);
      if (volume === null && factures === null && ca === null) continue;
      // A caisse count is never below the number of invoices: the two were swapped.
      const swapped = factures !== null && (volume === null || volume < factures);
      if (swapped) sheet.issue(`${colLetters(volumeCol)}${line.row}`, 'SWAPPED');
      const dropSizeByFormat: Record<string, number> = {};
      for (const [c, key] of formats) keep(dropSizeByFormat, key, sheet.num(line.row, c));
      const out: SvpCanalMonth = {
        canal,
        month: line.month,
        dropSizeByFormat,
        dropSize: sheet.num(line.row, dropCol),
        factureValeur: valeurCol ? sheet.num(line.row, valeurCol) : null,
        caisses: swapped ? factures : volume,
        factures: swapped ? volume : factures,
        ca,
        swapped,
      };
      if (out.caisses === null) sheet.issue(`${colLetters(volumeCol)}${line.row}`, 'EMPTY');
      if (out.factures === null) sheet.issue(`${colLetters(facturesCol)}${line.row}`, 'EMPTY');
      data.canalMonths.push(out);
    }
  }
}

/** Columns I to V of the objectives table of `Actualisations`. */
const OBJECTIVE_COLUMNS: [string, FormatKey][] = [
  ['I', 'SODA_PET_2L'],
  ['J', 'SODA_PET_1L'],
  ['K', 'SODA_PET_33CL'],
  ['L', 'CANETTE_33CL'],
  ['M', 'LIMON_25CL'],
  ['N', 'OJU_PET_2L'],
  ['O', 'OJU_PET_1L'],
  ['P', 'SODA_VERRE_1L'],
  ['Q', 'SODA_VERRE_25CL'],
  ['R', 'OJU_VERRE_1L'],
  ['S', 'SIROP_VERRE_1L'],
  ['T', 'ALMA_PET_5L'],
  ['U', 'ALMA_PET_1_5L'],
  ['V', 'ALMA_PET_0_5L'],
];
const OBJECTIVE_FAMILIES: [string, string][] = [
  ['I', 'SODA'],
  ['L', 'CANETTE'],
  ['N', 'OJU'],
  ['P', 'VERRE'],
  ['T', 'ALMA'],
];

function readObjectives(sheet: Sheet, data: SvpData): void {
  for (const { row } of sheet.find((t) => t === 'format').filter((c) => c.col === colNumber('G'))) {
    const e = sheet.text(row, 'E');
    const f = sheet.value(row, 'F');
    const label =
      typeof f === 'number'
        ? `Horeca 0${f}`
        : ((typeof f === 'string' && f.trim()) || e || '').replace(/^mixte/i, 'Détail mixte');
    const route = routeOfLabel(label);
    if (!route) continue;
    const objective: SvpObjective = {
      code: route.code,
      dailyByFormat: {},
      dailyByFamily: {},
      dailyFactures: sheet.num(row, 'H'),
      monthlyByFamily: {},
      monthlyFactures: sheet.num(row + 2, 'H'),
      monthlyTotal: sheet.num(row + 2, 'W'),
    };
    for (const [col, key] of OBJECTIVE_COLUMNS) {
      keep(objective.dailyByFormat, key, sheet.num(row, col));
    }
    for (const [col, family] of OBJECTIVE_FAMILIES) {
      keep(objective.dailyByFamily, family, sheet.num(row + 1, col));
      keep(objective.monthlyByFamily, family, sheet.num(row + 2, col));
    }
    data.objectives.push(objective);
  }

  const head = sheet.find((t) => t === 'objectif global ca ttc')[0];
  if (head) {
    for (let r = head.row; r <= head.row + 30; r++) {
      const label = sheet.text(r, head.col);
      if (label)
        data.companyObjectives.values[label.replace(/\s+/g, ' ')] = sheet.num(r, head.col + 1);
    }
    data.companyObjectives.caTtc = toMoney(sheet.need(head.row, head.col + 1));
  }
}

function readRouting(sheet: Sheet, data: SvpData): void {
  const from = colNumber('AC');
  const canals = sheet.find((t) => t.startsWith('canal :')).filter((c) => c.col >= from);
  for (const { row, col, text } of canals) {
    const route = routeOfLabel(text);
    if (!route || plain(sheet.text(row + 1, col) ?? '').startsWith('univers')) continue;
    const secteurs: SvpRouting['secteurs'] = {};
    if (plain(sheet.text(row + 3, col) ?? '') === 'routing') {
      SVP_WEEKDAYS.forEach((day, i) => {
        const secteur = sheet.text(row + 4 + i, col);
        // A column with no routing repeats the day names as placeholders.
        if (secteur && plain(secteur) !== day) secteurs[day] = secteur;
      });
    }
    if (!plain(sheet.text(row + 1, col) ?? '').startsWith('vendeur')) continue;
    data.routing.push({
      ...route,
      vendeur: afterColon(sheet.text(row + 1, col)),
      aide: afterColon(sheet.text(row + 2, col)),
      secteurs,
    });
  }

  for (const { row, col } of sheet
    .find((t) => t === 'univers clients')
    .filter((c) => c.col >= from)) {
    let route = null;
    for (let r = row - 1; r > 0 && !route; r--) {
      const t = sheet.text(r, col);
      if (t && plain(t).startsWith('canal :')) route = routeOfLabel(t);
    }
    const clients: string[] = [];
    for (let r = row + 2, empty = 0; r <= sheet.rows && empty < 3; r++) {
      const name = sheet.text(r, col);
      if (name) {
        clients.push(name);
        empty = 0;
      } else empty++;
    }
    if (route && clients.length) {
      data.univers.push({ code: route.code, declared: sheet.num(row + 1, col), clients });
    }
  }
}

const VAN_CANALS: Record<string, SvpCanal> = {
  detail: 'DETAIL',
  horeca: 'HORECA',
  'self-s': 'SELF',
  'demi-gros': 'DEMI_GROS',
};

function readVans(sheet: Sheet, month: string | null, data: SvpData): void {
  const head = sheet.find((t) => t === 'mois').find((c) => c.col === colNumber('E'));
  if (!head) return;
  const year = month?.slice(0, 4) ?? '';
  for (let r = head.row + 2; r <= sheet.rows; r++) {
    const name = sheet.text(r, 'E');
    if (!name) break;
    const i = MONTHS.indexOf(plain(name));
    const byCanal: Partial<Record<SvpCanal, number>> = {};
    for (let c = head.col + 1; c <= head.col + 4; c++) {
      const canal = VAN_CANALS[plain(sheet.text(head.row + 1, c) ?? '')];
      // Typed as text in the file.
      const raw = sheet.value(r, c);
      const n =
        typeof raw === 'number' ? raw : typeof raw === 'string' ? Number.parseInt(raw, 10) : NaN;
      if (canal && Number.isFinite(n)) byCanal[canal] = n;
    }
    if (Object.keys(byCanal).length) {
      data.vans.push({
        month: i < 0 ? name : `${year}-${String(i + 1).padStart(2, '0')}`,
        byCanal,
      });
    }
  }
}

function readPrices(sheet: Sheet, data: SvpData): void {
  const head = sheet.find((t) => t === 'canal').find((c) => c.col >= colNumber('AN'));
  if (!head) return;
  const rows: [number, number, number] = [head.row, head.row + 1, head.row + 2];
  const keys = headerKeys(sheet, rows, head.col + 1, sheet.cols);
  const canals: Record<string, SvpCanal> = {
    detail: 'DETAIL',
    'self-service': 'SELF',
    'demi-gros': 'DEMI_GROS',
    'super-gros': 'GROS',
  };
  for (let r = head.row + 3; r <= head.row + 10; r++) {
    const canal = canals[plain(sheet.text(r, head.col) ?? '')];
    if (!canal) continue;
    const prices: Record<string, string> = {};
    for (const [c, key] of keys) {
      const price = toMoney(sheet.need(r, c));
      if (price !== null) prices[key] = price;
    }
    data.priceLists.push({ canal, prices });
  }
}

function readRetenu(sheet: Sheet, data: SvpData): void {
  const head = sheet.find((t) => t === 'canal')[0];
  if (!head) return;
  const rows: [number, number, number] = [head.row, head.row + 1, head.row + 2];
  const keys = headerKeys(sheet, rows, head.col + 1, head.col + 30);
  for (const cell of sheet.find((t) => t.startsWith('retenu prix'))) {
    const values: Record<string, string> = {};
    for (const [c, key] of keys) {
      const v = sheet.money(cell.row, c);
      if (v !== null) values[key] = v;
    }
    data.retenu.push({ label: cell.text, values });
  }
}

function grosCode(title: string): string | null {
  const t = plain(title);
  const n = /demi-gros (\d+)/.exec(t)?.[1];
  if (n) return `DG ${n.padStart(2, '0')}`;
  return t.includes('gros') ? 'GROS 01' : null;
}

function readSuivi(sheet: Sheet, data: SvpData): void {
  const titles = sheet
    .find((t) => t.startsWith('suivi'))
    .sort((a, b) => a.col - b.col)
    .map((t) => grosCode(t.text));

  sheet
    .find((t) => t === 'univers clients')
    .sort((a, b) => a.col - b.col)
    .forEach(({ row, col }, i) => {
      const code = titles[i];
      if (!code) return;
      for (let r = row + 3; r <= sheet.rows; r++) {
        if (plain(sheet.text(r, col - 1) ?? '') === 'total') break;
        const client = sheet.text(r, col);
        if (!client) continue;
        data.grosClients.push({
          code,
          client,
          value: sheet.money(r, col + 1),
          active: sheet.num(r, col + 2) === 1,
        });
      }
    });

  sheet
    .find((t) => t === 'nom')
    .sort((a, b) => a.col - b.col)
    .forEach(({ row, col }, i) => {
      const code = titles[i];
      if (!code) return;
      let totalCol = col + 2;
      while (totalCol < sheet.cols && plain(sheet.text(row, totalCol) ?? '') !== 'total')
        totalCol++;
      const keys = headerKeys(sheet, [row, row + 1, row + 2], col + 2, totalCol - 1);
      for (let r = row + 3; r <= sheet.rows; r++) {
        const client = sheet.text(r, col);
        if (client && plain(client) === 'total') break;
        if (!client) continue;
        const caisses: Record<string, number> = {};
        for (const [c, key] of keys) keep(caisses, key, sheet.num(r, c));
        data.grosSales.push({
          code,
          cell: `${colLetters(col)}${r}`,
          client,
          type: sheet.text(r, col + 1),
          caisses,
          total: sheet.money(r, totalCol),
        });
      }
    });
}

function readConsolide(sheet: Sheet, data: SvpData): void {
  const head = sheet.find((t) => t === 'canal').find((c) => c.col === colNumber('AG'));
  if (!head) return;
  const pair = (row: number, objectif: string, realise: string) => ({
    objectif: sheet.num(row, objectif),
    realise: sheet.num(row, realise),
  });
  for (let r = head.row + 2; r <= head.row + 40; r++) {
    const label = sheet.text(r, 'AG');
    if (!label) continue;
    data.consolide.push({
      label,
      jours: sheet.num(r, 'AH'),
      objectifFactures: sheet.num(r, 'AI'),
      factures: sheet.num(r, 'AJ'),
      caisses: {
        soda: pair(r, 'AM', 'AN'),
        oju: pair(r, 'AQ', 'AR'),
        verre: pair(r, 'AU', 'AV'),
        alma: pair(r, 'AY', 'AZ'),
        canette: pair(r, 'BC', 'BD'),
        total: pair(r, 'BG', 'BH'),
      },
    });
    if (plain(label) === 'total wilaya') break;
  }
}

function textRows(sheet: Sheet): string[] {
  const out: string[] = [];
  for (let r = 1; r <= sheet.rows; r++) {
    const cells: string[] = [];
    for (let c = 1; c <= sheet.cols; c++) {
      const v = sheet.value(r, c);
      if (v instanceof Date) cells.push(v.toISOString().slice(0, 10));
      else if (typeof v === 'number' || typeof v === 'boolean') cells.push(String(v));
      else if (typeof v === 'string' && v.trim()) cells.push(v.trim());
    }
    if (cells.length) out.push(cells.join(' | '));
  }
  return out;
}

export function readSvp(workbook: ExcelJS.Workbook): SvpData {
  const issues = new Map<string, SvpIssue>();
  const note = (issue: SvpIssue) => {
    issues.set(`${issue.sheet}!${issue.cell}:${issue.kind}`, issue);
  };
  const sheet = (name: string): Sheet | null => {
    const ws = workbook.getWorksheet(name);
    return ws ? new Sheet(ws, note) : null;
  };

  const data: SvpData = {
    month: null,
    workingDays: null,
    offDay: 'vendredi',
    products: [],
    priceLists: [],
    routing: [],
    routes: [],
    skippedBlocks: [],
    wilayaTotal: { caisses: null, ca: null },
    performances: [],
    canalMonths: [],
    companyObjectives: { caTtc: null, values: {} },
    objectives: [],
    vans: [],
    univers: [],
    grosClients: [],
    grosSales: [],
    consolide: [],
    retenu: [],
    pa: [],
    ph: [],
    issues: [],
  };

  // Every error cell of the workbook is listed, whether a block reads it or not.
  for (const ws of workbook.worksheets) {
    const all = new Sheet(ws, note);
    ws.eachRow((row, r) => row.eachCell((_cell, c) => void all.value(r, c)));
  }

  const actualisations = sheet('Actualisations');
  if (actualisations) {
    const label = actualisations.find((t) => t === 'mois de')[0];
    const name = label ? actualisations.text(label.row, 'G') : null;
    const index = name ? MONTHS.indexOf(plain(name)) : -1;
    const firstDate = actualisations
      .find((t) => t === 'journee')
      .map((c) => {
        for (let r = c.row + 1; r <= c.row + 15; r++) {
          const d = actualisations.date(r, c.col - 1);
          if (d && d.getUTCFullYear() > 1900) return d;
        }
        return null;
      })
      .find((d) => d !== null);
    if (index >= 0 && firstDate) {
      data.month = `${firstDate.getUTCFullYear()}-${String(index + 1).padStart(2, '0')}`;
    }
    const days = actualisations.find((t) => t === 'jours ouverable')[0];
    data.workingDays = days ? actualisations.need(days.row, 'G') : null;
    readObjectives(actualisations, data);
    readRouting(actualisations, data);
    readPrices(actualisations, data);
    readVans(actualisations, data.month, data);
  }

  const ventes = sheet('Ventes');
  if (ventes) readVentes(ventes, data.month, data);
  const performances = sheet('Performances');
  if (performances) {
    readPerformances(performances, data.month, data);
    readCanalMonths(performances, data.month, data);
  }
  const suivi = sheet('Suivi Gros & D-G');
  if (suivi) readSuivi(suivi, data);
  const consolide = sheet('Consolidé wilaya');
  if (consolide) readConsolide(consolide, data);
  const prix = sheet('Prix');
  if (prix) readRetenu(prix, data);
  const pa = sheet('PA');
  if (pa) data.pa = textRows(pa);
  const ph = sheet('P-H');
  if (ph) data.ph = textRows(ph);

  data.issues = [...issues.values()];
  return data;
}

interface Reconcilable {
  reconcile(model: { drawings?: Record<string, unknown> }, options: unknown): unknown;
}

export async function loadSvp(path: string): Promise<SvpData> {
  const workbook = new ExcelJS.Workbook();
  // exceljs 4.4 crashes on the chart-only drawings of this file: give them no anchors.
  const xlsx = workbook.xlsx as unknown as Reconcilable;
  const reconcile = xlsx.reconcile.bind(xlsx);
  xlsx.reconcile = (model, options) => {
    const drawings = model.drawings ?? {};
    for (const name of Object.keys(drawings)) drawings[name] ??= { anchors: [] };
    return reconcile(model, options);
  };
  await workbook.xlsx.readFile(path);
  return readSvp(workbook);
}
