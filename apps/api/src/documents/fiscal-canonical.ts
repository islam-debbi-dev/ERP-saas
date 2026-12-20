import { createHash } from 'node:crypto';
import { money } from '@erp/shared';

/**
 * Canonical form and hash of one fiscal journal line (phase 45, F3). Pure on purpose: the
 * verify service, the backfill and any external script recompute the chain with this code.
 * The format is written in docs/fiscal/dossier-technique.md; changing it breaks every
 * stored hash, so never change it (add a new version instead).
 */

/** First `prevHash` of a chain. */
export const GENESIS_HASH = '0'.repeat(64);

/** The fields of a line that the hash covers, in the order the canonical string uses. */
export interface FiscalCanonicalInput {
  tenantId: string;
  docType: string;
  year: number;
  seq: number;
  kind: string;
  refId: string;
  number: string;
  /** `YYYY-MM-DD` or a Date (a `date` column read by Prisma is UTC midnight). */
  documentDate: string | Date;
  businessDay: string | Date;
  clientId: string | null | undefined;
  totalHt: string | { toString(): string } | null | undefined;
  totalTva: string | { toString(): string } | null | undefined;
  totalTtc: string | { toString(): string } | null | undefined;
  timbre: string | { toString(): string } | null | undefined;
  amount: string | { toString(): string } | null | undefined;
  paymentMode: string | null | undefined;
  /** A facture made from BLs (and its cancellation): left out of the grand total. */
  groupedFromBls?: boolean | null | undefined;
  softwareVersion: string | null | undefined;
  createdAt: Date;
}

/** An amount with two decimals, sign kept, zero never negative; null or undefined = empty. */
export function canonicalAmount(value: FiscalCanonicalInput['totalHt']): string {
  if (value === null || value === undefined) return '';
  const d = money(value.toString());
  return d.isZero() ? '0.00' : d.toFixed(2);
}

/** A `YYYY-MM-DD` day. A Date is read in UTC (Prisma gives a `date` column as UTC midnight). */
export function canonicalDay(value: string | Date): string {
  return typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);
}

const text = (v: string | number | null | undefined): string =>
  v === null || v === undefined ? '' : String(v);

/**
 * `tenantId|docType|year|seq|kind|refId|number|documentDate|businessDay|clientId|totalHt|
 * totalTva|totalTtc|timbre|amount|paymentMode|groupedFromBls|softwareVersion|createdAt` (one line, no spaces).
 */
export function canonicalString(l: FiscalCanonicalInput): string {
  return [
    l.tenantId,
    l.docType,
    text(l.year),
    text(l.seq),
    l.kind,
    l.refId,
    l.number,
    canonicalDay(l.documentDate),
    canonicalDay(l.businessDay),
    text(l.clientId),
    canonicalAmount(l.totalHt),
    canonicalAmount(l.totalTva),
    canonicalAmount(l.totalTtc),
    canonicalAmount(l.timbre),
    canonicalAmount(l.amount),
    text(l.paymentMode),
    l.groupedFromBls ? '1' : '0',
    text(l.softwareVersion),
    l.createdAt.toISOString(),
  ].join('|');
}

/** `sha256_hex(prevHash + '|' + canonical)`. */
export function fiscalHash(prevHash: string, line: FiscalCanonicalInput): string {
  return createHash('sha256')
    .update(`${prevHash}|${canonicalString(line)}`, 'utf8')
    .digest('hex');
}
