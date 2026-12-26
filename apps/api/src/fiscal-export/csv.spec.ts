import { CSV_BOM, csvCell, type CsvColumn, csvHeader, csvLine } from './csv';
import { CLOSINGS_FILE } from './fiscal-export-content';

const COLUMNS: CsvColumn[] = [
  { name: 'nom', kind: 'text' },
  { name: 'montant', kind: 'amount' },
];

describe('export CSV', () => {
  it('starts with the BOM and ends each line with CRLF, fields split by ;', () => {
    expect(CSV_BOM).toBe('\uFEFF');
    expect(Buffer.from(CSV_BOM, 'utf8')).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    expect(csvHeader(COLUMNS)).toBe('nom;montant\r\n');
    expect(csvLine(COLUMNS, { nom: 'Ali', montant: '1234.50' })).toBe('Ali;1234.50\r\n');
    expect(csvLine(COLUMNS, { nom: null, montant: null })).toBe(';\r\n');
  });

  it('quotes the separator, the quote and line breaks (RFC 4180)', () => {
    expect(csvCell('a;b', 'text')).toBe('"a;b"');
    expect(csvCell('dit "le grand"', 'text')).toBe('"dit ""le grand"""');
    expect(csvCell('ligne 1\r\nligne 2', 'text')).toBe('"ligne 1\r\nligne 2"');
    expect(csvCell('a,b', 'text')).toBe('a,b');
  });

  it('prefixes a text cell a spreadsheet would run as a formula', () => {
    for (const start of ['=', '+', '-', '@', '\t']) {
      expect(csvCell(`${start}1+1`, 'text')).toBe(`'${start}1+1`);
    }
    expect(csvCell('\rx', 'text')).toBe(`"'\rx"`);
    expect(csvCell('=A1;B1', 'text')).toBe(`"'=A1;B1"`);
  });

  it('never touches a number, so a negative amount stays a number', () => {
    expect(csvCell('-1234.50', 'amount')).toBe('-1234.50');
    expect(csvCell('-2.000', 'quantity')).toBe('-2.000');
    expect(csvCell('-3', 'integer')).toBe('-3');
  });

  it('writes a signature that starts with + as it is', () => {
    const { kind } = CLOSINGS_FILE.columns.find((c) => c.name === 'signature')!;
    expect(csvCell('+Ab/9w==', kind)).toBe('+Ab/9w==');
  });

  it('fails on a column the row does not have', () => {
    expect(() => csvLine(COLUMNS, { nom: 'x' })).toThrow('montant');
  });
});
