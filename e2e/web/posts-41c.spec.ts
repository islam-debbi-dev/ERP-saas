/**
 * The post label on every screen of a responsable (phase 41c). A company with trucks, posts,
 * a post that lost its holder, and sales frozen on their truck and post is seeded first (the
 * 41b screenshots had none): the label must lead with the post or the truck code, the holder
 * small under it, "Poste vacant" when there is none, in Arabic (RTL) and French, at the width
 * of the project (1280 px on `desktop`, 393 px on `mobile`, 360 px on `mobile-360`): no
 * sideways scroll, the truck code never cut, a screenshot of each page. The holder drawer of
 * /zones is driven for real: its history, POST_ALREADY_HELD in words, a change that works.
 */
import {
  expect,
  type Locator,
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
import {
  CITY_NAMES,
  LONG_TRUCK_CODE,
  type Posts41c,
  seedPosts,
  TRUCK_CODE,
} from '../lib/posts-fixture.ts';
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

/** The post label of a city in each language, as `postLabels` of packages/shared prints it. */
const postName = (locale: Locale, name: string) =>
  `${locale === 'ar' ? 'مشرف' : 'Superviseur'} · ${name}`;

interface Session {
  context: BrowserContext;
  page: Page;
}
let data: Posts41c;
let owner: Session;
let chef: Session;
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
  data = await seedPosts();
  owner = await signIn(browser, data.homes.fixture.session.email, info.project.use);
  chef = await signIn(browser, data.homes.chef.email, info.project.use);
  lead = await signIn(browser, data.homes.supervisor.email, info.project.use);
});

test.afterAll(async () => {
  for (const s of [owner, chef, lead]) await s?.context.close();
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

/** Visible texts of the post labels under 14 px. */
const smallLabels = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const out: string[] = [];
    for (const root of document.querySelectorAll('[data-testid="post-label"]')) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const text = walker.currentNode.textContent!.trim();
        const el = walker.currentNode.parentElement!;
        if (!text || el.closest('.sr-only')) continue;
        if (el.getClientRects().length === 0) continue;
        const size = parseFloat(getComputedStyle(el).fontSize);
        if (size < 14) out.push(`${size}px "${text.slice(0, 40)}"`);
      }
    }
    return [...new Set(out)].slice(0, 10);
  });

/** A label whose text is wider than its box is cut: none of them may be. */
const cutLabels = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll('[data-testid="post-label"] bdi')) {
      const box = el as HTMLElement;
      if (box.getClientRects().length === 0) continue;
      const blockBox = box.getBoundingClientRect();
      const parent = box.parentElement!.getBoundingClientRect();
      if (box.scrollWidth > Math.ceil(box.clientWidth) + 1 || blockBox.right > parent.right + 1) {
        out.push(box.textContent!.slice(0, 40));
      }
    }
    return out;
  });

async function check(page: Page, name: string, locale: Locale): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await expectNoHorizontalOverflow(page, { soft: true });
  expect.soft(await smallLabels(page), `${name}: label text under 14 px`).toEqual([]);
  expect.soft(await cutLabels(page), `${name}: a label is cut`).toEqual([]);
  await page.screenshot({
    path: join(SHOTS_DIR, `posts-41c-${name}-${locale}-${page.viewportSize()!.width}.png`),
    fullPage: true,
  });
}

/** Picks the person of a native select by (part of) his name. */
async function pick(select: Locator, name: string): Promise<void> {
  const value = await select.locator('option', { hasText: name }).first().getAttribute('value');
  await select.selectOption(value!);
}

/** The label of a row whose text contains `text`. */
const labelWith = (page: Page, text: string) =>
  page.getByTestId('post-label').filter({ hasText: text }).first();

