/**
 * Product name search on the four "add a product" screens (Achats, Transfert, Inventaire,
 * Commandes): a name shows a list to pick from, a barcode or reference adds at once.
 *
 * Runs in `desktop` (keyboard: ArrowDown + Enter), `mobile` and `mobile-360` (tap the row), in
 * `ar` and `fr`. With the list open the page must not scroll sideways, and a screenshot is
 * saved in e2e/artifacts/mobile/.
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

interface Seed {
  prefix: string;
  names: string[];
  /** The third product: a barcode on its base unit. */
  barcode: string;
  barcodeName: string;
  /** The first product's exact reference. */
  reference: string;
  referenceName: string;
  transferId: string;
  inventoryId: string;
  orderId: string;
}

interface Screen {
  key: string;
  path: (s: Seed) => string;
  inputId: string;
}

const SCREENS: Screen[] = [
  { key: 'achats', path: () => '/achats/nouveau', inputId: 'br-scan' },
  { key: 'transfert', path: (s) => `/stock/transferts/${s.transferId}`, inputId: 'transfer-scan' },
  { key: 'inventaire', path: (s) => `/stock/inventaires/${s.inventoryId}`, inputId: 'scan' },
  { key: 'commandes', path: (s) => `/commandes/${s.orderId}`, inputId: 'order-scan' },
];

let seed: Seed;

test.beforeAll(async () => {
  mkdirSync(SHOTS_DIR, { recursive: true });
  const f = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8')) as Fixture;
  const token = f.session.token;
  const prefix = `Zqx${uniq('').toLowerCase()}`;
  const names = ['Alpha', 'Beta', 'Gamma'].map((n) => `${prefix} ${n}`);
  const barcode = `6${Date.now().toString().slice(-11)}`;
  const refs: string[] = [];
  for (const [i, designation] of names.entries()) {
    const reference = uniq('PS-');
    refs.push(reference);
    await call('/products', {
      method: 'POST',
      token,
      idempotencyKey: idemKey('prod'),
      body: {
        reference,
        designation,
        baseUnitId: f.baseUnitId,
        tvaRate: '19',
        minStock: '0',
        units: [
          {
            unitId: f.baseUnitId,
            factorToBase: '1',
            barcode: i === 2 ? barcode : null,
            isDefaultSale: true,
            isDefaultPurchase: true,
          },
        ],
        prices: [{ unitId: f.baseUnitId, priceLevelId: f.priceLevelId, priceHt: '1000' }],
      },
    });
  }
  const inventory = (
    await call<{ id: string }>('/inventories', {
      method: 'POST',
      token,
      idempotencyKey: idemKey('inv'),
      body: { note: 'product search' },
    })
  ).body;
  const warehouses = (await call<{ id: string; isDefault: boolean }[]>('/warehouses', { token }))
    .body;
  const truck = (
    await call<{ id: string }>('/warehouses', {
      method: 'POST',
      token,
      body: { name: uniq('Camion PS '), type: 'VEHICLE' },
    })
  ).body;
  const transfer = (
    await call<{ id: string }>('/stock-transfers', {
      method: 'POST',
      token,
      idempotencyKey: idemKey('tr'),
      body: {
        type: 'LOAD',
        fromWarehouseId: warehouses.find((w) => w.isDefault)!.id,
        toWarehouseId: truck.id,
        lines: [{ productId: f.productId, unitId: f.baseUnitId, qty: '2' }],
      },
    })
  ).body;
  const order = (
    await call<{ id: string }>('/orders', {
      method: 'POST',
      token,
      idempotencyKey: idemKey('bc'),
      body: {
        clientId: f.clientId,
        lines: [{ productId: f.productId, unitId: f.baseUnitId, qty: '1' }],
      },
    })
  ).body;
  seed = {
    prefix,
    names,
    barcode,
    barcodeName: names[2]!,
    reference: refs[0]!,
    referenceName: names[0]!,
    transferId: transfer.id,
    inventoryId: inventory.id,
    orderId: order.id,
  };
});

async function openScreen(page: Page, screen: Screen, locale: string): Promise<void> {
  await page.context().addCookies([{ name: 'NEXT_LOCALE', value: locale, url: WEB }]);
  await page.goto(`${WEB}${screen.path(seed)}`);
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  await expect(page.locator(`#${screen.inputId}`)).toBeVisible();
  await page.waitForLoadState('networkidle');
}

for (const screen of SCREENS) {
  for (const locale of LOCALES) {
    test(`${screen.key}: a name lists 3 products and one is picked (${locale})`, async ({
      page,
    }, info) => {
      await openScreen(page, screen, locale);
      const input = page.locator(`#${screen.inputId}`);
      await input.fill(seed.prefix);
      await input.press('Enter');

      const list = page.getByRole('listbox');
      await expect(list).toBeVisible();
      const options = list.getByRole('option');
      await expect(options).toHaveCount(3);

      // The list is the subject of the screenshot: bring it (and the field above it) on screen.
      await input.scrollIntoViewIfNeeded();
      await list.scrollIntoViewIfNeeded();
      // The page does not scroll sideways, the list open.
      await expectNoHorizontalOverflow(page);
      const width = page.viewportSize()?.width ?? 0;
      await page.screenshot({
        path: `${SHOTS_DIR}product-search-${screen.key}-${locale}-${width}.png`,
        fullPage: false,
      });

      // The second row: the keyboard on desktop, a tap on the phones.
      const second = (await options.nth(1).locator('span').first().innerText()).trim();
      expect(second.startsWith(seed.prefix)).toBe(true);
      if (info.project.name === 'desktop') {
        await input.press('ArrowDown');
        await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
        await input.press('Enter');
      } else {
        await options.nth(1).click();
      }
      await expect(list).toBeHidden();
      await expect(page.getByText(second, { exact: true }).first()).toBeVisible();
    });
  }

  test(`${screen.key}: a barcode and a reference add at once, no list`, async ({ page }) => {
    await openScreen(page, screen, 'fr');
    const input = page.locator(`#${screen.inputId}`);

    await input.fill(seed.barcode);
    await input.press('Enter');
    await expect(page.getByText(seed.barcodeName, { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('listbox')).toHaveCount(0);

    // A screen with an entry form (Transfert, Inventaire, Commandes) keeps its field.
    await input.fill(seed.reference);
    await input.press('Enter');
    await expect(page.getByText(seed.referenceName, { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('listbox')).toHaveCount(0);
  });
}
