/**
 * Phase 38 QA: the limit message of the truck, dépôt and user forms, and the Abonnement
 * page with a negotiated price and with a price of an older grid. Arabic and French.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';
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

type Messages = Record<string, Record<string, string>>;
const messages = (locale: string) =>
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL(`../../apps/web/src/messages/${locale}.json`, import.meta.url)),
      'utf8',
    ),
  ) as Messages;

/** What the message names, per locale (the ICU select of errors.PLAN_LIMIT_REACHED). */
const RESOURCE = {
  ar: { vehicles: 'الشاحنات', warehouses: 'المستودعات', seats: 'مقاعد المستخدمين' },
  fr: { vehicles: 'camions', warehouses: 'dépôts', seats: 'places utilisateurs' },
};
const CONTACT = { ar: 'اتصلوا بنا لتوسيع عرضكم', fr: 'contactez-nous pour agrandir votre offre' };

let full: Fixture;

test.beforeAll(async () => {
  mkdirSync(SHOTS_DIR, { recursive: true });
  full = await buildFixture('QA limits', 'DISTRIBUTEUR');
  // Everything it has is used: the main dépôt and the owner, no truck bought.
  await setOffer(full.tenantId, { vehicles: 0, officeUsers: 1, warehouses: 1 });
});

/** A signed-in page of `fixture`, in its own context. */
async function signedIn(browser: Browser, use: object, fixture: Fixture) {
  const context = await browser.newContext({ ...use, storageState: { cookies: [], origins: [] } });
  const setLocale = (locale: string) =>
    context.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: WEB }]);
  await setLocale('fr');
  const page = await context.newPage();
  await page.goto(`${WEB}/login`);
  await page.waitForLoadState('networkidle');
  await page.locator('#identifier').fill(fixture.session.email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
  return { context, page, setLocale };
}

async function open(page: Page, path: string): Promise<void> {
  await page.goto(`${WEB}${path}`);
  await page.waitForLoadState('networkidle');
  await page.locator('[aria-busy]').first().waitFor({ state: 'detached' });
}

async function noSideways(page: Page, screen: string): Promise<void> {
  const { scroll, inner } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }));
  expect(scroll, `${screen}: page scrolls sideways`).toBeLessThanOrEqual(inner);
}

async function refused(
  page: Page,
  locale: (typeof LOCALES)[number],
  resource: keyof (typeof RESOURCE)['ar'],
): Promise<void> {
  await page.getByRole('dialog').locator('button[type="submit"]').click();
  const message = page.getByText(CONTACT[locale]).first();
  await expect(message).toBeVisible();
  await expect(message).toContainText(RESOURCE[locale][resource]);
  // The toast slides in: it must end up whole on the screen.
  await page.waitForTimeout(800);
  await expect(message).toBeInViewport({ ratio: 1 });
  const width = page.viewportSize()!.width;
  await page.screenshot({ path: `${SHOTS_DIR}qa38-limit-${resource}-${locale}-${width}.png` });
  await page.keyboard.press('Escape');
}

test('the truck, dépôt and user forms say to contact us', async ({ browser }, info) => {
  test.setTimeout(180_000);
  const { context, page, setLocale } = await signedIn(browser, info.project.use, full);
  try {
    for (const locale of LOCALES) {
      const m = messages(locale);
      await setLocale(locale);

      await open(page, '/stock/vehicules');
      await page.getByRole('button', { name: m['vehicles']!['new'], exact: true }).click();
      await page.locator('#vehicle-name').fill(uniq('Camion '));
      await refused(page, locale, 'vehicles');

      await open(page, '/stock/depots');
      await page.getByRole('button', { name: m['warehouses']!['new'], exact: true }).click();
      await page.locator('#warehouse-name').fill(uniq('Depot '));
      // The form opens on a truck.
      await page.locator('#warehouse-type').selectOption('SECONDARY');
      await refused(page, locale, 'warehouses');

      await open(page, '/parametres/utilisateurs');
      await page.getByRole('button', { name: m['users']!['invite'], exact: true }).click();
      await page.locator('#invite-name').fill('Vendeur refusé');
      await page.locator('#invite-email').fill(`${uniq('qa38')}@audit.local`);
      await refused(page, locale, 'seats');
    }
  } finally {
    await context.close();
  }
});

test('Abonnement: a negotiated price, then a price of an older grid', async ({ browser }, info) => {
  test.setTimeout(180_000);
  const f = await buildFixture('QA prices', 'DISTRIBUTEUR');
  await setOffer(f.tenantId, { vehicles: 4, officeUsers: 3, warehouses: 1 });
  const admin = adminAccount();
  const login = await call<{ accessToken: string }>('/admin/auth/login', {
    method: 'POST',
    body: { email: admin.email, password: admin.password, code: await freshTotp(admin.secret) },
  });
  const token = login.body.accessToken;
  const prices = await call<{ edition: string; grid: Record<string, unknown> }[]>(
    '/admin/package-prices',
    { token },
  );
  const grid = prices.body.find((p) => p.edition === 'DISTRIBUTION')!.grid;
  const setGrid = (body: object) =>
    call('/admin/package-prices/DISTRIBUTION', { method: 'PATCH', token, body });

  const { context, page, setLocale } = await signedIn(browser, info.project.use, f);
  const width = page.viewportSize()!.width;
  const digits = async () => (await page.locator('main').innerText()).replace(/[\s  ‎‏]/g, '');
  try {
    // 112 000 at the grid it was bought on; the grid then moves.
    await setGrid({ ...grid, vehicleYearlyPrice: '21000' });
    for (const locale of LOCALES) {
      await setLocale(locale);
      await open(page, '/parametres/abonnement');
      await expect(page.getByText(messages(locale)['billing']!['olderPrice']!)).toBeVisible();
      await expect(page.locator('[data-testid="price-breakdown"]')).toHaveCount(0);
      expect(await digits()).toContain('112000');
      await noSideways(page, `older ${locale}`);
      await page.screenshot({
        path: `${SHOTS_DIR}qa38-older-${locale}-${width}.png`,
        fullPage: true,
      });
    }

    await setOffer(f.tenantId, { customYearlyPrice: '99000', adminNote: 'QA private note' });
    for (const locale of LOCALES) {
      await setLocale(locale);
      await open(page, '/parametres/abonnement');
      await expect(
        page.getByText(messages(locale)['billing']!['negotiated']!, { exact: true }),
      ).toBeVisible();
      await expect(page.locator('[data-testid="price-breakdown"]')).toHaveCount(0);
      expect(await digits()).toContain('99000');
      expect(await page.content()).not.toContain('QA private note');
      await noSideways(page, `custom ${locale}`);
      await page.screenshot({
        path: `${SHOTS_DIR}qa38-custom-${locale}-${width}.png`,
        fullPage: true,
      });
    }
  } finally {
    await setGrid(grid);
    await context.close();
  }
});
