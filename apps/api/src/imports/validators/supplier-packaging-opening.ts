import { type ImportFieldDef, type ImportMapping, type SupplierDto } from '@erp/shared';
import type { ImportTable } from '../file-reader';
import type { ValidatedRow } from './products';
import { DuplicateTracker, RowReader } from './row-reader';

export interface SupplierPackagingOpeningLookups {
  /** By code, archived included. */
  suppliers: Map<string, SupplierDto>;
  /** Live packaging types by lower-cased name. */
  types: Map<string, { id: string; name: string }>;
  /** `supplierId:packagingTypeId` pairs that already have an opening count. */
  withOpening: Set<string>;
}

export interface SupplierPackagingOpeningPlan {
  supplierId: string;
  packagingTypeId: string;
  qty: number;
}

/**
 * Supplier packaging we already hold (phase 49): one opening count per supplier and
 * packaging. Refused when that pair already has one, so the same file never doubles it.
 */
export function validateSupplierPackagingOpening(
  table: ImportTable,
  mapping: ImportMapping,
  fields: ImportFieldDef[],
  lookups: SupplierPackagingOpeningLookups,
): ValidatedRow<SupplierPackagingOpeningPlan>[] {
  const pairs = new DuplicateTracker();
  return table.rows.map(({ rowNumber, cells }) => {
    const row = new RowReader(rowNumber, cells, mapping, fields);
    const code = row.requiredText('supplierCode', 30);
    const supplier = code ? lookups.suppliers.get(code) : undefined;
    if (code && !supplier) row.error('supplierCode', 'supplier_not_found');
    else if (supplier?.archivedAt) row.error('supplierCode', 'supplier_archived');

    const name = row.requiredText('packaging', 80);
    const type = name ? lookups.types.get(name.toLowerCase()) : undefined;
    if (name && !type) row.error('packaging', 'packaging_not_found', { value: name });

    if (supplier && type) {
      pairs.check(row, 'packaging', `${supplier.id}:${type.id}`);
      if (lookups.withOpening.has(`${supplier.id}:${type.id}`)) {
        row.error('packaging', 'opening_already_set');
      }
    }

    const quantity = row.number('quantity', { decimals: 0, positive: true, max: '100000' });
    if (quantity === '') row.error('quantity', 'required');

    if (row.errors.length > 0 || !supplier || !type || !quantity) return { row, plan: null };
    return {
      row,
      plan: { supplierId: supplier.id, packagingTypeId: type.id, qty: Number(quantity) },
    };
  });
}
