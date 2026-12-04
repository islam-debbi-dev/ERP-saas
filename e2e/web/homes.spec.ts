/**
 * The homes of the superviseur and of the chef de zone, and the member page (phase 40f), in
 * Arabic (RTL) and French, at the width of the project (393 px on `mobile`, 360 px on
 * `mobile-360`, 1280 px on `desktop`): the figures are the API's, nothing scrolls sideways, no
 * text under 14 px in the new parts, long amounts stay in their card, the map and its list,
 * the counters, the month, who is refused, and the homes that did not change.
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDb } from '../lib/db.ts';
import { type Homes, PASSWORD, seedHomes, type Staff } from '../lib/homes-fixture.ts';
import { call } from '../lib/http.ts';
import { startSink } from '../lib/sentry-sink.ts';
import { expectNoHorizontalOverflow } from './mobile-helpers.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
const SHOTS_DIR =
  process.env['SHOTS_DIR'] ?? fileURLToPath(new URL('../artifacts/mobile/', import.meta.url));
const MESSAGES_DIR = fileURLToPath(new URL('../../apps/web/src/messages/', import.meta.url));
const TILE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

type Locale = 'ar' | 'fr';
type Words = Record<string, string>;
const labels = (locale: Locale) =>
  JSON.parse(readFileSync(join(MESSAGES_DIR, `${locale}.json`), 'utf8')) as Record<string, Words>;

interface Session {
  context: BrowserContext;
  page: Page;
  token: string;
}
interface Person {
  id: string;
  fullName: string;
  target: { percent: string | null; state: string | null };
}
interface Commune {
  code: number | null;
  level: string | null;
  point: object | null;
}
interface Home {
  strip: { measure: string }[];
  members: Person[];
  ranking: Person[];
  communes: Commune[];
  counters: Record<string, { count: number; link: string } | null>;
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
  // No test asks a tile server anything.
  await context.route(/tile\.openstreetmap\.org/, (r) =>
    r.fulfill({ contentType: 'image/png', body: TILE }),
  );
  await context.addCookies([{ name: 'NEXT_LOCALE', value: 'fr', url: WEB }]);
  const page = await context.newPage();
  let token = '';
  page.on('response', (r) => {
    if (!r.url().endsWith('/auth/login') || !r.ok()) return;
    void r.json().then((b: { accessToken: string }) => (token = b.accessToken));
  });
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
      // The login limiter (ten a minute per address), as in map-helpers.ts.
      if (attempt >= 2) throw err;
      await page.waitForTimeout(61_000);
    }
  }
  await page.waitForLoadState('networkidle');
  await expect.poll(() => token).not.toBe('');
  return { context, page, token };
}

const homeOf = async (s: Session) =>
  (await call<Home>(`/stats/home?period=${homes.period}`, { token: s.token })).body;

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
  return s.page;
}

const settled = (page: Page) =>
  expect(page.locator('main [aria-busy="true"], main [data-slot="skeleton"]')).toHaveCount(0);

const NEW_PARTS = '[data-testid="lead-home"], [data-testid="member-figures"]';

async function check(page: Page, name: string, locale: Locale): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await expectNoHorizontalOverflow(page, { soft: true });
  expect.soft(await smallText(page), `${name}: text under 14 px`).toEqual([]);
  expect.soft(await numberProblems(page), `${name}: numbers`).toEqual([]);
  await page.screenshot({
    path: join(SHOTS_DIR, `homes-${name}-${locale}-${page.viewportSize()!.width}.png`),
    fullPage: true,
  });
}

/** Every visible text under 14 px in the new parts; not the map's own credit line. */
const smallText = (page: Page): Promise<string[]> =>
  page.evaluate((parts) => {
    const out: string[] = [];
    for (const root of document.querySelectorAll(parts)) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const text = walker.currentNode.textContent!.trim();
        const el = walker.currentNode.parentElement!;
        if (!text || el.closest('.sr-only, .leaflet-control-container')) continue;
        if (el.getClientRects().length === 0) continue;
        const size = parseFloat(getComputedStyle(el).fontSize);
        if (size < 14) out.push(`${size}px "${text.slice(0, 40)}"`);
      }
      for (const el of root.querySelectorAll('[data-label]')) {
        const before = getComputedStyle(el, '::before');
        if (before.content !== 'none' && parseFloat(before.fontSize) < 14)
          out.push(`${before.fontSize} label "${el.getAttribute('data-label')}"`);
      }
    }
    return [...new Set(out)].slice(0, 10);
  }, NEW_PARTS);

