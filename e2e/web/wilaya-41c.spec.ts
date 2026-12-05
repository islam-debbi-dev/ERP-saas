/**
 * The wilaya filter and the truck statistics tab (phase 41c, task 03). The posts company of
 * `seedPosts` gets trucks in two wilayas. Checked in Arabic (RTL) and French, at the width of
 * the project (1280 px on `desktop`, 393 px on `mobile`, 360 px on `mobile-360`):
 * - the filter is on every page that carries it, with one line saying what a wilaya means there;
 * - a choice narrows the list, is remembered per user (reload, another page), clears with its chip;
 * - a superviseur is offered the wilayas of his post only, the owner those of the company;
 * - `/stock/vehicules/:id` has its "Statistiques" tab: the 12 months and the drivers timeline.
 * No sideways scroll, a screenshot of each page.
 */
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDb } from '../lib/db.ts';
import { PASSWORD } from '../lib/homes-fixture.ts';
import { LONG_TRUCK_CODE, TRUCK_CODE, CITY_NAMES } from '../lib/posts-fixture.ts';
import { seedWilaya, type Wilaya41c } from '../lib/wilaya-fixture.ts';
import { expectNoHorizontalOverflow } from './mobile-helpers.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
const SHOTS_DIR =
  process.env['SHOTS_DIR'] ?? fileURLToPath(new URL('../artifacts/mobile/', import.meta.url));
const MESSAGES_DIR = fileURLToPath(new URL('../../apps/web/src/messages/', import.meta.url));

type Locale = 'ar' | 'fr';
const messages = (locale: Locale) =>
  JSON.parse(readFileSync(join(MESSAGES_DIR, `${locale}.json`), 'utf8')) as Record<
    string,
    Record<string, string>
  >;

interface Session {
  context: BrowserContext;
  page: Page;
}
let data: Wilaya41c;
let owner: Session;
let lead: Session;

async function signIn(browser: Browser, email: string, use: Record<string, unknown>) {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = use as never;
  const context = await browser.newContext({
    viewport,
    userAgent,
    deviceScaleFactor,
    isMobile,
    hasTouch,
    baseURL: WEB,
    storageState: { cookies: [], origins: [] },
  });
  await context.addCookies([{ name: 'NEXT_LOCALE', value: 'fr', url: WEB }]);
  const page = await context.newPage();
  for (let attempt = 0; ; attempt++) {
    await page.goto('/login');
    await page.waitForLoadState('networkidle');
    await page.locator('#identifier').fill(email);
    await page.locator('#password').fill(PASSWORD);
    await page.locator('form button[type="submit"]').click();
    try {
      await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 15_000 });
      break;
    } catch (err) {
      // The login limiter (ten a minute per address).
      if (attempt >= 2) throw err;
      await page.waitForTimeout(61_000);
    }
  }
  await page.waitForLoadState('networkidle');
  return { context, page };
}

test.beforeAll(async ({ browser }, info) => {
  test.setTimeout(600_000);
  mkdirSync(SHOTS_DIR, { recursive: true });
  data = await seedWilaya();
  owner = await signIn(browser, data.homes.fixture.session.email, info.project.use);
  lead = await signIn(browser, data.homes.supervisor.email, info.project.use);
});

test.afterAll(async () => {
  for (const s of [owner, lead]) await s?.context.close();
  await closeDb();
});

async function open(s: Session, locale: Locale, path: string): Promise<Page> {
  await s.context.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: WEB }]);
  await s.page.goto(path);
  await s.page.waitForLoadState('networkidle');
  await expect(s.page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  await expect(s.page.locator('main [aria-busy="true"], main [data-slot="skeleton"]')).toHaveCount(
    0,
  );
  return s.page;
}

/** Forget the remembered wilayas of both users: every test starts with "all". */
async function forget(s: Session): Promise<void> {
  await s.page.evaluate(() => {
    for (const k of Object.keys(window.localStorage)) {
      if (k.startsWith('erp:wilayas:')) window.localStorage.removeItem(k);
    }
  });
}

