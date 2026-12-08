/**
 * KPI cards, the KPI page (/statistiques/kpi/[measure]) and /statistiques (phase 40f) on
 * screen, in Arabic (RTL) and French, at the width of the project (393 px on `mobile`, 360 px on
 * `mobile-360`, 1280 px on `desktop`): nothing scrolls sideways, no text under 14 px, every
 * number whole inside its card, the tabs, the Tableau toggle, the drill-down, a role without
 * access and an unknown measure.
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFixture, uniq, type Fixture } from '../api/fixture.ts';
import { call, idemKey } from '../lib/http.ts';
import { freshTotp } from '../lib/totp.ts';
import { expectNoHorizontalOverflow } from './mobile-helpers.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
const PASSWORD = 'Audit1234!';
const SHOTS_DIR =
  process.env['SHOTS_DIR'] ?? fileURLToPath(new URL('../artifacts/mobile/', import.meta.url));
const MESSAGES_DIR = fileURLToPath(new URL('../../apps/web/src/messages/', import.meta.url));
const ADMIN_FILE = fileURLToPath(new URL('../.auth/admin.json', import.meta.url));
/** A commune with a long name in both languages. */
const COMMUNE = {
  code: 3809,
  wilaya: 38,
  fr: 'Bordj El Emir Abdelkader',
  ar: 'برج الامير عبد القادر',
};

type Locale = 'ar' | 'fr';
type Words = Record<string, string>;
const labels = (locale: Locale) =>
  JSON.parse(readFileSync(join(MESSAGES_DIR, `${locale}.json`), 'utf8')) as {
    kpi: Words;
    stats: Words;
  };
const period = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date()).slice(0, 7);

interface Session {
  context: BrowserContext;
  page: Page;
}
interface KpiAnswer {
  card: { value: string; state: string | null; link: string | null };
  breakdowns: { dimension: string; rows: { key: string | null; link: string | null }[] }[];
}

let fixture: Fixture;
let owner: Session;
let keeper: Session;
let sellerName: string;

const api = async <T>(path: string, method = 'GET', body?: unknown) =>
  (
    await call<T>(path, {
      method: method as 'GET',
      token: fixture.session.token,
      body,
      ...(method === 'POST' ? { idempotencyKey: idemKey('kpi') } : {}),
    })
  ).body;

/** The trial edition stops at five users: the super-admin of the global setup lifts it. */
async function liftLimits(tenantId: string): Promise<void> {
  const admin = JSON.parse(readFileSync(ADMIN_FILE, 'utf8')) as {
    email: string;
    password: string;
    secret: string;
  };
  for (let attempt = 0; ; attempt++) {
    try {
      const login = await call<{ accessToken: string }>('/admin/auth/login', {
        method: 'POST',
        body: { email: admin.email, password: admin.password, code: await freshTotp(admin.secret) },
      });
      await call(`/admin/tenants/${tenantId}/subscription`, {
        method: 'PATCH',
        token: login.body.accessToken,
        body: { isFree: true, edition: 'ENTREPRISE' },
      });
      return;
    } catch (err) {
      // A TOTP code is accepted once: wait for the next one.
      if (attempt >= 2) throw err;
      await new Promise((resolve) => setTimeout(resolve, 31_000));
    }
  }
}

async function invite(role: string, name: string, managerId: string | null) {
  const email = `${uniq('kpi')}@audit.local`;
  const fullName = `${name} ${uniq('')}`;
  const invited = await api<{ user: { id: string }; inviteUrl: string }>('/users/invite', 'POST', {
    fullName,
    email,
    role,
    managerId,
    mode: 'LINK',
  });
  const accept = () =>
    call(`/auth/invitations/${invited.inviteUrl.split('/').pop()!}/accept`, {
      method: 'POST',
      body: { password: PASSWORD },
      headers: { 'X-Client-Type': 'native' },
    });
  await accept().catch(async (err: unknown) => {
    if ((err as { status?: number }).status !== 429) throw err;
    await new Promise((resolve) => setTimeout(resolve, 61_000));
    return accept();
  });
  return { id: invited.user.id, name: fullName, email };
}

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
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.locator('#identifier').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
  await page.waitForLoadState('networkidle');
  return { context, page };
}

