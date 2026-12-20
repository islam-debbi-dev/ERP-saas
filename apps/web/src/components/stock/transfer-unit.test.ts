import { describe, expect, it } from 'vitest';
import type { ProductDto, ProductUnitDto } from '@erp/shared';
import { entryUnit, transferUnitFor } from './transfer-entry';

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

describe('transferUnitFor', () => {
  it('gives the biggest packaging for a name pick', () => {
    expect(transferUnitFor(product, '')).toBe('carton');
  });
  it('keeps the barcode unit for a scan', () => {
    expect(transferUnitFor(product, '222')).toBe('pack');
  });
  it('never matches a barcode with an empty code', () => {
    const withEmpty = {
      ...product,
      units: product.units.map((u) => (u.unitId === 'piece' ? { ...u, barcode: '' } : u)),
    };
    expect(entryUnit(withEmpty, '', 'piece')).toBe('carton');
  });
});
