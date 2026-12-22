import { z } from 'zod';
import {
  type PaymentStatus,
  PAYMENT_MODES,
  ReturnDisposition,
  type SaleStatus,
  SaleType,
} from '../enums';
import { amountString, normalizeDecimal, percentString, quantityString } from './common';
import { type GeoCheckResultDto, geoInputSchema } from './geo';
import { offlineSaleInputSchema } from './offline';

const id = z.uuid();
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .default(null);
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'invalid_date');
const paymentMode = z.enum(PAYMENT_MODES);

export const saleLineInputSchema = z.object({
  productId: id,
  unitId: id,
  qty: quantityString({ positive: true }).transform(normalizeDecimal),
  /** Price HT of one `unitId`. Omitted = the price of the client's level. */
  unitPriceHt: amountString.transform(normalizeDecimal).optional(),
  /** Remise in percent. Any discount counts as a price override. */
  discountPct: percentString(2).transform(normalizeDecimal).default('0'),
  /**
   * Free units (UG) of this line's promotion, in the promotion's free unit (phase 20).
   * Omitted = what the promotion gives; another value needs PROMO_OVERRIDE.
   */
  freeQty: quantityString({ positive: false }).transform(normalizeDecimal).optional(),
});
export type SaleLineInput = z.infer<typeof saleLineInputSchema>;

/** Packaging the client brings back with a sale, entered on the sale screen. */
export const packagingReturnedSchema = z
  .array(z.object({ packagingTypeId: id, qty: z.number().int().min(1).max(100_000) }))
  .max(20)
  .refine((l) => new Set(l.map((p) => p.packagingTypeId)).size === l.length, 'duplicate')
  .default([]);
export type PackagingReturnedInput = z.infer<typeof packagingReturnedSchema>;

/**
 * Why the document is dated yesterday (phase 45, F2). Optional everywhere: checked at
 * validation only (3 to 255 characters, mandatory when the date is yesterday). On a draft
 * it is stored with it; at validation it wins over the draft's value.
 */
const backdateReason = optionalText(255).optional();

const saleFields = {
  type: z.enum([SaleType.BL, SaleType.FACTURE]).default(SaleType.BL),
  /** null = client comptoir (cash sale, nothing on credit). */
  clientId: id.nullable().default(null),
  /** Any day on a draft; the day rule (today, or yesterday with a reason) applies at validation. */
  documentDate: dateString,
  backdateReason,
  note: optionalText(255),
  lines: z.array(saleLineInputSchema).max(300),
  /**
   * Who made the sale (phase 14). Office roles pick it; a SELLER's sales are always his.
   * Omitted = the creator if he is a SELLER, else none (unchanged on update).
   */
  sellerId: id.nullable().optional(),
  /**
   * The dépôt the goods leave from (phase 15, WAREHOUSES). Omitted = unchanged (none on
   * create); null = decided at validation: the seller's truck if he has one, else MAIN.
   */
  warehouseId: id.nullable().optional(),
};

export const createSaleSchema = z.object(saleFields);
export type CreateSaleInput = z.infer<typeof createSaleSchema>;

export const updateSaleSchema = z.object({ ...saleFields, version: z.number().int().min(1) });
export type UpdateSaleInput = z.infer<typeof updateSaleSchema>;

const paymentFields = {
  /** What the client hands over now. Above TTC, the difference is change given back. */
  paidAmount: amountString.transform(normalizeDecimal).default('0'),
  paymentMode: paymentMode.default('ESPECES'),
  /** Validate over the plafond in BLOCK mode (managers only). */
  forceCredit: z.boolean().default(false),
  /** Device position at validation (phase 17, GEO_CHECK); ignored when the module is off. */
  geo: geoInputSchema.optional(),
  /** Empties the client brings back, posted at validation (phase 20, PACKAGING). */
  packagingReturned: packagingReturnedSchema,
};

export const validateSaleSchema = z.object({ ...paymentFields, backdateReason });
export type ValidateSaleInput = z.infer<typeof validateSaleSchema>;

export const quickSaleSchema = z
  .object({
    ...saleFields,
    /** Omitted = today in Algiers (server clock). */
    documentDate: dateString.optional(),
    lines: saleFields.lines.min(1),
    ...paymentFields,
    /** Recorded on a phone first (phase 47); the document date then follows `capturedAt`. */
    offline: offlineSaleInputSchema.optional(),
  })
  .refine((s) => !s.offline || s.type === SaleType.BL, {
    message: 'offline_bl_only',
    path: ['type'],
  });
