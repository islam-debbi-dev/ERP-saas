/**
 * The dépôt filter chip and the single /sales request (fix/warehouse-filter-chip).
 *
 * The owner has a stored dépôt choice. Opening Ventes must send ONE `GET /sales`, already with
 * `warehouseId` (no first request without it, aborted and re-sent), show "Filtré sur : <dépôt>",
 * and the × must put the list back on all dépôts. Runs in `desktop`, `mobile` and `mobile-360`,
 * in `ar` and `fr`; screenshots in e2e/artifacts/mobile/.
 */
import { expect, test } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { uniq, type Fixture } from '../api/fixture.ts';
import { call } from '../lib/http.ts';
import { expectNoHorizontalOverflow } from './mobile-helpers.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
const FIXTURE_FILE = fileURLToPath(new URL('../.auth/fixture.json', import.meta.url));
const SHOTS_DIR = fileURLToPath(new URL('../artifacts/mobile/', import.meta.url));
const LOCALES = ['ar', 'fr'] as const;
const CHIP = {
  ar: (name: string) => `مصفّى حسب: ${name}`,
  fr: (name: string) => `Filtré sur : ${name}`,
};

let userId = '';
let warehouseId = '';
let warehouseName = '';

test.beforeAll(async () => {
  mkdirSync(SHOTS_DIR, { recursive: true });
  const f = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8')) as Fixture;
  const token = f.session.token;
  userId = (await call<{ id: string }>('/auth/me', { token })).body.id;
  warehouseName = uniq('Depot Bourdj ');
  warehouseId = (
    await call<{ id: string }>('/warehouses', {
      method: 'POST',
      token,
      body: { name: warehouseName, type: 'SECONDARY' },
    })
  ).body.id;
});

for (const locale of LOCALES) {
  test(`ventes: one request with the stored dépôt, chip shown, × resets (${locale})`, async ({
    page,
  }) => {
    await page.context().addCookies([{ name: 'NEXT_LOCALE', value: locale, url: WEB }]);
    // The choice the owner made on an earlier visit.
    await page.addInitScript(
      ([key, id]) => window.localStorage.setItem(key!, id!),
      [`erp:warehouse:${userId}`, warehouseId],
    );
    const salesUrls: string[] = [];
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (r.method() === 'GET' && u.pathname === '/sales') salesUrls.push(u.search);
    });

    await page.goto(`${WEB}/ventes`);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    const chip = page.getByTestId('warehouse-filter-chip');
    await expect(chip).toContainText(CHIP[locale](warehouseName));
    await page.waitForLoadState('networkidle');

    // One request, already filtered: nothing sent before the choice was known.
    expect(salesUrls).toHaveLength(1);
    expect(new URLSearchParams(salesUrls[0]).get('warehouseId')).toBe(warehouseId);

    await expectNoHorizontalOverflow(page);
    const width = page.viewportSize()?.width ?? 0;
    await page.screenshot({
      path: `${SHOTS_DIR}ventes-warehouse-chip-${locale}-${width}.png`,
      fullPage: false,
    });

    // One click on × : back on all dépôts, the list asks again without the filter.
    await chip.getByRole('button').click();
    await expect(chip).toBeHidden();
    await expect.poll(() => salesUrls.length).toBe(2);
    expect(new URLSearchParams(salesUrls[1]).get('warehouseId')).toBeNull();
    expect(
      await page.evaluate((k) => window.localStorage.getItem(k), `erp:warehouse:${userId}`),
    ).toBeNull();
  });
}
