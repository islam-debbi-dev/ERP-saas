import { z } from 'zod';
import { type LoadRequestStatus, type StockTransferStatus } from '../enums';
import { normalizeDecimal, quantityString, searchText } from './common';
import { type StockWarning } from './stock';

const id = z.uuid();
/** The version of the request the caller read. */
const version = z.number().int().min(1);
const limit = z.coerce.number().int().min(1).max(100).default(50);

/** Refuses a product that appears on two lines. */
const noDuplicateProduct = (lines: { productId: string }[], ctx: z.RefinementCtx) => {
  const seen = new Set<string>();
  lines.forEach((l, i) => {
    if (seen.has(l.productId))
      ctx.addIssue({ code: 'custom', message: 'duplicate_product', path: [i, 'productId'] });
    seen.add(l.productId);
  });
};

// ---------------------------------------------------------------- loading requests (phase 48)

export const loadRequestLineSchema = z.object({
  productId: id,
  unitId: id,
  qty: quantityString({ positive: true }).transform(normalizeDecimal),
});
export type LoadRequestLineInput = z.infer<typeof loadRequestLineSchema>;

/** The truck, its dépôt and the requester are resolved on the server, never sent. */
export const createLoadRequestSchema = z.object({
  note: z.string().trim().max(255).optional(),
  lines: z.array(loadRequestLineSchema).min(1).max(300).superRefine(noDuplicateProduct),
});
export type CreateLoadRequestInput = z.infer<typeof createLoadRequestSchema>;

/** Replaces the note and the lines. */
export const updateLoadRequestSchema = createLoadRequestSchema.extend({ version });
export type UpdateLoadRequestInput = z.infer<typeof updateLoadRequestSchema>;

/** Every requested product once, in the requested unit; 0 = not loaded. */
export const acceptLoadRequestSchema = z.object({
  version,
  lines: z
    .array(
      z.object({
        productId: id,
        qty: quantityString({ positive: false }).transform(normalizeDecimal),
      }),
    )
    .min(1)
    .max(300)
    .superRefine(noDuplicateProduct),
});
export type AcceptLoadRequestInput = z.infer<typeof acceptLoadRequestSchema>;

export const refuseLoadRequestSchema = z.object({
  version,
  /** Optional; an empty reason is valid. */
  reason: z.string().trim().max(255).optional(),
});
export type RefuseLoadRequestInput = z.infer<typeof refuseLoadRequestSchema>;

/** PENDING is oldest first; HANDLED (accepted, refused, cancelled) is newest first. */
export const loadRequestListQuerySchema = z.object({
  status: z.enum(['PENDING', 'HANDLED']).default('PENDING'),
  cursor: id.optional(),
  limit,
});
export type LoadRequestListQuery = z.infer<typeof loadRequestListQuerySchema>;

export const loadRequestProductsQuerySchema = z.object({
  q: searchText().optional(),
  barcode: searchText(64).optional(),
  cursor: id.optional(),
  limit,
});
export type LoadRequestProductsQuery = z.infer<typeof loadRequestProductsQuerySchema>;

/** The chargement made by acceptance; its status says whether it was cancelled since. */
export interface LoadRequestTransferRef {
  id: string;
  number: string | null;
  status: StockTransferStatus;
}

// ---------------------------------------------------------------- requester

export interface LoadRequestMineLineDto {
  productId: string;
  reference: string;
  designation: string;
  unitId: string;
  unitCode: string;
  /** Asked, in the unit. */
  qty: string;
  /** Loaded, in the same unit; null until accepted. */
  loadedQty: string | null;
}

export interface LoadRequestMineItemDto {
  id: string;
  status: LoadRequestStatus;
  version: number;
  note: string | null;
  refuseReason: string | null;
  createdAt: string;
  updatedAt: string;
  decidedAt: string | null;
  cancelledAt: string | null;
  transfer: LoadRequestTransferRef | null;
  lines: LoadRequestMineLineDto[];
}

/** `GET /load-requests/mine`. Without a truck: nulls and an empty list. */
export interface LoadRequestMineDto {
  vehicle: { id: string; name: string; code: string | null } | null;
  warehouse: { id: string; name: string } | null;
  pending: LoadRequestMineItemDto | null;
  /** The last 10 handled, newest first. */
  recent: LoadRequestMineItemDto[];
}

/** A product the requester can ask for. Never a cost, CUMP, margin or value. */
export interface LoadRequestProductDto {
  id: string;
  reference: string;
  designation: string;
  baseUnitCode: string;
  units: {
    unitId: string;
    code: string;
    factorToBase: string;
    barcode: string | null;
    allowsDecimal: boolean;
    isDefaultSale: boolean;
  }[];
  /** In the truck's dépôt, in the base unit. */
  available: string;
}

export interface LoadRequestProductPage {
  items: LoadRequestProductDto[];
  nextCursor: string | null;
}

// ---------------------------------------------------------------- magasinier

export interface LoadRequestSummaryDto {
  id: string;
  status: LoadRequestStatus;
  truck: { id: string; name: string; code: string | null };
  requester: { id: string; fullName: string };
  createdAt: string;
  updatedAt: string;
  version: number;
  lineCount: number;
  decidedAt: string | null;
}

export interface LoadRequestPage {
  items: LoadRequestSummaryDto[];
  nextCursor: string | null;
}

export interface LoadRequestLineDto extends LoadRequestMineLineDto {
  factorToBase: string;
  /** In the dépôt now, in the base unit. */
  available: string;
}

export interface LoadRequestDto extends Omit<LoadRequestSummaryDto, 'lineCount'> {
  warehouse: { id: string; name: string };
  note: string | null;
  refuseReason: string | null;
  cancelledAt: string | null;
  transfer: LoadRequestTransferRef | null;
  lines: LoadRequestLineDto[];
}

export interface LoadRequestCountDto {
  pending: number;
}

export interface LoadRequestResultDto {
  request: LoadRequestDto;
  /** Dépôts left negative (WARN mode), as for a transfer. */
  warnings: StockWarning[];
}
