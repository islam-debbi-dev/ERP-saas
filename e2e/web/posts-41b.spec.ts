/**
 * Statistics by post, in the web (phase 41b): the posts view of /statistiques with its
 * "Par personne" switch, the homes of a superviseur and a chef de zone with trucks and posts,
 * in Arabic (RTL) and French, at the width of the project (1280 px on `desktop`, 393 px on
 * `mobile`, 360 px on `mobile-360`): no sideways scroll, no text under 14 px, a screenshot of
 * each page. The figures themselves are the API's (post-stats-41b int-specs).
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDb } from '../lib/db.ts';
import { type Homes, PASSWORD, seedHomes } from '../lib/homes-fixture.ts';
import { expectNoHorizontalOverflow } from './mobile-helpers.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
const SHOTS_DIR =
  process.env['SHOTS_DIR'] ?? fileURLToPath(new URL('../artifacts/mobile/', import.meta.url));
const MESSAGES_DIR = fileURLToPath(new URL('../../apps/web/src/messages/', import.meta.url));

type Locale = 'ar' | 'fr';
const labels = (locale: Locale) =>
  JSON.parse(readFileSync(join(MESSAGES_DIR, `${locale}.json`), 'utf8')) as Record<
    string,
    Record<string, string>
  >;

interface Session {
  context: BrowserContext;
  page: Page;
}
let homes: Homes;
let lead: Session;
let chef: Session;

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
  test.setTimeout(420_000);
  mkdirSync(SHOTS_DIR, { recursive: true });
  homes = await seedHomes();
  lead = await signIn(browser, homes.supervisor.email, info.project.use);
  chef = await signIn(browser, homes.chef.email, info.project.use);
});

test.afterAll(async () => {
  for (const s of [lead, chef]) await s?.context.close();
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

/** What phase 41b changed: the switch, the labels, the person cards, the top cards, the rows. */
const NEW_PARTS =
  '[role="radiogroup"], [data-testid="carrier-label"], [data-testid="person-card"], [data-testid="top-card"], [data-testid="members-table"]';

/** Visible texts of the new parts under 14 px (not the charts' own axis text). */
const smallText = (page: Page): Promise<string[]> =>
  page.evaluate((parts) => {
    const out: string[] = [];
    for (const root of document.querySelectorAll(parts)) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const text = walker.currentNode.textContent!.trim();
        const el = walker.currentNode.parentElement!;
        if (!text || el.closest('.sr-only, .recharts-wrapper, svg')) continue;
        if (el.getClientRects().length === 0) continue;
        const size = parseFloat(getComputedStyle(el).fontSize);
        if (size < 14) out.push(`${size}px "${text.slice(0, 40)}"`);
      }
    }
    return [...new Set(out)].slice(0, 10);
  }, NEW_PARTS);

async function check(page: Page, name: string, locale: Locale): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await expectNoHorizontalOverflow(page, { soft: true });
  expect.soft(await smallText(page), `${name}: text under 14 px`).toEqual([]);
  await page.screenshot({
    path: join(SHOTS_DIR, `posts-41b-${name}-${locale}-${page.viewportSize()!.width}.png`),
    fullPage: true,
  });
}

for (const locale of ['ar', 'fr'] as const) {
  test(`/statistiques by post: posts first, "Par personne" is one switch, ${locale}`, async () => {
    const t = labels(locale);
    const page = await open(chef, locale, '/statistiques?view=zones');
    const switchBox = page.getByRole('radiogroup', { name: t['stats']!['viewBy']! });
    await expect(switchBox.getByTestId('rows-by-carrier')).toHaveAttribute('aria-checked', 'true');
    await expect(
      page.getByRole('button', { name: t['stats']!['dim_supervisorPost']!, exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    await check(page, 'stats-by-post', locale);
    await page.getByTestId('rows-by-person').click();
    await expect(
      page.getByRole('button', { name: t['stats']!['dim_supervisor']!, exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(
      page.getByRole('button', { name: t['stats']!['dim_supervisorPost']!, exact: true }),
    ).toHaveCount(0);
    await check(page, 'stats-by-person', locale);
  });

  test(`superviseur home: top trucks, no top clients, a person switch, ${locale}`, async () => {
    const t = labels(locale);
    const page = await open(lead, locale, '/tableau-de-bord');
    await expect(page.getByTestId('lead-home')).toBeVisible();
    await expect(page.getByTestId('rows-by-carrier')).toHaveAttribute('aria-checked', 'true');
    await check(page, 'home-supervisor', locale);
    await page.getByTestId('rows-by-person').click();
    await expect(page.getByTestId('rows-by-person')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('person-card').first()).toBeVisible();
    await page.getByTestId('rows-by-carrier').click();
    await page.getByRole('button', { name: t['home']!['moreFigures']!, exact: true }).click();
    await expect(page.getByText(t['dashboard']!['topTrucks']!, { exact: true })).toBeVisible();
    await expect(page.getByText(t['dashboard']!['topClients']!, { exact: true })).toHaveCount(0);
  });

  test(`chef de zone home: top trucks and top supervisor posts, ${locale}`, async () => {
    const t = labels(locale);
    const page = await open(chef, locale, '/tableau-de-bord');
    await expect(page.getByTestId('lead-home')).toBeVisible();
    await page.getByRole('button', { name: t['home']!['moreFigures']!, exact: true }).click();
    await expect(page.getByText(t['dashboard']!['topTrucks']!, { exact: true })).toBeVisible();
    await expect(
      page.getByText(t['dashboard']!['topSupervisorPosts']!, { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(t['dashboard']!['topClients']!, { exact: true })).toHaveCount(0);
    await check(page, 'home-chef', locale);
  });

  test(`/objectifs/suivi: carrier rows and the person switch, ${locale}`, async () => {
    const t = labels(locale);
    const page = await open(chef, locale, '/objectifs/suivi');
    await expect(page.getByTestId('members-table')).toBeVisible();
    await expect(page.getByTestId('rows-by-carrier')).toHaveAttribute('aria-checked', 'true');
    await check(page, 'tracking-carrier', locale);
    await page.getByTestId('rows-by-person').click();
    await expect(page.getByTestId('rows-by-person')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('members-table')).toBeVisible();
    await expect(page.getByTestId('members-table')).toContainText(homes.supervisor.name);
    expect(t['objectives']!['byPerson']).toBeTruthy();
    await check(page, 'tracking-person', locale);
  });
}
