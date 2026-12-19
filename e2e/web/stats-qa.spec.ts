/**
 * Independent QA of phase 40f on the screens: keyboard only, reduced motion, the back button,
 * a negative figure and an objectif of 0, a lead without the statistics module, a seller who
 * types the address of somebody else. Not in a project of playwright.config.ts yet: add
 * `stats-qa` to the testMatch of the three projects to run it with the others.
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { closeDb, query } from '../lib/db.ts';
import { fixtureQuery } from '../lib/fiscal-fixture.ts';
import { type Homes, PASSWORD, seedHomes } from '../lib/homes-fixture.ts';
import { call, idemKey } from '../lib/http.ts';
import { expectNoHorizontalOverflow } from './mobile-helpers.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
const fr = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../apps/web/src/messages/fr.json', import.meta.url)),
    'utf8',
  ),
) as Record<string, Record<string, string>>;
const TILE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

interface Session {
  context: BrowserContext;
  page: Page;
}
let homes: Homes;
let lead: Session;
let chef: Session;
let seller: Session;
let last: string;

async function signIn(
  browser: Browser,
  email: string,
  use: Record<string, unknown>,
): Promise<Session> {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = use as never;
  const context = await browser.newContext({
    viewport,
    userAgent,
    deviceScaleFactor,
    isMobile,
    hasTouch,
    baseURL: WEB,
    storageState: { cookies: [], origins: [] },
    reducedMotion: 'reduce',
  });
  await context.route(/tile\.openstreetmap\.org/, (r) =>
    r.fulfill({ contentType: 'image/png', body: TILE }),
  );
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

const settled = (page: Page) =>
  expect(page.locator('main [aria-busy="true"], main [data-slot="skeleton"]')).toHaveCount(0);
/** The page a link opened has its figures: nothing busy is also true before it is drawn. */
async function drawn(page: Page): Promise<void> {
  await page.locator('#kpi-month').waitFor();
  await page.getByTestId('kpi-caTtc').waitFor();
  await settled(page);
}
async function open(s: Session, path: string): Promise<Page> {
  await s.page.goto(path);
  await s.page.waitForLoadState('networkidle');
  await settled(s.page);
  return s.page;
}

/** Presses Tab until the focus is in `selector`; the focus must be visible on the way. */
async function tabTo(page: Page, selector: string, limit = 120): Promise<void> {
  const look = () =>
    page.evaluate((s) => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const style = getComputedStyle(el);
      // The ring of a card link is drawn around its card.
      const card = el.closest('[data-testid="person-card"], [data-testid^="kpi-"]');
      return {
        there: el.matches(s),
        shown:
          style.outlineStyle !== 'none' ||
          style.boxShadow !== 'none' ||
          // Tailwind's ring: a spread of 3 px with no offset and no blur.
          (!!card && / 0px 0px 0px 3px/.test(getComputedStyle(card).boxShadow)),
      };
    }, selector);
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press('Tab');
    if (!(await look())?.there) continue;
    // With reduced motion the app gives every change 0.01 ms: the ring is there a frame later.
    await expect
      .poll(async () => (await look())?.shown, { message: `${selector}: the focus is visible` })
      .toBe(true);
    return;
  }
  throw new Error(`${selector} is not reached with ${limit} Tab`);
}

