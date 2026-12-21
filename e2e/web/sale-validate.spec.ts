/**
 * New sale: Valider validates on the first click or says why not, and does not move away from
 * the pointer when the "Emballages" card loads. `?client=` opens with the client selected, or
 * says that it is unavailable. `ar` and `fr`; no sideways scroll at 360 px; screenshots in
 * e2e/artifacts/mobile/.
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
const VALIDATE = { ar: /^مصادقة/, fr: /^Valider/ } as const;
const NO_LINES = { ar: /لا توجد منتجات/, fr: /Aucun article/ } as const;
const UNAVAILABLE = { ar: /الزبون المطلوب غير موجود/, fr: /Ce client est introuvable/ } as const;

let reference: string;
let clientName: string;
let clientId: string;

test.beforeAll(async () => {
  mkdirSync(SHOTS_DIR, { recursive: true });
  const f = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8')) as Fixture;
  const post = <T,>(path: string, body: unknown) =>
    call<T>(path, { method: 'POST', token: f.session.token, idempotencyKey: idemKey('sv'), body });
  reference = uniq('SV-');
  clientName = `Zsv ${uniq('')}`;
  const created = await post<{ id: string }>('/clients', {
    code: uniq('C-'),
    name: clientName,
    type: 'PARTICULIER',
    creditLimit: '500000',
  });
  clientId = created.body.id;
  await post('/packaging-types', { name: uniq('Caisse ') });
  await post('/products', {
    reference,
    designation: `Valider ${reference}`,
    baseUnitId: f.baseUnitId,
    tvaRate: '19',
    minStock: '0',
    units: [{ unitId: f.baseUnitId, factorToBase: '1', barcode: null, isDefaultSale: true, isDefaultPurchase: true }],
    prices: [{ unitId: f.baseUnitId, priceLevelId: f.priceLevelId, priceHt: '1000' }],
  });
});

async function open(page: Page, locale: string, query = ''): Promise<void> {
  await page.context().addCookies([{ name: 'NEXT_LOCALE', value: locale, url: WEB }]);
  await page.goto(`${WEB}/ventes/nouvelle${query}`);
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
}

const shot = (page: Page, name: string, locale: string) =>
  page.screenshot({ path: `${SHOTS_DIR}sale-validate-${name}-${locale}-${page.viewportSize()?.width}.png` });

for (const locale of LOCALES) {
  test(`Valider stays in place after the client pick, one click validates (${locale})`, async ({ page }, info) => {
    // A distant server: what loads after the pick arrives late.
    await page.route(/\/packaging/, async (route) => {
      await new Promise((r) => setTimeout(r, 600));
      await route.continue();
    });
    await open(page, locale);
    await page.waitForLoadState('networkidle');
    await page.locator('#scan').fill(reference);
    await page.locator('#scan').press('Enter');
    await page.getByRole('button', { name: /^(Changer|تغيير)/ }).first().click();
    await page.getByRole('searchbox').last().fill(clientName);
    await page.getByRole('option').filter({ hasText: clientName }).first().click();
    await expect(page.getByRole('listbox')).toHaveCount(0);
    const validate = page.getByRole('button', { name: VALIDATE[locale] });
    const before = await validate.boundingBox();
    await page.waitForTimeout(1500);
    const after = await validate.boundingBox();
    expect(Math.abs(after!.y - before!.y)).toBeLessThanOrEqual(1);
    if (info.project.name !== 'desktop') await expectNoHorizontalOverflow(page);
    await shot(page, 'ready', locale);
    // A raw click where the button was seen, not Playwright's own "wait until stable" click.
    await page.mouse.click(before!.x + before!.width / 2, before!.y + before!.height / 2);
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: /BL-\d{4}-\d+/ })).toBeVisible();
  });

  test(`Valider with nothing to validate says why (${locale})`, async ({ page }, info) => {
    await open(page, locale);
    const box = await page.getByRole('button', { name: VALIDATE[locale] }).boundingBox();
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: NO_LINES[locale] })).toBeVisible();
    if (info.project.name !== 'desktop') await expectNoHorizontalOverflow(page);
    await shot(page, 'blocked', locale);
  });

  test(`?client= opens with the client selected (${locale})`, async ({ page }) => {
    await page.route(/\/clients\//, async (route) => {
      await new Promise((r) => setTimeout(r, 800));
      await route.continue();
    });
    await open(page, locale, `?client=${clientId}`);
    await expect(page.getByText(clientName)).toBeVisible();
  });

  // Its own test: a second page load would rotate the refresh token the tests share.
  test(`?client= unknown says it is unavailable (${locale})`, async ({ page }, info) => {
    await open(page, locale, '?client=00000000-0000-4000-8000-000000000000');
    await expect(page.getByText(UNAVAILABLE[locale])).toBeVisible();
    await expect(page.locator('#scan')).toHaveCount(0);
    if (info.project.name !== 'desktop') await expectNoHorizontalOverflow(page);
    await shot(page, 'no-client', locale);
  });
}
