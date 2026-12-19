/**
 * Page "Classements" (phase 42b) in a real browser, on the test 37 stats seed plus the data
 * of rankings-data.ts (a chef de zone, 27 clients with a sale this month). Project config:
 * rankings.playwright.config.ts (360 x 640, 393 x 852, 1280 x 800, device scale 2).
 *
 * Each test runs in `ar` (RTL) and `fr`. November 2026 is "lastMonth" while the machine date
 * is in December 2026 and holds the seed's figures; the current month holds the 27 clients.
 * Screenshots go to SHOTS_DIR (default e2e/artifacts/rankings-42b/).
 */
import {
  type Browser,
  type BrowserContext,
  expect,
  type Page,
  test,
  type TestInfo,
} from '@playwright/test';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { apiAs, prepareRankingsData, type RankingsData } from './rankings-data.ts';
import { overflowProblems } from './mobile-helpers.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
type Lang = 'ar' | 'fr';
const LANGS: Lang[] = ['ar', 'fr'];
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const SHOTS = process.env['SHOTS_DIR'] ?? here('../artifacts/rankings-42b/');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(here('../.auth/'), { recursive: true });

type Messages = Record<string, Record<string, string>>;
const messages = (lang: Lang): Messages =>
  JSON.parse(readFileSync(here(`../../apps/web/src/messages/${lang}.json`), 'utf8')) as Messages;

/** The seed's month (November 2026) while the machine date is in December 2026. */
const NOV = 'period=lastMonth';
const RAW_KEY =
  /\b(?:rankings|stats|nav|common|dashboard)\.[A-Za-z][A-Za-z0-9_]*\b|MISSING_MESSAGE|\bundefined\b|\[object Object\]/;

interface Session {
  context: BrowserContext;
  page: Page;
  problems: string[];
  close: () => Promise<void>;
}
type Who = 'owner' | 'supervisor' | 'chef';

let data: RankingsData;
const creds = (who: Who): { email: string; password: string } =>
  who === 'chef'
    ? { email: data.chef.email, password: data.password }
    : { email: data.a.users[who]!.email, password: data.a.password };

test.beforeAll(async () => {
  data = await prepareRankingsData();
});

/** One signed-in browser. The login is kept in a state file (git-ignored) and saved again on close. */
async function open(
  browser: Browser,
  info: TestInfo,
  who: Who,
  lang: Lang,
  extra: { dark?: boolean } = {},
): Promise<Session> {
  const u = info.project.use;
  const stateFile = here(`../.auth/p42-state-${data.a.tenantId}-${who}.json`);
  const make = async (withState: boolean): Promise<Session> => {
    const context = await browser.newContext({
      viewport: u.viewport,
      screen: u.screen,
      userAgent: u.userAgent,
      deviceScaleFactor: u.deviceScaleFactor,
      isMobile: u.isMobile,
      hasTouch: u.hasTouch,
      baseURL: WEB,
      locale: lang,
      ...(withState ? { storageState: stateFile } : {}),
    });
    await context.addCookies([{ name: 'NEXT_LOCALE', value: lang, url: WEB }]);
    // The login state keeps localStorage: always set the theme, never inherit it.
    const theme = extra.dark ? 'dark' : 'light';
    await context.addInitScript((t) => localStorage.setItem('theme', t), theme);
    const page = await context.newPage();
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('response', (r) => {
      if (r.status() >= 500) problems.push(`HTTP ${r.status()} ${r.request().method()} ${r.url()}`);
    });
    const close = async () => {
      await context.storageState({ path: stateFile }).catch(() => undefined);
      await context.close();
    };
    return { context, page, problems, close };
  };
  if (existsSync(stateFile)) {
    const s = await make(true);
    await s.page.goto('/stock');
    await s.page.waitForLoadState('networkidle');
    if (!s.page.url().includes('/login')) return s;
    await s.context.close();
  }
  const s = await make(false);
  const { email, password } = creds(who);
  for (let attempt = 0; ; attempt++) {
    await s.page.goto('/login');
    await s.page.locator('#identifier').fill(email);
    await s.page.locator('#password').fill(password);
    await s.page.locator('form button[type="submit"]').click();
    try {
      await s.page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 15_000 });
      break;
    } catch (err) {
      if (attempt >= 2) throw err;
      await s.page.waitForTimeout(61_000);
    }
  }
  await s.page.waitForLoadState('networkidle');
  s.problems.length = 0;
  return s;
}

const isPhone = (info: TestInfo) => (info.project.use.viewport?.width ?? 0) < 768;
const width = (info: TestInfo) => info.project.use.viewport?.width ?? 0;