test.beforeAll(async ({ browser }, info) => {
  test.setTimeout(420_000);
  homes = await seedHomes();
  const { fixture, gamma, period } = homes;
  const token = fixture.session.token;
  const api = async <T>(path: string, method: string, body: unknown) =>
    (
      await call<T>(path, {
        method: method as 'POST',
        token,
        body,
        ...(method === 'POST' ? { idempotencyKey: idemKey('sqa') } : {}),
      })
    ).body;
  // Gamma: a sale of last month, half of it given back this month. And an objectif of 0.
  const first = new Date(`${period}-01T11:00:00Z`);
  first.setUTCMonth(first.getUTCMonth() - 1);
  last = first.toISOString().slice(0, 7);
  const sale = await api<{ id: string }>('/sales', 'POST', {
    type: 'BL',
    clientId: fixture.clientId,
    sellerId: gamma.id,
    documentDate: homes.today,
    lines: [
      { productId: fixture.productId, unitId: fixture.baseUnitId, qty: '4', unitPriceHt: '1000' },
    ],
  });
  await api(`/sales/${sale.id}/validate`, 'POST', {
    paidAmount: '0',
    paymentMode: 'ESPECES',
    forceCredit: false,
  });
  const moved = await fixtureQuery(
    `UPDATE sales SET "validatedAt" = $1::timestamptz, "documentDate" = ($1::timestamptz)::date
     WHERE id = $2::uuid AND "tenantId" = $3::uuid RETURNING id`,
    [first.toISOString(), sale.id, fixture.session.tenantId],
  );
  if (moved.length !== 1) throw new Error('stats-qa: last month was not written');
  const { lines } = (await call<{ lines: { id: string }[] }>(`/sales/${sale.id}`, { token })).body;
  await api(`/sales/${sale.id}/returns`, 'POST', {
    disposition: 'RESTOCK',
    reason: 'retour',
    lines: [{ saleLineId: lines[0]!.id, qty: '2' }],
  });
  await api(`/targets?period=${period}`, 'PUT', {
    cells: [{ userId: gamma.id, metric: 'CA_TTC', scope: null, value: '0' }],
  });
  lead = await signIn(browser, homes.supervisor.email, info.project.use);
  chef = await signIn(browser, homes.chef.email, info.project.use);
  seller = await signIn(browser, homes.alpha.email, info.project.use);
});

test.afterAll(async () => {
  for (const s of [lead, chef, seller]) await s?.context.close();
  await closeDb();
});

test('keyboard only: from the home to the KPI page, its tabs, its table, the member page', async () => {
  test.setTimeout(180_000);
  let page = await open(lead, '/tableau-de-bord');
  await tabTo(page, '[data-testid="kpi-caTtc"], [data-testid="kpi-caTtc"] a');
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/statistiques\/kpi\/caTtc/);
  await drawn(page);
  await tabTo(page, `button[aria-label="${fr['kpi']!['previousMonth']!}"]`);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`period=${last}`));
  await settled(page);
  await tabTo(page, '[role="tab"][aria-selected="true"]');
  await page.keyboard.press('ArrowRight');
  // Phase 41b: the page opens on the truck tab, the posts follow it.
  await expect(page.locator('#kpi-tab-supervisorPost')).toBeFocused();
  await expect(page.locator('#kpi-tab-supervisorPost')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#kpi-tab-vehicle')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#kpi-tab-canal')).toBeFocused();
  // The focus leaves the tabs for what they show.
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.activeElement?.getAttribute('role') === 'tab')).toBe(
    false,
  );

  page = await open(lead, '/tableau-de-bord');
  await tabTo(page, `a[href^="/equipe/${homes.alpha.id}"]`);
  await page.keyboard.press('Enter');
  await page.waitForURL(new RegExp(`/equipe/${homes.alpha.id}`));
  await drawn(page);
  await tabTo(page, `button[aria-label="${fr['kpi']!['nextMonth']!}"]`);
  await tabTo(page, '[data-testid="member-route-day"] a', 200);

  page = await open(chef, '/tableau-de-bord');
  await tabTo(page, '[data-testid="person-card"], [data-testid="person-card"] a');
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/statistiques\/kpi\/caTtc\?.*scope=team|\/equipe\//);
});

test('reduced motion: nothing moves on the three pages', async () => {
  for (const [s, path] of [
    [lead, '/tableau-de-bord'],
    [chef, '/tableau-de-bord'],
    [lead, '/statistiques/kpi/caTtc'],
    [lead, `/equipe/${homes.alpha.id}`],
  ] as const) {
    await s.page.goto(path);
    await s.page.locator('[data-testid="kpi-caTtc"]').waitFor();
    const moving = await s.page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => Number(a.effect?.getComputedTiming().duration ?? 0) > 1)
        .map((a) => (a.effect as KeyframeEffect).target?.className ?? ''),
    );
    expect(moving, path).toEqual([]);
  }
});

