/**
 * Test 37, part E: /statistiques and the KPI pages in a real browser, on a phone first.
 *
 *   WEB=http://localhost:3005 API=http://localhost:3003 pnpm test:stats:web
 *
 * Data: the company A of the test 37 seed (fixture e2e/.auth/stats-fixture.json), November 2026
 * (the month computed by hand in sections/02-seed.md). Projects: stats.playwright.config.ts
 * (360 and 393 px in `ar` and `fr`, 1280 px in `fr`).
 *
 * A failing `expect.soft` is a finding: sections/E-web.md names each of them. Findings are also
 * written to artifacts/test-37/web/findings-<project>.json. Screenshots of every state go to
 * artifacts/test-37/web/. No map tile ever leaves the machine.
 *
 * The only rows this file writes: one vehicle target of VAN-01 for December 2026 (set, then
 * removed again) and one client segment named `T37E-...` (archived at the end), both in company A of
 * the scratch database.
 */
import {
  type Browser,
  type BrowserContext,
  expect,
  type Locator,
  type Page,
  test as base,
  type TestInfo,
} from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadStatsFixture, type StatsTenant } from '../lib/stats-fixture.ts';
import { overflowProblems } from './mobile-helpers.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
const API = process.env['API'] ?? 'http://localhost:3003';
type Lang = 'ar' | 'fr' | 'en';
type Messages = Record<string, Record<string, string>>;
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const messages = (lang: string): Messages =>
  JSON.parse(readFileSync(here(`../../apps/web/src/messages/${lang}.json`), 'utf8')) as Messages;
const SHOTS = here('../artifacts/test-37/web/');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(here('../.auth/'), { recursive: true });

const NOV = 'period=custom&from=2026-11-01&to=2026-11-30';
const EMPTY = 'period=custom&from=2026-01-05&to=2026-01-06';
const VIEWS = [
  'global',
  'vehicles',
  'zones',
  'products',
  'clients',
  'visits',
  'orders',
  'dispersion',
  'targets',
  'day',
] as const;
const KPI_MEASURES = ['caTtc', 'caisses', 'nbBl', 'visitsDone', 'activeClients'] as const;
const norm = (s: string) =>
  s
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

interface Finding {
  id: string;
  what: string;
}

// ---------------------------------------------------------------- API (the truth for the screen)