test.beforeAll(async ({ browser }, info) => {
  test.setTimeout(420_000);
  mkdirSync(SHOTS_DIR, { recursive: true });
  fixture = await buildFixture('KPI audit', 'DISTRIBUTEUR');
  await liftLimits(fixture.session.tenantId);
  const carton = fixture.units.find((u) => u.code === 'CARTON')!.id;
  const supervisor = await invite('SUPERVISOR', 'Superviseur', null);
  const alpha = await invite('SELLER', 'Vendeur Alpha', supervisor.id);
  const beta = await invite('SELLER', 'Vendeur Beta', supervisor.id);
  sellerName = alpha.name;
  const storekeeper = await invite('STOREKEEPER', 'Magasinier', null);
  const products: string[] = [];
  for (const name of ['Eau minerale 1.5L', 'Jus orange 1L', 'Biscuit chocolat']) {
    const family = await api<{ id: string }>('/categories', 'POST', { name: uniq(`${name} `) });
    const unit = { barcode: null, isDefaultSale: false, isDefaultPurchase: false };
    const product = await api<{ id: string }>('/products', 'POST', {
      reference: uniq('KP-'),
      designation: name,
      categoryId: family.id,
      baseUnitId: fixture.baseUnitId,
      tvaRate: '19',
      minStock: '0',
      units: [
        {
          ...unit,
          unitId: fixture.baseUnitId,
          factorToBase: '1',
          isDefaultSale: true,
          isDefaultPurchase: true,
        },
        { ...unit, unitId: carton, factorToBase: '12' },
      ],
      statsUnitId: carton,
      prices: [{ unitId: fixture.baseUnitId, priceLevelId: fixture.priceLevelId, priceHt: '1000' }],
    });
    products.push(product.id);
  }
  await api('/stock/opening', 'POST', {
    note: 'kpi',
    lines: products.map((productId) => ({
      productId,
      unitId: fixture.baseUnitId,
      qty: '900',
      unitCost: '500',
    })),
  });
  const far = await api<{ id: string }>('/clients', 'POST', {
    code: uniq('K-'),
    type: 'PARTICULIER',
    name: uniq('Epicerie '),
    wilayaCode: COMMUNE.wilaya,
    communeCode: COMMUNE.code,
  });
  // Six sales: two sellers, three products, a client with a commune and one without.
  for (const [i, sellerId] of [alpha, alpha, alpha, beta, beta, alpha].map((s) => s.id).entries()) {
    const sale = await api<{ id: string }>('/sales', 'POST', {
      type: 'BL',
      clientId: i % 2 ? far.id : fixture.clientId,
      sellerId,
      documentDate: new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(
        new Date(),
      ),
      lines: [
        {
          productId: products[i % 3],
          unitId: fixture.baseUnitId,
          qty: String(24 * (i + 1)),
          unitPriceHt: '1000',
        },
      ],
    });
    await api(`/sales/${sale.id}/validate`, 'POST', {
      paidAmount: '0',
      paymentMode: 'ESPECES',
      forceCredit: false,
    });
  }
  // The company's own targets. 504 pieces = 42 caisses, 599 760 DA, 6 BL.
  await api(`/targets?period=${period()}`, 'PUT', {
    cells: [
      { company: true, metric: 'CA_TTC', scope: null, value: '599760' },
      { company: true, metric: 'CAISSES', scope: null, value: '20' },
      { company: true, metric: 'NB_BL', scope: null, value: '9000' },
    ],
  });
  owner = await signIn(browser, fixture.session.email, info.project.use);
  keeper = await signIn(browser, storekeeper.email, info.project.use);
});

