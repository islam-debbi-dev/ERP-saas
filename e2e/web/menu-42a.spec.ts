/**
 * Phase 42a: the menu in seven folding sections, settings at the bottom, the page search and
 * the icon rail. In Arabic and French, at 1280 px (`desktop`), 393 px (`mobile`) and 360 px
 * (`mobile-360`). Screenshots go to e2e/artifacts/mobile/.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expectNoHorizontalOverflow } from './mobile-helpers.ts';
import { buildMenuTenant, PASSWORD, type MenuTenant } from './menu-data.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
const SHOTS_DIR = fileURLToPath(new URL('../artifacts/mobile/', import.meta.url));
const LOCALES = ['ar', 'fr'] as const;
type Locale = (typeof LOCALES)[number];

/** The seven sections, in order, with the pages of an owner who has every module. */
const SECTIONS = {
  groupHome: ['/vue-ensemble', '/tableau-de-bord'],
  groupSales: ['/ventes', '/versements', '/clients', '/clients/carte', '/promotions'],
  groupField: ['/tournees', '/commandes', '/zones', '/operations-signalees'],
  groupStats: ['/statistiques', '/objectifs', '/rapports'],
  groupStock: ['/produits', '/achats', '/achats/dossiers', '/stock', '/stock/vehicules'],
  groupFinance: ['/tresorerie', '/depenses', '/primes'],
  groupTeam: ['/rh', '/mon-pointage', '/mes-bulletins'],
} as const;
const GROUPS = Object.keys(SECTIONS) as (keyof typeof SECTIONS)[];
const ALL_LINKS = Object.values(SECTIONS).flat();

const nav = (locale: Locale) =>
  (
    JSON.parse(
      readFileSync(new URL(`../../apps/web/src/messages/${locale}.json`, import.meta.url), 'utf8'),
    ) as { nav: Record<string, string> }
  ).nav;

let tenant: MenuTenant;
let context: BrowserContext;
let page: Page;
let phone = false;
let width = 0;

test.beforeAll(async ({ browser }, info) => {
  test.setTimeout(180_000);
  mkdirSync(SHOTS_DIR, { recursive: true });
  tenant = await buildMenuTenant();
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = info.project.use;
  phone = info.project.name !== 'desktop';
  width = viewport!.width;
  context = await browser.newContext({
    viewport,
    userAgent,
    deviceScaleFactor,
    isMobile,
    hasTouch,
    baseURL: WEB,
    storageState: { cookies: [], origins: [] },
  });
  await context.addCookies([{ name: 'NEXT_LOCALE', value: 'en', url: WEB }]);
  page = await context.newPage();
  await logIn(tenant.owner);
});

/** Signs in on the login page, in the same browser storage as before. */
async function logIn(email: string): Promise<void> {
  await context.addCookies([{ name: 'NEXT_LOCALE', value: 'en', url: WEB }]);
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.locator('#identifier').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

/** The folded sections the browser keeps for the owner. */
const ownerStored = () =>
  page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, boolean>,
    `erp.nav.groups.${tenant.ownerId}`,
  );

test.afterAll(async () => {
  await context?.close();
});

/** The sidebar: a sheet on a phone, the column on a desktop. */
const menu = () =>
  page.locator(
    phone ? '[data-sidebar="sidebar"][data-mobile="true"]' : '[data-slot="sidebar-inner"]',
  );
const pages = () => menu().locator('nav');
const link = (url: string) => pages().locator(`a[href="${url}"]`);
const trigger = (key: string) => menu().getByTestId(`nav-group-${key}`);
const search = () => menu().getByTestId('nav-search');

async function show(path: string, locale: Locale): Promise<void> {
  await context.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: WEB }]);
  await page.goto(path);
  await page.locator('h1').first().waitFor();
  await page.waitForLoadState('networkidle');
}

async function openMenu(): Promise<void> {
  if (phone && !(await menu().isVisible())) {
    await page.locator('[data-slot="sidebar-trigger"]').click();
  }
  await expect(search()).toBeVisible();
}

/** A page with the menu open, as on a first visit: no stored sections. */
async function freshMenu(path: string, locale: Locale): Promise<void> {
  await show(path, locale);
  await page.evaluate((key) => localStorage.removeItem(key), `erp.nav.groups.${tenant.ownerId}`);
  await page.reload();
  await page.locator('h1').first().waitFor();
  await page.waitForLoadState('networkidle');
  await openMenu();
  // The company's modules and dépôts arrive after the first render.
  await expect(trigger('groupTeam')).toBeVisible();
  await expect(trigger('groupHome')).toBeVisible();
}

async function unfoldAll(): Promise<void> {
  for (const key of GROUPS) {
    if ((await trigger(key).getAttribute('aria-expanded')) === 'false') await trigger(key).click();
    await expect(trigger(key)).toHaveAttribute('aria-expanded', 'true');
  }
}

async function shot(state: string, locale: Locale): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  // The sheet and the folding animations.
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS_DIR}menu-${state}-${locale}-${width}.png` });
}

/** Nothing sideways, on the page and inside the menu. */
async function checkWidth(): Promise<void> {
  await expectNoHorizontalOverflow(page, { soft: true });
  const out = await menu().evaluate((root) => {
    const box = root.getBoundingClientRect();
    return Array.from(root.querySelectorAll<HTMLElement>('*'))
      .filter((el) => {
        const rect = el.getBoundingClientRect();
        // Screen-reader text is a 1 px box; the desktop rail straddles the edge on purpose.
        if (el.dataset.sidebar === 'rail') return false;
        return rect.width > 1 && (rect.left < box.left - 1 || rect.right > box.right + 1);
      })
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()} ${el.textContent?.trim().slice(0, 30) ?? ''}`);
  });
  expect.soft(out, 'nothing sticks out of the menu').toEqual([]);
}