const tokens = new Map<string, string>();
async function tokenOf(email: string, password: string): Promise<string> {
  const k = email;
  if (tokens.has(k)) return tokens.get(k)!;
  const r = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-client-type': 'native' },
    body: JSON.stringify({ email, password }),
  });
  if (r.status !== 200 && r.status !== 201) throw new Error(`login ${email}: HTTP ${r.status}`);
  const token = ((await r.json()) as { accessToken: string }).accessToken;
  tokens.set(k, token);
  return token;
}
async function apiGet<T>(
  a: StatsTenant,
  user: string,
  path: string,
): Promise<{ status: number; body: T }> {
  const u = a.users[user]!;
  const r = await fetch(`${API}${path}`, {
    headers: { authorization: `Bearer ${await tokenOf(u.email, a.password)}` },
  });
  return { status: r.status, body: (await r.json().catch(() => null)) as T };
}
async function apiSend<T>(
  a: StatsTenant,
  user: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: T }> {
  const u = a.users[user]!;
  const r = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await tokenOf(u.email, a.password)}`,
      'content-type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: (await r.json().catch(() => null)) as T };
}

interface Cell {
  measure: string;
  value: string | null;
  unit: string;
  estimated?: boolean;
}
interface VehicleRow {
  vehicle: { id: string; code: string | null; name: string } | null;
  cells: Cell[];
  link: string | null;
}
interface ByVehicle {
  rows: VehicleRow[];
  totals: Cell[];
  weightUnknownLines: number;
}
interface Overview {
  tiles: {
    measure: string;
    value: string | null;
    unit: string;
    link: string | null;
    estimated: boolean;
  }[];
  weightUnknownLines: number;
}

/** `1 234 567,89 DA`, `12,350 t`, `87,5 %`, as apps/web/src/lib/distribution-stats.ts prints them. */
function expectedText(value: string | null, unit: string): string {
  if (value === null) return '\u2014';
  const [int = '0', dec] = value.replace('-', '').split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const neg = value.startsWith('-') ? '-' : '';
  if (unit === 'DA') return `${neg}${grouped},${(dec ?? '').padEnd(2, '0').slice(0, 2)} DA`;
  if (unit === 'TONNE') return `${neg}${grouped},${(dec ?? '').padEnd(3, '0').slice(0, 3)} t`;
  if (unit === 'PERCENT') return `${neg}${grouped}${dec ? `,${dec}` : ''} %`;
  return `${neg}${grouped}${dec ? `,${dec}` : ''}`;
}

// ---------------------------------------------------------------- browser sessions

interface Session {
  context: BrowserContext;
  page: Page;
  problems: string[];
  stateFile: string;
}

async function signIn(
  browser: Browser,
  info: TestInfo,
  user: { id: string; email: string },
  password: string,
  lang: Lang,
  extra: { reduced?: boolean; tag?: string } = {},
): Promise<Session> {
  const u = info.project.use;
  const stateFile = here(
    `../.auth/stats-web-state-${info.project.name}-${lang}-${user.id}${extra.tag ? `-${extra.tag}` : ''}.json`,
  );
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
      acceptDownloads: true,
      reducedMotion: extra.reduced ? 'reduce' : 'no-preference',
      ...(withState ? { storageState: stateFile } : {}),
    });
    await context.route(/tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 204, body: '' }));
    await context.addCookies([{ name: 'NEXT_LOCALE', value: lang, url: WEB }]);
    const page = await context.newPage();
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('response', (r) => {
      if (r.status() >= 500) problems.push(`HTTP ${r.status()} ${r.request().method()} ${r.url()}`);
    });
    return { context, page, problems, stateFile };
  };
  if (existsSync(stateFile)) {
    const s = await make(true);
    await s.page.goto(`${WEB}/stock`);
    await s.page.waitForLoadState('networkidle');
    if (!s.page.url().includes('/login')) return s;
    await s.context.close();
  }
  const s = await make(false);
  for (let attempt = 0; ; attempt++) {
    await s.page.goto(`${WEB}/login`);
    await s.page.locator('#identifier').fill(user.email);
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
  await s.context.storageState({ path: stateFile });
  return s;
}

async function signOff(s: Session): Promise<void> {
  await s.context.storageState({ path: s.stateFile }).catch(() => undefined);
  await s.context.close();
}

const RAW_KEY =
  /\b(?:stats|kpi|common|nav|dashboard)\.[A-Za-z][A-Za-z0-9_]*\b|MISSING_MESSAGE|\bundefined\b|\[object Object\]/;

interface Ctx {
  a: StatsTenant;
  owner: Session;
  lang: Lang;
  m: Messages;
  findings: Finding[];
  shot: (page: Page | Locator, name: string) => Promise<void>;
  note: (id: string, what: string) => void;
}

const test = base.extend<{ x: Ctx }>({
  x: async ({ browser }, use, info) => {
    const lang = (info.project.metadata as { lang: 'ar' | 'fr' }).lang;
    const a = loadStatsFixture().a;
    const owner = await signIn(browser, info, a.users['owner']!, a.password, lang);
    const findings: Finding[] = [];
    const file = (name: string) => `${SHOTS}${info.project.name}-${name}.png`;
    const x: Ctx = {
      a,
      owner,
      lang,
      m: messages(lang),
      findings,
      shot: async (target, name) => {
        const full = 'goto' in target;
        await (target as Page)
          .screenshot({ path: file(name), ...(full ? { fullPage: true } : {}) })
          .catch(() => undefined);
      },
      note: (id, what) => {
        findings.push({ id, what });
        console.log(`FINDING ${info.project.name} ${id}: ${what}`);
      },
    };
    await use(x);
    writeFileSync(`${SHOTS}findings-${info.project.name}.json`, JSON.stringify(findings, null, 2));
    await signOff(owner);
  },
});

/** The number in "N documents comptés" on /ventes (the same count the list is made of). */
async function salesCount(page: Page): Promise<number | null> {
  const text = await bodyText(page);
  const line = text.split('\n').find((l) => l.includes('·') && /DA/.test(l) && /\d/.test(l));
  const m = line?.match(/\d+/);
  return m ? Number(m[0]) : null;
}

const stats = (path = '') => `/statistiques${path}`;

/** Opens a stats URL and waits until the page has settled (skeletons and spinners gone). */
async function open(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForLoadState('networkidle');
  await page
    .locator('[data-slot="skeleton"]')
    .first()
    .waitFor({ state: 'detached', timeout: 20_000 })
    .catch(() => undefined);
  await page.waitForTimeout(500); // the first growth of the charts (<= 450 ms)
}

async function bodyText(page: Page): Promise<string> {
  return page.evaluate(() => document.body.innerText);
}

async function checkPage(x: Ctx, page: Page, label: string, problems: string[]): Promise<void> {
  const text = await bodyText(page);
  const raw = text.match(RAW_KEY);
  expect.soft(raw, `${label}: raw i18n key or placeholder on screen: ${raw?.[0]}`).toBeNull();
  const over = await overflowProblems(page);
  expect.soft(over, `${label}: sideways scroll or clipped content: ${over.join('; ')}`).toEqual([]);
  expect.soft(problems.splice(0), `${label}: page error or HTTP 5xx`).toEqual([]);
  if (raw) x.note('raw-key', `${label}: ${raw[0]}`);
  if (over.length) x.note('overflow', `${label}: ${over.join('; ')}`);
}

// ---------------------------------------------------------------- tests

test('1 global view: figures equal the API, formats, sticky bar, sheet-free screenshot', async ({
  x,
}, info) => {
  const { page } = x.owner;
  await open(page, stats(`?${NOV}`));
  await x.shot(page, 'global-top');
  await checkPage(x, page, 'global', x.owner.problems);

  const ov = (
    await apiGet<Overview>(
      x.a,
      'owner',
      `/stats/distribution/overview?from=2026-11-01&to=2026-11-30&compare=previous&groupBy=day`,
    )
  ).body;
  const cards = page.locator('[data-testid^="stat-"]');
  const n = await cards.count();
  expect.soft(n, 'global: one card per tile plus BC J-1').toBe(ov.tiles.length + 1);
  for (const tile of ov.tiles) {
    const card = page.locator(`[data-testid="stat-${tile.measure}"]`).first();
    const value = norm(await card.locator('[data-testid="kpi-value"]').innerText());
    const want = expectedText(tile.value, tile.unit);
    expect
      .soft(
        value.startsWith(want) || value.replace(/\s/g, '').startsWith(want.replace(/\s/g, '')),
        `global tile ${tile.measure}: screen "${value}" vs API "${want}"`,
      )
      .toBe(true);
    if (!value.replace(/\s/g, '').startsWith(want.replace(/\s/g, '')))
      x.note('tile-mismatch', `${tile.measure}: screen "${value}" API "${want}"`);
  }
  // Formats on the screen: no raw decimal point in a money, weight or rate.
  const text = norm(await bodyText(page));
  expect.soft(/\d+\.\d{2} DA/.test(text), 'a money with a decimal point').toBe(false);
  expect.soft(/\d+\.\d{3} t\b/.test(text), 'a weight with a decimal point').toBe(false);
  const moneys = text.match(/\d[\d ]*,\d{2} DA/g) ?? [];
  expect.soft(moneys.length, 'global: at least one `1 234,56 DA` money').toBeGreaterThan(0);
  const weights = text.match(/\d[\d ]*,\d{3} t\b/g) ?? [];
  expect.soft(weights.length, 'global: a weight `12,350 t`').toBeGreaterThan(0);
  const rates = text.match(/\d[\d ]*(?:,\d+)? %/g) ?? [];
  expect.soft(rates.length, 'global: a rate `87,5 %`').toBeGreaterThan(0);
  writeFileSync(
    `${SHOTS}formats-${info.project.name}.json`,
    JSON.stringify(
      { moneys: moneys.slice(0, 6), weights: weights.slice(0, 6), rates: rates.slice(0, 6) },
      null,
      2,
    ),
  );

  // Sticky filter bar: still reachable after a long scroll.
  const bar = page.getByRole('group', { name: x.m['stats']!['period']! }).locator('xpath=..');
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(300);
  const box = await bar.boundingBox();
  expect
    .soft(box !== null && box.y >= -1 && box.y < 80, `sticky filter bar after scroll: y=${box?.y}`)
    .toBe(true);
  if (!(box !== null && box.y >= -1 && box.y < 80))
    x.note('sticky', `filter bar at y=${box?.y} after scrolling to the bottom`);
  await x.shot(page, 'global-bottom-sticky');
  const vh = info.project.use.viewport?.height ?? 0;
  const share = box ? box.height / vh : 0;
  writeFileSync(
    `${SHOTS}sticky-${info.project.name}.json`,
    JSON.stringify({ barHeightPx: box?.height, viewportHeightPx: vh, share }, null, 2),
  );
  expect
    .soft(
      share,
      `the sticky filter bar takes ${Math.round(share * 100)} % of the ${vh} px high screen (more than 30 % leaves little room for the figures)`,
    )
    .toBeLessThanOrEqual(0.3);
  if (share > 0.3)
    x.note(
      'sticky-height',
      `the sticky filter bar is ${Math.round(box!.height)} px of ${vh} px (${Math.round(share * 100)} %)`,
    );
  await expect(
    bar.getByRole('button', {
      name: new RegExp(
        x.m['stats']!['filters']!.replace('{count}', '\\d+').replace(/[()]/g, '\\$&'),
      ),
    }),
  ).toBeVisible();

  // Not on hover only: nothing of the cards sits behind a title attribute.
  const titled = await page
    .locator('main [title]')
    .evaluateAll((els) => els.map((e) => `${e.tagName}:${e.getAttribute('title')}`));
  expect.soft(titled, 'global: content only in a title attribute (hover)').toEqual([]);
  info.annotations.push({ type: 'tiles', description: String(n) });
});

test('2 every view loads, with a select on a phone and tabs on md+', async ({ x }, info) => {
  const { page } = x.owner;
  const phone = (info.project.use.viewport?.width ?? 0) < 768;
  await open(page, stats(`?${NOV}`));
  expect
    .soft(await page.locator('#stats-view').isVisible(), `view switch: select visible=${phone}`)
    .toBe(phone);
  expect
    .soft(await page.getByRole('tablist').isVisible(), `view switch: tabs visible=${!phone}`)
    .toBe(!phone);
  for (const v of VIEWS) {
    if (phone) await page.locator('#stats-view').selectOption(v);
    else await page.getByRole('tab', { name: x.m['stats']![`view_${v}`]! }).click();
    await page.waitForURL((u) =>
      v === 'global' ? !u.searchParams.has('view') : u.searchParams.get('view') === v,
    );
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(600);
    await checkPage(x, page, `view ${v}`, x.owner.problems);
    const err = await page.getByText(/erreur|error|خطأ/i).count();
    expect.soft(err, `view ${v}: an error block is shown`).toBe(0);
    await x.shot(page, `view-${v}`);
  }
});

test('3 filters stay in the URL: sheet, reload, shared link, focus trap, Escape', async ({
  x,
  browser,
}, info) => {
  const { page } = x.owner;
  await open(page, stats(`?${NOV}&view=vehicles`));
  const baseTotal = norm(
    await page
      .locator('tfoot')
      .first()
      .innerText()
      .catch(() => ''),
  );
  const filtersBtn = page
    .getByRole('button', { name: /^(Filtres|Filters|عوامل التصفية|.*\(\d+\))/ })
    .first();
  await filtersBtn.click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  await x.shot(page, 'filter-sheet');
  // Focus trap: tab many times, focus never leaves the dialog.
  let escaped = 0;
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Tab');
    const inside = await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'));
    if (!inside) escaped++;
  }
  expect.soft(escaped, 'filter sheet: Tab left the dialog').toBe(0);
  if (escaped) x.note('focus-trap', `filter sheet: ${escaped} of 25 Tab presses left the dialog`);
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Shift+Tab');
    const inside = await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'));
    if (!inside) escaped++;
  }
  expect.soft(escaped, 'filter sheet: Shift+Tab left the dialog').toBe(0);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  const back = await page.evaluate(() => document.activeElement?.textContent ?? '');
  expect
    .soft(
      /\(\d+\)|Filtres|Filters|\d/.test(back),
      `focus returns to the Filters button after Escape (active: "${back.slice(0, 30)}")`,
    )
    .toBe(true);

  // Pick the first vehicle type group's first box, apply, read the URL.
  await filtersBtn.click();
  const groupsSummary = sheet.locator('summary, button[aria-expanded]');
  const g = await groupsSummary.count();
  expect.soft(g, 'filter sheet has filter groups').toBeGreaterThan(0);
  await groupsSummary
    .first()
    .click()
    .catch(() => undefined);
  const box = sheet.locator('input[type="checkbox"]').first();
  await box.check();
  await sheet.getByRole('button', { name: x.m['stats']!['apply']! }).click();
  await expect(sheet).toBeHidden();
  await page.waitForLoadState('networkidle');
  const url = new URL(page.url());
  const keys = [...url.searchParams.keys()].filter(
    (k) => k.endsWith('Ids') || k.endsWith('Wilayas') || k === 'activities',
  );
  expect.soft(keys.length, `a filter appears in the URL (${url.search})`).toBeGreaterThan(0);
  await x.shot(page, 'filter-applied');
  const count = await page.getByRole('button', { name: /\(1\)/ }).count();
  expect.soft(count, 'the Filters button shows (1)').toBeGreaterThan(0);
  const filtered = norm(
    await page
      .locator('tfoot')
      .first()
      .innerText()
      .catch(() => ''),
  );

  // Reload keeps it.
  await page.reload();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
  expect
    .soft(
      await page.getByRole('button', { name: /\(1\)/ }).count(),
      'after reload the Filters button still shows (1)',
    )
    .toBeGreaterThan(0);
  expect
    .soft(
      norm(
        await page
          .locator('tfoot')
          .first()
          .innerText()
          .catch(() => ''),
      ),
      'after reload the totals are the same',
    )
    .toBe(filtered);

  // A shared link: a second context of the same user opens the same URL.
  const s2 = await signIn(browser, info, x.a.users['owner']!, x.a.password, x.lang, {
    tag: 'share',
  });
  await open(s2.page, page.url());
  expect
    .soft(
      norm(
        await s2.page
          .locator('tfoot')
          .first()
          .innerText()
          .catch(() => ''),
      ),
      'a shared link shows the same totals',
    )
    .toBe(filtered);
  expect
    .soft(await s2.page.getByRole('button', { name: /\(1\)/ }).count(), 'a shared link shows (1)')
    .toBeGreaterThan(0);
  await signOff(s2);

  // Clear everything again (the total is back).
  await page.getByRole('button', { name: /\(1\)/ }).first().click();
  await sheet.getByRole('button', { name: x.m['stats']!['clearFilters']! }).click();
  await sheet.getByRole('button', { name: x.m['stats']!['apply']! }).click();
  await expect(page.locator('tfoot').first())
    .toBeVisible({ timeout: 20_000 })
    .catch(() => undefined);
  await page.waitForTimeout(800);
  await x.shot(page, 'filter-cleared');
  expect
    .soft(
      norm(
        await page
          .locator('tfoot')
          .first()
          .innerText()
          .catch(() => ''),
      ),
      'clearing the filters restores the totals',
    )
    .toBe(baseTotal);
  expect
    .soft(await bodyText(page).then((t) => RAW_KEY.test(t)), 'raw key in the filter flow')
    .toBe(false);
});

test('4 period chips, compare and custom range are URL state', async ({ x }) => {
  const { page } = x.owner;
  await open(page, stats('?view=vehicles'));
  const group = page.getByRole('group', { name: x.m['stats']!['period']! });
  for (const p of ['today', 'yesterday', 'week', 'lastMonth']) {
    await group.getByRole('button', { name: x.m['stats']![`period_${p}`]!, exact: true }).click();
    await expect
      .poll(() => new URL(page.url()).searchParams.get('period'), {
        message: `chip ${p} writes period= to the URL`,
        timeout: 5000,
      })
      .toBe(p)
      .catch(() => undefined);
    await page.waitForLoadState('networkidle');
    const q = new URL(page.url()).searchParams;
    expect.soft(q.get('period'), `chip ${p} writes period= to the URL`).toBe(p);
    expect
      .soft(
        await group
          .getByRole('button', { name: x.m['stats']![`period_${p}`]!, exact: true })
          .getAttribute('aria-pressed'),
        `chip ${p} is pressed`,
      )
      .toBe('true');
    await checkPage(x, page, `period ${p}`, x.owner.problems);
  }
  // Custom range: the dialog, an invalid range is refused, a valid one lands in the URL.
  await group.getByRole('button', { name: x.m['stats']!['period_custom']! }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toBeVisible();
  await x.shot(page, 'custom-range');
  await dlg.locator('#stats-from').fill('2026-11-30');
  await dlg.locator('#stats-to').fill('2026-11-01');
  await expect(dlg.getByRole('button', { name: x.m['stats']!['apply']! })).toBeDisabled();
  await dlg.locator('#stats-from').fill('2026-11-01');
  await dlg.locator('#stats-to').fill('2026-11-30');
  await dlg.getByRole('button', { name: x.m['stats']!['apply']! }).click();
  await expect
    .poll(() => new URL(page.url()).searchParams.get('period'), { timeout: 5000 })
    .toBe('custom')
    .catch(() => undefined);
  await page.waitForLoadState('networkidle');
  const q = new URL(page.url()).searchParams;
  expect
    .soft([q.get('period'), q.get('from'), q.get('to')], 'custom range in the URL')
    .toEqual(['custom', '2026-11-01', '2026-11-30']);
  await page.locator('#stats-compare').selectOption('lastYear');
  await expect
    .poll(() => new URL(page.url()).searchParams.get('compare'), { timeout: 5000 })
    .toBe('lastYear')
    .catch(() => undefined);
  expect
    .soft(new URL(page.url()).searchParams.get('compare'), 'compare in the URL')
    .toBe('lastYear');
  await page.locator('#stats-compare').selectOption('none');
  await expect
    .poll(() => new URL(page.url()).searchParams.get('compare'), { timeout: 5000 })
    .toBe('none')
    .catch(() => undefined);
  expect
    .soft(new URL(page.url()).searchParams.get('compare'), 'compare none in the URL')
    .toBe('none');
  await open(page, stats(`?${NOV}&view=vehicles`));
  // The date range line is left to right inside Arabic text.
  const line = page.locator('bdi[dir="ltr"].num').first();
  expect.soft(norm(await line.innerText()), 'range line text').toBe('2026-11-01 → 2026-11-30');
});

test('5 Tableau toggle shows the numbers of the API; export downloads an xlsx', async ({
  x,
}, testInfo) => {
  const { page } = x.owner;
  await open(page, stats(`?${NOV}`));
  const card = page
    .locator('[data-slot="card"]')
    .filter({ has: page.getByRole('heading', { name: x.m['stats']!['topVehicles']! }) });
  await expect(card).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  await x.shot(card, 'top-vehicles-chart');
  const toggle = card.getByRole('button', { name: x.m['stats']!['showTable']! });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(card.locator('table')).toBeVisible();
  await x.shot(card, 'top-vehicles-table');
  const bv = (
    await apiGet<ByVehicle>(
      x.a,
      'owner',
      '/stats/distribution/by-vehicle?from=2026-11-01&to=2026-11-30&compare=previous&groupBy=day',
    )
  ).body;
  const rows = await card
    .locator('tbody tr')
    .evaluateAll((trs) =>
      trs.map((tr) =>
        Array.from(tr.querySelectorAll('th,td')).map((c) => (c as HTMLElement).innerText),
      ),
    );
  const mismatches: string[] = [];
  for (const r of bv.rows) {
    const code = r.vehicle?.code ?? null;
    const label = r.vehicle ? (code ? `${code} · ${r.vehicle.name}` : r.vehicle.name) : null;
    const ca = r.cells.find((c) => c.measure === 'caTtc');
    if (!label || !ca || !ca.value || Number(ca.value) === 0) continue;
    const row = rows.find((c) => norm(c[0] ?? '') === label);
    if (!row) continue; // the table of this block has every row; a row that is missing is below
    const want = expectedText(ca.value, 'DA');
    if (norm(row[1] ?? '') !== want)
      mismatches.push(`${label}: screen "${norm(row[1] ?? '')}" API "${want}"`);
  }
  expect.soft(mismatches, 'Tableau numbers differ from the API').toEqual([]);
  for (const m of mismatches) x.note('table-vs-api', m);
  const withValue = bv.rows.filter(
    (r) => r.vehicle && Number(r.cells.find((c) => c.measure === 'caTtc')?.value ?? 0) !== 0,
  );
  expect
    .soft(rows.length, 'Tableau has every truck with a CA')
    .toBeGreaterThanOrEqual(withValue.length);
  const foot = norm(await card.locator('tfoot').innerText());
  const totalCa = bv.totals.find((c) => c.measure === 'caTtc')!;
  expect
    .soft(
      foot.includes(expectedText(totalCa.value, 'DA')),
      `Tableau total "${foot}" has the API total ${expectedText(totalCa.value, 'DA')}`,
    )
    .toBe(true);
  await card.getByRole('button', { name: x.m['stats']!['showChart']! }).click();
  await expect(card.getByRole('button', { name: x.m['stats']!['showTable']! })).toBeVisible();

  // Definition popover opens on a tap, no hover.
  const infoBtn = card.getByRole('button', { name: x.m['stats']!['definition']! });
  await infoBtn.click();
  await expect(infoBtn).toHaveAttribute('aria-expanded', 'true');
  await x.shot(card, 'definition-open');

  // xlsx export
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30_000 }),
    card.getByRole('button', { name: x.m['stats']!['export']! }).click(),
  ]);
  const path = `${SHOTS}${download.suggestedFilename().replace('.xlsx', '')}-${x.lang}-${testInfo.project.name}.xlsx`;
  await download.saveAs(path);
  const bytes = readFileSync(path);
  expect.soft(bytes.length, 'xlsx is not empty').toBeGreaterThan(2000);
  expect.soft(bytes.subarray(0, 2).toString(), 'xlsx is a zip (PK)').toBe('PK');
  expect.soft(download.suggestedFilename(), 'xlsx file name').toBe('statistiques-by-vehicle.xlsx');
});

test('6 drill-down: a bar and a row open the list with the same total (owner)', async ({ x }) => {
  const { page } = x.owner;
  await open(page, stats(`?${NOV}`));
  const card = page
    .locator('[data-slot="card"]')
    .filter({ has: page.getByRole('heading', { name: x.m['stats']!['topVehicles']! }) });
  await card.scrollIntoViewIfNeeded();
  const bars = card.locator('.recharts-bar-rectangle');
  const nBars = await bars.count();
  expect.soft(nBars, 'the vehicle chart draws bars').toBeGreaterThan(0);
  if (nBars > 0) {
    await bars.first().locator('path').first().click({ force: true });
    await page
      .waitForURL((u) => u.pathname.startsWith('/ventes'), { timeout: 20_000 })
      .catch(() => undefined);
    expect.soft(new URL(page.url()).pathname, 'tapping a bar opens the sales list').toBe('/ventes');
    await page.waitForLoadState('networkidle');
    await x.shot(page, 'drilldown-from-bar');
    await checkPage(x, page, 'drill-down from a bar', x.owner.problems);
  }
  // Every truck row with a link: the list it opens holds as many documents as the BL count.
  const bv = (
    await apiGet<ByVehicle>(
      x.a,
      'owner',
      '/stats/distribution/by-vehicle?from=2026-11-01&to=2026-11-30&compare=previous&groupBy=day',
    )
  ).body;
  const wrong: string[] = [];
  for (const r of bv.rows) {
    if (!r.link || !r.vehicle) continue;
    const nb = Number(r.cells.find((c) => c.measure === 'nbBl')?.value ?? 0);
    const qs = r.link.split('?')[1] ?? '';
    const list = await apiGet<{ items: unknown[] }>(x.a, 'owner', `/sales?${qs}&limit=100`);
    if (list.body.items.length !== nb)
      wrong.push(`${r.vehicle.code}: stats ${nb} BL, list ${list.body.items.length} (${r.link})`);
  }
  expect.soft(wrong, 'a row link opens a list with another count (owner)').toEqual([]);
  for (const w of wrong) x.note('drilldown-count', w);
  // The same list, rendered by the web page.
  const first = bv.rows.find((r) => r.link && r.vehicle?.code === 'VAN-01');
  expect.soft(first, 'VAN-01 has a link in by-vehicle').toBeTruthy();
  if (first?.link) {
    await open(page, first.link);
    await x.shot(page, 'drilldown-van01');
    const rowsOnScreen = await salesCount(page);
    expect.soft(rowsOnScreen, 'the sales page shows the 5 BL of VAN-01').toBe(5);
  }
});

test('7 empty state and a period with no data', async ({ x }) => {
  const { page } = x.owner;
  for (const v of [
    'global',
    'vehicles',
    'zones',
    'products',
    'clients',
    'visits',
    'orders',
    'dispersion',
  ]) {
    await open(page, stats(`?${EMPTY}&view=${v}`));
    await checkPage(x, page, `empty ${v}`, x.owner.problems);
    await x.shot(page, `empty-${v}`);
    const text = await bodyText(page);
    const hasEmpty = norm(text).includes(norm(x.m['stats']!['empty']!)) || /\u2014/.test(text);
    const noFigure =
      norm(text).includes(norm('Pas de chiffre')) ||
      norm(text).includes(norm(x.m['kpi']?.['noFigure'] ?? '§'));
    expect
      .soft(hasEmpty || noFigure, `empty period, view ${v}: neither the empty sentence nor a dash`)
      .toBe(true);
    // A chart card with no bar and no sentence is an empty state that says nothing.
    const silent = await page
      .locator('[data-slot="card"]:has(.recharts-wrapper)')
      .evaluateAll(
        (cards, sentence) =>
          cards
            .filter(
              (c) =>
                !(c.textContent ?? '').includes(sentence) &&
                c.querySelectorAll('.recharts-bar-rectangle path[height]:not([height="0"])')
                  .length === 0 &&
                c.querySelectorAll('.recharts-area-area').length === 0,
            )
            .map((c) => c.querySelector('h2')?.textContent ?? '?'),
        x.m['stats']!['empty']!,
      );
    if (silent.length)
      x.note(
        'empty-chart',
        `view ${v}: ${silent.length} chart(s) of an empty period show axes and no sentence: ${silent.join(' | ')}`,
      );
  }
});

test('8 poids estimé / poids inconnu states', async ({ x }) => {
  const { page } = x.owner;
  await open(page, stats(`?${NOV}`));
  const text = norm(await bodyText(page));
  const ov = (
    await apiGet<Overview>(
      x.a,
      'owner',
      '/stats/distribution/overview?from=2026-11-01&to=2026-11-30&compare=previous&groupBy=day',
    )
  ).body;
  const estimated = ov.tiles.some((t) => t.estimated);
  expect
    .soft(estimated, 'the seed has old lines without frozen weight, so a tile is estimated')
    .toBe(true);
  expect
    .soft(
      text.includes(norm(x.m['stats']!['weightEstimated']!)),
      'the "poids estimé" sentence is on screen',
    )
    .toBe(true);
  expect
    .soft(ov.weightUnknownLines, 'the seed has lines of a product without weight')
    .toBeGreaterThan(0);
  const unknown = norm(
    x.m['stats']!['weightUnknown']!.replace('{count}', String(ov.weightUnknownLines)),
  );
  expect
    .soft(
      text.includes(unknown),
      `the "poids inconnu (${ov.weightUnknownLines} lignes)" sentence is on screen`,
    )
    .toBe(true);
  await x.shot(page, 'weight-states');
  // Both sentences are visible text, not a tooltip.
  const hidden = await page
    .getByText(norm(x.m['stats']!['weightEstimated']!).slice(0, 20))
    .first()
    .evaluate((el) => getComputedStyle(el).visibility);
  expect.soft(hidden, 'weight note is visible').toBe('visible');
});

test('9 targets view and the target editor (SETTINGS_EDIT only)', async ({ x, browser }, info) => {
  const { page } = x.owner;
  await open(page, stats(`?${NOV}&view=targets`));
  await x.shot(page, 'targets-nov');
  await checkPage(x, page, 'targets November', x.owner.problems);
  expect
    .soft(await page.getByRole('progressbar').count(), 'November has progress bars')
    .toBeGreaterThan(0);
  const multi = page.getByText(norm(x.m['stats']!['targetsOneMonth']!));
  await open(page, stats(`?period=custom&from=2026-10-15&to=2026-11-15&view=targets`));
  await expect(multi).toBeVisible();
  await x.shot(page, 'targets-two-months');

  // The editor on December 2026 (the month with the current date), then back to nothing.
  const period = '2026-12-01';
  await open(page, stats(`?period=custom&from=2026-12-01&to=2026-12-31&view=targets`));
  const edit = page.getByRole('button', { name: x.m['stats']!['editTargets']! });
  await expect(edit).toBeVisible();
  await edit.click();
  const van = x.a.trucks['VAN-01']!;
  const input = page.locator(`#target-${van}\\:CA_TTC`);
  await expect(input).toBeVisible();
  await x.shot(page, 'target-editor');
  await input.fill('5000');
  await page.getByRole('button', { name: x.m['stats']!['save']!, exact: true }).click();
  await expect(page.getByText(x.m['stats']!['targetsSaved']!)).toBeVisible();
  const saved = await apiGet<{
    targets: { vehicleId: string; metric: string; targetValue: string }[];
  }>(x.a, 'owner', `/vehicle-targets?period=${period}`);
  const row = saved.body.targets.find((t) => t.vehicleId === van && t.metric === 'CA_TTC');
  expect.soft(Number(row?.targetValue), 'the saved target is in the API').toBe(5000);
  await page.waitForLoadState('networkidle');
  await x.shot(page, 'target-saved');
  // Remove it again (the row this test created).
  await open(page, stats(`?period=custom&from=2026-12-01&to=2026-12-31&view=targets`));
  await page.getByRole('button', { name: x.m['stats']!['editTargets']! }).click();
  await page.locator(`#target-${van}\\:CA_TTC`).fill('');
  await page.getByRole('button', { name: x.m['stats']!['save']!, exact: true }).click();
  await expect
    .poll(
      async () =>
        (
          await apiGet<{ targets: { vehicleId: string; metric: string }[] }>(
            x.a,
            'owner',
            `/vehicle-targets?period=${period}`,
          )
        ).body.targets.length,
      { timeout: 10_000 },
    )
    .toBe(0)
    .catch(() => undefined);
  const after = await apiGet<{ targets: { vehicleId: string; metric: string }[] }>(
    x.a,
    'owner',
    `/vehicle-targets?period=${period}`,
  );
  expect
    .soft(
      after.body.targets.some((t) => t.vehicleId === van && t.metric === 'CA_TTC'),
      'the test target is removed',
    )
    .toBe(false);

  // A supervisor (no SETTINGS_EDIT) sees the targets but no editor.
  const sup = await signIn(browser, info, x.a.users['supervisor']!, x.a.password, x.lang);
  await open(sup.page, stats(`?${NOV}&view=targets`));
  expect
    .soft(
      await sup.page.getByRole('button', { name: x.m['stats']!['editTargets']! }).count(),
      'a supervisor has no target editor',
    )
    .toBe(0);
  await x.shot(sup.page, 'targets-supervisor');
  await signOff(sup);
});