export type QuickSaleInput = z.infer<typeof quickSaleSchema>;

export const cancelSaleSchema = z.object({ reason: z.string().trim().min(3).max(255) });
export type CancelSaleInput = z.infer<typeof cancelSaleSchema>;

export const saleReturnSchema = z.object({
  /** Where the goods come back to; omitted = the dépôt the sale left from. */
  warehouseId: id.optional(),
  disposition: z.enum([ReturnDisposition.RESTOCK, ReturnDisposition.DAMAGED]),
  reason: z.string().trim().min(3).max(255),
  lines: z
    .array(
      z.object({
        saleLineId: id,
        qty: quantityString({ positive: true }).transform(normalizeDecimal),
      }),
    )
    .min(1)
    .max(300),
});
export type SaleReturnInput = z.infer<typeof saleReturnSchema>;

export const invoiceFromBlsSchema = z.object({
  saleIds: z
    .array(id)
    .min(1)
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length, 'duplicate'),
  documentDate: dateString,
  backdateReason,
});
export type InvoiceFromBlsInput = z.infer<typeof invoiceFromBlsSchema>;

export const saleListQuerySchema = z.object({
  type: z.enum([SaleType.BL, SaleType.FACTURE]).optional(),
  status: z.enum(['DRAFT', 'VALIDATED', 'CANCELLED']).optional(),
  clientId: id.optional(),
  sellerId: id.optional(),
  /** Only the sales of this user's team (himself and his subtree), as on the dashboard (phase 33). */
  teamOf: id.optional(),
  /** Only documents with a line of this brand (phase 33, the dashboard's brand filter). */
  brandId: id.optional(),
  /** Only this dépôt (phase 24); one outside the user's reach gives nothing. */
  warehouseId: id.optional(),
  /** Only BLs not yet grouped in a facture. */
  notInvoiced: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  from: dateString.optional(),
  to: dateString.optional(),
  /**
   * Validated between these Algiers days (phase 37): what the statistics count, where
   * `from` / `to` compare the document date.
   */
  validatedFrom: dateString.optional(),
  validatedTo: dateString.optional(),
  /** Only the sales to clients of this segment (phase 37). */
  segmentId: id.optional(),
  /**
   * Only this dépôt as the figures count it (phase 37): with its trucks, and the documents
   * without a dépôt when it is the dépôt principal. `warehouseId` is the dépôt alone.
   */
  depotId: id.optional(),
  /**
   * `true` adds `summary` to the first page: the documents that count in the figures
   * (validated, a facture grouping BLs left out) and their total, net of the avoirs.
   */
  summary: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  cursor: id.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type SaleListQuery = z.infer<typeof saleListQuerySchema>;

export const pricePreviewQuerySchema = z.object({
  clientId: id.optional(),
  productUnitId: id,
});
export type PricePreviewQuery = z.infer<typeof pricePreviewQuerySchema>;

// ---------------------------------------------------------------- responses

export interface SaleLineDto {
  id: string;
  position: number;
  productId: string;
  unitId: string;
  designation: string;
  unitCode: string;
  unitName: string | null;
  factorToBase: string;
  qty: string;
  qtyBase: string;
  /** Price of the client's level when the line was entered (null = none defined). */
  listPriceHt: string | null;
  unitPriceHt: string;
  discountPct: string;
  tvaRate: string;
  lineHt: string;
  /** Already brought back by the client, in base unit. */
  returnedQtyBase: string;
  /** A free line (UG), priced 0, that follows the paid line at `freeOfPosition` (phase 20). */
  isFree: boolean;
  /** The promotion that gave the free units or the remise, as named at the sale. */
  promotion: { id: string; name: string } | null;
  freeOfPosition: number | null;
}

/** Packaging counted with a sale (phase 20): given with the goods and brought back. */
export interface SalePackagingDto {
  packagingTypeId: string;
  name: string;
  given: number;
  returned: number;
}

/** The ANN document of a cancelled sale or versement. */
export interface CancellationRefDto {
  id: string;
  number: string;
}

export interface SaleReturnDto {
  id: string;
  number: string;
  disposition: ReturnDisposition;
  reason: string;
  totalHt: string;
  totalTva: string;
  totalTtc: string;
  createdAt: string;
  /** The release that created it; null before phase 45. */
  softwareVersion: string | null;
  /** Hash of its fiscal journal line (64 hex); null on an avoir with no journal line. */
  fiscalHash: string | null;
  lines: {
    saleLineId: string;
    qty: string;
    qtyBase: string;
    unitPriceHt: string;
    discountPct: string;
    tvaRate: string;
    lineHt: string;
  }[];
}

export interface SalePaymentDto {
  id: string;
  number: string;
  amount: string;
  mode: string;
  status: PaymentStatus;
  receivedAt: string;
}

export interface SaleClientDto {
  id: string;
  code: string;
  name: string;
}

/** Client name, address and legal IDs frozen at validation (what documents print). */
export interface SaleClientSnapshot {
  code: string;
  name: string;
  type?: string;
  phone: string | null;
  address: string | null;
  wilaya: string | null;
  commune: string | null;
  rc: string | null;
  nif: string | null;
  nis: string | null;
  ai: string | null;
}

export interface SaleDto {
  id: string;
  type: SaleType;
  number: string | null;
  status: SaleStatus;
  client: SaleClientDto | null;
  clientSnapshot: SaleClientSnapshot | null;
  documentDate: string;
  /** Why the document is dated yesterday (phase 45, F2); null when dated the validation day. */
  backdateReason: string | null;
  /** The release that validated it; null on a draft and on sales before phase 45. */
  softwareVersion: string | null;
  /** Hash of its fiscal journal line (64 hex; the print shows the first 8); null on a draft. */
  fiscalHash: string | null;
  /** The ANN document that cancelled it (phase 45, F3); null when not cancelled. */
  cancellation: CancellationRefDto | null;
  note: string | null;
  priceLevelId: string | null;
  assujettiTva: boolean;
  totalHt: string;
  totalTva: string;
  totalTtc: string;
  tvaByRate: { rate: string; baseHt: string; tva: string }[];
  timbre: string;
  paidAmount: string;
  paymentMode: string | null;
  /** The facture this BL was grouped in. */
  invoice: { id: string; number: string | null } | null;
  /** BLs grouped in this facture. */
  sourceBls: { id: string; number: string | null }[];
  creditOverride: boolean;
  cancelReason: string | null;
  version: number;
  /** The stored seller (phase 14); null on older sales and when none was picked. */
  sellerId: string | null;
  /** Who the sale counts for: the seller, else its creator. */
  seller: { id: string; fullName: string } | null;
  /** The dépôt it left from (validated) or the one chosen so far (draft). */
  warehouse: { id: string; name: string } | null;
  createdAt: string;
  validatedAt: string | null;
  cancelledAt: string | null;
  lines: SaleLineDto[];
  returns: SaleReturnDto[];
  /** Empty when the module is off or nothing was counted. */
  packaging: SalePackagingDto[];
  payments: SalePaymentDto[];
}

export interface SaleSummaryDto {
  id: string;
  type: SaleType;
  number: string | null;
  status: SaleStatus;
  client: SaleClientDto | null;
  documentDate: string;
  totalTtc: string;
  paidAmount: string;
  invoice: { id: string; number: string | null } | null;
  seller: { id: string; fullName: string } | null;
  lineCount: number;
}

/** The figures behind a filtered sales list, with the statistics' own definitions. */
export interface SaleListSummary {
  /** Validated documents that count (a facture grouping BLs does not). */
  count: number;
  totalTtc: string;
  /** Avoirs made on them in the `validatedFrom`–`validatedTo` days (0 without them). */
  returnsTtc: string;
  /** totalTtc − returnsTtc: the CA TTC of the statistics for the same filters. */
  netTtc: string;
}

export interface SalePage {
  items: SaleSummaryDto[];
  nextCursor: string | null;
  /** Only when asked with `summary=true`. */
  summary?: SaleListSummary;
}

export type SaleWarning =
  | {
      kind: 'NEGATIVE_STOCK';
      productId: string;
      available: string;
      after: string;
      warehouseId?: string;
    }
  | { kind: 'CREDIT_LIMIT'; balance: string; limit: string; projected: string; forced: boolean }
  /** More packaging brought back than the client had on record (phase 20). */
  | { kind: 'PACKAGING_NEGATIVE'; packagingTypeId: string; balance: number };

export interface SaleResultDto {
  sale: SaleDto;
  warnings: SaleWarning[];
  /** Change given back: what was handed over above the TTC. */
  change: string;
  /** The position check of this validation (phase 17); absent when not checked. */
  geoCheck?: GeoCheckResultDto | null;
}

export interface PricePreviewDto {
  productUnitId: string;
  priceLevelId: string | null;
  /** null when no price is set for this unit at this level. */
  priceHt: string | null;
}
