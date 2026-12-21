/**
 * Inventaire: a product picked by name is counted in its biggest packaging (the carton), the
 * same default as Transfert. Phone check at 360 px in `ar` and `fr`: the unit field shows the
 * carton, the page does not scroll sideways, a screenshot is saved in e2e/artifacts/mobile/.
 */
import { expect, test } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { uniq, type Fixture } from '../api/fixture.ts';
import { call, idemKey } from '../lib/http.ts';
import { expectNoHorizontalOverflow } from './mobile-helpers.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
const FIXTURE_FILE = fileURLToPath(new URL('../.auth/fixture.json', import.meta.url));
const SHOTS_DIR = fileURLToPath(new URL('../artifacts/mobile/', import.meta.url));

let prefix = '';
let cartonId = '';
let inventoryId = '';

test.beforeAll(async () => {
  mkdirSync(SHOTS_DIR, { recursive: true });
  const f = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8')) as Fixture;
  const token = f.session.token;
  const carton = f.units.find((u) => u.code === 'CARTON') ?? f.units.find((u) => u.id !== f.baseUnitId);
  if (!carton) throw new Error('no second unit in the fixture');
  cartonId = carton.id;
  prefix = `Zqx${uniq('').toLowerCase()}`;
  await call('/products', {
    method: 'POST',
    token,
    idempotencyKey: idemKey('prod'),
    body: {
      reference: uniq('IU-'),
      designation: `${prefix} Carton`,
      baseUnitId: f.baseUnitId,
      tvaRate: '19',
      minStock: '0',
      units: [
        { unitId: f.baseUnitId, factorToBase: '1', barcode: null, isDefaultSale: true, isDefaultPurchase: false },
        { unitId: cartonId, factorToBase: '12', barcode: null, isDefaultSale: false, isDefaultPurchase: true },
      ],
      prices: [{ unitId: f.baseUnitId, priceLevelId: f.priceLevelId, priceHt: '1000' }],
    },
  });
  inventoryId = (
    await call<{ id: string }>('/inventories', {
      method: 'POST',
      token,
      idempotencyKey: idemKey('inv'),
      body: { note: 'inventory unit' },
    })
  ).body.id;
});

for (const locale of ['ar', 'fr'] as const) {
  test(`inventaire: a name pick counts in the carton (${locale})`, async ({ page }) => {
    await page.context().addCookies([{ name: 'NEXT_LOCALE', value: locale, url: WEB }]);
    await page.goto(`${WEB}/stock/inventaires/${inventoryId}`);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    const input = page.locator('#scan');
    await expect(input).toBeVisible();
    await page.waitForLoadState('networkidle');
    await input.fill(prefix);
    await input.press('Enter');
    // One match goes straight to the entry form; several would show a list to pick from.

    const unit = page.locator('#count-unit');
    await expect(unit).toBeVisible();
    await expect(unit).toHaveValue(cartonId);
    await expectNoHorizontalOverflow(page);
    const width = page.viewportSize()?.width ?? 0;
    await page.screenshot({
      path: `${SHOTS_DIR}inventory-unit-${locale}-${width}.png`,
      fullPage: false,
    });
  });
}
