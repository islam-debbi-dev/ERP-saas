/**
 * Phase 45 F4: the export and archives cards of Paramètres > Intégrité, in ar and fr, at the
 * width of the project (360 px on `mobile-360`). The export is real; the list of archives is
 * answered here (130 rows), because archives only exist after months are closed.
 */
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Fixture } from '../api/fixture.ts';
import { expectNoHorizontalOverflow } from './mobile-helpers.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
const PAGE = '/parametres/integrite';
const SHOTS = fileURLToPath(new URL('../artifacts/mobile/', import.meta.url));
const FIXTURE = fileURLToPath(new URL('../.auth/fixture.json', import.meta.url));
const STATE = fileURLToPath(new URL('../.auth/state.json', import.meta.url));

// Each page load spends the refresh cookie: keep the new one, or the API ends the session.
test.afterEach(async ({ context }) => {
  await context.storageState({ path: STATE });
});

/** Ten years of months and years, newest first, as the API lists them. */
const archives = Array.from({ length: 130 }, (_, i) => {
  const year = 2036 - Math.floor(i / 13);
  const month = 12 - (i % 13) + 1;
  const isYear = i % 13 === 0;
  const start = isYear ? `${year}-01-01` : `${year}-${String(month).padStart(2, '0')}-01`;
  return {
    id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    period: isYear ? 'YEAR' : 'MONTH',
    periodStart: start,
    periodEnd: isYear ? `${year}-12-31` : `${start.slice(0, 8)}28`,
    fileName: `debvora-fiscal-${isYear ? year : start.slice(0, 7)}.zip`,
    bytes: 48_000 + i * 90_000,
    sha256: 'a1b2c3d4'.repeat(8),
    createdAt: `${year + 1}-01-02T01:00:00.000Z`,
  };
});

async function listAnswers(page: Page, configured: boolean, items: unknown[]): Promise<void> {
  await page.route('**/fiscal/export/archives', (route) =>
    route.fulfill({
      json: { configured, items },
      headers: {
        'access-control-allow-origin': WEB,
        'access-control-allow-credentials': 'true',
      },
    }),
  );
}

async function open(page: Page, locale: string): Promise<void> {
  await page.context().addCookies([{ name: 'NEXT_LOCALE', value: locale, url: WEB }]);
  await page.goto(PAGE);
  await expect(page.getByTestId('export-card')).toBeVisible();
}

for (const locale of ['ar', 'fr']) {
  test(`export and archives cards, ${locale}`, async ({ page }, info) => {
    await listAnswers(page, true, archives);
    await open(page, locale);
    const list = page.getByTestId('archives-list').locator('li');
    await expect(list).toHaveCount(26);
    await expectNoHorizontalOverflow(page);

    const card = page.getByTestId('export-card');
    const buttons = [card.locator('button[type="submit"]'), list.first().locator('button')];
    for (const button of buttons) {
      await button.scrollIntoViewIfNeeded();
      const box = await button.boundingBox();
      if (info.project.name !== 'desktop') expect(box!.height).toBeGreaterThanOrEqual(44);
    }

    mkdirSync(SHOTS, { recursive: true });
    const width = page.viewportSize()!.width;
    await page.screenshot({ path: `${SHOTS}fiscal-export-${locale}-${width}.png`, fullPage: true });

    await page.getByTestId('archives-card').locator('ul + button').click();
    await expect(list).toHaveCount(52);
    await page.locator('#archive-year').selectOption('2027');
    await expect(list).toHaveCount(13);
  });
}

test('a period over 13 months cannot be sent', async ({ page }) => {
  await open(page, 'fr');
  const card = page.getByTestId('export-card');
  await page.locator('#export-from').fill('2025-01-01');
  await expect(card.getByRole('alert')).toContainText('archives annuelles');
  await expect(card.locator('button[type="submit"]')).toBeDisabled();
});

test('the ZIP downloads', async ({ page }) => {
  await open(page, 'fr');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Télécharger le ZIP' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^debvora-fiscal-.*\.zip$/);
  expect(
    readFileSync(await download.path())
      .subarray(0, 2)
      .toString(),
  ).toBe('PK');
});

test('a busy export and a cut download say what happened', async ({ page }) => {
  // First answer: busy. Second: a body that breaks after its first bytes.
  await page.addInitScript(() => {
    const real = window.fetch.bind(window);
    let calls = 0;
    window.fetch = (input, init) => {
      if (!String(input).includes('/fiscal/export?')) return real(input, init);
      calls += 1;
      if (calls === 1) {
        return Promise.resolve(
          Response.json({ code: 'FISCAL_EXPORT_BUSY', message: 'busy' }, { status: 409 }),
        );
      }
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([80, 75]));
          controller.error(new TypeError('network error'));
        },
      });
      return Promise.resolve(new Response(body));
    };
  });
  await open(page, 'fr');
  const card = page.getByTestId('export-card');
  const button = card.locator('button[type="submit"]');
  await button.click();
  await expect(card.getByRole('alert')).toContainText('déjà en cours');
  await button.click();
  await expect(card.getByRole('alert')).toContainText('coupé');
});

test('empty and not configured', async ({ page }) => {
  await listAnswers(page, true, []);
  await open(page, 'fr');
  const card = page.getByTestId('archives-card');
  await expect(card).toContainText('Aucune archive');
  await page.unroute('**/fiscal/export/archives');
  await listAnswers(page, false, []);
  await page.reload();
  await expect(card).toContainText("n'est pas configuré");
});

test('no cards without the export right', async ({ page }) => {
  await page.route('**/auth/refresh', async (route) => {
    const response = await route.fetch();
    const json = (await response.json()) as { user: { permissions: string[] } };
    json.user.permissions = json.user.permissions.filter((p) => p !== 'EXPORT_DATA');
    await route.fulfill({ response, json });
  });
  await page.context().addCookies([{ name: 'NEXT_LOCALE', value: 'fr', url: WEB }]);
  await page.goto(PAGE);
  await expect(page.getByRole('heading', { name: 'Clôtures' })).toBeVisible();
  await expect(page.getByTestId('export-card')).toHaveCount(0);
  await expect(page.getByTestId('archives-card')).toHaveCount(0);
});

test('no cards in the support view', async ({ page }) => {
  // The tab holds a support token (here the owner's own, so the API answers).
  const { session } = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Fixture;
  await page.addInitScript(
    (token) => window.sessionStorage.setItem('erp_support_view', token),
    session.token,
  );
  await page.context().addCookies([{ name: 'NEXT_LOCALE', value: 'fr', url: WEB }]);
  await page.goto(PAGE);
  await expect(page.getByRole('heading', { name: 'Clôtures' })).toBeVisible();
  await expect(page.getByTestId('export-card')).toHaveCount(0);
  await expect(page.getByTestId('archives-card')).toHaveCount(0);
});