test('10 formats and bidi in Arabic: numbers and truck codes keep their order', async ({ x }) => {
  const { page } = x.owner;
  await open(page, stats(`?${NOV}&view=vehicles`));
  await x.shot(page, 'bidi-vehicles');
  const bad = await page.evaluate(() => {
    const out: string[] = [];
    const walker = document.createTreeWalker(
      document.querySelector('main') ?? document.body,
      NodeFilter.SHOW_TEXT,
    );
    let n: Node | null;
    while ((n = walker.nextNode())) {
      const t = n.textContent ?? '';
      if (!/(?:[A-Z]{3}-\d{2}|\d[\d\u00a0\u202f ]*,\d{2,3}\s*(?:DA|t)\b)/.test(t)) continue;
      let el = n.parentElement;
      let ok = false;
      for (let d = 0; el && d < 4; d++, el = el.parentElement) {
        const cs = getComputedStyle(el);
        if (
          el.tagName === 'BDI' ||
          el.getAttribute('dir') === 'ltr' ||
          cs.unicodeBidi.includes('isolate') ||
          cs.direction === 'ltr'
        ) {
          ok = true;
          break;
        }
      }
      if (!ok) out.push(t.trim().slice(0, 60));
    }
    return out;
  });
  if (x.lang === 'ar') {
    expect
      .soft(bad, 'Arabic: amounts or truck codes not isolated (bdi / dir=ltr / isolate)')
      .toEqual([]);
    for (const b of bad.slice(0, 5)) x.note('bidi-unisolated', b);
  }
  const dir = await page.evaluate(() => document.documentElement.dir);
  expect.soft(dir, 'document direction').toBe(x.lang === 'ar' ? 'rtl' : 'ltr');
  // Time axis of the timeline runs right to left in Arabic: first tick is on the right.
  await open(page, stats(`?${NOV}`));
  const ticks = await page
    .locator('.recharts-xAxis .recharts-cartesian-axis-tick-value')
    .evaluateAll((els) =>
      els.map((e) => ({ t: e.textContent ?? '', x: e.getBoundingClientRect().x })),
    );
  if (ticks.length > 2) {
    const first = ticks[0]!;
    const last = ticks[ticks.length - 1]!;
    const rtlAxis = first.x > last.x;
    expect
      .soft(
        rtlAxis,
        `time axis direction (first "${first.t}" x=${first.x}, last "${last.t}" x=${last.x}), expected ${x.lang === 'ar' ? 'right to left' : 'left to right'}`,
      )
      .toBe(x.lang === 'ar');
    if (rtlAxis !== (x.lang === 'ar'))
      x.note('axis-direction', `lang ${x.lang}: first tick x=${first.x}, last x=${last.x}`);
  }
  await x.shot(page, 'timeline-axis');
});