test.afterAll(async () => {
  for (const s of [owner, keeper]) await s?.context.close();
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

async function check(page: Page, name: string, locale: Locale): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await expectNoHorizontalOverflow(page, { soft: true });
  expect.soft(await smallText(page), `${name}: text under 14 px`).toEqual([]);
  expect.soft(await numberProblems(page), `${name}: numbers`).toEqual([]);
  await page.screenshot({
    path: join(SHOTS_DIR, `kpi-${name}-${locale}-${page.viewportSize()!.width}.png`),
    fullPage: true,
  });
}

/** Every piece of visible text under 14 px, the charts included; not the header of the app. */
const smallText = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const out: string[] = [];
    const walker = document.createTreeWalker(document.querySelector('main')!, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode.textContent!.trim();
      const el = walker.currentNode.parentElement!;
      if (!text || el.closest('.sr-only, style, script, option, header')) continue;
      if (el.getClientRects().length === 0) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size < 14) out.push(`${size}px "${text.slice(0, 40)}"`);
    }
    // The column names of the phone cards are written by CSS.
    for (const el of document.querySelectorAll('main [data-label]')) {
      if (el.getClientRects().length === 0) continue;
      const before = getComputedStyle(el, '::before');
      if (before.content !== 'none' && parseFloat(before.fontSize) < 14)
        out.push(`${before.fontSize} label "${el.getAttribute('data-label')}"`);
    }
    return [...new Set(out)].slice(0, 10);
  });

/** Each number (`bdi`) that leaves its card, cell or line, or is drawn over another number. */
const numberProblems = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const boxes = [...document.querySelectorAll<HTMLElement>('main bdi')]
      .filter((b) => b.getClientRects().length > 0 && !b.closest('[data-scroll-x]'))
      .map((b) => ({ b, r: b.getBoundingClientRect() }));
    const out: string[] = [];
    for (const { b, r } of boxes) {
      for (const sel of ['[data-testid^="kpi-"], [data-testid^="stat-"]', 'dd, li, p, td, th']) {
        const box = b.closest(sel)?.getBoundingClientRect();
        if (!box) continue;
        if (r.left < box.left - 1 || r.right > box.right + 1 || r.bottom > box.bottom + 4)
          out.push(`out of ${sel.slice(0, 12)}: "${b.textContent}"`);
      }
      if (r.left < 0 || r.right > window.screen.width + 1)
        out.push(`off screen: "${b.textContent}"`);
    }
    boxes.forEach((x, i) => {
      for (const y of boxes.slice(i + 1)) {
        const w = Math.min(x.r.right, y.r.right) - Math.max(x.r.left, y.r.left);
        const h = Math.min(x.r.bottom, y.r.bottom) - Math.max(x.r.top, y.r.top);
        if (w > 1 && h > 2) out.push(`overlap: "${x.b.textContent}" and "${y.b.textContent}"`);
      }
    });
    return out.slice(0, 10);
  });

const isPhone = (page: Page) => page.viewportSize()!.width < 768;
const kpi = (measure: string, more = '') =>
  `/statistiques/kpi/${measure}?period=${period()}${more}`;

