/**
 * Prorata when the super-admin adds a truck mid-period: the confirm dialog, the payment
 * dialog in PRORATA mode and the payments list (admin and tenant), in Arabic and French.
 * No sideways scroll, a screenshot of each.
 */
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildFixture, type Fixture } from '../api/fixture.ts';
import { call } from '../lib/http.ts';
import { adminAccount, setOffer } from '../lib/offer.ts';
import { freshTotp } from '../lib/totp.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
const PASSWORD = 'Audit1234!';
const SHOTS_DIR = fileURLToPath(new URL('../artifacts/mobile/', import.meta.url));

const confirmLabel = (locale: string): string =>
  (
    JSON.parse(
      readFileSync(
        fileURLToPath(new URL(`../../apps/web/src/messages/${locale}.json`, import.meta.url)),
        'utf8',
      ),
    ) as { admin: { confirm: string } }
  ).admin.confirm;

let fixture: Fixture;

test.beforeAll(async () => {
  mkdirSync(SHOTS_DIR, { recursive: true });
  fixture = await buildFixture('Prorata', 'DISTRIBUTEUR');
  await setOffer(fixture.tenantId, { vehicles: 4, officeUsers: 4, warehouses: 2 });
  // A paying company with a running period: prorata is only owed on those.
  const admin = adminAccount();
  const login = await call<{ accessToken: string }>('/admin/auth/login', {
    method: 'POST',
    body: { email: admin.email, password: admin.password, code: await freshTotp(admin.secret) },
  });
  await call(`/admin/tenants/${fixture.tenantId}/payments`, {
    method: 'POST',
    token: login.body.accessToken,
    idempotencyKey: crypto.randomUUID(),
    body: { amount: '100000', method: 'ESPECES', months: 6 },
  });
});

/** No sideways scroll in the page or the open dialog, and a screenshot. */
async function check(page: Page, screen: string, locale: string): Promise<void> {
  await page.waitForTimeout(400); // sheets slide in
  const { scroll, inner } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }));
  expect(scroll, `${screen} ${locale}: page scrolls sideways`).toBeLessThanOrEqual(inner);
  const dialog = page.getByRole('dialog');
  const open = (await dialog.count()) > 0;
  if (open) {
    const sideways = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(sideways, `${screen} ${locale}: the dialog scrolls sideways`).toBeLessThanOrEqual(0);
  }
  await page.screenshot({ path: `${SHOTS_DIR}${screen}-${locale}-${inner}.png`, fullPage: !open });
}

test('adding a truck mid-period: what is owed, its payment, the list', async ({
  browser,
}, info) => {
  test.setTimeout(240_000);
  const admin = adminAccount();
  const context = await browser.newContext({
    ...info.project.use,
    storageState: { cookies: [], origins: [] },
  });
  const tenant = await browser.newContext({
    ...info.project.use,
    storageState: { cookies: [], origins: [] },
  });
  const setLocale = (locale: string) =>
    Promise.all(
      [context, tenant].map((c) =>
        c.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: WEB }]),
      ),
    );
  try {
    await setLocale('fr');
    const page = await context.newPage();
    await page.goto(`${WEB}/admin/login`);
    await page.locator('#admin-email').fill(admin.email);
    await page.locator('#admin-password').fill(admin.password);
    await page.locator('button[type="submit"]').click();
    await page.locator('#admin-code').fill(await freshTotp(admin.secret));
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((url) => url.pathname === '/admin');

    const owner = await tenant.newPage();
    await owner.goto(`${WEB}/login`);
    await owner.waitForLoadState('networkidle');
    await owner.locator('#identifier').fill(fixture.session.email);
    await owner.locator('#password').fill(PASSWORD);
    await owner.locator('form button[type="submit"]').click();
    await owner.waitForURL((url) => !url.pathname.startsWith('/login'));

    for (const locale of ['ar', 'fr']) {
      await setLocale(locale);
      await page.goto(`${WEB}/admin/societes/${fixture.tenantId}`);
      await page.waitForLoadState('networkidle');
      const trucks = page.locator('#offer-vehicles');
      await trucks.fill(String(Number(await trucks.inputValue()) + 1));
      await trucks.blur();
      await page.getByTestId('offer-review').click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByTestId('prorata-due')).toContainText(/DA.*\d{2}\/\d{2}\/\d{4}/);
      await check(page, 'prorata-confirm', locale);
      await dialog.getByRole('button', { name: confirmLabel(locale), exact: true }).click();

      const notice = page.getByRole('status').filter({ has: page.getByTestId('prorata-due') });
      await expect(notice).toBeVisible();
      await notice.scrollIntoViewIfNeeded();
      await check(page, 'prorata-saved', locale);
      await notice.getByRole('button').click();
      await expect(page.locator('#pay-amount')).not.toHaveValue('');
      await expect(page.locator('#pay-months')).toHaveCount(0);
      await check(page, 'prorata-payment', locale);
      await page.getByRole('dialog').locator('button[type="submit"]').click();
      await expect(page.getByRole('dialog')).toBeHidden();
      await expect(notice).toHaveCount(0);
      const rows = page.locator('section[aria-labelledby="admin-payments"]');
      await expect(rows.locator('tbody tr')).toHaveCount(locale === 'ar' ? 2 : 3);
      await rows.scrollIntoViewIfNeeded();
      await check(page, 'prorata-payments-admin', locale);

      await owner.goto(`${WEB}/parametres/abonnement`);
      await owner.waitForLoadState('networkidle');
      await expect(owner.locator('section[aria-labelledby="payments-title"] tbody tr')).toHaveCount(
        locale === 'ar' ? 2 : 3,
      );
      await check(owner, 'prorata-payments-tenant', locale);
    }
  } finally {
    await context.close();
    await tenant.close();
  }
});
