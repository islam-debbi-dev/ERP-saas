/**
 * Phase 38 screens at phone size (and once at 1280 px), in Arabic and French: the price
 * grids, the company's offer and modules with their previews, and the tenant's
 * Abonnement page. No sideways scroll, the main action on screen, a screenshot of each.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildFixture, uniq, type Fixture } from '../api/fixture.ts';
import { call } from '../lib/http.ts';
import { adminAccount, setOffer } from '../lib/offer.ts';
import { freshTotp } from '../lib/totp.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
const PASSWORD = 'Audit1234!';
const SHOTS_DIR = fileURLToPath(new URL('../artifacts/mobile/', import.meta.url));
const LOCALES = ['ar', 'fr'] as const;

const messages = (locale: string) =>
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL(`../../apps/web/src/messages/${locale}.json`, import.meta.url)),
      'utf8',
    ),
  ) as Record<string, Record<string, string>>;

let fixture: Fixture;

test.beforeAll(async () => {
  mkdirSync(SHOTS_DIR, { recursive: true });
  fixture = await buildFixture('Offer screens', 'DISTRIBUTEUR');
  await setOffer(fixture.tenantId, { vehicles: 4, officeUsers: 4, warehouses: 2 });
  await call('/users/invite', {
    method: 'POST',
    token: fixture.session.token,
    body: {
      fullName: 'Vendeur offre',
      email: `${uniq('offer')}@audit.local`,
      role: 'SELLER',
      mode: 'LINK',
    },
  });
});

async function phoneContext(
  browser: import('@playwright/test').Browser,
  use: Record<string, unknown>,
): Promise<BrowserContext> {
  return browser.newContext({ ...use, storageState: { cookies: [], origins: [] } });
}

const setLocale = (context: BrowserContext, locale: string) =>
  context.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: WEB }]);

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.locator('[aria-busy]').first().waitFor({ state: 'detached' });
}

/** No sideways scroll, and a screenshot named after the screen, the locale and the width. */
async function check(page: Page, screen: string, locale: string, fullPage = true): Promise<void> {
  const { scroll, inner } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }));
  expect(scroll, `${screen} ${locale}: page scrolls sideways`).toBeLessThanOrEqual(inner);
  await page.screenshot({ path: `${SHOTS_DIR}${screen}-${locale}-${inner}.png`, fullPage });
}

/** The button is visible and inside the screen's width. */
async function onScreen(page: Page, selector: string): Promise<void> {
  const target = page.locator(selector).first();
  await target.scrollIntoViewIfNeeded();
  await expect(target).toBeInViewport();
  const box = (await target.boundingBox())!;
  const width = page.viewportSize()!.width;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
}

/** A dialog that slid in, inside the screen. */
async function dialog(page: Page, screen: string, locale: string): Promise<void> {
  await page.getByRole('dialog').waitFor();
  await page.waitForTimeout(400); // the sheet slides in
  const inner = page.getByRole('dialog');
  const sideways = await inner.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(sideways, `${screen} ${locale}: the dialog scrolls sideways`).toBeLessThanOrEqual(0);
  await onScreen(page, '[role="dialog"] button[type="submit"], [role="dialog"] button:last-child');
  await check(page, screen, locale, false);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
}

test('super-admin: price grids, the offer and the modules of a company', async ({
  browser,
}, info) => {
  test.setTimeout(240_000);
  const admin = adminAccount();
  const context = await phoneContext(browser, info.project.use);
  try {
    await setLocale(context, 'ar');
    const page = await context.newPage();
    await page.goto(`${WEB}/admin/login`);
    await page.locator('#admin-email').fill(admin.email);
    await page.locator('#admin-password').fill(admin.password);
    await page.locator('button[type="submit"]').click();
    await page.locator('#admin-code').fill(await freshTotp(admin.secret));
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((url) => url.pathname === '/admin');

    for (const locale of LOCALES) {
      const m = messages(locale)['admin']!;
      await setLocale(context, locale);

      await test.step(`${locale}: dashboard and companies`, async () => {
        await page.goto(`${WEB}/admin`);
        await settle(page);
        await check(page, 'admin-dashboard', locale);
        await page.goto(`${WEB}/admin/societes?edition=DISTRIBUTION`);
        await settle(page);
        await check(page, 'admin-companies', locale);
      });

      await test.step(`${locale}: tarifs and the edit dialog`, async () => {
        await page.goto(`${WEB}/admin/tarifs`);
        await settle(page);
        await check(page, 'admin-tarifs', locale);
        const edit = page.getByRole('button', { name: m['editGrid'], exact: true }).first();
        await edit.scrollIntoViewIfNeeded();
        await edit.click();
        await dialog(page, 'admin-tarifs-edit', locale);
      });

      await test.step(`${locale}: company offer and its preview`, async () => {
        await page.goto(`${WEB}/admin/societes/${fixture.tenantId}`);
        await settle(page);
        await check(page, 'admin-company', locale);
        const more = `${m['increase']!.replace('{name}', m['trucks']!)}`;
        await page.getByRole('button', { name: more, exact: true }).click();
        await onScreen(page, '[data-testid="offer-review"]');
        await page.locator('[data-testid="offer-review"]').click();
        await page.locator('[data-testid="offer-preview"]').waitFor();
        await dialog(page, 'admin-offer-preview', locale);
      });

      await test.step(`${locale}: a module taken away, with its rows`, async () => {
        await page.locator('#module-WAREHOUSES').selectOption('off');
        await onScreen(page, '[data-testid="modules-review"]');
        await page.locator('[data-testid="modules-review"]').click();
        await page.locator('[data-testid="offer-preview"]').waitFor();
        await dialog(page, 'admin-modules-preview', locale);
      });
    }
  } finally {
    await context.close();
  }
});

test('tenant: the Abonnement page', async ({ browser }, info) => {
  const context = await phoneContext(browser, info.project.use);
  try {
    await setLocale(context, 'fr');
    const page = await context.newPage();
    await page.goto(`${WEB}/login`);
    await page.waitForLoadState('networkidle');
    await page.locator('#identifier').fill(fixture.session.email);
    await page.locator('#password').fill(PASSWORD);
    await page.locator('form button[type="submit"]').click();
    await page.waitForURL((url) => !url.pathname.startsWith('/login'));
    for (const locale of LOCALES) {
      await setLocale(context, locale);
      await page.goto(`${WEB}/parametres/abonnement`);
      await settle(page);
      // 40 000 + 4 trucks + 1 office user + 1 dépôt.
      await expect(page.locator('[data-testid="price-breakdown"]')).toContainText('137');
      await onScreen(page, '[data-testid="contact-to-add"]');
      await check(page, 'abonnement', locale);
    }
  } finally {
    await context.close();
  }
});