test('back: the month and the tab are kept, then the home is behind', async () => {
  const page = await open(lead, '/tableau-de-bord');
  await page.getByTestId('kpi-caTtc').click();
  await page.waitForURL(/\/statistiques\/kpi\/caTtc/);
  await settled(page);
  await page.getByRole('button', { name: fr['kpi']!['previousMonth']!, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`period=${last}`));
  await settled(page);
  await page.locator('#kpi-tab-clientCommune').click();
  await expect(page).toHaveURL(/tab=clientCommune/);
  const kept = page.url();
  await page.locator('main').getByRole('link', { name: fr['kpi']!['back']! }).click();
  await page.waitForURL((url) => url.pathname === '/statistiques');
  await page.goBack();
  await expect(page).toHaveURL(kept);
  await settled(page);
  await expect(page.locator('#kpi-month')).toHaveValue(last);
  await expect(page.locator('#kpi-tab-clientCommune')).toHaveAttribute('aria-selected', 'true');
  await page.goBack();
  await page.waitForURL((url) => url.pathname === '/tableau-de-bord');
  await expect(page.getByTestId('lead-home')).toBeVisible();
});

test('a negative figure and an objectif of 0 are shown as they are', async () => {
  const path = `/statistiques/kpi/caTtc?scope=member&id=${homes.gamma.id}`;
  let page = await open(lead, path);
  const card = page.getByTestId('kpi-caTtc');
  // 2 pieces given back: -2 380,00 DA, with a minus sign on its left.
  await expect(card.getByTestId('kpi-value')).toContainText(/[-−]\s?2\s380,00/);
  await expect(card.getByTestId('kpi-base')).toContainText('0,00');
  await expect(card.getByTestId('kpi-state')).toHaveCount(0);
  await expect(card).not.toContainText(/NaN|Infinity|undefined|null/);
  await expect(page.locator('main')).not.toContainText(/NaN|Infinity/);
  await expectNoHorizontalOverflow(page, { soft: true });
  // The charts draw it: no broken shape.
  const broken = await page.locator('main svg [d*="NaN"], main svg [height^="-"]').count();
  expect(broken).toBe(0);
  page = await open(lead, `/equipe/${homes.gamma.id}`);
  await expect(page.getByTestId('kpi-caTtc').getByTestId('kpi-value')).toContainText(
    /[-−]\s?2\s380,00/,
  );
  await expect(page.locator('main')).not.toContainText(/NaN|Infinity/);
  page = await open(lead, '/tableau-de-bord');
  const person = page.getByTestId('person-card').filter({ hasText: homes.gamma.name });
  await expect(person).toContainText(fr['kpi']!['noObjectif']!);
});

test('a seller who types an address is refused in words, with no figure of anybody', async () => {
  // /statistiques is not in the menu of a seller (phase 37), so RouteGuard closes what is under
  // it; the API itself answers him his own figures, and refuses the others (kpi-qa-rights).
  for (const path of [
    '/statistiques/kpi/caTtc',
    `/statistiques/kpi/caTtc?scope=member&id=${homes.beta.id}`,
    '/statistiques/kpi/caTtc?scope=company',
    `/equipe/${homes.beta.id}`,
  ]) {
    const page = await open(seller, path);
    await expect(page.getByText(fr['nav']!['forbiddenTitle']!, { exact: true })).toBeVisible();
    await expect(page.locator('main')).not.toContainText(homes.beta.name);
    await expect(page.getByTestId('kpi-caTtc')).toHaveCount(0);
    await expect(page.getByTestId('member-zone')).toHaveCount(0);
  }
});

for (const pause of [400, 0]) {
  test(`tabs of the KPI page: ArrowRight twice, ${pause} ms apart, moves two tabs`, async () => {
    const page = await open(lead, '/statistiques/kpi/caTtc');
    await drawn(page);
    await page.locator('#kpi-tab-member').focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(pause);
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#kpi-tab-category')).toBeFocused();
    await expect(page.locator('#kpi-tab-category')).toHaveAttribute('aria-selected', 'true');
  });
}

