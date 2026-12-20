import { z } from 'zod';
import type { FiscalPeriod } from '../enums';
import { isoDay } from './common';

/** Phase 45, F3: closings, status and verification of the fiscal journal. Amounts are strings. */

/** One docType line of a closing: count and the four amounts (`1234.50`). */
export interface FiscalClosingFigures {
  count: number;
  ht: string;
  tva: string;
  ttc: string;
  timbre: string;
}

export interface FiscalClosingContent {
  /** BL and FAC, from the SALE_VALIDATED lines (a facture made from BLs is in FAC). */
  totals: Record<string, FiscalClosingFigures>;
  /** CANCELLATION lines: sale ANN figures (negative) and the payment ANN amount (negative). */
  cancellationsTotal: {
    count: number;
    ht: string;
    tva: string;
    ttc: string;
    timbre: string;
    amount: string;
  };
  /** AV lines (positive). */
  returnsTotal: { count: number; ht: string; tva: string; ttc: string };
  /** PAYMENT (positive) and PAYMENT_BOUNCED (negative) by mode. */
  paymentsByMode: Record<string, string>;
  /** Per chain `<docType>-<year>`: the last seq of lines dated up to the end of the period. */
  lastSeq: Record<string, number>;
  /** Perpetual net cumulative; a facture made from BLs and its cancellation are left out. */
  grandTotal: { ht: string; tva: string; ttc: string; timbre: string };
}

export interface FiscalClosingDto extends FiscalClosingContent {
  id: string;
  period: FiscalPeriod;
  /** `YYYY-MM-DD`. */
  periodStart: string;
  periodEnd: string;
  seq: number;
  prevHash: string;
  hash: string;
  /** Ed25519 signature of `hash`, base64; null when no key was set when it closed. */
  signature: string | null;
  signingKeyId: string | null;
  createdAt: string;
}

export interface FiscalClosingsPageDto {
  items: FiscalClosingDto[];
  /** Pass as `cursor` for the next page; null on the last page. */
  nextCursor: string | null;
}

export interface FiscalChainDto {
  /** `<docType>-<year>`, e.g. `BL-2026`. */
  chain: string;
  docType: string;
  year: number;
  count: number;
  lastSeq: number;
}

export interface FiscalPublicKeyDto {
  keyId: string;
  /** SPKI DER, base64. */
  publicKey: string;
  /** True for the key the server signs with now. */
  current: boolean;
}

export interface FiscalStatusDto {
  lastClosing: FiscalClosingDto | null;
  closingsCount: number;
  chains: FiscalChainDto[];
  signingEnabled: boolean;
  /** The key the server signs with now (null without FISCAL_SIGNING_KEY). */
  currentKey: FiscalPublicKeyDto | null;
  /** Every key a closing may carry: the current one and the retired ones. */
  knownKeys: FiscalPublicKeyDto[];
}

export interface FiscalOpenDayDto {
  day: string;
  /** When the day closes: day + 2 at 00:10 Algiers (ISO instant). */
  dueAt: string;
  lineCount: number;
  /** The day's net TTC: sales minus cancellations and returns, a facture made from BLs left out. */
  netTtc: string;
  figures: FiscalClosingContent;
}

export interface FiscalOpenDaysDto {
  items: FiscalOpenDayDto[];
}

export const FISCAL_BREAK_TYPES = [
  'CHAIN_GAP',
  'CHAIN_PREV_HASH',
  'CHAIN_HASH',
  'DOCUMENT_WITHOUT_LINE',
  'DOCUMENT_HASH',
  'DOCUMENT_FIELDS',
  'CLOSING_GAP',
  'CLOSING_PREV_HASH',
  'CLOSING_HASH',
  'CLOSING_TOTALS',
  'CLOSING_GRAND_TOTAL',
  'SIGNATURE_INVALID',
  'SIGNATURE_UNKNOWN_KEY',
] as const;
export type FiscalBreakType = (typeof FISCAL_BREAK_TYPES)[number];

export interface FiscalBreakDto {
  type: FiscalBreakType;
  /** `BL-2026`, or `CLOSINGS` for the closing chain; null for a document check. */
  chain: string | null;
  seq: number | null;
  /** The document or closing concerned (a number, or `DAY 2026-12-20`). */
  ref: string | null;
  expected: string | null;
  stored: string | null;
}

export interface FiscalVerifyResultDto {
  ok: boolean;
  checkedAt: string;
  chains: Array<FiscalChainDto & { ok: boolean }>;
  closings: {
    count: number;
    lastSeq: number;
    unsigned: number;
    ok: boolean;
    last: FiscalClosingDto | null;
  };
  documents: { withoutLine: number; hashMismatches: number; fieldMismatches: number };
  firstBreak: FiscalBreakDto | null;
  /** At most 50, the first break of each chain first. */
  breaks: FiscalBreakDto[];
}

export type FiscalVerifyRunStatus = 'OK' | 'BROKEN' | 'FAILED';

/** One finished verification, as stored (phase 45, F3 fixes). */
export interface FiscalVerifyRunDto {
  id: string;
  startedAt: string;
  finishedAt: string;
  /** Who started it; null for the CLI or when the user no longer exists. */
  startedBy: { id: string; name: string } | null;
  status: FiscalVerifyRunStatus;
  chains: number;
  lines: number;
  closings: number;
  firstBreak: FiscalBreakDto | null;
  /** Set when status is FAILED: the error code of the exception. */
  errorCode: string | null;
  durationMs: number;
  /** The full detail (chains, breaks), null when FAILED. */
  result: FiscalVerifyResultDto | null;
}

/** A verification in progress. */
export interface FiscalVerifyRunningDto {
  startedAt: string;
  /** Server-side time since it started, so the page needs no synchronized clock. */
  elapsedMs: number;
  startedBy: { id: string; name: string } | null;
}

/**
 * `GET` and `POST /fiscal/verify`: the run in progress (if any) and the last stored result.
 * POST starts a run, or answers with the one already running (never an error).
 */
export interface FiscalVerifyStateDto {
  running: FiscalVerifyRunningDto | null;
  last: FiscalVerifyRunDto | null;
}

export const fiscalClosingsQuerySchema = z.object({
  period: z.enum(['DAY', 'MONTH', 'YEAR']).optional(),
  from: isoDay.optional(),
  to: isoDay.optional(),
  cursor: isoDay.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(100),
});
export type FiscalClosingsQuery = z.infer<typeof fiscalClosingsQuerySchema>;
