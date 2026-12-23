import { z } from 'zod';
import { amountString, normalizeDecimal, percentString, quantityString } from './common';

/**
 * Operations recorded on a phone, sent when the network is back (phase 47). The optional
 * `offline` field names the operation; the header OFFLINE_ISSUED_HEADER says its bon was
 * already given to the client, so the server must accept what really happened.
 */

/** A header, so the body (and its idempotency hash) stays the same from try to try. */
export const OFFLINE_ISSUED_HEADER = 'X-Offline-Issued';

export const OfflineKind = {
  SALE: 'SALE',
  PAYMENT: 'PAYMENT',
  VISIT: 'VISIT',
  ORDER: 'ORDER',
  DELIVERY: 'DELIVERY',
} as const;
export type OfflineKind = (typeof OfflineKind)[keyof typeof OfflineKind];

/** What a person has to look at on an accepted operation. */
export const OfflineFlag = {
  STOCK: 'STOCK',
  CREDIT: 'CREDIT',
  PRICE: 'PRICE',
  DISCOUNT: 'DISCOUNT',
  GEO: 'GEO',
  ARCHIVED: 'ARCHIVED',
  LATE: 'LATE',
  CLOCK: 'CLOCK',
} as const;
export type OfflineFlag = (typeof OfflineFlag)[keyof typeof OfflineFlag];

/** A device clock further ahead than this is wrong: the server's time is used. */
export const OFFLINE_CLOCK_AHEAD_MS = 5 * 60 * 1000;

const REF = /^HL-[A-Z0-9]{4}-(\d{6})$/;

/** `HL-A7K2-000015`: 4 characters of the device, then its operation number. */
export function offlineRef(prefix: string, seq: number): string {
  return `HL-${prefix}-${String(seq).padStart(6, '0')}`;
}

const identity = {
  /** One per installation and user: its `seq` only grows. */
  deviceId: z.uuid(),
  seq: z.number().int().min(1).max(999_999),
  ref: z.string().regex(REF, 'invalid_ref'),
  /** When it happened, corrected by the phone with the server's clock. */
  capturedAt: z.iso.datetime({ offset: true }),
};

const refMatchesSeq = (v: { ref: string; seq: number }) => Number(REF.exec(v.ref)?.[1]) === v.seq;
const refIssue = { message: 'ref_seq_mismatch', path: ['ref'] };

export const offlineInputSchema = z.object(identity).refine(refMatchesSeq, refIssue);
export type OfflineInput = z.infer<typeof offlineInputSchema>;

/** One printed line of the bon provisoire, free units included, as the client has it. */
export const offlineSaleLineSchema = z
  .object({
    productId: z.uuid(),
    unitId: z.uuid(),
    qty: quantityString({ positive: true }).transform(normalizeDecimal),
    factorToBase: quantityString({ positive: true }).transform(normalizeDecimal),
    unitPriceHt: amountString.transform(normalizeDecimal),
    discountPct: percentString(2).transform(normalizeDecimal).default('0'),
    tvaRate: percentString(2).transform(normalizeDecimal),
    isFree: z.boolean().default(false),
    promotionId: z.uuid().nullable().default(null),
    promotionName: z.string().trim().max(120).nullable().default(null),
    /** Position (from 1) of the paid line these free units go with. */
    freeOfPosition: z.number().int().min(1).nullable().default(null),
  })
  .refine((l) => !l.isFree || (Number(l.unitPriceHt) === 0 && l.freeOfPosition !== null), {
    message: 'invalid_free_line',
    path: ['isFree'],
  });
export type OfflineSaleLine = z.infer<typeof offlineSaleLineSchema>;

export const offlineSaleInputSchema = z
  .object({
    ...identity,
    /** TTC printed on the bon; refused when it is not the total of `lines`. */
    expectedTtc: amountString.transform(normalizeDecimal),
    assujettiTva: z.boolean(),
    lines: z.array(offlineSaleLineSchema).min(1).max(600),
  })
  .refine(refMatchesSeq, refIssue);
export type OfflineSaleInput = z.infer<typeof offlineSaleInputSchema>;

const MAX_REJECTED_BODY = 100_000;

/** An operation the server refused, reported with its contents. It creates no document. */
export const offlineRejectedSchema = z
  .object({
    ...identity,
    kind: z.enum(OfflineKind),
    /** The refusal as the phone received it. */
    code: z.string().trim().min(1).max(60),
    message: z.string().trim().max(500).default(''),
    body: z
      .record(z.string(), z.unknown())
      .refine((b) => JSON.stringify(b).length <= MAX_REJECTED_BODY, 'too_large'),
  })
  .refine(refMatchesSeq, refIssue);
export type OfflineRejectedInput = z.infer<typeof offlineRejectedSchema>;

export const offlineListQuerySchema = z.object({
  /** `true`: only what a person must check. */
  toCheck: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  userId: z.uuid().optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type OfflineListQuery = z.infer<typeof offlineListQuerySchema>;

interface OfflineRow {
  id: string;
  ref: string;
  kind: OfflineKind;
  user: { id: string; fullName: string };
  capturedAt: string;
  receivedAt: string;
}

export interface OfflineOperationDto extends OfflineRow {
  refType: string;
  refId: string;
  /** Number of the BL or versement; null for a visit. */
  refNumber: string | null;
  flags: OfflineFlag[];
  expectedTtc: string | null;
}

export interface OfflineRejectionDto extends OfflineRow {
  code: string;
  message: string;
  body: unknown;
}

/** A hole in a device's numbers: made on the phone, never received. */
export interface OfflineMissingDto {
  ref: string;
  deviceId: string;
  user: { id: string; fullName: string };
}

export interface OfflineOperationPage {
  items: OfflineOperationDto[];
  nextCursor: string | null;
  /** First page only: refusals whose operation has still not been recorded. */
  rejected: OfflineRejectionDto[];
  /** First page only. */
  missing: OfflineMissingDto[];
}