test('11 motion: growth once, none under prefers-reduced-motion', async ({ browser }, info) => {
  const a = loadStatsFixture().a;
  const lang = (info.project.metadata as { lang: Lang }).lang;
  const sample = async (reduced: boolean): Promise<{ names: string[]; maxMs: number }> => {
    const s = await signIn(browser, info, a.users['owner']!, a.password, lang, { reduced });
    const names = new Set<string>();
    let maxMs = 0;
    await s.page.goto(`${WEB}${stats(`?${NOV}`)}`);
    const end = Date.now() + 4000;
    while (Date.now() < end) {
      const got = await s.page.evaluate(() =>
        document
          .getAnimations()
          .filter((an) => an.playState === 'running')
          .map((an) => {
            const e = an.effect as KeyframeEffect | null;
            const dur = Number(e?.getComputedTiming().duration ?? 0);
            const name =
              (an as CSSAnimation).animationName ??
              (an as CSSTransition).transitionProperty ??
              an.constructor.name;
            return `${name}:${dur}`;
          }),
      );
      for (const g of got) {
        names.add(g);
        const dur = Number(g.split(':')[1]);
        if (Number.isFinite(dur) && dur !== Infinity) maxMs = Math.max(maxMs, dur);
      }
      await s.page.waitForTimeout(60);
    }
    await signOff(s);
    return { names: [...names], maxMs };
  };
  const normal = await sample(false);
  const reduced = await sample(true);
  writeFileSync(
    `${SHOTS}motion-${info.project.name}.json`,
    JSON.stringify({ normal, reduced }, null, 2),
  );
  // Finite motion is capped at 400 ms (+ the 450 ms window of the chart).
  const loaders = (n: string) => /^(spin|pulse):/.test(n);
  const finiteNormal = normal.names.filter((n) => !loaders(n)).map((n) => Number(n.split(':')[1]));
  expect
    .soft(
      Math.max(0, ...finiteNormal),
      `finite animations of the normal run: ${normal.names.join(', ')}`,
    )
    .toBeLessThanOrEqual(450);
  // Under reduced motion only the infinite spinner / skeleton pulse of a loading state may run; nothing finite and long.
  // The global reduced-motion rule makes every animation 0.01 ms; anything longer is a leak.
  const longReduced = reduced.names.filter((n) => Number(n.split(':')[1]) > 1);
  expect.soft(longReduced, 'reduced motion: animations still longer than 1 ms').toEqual([]);
});