test('/statistiques of a lead: a card is not a link to another figure, the buttons say whose', async () => {
  const page = await open(lead, '/statistiques');
  await page.getByTestId('stat-caTtc').waitFor();
  await settled(page);
  const toKpi = '[href^="/statistiques/kpi/"]';
  await expect(
    page.locator(`[data-testid^="stat-"] a${toKpi}, a[data-testid^="stat-"]${toKpi}`),
  ).toHaveCount(0);
  const buttons = page.locator('nav a[href^="/statistiques/kpi/"]');
  await expect(buttons).toHaveCount(5);
  await buttons.first().click();
  await page.waitForURL(/\/statistiques\/kpi\/caTtc/);
  await drawn(page);
  // The subject line: these are the figures of his team.
  await expect(page.locator('main')).toContainText(homes.supervisor.name);
});

test('the API of before 40f: the old home, and the follow-up without the factures', async () => {
  const { page } = lead;
  await page.route(/\/stats\/home/, (r) =>
    r.fulfill({
      status: 404,
      contentType: 'application/json',
      headers: {
        'Access-Control-Allow-Origin': WEB,
        'Access-Control-Allow-Credentials': 'true',
      },
      body: JSON.stringify({ code: 'NOT_FOUND', message: 'Cannot GET /stats/home' }),
    }),
  );
  await page.route(/\/stats\/objectives/, async (r) => {
    const response = await r.fetch();
    const body = (await response.json()) as {
      totals: Record<string, unknown>;
      members: Record<string, unknown>[];
    };
    for (const row of [body.totals, ...body.members]) delete row['factures'];
    await r.fulfill({ response, json: body });
  });
  try {
    await open(lead, '/tableau-de-bord');
    await expect(
      page.getByRole('button', { name: fr['dashboard']!['organise']!, exact: true }),
    ).toBeVisible();
    await expect(page.getByTestId('lead-home')).toHaveCount(0);
    await open(lead, '/objectifs/suivi');
    await expect(page.getByTestId('total-da')).toBeVisible();
    await expect(page.getByTestId('total-factures')).toHaveCount(0);
  } finally {
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('a card is one link with a short name, and a click anywhere on it opens the page', async () => {
  const page = await open(lead, '/tableau-de-bord');
  const card = page.getByTestId('person-card').filter({ hasText: homes.alpha.name });
  const link = card.getByRole('link');
  await expect(link).toHaveCount(1);
  await expect(link).toHaveAccessibleName(`${fr['home']!['openMember']!} : ${homes.alpha.name}`);
  expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await link.focus();
  await page.keyboard.press('Shift+Tab');
  const ring = () => card.evaluate((el) => getComputedStyle(el).boxShadow);
  const without = await ring();
  await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  expect(await ring()).not.toBe(without);
  // Its first corner, in the padding of the card.
  await card.click({ position: { x: 6, y: 6 } });
  await page.waitForURL(new RegExp(`/equipe/${homes.alpha.id}`));
});

// Last: it takes the module away from the company.
test('a lead without the statistics module keeps the old home', async ({ browser }, info) => {
  test.setTimeout(180_000);
  const { tenantId, token } = homes.fixture.session;
  await query(
    `UPDATE tenants SET "featureRevokes" = ARRAY['DISTRIBUTION_STATS'] WHERE id = $1::uuid`,
    [tenantId],
  );
  // The API reads the modules again after a minute.
  await expect
    .poll(
      async () =>
        (
          await fetch(
            `${process.env['API'] ?? 'http://localhost:3003'}/stats/objectives?period=${homes.period}`,
            { headers: { Authorization: `Bearer ${token}` } },
          )
        ).status,
      { timeout: 90_000, intervals: [5_000] },
    )
    .toBe(403);
  const s = await signIn(browser, homes.supervisor.email, info.project.use);
  try {
    let page = await open(s, '/tableau-de-bord');
    await expect(page.getByTestId('lead-home')).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: fr['dashboard']!['organise']!, exact: true }),
    ).toBeVisible();
    page = await open(s, '/statistiques/kpi/caTtc');
    await expect(page.getByTestId('kpi-caTtc')).toHaveCount(0);
    page = await open(s, `/equipe/${homes.alpha.id}`);
    await expect(page.locator('main')).not.toContainText(/NaN|undefined/);
    // The zone of his member is not a figure: it stays.
    await expect(page.getByTestId('member-zone')).toBeVisible();
  } finally {
    await s.context.close();
  }
});
