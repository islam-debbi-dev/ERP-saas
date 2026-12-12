import ExcelJS from 'exceljs';
import { formatKey, readSvp, routeOfLabel } from '../prisma/seed-svp/read-svp';

/** Two products, one route, two days, one broken cell, one formula with a cached value. */
function tinyWorkbook(): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Ventes');
  const cells: Record<string, ExcelJS.CellValue> = {
    A1: 'Canal : Détail mixte 01',
    E1: 'SODA',
    H1: 'Total vente en caisse',
    J1: 'Total vente en CA',
    B2: 'Vendeur : Seller One',
    E2: 'PET',
    B3: 'Aide vendeur :',
    E3: '200CL',
    B4: 'Date',
    C4: 'Journée',
    E4: 'Selecto',
    F4: 'H.Blanche',
    I4: 'Soda',
    B5: new Date('2019-10-01T00:00:00Z'),
    D5: 1,
    E5: 2,
    F5: 3,
    H5: { formula: 'E5+F5', result: 5 },
    I5: 3050,
    J5: 3050,
    B6: new Date('2019-10-02T00:00:00Z'),
    D6: { formula: 'X1', result: { error: '#REF!' } },
    B7: 'Total ventes par parfums par format',
    D7: 1,
    H7: 5,
    J7: 3050,
    H9: 5,
    J9: 3050,
  };
  for (const [address, value] of Object.entries(cells)) ws.getCell(address).value = value;
  return wb;
}

describe('readSvp', () => {
  const data = readSvp(tinyWorkbook());

  it('reads the products from the header rows', () => {
    expect(data.products.map((p) => [p.column, p.key, p.parfum])).toEqual([
      ['E', 'SODA_PET_2L', 'Selecto'],
      ['F', 'SODA_PET_2L', 'H.Blanche'],
    ]);
  });

  it('reads the route and its days, with the cached value of a formula', () => {
    const route = data.routes[0]!;
    expect([route.code, route.canal, route.vendeur, route.aide]).toEqual([
      'D-M 01',
      'DETAIL',
      'Seller One',
      null,
    ]);
    expect(route.days[0]).toEqual({
      date: '2019-10-01',
      worked: true,
      caisses: { E: 2, F: 3 },
      ca: { SODA: '3050' },
      totalCaisses: 5,
      totalCa: '3050',
    });
    expect(route.days[1]).toMatchObject({ date: '2019-10-02', worked: false, totalCaisses: 0 });
    expect(data.wilayaTotal).toEqual({ caisses: 5, ca: '3050' });
  });

  it('lists a broken cell as missing', () => {
    expect(data.issues).toContainEqual({ sheet: 'Ventes', cell: 'D6', kind: 'REF' });
  });
});

describe('svp labels', () => {
  it('maps canal labels to route codes', () => {
    expect(routeOfLabel('Canal : Demi-gros 02')).toEqual({ code: 'DG 02', canal: 'DEMI_GROS' });
    expect(routeOfLabel("Canal : Exclusif O'ju")).toEqual({ code: 'EXC 01', canal: 'EXCLUSIF' });
    expect(routeOfLabel('GROS')).toEqual({ code: 'GROS 01', canal: 'GROS' });
    expect(routeOfLabel('Seller One')).toBeNull();
  });

  it('gives one key for the spellings of a format', () => {
    expect(formatKey('JUS', 'VERRE', '1L')).toBe('OJU_VERRE_1L');
    expect(formatKey('EAU', 'PET', '150CL')).toBe('ALMA_PET_1_5L');
    expect(formatKey('CANETTE', null, '33CL')).toBe('CANETTE_33CL');
    expect(formatKey('SODA', 'CANNET', '25CL')).toBe('LIMON_25CL');
  });
});