/** Each number (`bdi`) of the new parts that leaves its card or line, or the screen. */
const numberProblems = (page: Page): Promise<string[]> =>
  page.evaluate((parts) => {
    const out: string[] = [];
    for (const root of document.querySelectorAll(parts)) {
      for (const b of root.querySelectorAll<HTMLElement>('bdi')) {
        if (b.getClientRects().length === 0 || b.closest('[data-scroll-x]')) continue;
        const r = b.getBoundingClientRect();
        const cards = '[data-testid="person-card"], [data-testid^="kpi-"], [data-testid="commune-row"]';
        for (const sel of [cards, 'p, li, td, th']) {
          const box = b.closest(sel)?.getBoundingClientRect();
          if (box && (r.left < box.left - 1 || r.right > box.right + 1))
            out.push(`out of its box: "${b.textContent}"`);
        }
        if (r.left < 0 || r.right > window.screen.width + 1)
          out.push(`off screen: "${b.textContent}"`);
      }
    }
    return out.slice(0, 10);
  }, NEW_PARTS);

for (const locale of ['ar', 'fr'] as const) {
  test(`superviseur home: strip, counters and one card per member, ${locale}`, async () => {
    const t = labels(locale);
    const answer = await homeOf(lead);
    const page = await open(lead, locale, '/tableau-de-bord');
    await settled(page);
    const home = page.getByTestId('lead-home');
    for (const card of answer.strip) {
      await expect(home.getByTestId(`kpi-${card.measure}`)).toBeVisible();
    }
    // The cards, in the order of the API, each with its state in words.
    const cards = home.getByTestId('home-members').getByTestId('person-card');
    await expect(cards).toHaveCount(answer.members.length);
    expect(answer.members.map((m) => m.target.state)).toEqual(
      expect.arrayContaining(['LATE', null]),
    );
    for (const [i, m] of answer.members.entries()) {
      const card = cards.nth(i);
      // Phase 41b: a truck or a post is the main line, the person a small line under it.
      const main = m.carrier.kind === 'person' ? m.fullName : (m.carrier.labels?.[locale] ?? m.carrier.label);
      await expect(card.getByTestId('person-name')).toHaveText(main);
      if (m.target.state) {
        await expect(card.getByTestId('kpi-state')).toHaveText(t['kpi']![`state_${m.target.state}`]!);
      } else await expect(card.getByTestId('kpi-state')).toHaveCount(0);
    }
    const gamma = cards.filter({ hasText: homes.gamma.name });
    await expect(gamma).toContainText(t['kpi']!['noObjectif']!);
    const alpha = cards.filter({ hasText: homes.alpha.name });
    await expect(alpha.getByTestId('person-product')).toHaveCount(2);
    await expect(alpha.getByTestId('person-visits')).toContainText(t['home']!['visits']!);
    // The work of the day stayed.
    await expect(page.locator('#todo-title')).toBeVisible();
    await check(page, 'supervisor', locale);
  });

  test(`superviseur home: the counters open their lists, ${locale}`, async () => {
    const answer = await homeOf(lead);
    for (const kind of ['ordersToAssign', 'clientsWithoutCommune'] as const) {
      const counter = answer.counters[kind];
      const page = await open(lead, locale, '/tableau-de-bord');
      await settled(page);
      const card = page.getByTestId(`counter-${kind}`);
      if (!counter) {
        await expect(card).toHaveCount(0);
        continue;
      }
      await expect(card.getByTestId('kpi-number')).toHaveText(String(counter.count));
      await card.click();
      await page.waitForURL((url) => `${url.pathname}${url.search}`.startsWith(counter.link));
    }
    expect(answer.counters['ordersToAssign']?.count).toBe(1);
  });

  test(`chef de zone home: ranking, communes, map and list, ${locale}`, async () => {
    const t = labels(locale);
    const answer = await homeOf(chef);
    const page = await open(chef, locale, '/tableau-de-bord');
    await settled(page);
    const ranking = page.getByTestId('home-ranking').getByTestId('person-card');
    await expect(ranking).toHaveCount(answer.ranking.length);
    for (const [i, p] of answer.ranking.entries()) {
      const main = p.carrier.kind === 'person' ? p.fullName : (p.carrier.labels?.[locale] ?? p.carrier.label);
      await expect(ranking.nth(i).getByTestId('person-name')).toHaveText(main);
    }
    expect(answer.ranking.map((p) => p.fullName)).toContain(homes.direct.name);

    // Every commune is in the list, with its level in words.
    const part = page.getByTestId('home-communes');
    await expect(part).toContainText(t['home']!['communesHelp']!);
    const rows = part.getByTestId('commune-row');
    await expect(rows).toHaveCount(answer.communes.length);
    expect(answer.communes.map((c) => c.level)).toEqual(
      expect.arrayContaining(['ABOVE', 'NEAR', 'BELOW', null]),
    );
    for (const [i, c] of answer.communes.entries()) {
      await expect(rows.nth(i).getByTestId('commune-level')).toHaveText(
        t['home']![`level_${c.level ?? 'NONE'}`]!,
      );
    }
    await expect(rows.filter({ hasText: t['home']!['noCommune']! })).toHaveCount(1);

    // Only those with a point are on the map, and the page says how many are not.
    const drawn = answer.communes.filter((c) => c.point);
    expect(drawn).toHaveLength(homes.points.length);
    const markers = part.locator('.leaflet-marker-icon');
    await expect(markers).toHaveCount(drawn.length);
    await expect(part.getByTestId('map-list-only')).toBeVisible();
    // A tap, and the keyboard, show the name, both amounts and the %.
    for (const how of ['tap', 'key'] as const) {
      const title = (await markers.first().getAttribute('title'))!;
      const name = title.slice(0, title.lastIndexOf(', '));
      if (how === 'tap') await markers.first().click();
      else {
        await markers.last().focus();
        await page.keyboard.press('Enter');
      }
      const box = part.getByTestId('map-selected');
      if (how === 'tap') await expect(box).toContainText(name);
      await expect(box.getByTestId('commune-current')).toBeVisible();
      await expect(box.getByTestId('commune-previous')).toBeVisible();
      await expect(box.getByTestId('commune-percent')).toBeVisible();
      await expect(box.getByTestId('commune-level')).toBeVisible();
    }
    await check(page, 'chef', locale);
  });

  test(`chef de zone home without the client map: the list alone, ${locale}`, async () => {
    const t = labels(locale);
    await chef.page.route(/\/stats\/home/, async (r) => {
      const response = await r.fetch();
      const body = (await response.json()) as { communes: Commune[] };
      await r.fulfill({
        response,
        json: {
          ...body,
          mapAvailable: false,
          communes: body.communes.map((c) => ({ ...c, point: null })),
        },
      });
    });
    try {
      const page = await open(chef, locale, '/tableau-de-bord');
      await settled(page);
      await expect(page.getByTestId('map-unavailable')).toHaveText(t['home']!['mapUnavailable']!);
      await expect(page.locator('.leaflet-container')).toHaveCount(0);
      await expect(page.getByTestId('commune-row').first()).toBeVisible();
    } finally {
      await chef.page.unrouteAll({ behavior: 'wait' });
    }
  });

  test(`month change, error with retry and empty homes, ${locale}`, async ({ browser }, info) => {
    const t = labels(locale);
    const page = await open(lead, locale, '/tableau-de-bord');
    await settled(page);
    await page.getByRole('button', { name: t['kpi']!['previousMonth']!, exact: true }).click();
    await expect(page).toHaveURL(/period=\d{4}-\d{2}/);
    await expect(page).not.toHaveURL(new RegExp(`period=${homes.period}`));
    await settled(page);
    await expect(page.getByTestId('kpi-caTtc')).toContainText(t['kpi']!['noObjectif']!);

    await page.route(/\/stats\/home/, (r) => r.abort());
    await page.goto('/tableau-de-bord');
    const retry = page.getByTestId('lead-home').getByRole('button', { name: t['common']!['retry']! });
    await expect(retry).toBeVisible({ timeout: 30_000 });
    await page.unrouteAll({ behavior: 'wait' });
    await retry.click();
    await expect(page.getByTestId('kpi-caTtc')).toBeVisible();

    // A superviseur with nobody yet.
    const alone = await signIn(browser, homes.alone.email, info.project.use);
    try {
      const empty = await open(alone, locale, '/tableau-de-bord');
      await settled(empty);
      await expect(empty.getByText(t['home']!['noMembers']!, { exact: true })).toBeVisible();
      await check(empty, 'empty', locale);
    } finally {
      await alone.context.close();
    }
  });

  test(`a member card opens his page: figures, products, routes and zone, ${locale}`, async () => {
    const t = labels(locale);
    let page = await open(lead, locale, '/tableau-de-bord');
    await settled(page);
    await page.getByTestId('person-card').filter({ hasText: homes.alpha.name }).click();
    await page.waitForURL(new RegExp(`/equipe/${homes.alpha.id}\\?period=${homes.period}`));
    await settled(page);
    await expect(page.locator('h1')).toContainText(homes.alpha.name);
    await expect(page.getByTestId('kpi-caTtc')).toBeVisible();
    const products = page.getByTestId('member-products');
    await expect(products.locator('tbody tr')).toHaveCount(2);
    if (page.viewportSize()!.width >= 768) {
      await expect(products.locator('thead')).toContainText(t['memberPage']!['caisses_leftPerDay']!);
      // The last DA column is on the screen, not behind a scroll of the table.
      const hidden = await products
        .locator('[data-scroll-x]')
        .evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(hidden, 'px of the table out of sight').toBeLessThanOrEqual(1);
    } else {
      // A card per product, with the name of each line.
      await expect(products.locator('thead')).not.toBeInViewport();
      await expect(
        products.locator(`[data-label="${t['memberPage']!['da_leftPerDay']!}"]`).first(),
      ).toBeVisible();
    }
    await expect(page.getByTestId('member-families').locator('tbody tr')).toHaveCount(2);
    await expect(page.getByTestId('member-zone')).toBeVisible();
    await check(page, 'member', locale);

    // His days, newest first; a tap opens that day of the route.
    const days = page.getByTestId('member-route-day');
    const dates = await days.evaluateAll((l) => l.map((e) => e.getAttribute('data-date')!));
    expect(dates).toEqual([...dates].sort().reverse());
    expect(dates.some((d) => d > homes.today)).toBe(true);
    const day = page.locator(`[data-testid="member-route-day"][data-date="${homes.today}"]`);
    await expect(day).toContainText(t['memberPage']!['day_today']!);
    await day.getByRole('link').click();
    await page.waitForURL(new RegExp(`/tournees/.+\\?jour=${homes.today}`));
    await expect(page.getByTestId('route-day')).toBeVisible();

    page = await open(lead, locale, `/equipe/${homes.alpha.id}`);
    await settled(page);
    await page.getByRole('button', { name: t['kpi']!['previousMonth']!, exact: true }).click();
    await expect(page).toHaveURL(/period=/);
    await settled(page);
    await expect(page.getByTestId('kpi-caTtc')).toBeVisible();
  });

  test(`a member of another team is refused in words, ${locale}`, async () => {
    const t = labels(locale);
    const page = await open(lead, locale, `/equipe/${homes.delta.id}`);
    await expect(page.getByText(t['nav']!['forbiddenTitle']!, { exact: true })).toBeVisible();
    await expect(page.locator('main')).not.toContainText(homes.delta.name);
    await expect(page.getByTestId('kpi-caTtc')).toHaveCount(0);
    await expect(page.getByTestId('member-zone')).toHaveCount(0);
    await check(page, 'refused', locale);
  });

  test(`very long amounts stay inside their card, ${locale}`, async () => {
    for (const [value, shown] of [
      ['61061507.00', '61 061 507,00 DA'],
      ['1061061507.00', '1 061 061 507,00 DA'],
    ] as const) {
      for (const s of [lead, chef]) {
        await s.page.route(/\/stats\/(home|members)/, async (r) => {
          const response = await r.fetch();
          // Every amount becomes the long one; `lat` and `lng` are numbers and stay.
          const body = (await response.text()).replace(/"-?\d+\.\d\d"/g, `"${value}"`);
          await r.fulfill({ response, body });
        });
      }
      try {
        for (const [s, path, name] of [
          [lead, '/tableau-de-bord', 'long-supervisor'],
          [chef, '/tableau-de-bord', 'long-chef'],
          [lead, `/equipe/${homes.alpha.id}`, 'long-member'],
        ] as const) {
          const page = await open(s, locale, path);
          await settled(page);
          const number = page.getByTestId('kpi-caTtc').getByTestId('kpi-number');
          expect((await number.innerText()).replace(/\s+/g, ' ').trim()).toBe(shown);
          await check(page, `${name}-${value.length}`, locale);
        }
      } finally {
        for (const s of [lead, chef]) await s.page.unrouteAll({ behavior: 'wait' });
      }
    }
  });

  test(`dark mode: both homes, ${locale}`, async () => {
    for (const [s, name] of [
      [lead, 'dark-supervisor'],
      [chef, 'dark-chef'],
    ] as const) {
      await open(s, locale, '/tableau-de-bord');
      await s.page.evaluate(() => localStorage.setItem('theme', 'dark'));
      try {
        const page = await open(s, locale, '/tableau-de-bord');
        await settled(page);
        await expect(page.locator('html')).toHaveClass(/dark/);
        await expect(page.getByTestId('person-card').first()).toBeVisible();
        await check(page, name, locale);
      } finally {
        await s.page.evaluate(() => localStorage.setItem('theme', 'light'));
      }
    }
  });

  test(`the sales figures of the old home are one tap away, ${locale}`, async () => {
    const t = labels(locale);
    const page = await open(lead, locale, '/tableau-de-bord');
    await settled(page);
    await page.getByRole('button', { name: t['home']!['moreFigures']!, exact: true }).click();
    await expect(page.getByText(t['dashboard']!['salesToday']!, { exact: true })).toBeVisible();
    // Phase 41b: a superviseur has top trucks, no top clients.
    await expect(page.getByText(t['dashboard']!['topTrucks']!, { exact: true })).toBeVisible();
    await expect(page.getByText(t['dashboard']!['topClients']!, { exact: true })).toHaveCount(0);
    await settled(page);
    await expectNoHorizontalOverflow(page);
  });

  test(`owner and seller homes did not change, ${locale}`, async ({ browser }, info) => {
    const t = labels(locale);
    const owner: Pick<Staff, 'email'> = homes.fixture.session;
    for (const who of [owner, homes.alpha]) {
      const s = await signIn(browser, who.email, info.project.use);
      try {
        const page = await open(s, locale, '/tableau-de-bord');
        await settled(page);
        await expect(page.getByTestId('lead-home')).toHaveCount(0);
        await expect(
          page.getByRole('button', { name: t['dashboard']!['organise']!, exact: true }),
        ).toBeVisible();
        await expect(page.getByText(t['dashboard']!['salesToday']!, { exact: true })).toBeVisible();
        // Leaflet is for the chef's home: nothing of it is loaded here.
        expect(
          await page.evaluate(() => document.querySelectorAll('.leaflet-container').length),
        ).toBe(0);
      } finally {
        await s.context.close();
      }
    }
  });
}