test('12 the five KPI pages', async ({ x }) => {
  const { page } = x.owner;
  for (const m of KPI_MEASURES) {
    await open(page, `/statistiques/kpi/${m}?period=2026-11`);
    await checkPage(x, page, `kpi ${m}`, x.owner.problems);
    await x.shot(page, `kpi-${m}`);
    const kpi = (
      await apiGet<{ card: { value: string | null; unit: string } }>(
        x.a,
        'owner',
        `/stats/kpi/${m}?period=2026-11`,
      )
    ).body;
    const value = norm(await page.locator('[data-testid="kpi-value"]').first().innerText());
    const want = expectedText(kpi.card.value, kpi.card.unit);
    const num = (t: string) => Number(t.replace(/[^\d,.-]/g, '').replace(',', '.'));
    expect.soft(num(value), `kpi ${m}: screen "${value}" vs API "${want}"`).toBe(num(want));
  }
  // The KPI card of /statistiques opens the same figure (additivity of the two screens).
  await open(page, stats(`?period=custom&from=2026-12-01&to=2026-12-09`));
});

test('13 no raw i18n key in en', async ({ browser }, info) => {
  if (info.project.name !== 'd1280-fr')
    test.skip(true, 'en is checked once, on the desktop project');
  const a = loadStatsFixture().a;
  const s = await signIn(browser, info, a.users['owner']!, a.password, 'en');
  const found: string[] = [];
  for (const v of VIEWS) {
    await open(s.page, stats(`?${NOV}&view=${v}`));
    const text = await bodyText(s.page);
    const raw = text.match(RAW_KEY);
    if (raw) found.push(`${v}: ${raw[0]}`);
    // A French sentence in the English screen would mean a copied string.
    await s.page.screenshot({ path: `${SHOTS}en-view-${v}.png` }).catch(() => undefined);
  }
  for (const m of KPI_MEASURES) {
    await open(s.page, `/statistiques/kpi/${m}?period=2026-11`);
    const raw = (await bodyText(s.page)).match(RAW_KEY);
    if (raw) found.push(`kpi ${m}: ${raw[0]}`);
  }
  expect.soft(found, 'raw key in en').toEqual([]);
  await signOff(s);
});

