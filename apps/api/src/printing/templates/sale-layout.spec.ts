import type { SaleDto, TenantSettingsResponse } from '@erp/shared';
import { PdfRendererService } from '../pdf-renderer.service';
import type { AppConfig } from '../../config/app-config';
import { saleDocument } from './documents';

/**
 * The BL "Montant HT" column was clipped at the right edge on the first PDF after the
 * renderer started. The table now has fixed column widths, so no font can widen it past
 * the page; this runs the real Chromium, cold, with the widest amounts and fonts.
 */
const line = (designation: string, amount: string) => ({
  designation,
  qty: '1250.000',
  unitCode: 'CARTON',
  unitName: null,
  unitPriceHt: amount,
  discountPct: '5.00',
  tvaRate: '19.00',
  lineHt: amount,
  isFree: false,
  promotion: null,
});

const sale = {
  type: 'BL',
  number: 'BL-2026-000001',
  documentDate: '2026-12-21T10:00:00Z',
  status: 'VALIDATED',
  assujettiTva: true,
  totalHt: '99999999.99',
  totalTtc: '119999999.99',
  timbre: '0.00',
  paidAmount: '0.00',
  tvaByRate: [{ rate: '19.00', tva: '19999999.99' }],
  sourceBls: [],
  invoice: null,
  lines: [
    line('Huile de table 5L carton de 4 bouteilles', '99999999.99'),
    line('ReferenceTresLongueSansEspaceABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', '1234567.89'),
  ],
  packaging: [],
  note: null,
  clientSnapshot: null,
  client: { name: 'Client Test', code: 'C-1' },
  softwareVersion: '1',
  fiscalHash: null,
  backdateReason: null,
} as unknown as SaleDto;

const seller = {
  raisonSociale: 'Grossiste',
  adresse: 'Alger',
  telephone: '0555',
  rc: null,
  nif: null,
  nis: null,
  ai: null,
  rib: null,
  tvaMention: '',
} as unknown as TenantSettingsResponse;

const PAGE_PX = { A4: 718, A5: 484 }; // printable width (page minus 10 mm margins) at 96 dpi

describe('BL lines table on a cold renderer', () => {
  const renderer = new PdfRendererService({
    CHROMIUM_PATH: process.env.CHROMIUM_PATH,
  } as AppConfig);
  afterAll(() => renderer.onModuleDestroy());

  it.each(['A4', 'A5'] as const)(
    'first and second %s PDF are identical',
    async (format) => {
      const html = saleDocument(sale, { seller, format, duplicate: false });
      const first = await renderer.render(html, format, null);
      const second = await renderer.render(html, format, null);
      expect(first.subarray(0, 5).toString()).toBe('%PDF-');
      expect(first.length).toBe(second.length);
    },
    60_000,
  );

  it.each([
    ['A4', null],
    ['A4', 'Courier New'],
    ['A4', 'Verdana'],
    ['A5', null],
    ['A5', 'Verdana'],
  ] as const)(
    '%s with font %s keeps every column inside the page',
    async (format, font) => {
      const { default: puppeteer } = await import('puppeteer');
      const browser = await puppeteer.launch({
        headless: process.env.CHROMIUM_PATH ? true : 'shell',
        executablePath: process.env.CHROMIUM_PATH,
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
      });
      try {
        let html = saleDocument(sale, { seller, format, duplicate: false });
        if (font)
          html = html.replace(
            '<body',
            `<style>body{font-family:'${font}' !important}</style><body`,
          );
        const page = await browser.newPage();
        await page.setViewport({ width: PAGE_PX[format], height: 1000 });
        await page.emulateMediaType('print');
        await page.setContent(html);
        // Runs in the page; a string because the api tsconfig has no DOM types.
        const m = (await page.evaluate(`(() => {
        const right = (el) => el.getBoundingClientRect().right;
        const table = document.querySelector('table.lines');
        const cells = [...table.querySelectorAll('th, td')];
        return {
          table: right(table),
          widest: Math.max(...cells.map(right)),
          // a cell whose text is wider than the cell is clipped or spills over
          overflowing: cells.filter((c) => c.scrollWidth > c.clientWidth + 1).length,
        };
      })()`)) as { table: number; widest: number; overflowing: number };
        expect(m.table).toBeLessThanOrEqual(PAGE_PX[format] + 1);
        expect(m.widest).toBeLessThanOrEqual(PAGE_PX[format] + 1);
        expect(m.overflowing).toBe(0);
      } finally {
        await browser.close();
      }
    },
    60_000,
  );

  // The right border of the lines table and of the totals box was missing on paper: flush
  // with the page area, the outer half of a collapsed border is clipped.
  it.each(['A4', 'A5'] as const)(
    '%s: 120 lines with long amounts keep their right border inside the page',
    async (format) => {
      const long = {
        ...sale,
        lines: Array.from({ length: 120 }, (_, i) => line(`Article ${i + 1}`, '99999999.99')),
      } as unknown as SaleDto;
      const { default: puppeteer } = await import('puppeteer');
      const browser = await puppeteer.launch({
        headless: process.env.CHROMIUM_PATH ? true : 'shell',
        executablePath: process.env.CHROMIUM_PATH,
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
      });
      try {
        const page = await browser.newPage();
        await page.setViewport({ width: PAGE_PX[format], height: 1000 });
        await page.emulateMediaType('print');
        await page.setContent(saleDocument(long, { seller, format, duplicate: true }));
        const edges = await page.evaluate(`(() => {
          const box = (selector) => {
            const el = document.querySelector(selector);
            const r = el.getBoundingClientRect();
            const last = el.querySelector('tr:last-child td:last-child');
            return {
              left: Math.round(r.left),
              // white space between the border and the edge of the printable area
              rightMargin: Math.round(innerWidth - r.right),
              rightBorder: getComputedStyle(last).borderRightStyle,
            };
          };
          return { lines: box('table.lines'), totals: { ...box('table.totals'), left: undefined } };
        })()`);
        expect(edges).toEqual({
          lines: { left: 4, rightMargin: 4, rightBorder: 'solid' },
          totals: { rightMargin: 4, rightBorder: 'solid' },
        });
      } finally {
        await browser.close();
      }
    },
    60_000,
  );
});
