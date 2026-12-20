import { createHash } from 'node:crypto';
import type Decimal from 'decimal.js';
import { type FiscalClosingContent, type FiscalClosingFigures, money } from '@erp/shared';
import { canonicalAmount, canonicalDay } from '../documents/fiscal-canonical';

/**
 * What a fiscal closing holds, and its canonical string and hash (phase 45, F3). Pure on
 * purpose: the closing service, the verify service and any outside script use the same code.
 * The format is written in docs/fiscal/dossier-technique.md ("Clôtures"); never change it.
 */

/** One group of journal lines of one day, as the aggregate query returns it. */
export interface JournalGroup {
  /** `YYYY-MM-DD`, the `documentDate`. */
  day: string;
  docType: string;
  kind: string;
  groupedFromBls: boolean;
  paymentMode: string | null;
  n: number;
  ht: string | null;
  tva: string | null;
  ttc: string | null;
  timbre: string | null;
  amount: string | null;
}

export interface ChainHead {
  docType: string;
  year: number;
  lastSeq: number;
}

type Sums = { count: number; ht: Decimal; tva: Decimal; ttc: Decimal; timbre: Decimal };
const zero = (): Sums => ({
  count: 0,
  ht: money(0),
  tva: money(0),
  ttc: money(0),
  timbre: money(0),
});

const dec = (v: string | null): Decimal => money(v ?? '0');
const fix = (d: Decimal): string => canonicalAmount(d.toFixed(2));

const SALE_DOC_TYPES = ['BL', 'FAC'] as const;

export interface GrandTotal {
  ht: string;
  tva: string;
  ttc: string;
  timbre: string;
}

export const ZERO_GRAND_TOTAL: GrandTotal = {
  ht: '0.00',
  tva: '0.00',
  ttc: '0.00',
  timbre: '0.00',
};

function figures(s: Sums): FiscalClosingFigures {
  return {
    count: s.count,
    ht: fix(s.ht),
    tva: fix(s.tva),
    ttc: fix(s.ttc),
    timbre: fix(s.timbre),
  };
}

/**
 * The content of one period from its journal groups.
 *
 * - `totals`: BL and FAC, SALE_VALIDATED lines (a facture made from BLs is counted in FAC).
 * - `cancellationsTotal`: CANCELLATION lines (negative): sale ANN figures and payment ANN amount.
 * - `returnsTotal`: RETURN lines (AV, positive).
 * - `paymentsByMode`: PAYMENT (positive) plus PAYMENT_BOUNCED (negative) by mode.
 * - `grandTotal`: `previous` plus the net of the period = sales + cancellations - returns, with
 *   every line marked `groupedFromBls` left out (the BLs it groups are already in).
 */