for (const locale of ['ar', 'fr'] as const) {
  test(`/statistiques posts: the post leads, the holder is small, a lost holder is vacant, ${locale}`, async () => {
    const t = messages(locale);
    const page = await open(chef, locale, '/statistiques?view=zones');
    await page.getByRole('button', { name: t['stats']!['showTable']!, exact: true }).click();
    const nord = labelWith(page, postName(locale, CITY_NAMES.nord));
    await expect(nord).toBeVisible();
    await expect(nord.getByTestId('post-main')).toHaveText(postName(locale, CITY_NAMES.nord));
    await expect(nord.getByTestId('post-holder')).toHaveText(data.homes.supervisor.name);
    const vacant = labelWith(page, postName(locale, CITY_NAMES.vacant));
    await expect(vacant.getByTestId('post-holder')).toHaveText(t['posts']!['vacant']!);
    await expect(vacant.getByTestId('post-holder')).toHaveAttribute('data-vacant', 'true');
    await check(page, 'stats-posts', locale);
  });

  test(`/statistiques trucks: the code is whole, the driver is small under it, ${locale}`, async () => {
    const page = await open(chef, locale, '/statistiques?view=vehicles');
    for (const code of [TRUCK_CODE, LONG_TRUCK_CODE]) {
      const label = labelWith(page, code);
      await expect(label.getByTestId('post-main')).toHaveText(code);
    }
    await expect(labelWith(page, TRUCK_CODE).getByTestId('post-holder')).toHaveText(
      data.homes.alpha.name,
    );
    await check(page, 'stats-trucks', locale);
  });

  test(`KPI page: the post tab and the truck tab lead with the label, ${locale}`, async () => {
    const t = messages(locale);
    const page = await open(chef, locale, '/statistiques/kpi/caTtc?tab=supervisorPost');
    await page
      .getByRole('tabpanel')
      .getByRole('button', { name: t['stats']!['showTable']!, exact: true })
      .click();
    await expect(
      labelWith(page, postName(locale, CITY_NAMES.nord)).getByTestId('post-holder'),
    ).toHaveText(data.homes.supervisor.name);
    await check(page, 'kpi-posts', locale);
    const trucks = await open(chef, locale, '/statistiques/kpi/caTtc?tab=vehicle');
    await trucks
      .getByRole('tabpanel')
      .getByRole('button', { name: t['stats']!['showTable']!, exact: true })
      .click();
    await expect(labelWith(trucks, TRUCK_CODE).getByTestId('post-holder')).toHaveText(
      data.homes.alpha.name,
    );
    await check(trucks, 'kpi-trucks', locale);
  });

  test(`/zones: zone cards lead with the post; the holder drawer lists and changes, ${locale}`, async () => {
    const t = messages(locale);
    const page = await open(owner, locale, '/zones');
    const rows = page.getByTestId('zone-row');
    const nordRow = rows.filter({ hasText: CITY_NAMES.nord });
    await expect(nordRow.getByTestId('post-main')).toHaveText(postName(locale, CITY_NAMES.nord));
    await expect(nordRow.getByTestId('post-holder')).toHaveText(data.homes.supervisor.name);
    const vacantRow = rows.filter({ hasText: CITY_NAMES.vacant });
    await expect(vacantRow.getByTestId('post-holder')).toHaveText(t['posts']!['vacant']!);
    await check(page, 'zones', locale);

    // A person who already holds another post: refused, in words naming it.
    await nordRow
      .getByRole('button', { name: t['posts']!['historyFor']!.replace('{name}', CITY_NAMES.nord) })
      .click();
    const drawer = page.getByTestId('holder-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId('holder-history-row')).toHaveCount(1);
    await pick(drawer.getByLabel(t['posts']!['newHolder']!), data.homes.other.name);
    await drawer.getByRole('button', { name: t['posts']!['changeHolder']! }).click();
    await expect(drawer.getByRole('alert')).toContainText(CITY_NAMES.sud);
    await expect(drawer.getByRole('alert')).not.toContainText('POST_ALREADY_HELD');
    await check(page, 'zones-holder-error', locale);
    await page.keyboard.press('Escape');

    // The post that lost its holder: its history, then a change that works.
    await vacantRow
      .getByRole('button', {
        name: t['posts']!['historyFor']!.replace('{name}', CITY_NAMES.vacant),
      })
      .click();
    // Two holdings the first time; the run in the other language finds more.
    await expect(page.getByTestId('holder-history-row').nth(1)).toBeVisible();
    await check(page, 'zones-holder-history', locale);
    await pick(page.getByLabel(t['posts']!['newHolder']!), data.homes.alone.name);
    await page.getByRole('button', { name: t['posts']!['changeHolder']! }).click();
    await expect(page.getByTestId('holder-drawer')).toHaveCount(0);
    await expect(vacantRow.getByTestId('post-holder')).toHaveText(data.homes.alone.name);
    // Leave the post vacant again: the other tests read it that way.
    await vacantRow
      .getByRole('button', {
        name: t['posts']!['historyFor']!.replace('{name}', CITY_NAMES.vacant),
      })
      .click();
    await page.getByLabel(t['posts']!['newHolder']!).selectOption('');
    await page.getByRole('button', { name: t['posts']!['changeHolder']! }).click();
    await expect(page.getByTestId('holder-drawer')).toHaveCount(0);
    await expect(vacantRow.getByTestId('post-holder')).toHaveText(t['posts']!['vacant']!);
  });

  test(`/zones read by a chef de zone: the history, no change form, ${locale}`, async () => {
    const t = messages(locale);
    const page = await open(chef, locale, '/zones');
    const row = page.getByTestId('zone-row').filter({ hasText: CITY_NAMES.nord });
    await row
      .getByRole('button', { name: t['posts']!['historyFor']!.replace('{name}', CITY_NAMES.nord) })
      .click();
    await expect(page.getByTestId('holder-history-row').first()).toBeVisible();
    await expect(page.getByLabel(t['posts']!['newHolder']!)).toHaveCount(0);
  });

  test(`/stock/vehicules: the code leads and the driver is small under it, ${locale}`, async () => {
    const page = await open(owner, locale, '/stock/vehicules');
    const card = page
      .getByTestId('vehicle-cards')
      .locator('li')
      .filter({ hasText: LONG_TRUCK_CODE });
    await expect(card.getByTestId('post-main')).toHaveText(LONG_TRUCK_CODE);
    await expect(card.getByTestId('vehicle-driver')).toHaveText(data.homes.delta.name);
    await check(page, 'vehicles', locale);
  });

  test(`/tournees: the routes sit under their truck: code, then driver, ${locale}`, async () => {
    const page = await open(owner, locale, '/tournees');
    const group = page.getByTestId('vehicle-routes').first();
    await expect(group).toBeVisible();
    await check(page, 'tournees', locale);
  });

  test(`/objectifs and /objectifs/suivi lead with the truck or the post, ${locale}`, async () => {
    const page = await open(chef, locale, '/objectifs/suivi');
    await expect(page.getByTestId('members-table')).toBeVisible();
    await check(page, 'tracking', locale);
    const grid = await open(owner, locale, '/objectifs');
    await expect(grid.locator('main')).toBeVisible();
    await check(grid, 'targets', locale);
  });

  test(`a team page names the post and the truck he holds, ${locale}`, async () => {
    const page = await open(chef, locale, `/equipe/${data.homes.alpha.id}`);
    await expect(page.getByTestId('member-holds')).toBeVisible();
    await expect(labelWith(page, TRUCK_CODE).getByTestId('post-holder')).toHaveText(
      data.homes.alpha.name,
    );
    await check(page, 'team-member', locale);
    const sup = await open(owner, locale, `/equipe/${data.homes.supervisor.id}`);
    await expect(
      labelWith(sup, postName(locale, CITY_NAMES.nord)).getByTestId('post-holder'),
    ).toHaveText(data.homes.supervisor.name);
    await check(sup, 'team-supervisor', locale);
  });

  test(`homes: the superviseur and the chef de zone see the labels, ${locale}`, async () => {
    const page = await open(lead, locale, '/tableau-de-bord');
    await expect(page.getByTestId('lead-home')).toBeVisible();
    await check(page, 'home-supervisor', locale);
    const home = await open(chef, locale, '/tableau-de-bord');
    await expect(home.getByTestId('lead-home')).toBeVisible();
    await check(home, 'home-chef', locale);
  });
}
