import { describe, expect, it } from 'vitest';
import type { ProductDto, ProductUnitDto } from '@erp/shared';
import { purchaseUnitFor } from './purchase-editor';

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

describe('purchaseUnitFor', () => {
  it('gives the default purchase unit for a name or reference pick', () => {
    expect(purchaseUnitFor(product, '')).toBe('carton');
  });
  it('gives the barcode unit for a scan', () => {
    expect(purchaseUnitFor(product, '222')).toBe('pack');
  });
});
