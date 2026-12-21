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
  it('counts a name pick in the biggest packaging (carton) with an empty quantity', () => {
    expect(inventoryEntryFor(product, '')).toMatchObject({ unitId: 'carton', qty: '' });
  });
  it('keeps the scanned unit', () => {
    expect(inventoryEntryFor(product, '111')).toMatchObject({ unitId: 'piece', qty: '' });
    expect(inventoryEntryFor(product, '222', '60')).toMatchObject({ unitId: 'pack', qty: '10' });
  });
  it('shows an existing whole count in the carton', () => {
    expect(inventoryEntryFor(product, '', '48')).toMatchObject({ unitId: 'carton', qty: '2' });
  });
  it('falls back to the base unit when the count is not a whole carton', () => {
    expect(inventoryEntryFor(product, '', '60')).toMatchObject({ unitId: 'piece', qty: '60' });
  });
  it('uses the base unit for a product with no other packaging', () => {
    const single = { id: 'p2', baseUnitId: 'piece', units: [unit('piece', '1')] } as unknown as ProductDto;
    expect(inventoryEntryFor(single, '')).toMatchObject({ unitId: 'piece' });
  });
});