for (const locale of LOCALES) {
  test(`${locale}: seven sections in order, settings at the bottom`, async () => {
    await freshMenu('/tableau-de-bord', locale);
    await unfoldAll();

    const shown = await pages()
      .locator('[data-testid^="nav-group-"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')));
    expect(shown).toEqual(GROUPS.map((key) => `nav-group-${key}`));
    for (const key of GROUPS) await expect(trigger(key)).toHaveText(nav(locale)[key]!);
    const hrefs = await pages()
      .locator('a')
      .evaluateAll((els) => els.map((el) => el.getAttribute('href')));
    expect(hrefs).toEqual(ALL_LINKS);

    await expect(
      menu().locator('[data-slot="sidebar-footer"] a[href="/parametres"]'),
    ).toBeVisible();
    await expect(link('/parametres')).toHaveCount(0);
    await checkWidth();
    await shot('all-open', locale);
  });

  test(`${locale}: first visit, then a closed section stays closed`, async () => {
    await freshMenu('/produits', locale);
    // A phone opens only the section of the page; a desktop opens them all.
    for (const key of GROUPS) {
      await expect(trigger(key)).toHaveAttribute(
        'aria-expanded',
        String(!phone || key === 'groupStock'),
      );
    }
    await checkWidth();
    await shot('first-open', locale);

    if (phone) await trigger('groupSales').click();
    await expect(link('/ventes')).toBeVisible();
    await trigger('groupSales').click();
    await expect(link('/ventes')).toHaveCount(0);

    await page.reload();
    await page.waitForLoadState('networkidle');
    await openMenu();
    await expect(trigger('groupSales')).toHaveAttribute('aria-expanded', 'false');
    await expect(link('/ventes')).toHaveCount(0);
    await shot('folded', locale);

    // The section of the current page is open even though it is stored closed.
    await show('/ventes', locale);
    await openMenu();
    await expect(trigger('groupSales')).toHaveAttribute('aria-expanded', 'true');
    await expect(link('/ventes')).toHaveAttribute('aria-current', 'page');
    expect(await ownerStored()).toMatchObject({ groupSales: false });
  });

  test(`${locale}: search finds a page and Enter opens it`, async () => {
    const labels = nav(locale);
    await freshMenu('/tableau-de-bord', locale);
    const found = () => pages().locator('a');

    const queries =
      locale === 'fr'
        ? ['depenses', 'DÉPENSES']
        : // As typed, then with a fatha after every letter.
          [labels['expenses']!, [...labels['expenses']!].map((c) => `${c}َ`).join('')];
    for (const query of queries) {
      await search().fill(query);
      await expect(found()).toHaveCount(1);
      await expect(link('/depenses')).toBeVisible();
      // The section of the match, and no other, above it.
      await expect(pages().locator('[data-testid^="nav-group-"]')).toHaveCount(1);
      await expect(trigger('groupFinance')).toHaveText(labels['groupFinance']!);
      const title = (await trigger('groupFinance').boundingBox())!;
      expect(title.y).toBeLessThan((await link('/depenses').boundingBox())!.y);
    }
    await checkWidth();
    await shot('search', locale);

    await search().fill('zzzz');
    await expect(found()).toHaveCount(0);
    await expect(pages().getByRole('status')).toHaveText(labels['searchNoResult']!);
    await shot('no-result', locale);

    await search().fill(queries[1]!);
    await search().press('Enter');
    await page.waitForURL(/\/depenses$/);
  });

  test(`${locale}: Ctrl/Cmd K focuses the search`, async () => {
    await show('/tableau-de-bord', locale);
    await expect(page.locator('[data-slot="sidebar-trigger"]')).toBeVisible();
    await page.keyboard.press('ControlOrMeta+k');
    await expect(search()).toBeFocused();
  });

  test(`${locale}: icon rail on a desktop`, async () => {
    test.skip(phone, 'a phone has no icon rail');
    await freshMenu('/tableau-de-bord', locale);
    await page.keyboard.press('ControlOrMeta+b');
    await expect(search()).toHaveCount(0);
    await expect(menu().locator('[data-testid^="nav-group-"]')).toHaveCount(0);
    await expect(pages().locator('a')).toHaveCount(ALL_LINKS.length);
    await expect(pages().locator('[data-slot="sidebar-separator"]')).toHaveCount(GROUPS.length - 1);
    await page.waitForTimeout(400);
    await link('/ventes').hover();
    await expect(page.getByRole('tooltip')).toHaveText(nav(locale)['sales']!);
    await shot('icons', locale);
    // The last item is reachable.
    await link('/mes-bulletins').click();
    await page.waitForURL(/\/mes-bulletins$/);
    await page.keyboard.press('ControlOrMeta+b');
    await expect(search()).toBeVisible();
  });
}

// Last: it signs the owner out.
test('a second user of the same browser does not inherit the folded sections', async () => {
  await freshMenu('/tableau-de-bord', 'fr');
  // The owner leaves Sales away from its default: folded on a desktop, unfolded on a phone.
  await trigger('groupSales').click();
  await expect(trigger('groupSales')).toHaveAttribute('aria-expanded', String(phone));
  expect(await ownerStored()).toEqual({ groupSales: phone });

  // As the account menu does: end the session, keep the browser storage.
  await context.clearCookies();
  await logIn(tenant.supervisor);
  await show('/tableau-de-bord', 'fr');
  await openMenu();
  await expect(trigger('groupSales')).toHaveAttribute('aria-expanded', String(!phone));
  expect(await ownerStored()).toEqual({ groupSales: phone });
});