async function openRankings(page: Page, query = ''): Promise<void> {
  await page.goto(`/statistiques/classements${query ? `?${query}` : ''}`);
  await page.locator('h1').first().waitFor();
  await expect(page.locator('[data-testid^="board-"]').first()).toBeVisible();
  await page.waitForLoadState('networkidle');
}

const boardIds = (page: Page) =>
  page
    .locator('section[data-testid^="board-"]')
    .evaluateAll((els) => els.map((el) => (el.getAttribute('data-testid') ?? '').slice(6)));

const shot = async (page: Page, name: string) => {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}${name}.png` });
};

/** "8 290,33 DA" to 8290.33 (the figure, whatever the grouping spaces are). */
const amount = (text: string): number => Number(text.replace(/[^\d,]/g, '').replace(',', '.'));

for (const lang of LANGS) {
  test.describe(`rankings ${lang}`, () => {
    test(`${lang}: layout, no sideways scroll, no raw key, rows tall enough`, async ({
      browser,
    }, info) => {
      const phone = isPhone(info);
      const s = await open(browser, info, 'owner', lang);
      try {
        await openRankings(s.page, NOV);
        expect(await overflowProblems(s.page), 'sideways scroll').toEqual([]);
        const text = await s.page.locator('main').innerText();
        expect(text.match(RAW_KEY), 'raw i18n key').toBeNull();

        // Every title is the translated one, none is cut.
        const m = messages(lang)['rankings']!;
        for (const board of await boardIds(s.page)) {
          const heading = s.page.locator(`#board-title-${board}`);
          await expect(heading).toHaveText(m[`board_${board}`]!);
        }
        const cut = await s.page.evaluate(() =>
          Array.from(
            document.querySelectorAll<HTMLElement>(
              '[data-testid^="board-"] *, [role="group"] button',
            ),
          )
            .filter((el) => {
              const cs = getComputedStyle(el);
              const hides = cs.overflowX !== 'visible' || cs.textOverflow === 'ellipsis';
              return (
                hides &&
                !el.classList.contains('sr-only') &&
                el.offsetParent !== null &&
                (el.scrollWidth > el.clientWidth + 1 ||
                  (cs.overflowY !== 'visible' && el.scrollHeight > el.clientHeight + 1))
              );
            })
            .map(
              (el) =>
                `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} "${(el.textContent ?? '').trim().slice(0, 40)}" in ${el.closest('[data-testid]')?.getAttribute('data-testid') ?? 'page'}`,
            ),
        );
        expect(cut, 'cut text').toEqual([]);

        // Every bar of a board runs on the same track, whatever the amount beside it.
        const tracks = await s.page
          .locator('section[data-testid^="board-"]')
          .evaluateAll((els) =>
            els.map((el) => [
              ...new Set(
                Array.from(el.querySelectorAll('[data-testid="rank-bar-track"]')).map((t) =>
                  Math.round(t.getBoundingClientRect().width),
                ),
              ),
            ]),
          );
        for (const widths of tracks)
          expect(widths.length, 'one track width per board').toBeLessThanOrEqual(1);

        if (phone) {
          const heights = await s.page
            .locator('[data-testid="rank-row"]')
            .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
          expect(heights.length).toBeGreaterThan(10);
          expect(Math.min(...heights), 'row height on a phone').toBeGreaterThanOrEqual(44);
          const seeAll = await s.page
            .getByRole('button', { name: m['seeAll']! })
            .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
          for (const h of seeAll) expect(h).toBeGreaterThanOrEqual(44);
        }

        // Columns: two cards side by side at 1280, one column on a phone.
        const lefts = await s.page
          .locator('section[data-testid^="board-"]')
          .evaluateAll((els) => [
            ...new Set(els.map((el) => Math.round(el.getBoundingClientRect().left))),
          ]);
        expect(lefts.length, `columns at ${width(info)} px`).toBe(width(info) >= 1280 ? 2 : 1);

        // The period line and the page header are in the language of the page.
        await expect(s.page.locator('h1').first()).toHaveText(m['title']!);
        expect(s.problems).toEqual([]);
      } finally {
        await s.close();
      }
    });

    test(`${lang}: boards of owner, chef de zone and superviseur`, async ({ browser }, info) => {
      const expected: Record<Who, { has: string[]; not: string[] }> = {
        owner: {
          has: ['trucks', 'supervisorPosts', 'areaPosts', 'products', 'families', 'clients'],
          not: [],
        },
        chef: {
          has: ['trucks', 'supervisorPosts', 'products', 'families', 'communes', 'wilayas'],
          not: ['clients', 'areaPosts'],
        },
        supervisor: {
          has: ['trucks', 'products', 'families', 'communes', 'wilayas'],
          not: ['clients', 'areaPosts', 'supervisorPosts'],
        },
      };
      for (const who of ['owner', 'chef', 'supervisor'] as Who[]) {
        const s = await open(browser, info, who, lang);
        try {
          await openRankings(s.page, NOV);
          const ids = await boardIds(s.page);
          for (const id of expected[who].has) expect(ids, `${who} sees ${id}`).toContain(id);
          for (const id of expected[who].not)
            expect(ids, `${who} does not see ${id}`).not.toContain(id);
          expect(s.problems).toEqual([]);
        } finally {
          await s.close();
        }
      }
    });

    test(`${lang}: a truck row has the CA of by-vehicle and opens its link`, async ({
      browser,
    }, info) => {
      const s = await open(browser, info, 'owner', lang);
      try {
        const o = creds('owner');
        const byVehicle = await apiAs<{
          rows: {
            vehicle: { id: string } | null;
            cells: { measure: string; value: string | null }[];
          }[];
        }>(o.email, o.password, '/stats/distribution/by-vehicle?from=2026-11-01&to=2026-11-30');
        const ca = new Map<string, number>();
        for (const r of byVehicle.rows) {
          const cell = r.cells.find((c) => c.measure === 'caTtc');
          if (r.vehicle && cell?.value) ca.set(r.vehicle.id, Number(cell.value));
        }
        await openRankings(s.page, NOV);
        const rows = s.page.locator('[data-testid="board-trucks"] [data-testid="rank-row"]');
        const count = await rows.count();
        expect(count).toBeGreaterThan(1);
        const seen: string[] = [];
        for (let i = 0; i < count; i++) {
          const row = rows.nth(i);
          const href = (await row.locator('a').first().getAttribute('href')) ?? '';
          const id = new URL(href, WEB).searchParams.get('warehouseId') ?? '';
          const shown = amount(await row.getByTestId('rank-value').innerText());
          expect(ca.has(id), `truck ${id} is in by-vehicle`).toBe(true);
          expect(shown, `truck ${id} CA on the board`).toBeCloseTo(ca.get(id)!, 2);
          seen.push(id);
        }
        expect(new Set(seen).size, 'every truck once').toBe(seen.length);

        // Tapping the first row goes to the list of its sales.
        const first = rows.first();
        const href = (await first.locator('a').first().getAttribute('href'))!;
        await first.locator('a').first().click();
        await s.page.waitForURL((url) => url.pathname === new URL(href, WEB).pathname);
        expect(new URL(s.page.url()).searchParams.get('warehouseId')).toBe(
          new URL(href, WEB).searchParams.get('warehouseId'),
        );
        await s.page.locator('h1').first().waitFor();
        expect(s.problems).toEqual([]);
      } finally {
        await s.close();
      }
    });

    test(`${lang}: "Voir tout" lists every row once, Esc closes, focus returns`, async ({
      browser,
    }, info) => {
      const s = await open(browser, info, 'owner', lang);
      try {
        const m = messages(lang)['rankings']!;
        await openRankings(s.page);
        const card = s.page.getByTestId('board-clients');
        await expect(card.getByTestId('rank-row')).toHaveCount(10);
        const button = card.getByRole('button', { name: m['seeAll']! });
        await button.click();
        const dialog = s.page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole('heading')).toContainText(m['board_clients']!);
        // 25 rows on the first page, then the next page.
        await expect(dialog.getByTestId('rank-row')).toHaveCount(25);
        if (lang === 'fr' && isPhone(info) && width(info) === 393)
          await shot(s.page, 'sheet-fr-393');
        await dialog.getByRole('button', { name: m['loadMore']! }).click();
        await expect(dialog.getByRole('button', { name: m['loadMore']! })).toHaveCount(0);
        const rows = dialog.getByTestId('rank-row');
        const total = await rows.count();
        expect(total).toBeGreaterThanOrEqual(28);
        const ranks = await dialog.getByTestId('rank-number').allInnerTexts();
        expect(ranks.map((r) => Number(r.replace(/\D/g, '')))).toEqual(
          Array.from({ length: total }, (_, i) => i + 1),
        );
        const labels = await rows.evaluateAll((els) =>
          els.map((el) => el.querySelector('bdi')?.textContent?.trim() ?? ''),
        );
        expect(new Set(labels).size, 'every client once').toBe(total);
        await expect(dialog.getByText(`${total}`).first()).toBeVisible();

        await s.page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect(button).toBeFocused();
        expect(s.problems).toEqual([]);
      } finally {
        await s.close();
      }
    });

    test(`${lang}: period switch updates the URL and the boards, reload keeps it`, async ({
      browser,
    }, info) => {
      const s = await open(browser, info, 'owner', lang);
      try {
        const ts = messages(lang)['stats']!;
        await openRankings(s.page);
        const clients = s.page.getByTestId('board-clients');
        await expect(clients.getByTestId('rank-row')).toHaveCount(10);
        const before = await clients.getByTestId('rank-value').first().innerText();

        await s.page.getByRole('button', { name: ts['period_lastMonth']!, exact: true }).click();
        await expect.poll(() => new URL(s.page.url()).searchParams.get('period')).toBe('lastMonth');
        // November has the six clients of the seed: no "Voir tout", another top client.
        await expect(clients.getByTestId('rank-row')).toHaveCount(6);
        await expect(
          clients.getByRole('button', { name: messages(lang)['rankings']!['seeAll']! }),
        ).toHaveCount(0);
        const after = await clients.getByTestId('rank-value').first().innerText();
        expect(after).not.toBe(before);

        await s.page.reload();
        await expect(s.page.getByTestId('board-clients').getByTestId('rank-row')).toHaveCount(6);
        expect(new URL(s.page.url()).searchParams.get('period')).toBe('lastMonth');
        await expect(
          s.page.getByRole('button', { name: ts['period_lastMonth']!, exact: true }),
        ).toHaveAttribute('aria-pressed', 'true');

        // Back to the month: the default period leaves the URL.
        await s.page.getByRole('button', { name: ts['period_month']!, exact: true }).click();
        await expect(s.page.getByTestId('board-clients').getByTestId('rank-row')).toHaveCount(10);
        expect(new URL(s.page.url()).searchParams.get('period')).toBeNull();
        expect(s.problems).toEqual([]);
      } finally {
        await s.close();
      }
    });

    test(`${lang}: menu item under Statistiques, active on its page`, async ({ browser }, info) => {
      const s = await open(browser, info, 'owner', lang);
      try {
        const phone = isPhone(info);
        await openRankings(s.page, NOV);
        if (phone) await s.page.locator('[data-slot="sidebar-trigger"]').click();
        const menu = s.page.locator(
          phone ? '[data-sidebar="sidebar"][data-mobile="true"]' : '[data-slot="sidebar-inner"]',
        );
        await expect(menu.getByTestId('nav-search')).toBeVisible();
        const nav = menu.locator('nav');
        const stats = nav.locator('a[href="/statistiques"]');
        const rankings = nav.locator('a[href="/statistiques/classements"]');
        await expect(rankings).toBeVisible();
        await expect(rankings).toHaveAttribute('aria-current', 'page');
        await expect(stats).not.toHaveAttribute('aria-current', 'page');
        await expect(rankings).toHaveText(messages(lang)['nav']!['rankings']!);

        // Same section as Statistiques: after its title, before the next title.
        const order = await nav
          .locator('[data-testid^="nav-group-"], a')
          .evaluateAll((els) =>
            els.map((el) => el.getAttribute('data-testid') ?? el.getAttribute('href') ?? ''),
          );
        const g = order.indexOf('nav-group-groupStats');
        const a = order.indexOf('/statistiques');
        const b = order.indexOf('/statistiques/classements');
        expect(g).toBeGreaterThanOrEqual(0);
        expect(a).toBeGreaterThan(g);
        expect(b).toBe(a + 1);
        const next = order.findIndex((k, i) => i > g && k.startsWith('nav-group-'));
        if (next >= 0) expect(b).toBeLessThan(next);

        // And on /statistiques it is the other way round.
        await s.page.goto('/statistiques');
        await s.page.locator('h1').first().waitFor();
        if (phone) await s.page.locator('[data-slot="sidebar-trigger"]').click();
        await expect(menu.locator('nav a[href="/statistiques"]')).toHaveAttribute(
          'aria-current',
          'page',
        );
        await expect(menu.locator('nav a[href="/statistiques/classements"]')).not.toHaveAttribute(
          'aria-current',
          'page',
        );
      } finally {
        await s.close();
      }
    });
  });
}

