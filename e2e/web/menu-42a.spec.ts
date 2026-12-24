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
  groupStats: ['/statistiques', '/statistiques/classements', '/objectifs', '/rapports'],
  groupStock: [
    '/produits',
    '/achats',
    '/achats/dossiers',
    '/stock',
    '/stock/transferts',
    '/stock/vehicules',
  ],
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

// Phase 42c: the look of the sections, measured in the browser.
for (const locale of LOCALES) {
  test(`${locale}: titles above items, line under the icon, current page marked`, async () => {
    await freshMenu('/ventes', locale);
    await unfoldAll();
    // The sheet and the folding animations.
    await page.waitForTimeout(600);

    const look = await menu().evaluate((root) => {
      const style = (el: Element) => getComputedStyle(el);
      const titles = Array.from(root.querySelectorAll('nav [data-testid^="nav-group-"]'));
      const sections = titles.map((title) => {
        const square = title.querySelector(':scope > span')!.getBoundingClientRect();
        const list = title.closest('[data-slot="sidebar-group"]')!.querySelector('ul')!;
        const box = list.getBoundingClientRect();
        const left = parseFloat(style(list).borderLeftWidth);
        const right = parseFloat(style(list).borderRightWidth);
        const line = right > 0 ? box.right - right / 2 : box.left + left / 2;
        return {
          font: parseFloat(style(title).fontSize),
          height: title.getBoundingClientRect().height,
          left,
          right,
          offCentre: Math.abs(line - (square.left + square.width / 2)),
        };
      });
      const items = Array.from(
        root.querySelectorAll('nav a, [data-slot="sidebar-footer"] a[href="/parametres"]'),
      ).map((a) => ({
        href: a.getAttribute('href'),
        current: a.getAttribute('aria-current'),
        font: parseFloat(style(a).fontSize),
        height: a.getBoundingClientRect().height,
        weight: style(a).fontWeight,
        background: style(a).backgroundColor,
      }));
      return { sections, items };
    });

    expect(look.sections).toHaveLength(GROUPS.length);
    const largestItem = Math.max(...look.items.map((i) => i.font));
    for (const [index, section] of look.sections.entries()) {
      const name = GROUPS[index]!;
      expect(section.font, `${name}: title font`).toBeGreaterThan(largestItem);
      const [start, end] =
        locale === 'ar' ? [section.right, section.left] : [section.left, section.right];
      expect(start, `${name}: line on the start side`).toBeGreaterThan(0);
      expect(end, `${name}: no line on the other side`).toBe(0);
      expect(section.offCentre, `${name}: line under the icon centre`).toBeLessThanOrEqual(1);
      if (phone) expect(section.height, `${name}: title height`).toBeGreaterThanOrEqual(44);
    }
    if (phone) {
      for (const item of look.items) {
        expect(item.height, `${item.href}: item height`).toBeGreaterThanOrEqual(44);
      }
    }

    const current = look.items.filter((i) => i.current === 'page');
    expect(current.map((i) => i.href)).toEqual(['/ventes']);
    expect(current[0]!.weight).toBe('600');
    const at = look.items.findIndex((i) => i.current === 'page');
    for (const neighbour of [look.items[at - 1]!, look.items[at + 1]!]) {
      expect(current[0]!.background, `against ${neighbour.href}`).not.toBe(neighbour.background);
    }

    // The Ctrl K hint sits at the end of the search field, clear of the magnifier.
    const header = menu().locator('[data-slot="sidebar-header"]');
    const glass = (await header.locator('svg.lucide-search').boundingBox())!;
    const hint = (await header.locator('kbd').boundingBox())!;
    if (locale === 'ar') expect(hint.x + hint.width).toBeLessThan(glass.x);
    else expect(hint.x).toBeGreaterThan(glass.x + glass.width);

    // The placeholder is not cut: its text is narrower than the room inside the empty field.
    // (scrollWidth does not count a placeholder, so the text is measured; 10 % margin because the canvas
    // measure runs a little narrow against the drawn font: the old padding, 142 of 147 px, was cut.)
    await search().fill('');
    const fit = await search().evaluate((el: HTMLInputElement) => {
      const css = getComputedStyle(el);
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
      const room = el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
      return { text: ctx.measureText(el.placeholder).width, room };
    });
    expect(fit.text * 1.1, 'placeholder cut').toBeLessThanOrEqual(fit.room);

    if (!phone) {
      // The line under the logo and the line under the page title are one line.
      const logoRow = (await menu()
        .locator('[data-slot="sidebar-header"] > div')
        .first()
        .boundingBox())!;
      const bar = (await page.locator('header').first().boundingBox())!;
      expect(Math.abs(logoRow.y + logoRow.height - (bar.y + bar.height))).toBeLessThan(0.5);
    }
    await checkWidth();
    await shot('look', locale);

    if (!phone) {
      // The logo is in the middle of the icon rail.
      await page.keyboard.press('ControlOrMeta+b');
      await expect(search()).toHaveCount(0);
      await page.waitForTimeout(600);
      const rail = (await menu().boundingBox())!;
      const logo = (await menu()
        .locator('[data-slot="sidebar-header"] a > :first-child')
        .boundingBox())!;
      expect(Math.abs(logo.x + logo.width / 2 - (rail.x + rail.width / 2))).toBeLessThanOrEqual(1);
      await page.keyboard.press('ControlOrMeta+b');
      await expect(search()).toBeVisible();
    }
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
