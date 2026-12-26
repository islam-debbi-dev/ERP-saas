/**
 * CSV as Excel and LibreOffice open it here: UTF-8 with a BOM, `;`, CRLF, RFC 4180 quoting.
 * Generic on purpose (knows nothing fiscal): every value is already text, as Postgres wrote it.
 */

export type CsvKind =
  'text' | 'amount' | 'quantity' | 'date' | 'timestamp' | 'integer' | 'boolean' | 'hash';

export interface CsvColumn {
  name: string;
  kind: CsvKind;
}

export type CsvRow = Record<string, string | null | undefined>;

export const CSV_BOM = '\uFEFF';

/** A spreadsheet reads a cell that starts so as a formula. */
const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[;"\r\n]/;

/** Only a `text` cell is protected: a negative amount must stay a number. */
export function csvCell(value: string | null, kind: CsvKind): string {
  if (value === null) return '';
  const safe = kind === 'text' && FORMULA_START.test(value) ? `'${value}` : value;
  return NEEDS_QUOTES.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function csvHeader(columns: readonly CsvColumn[]): string {
  return `${columns.map((c) => csvCell(c.name, 'text')).join(';')}\r\n`;
}

/** Throws when a column is missing from the row: a silent empty cell would look like data. */
export function csvLine(columns: readonly CsvColumn[], row: CsvRow): string {
  const cells = columns.map((c) => {
    const value = row[c.name];
    if (value === undefined) throw new Error(`CSV column ${c.name} is missing from the row`);
    return csvCell(value, c.kind);
  });
  return `${cells.join(';')}\r\n`;
}