/**
 * The middle of a commune comes from client positions: like the phase 35 map
 * (position-privacy.spec.ts), it stays in the memory of the page. The Sentry part needs a web
 * built with NEXT_PUBLIC_SENTRY_DSN=http://t35@localhost:3099/2 and HOMES_SENTRY=1, which
 * makes an empty sink a failure.
 */
test('the points of the map: not in the URL, the storage, a third party or Sentry', async () => {
  const needles = homes.points.flatMap((p) => [
    String(p.lat),
    String(p.lng),
    String(p.lat).slice(0, 7),
    String(p.lng).slice(0, 6),
  ]);
  const has = (s: string | null | undefined): boolean => !!s && needles.some((n) => s.includes(n));
  const sink = process.env['HOMES_SENTRY'] ? await startSink(3099) : null;
  const requests: { url: string; body: string | null }[] = [];
  const logs: string[] = [];
  const { page, context } = chef;
  const onRequest = (r: { url(): string; postData(): string | null }) =>
    requests.push({ url: r.url(), body: r.postData() });
  const onLog = (m: { text(): string }) => logs.push(m.text());
  page.on('request', onRequest);
  page.on('console', onLog);
  try {
    // The answer really carries them, else nothing is tested.
    const answer = page.waitForResponse((r) => r.url().includes('/stats/home') && r.ok());
    await open(chef, 'fr', '/tableau-de-bord');
    expect(has(await (await answer).text()), 'the points are in the answer').toBe(true);
    await settled(page);
    const map = page.locator('.leaflet-container');
    await map.scrollIntoViewIfNeeded();
    await page.locator('.leaflet-marker-icon').first().click();
    await expect(page.getByTestId('map-selected')).toBeVisible();
    for (let i = 0; i < 8; i++) {
      const zoomIn = page.locator('.leaflet-control-zoom-in');
      if ((await zoomIn.getAttribute('aria-disabled')) === 'true') break;
      await zoomIn.click();
      await page.waitForTimeout(350);
    }
    const box = (await map.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 40, { steps: 5 });
    await page.mouse.up();
    // An unrelated browser error: Sentry sends it with the breadcrumbs of what came before.
    await page.evaluate(() => {
      setTimeout(() => {
        throw new Error('homes probe error');
      }, 0);
    });
    await page.waitForTimeout(1500);
    const urlOnMap = page.url();
    await open(chef, 'fr', '/clients');
    await page.waitForTimeout(2000);

    const storage = await page.evaluate(async () => {
      const cached: string[] = [];
      for (const n of await caches.keys())
        for (const r of await (await caches.open(n)).keys()) cached.push(r.url);
      return {
        kept: JSON.stringify([{ ...localStorage }, { ...sessionStorage }]),
        idb: (await indexedDB.databases()).map((d) => d.name),
        cached,
      };
    });
    expect.soft(has(urlOnMap), 'page URL').toBe(false);
    expect.soft(has(storage.kept), 'localStorage or sessionStorage').toBe(false);
    expect.soft(storage.idb, 'an IndexedDB database').toEqual([]);
    expect.soft(storage.cached.filter(has), 'Cache Storage').toEqual([]);
    expect.soft((await context.cookies()).filter((c) => has(c.value)), 'cookie').toEqual([]);
    expect.soft(logs.filter(has), 'console').toEqual([]);
    expect.soft(requests.filter((r) => has(r.url) || has(r.body)), 'any request').toEqual([]);
    // The tiles asked stay coarse: a tile address never points at one client.
    const zooms = requests
      .filter((r) => r.url.includes('tile.openstreetmap.org'))
      .map((r) => Number(new URL(r.url).pathname.split('/')[1]));
    expect(zooms.length, 'tiles were asked').toBeGreaterThan(0);
    expect.soft(Math.max(...zooms)).toBeLessThanOrEqual(11);
    if (sink) {
      expect.soft(sink.bodies.length, 'Sentry was on in the browser').toBeGreaterThan(0);
      expect.soft(sink.bodies.some(has), 'Sentry envelope').toBe(false);
    }
  } finally {
    page.off('request', onRequest);
    page.off('console', onLog);
    await sink?.close();
  }
});
