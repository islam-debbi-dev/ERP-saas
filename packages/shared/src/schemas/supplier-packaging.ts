import { z } from 'zod';
import { SupplierPackagingEntryType } from '../packaging';

const id = z.uuid();

/** Packaging typed by hand on a bon de réception: whole counts, one row per type. */
export const purchasePackagingSchema = z
  .array(z.object({ packagingTypeId: id, qty: z.number().int().min(1).max(100_000) }))
  .max(20)
  .refine((l) => new Set(l.map((p) => p.packagingTypeId)).size === l.length, 'duplicate');
export type PurchasePackagingInput = z.infer<typeof purchasePackagingSchema>;

export interface PurchasePackagingDto {
  packagingTypeId: string;
  name: string;
  qty: number;
}

/** Manual movement with a supplier: given back, a correction, or the opening count. */
export const supplierPackagingMovementSchema = z
  .object({
    supplierId: id,
    packagingTypeId: id,
    type: z.enum([
      SupplierPackagingEntryType.RETURN,
      SupplierPackagingEntryType.ADJUST,
      SupplierPackagingEntryType.OPENING,
    ]),
    /** RETURN and OPENING: a count (> 0). ADJUST: signed, + we hold more. */
    qty: z.number().int().min(-100_000).max(100_000),
    note: z
      .string()
      .trim()
      .max(255)
      .transform((v) => (v === '' ? null : v))
      .nullable()
      .default(null),
  })
  .superRefine((m, ctx) => {
    if (m.qty === 0 || (m.type !== SupplierPackagingEntryType.ADJUST && m.qty < 0)) {
      ctx.addIssue({ code: 'custom', message: 'invalid_quantity', path: ['qty'] });
    }
    if (m.type === SupplierPackagingEntryType.ADJUST && !m.note) {
      ctx.addIssue({ code: 'custom', message: 'required', path: ['note'] });
    }
  });
export type SupplierPackagingMovementInput = z.infer<typeof supplierPackagingMovementSchema>;

export const supplierPackagingQuerySchema = z.object({
  cursor: z
    .string()
    .regex(/^\d{1,18}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type SupplierPackagingQuery = z.infer<typeof supplierPackagingQuerySchema>;

export interface SupplierPackagingBalanceDto {
  packagingTypeId: string;
  name: string;
  balance: number;
  hasOpening: boolean;
  /** Shown only: no money is ever posted for supplier packaging. */
  depositValue: string | null;
  /** balance x depositValue; null without a deposit value. */
  indicativeValue: string | null;
  archived: boolean;
}

export interface SupplierPackagingEntryDto {
  id: string;
  /** Cursor for the next page. */
  seq: string;
  packagingTypeId: string;
  packagingName: string;
  type: SupplierPackagingEntryType;
  qty: number;
  /** Count of this packaging after the entry. */
  balanceAfter: number;
  label: string;
  note: string | null;
  refType: string | null;
  refId: string | null;
  createdAt: string;
}

export interface SupplierPackagingDto {
  supplierId: string;
  balances: SupplierPackagingBalanceDto[];
  /** Sum of the indicative values. */
  indicativeTotal: string;
  /** Newest first. */
  entries: SupplierPackagingEntryDto[];
  nextCursor: string | null;
}

export interface SupplierPackagingMovementResultDto {
  entry: SupplierPackagingEntryDto;
  balance: number;
  /** The count is negative: more given back than recorded (opening may be missing). */
  negative: boolean;
}