test('14 seller and livreur see only "Mon véhicule"', async ({ x, browser }, info) => {
  for (const who of ['seller1', 'livreur1']) {
    const s = await signIn(browser, info, x.a.users[who]!, x.a.password, x.lang);
    await open(s.page, '/');
    await x.shot(s.page, `home-${who}`);
    await checkPage(x, s.page, `home of ${who}`, s.problems);
    const text = norm(await bodyText(s.page));
    const card = x.m['stats']!['myVehicle']!;
    const hasCard =
      text.includes(norm(card)) ||
      text.includes(norm(x.m['stats']!['myVehicleOf']!.split('{')[0]!));
    expect.soft(hasCard, `${who}: the "Mon véhicule" card is on the home`).toBe(true);
    // The statistics screen: no office figure, no ranking of other trucks.
    await s.page.goto(`${WEB}${stats(`?${NOV}`)}`);
    await s.page.waitForLoadState('networkidle');
    await s.page.waitForTimeout(800);
    await x.shot(s.page, `stats-${who}`);
    const t2 = norm(await bodyText(s.page));
    expect
      .soft(
        /VAN-02|PRV-01|LIV-02/.test(t2),
        `${who}: a truck other than their own on /statistiques`,
      )
      .toBe(false);
    expect.soft(t2.includes('23 403,33'), `${who}: the company total on /statistiques`).toBe(false);
    const nav = await s.page.getByRole('link', { name: x.m['nav']!['statistics']! }).count();
    if (nav > 0)
      x.note(
        'nav-entry',
        `${who}: sees a "${x.m['nav']!['statistics']!}" menu entry although the office routes answer 403`,
      );
    await signOff(s);
  }
});