for (const locale of ['ar', 'fr'] as const) {
  test(`KPI page: the card, the state in words, the month and the targets, ${locale}`, async () => {
    const t = labels(locale).kpi;
    for (const [measure, state] of [
      ['caTtc', null],
      ['caisses', null],
      ['nbBl', null],
      ['visitsDone', t['noPlanned']!],
      ['activeClients', t['universe']!],
    ] as const) {
      const answer = await api<KpiAnswer>(`/stats/kpi/${measure}?period=${period()}`);
      const page = await open(owner, locale, kpi(measure));
      await settled(page);
      const card = page.getByTestId(`kpi-${measure}`);
      await expect(page.locator('h1')).toHaveText(t[`m_${measure}`]!);
      // The state is the API's, in words; none is made up when the API has none.
      if (answer.card.state) {
        await expect(card.getByTestId('kpi-state')).toHaveText(t[`state_${answer.card.state}`]!);
      } else {
        await expect(card.getByTestId('kpi-state')).toHaveCount(0);
      }
      if (state) await expect(card).toContainText(state);
      else await expect(card.getByTestId('kpi-base')).toContainText(t['objectif']!);
      // The card is as tall as what it says: no blank box between two of its parts.
      const gap = await card.evaluate((el) => {
        const parts = [...el.firstElementChild!.children].map((c) => c.getBoundingClientRect());
        return Math.max(...parts.slice(1).map((r, i) => r.top - parts[i]!.bottom));
      });
      expect(gap).toBeLessThanOrEqual(24);
      if (isPhone(page)) {
        const size = await card
          .getByTestId('kpi-number')
          .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        expect(size).toBeGreaterThanOrEqual(32);
      }
      await expect(page.locator('[data-slot="chart"] svg').first()).toBeVisible();
      await check(page, `page-${measure}`, locale);
    }
  });

  test(`KPI page: the month picker and the table of the days, ${locale}`, async () => {
    const t = labels(locale);
    const page = await open(owner, locale, kpi('caTtc'));
    await settled(page);
    const panel = page.getByTestId('kpi-month-panel');
    await panel.getByRole('button', { name: t.stats['showTable']!, exact: true }).click();
    await expect(panel.locator('tbody tr').first()).toContainText(`${period()}-01`);
    await expect(panel.locator('tbody')).toContainText(t.kpi['dayOff']!);
    await check(page, 'days-table', locale);
    await page.getByRole('button', { name: t.kpi['previousMonth']!, exact: true }).click();
    await expect(page).not.toHaveURL(new RegExp(`period=${period()}`));
    await settled(page);
    await expect(page.getByTestId('kpi-caTtc')).toContainText(t.kpi['noObjectif']!);
  });

  test(`KPI page: eight tabs, trucks and posts first, the sorted table, the groups with no name, ${locale}`, async () => {
    const t = labels(locale);
    const page = await open(owner, locale, kpi('caTtc'));
    await settled(page);
    const tabs = page.getByRole('tab');
    // Phase 41b: the truck and the two posts come first and the page opens on the truck;
    // the people are "Par personne".
    await expect(tabs).toHaveCount(8);
    await expect(page.locator('#kpi-tab-vehicle')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#kpi-tab-member')).toHaveText(t.kpi['tab_member']!);
    for (const tab of ['vehicle', 'supervisorPost', 'areaPost']) {
      const button = page.getByRole('tab', { name: t.kpi[`tab_${tab}`]!, exact: true });
      await button.click();
      await expect(button).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#kpi-split')).toBeVisible();
      await settled(page);
      await expectNoHorizontalOverflow(page);
    }
    const split = page.locator('#kpi-split');
    const table = page.getByTestId('kpi-split-table');
    for (const tab of ['member', 'product', 'category', 'clientCommune', 'canal']) {
      const button = page.getByRole('tab', { name: t.kpi[`tab_${tab}`]!, exact: true });
      await button.click();
      await expect(button).toHaveAttribute('aria-selected', 'true');
      await expect(button.locator('svg')).toBeVisible();
      await expect(split.locator('.recharts-bar-rectangle').first()).toBeVisible();
      await check(page, `tab-${tab}`, locale);
      await split.getByRole('button', { name: t.stats['showTable']!, exact: true }).click();
      await expect(table).toBeVisible();
      if (tab === 'clientCommune') {
        await expect(table).toContainText(COMMUNE[locale]);
        await expect(table).toContainText(t.kpi['none_clientCommune']!);
      }
      if (tab === 'canal') await expect(table).toContainText(t.kpi['none_canal']!);
      await check(page, `table-${tab}`, locale);
    }
    // Sorted the other way round: the first row becomes the last.
    await page.getByRole('tab', { name: t.kpi['tab_product']!, exact: true }).click();
    await split.getByRole('button', { name: t.stats['showTable']!, exact: true }).click();
    const names = () => table.locator('tbody th').allInnerTexts();
    const before = await names();
    expect(before.length).toBe(3);
    if (isPhone(page)) await page.locator('#kpi-sort').selectOption('valueAsc');
    else {
      await table.getByRole('button', { name: t.kpi['m_caTtc']! }).click();
      await expect(table.locator('th[aria-sort="ascending"]')).toHaveCount(1);
    }
    expect(await names()).toEqual([...before].reverse());
  });

  test(`KPI page: a line of the table opens its sales, and the splits that cannot be, ${locale}`, async () => {
    const t = labels(locale);
    let page = await open(owner, locale, kpi('caTtc', '&tab=member'));
    await settled(page);
    await page
      .locator('#kpi-split')
      .getByRole('button', { name: t.stats['showTable']!, exact: true })
      .click();
    await page.getByTestId('kpi-split-table').getByRole('link', { name: sellerName }).click();
    await page.waitForURL(/\/ventes\?.*sellerId=/);
    await expect(page.getByTestId('sales-summary')).toBeVisible();

    page = await open(owner, locale, kpi('visitsDone', '&tab=product'));
    await settled(page);
    await expect(page.getByTestId('kpi-split-empty')).toHaveText(t.kpi['unavailable']!);
    await check(page, 'unavailable', locale);
    page = await open(owner, locale, kpi('activeClients', '&tab=product'));
    await settled(page);
    await expect(page.getByTestId('kpi-not-additive')).toHaveText(t.kpi['notAdditive']!);
  });

  test(`very long amounts stay whole on the KPI page and on /statistiques, ${locale}`, async () => {
    for (const [value, shown] of [
      ['61061507.00', '61 061 507,00 DA'],
      ['1061061507.00', '1 061 061 507,00 DA'],
    ] as const) {
      // Every amount of the answers becomes the long one: the app itself draws it.
      const long = (route: RegExp) =>
        owner.page.route(route, async (r) => {
          const response = await r.fetch();
          const body = (await response.text()).replace(/"-?\d+\.\d\d"/g, `"${value}"`);
          await r.fulfill({ response, body });
        });
      await long(/\/stats\/kpi\/caTtc/);
      await long(/\/stats\/distribution\//);
      try {
        for (const [path, card] of [
          [kpi('caTtc'), 'kpi-caTtc'],
          ['/statistiques', 'stat-caTtc'],
        ] as const) {
          const page = await open(owner, locale, path);
          await settled(page);
          const number = page.getByTestId(card).getByTestId('kpi-number');
          expect((await number.innerText()).replace(/\s+/g, ' ').trim()).toBe(shown);
          // The digits are on one line.
          const lines = await number.evaluate((el) => {
            const digits = el.querySelector('bdi > span')!;
            return digits.getClientRects().length;
          });
          expect(lines).toBe(1);
          await check(page, `long-${card}-${value.length}`, locale);
          await page
            .getByRole('button', { name: labels(locale).stats['showTable']!, exact: true })
            .last()
            .click();
          await check(page, `long-table-${card}-${value.length}`, locale);
        }
      } finally {
        await owner.page.unrouteAll({ behavior: 'wait' });
      }
    }
  });

  test(`/statistiques: cards, KPI links and every view with no text under 14 px, ${locale}`, async () => {
    const t = labels(locale);
    let page = await open(owner, locale, '/statistiques');
    await settled(page);
    const cards = page.getByTestId('kpi-grid').locator('[data-testid^="stat-"]');
    await expect(cards).toHaveCount(14);
    const [first, second] = [
      (await cards.nth(0).boundingBox())!,
      (await cards.nth(1).boundingBox())!,
    ];
    if (isPhone(page)) {
      expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
      expect(first.width).toBeGreaterThanOrEqual(page.viewportSize()!.width - 40);
    } else expect(second.y).toBe(first.y);
    // The charts are full width: one under the other.
    const charts = page.locator('main [data-slot="chart"]');
    await expect(charts.first()).toBeVisible();
    await check(page, 'stats-global', locale);

    // The whole card is one link to the KPI page of the month.
    await page.getByTestId('stat-caTtc').click();
    await page.waitForURL(new RegExp(`/statistiques/kpi/caTtc\\?period=${period()}`));
    await expect(page.getByTestId('kpi-caTtc')).toBeVisible();
    // Two days are not the month of the KPI page: the card keeps the list of those days.
    page = await open(owner, locale, '/statistiques?period=custom&from=2026-01-02&to=2026-01-03');
    await settled(page);
    await expect(
      page.locator('[data-testid^="stat-"] a, a[data-testid^="stat-"]').first(),
    ).toBeVisible();
    await expect(
      page.locator(
        '[data-testid^="stat-"] a[href*="/kpi/"], a[data-testid^="stat-"][href*="/kpi/"]',
      ),
    ).toHaveCount(0);
    // The KPI page knows no filter: with one, the card opens the list behind it, as before.
    page = await open(owner, locale, `/statistiques?clientCommunes=${COMMUNE.code}`);
    await settled(page);
    await expect(page.getByTestId('stat-caTtc').locator('a')).toHaveAttribute(
      'href',
      /^\/ventes\?/,
    );

    for (const view of [
      'vehicles',
      'zones',
      'products',
      'clients',
      'visits',
      'orders',
      'dispersion',
      'targets',
      'day',
    ]) {
      page = await open(owner, locale, `/statistiques?view=${view}`);
      await settled(page);
      await check(page, `stats-${view}`, locale);
      const toggles = page.getByRole('button', { name: t.stats['showTable']!, exact: true });
      while ((await toggles.count()) > 0) await toggles.first().click();
      await check(page, `stats-${view}-table`, locale);
    }
  });

  test(`dark mode: the text of the charts stays readable, ${locale}`, async () => {
    const page = await open(owner, locale, kpi('caisses'));
    await page.evaluate(() => localStorage.setItem('theme', 'dark'));
    try {
      await open(owner, locale, kpi('caisses'));
      await settled(page);
      await expect(page.locator('html')).toHaveClass(/dark/);
      await expect(page.locator('#kpi-split .recharts-bar-rectangle').first()).toBeVisible();
      await check(page, 'dark-page', locale);
      const ratios = await page.evaluate(() => {
        const ctx = document
          .createElement('canvas')
          .getContext('2d', { willReadFrequently: true })!;
        const light = (color: string) => {
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
          const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => {
            const c = v / 255;
            return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          }) as [number, number, number];
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        return [...document.querySelectorAll('[data-slot="chart"] svg text')].map((el) => {
          const card = getComputedStyle(el.closest('[data-slot="card"]')!).backgroundColor;
          const [a, b] = [light(getComputedStyle(el).fill), light(card)];
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        });
      });
      expect(ratios.length).toBeGreaterThan(4);
      expect(Math.min(...ratios)).toBeGreaterThanOrEqual(4.5);
      await open(owner, locale, '/statistiques');
      await settled(page);
      await check(page, 'dark-stats', locale);
    } finally {
      await page.evaluate(() => localStorage.setItem('theme', 'light'));
    }
  });

  test(`no access and an unknown measure are said in words, ${locale}`, async () => {
    const t = labels(locale).kpi;
    let page = await open(keeper, locale, kpi('caTtc'));
    await expect(page.getByText(t['forbiddenTitle']!, { exact: true })).toBeVisible();
    await expect(page.getByTestId('kpi-caTtc')).toHaveCount(0);
    await check(page, 'forbidden', locale);
    // His /statistiques has no link to a page he is refused.
    page = await open(keeper, locale, '/statistiques');
    await settled(page);
    await expect(page.locator('main a[href^="/statistiques/kpi/"]')).toHaveCount(0);
    page = await open(owner, locale, '/statistiques/kpi/inconnu');
    await expect(page.getByText(t['unknownTitle']!, { exact: true })).toBeVisible();
    await check(page, 'unknown', locale);
  });
}
