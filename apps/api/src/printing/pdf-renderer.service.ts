import { copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { type PrintFormat } from '@erp/shared';
import type { Browser, LaunchOptions } from 'puppeteer';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { escapeHtml } from './templates/html';

/**
 * The serverless Chromium ships Open Sans only (Latin): this one prints Arabic names.
 * Same path from src/ and dist/; static, so Vercel's file tracing bundles it.
 */
const ARABIC_FONT = join(__dirname, '..', '..', 'assets', 'fonts', 'NotoNaskhArabic.ttf');

/** Same stack as the document CSS (templates/layout.ts), so the warm-up loads the same fonts. */
const WARM_UP_FONTS =
  "'DejaVu Sans','Noto Sans',Arial,Helvetica,'Open Sans','Noto Naskh Arabic',sans-serif";

/** Milliseconds spent in each step of a render. */
export type RenderSteps = Record<string, number>;

/** A render slower than this is logged with its steps. */
const SLOW_RENDER_MS = 5_000;

/** Chromium's footer: its own tiny document, styled inline (page CSS does not apply). */
function footerTemplate(footer: string | null): string {
  return `<div style="width:100%;margin:0 10mm;font-family:Arial,sans-serif;font-size:7pt;color:#555;display:flex;justify-content:space-between;gap:4mm">
    <span>${footer ? escapeHtml(footer) : ''}</span>
    <span style="white-space:nowrap">Page <span class="pageNumber"></span> / <span class="totalPages"></span></span>
  </div>`;
}

/**
 * HTML → PDF with headless Chromium, on the server so a document prints the same
 * on every machine. One browser for the whole process (launching costs seconds,
 * a page costs milliseconds); a crashed browser is relaunched on the next render.
 */
@Injectable()
export class PdfRendererService implements OnModuleDestroy {
  private readonly logger = new Logger(PdfRendererService.name);
  private browser: Promise<Browser> | null = null;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** `footer` (tenant text) is printed on every page with the page number. */
  async render(
    html: string,
    format: PrintFormat,
    footer: string | null,
    /** Filled with the duration of each step. */
    steps: RenderSteps = {},
  ): Promise<Buffer> {
    const started = performance.now();
    let last = started;
    const lap = (step: string): void => {
      const now = performance.now();
      steps[step] = now - last;
      last = now;
    };
    const browser = await this.getBrowser();
    lap('browser'); // near 0 unless Chromium had to start
    const page = await browser.newPage();
    lap('page');
    try {
      // Templates have no script; data in them must never run as code.
      await page.setJavaScriptEnabled(false);
      // Templates are self-contained (inline CSS, no network): 'load' is enough.
      await page.setContent(html, { waitUntil: 'load' });
      lap('content');
      const pdf = await page.pdf({
        format,
        // No accessibility tree in a printed document: a 200-line BL is 58 KB, not 570 KB.
        tagged: false,
        printBackground: true,
        displayHeaderFooter: true,
        headerTemplate: '<span></span>',
        footerTemplate: footerTemplate(footer),
        margin: { top: '10mm', bottom: '14mm', left: '10mm', right: '10mm' },
      });
      lap('pdf');
      return Buffer.from(pdf);
    } finally {
      // Not awaited: the PDF is ready, the user does not wait for the tab to close.
      void page.close().catch(() => undefined);
      if (last - started > SLOW_RENDER_MS) {
        this.logger.warn({ steps, htmlLength: html.length }, 'Slow PDF render');
      }
    }
  }

  /**
   * Starts Chromium before anyone prints (main.ts, once the API listens): on a small busy
   * server the launch and its warm-up take ten seconds or more, which the first print paid.
   */
  async start(): Promise<void> {
    await this.getBrowser().catch(() => undefined); // logged; the next print tries again
  }

  async onModuleDestroy(): Promise<void> {
    const browser = this.browser;
    this.browser = null;
    if (browser) await (await browser.catch(() => null))?.close();
  }

  private getBrowser(): Promise<Browser> {
    if (!this.browser) {
      // puppeteer is ESM-only: a static import becomes a require(), which Jest on
      // Node < 24.9 cannot load. import() works everywhere.
      const launching = Promise.all([import('puppeteer'), this.launchOptions()]).then(
        async ([{ default: puppeteer }, options]) => {
          // A stuck browser fails the request instead of hanging it.
          const browser = await puppeteer.launch({ ...options, protocolTimeout: 20_000 });
          await this.warmUp(browser);
          return browser;
        },
      );
      this.browser = launching;
      launching
        .then((b) =>
          b.on('disconnected', () => {
            if (this.browser !== launching) return; // closed by onModuleDestroy
            this.browser = null;
            this.logger.warn('Chromium stopped: the next print starts it again');
          }),
        )
        .catch((err: unknown) => {
          this.logger.error({ err }, 'Chromium failed to start');
          if (this.browser === launching) this.browser = null;
        });
    }
    return this.browser;
  }

  /**
   * A fresh Chromium resolves its fonts (fontconfig scan, Latin and Arabic fallbacks) on
   * the first text it lays out. A real document rendered at that moment can be measured
   * with different fonts than the next one (a wider amount column clipped on the first
   * BL only). One throwaway page, with scripts on so it can await `document.fonts.ready`,
   * pays that cost before any document. It runs our own constant markup, never data.
   */
  private async warmUp(browser: Browser): Promise<void> {
    const page = await browser.newPage().catch(() => null);
    if (!page) return;
    try {
      await page.setContent(
        `<body style="font-family:${WARM_UP_FONTS}"><p>Bon de livraison 0123456789 1 234 567,89 DA</p><p>فاتورة بيع</p></body>`,
        { waitUntil: 'load' },
      );
      await page.evaluate('document.fonts.ready.then(() => undefined)');
      await page.pdf({ format: 'A4' }); // the print path loads its own font set too
    } catch (err: unknown) {
      this.logger.warn({ err }, 'PDF renderer warm-up failed');
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  private async launchOptions(): Promise<LaunchOptions> {
    if (this.config.VERCEL === '1' && !this.config.CHROMIUM_PATH) {
      // Vercel functions have no Chromium: a build made for Lambda-like runtimes,
      // unpacked to /tmp on the first print of each instance (a few seconds).
      const { default: chromium } = await import('@sparticuz/chromium');
      const executablePath = await chromium.executablePath();
      // The fonts were unpacked to /tmp/fonts, which fontconfig reads.
      await mkdir('/tmp/fonts', { recursive: true });
      await copyFile(ARABIC_FONT, '/tmp/fonts/NotoNaskhArabic.ttf').catch((err: unknown) =>
        this.logger.warn({ err }, 'Arabic font missing: Arabic names will not print'),
      );
      return { executablePath, args: chromium.args, headless: 'shell' };
    }
    return {
      // Puppeteer's download is chrome-headless-shell; a system Chromium runs headless.
      headless: this.config.CHROMIUM_PATH ? true : 'shell',
      executablePath: this.config.CHROMIUM_PATH,
      // The API container runs as a non-root user without user namespaces.
      args: [
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu', // no GPU on the server: do not start a process for it
        '--font-render-hinting=none',
      ],
    };
  }
}