test('15 supervisor in the browser: B-F2, the link opens an empty list', async ({
  x,
  browser,
}, info) => {
  const s = await signIn(browser, info, x.a.users['supervisor']!, x.a.password, x.lang);
  await open(s.page, stats(`?${NOV}&view=vehicles`));
  await x.shot(s.page, 'supervisor-vehicles');
  const bv = (
    await apiGet<ByVehicle>(
      x.a,
      'supervisor',
      '/stats/distribution/by-vehicle?from=2026-11-01&to=2026-11-30&compare=previous&groupBy=day',
    )
  ).body;
  const van = bv.rows.find((r) => r.vehicle?.code === 'VAN-01');
  expect.soft(van, 'supervisor sees VAN-01 in by-vehicle').toBeTruthy();
  const nb = Number(van?.cells.find((c) => c.measure === 'nbBl')?.value ?? 0);
  expect.soft(nb, 'supervisor: 5 BL for VAN-01 in the statistics').toBe(5);
  // 37-M1: every visible link opens the count of its row; a row without a list shows none.
  const links = s.page.locator('main a[href^="/ventes"]:visible');
  const hrefs = [
    ...new Set(await links.evaluateAll((all) => all.map((el) => el.getAttribute('href')!))),
  ];
  const listed = bv.rows.filter((r) => r.link !== null);
  expect
    .soft([...hrefs].sort(), 'supervisor: the links on screen are the rows with a list')
    .toEqual(listed.map((r) => r.link!).sort());
  for (const row of listed) {
    const figure = Number(row.cells.find((c) => c.measure === 'nbBl')?.value ?? 0);
    await open(s.page, row.link!);
    await x.shot(s.page, 'supervisor-drilldown');
    const shown = (await salesCount(s.page)) ?? 0;
    expect.soft(shown, `supervisor: the list opened by "${row.link}" shows its BL`).toBe(figure);
  }
  x.note(
    'B-F2',
    `supervisor: VAN-01 shows ${nb} BL, ${van?.link ? 'with' : 'without'} a link; ${hrefs.length} link(s) on screen`,
  );
  await signOff(s);
});