export function buildContent(
  groups: readonly JournalGroup[],
  heads: readonly ChainHead[],
  previous: GrandTotal,
): FiscalClosingContent {
  const totals: Record<string, Sums> = {};
  for (const t of SALE_DOC_TYPES) totals[t] = zero();
  const cancel = { ...zero(), amount: money(0) };
  const returns = zero();
  const byMode = new Map<string, Decimal>();
  const net = zero();

  for (const g of groups) {
    if (g.kind === 'SALE_VALIDATED') {
      const s = (totals[g.docType] ??= zero());
      s.count += g.n;
      s.ht = s.ht.plus(dec(g.ht));
      s.tva = s.tva.plus(dec(g.tva));
      s.ttc = s.ttc.plus(dec(g.ttc));
      s.timbre = s.timbre.plus(dec(g.timbre));
    } else if (g.kind === 'CANCELLATION') {
      cancel.count += g.n;
      cancel.ht = cancel.ht.plus(dec(g.ht));
      cancel.tva = cancel.tva.plus(dec(g.tva));
      cancel.ttc = cancel.ttc.plus(dec(g.ttc));
      cancel.timbre = cancel.timbre.plus(dec(g.timbre));
      cancel.amount = cancel.amount.plus(dec(g.amount));
    } else if (g.kind === 'RETURN') {
      returns.count += g.n;
      returns.ht = returns.ht.plus(dec(g.ht));
      returns.tva = returns.tva.plus(dec(g.tva));
      returns.ttc = returns.ttc.plus(dec(g.ttc));
    } else if (g.kind === 'PAYMENT' || g.kind === 'PAYMENT_BOUNCED') {
      const mode = g.paymentMode ?? 'NONE';
      byMode.set(mode, (byMode.get(mode) ?? money(0)).plus(dec(g.amount)));
    }
    if (g.groupedFromBls) continue;
    if (g.kind === 'SALE_VALIDATED' || g.kind === 'CANCELLATION') {
      net.ht = net.ht.plus(dec(g.ht));
      net.tva = net.tva.plus(dec(g.tva));
      net.ttc = net.ttc.plus(dec(g.ttc));
      net.timbre = net.timbre.plus(dec(g.timbre));
    } else if (g.kind === 'RETURN') {
      net.ht = net.ht.minus(dec(g.ht));
      net.tva = net.tva.minus(dec(g.tva));
      net.ttc = net.ttc.minus(dec(g.ttc));
    }
  }

  const lastSeq: Record<string, number> = {};
  for (const h of heads) lastSeq[`${h.docType}-${h.year}`] = h.lastSeq;

  return {
    totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, figures(v)])),
    cancellationsTotal: { ...figures(cancel), amount: fix(cancel.amount) },
    returnsTotal: {
      count: returns.count,
      ht: fix(returns.ht),
      tva: fix(returns.tva),
      ttc: fix(returns.ttc),
    },
    paymentsByMode: Object.fromEntries([...byMode.entries()].map(([k, v]) => [k, fix(v)])),
    lastSeq,
    grandTotal: {
      ht: fix(dec(previous.ht).plus(net.ht)),
      tva: fix(dec(previous.tva).plus(net.tva)),
      ttc: fix(dec(previous.ttc).plus(net.ttc)),
      timbre: fix(dec(previous.timbre).plus(net.timbre)),
    },
  };
}

/** The same content with a different previous grand total: a month and a year chain apart. */
export function grandTotalOf(content: FiscalClosingContent): GrandTotal {
  return content.grandTotal;
}

/** JSON with sorted keys and no spaces; every string value is an amount, written `0.00`. */
export function stableJson(value: unknown): string {
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return canonicalAmount(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, x]) => [k, walk(x)]),
      );
    }
    return v;
  };
  return JSON.stringify(walk(value));
}

export interface ClosingCanonicalInput {
  tenantId: string;
  seq: number;
  period: string;
  periodStart: string | Date;
  periodEnd: string | Date;
  createdAt: Date;
  content: FiscalClosingContent;
}

/**
 * `tenantId|seq|period|periodStart|periodEnd|createdAt|content`, with `content` the JSON of the
 * six content fields (`totals`, `cancellationsTotal`, `returnsTotal`, `paymentsByMode`,
 * `lastSeq`, `grandTotal`) with sorted keys and two-decimal amounts.
 */
export function canonicalClosing(c: ClosingCanonicalInput): string {
  const { totals, cancellationsTotal, returnsTotal, paymentsByMode, lastSeq, grandTotal } =
    c.content;
  return [
    c.tenantId,
    String(c.seq),
    c.period,
    canonicalDay(c.periodStart),
    canonicalDay(c.periodEnd),
    c.createdAt.toISOString(),
    stableJson({ totals, cancellationsTotal, returnsTotal, paymentsByMode, lastSeq, grandTotal }),
  ].join('|');
}

/** `sha256_hex(prevHash + '|' + canonical closing)`. */
export function closingHash(prevHash: string, c: ClosingCanonicalInput): string {
  return createHash('sha256')
    .update(`${prevHash}|${canonicalClosing(c)}`, 'utf8')
    .digest('hex');
}