async function check(page: Page, name: string, locale: Locale): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await expectNoHorizontalOverflow(page, { soft: true });
  await page.screenshot({
    path: join(SHOTS_DIR, `wilaya-41c-${name}-${locale}-${page.viewportSize()!.width}.png`),
    fullPage: true,
  });
}

const filterOf = (page: Page) => page.getByTestId('wilaya-filter');
/** The wilaya rows of the open picker, as texts. */
const pickerRows = (page: Page) => page.getByRole('dialog').locator('button[aria-pressed]');
const openPicker = async (page: Page, locale: Locale) => {
  await filterOf(page)
    .getByRole('button', { name: new RegExp(messages(locale)['wilayaFilter']!['label']!) })
    .first()
    .click();
  await expect(page.getByRole('dialog')).toBeVisible();
};
const wilayaRow = (page: Page, code: number) =>
  pickerRows(page).filter({ hasText: new RegExp(`^${String(code).padStart(2, '0')}\\s·`) });

/** Pick wilayas in the picker (a tap each), then close it. */
async function choose(page: Page, locale: Locale, codes: number[]): Promise<void> {
  await openPicker(page, locale);
  for (const code of codes) await wilayaRow(page, code).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

for (const locale of ['ar', 'fr'] as const) {
  const PAGES: { path: string; ns: string; key: string; as: 'owner' | 'lead'; name: string }[] = [
    { path: '/statistiques', ns: 'stats', key: 'wilayaMeaning', as: 'owner', name: 'stats' },
    { path: '/statistiques/kpi/caTtc', ns: 'kpi', key: 'wilayaMeaning', as: 'owner', name: 'kpi' },
    { path: '/objectifs/suivi', ns: 'objectives', key: 'wilayaMeaning', as: 'owner', name: 'suivi' },
    { path: '/zones', ns: 'zones', key: 'wilayaMeaning', as: 'owner', name: 'zones' },
    { path: '/stock/vehicules', ns: 'vehicles', key: 'wilayaMeaning', as: 'owner', name: 'vehicles' },
    { path: '/tournees', ns: 'tournees', key: 'wilayaMeaning', as: 'owner', name: 'tournees' },
    { path: '/commandes', ns: 'orders', key: 'wilayaMeaning', as: 'owner', name: 'commandes' },
    { path: '/livraisons', ns: 'orders', key: 'wilayaMeaningDeliveries', as: 'owner', name: 'livraisons' },
    { path: '/clients', ns: 'clients', key: 'wilayaMeaning', as: 'owner', name: 'clients' },
    { path: '/clients/carte', ns: 'clientMap', key: 'wilayaMeaning', as: 'owner', name: 'carte' },
    { path: '/tableau-de-bord', ns: 'home', key: 'wilayaMeaning', as: 'lead', name: 'home-lead' },
  ];
  for (const p of PAGES) {
    test(`${p.path}: the filter is there and says what a wilaya means, ${locale}`, async () => {
      const s = p.as === 'owner' ? owner : lead;
      await open(s, locale, '/zones');
      await forget(s);
      const page = await open(s, locale, p.path);
      await expect(filterOf(page)).toBeVisible();
      await expect(filterOf(page)).toContainText(messages(locale)[p.ns]![p.key]!);
      await check(page, p.name, locale);
    });
  }

  test(`trucks: a choice narrows the list, is remembered, follows to /zones, clears with its chip, ${locale}`, async () => {
    await open(owner, locale, '/zones');
    await forget(owner);
    const page = await open(owner, locale, '/stock/vehicules');
    const cards = page.getByTestId('vehicle-cards').locator('li');
    await expect(cards.filter({ hasText: TRUCK_CODE })).toHaveCount(1);
    await expect(cards.filter({ hasText: LONG_TRUCK_CODE })).toHaveCount(1);

    await choose(page, locale, [28]);
    await expect(cards.filter({ hasText: TRUCK_CODE })).toHaveCount(1);
    await expect(cards.filter({ hasText: LONG_TRUCK_CODE })).toHaveCount(0);
    await check(page, 'vehicles-28', locale);

    // Remembered per user: a reload keeps it, and so does another page.
    await page.reload();
    await page.waitForLoadState('networkidle');
    await expect(filterOf(page).getByRole('listitem')).toHaveCount(1);
    await expect(cards.filter({ hasText: LONG_TRUCK_CODE })).toHaveCount(0);
    const zones = await open(owner, locale, '/zones');
    await expect(filterOf(zones).getByRole('listitem')).toHaveCount(1);
    // The city of Batna (wilaya 5) is outside wilaya 28; the area covers it.
    await expect(zones.getByTestId('zone-row').filter({ hasText: CITY_NAMES.sud })).toHaveCount(0);
    await expect(zones.getByTestId('zone-row').filter({ hasText: CITY_NAMES.nord })).toHaveCount(1);
    await check(zones, 'zones-28', locale);

    // Its chip clears it: everything is back.
    await filterOf(zones).getByRole('listitem').getByRole('button').click();
    await expect(filterOf(zones).getByRole('listitem')).toHaveCount(0);
    await expect(zones.getByTestId('zone-row').filter({ hasText: CITY_NAMES.sud })).toHaveCount(1);
    const back = await open(owner, locale, '/stock/vehicules');
    await expect(back.getByTestId('vehicle-cards').locator('li').filter({ hasText: LONG_TRUCK_CODE })).toHaveCount(1);
  });

  test(`a superviseur is offered the wilayas of his post only, the owner those of the company, ${locale}`, async () => {
    await open(lead, locale, '/zones');
    await forget(lead);
    const mine = await open(lead, locale, '/tableau-de-bord');
    await openPicker(mine, locale);
    await expect(wilayaRow(mine, 28)).toHaveCount(1);
    await expect(wilayaRow(mine, 5)).toHaveCount(0);
    const leadCount = await pickerRows(mine).count();
    await check(mine, 'picker-lead', locale);
    await mine.keyboard.press('Escape');

    await open(owner, locale, '/zones');
    await forget(owner);
    const all = await open(owner, locale, '/clients');
    await openPicker(all, locale);
    await expect(wilayaRow(all, 28)).toHaveCount(1);
    await expect(wilayaRow(all, 5)).toHaveCount(1);
    expect(await pickerRows(all).count()).toBeGreaterThan(leadCount);
    await check(all, 'picker-owner', locale);
    await all.keyboard.press('Escape');
  });

  test(`the truck page has its Statistiques tab: 12 months and the drivers, ${locale}`, async () => {
    const t = messages(locale);
    const page = await open(owner, locale, '/stock/vehicules');
    // The card's link opens the tab.
    await page
      .getByTestId('vehicle-cards')
      .locator('li')
      .filter({ hasText: TRUCK_CODE })
      .getByRole('link', { name: t['vehicles']!['statsNamed']!.replace('{name}', TRUCK_CODE) })
      .click();
    await page.waitForURL(/\/stock\/vehicules\/[0-9a-f-]+\?tab=stats$/);
    await page.waitForLoadState('networkidle');
    await expect(page.getByTestId('vehicle-title')).toHaveText(TRUCK_CODE);
    await expect(page.getByTestId('vehicle-driver')).toHaveText(data.homes.alpha.name);
    await expect(page.getByTestId('vehicle-stats')).toBeVisible();
    await expect(page.getByTestId('month-row')).toHaveCount(12);
    await expect(page.getByTestId('driver-span').first()).toContainText(data.homes.alpha.name);
    // The sales of the fixture are this month's: the newest row shows a figure.
    await expect(page.getByTestId('month-row').first()).not.toContainText('—');
    await check(page, 'truck-stats', locale);

    // The other tab, and the long code whole on the page of the other truck.
    await page.getByRole('tab', { name: t['vehicleDetail']!['tab_info']! }).click();
    await expect(page.getByText(t['vehicleDetail']!['plate']!)).toBeVisible();
    await check(page, 'truck-info', locale);
    const delta = await open(owner, locale, `/stock/vehicules/${data.trucks.delta}?tab=stats`);
    await expect(delta.getByTestId('vehicle-title')).toHaveText(LONG_TRUCK_CODE);
    await check(delta, 'truck-stats-long', locale);
  });
}
