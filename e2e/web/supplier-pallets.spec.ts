/**
 * Supplier pallets on the web (phase 49), in Arabic and French, at the width of the project:
 * 1280 px (desktop), 393 px (mobile) and 360 px (mobile-360). No sideways scroll, no console
 * error, 44 px targets on a phone, and dialogs that still work with the keyboard open.
 * Screenshots go to $SHOTS (default e2e/artifacts/mobile/).
 */
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expectNoHorizontalOverflow } from './mobile-helpers.ts';
import { PASSWORD, prepare } from './supplier-pallets-data.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
const SHOTS =
  process.env['SHOTS'] ?? fileURLToPath(new URL('../artifacts/mobile/', import.meta.url));
type Section = Record<string, string>;
const messages = (locale: string) =>
  JSON.parse(
    readFileSync(new URL(`../../apps/web/src/messages/${locale}.json`, import.meta.url), 'utf8'),
  ) as { supplierPackaging: Section; purchases: Section; common: Section };

// The pages sign in themselves, as the people of the company made here.
test.use({ storageState: { cookies: [], origins: [] } });
test.beforeAll(() => mkdirSync(SHOTS, { recursive: true }));

async function signIn(page: Page, locale: string, email: string, errors: string[]): Promise<void> {
  await page.context().addCookies([{ name: 'NEXT_LOCALE', value: locale, url: WEB }]);
  await page.goto(`${WEB}/login`);
  await page.locator('#identifier').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
  await page.waitForLoadState('networkidle');
  // Listened from here: before the session exists, the refresh call answers 401.
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${page.url()} ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`${page.url()} ${e.message}`));
}

/** Every button and field inside `root` is at least 44 px on a phone. */
async function bigTargets(page: Page, root: Locator): Promise<void> {
  if (page.viewportSize()!.width >= 768) return;
  const small = await root.evaluate((el) =>
    Array.from(el.querySelectorAll<HTMLElement>('button, input, select, textarea'))
      .map((c) => ({
        name: c.id || c.textContent?.trim() || c.tagName,
        box: c.getBoundingClientRect(),
      }))
      .filter(({ box }) => box.width > 0 && (box.height < 43.5 || box.width < 43.5))
      .map(({ name, box }) => `${name} ${Math.round(box.width)}x${Math.round(box.height)}`),
  );
  expect(small).toEqual([]);
}

async function shot(page: Page, name: string, locale: string, fullPage = true): Promise<void> {
  await expectNoHorizontalOverflow(page);
  // Toasts would cover the screen being looked at.
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 20_000 });
  if (fullPage) await page.evaluate(() => window.scrollTo(0, 0));
  const width = page.viewportSize()!.width;
  await page.screenshot({ path: `${SHOTS}/pallets-${name}-${locale}-${width}.png`, fullPage });
}

/** The keyboard takes most of a phone screen: the fields and the save button stay reachable. */
async function usableWithKeyboard(page: Page, dialog: Locator, locale: string, name: string) {
  const size = page.viewportSize()!;
  if (size.width >= 768) return;
  await page.setViewportSize({ width: size.width, height: 400 });
  // Focus each field as a tap would, the last one first: none may stay under the footer.
  for (const field of ['textarea', 'select', 'input', 'textarea']) {
    const target = dialog.locator(field);
    await target.evaluate((el: HTMLElement) => {
      el.blur();
      el.focus();
    });
    await expect
      .poll(() =>
        target.evaluate((el) => {
          const box = el.getBoundingClientRect();
          const x = box.x + box.width / 2;
          return [box.top + 4, box.bottom - 4].every((y) => document.elementFromPoint(x, y) === el);
        }),
      )
      .toBe(true);
  }
  await expect(dialog.locator('button[type="submit"]')).toBeInViewport({ ratio: 1 });
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: `${SHOTS}/pallets-${name}-keyboard-${locale}-${size.width}.png` });
  await page.setViewportSize(size);
}

