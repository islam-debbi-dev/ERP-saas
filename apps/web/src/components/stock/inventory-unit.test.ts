import { describe, expect, it } from 'vitest';
import type { ProductDto, ProductUnitDto } from '@erp/shared';
import { inventoryEntryFor } from './inventory-count';

function unit(id: string, factor: string, extra: Partial<ProductUnitDto> = {}): ProductUnitDto {
  return {
    id: `pu-${id}`,
    unitId: id,
    unitCode: id,
    unitName: null,
    allowsDecimal: false,
    factorToBase: factor,
    barcode: null,
    isDefaultSale: false,
    isDefaultPurchase: false,
    ...extra,
  };
}

const product = {
  id: 'p1',
  baseUnitId: 'piece',
  units: [
    unit('piece', '1', { barcode: '111' }),
    unit('pack', '6', { barcode: '222', isDefaultSale: true }),
    unit('carton', '24', { isDefaultPurchase: true }),
  ],
} as unknown as ProductDto;

describe('inventoryEntryFor', () => {
  it('counts a name pick in the base unit with an empty quantity', () => {
    expect(inventoryEntryFor(product, '')).toMatchObject({ unitId: 'piece', qty: '' });
  });
  it('shows the existing count in the scanned unit', () => {
    // 60 base pieces = 10 packs.
    expect(inventoryEntryFor(product, '222', '60')).toMatchObject({ unitId: 'pack', qty: '10' });
  });
  it('shows the existing count in the base unit for a name pick', () => {
    expect(inventoryEntryFor(product, '', '60')).toMatchObject({ unitId: 'piece', qty: '60' });
  });
});
