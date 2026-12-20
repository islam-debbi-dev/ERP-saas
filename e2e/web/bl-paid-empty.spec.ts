/**
 * New BL: an empty "Montant payé" is 0. With a client the sale can be validated (credit);
 * without a client the screen says why it cannot, and text that is not an amount says so too.
 * `ar` and `fr`; no sideways scroll at 360 px; screenshots in e2e/artifacts/mobile/.
 */
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { uniq, type Fixture } from '../api/fixture.ts';
import { call, idemKey } from '../lib/http.ts';
import { expectNoHorizontalOverflow } from './mobile-helpers.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
const FIXTURE_FILE = fileURLToPath(new URL('../.auth/fixture.json', import.meta.url));
const SHOTS_DIR = fileURLToPath(new URL('../artifacts/mobile/', import.meta.url));
const LOCALES = ['ar', 'fr'] as const;
const VALIDATE = { ar: /^مصادقة/, fr: /Valider/ } as const;

let f: Fixture;
let reference: string;
let clientName: string;

test.beforeAll(async () => {
  mkdirSync(SHOTS_DIR, { recursive: true });
  f = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8')) as Fixture;
  reference = uniq('BP-');
  clientName = `Zbp ${uniq('')}`;
  await call('/clients', {
    method: 'POST',
    token: f.session.token,
    idempotencyKey: idemKey('cli'),
    body: { code: uniq('C-'), name: clientName, type: 'PARTICULIER' },
  });
  await call('/products', {
    method: 'POST',
    token: f.session.token,
    idempotencyKey: idemKey('prod'),
    body: {
      reference,
      designation: `Paid empty ${reference}`,
      baseUnitId: f.baseUnitId,
      tvaRate: '19',
      minStock: '0',
      units: [{ unitId: f.baseUnitId, factorToBase: '1', barcode: null, isDefaultSale: true, isDefaultPurchase: true }],
      prices: [{ unitId: f.baseUnitId, priceLevelId: f.priceLevelId, priceHt: '1000' }],
    },
  });
});

async function open(page: Page, locale: string, withClient: boolean): Promise<void> {
  await page.context().addCookies([{ name: 'NEXT_LOCALE', value: locale, url: WEB }]);
  await page.goto(`${WEB}/ventes/nouvelle`);
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  await page.waitForLoadState('networkidle');
  const scan = page.locator('#scan');
  await scan.fill(reference);
  await scan.press('Enter');
  if (withClient) {
    await page.getByRole('button', { name: /^(Changer|تغيير)/ }).first().click();
    const search = page.getByRole('searchbox');
    await search.fill(clientName);
    await page.getByRole('option').filter({ hasText: clientName }).first().click();
    await expect(page.getByRole('listbox')).toHaveCount(0);
  }
  await expect(page.locator('#paid')).toBeVisible();
}

for (const locale of LOCALES) {
  test(`credit sale: an empty paid field is 0 and Valider stays enabled (${locale})`, async ({ page }, info) => {
    await open(page, locale, true);
    const paid = page.locator('#paid');
    await paid.fill('');
    await expect(page.locator('#paid-error')).toHaveCount(0);
    const validate = page.getByRole('button', { name: VALIDATE[locale] });
    await expect(validate).toBeEnabled();
    if (info.project.name !== 'desktop') await expectNoHorizontalOverflow(page);
    const width = page.viewportSize()?.width ?? 0;
    await paid.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.screenshot({ path: `${SHOTS_DIR}bl-paid-empty-credit-${locale}-${width}.png` });
  });

  test(`no client: clearing the field shows why Valider is off (${locale})`, async ({ page }, info) => {
    await open(page, locale, false);
    const paid = page.locator('#paid');
    await paid.fill('');
    await expect(page.getByRole('status').filter({ hasText: /\S/ }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: VALIDATE[locale] })).toBeDisabled();
    await paid.fill('abc');
    await expect(page.locator('#paid-error')).toBeVisible();
    await expect(page.getByRole('button', { name: VALIDATE[locale] })).toBeDisabled();
    if (info.project.name !== 'desktop') await expectNoHorizontalOverflow(page);
    const width = page.viewportSize()?.width ?? 0;
    await paid.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.screenshot({ path: `${SHOTS_DIR}bl-paid-empty-nonclient-${locale}-${width}.png` });
  });
}