async function keeperSees(browser: Browser, page: Page, locale: string, email: string, id: string) {
  const t = messages(locale).supplierPackaging;
  const errors: string[] = [];
  const context = await browser.newContext({ viewport: page.viewportSize()! });
  const keeper = await context.newPage();
  await signIn(keeper, locale, email, errors);
  await keeper.goto(`${WEB}/achats/fournisseurs/${id}`);
  const button = (label: string) => keeper.getByRole('button', { name: label, exact: true });
  await expect(keeper.getByRole('heading', { name: t['title'] })).toBeVisible();
  await expect(button(t['actionRETURN']!)).toBeVisible();
  await expect(button(t['actionADJUST']!)).toHaveCount(0);
  await expect(button(t['actionOPENING']!)).toHaveCount(0);
  await shot(keeper, 'keeper', locale);
  expect(errors).toEqual([]);
  await context.close();
}

for (const locale of ['ar', 'fr'] as const) {
  test(`supplier pallets, from the BR to the relevé (${locale})`, async ({ page, browser }) => {
    test.setTimeout(6 * 60_000);
    const data = await prepare();
    const { wood, crate, supplierId } = data;
    const m = messages(locale);
    const t = m.supplierPackaging;
    const errors: string[] = [];
    await signIn(page, locale, data.ownerEmail, errors);

    // ------------------------------------------------------------ BR: typed, saved, validated
    await page.goto(`${WEB}/achats/nouveau?supplierId=${supplierId}&productId=${data.productId}`);
    await page.locator('#br-warehouse').selectOption(data.mainWarehouseId);
    await page.getByLabel(`${m.purchases['colCost']} \u2014`).fill('50');
    await page.locator(`#pallet-${wood.id}`).fill('6');
    await page.locator(`#pallet-${crate.id}`).fill('24');
    await page.getByRole('button', { name: m.purchases['saveDraft'], exact: true }).click();
    await page.waitForURL(/\/achats\/[0-9a-f-]{36}$/);
    const br = page.url();
    await page.reload();
    await expect(page.locator(`#pallet-${wood.id}`)).toHaveValue('6');
    await expect(page.locator(`#pallet-${crate.id}`)).toHaveValue('24');
    await expect(page.locator('#br-warehouse')).toHaveValue(data.mainWarehouseId);
    const section = page
      .locator('[data-slot="card"]')
      .filter({ has: page.getByRole('heading', { name: t['received'] }) });
    await bigTargets(page, section);
    await shot(page, 'br-draft', locale);
    await section.scrollIntoViewIfNeeded();
    await shot(page, 'br-section', locale, false);

    await page.getByRole('button', { name: m.purchases['validate'], exact: true }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: m.purchases['validate'], exact: true })
      .click();
    await expect(page.locator('[id^="pallet-"]')).toHaveCount(0);
    await expect(section).toContainText(wood.name);
    await expect(section.getByRole('listitem').filter({ hasText: crate.name })).toContainText('24');
    await shot(page, 'br-view', locale);

    // ------------------------------------------------------------ the magasinier
    await keeperSees(browser, page, locale, data.keeperEmail, supplierId);

    // ------------------------------------------------------------ the supplier page
    const supplierPage = `${WEB}/achats/fournisseurs/${supplierId}`;
    await page.goto(supplierPage);
    const card = page
      .locator('[data-slot="card"]')
      .filter({ has: page.getByRole('heading', { name: t['title'] }) });
    const counts = card.getByTestId('packaging-balance');
    // By name: the casier first, the palette second.
    await expect(counts).toContainText(['24', '6']);
    const button = (label: string) => card.getByRole('button', { name: label, exact: true });
    const dialog = page.getByRole('dialog');
    const save = dialog.locator('button[type="submit"]');

    const move = async (
      action: 'RETURN' | 'ADJUST' | 'OPENING',
      typeId: string,
      qty: string,
      opts: { shot?: boolean; note?: string; warning?: boolean } = {},
    ) => {
      await button(t[`action${action}`]!).click();
      await dialog.locator('#sp-type').selectOption(typeId);
      await dialog.locator('#sp-qty').fill(qty);
      if (action === 'ADJUST') {
        // The note is required: no save without it.
        await expect(save).toBeDisabled();
        await dialog.locator('#sp-note').fill(opts.note!);
      }
      await expect(save).toBeEnabled();
      if (opts.shot) {
        // The sheet slides in.
        await page.waitForTimeout(500);
        await bigTargets(page, dialog.locator('form'));
        await shot(page, `dialog-${action.toLowerCase()}`, locale, false);
        await usableWithKeyboard(page, dialog, locale, `dialog-${action.toLowerCase()}`);
      }
      await save.click();
      await expect(dialog).toHaveCount(0);
      if (opts.warning) await expect(page.getByText(t['negativeWarning']!)).toBeVisible();
    };

    await move('OPENING', wood.id, '100', { shot: true });
    await expect(counts).toContainText(['24', '106']);
    // The type that has its opening count is no longer offered.
    await button(t['actionOPENING']!).click();
    await expect(dialog.locator(`#sp-type option[value="${wood.id}"]`)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await move('OPENING', crate.id, '10');
    await expect(button(t['actionOPENING']!)).toHaveCount(0);
    await expect(counts).toContainText(['34', '106']);

    await move('RETURN', wood.id, '20', { shot: true });
    await expect(counts).toContainText(['34', '86']);
    await move('RETURN', crate.id, '40', { warning: true });
    await expect(counts.first()).toContainText('6');
    await expect(counts.first()).toContainText(t['overReturned']!);
    await move('ADJUST', wood.id, '-1', { shot: true, note: 'Palette cassée' });
    await expect(counts).toContainText(['6', '85']);

    // Newest first: only a BR says "received" and only a return "given back".
    const lines = card.getByRole('list', { name: t['history'] }).getByRole('listitem');
    const word = (key: 'in' | 'givenBack', n: number) => t[key]!.replace('{count}', String(n));
    const expected = [
      [t['entryADJUST']!, wood.name, '-1', 'Palette cassée'],
      [t['entryRETURN']!, crate.name, word('givenBack', 40)],
      [t['entryRETURN']!, wood.name, word('givenBack', 20)],
      [t['entryOPENING']!, crate.name, '+10'],
      [t['entryOPENING']!, wood.name, '+100'],
      [t['entryRECEIPT']!, 'BR-'],
      [t['entryRECEIPT']!, 'BR-'],
    ];
    await expect(lines).toHaveCount(expected.length);
    for (const [i, parts] of expected.entries()) {
      for (const part of parts) await expect(lines.nth(i)).toContainText(part);
    }
    for (const n of [24, 6]) await expect(lines.filter({ hasText: word('in', n) })).toHaveCount(1);
    await bigTargets(page, card);
    await shot(page, 'supplier', locale);

    // ------------------------------------------------------------ the suppliers list
    await page.goto(`${WEB}/achats/fournisseurs`);
    await expect(page.getByText(t['listToReturn']!.replace('{count}', '85'))).toBeVisible();
    await shot(page, 'list', locale);

    // ------------------------------------------------------------ module off
    await data.setPackaging(false);
    await page.goto(`${WEB}/achats/nouveau?supplierId=${supplierId}&productId=${data.productId}`);
    await expect(page.locator('#br-warehouse')).toBeVisible();
    await expect(page.getByRole('heading', { name: t['received'] })).toHaveCount(0);
    await page.goto(supplierPage);
    await expect(counts).toContainText(['6', '85']);
    for (const key of ['actionRETURN', 'actionADJUST', 'actionOPENING']) {
      await expect(button(t[key]!)).toHaveCount(0);
    }
    await shot(page, 'supplier-off', locale);
    // What a BR received stays readable.
    await page.goto(br);
    await expect(page.getByRole('heading', { name: t['received'] })).toBeVisible();
    expect(errors).toEqual([]);
  });
}