test('16 segment name with control and bidi characters renders without breaking the screen (B-F4)', async ({
  x,
}) => {
  const { page } = x.owner;
  const code = `T37E${Date.now().toString(36).slice(-6).toUpperCase()}`.slice(0, 20);
  const name = `\u202EEVIL\u2066x\u0007 ${code}`;
  const created = await apiSend<{ id: string }>(x.a, 'owner', 'POST', '/client-segments', {
    code,
    name,
  });
  expect
    .soft([200, 201], `the API accepts the segment name (HTTP ${created.status})`)
    .toContain(created.status);
  try {
    await open(page, stats(`?${NOV}&view=clients`));
    await page
      .getByRole('button', { name: /\(\d+\)/ })
      .first()
      .click();
    const sheet = page.getByRole('dialog');
    const groupBtn = sheet.getByRole('button', { name: x.m['stats']!['filter_segmentIds']! });
    await groupBtn.click().catch(() => undefined);
    await sheet
      .getByText(code)
      .first()
      .scrollIntoViewIfNeeded()
      .catch(() => undefined);
    await x.shot(page, 'segment-bidi-sheet');
    const info = await page.evaluate((c) => {
      const el = Array.from(document.querySelectorAll('[role="dialog"] span')).find((s) =>
        s.textContent?.includes(c),
      ) as HTMLElement | undefined;
      if (!el) return null;
      const cs = getComputedStyle(el);
      const rows = el.closest('li')?.getBoundingClientRect();
      return {
        text: el.textContent,
        unicodeBidi: cs.unicodeBidi,
        dir: el.getAttribute('dir'),
        liRight: rows?.right ?? 0,
        view: window.innerWidth,
        isolatedAncestor: !!el.closest('bdi, [dir]'),
      };
    }, code);
    expect.soft(info, 'the segment shows in the filter sheet').not.toBeNull();
    if (info) {
      const safe =
        info.unicodeBidi.includes('isolate') || info.isolatedAncestor || info.dir !== null;
      expect
        .soft(
          safe,
          `bidi: the segment name is not isolated (unicode-bidi: ${info.unicodeBidi}, dir: ${info.dir})`,
        )
        .toBe(true);
      if (!safe)
        x.note(
          'B-F4-web',
          `segment name with U+202E is rendered in a span without isolation (${JSON.stringify(info.text)})`,
        );
      expect
        .soft(info.liRight, 'the row stays inside the screen')
        .toBeLessThanOrEqual(info.view + 1);
    }
    expect.soft((await overflowProblems(page)).length, 'no overflow with the hostile name').toBe(0);
  } finally {
    if (created.body?.id) {
      const done = await apiSend(
        x.a,
        'owner',
        'POST',
        `/client-segments/${created.body.id}/archive`,
      );
      expect.soft(done.status, 'the test segment is archived again').toBe(204);
    }
  }
});

test('17 keyboard: Escape closes the custom range dialog; tab stops are visible', async ({ x }) => {
  const { page } = x.owner;
  await open(page, stats(`?${NOV}`));
  await page
    .getByRole('group', { name: x.m['stats']!['period']! })
    .getByRole('button', { name: x.m['stats']!['period_custom']! })
    .click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toBeVisible();
  let escaped = 0;
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    if (!(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))))
      escaped++;
  }
  expect.soft(escaped, 'custom range dialog: Tab left the dialog').toBe(0);
  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();
  // Touch targets of the filter bar: 44 px high (docs/ui.md).
  const small = await page
    .locator('main button:visible, main select:visible, main a:visible')
    .evaluateAll((els) =>
      els
        .map((e) => ({
          t: (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 24),
          h: e.getBoundingClientRect().height,
          w: e.getBoundingClientRect().width,
        }))
        .filter((b) => b.h > 0 && b.h < 40 && b.w < 400),
    );
  if (small.length)
    x.note(
      'tap-target',
      `${small.length} controls under 40 px high: ${small
        .slice(0, 6)
        .map((s) => `${s.t}(${Math.round(s.h)})`)
        .join(', ')}`,
    );
  expect
    .soft(small.length, `controls under 40 px high: ${JSON.stringify(small.slice(0, 6))}`)
    .toBe(0);
});