test('dark mode at 1280: text readable, bars visible', async ({ browser }, info) => {
  test.skip(width(info) !== 1280, 'dark mode is checked at 1280 only');
  const s = await open(browser, info, 'owner', 'fr', { dark: true });
  try {
    await openRankings(s.page, NOV);
    await expect(s.page.locator('html')).toHaveClass(/dark/);
    const report = await s.page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      // Any CSS colour (oklch, color-mix...) to RGBA through the canvas.
      const rgba = (css: string): [number, number, number, number] => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = '#000';
        ctx.fillStyle = css;
        ctx.fillRect(0, 0, 1, 1);
        const d = ctx.getImageData(0, 0, 1, 1).data;
        return [d[0]!, d[1]!, d[2]!, d[3]! / 255];
      };
      const over = (top: number[], bottom: number[]) => {
        const a = top[3]!;
        return [0, 1, 2].map((i) => top[i]! * a + bottom[i]! * (1 - a));
      };
      const background = (el: Element): number[] => {
        const layers: number[][] = [];
        for (let n: Element | null = el; n; n = n.parentElement) {
          const c = rgba(getComputedStyle(n).backgroundColor);
          if (c[3]! > 0) {
            layers.push(c);
            if (c[3] === 1) break;
          }
        }
        return layers.reduceRight(
          (under, c) => (under ? [...over(c, under), 1] : c) as number[],
          null as unknown as number[],
        );
      };
      const lum = (c: number[]) => {
        const f = (v: number) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * f(c[0]!) + 0.7152 * f(c[1]!) + 0.0722 * f(c[2]!);
      };
      const ratio = (a: number[], b: number[]) => {
        const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
        return (hi! + 0.05) / (lo! + 0.05);
      };
      const texts = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[data-testid="rank-row"] bdi, [data-testid="rank-row"] span, h2',
        ),
      ).filter((el) => el.children.length === 0 && (el.textContent ?? '').trim());
      let worstText = 99;
      let worst = '';
      for (const el of texts) {
        const fg = rgba(getComputedStyle(el).color);
        const bg = background(el);
        const r = ratio(over(fg, bg), bg);
        if (r < worstText) {
          worstText = r;
          worst = `${el.tagName} "${(el.textContent ?? '').trim().slice(0, 30)}"`;
        }
      }
      const bar = document.querySelector('[data-testid="rank-bar"]')!;
      const track = document.querySelector('[data-testid="rank-bar-track"]')!;
      const card = bar.closest('section')!;
      const barColor = rgba(getComputedStyle(bar).backgroundColor);
      const trackBg = background(track);
      const cardBg = background(card);
      return {
        worstText,
        worst,
        barVsTrack: ratio(barColor, trackBg),
        barVsCard: ratio(barColor, cardBg),
        cardVsPage: ratio(cardBg, background(document.body)),
        barWidth: (bar as HTMLElement).getBoundingClientRect().width,
        bars: document.querySelectorAll('[data-testid="rank-bar"]').length,
      };
    });
    info.annotations.push({ type: 'dark', description: JSON.stringify(report) });
    expect(report.worstText, `lowest text contrast: ${report.worst}`).toBeGreaterThanOrEqual(4.5);
    expect(report.barVsTrack, 'bar against its track').toBeGreaterThanOrEqual(1.5);
    expect(report.barVsCard, 'bar against the card').toBeGreaterThanOrEqual(3);
    expect(report.barWidth).toBeGreaterThan(4);
    expect(report.bars).toBeGreaterThan(10);
    expect(await overflowProblems(s.page)).toEqual([]);
    await shot(s.page, 'dark-fr-1280');
  } finally {
    await s.close();
  }
});

// Screenshots named in the task: owner 1280 fr, owner 393 ar, chef de zone 393 ar,
// superviseur 360 fr. (The sheet and the dark page are taken in the tests above.)
const SHOTS_PLAN: { who: Who; lang: Lang; w: number }[] = [
  { who: 'owner', lang: 'fr', w: 1280 },
  { who: 'owner', lang: 'ar', w: 393 },
  { who: 'chef', lang: 'ar', w: 393 },
  { who: 'supervisor', lang: 'fr', w: 360 },
];
for (const p of SHOTS_PLAN) {
  test(`screenshot ${p.who} ${p.lang} ${p.w}`, async ({ browser }, info) => {
    test.skip(width(info) !== p.w, `taken at ${p.w} px`);
    const s = await open(browser, info, p.who, p.lang);
    try {
      await openRankings(s.page, NOV);
      await shot(s.page, `${p.who}-${p.lang}-${p.w}`);
      await s.page.screenshot({
        path: `${SHOTS}${p.who}-${p.lang}-${p.w}-full.png`,
        fullPage: true,
      });
    } finally {
      await s.close();
    }
  });
}
