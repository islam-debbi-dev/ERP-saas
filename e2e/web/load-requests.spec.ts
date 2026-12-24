/**
 * Loading requests on the web (phase 48), in Arabic and French, at the width of the project:
 * 1280 px (desktop), 393 px (mobile) and 360 px (mobile-360). No sideways scroll, the main
 * action on screen, and a screenshot of each state in e2e/artifacts/mobile/.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type LoadData, PASSWORD, prepare } from './load-requests-data.ts';
import { expectNoHorizontalOverflow } from './mobile-helpers.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
const SHOTS = fileURLToPath(new URL('../artifacts/mobile/', import.meta.url));
const messages = (locale: string) =>
  JSON.parse(
    readFileSync(new URL(`../../apps/web/src/messages/${locale}.json`, import.meta.url), 'utf8'),
  ) as { loadRequests: Record<string, string>; nav: Record<string, string> };

// The pages sign in themselves, as the owner of the company made here.
test.use({ storageState: { cookies: [], origins: [] } });

let data: LoadData;
test.beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  data = await prepare();
});

async function onScreen(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  const box = (await target.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height);
  // Not clipped inside its own box.
  expect(await target.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
}

for (const locale of ['ar', 'fr'] as const) {
  test(`loading requests fit the screen (${locale})`, async ({ page, context }) => {
    test.setTimeout(3 * 60_000);
    const m = messages(locale);
    const t = m.loadRequests;
    const width = page.viewportSize()!.width;
    const shot = async (name: string, fullPage = true) => {
      await expectNoHorizontalOverflow(page);
      await page.screenshot({ path: `${SHOTS}load-${name}-${locale}-${width}.png`, fullPage });
    };
    await context.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: WEB }]);
    await page.goto(`${WEB}/login`);
    await page.locator('#identifier').fill(data.ownerEmail);
    await page.locator('#password').fill(PASSWORD);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL(/\/(tableau-de-bord|vue-ensemble)/);

    await page.goto(`${WEB}/stock/transferts?onglet=demandes`);
    const pending = page.getByTestId('load-requests-PENDING').getByRole('link');
    await expect(pending).toHaveCount(1);
    await expect(page.getByTestId('load-requests-HANDLED').getByRole('link')).toHaveCount(2);
    await onScreen(page, pending);
    await shot('list');

    // The side menu (a sheet on a phone) with the red number.
    if (width < 768) await page.locator('[data-sidebar="trigger"]').click();
    const item = page.locator('a[data-sidebar="menu-button"][href="/stock/transferts"]');
    await expect(item).toHaveText(m.nav['transfers']!);
    await expect(
      page.locator('[data-sidebar="menu-badge"]').filter({ hasText: '1' }),
    ).toBeVisible();
    await item.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await shot('menu', false);
    if (width < 768) await page.keyboard.press('Escape');

    await pending.click();
    await page.waitForURL(`**/demandes/${data.requests.pending}`);
    await expect(page.getByTestId('request-line')).toHaveCount(3);
    const accept = page.getByRole('button', { name: t['accept'], exact: true });
    await onScreen(page, accept);
    await onScreen(page, page.getByRole('button', { name: t['refuse'], exact: true }));
    await expect(page.locator('[data-testid="request-line"][data-over]')).toHaveCount(2);
    await shot('request');
    await shot('request-fold', false);

    await accept.click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText('VAN-28 MXT 01');
    await page.waitForTimeout(500);
    await shot('confirm', false);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: t['refuse'], exact: true }).click();
    await page.locator('#refuse-reason').waitFor();
    await page.waitForTimeout(500);
    await onScreen(page, page.locator('[role="dialog"] button[type="submit"]'));
    await shot('refuse', false);
    await page.keyboard.press('Escape');

    // Every quantity at 0: the sentence replaces the action.
    for (const input of await page.getByTestId('request-line').locator('input').all())
      await input.fill('0');
    await expect(accept).toBeDisabled();
    await expect(page.getByText(t['allZero']!)).toBeVisible();
    await shot('all-zero', false);

    await page.goto(`${WEB}/stock/transferts/demandes/${data.requests.accepted}`);
    await expect(page.getByTestId('request-line')).toHaveCount(3);
    await expect(page.locator('[data-testid="request-line"][data-changed]')).toHaveCount(2);
    await expect(page.getByText(t['notLoaded']!)).toBeVisible();
    await expect(page.getByRole('link', { name: t['openTransfer'] })).toBeVisible();
    await shot('accepted');

    await page.goto(`${WEB}/stock/transferts/demandes/${data.requests.refused}`);
    await expect(page.getByTestId('request-line')).toHaveCount(1);
    await shot('refused');

    await page.goto(`${WEB}/stock/transferts`);
    await expect(page.getByRole('link', { name: t['tabRequests'] })).toBeVisible();
    await expect(page.locator('main a[href^="/stock/transferts/"]').first()).toBeVisible();
    await shot('loads-tab');
  });
}
