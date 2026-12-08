/**
 * Objectifs SVP (phase 40e) on screen: the targets grid (/objectifs: the sheet on a computer,
 * one person at a time on a phone, reste a repartir live, save all, copy last month, read
 * only for a seller), the follow-up (/objectifs/suivi), the work calendar of the settings
 * and the caisse unit of a product. Phase 41a: each line says when its target is on the
 * truck or the post, and the office moves the month's person targets there. In Arabic (RTL) and French, at the width of the project
 * (393 px on `mobile`, 360 px on `mobile-360`, 1280 px on `desktop`). Nothing scrolls
 * sideways, and what is saved is read back from the API.
 */
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFixture, uniq, type Fixture } from '../api/fixture.ts';
import { call, idemKey, request as rawRequest } from '../lib/http.ts';
import { freshTotp } from '../lib/totp.ts';
import { expectNoHorizontalOverflow } from './mobile-helpers.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
const PASSWORD = 'Audit1234!';
const SHOTS_DIR =
  process.env['SHOTS_DIR'] ?? fileURLToPath(new URL('../artifacts/mobile/', import.meta.url));
const MESSAGES_DIR = fileURLToPath(new URL('../../apps/web/src/messages/', import.meta.url));
const ADMIN_FILE = fileURLToPath(new URL('../.auth/admin.json', import.meta.url));

type Locale = 'ar' | 'fr';
type Words = Record<string, string>;
interface Labels {
  nav: Words;
  errors: Words;
  common: Words;
  objectives: Words;
  workCalendar: Words;
  products: Words;
}
const labels = (locale: Locale): Labels =>
  JSON.parse(readFileSync(join(MESSAGES_DIR, `${locale}.json`), 'utf8')) as Labels;
const fill = (message: string, values: Words) =>
  Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v), message);

const algiers = (instant: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(instant);
const thisMonth = () => algiers(new Date()).slice(0, 7);
const lastMonth = () => {
  const [y, m] = thisMonth().split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
};

interface Staff {
  id: string;
  name: string;
  email: string;
  token: string;
}
interface Session {
  context: BrowserContext;
  page: Page;
}
type Cell = { caisses: string | null; da: string | null; nbBl: string | null };
interface Grid {
  rows: { id: string; cells: Record<string, Cell> }[];
  received: Record<string, Cell> | null;
  canEdit: boolean;
}

let fixture: Fixture;
let owner: Session;
let sellerSession: Session;
let keeperSession: Session;
let keeper: Staff;
let supervisor: Staff;
let sellerA: Staff;
let sellerB: Staff;
let loneSeller: Staff;
let truckSeller: Staff;
let chef: Staff;
let truckCode: string;
let postName: string;
let familyId: string;
let cartonUnitId: string;
let productOne: { id: string };
let productTwo: { id: string };
let bareProduct: { id: string };

const request = async <T>(token: string, path: string, method = 'GET', body?: unknown) =>
  (
    await call<T>(path, {
      method: method as 'GET',
      token,
      body,
      ...(method === 'POST' ? { idempotencyKey: idemKey('ob') } : {}),
    })
  ).body;
const api = <T>(path: string, method = 'GET', body?: unknown) =>
  request<T>(fixture.session.token, path, method, body);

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

async function invite(role: string, name: string, managerId: string | null): Promise<Staff> {
  const email = `${uniq('ob')}@audit.local`;
  const fullName = `${name} ${uniq('')}`;
  const invited = await api<{ user: { id: string }; inviteUrl: string }>('/users/invite', 'POST', {
    fullName,
    email,
    role,
    managerId,
    mode: 'LINK',
  });
  const accept = () =>
    call<{ accessToken: string }>(
      `/auth/invitations/${invited.inviteUrl.split('/').pop()!}/accept`,
      {
        method: 'POST',
        body: { password: PASSWORD },
        headers: { 'X-Client-Type': 'native' },
      },
    );
  const accepted = await accept().catch(async (err: unknown) => {
    if ((err as { status?: number }).status !== 429) throw err;
    await new Promise((resolve) => setTimeout(resolve, 61_000));
    return accept();
  });
  return { id: invited.user.id, name: fullName, email, token: accepted.body.accessToken };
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

const productBody = (designation: string, withCaisse: boolean) => ({
  reference: uniq('OB-'),
  designation,
  categoryId: familyId,
  baseUnitId: fixture.baseUnitId,
  tvaRate: '19',
  minStock: '0',
  units: [
    {
      unitId: fixture.baseUnitId,
      factorToBase: '1',
      barcode: null,
      isDefaultSale: true,
      isDefaultPurchase: true,
    },
    {
      unitId: cartonUnitId,
      factorToBase: '12',
      barcode: null,
      isDefaultSale: false,
      isDefaultPurchase: false,
    },
  ],
  ...(withCaisse ? { statsUnitId: cartonUnitId } : {}),
  prices: [{ unitId: fixture.baseUnitId, priceLevelId: fixture.priceLevelId, priceHt: '1000' }],
});

const putTargets = (
  period: string,
  cells: {
    userId?: string;
    teamManagerId?: string;
    company?: true;
    metric: 'CAISSES' | 'CA_TTC' | 'NB_BL';
    scope: unknown;
    value: string | null;
  }[],
) => api(`/targets?period=${period}`, 'PUT', { cells });

const gridOf = (period: string) => api<Grid>(`/targets?period=${period}&teamOf=${supervisor.id}`);
const caissesOf = async (period: string, who: Staff, col = 'total') =>
  (await gridOf(period)).rows.find((r) => r.id === who.id)?.cells[col]?.caisses ?? null;

test.beforeAll(async ({ browser }, info) => {
  test.setTimeout(420_000);
  mkdirSync(SHOTS_DIR, { recursive: true });
  fixture = await buildFixture('Objectifs audit', 'DISTRIBUTEUR');
  await liftLimits(fixture.session.tenantId);
  cartonUnitId = fixture.units.find((u) => u.code === 'CARTON')!.id;
  supervisor = await invite('SUPERVISOR', 'Superviseur', null);
  sellerA = await invite('SELLER', 'Vendeur Alpha', supervisor.id);
  sellerB = await invite('SELLER', 'Vendeur Beta', supervisor.id);
  // No supervisor and no chef de zone: the office types his targets in its company view.
  loneSeller = await invite('SELLER', 'Vendeur Seul', null);
  // A storekeeper holds neither TARGETS_VIEW nor TARGETS_EDIT.
  keeper = await invite('STOREKEEPER', 'Magasinier', null);
  familyId = (await api<{ id: string }>('/categories', 'POST', { name: uniq('Boissons ') })).id;
  productOne = await api<{ id: string }>('/products', 'POST', productBody('Eau 1.5L', true));
  productTwo = await api<{ id: string }>('/products', 'POST', productBody('Jus 1L', true));
  bareProduct = await api<{ id: string }>('/products', 'POST', productBody('Sans caisse', false));

  // The month's targets: the team received 300 caisses and 1 000 000 DA, a family target,
  // and Alpha holds 100 caisses; last month's targets are what "copy" brings over.
  const month = thisMonth();
  await putTargets(month, [
    { teamManagerId: supervisor.id, metric: 'CAISSES', scope: null, value: '300' },
    { teamManagerId: supervisor.id, metric: 'CA_TTC', scope: null, value: '1000000' },
    {
      teamManagerId: supervisor.id,
      metric: 'CAISSES',
      scope: { categoryId: familyId },
      value: '120',
    },
    { userId: sellerA.id, metric: 'CAISSES', scope: null, value: '100' },
    { userId: sellerA.id, metric: 'CA_TTC', scope: null, value: '400000' },
    { userId: loneSeller.id, metric: 'CAISSES', scope: null, value: '5' },
    { userId: sellerA.id, metric: 'NB_BL', scope: null, value: '40' },
    { teamManagerId: supervisor.id, metric: 'NB_BL', scope: null, value: '100' },
  ]);
  await putTargets(lastMonth(), [
    { userId: sellerA.id, metric: 'CAISSES', scope: null, value: '77' },
    { userId: sellerB.id, metric: 'CAISSES', scope: null, value: '40' },
  ]);
  // Phase 41a: a seller with a truck, whose DA target was typed on him before he got it (the
  // transfer moves it), and a chef de zone holding an area post.
  truckSeller = await invite('SELLER', 'Vendeur Camion', supervisor.id);
  chef = await invite('AREA_MANAGER', 'Chef Hodna', null);
  await putTargets(month, [
    { userId: truckSeller.id, metric: 'CA_TTC', scope: null, value: '250000' },
  ]);
  truckCode = uniq('VAN-');
  const truck = await api<{ id: string }>('/warehouses', 'POST', {
    name: uniq('Camion '),
    code: truckCode,
    type: 'VEHICLE',
  });
  await api(`/warehouses/${truck.id}/driver`, 'POST', { userId: truckSeller.id });
  postName = uniq('Hodna ');
  await api('/field-zones', 'POST', {
    name: postName,
    kind: 'AREA',
    wilayaCodes: [28],
    responsibleUserId: chef.id,
  });
  // One validated sale of 24 pieces (2 caisses) in Alpha's name, so the follow-up has figures.
  await api('/stock/opening', 'POST', {
    note: 'objectifs',
    lines: [{ productId: productOne.id, unitId: fixture.baseUnitId, qty: '100', unitCost: '500' }],
  });
  const sale = await api<{ id: string }>('/sales', 'POST', {
    type: 'BL',
    clientId: fixture.clientId,
    sellerId: sellerA.id,
    documentDate: algiers(new Date()),
    lines: [
      { productId: productOne.id, unitId: fixture.baseUnitId, qty: '24', unitPriceHt: '1000' },
    ],
  });
  await api(`/sales/${sale.id}/validate`, 'POST', {
    paidAmount: '0',
    paymentMode: 'ESPECES',
    forceCredit: false,
  });

  owner = await signIn(browser, fixture.session.email, info.project.use);
  sellerSession = await signIn(browser, sellerA.email, info.project.use);
  keeperSession = await signIn(browser, keeper.email, info.project.use);
});

test.afterAll(async () => {
  for (const s of [owner, sellerSession, keeperSession]) await s?.context.close();
});

const accepting = new WeakSet<Page>();

async function open(s: Session, locale: Locale, path: string): Promise<Page> {
  // The unsaved changes question of a page we leave on purpose: leave.
  if (!accepting.has(s.page)) {
    accepting.add(s.page);
    s.page.on('dialog', (d) => void d.accept());
  }
  await s.context.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: WEB }]);
  await s.page.goto(path);
  await s.page.locator('h1').first().waitFor();
  await s.page.waitForLoadState('networkidle');
  // The "Insight" badge of `next dev` sits over the bottom corner: not part of the app.
  await s.page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await expect(s.page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  return s.page;
}

async function check(page: Page, name: string, locale: Locale, fullPage = true): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  await expectNoHorizontalOverflow(page, { soft: true });
  await page.screenshot({
    path: join(SHOTS_DIR, `objectifs-${name}-${locale}-${page.viewportSize()!.width}.png`),
    fullPage,
  });
}

/** Longer than any amount of the fixture: the width a real company's month reaches. */
const LONG_DA = '61 061 507,00 DA'.replaceAll(' ', '\u00a0');

/**
 * Writes a long amount in place of every DA amount of the page, then reports each number
 * (`bdi`) that leaves its own cell or tile, or that is drawn over another number.
 */
async function longAmountProblems(page: Page): Promise<string[]> {
  return page.evaluate((long) => {
    const numbers = [...document.querySelectorAll<HTMLElement>('main bdi')].filter(
      (b) => b.getClientRects().length > 0,
    );
    const amounts = numbers.filter((b) => /DA$/.test(b.textContent!.trim()));
    if (amounts.length === 0) return ['no DA amount on the page'];
    for (const b of amounts) b.textContent = long;
    const boxes = numbers.map((b) => ({ b, r: b.getBoundingClientRect() }));
    const where = (b: HTMLElement) =>
      `${b.closest('[data-testid]')?.getAttribute('data-testid') ?? '?'} "${b.textContent}"`;
    const problems: string[] = [];
    for (const { b, r } of boxes) {
      const cell = b.closest('dd, li, p, td');
      if (!cell) {
        problems.push(`no cell: ${where(b)}`);
        continue;
      }
      const c = cell.getBoundingClientRect();
      if (r.left < c.left - 1 || r.right > c.right + 1 || r.top < c.top - 1 || r.bottom > c.bottom + 1)
        problems.push(`out of its cell: ${where(b)}`);
    }
    boxes.forEach((x, i) => {
      for (const y of boxes.slice(i + 1)) {
        const w = Math.min(x.r.right, y.r.right) - Math.max(x.r.left, y.r.left);
        const h = Math.min(x.r.bottom, y.r.bottom) - Math.max(x.r.top, y.r.top);
        if (w > 1 && h > 1) problems.push(`overlap: ${where(x.b)} and ${where(y.b)}`);
      }
    });
    return problems;
  }, LONG_DA);
}

/** In the middle of the screen, clear of the sticky bar and the dev indicator. */
const centre = (target: Locator) => target.evaluate((el) => el.scrollIntoView({ block: 'center' }));

const isPhone = (page: Page) => page.viewportSize()!.width < 768;

/** The owner opens the team of the supervisor. */
async function openTeam(locale: Locale): Promise<Page> {
  const page = await open(owner, locale, '/objectifs');
  await page.locator('#objectives-team').selectOption(supervisor.id);
  await expect(page.locator('#objectives-team')).toHaveValue(supervisor.id);
  return page;
}

/** On a phone one person is open at a time: pick the row first. */
async function pick(page: Page, rowKey: string): Promise<void> {
  if (!isPhone(page)) return;
  const back = page.getByTestId('phone-back');
  if (await back.isVisible()) await back.click();
  await page.getByTestId(`pick-${rowKey}`).click();
  await expect(page.getByTestId('phone-member')).toBeVisible();
}

const cell = (page: Page, rowKey: string, col: string, fig: 'C' | 'D' | 'N') =>
  page.getByTestId(`cell-${rowKey}-${col}-${fig}`);

for (const locale of ['ar', 'fr'] as const) {
  test(`grid: the team opens, numbers are whole, nothing scrolls sideways, ${locale}`, async () => {
    const t = labels(locale).objectives;
    const page = await openTeam(locale);
    if (isPhone(page)) {
      await expect(page.getByTestId('phone-members')).toBeVisible();
      await expect(page.getByTestId(`pick-u:${sellerA.id}`)).toContainText(sellerA.name);
      await expect(page.getByTestId(`pick-t:${supervisor.id}`)).toContainText(t['received']!);
      await check(page, 'grid-list', locale);
      await pick(page, `u:${sellerA.id}`);
      await expect(cell(page, `u:${sellerA.id}`, 'total', 'C')).toHaveValue('100.000');
      await expect(cell(page, `u:${sellerA.id}`, 'total', 'D')).toHaveValue('400000.00');
      // Every field of the card sits fully on screen, with a thumb-sized target.
      for (const fig of ['C', 'D'] as const) {
        const box = (await cell(page, `u:${sellerA.id}`, 'total', fig).boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
      await check(page, 'grid-member', locale);
      // The family card opens on its products.
      await page.getByTestId(`toggle-c:${familyId}`).click();
      await expect(page.getByTestId(`card-p:${productOne.id}`)).toBeVisible();
      await expect(page.getByTestId(`card-p:${productTwo.id}`)).toBeVisible();
    } else {
      await expect(page.getByTestId('targets-table')).toBeVisible();
      // The first value column is the total: its header says so.
      await expect(page.getByTestId('targets-table').locator('thead th').nth(1)).toContainText(
        t['total']!,
      );
      await expect(page.getByTestId(`row-u:${sellerA.id}`)).toContainText(sellerA.name);
      await expect(page.getByTestId('row-received')).toContainText(t['received']!);
      await expect(cell(page, `u:${sellerA.id}`, 'total', 'C')).toHaveValue('100.000');
      await check(page, 'grid', locale);
      // A family opens on its products.
      await page.getByTestId(`toggle-c:${familyId}`).click();
      await expect(cell(page, `u:${sellerA.id}`, `p:${productOne.id}`, 'C')).toBeVisible();
      await check(page, 'grid-open', locale);
    }
  });

  test(`grid: reste a repartir follows what is typed, "depasse" in words, ${locale}`, async () => {
    const t = labels(locale).objectives;
    await putTargets(thisMonth(), [
      { userId: sellerB.id, metric: 'CAISSES', scope: null, value: null },
    ]);
    const page = await openTeam(locale);
    const total = page.getByTestId('remaining-total-C');
    if (!isPhone(page)) {
      // 300 received - 100 for Alpha.
      await expect(total).toContainText('200');
      await cell(page, `u:${sellerB.id}`, 'total', 'C').fill('50');
      await expect(total).toContainText('150');
      await cell(page, `u:${sellerB.id}`, 'total', 'C').fill('250');
      await expect(total).toContainText('50');
      await expect(total).toContainText(t['over']!);
      await expect(total).toHaveAttribute('data-over', 'true');
      await check(page, 'grid-over', locale);
    } else {
      await pick(page, `u:${sellerB.id}`);
      await expect(total).toContainText('200');
      await cell(page, `u:${sellerB.id}`, 'total', 'C').fill('50');
      await expect(total).toContainText('150');
      await cell(page, `u:${sellerB.id}`, 'total', 'C').fill('250');
      await expect(total).toContainText(t['over']!);
      await expect(total).toHaveAttribute('data-over', 'true');
      await check(page, 'grid-over', locale);
    }
    // Nothing was saved.
    expect(await caissesOf(thisMonth(), sellerB)).toBeNull();
  });

  test(`grid: save all round trip, a wrong value is refused in place, ${locale}`, async () => {
    const t = labels(locale).objectives;
    await putTargets(thisMonth(), [
      { userId: sellerB.id, metric: 'CAISSES', scope: null, value: null },
    ]);
    const page = await openTeam(locale);
    await pick(page, `u:${sellerB.id}`);
    const save = page.getByTestId('save-targets');
    await expect(save).toBeDisabled();

    await cell(page, `u:${sellerB.id}`, 'total', 'C').fill('abc');
    await expect(page.getByTestId(`cell-u:${sellerB.id}-total-C-problem`)).toContainText(
      t['invalidCell']!,
    );
    await expect(save).toBeDisabled();

    await cell(page, `u:${sellerB.id}`, 'total', 'C').fill('55,5');
    await expect(save).toBeEnabled();
    await check(page, 'grid-typed', locale, false);
    await save.click();
    await expect.poll(() => caissesOf(thisMonth(), sellerB)).toBe('55.500');
    await expect(save).toBeDisabled();
    // Read back on screen after a reload.
    await open(owner, locale, '/objectifs');
    await page.locator('#objectives-team').selectOption(supervisor.id);
    await pick(page, `u:${sellerB.id}`);
    await expect(cell(page, `u:${sellerB.id}`, 'total', 'C')).toHaveValue('55.500');
  });

  test(`grid: copy last month fills only the empty boxes, ${locale}`, async () => {
    const t = labels(locale).objectives;
    // Alpha already holds 100 (skipped), Beta is empty (copied from last month's 40).
    await putTargets(thisMonth(), [
      { userId: sellerB.id, metric: 'CAISSES', scope: null, value: null },
    ]);
    const page = await openTeam(locale);
    await page.getByTestId('copy-last-month').click();
    await expect(page.getByText(fill(t['copied']!, { copied: '1', skipped: '1' }))).toBeVisible();
    await expect.poll(() => caissesOf(thisMonth(), sellerB)).toBe('40.000');
    expect(await caissesOf(thisMonth(), sellerA)).toBe('100.000');
    await check(page, 'grid-copied', locale, false);
  });

  test(`grid: the company view groups the sellers with no supervisor, ${locale}`, async () => {
    const t = labels(locale).objectives;
    const page = await open(owner, locale, '/objectifs');
    const group = page.getByTestId('group-no-supervisor');
    await expect(group).toContainText(t['noSupervisor']!);
    const key = `u:${loneSeller.id}`;
    if (isPhone(page)) {
      await expect(page.getByTestId(`pick-${key}`)).toContainText(loneSeller.name);
      await centre(group);
      await check(page, 'grid-no-supervisor', locale);
      await pick(page, key);
    } else {
      await expect(page.getByTestId(`row-${key}`)).toContainText(loneSeller.name);
      await check(page, 'grid-no-supervisor', locale);
    }
    await expect(cell(page, key, 'total', 'C')).toHaveValue('5.000');
  });

  test(`grid: the company line and Nb BL, typed, split live and saved, ${locale}`, async () => {
    const t = labels(locale).objectives;
    const clear = (['CAISSES', 'CA_TTC', 'NB_BL'] as const).map((metric) => ({
      company: true as const,
      metric,
      scope: null,
      value: null,
    }));
    await putTargets(thisMonth(), clear);
    try {
      const page = await open(owner, locale, '/objectifs');
      if (isPhone(page)) {
        await expect(page.getByTestId('pick-company')).toContainText(t['companyTarget']!);
        await check(page, 'company-list', locale);
      } else {
        await expect(page.getByTestId('row-received')).toContainText(t['companyTarget']!);
      }
      await pick(page, 'company');
      await cell(page, 'company', 'total', 'C').fill('1000');
      await cell(page, 'company', 'total', 'D').fill('61061507');
      await cell(page, 'company', 'total', 'N').fill('12,5');
      await expect(page.getByTestId('cell-company-total-N-problem')).toContainText(
        t['invalidCell']!,
      );
      await expect(page.getByTestId('save-targets')).toBeDisabled();
      await cell(page, 'company', 'total', 'N').fill('500');
      // 1 000 - 300 (the team) - 5 (the seller with no supervisor); 500 - 100 BL.
      await expect(page.getByTestId('remaining-total-C')).toContainText('695');
      await expect(page.getByTestId('remaining-total-N')).toContainText('400');
      // A family has no Nb BL box.
      await expect(page.getByTestId(`cell-company-c:${familyId}-N`)).toHaveCount(0);
      if (isPhone(page)) {
        for (const fig of ['C', 'D', 'N'] as const) {
          const box = (await cell(page, 'company', 'total', fig).boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
          expect(box.height).toBeGreaterThanOrEqual(44);
        }
      }
      await page.getByTestId('save-targets').click();
      const saved = async () =>
        (await api<Grid>(`/targets?period=${thisMonth()}`)).received?.['total'] ?? null;
      await expect.poll(saved).toEqual({ caisses: '1000.000', da: '61061507.00', nbBl: '500' });
      await expect(page.getByTestId('save-targets')).toBeDisabled();
      await check(page, 'company', locale);
      const follow = await open(owner, locale, '/objectifs/suivi');
      await expect(follow.getByTestId('total-factures')).toContainText(t['nbBl']!);
      await expect(follow.getByTestId('total-factures')).toContainText('500');
      await expect(follow.getByTestId('real-factures')).toContainText('1');
      await check(follow, 'company-suivi', locale);
      expect.soft(await longAmountProblems(follow)).toEqual([]);
    } finally {
      await putTargets(thisMonth(), clear);
    }
  });

  test(`grid: each line says when its target is on the truck or the post, ${locale}`, async () => {
    const t = labels(locale).objectives;
    const onTruck = fill(t['onTruck']!, { label: truckCode });
    const page = await openTeam(locale);
    const where = (key: string) =>
      page.getByTestId(isPhone(page) ? `pick-${key}` : `row-${key}`).getByTestId('carrier-note');
    await expect(where(`u:${truckSeller.id}`)).toHaveText(onTruck);
    await expect(where(`u:${sellerA.id}`)).toHaveText(t['noTruck']!);
    // Small, never under 14 px.
    const size = await where(`u:${truckSeller.id}`).evaluate((el) =>
      parseFloat(getComputedStyle(el).fontSize),
    );
    expect(size).toBeGreaterThanOrEqual(14);
    await centre(where(`u:${truckSeller.id}`));
    await check(page, 'carrier-note', locale, false);
    if (isPhone(page)) {
      await pick(page, `u:${truckSeller.id}`);
      await expect(page.getByTestId('phone-member').getByTestId('carrier-note')).toHaveText(onTruck);
    }
    // The company view: the chef de zone's line is on his post.
    const office = await open(owner, locale, '/objectifs');
    const chefNote = office
      .getByTestId(isPhone(office) ? `pick-t:${chef.id}` : `row-t:${chef.id}`)
      .getByTestId('carrier-note');
    await expect(chefNote).toHaveText(fill(t['onPost']!, { label: postName }));
    await centre(chefNote);
    await check(office, 'carrier-post', locale, false);
  });

  test(`grid: the office moves the month's person targets to the trucks and posts, ${locale}`, async () => {
    const t = labels(locale).objectives;
    const page = await open(owner, locale, '/objectifs');
    const button = page.getByTestId('transfer-targets');
    await expect(button).toHaveText(t['transfer']!);
    await expect(page.getByTestId('transfer-help')).toHaveText(t['transferHelp']!);
    await centre(button);
    await check(page, 'transfer-button', locale, false);
    const answer = page.waitForResponse(
      (r) => r.url().endsWith('/targets/transfer') && r.request().method() === 'POST',
    );
    await button.click();
    const res = (await (await answer).json()) as Record<string, number>;
    await expect(
      page.getByText(
        fill(t['transferred']!, {
          moved: String(res['moved']),
          skipped: String(res['skipped']),
          withoutCarrier: String(res['withoutCarrier']),
        }),
      ),
    ).toBeVisible();
    // The DA target typed on the truck seller is now on his truck; a second run moves nothing.
    const grid = await api<{
      rows: { id: string; on: { label: string } | null; cells: Record<string, Cell> }[];
    }>(`/targets?period=${thisMonth()}&teamOf=${supervisor.id}`);
    const row = grid.rows.find((r) => r.id === truckSeller.id)!;
    expect(row.on?.label).toBe(truckCode);
    expect(row.cells['total']?.da).toBe('250000.00');
    const again = await api<{ moved: number }>('/targets/transfer', 'POST', {});
    expect(again.moved).toBe(0);
    // Another month has no such button (the transfer is for the current month).
    const other = await open(owner, locale, '/objectifs');
    await other.locator('#objectives-month').fill(lastMonth());
    await expect(other.getByTestId('transfer-targets')).toHaveCount(0);
  });

  test(`menu: no Objectifs entry and the page refused without the permission, ${locale}`, async () => {
    const nav = labels(locale).nav;
    const page = keeperSession.page;
    await keeperSession.context.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: WEB }]);
    await page.goto('/objectifs');
    await page.waitForLoadState('networkidle');
    await expect(page.getByText(nav['forbiddenTitle']!)).toBeVisible();
    await expect(page.locator('a[href="/objectifs"]')).toHaveCount(0);
    // The API refuses the grid too.
    const res = await rawRequest<{ code: string }>(`/targets?period=${thisMonth()}`, {
      token: keeper.token,
    });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FORBIDDEN');
    await check(page, 'forbidden', locale);
    // The owner has the entry (on a computer the menu is on screen).
    if (!isPhone(owner.page)) {
      const own = await open(owner, locale, '/objectifs');
      await expect(own.locator('a[href="/objectifs"]').first()).toBeVisible();
    }
  });

  test(`grid: a seller reads his own row and cannot change it, ${locale}`, async () => {
    const t = labels(locale).objectives;
    const page = await open(sellerSession, locale, '/objectifs');
    await expect(page.getByTestId('read-only')).toContainText(t['readOnly']!);
    await expect(page.getByTestId('save-targets')).toHaveCount(0);
    await expect(page.getByTestId('copy-last-month')).toHaveCount(0);
    await expect(page.getByTestId('transfer-targets')).toHaveCount(0);
    await expect(page.getByTestId(`cell-u:${sellerA.id}-total-C`)).toContainText('100');
    await expect(page.locator('input[data-testid^="cell-"]')).toHaveCount(0);
    await check(page, 'seller', locale);
  });

  test(`follow-up: the calendar, the totals, the people, the comparisons, ${locale}`, async () => {
    const t = labels(locale).objectives;
    const page = await open(owner, locale, '/objectifs/suivi');
    await expect(page.getByTestId('calendar-strip')).toBeVisible();
    await expect(page.getByTestId('total-caisses')).toContainText(t['landing']!);
    await expect(page.getByTestId('total-caisses')).toContainText(t['estimateNote']!);
    await expect(page.getByTestId('total-da')).toBeVisible();
    // 24 pieces of a 12-piece caisse: 2 caisses sold.
    await expect(page.getByTestId('real-caisses')).toContainText('2');
    await expect(page.getByTestId('members-table')).toBeVisible();
    await expect(page.getByTestId('comparisons')).toBeVisible();
    await expect(page.getByTestId('cmp-trend').locator('li')).toHaveCount(12);
    await check(page, 'suivi', locale);
    // Amounts of a real company: no number leaves its cell or covers another one.
    expect.soft(await longAmountProblems(page)).toEqual([]);
    await check(page, 'suivi-long', locale);
    // The computer project also looks at the widths between a phone and a wide screen.
    const size = page.viewportSize()!;
    if (size.width < 1280) return;
    for (const width of [640, 768, 1024, 1280]) {
      await page.setViewportSize({ width, height: size.height });
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
      // Below 768 px the tables become cards: wait for the one this width shows.
      await expect(page.locator('ul[data-testid="members-table"]')).toHaveCount(width < 768 ? 1 : 0);
      await page.waitForTimeout(400);
      expect.soft(await longAmountProblems(page), `long amounts at ${width} px`).toEqual([]);
      await check(page, 'suivi-long', locale);
    }
    await page.setViewportSize(size);
  });

  test(`calendar: a weekday is toggled and saved, ${locale}`, async () => {
    const t = labels(locale).workCalendar;
    const page = await open(owner, locale, '/parametres/calendrier');
    const monday = page.getByTestId('weekday-1');
    const friday = page.getByTestId('weekday-5');
    await expect(friday).toHaveAttribute('data-off', 'true');
    await expect(monday).toHaveAttribute('data-off', 'false');
    await expect(friday).toContainText(t['off']!);
    await expect(monday).toContainText(t['worked']!);
    const save = page.getByTestId('calendar-save');
    await expect(save).toBeDisabled();
    await monday.click();
    await expect(monday).toHaveAttribute('data-off', 'true');
    await expect(save).toBeEnabled();
    await check(page, 'calendar', locale);
    await save.click();
    // A change starts tomorrow: today keeps its calendar, the change waits.
    type Cal = {
      weeklyOffDays: number[];
      pending: { weeklyOffDays: number[]; validFrom: string } | null;
    };
    await expect
      .poll(async () => (await api<Cal>('/settings/work-calendar')).pending?.weeklyOffDays)
      .toEqual([1, 5]);
    expect((await api<Cal>('/settings/work-calendar')).weeklyOffDays).toEqual([5]);
    const pending = page.getByTestId('calendar-pending');
    const fromTomorrow = t['appliedFromTomorrow']!.split('{date}')[0]!.trim();
    await expect(pending).toContainText(fromTomorrow);
    await expect(monday).toHaveAttribute('data-off', 'true');
    await check(page, 'calendar-pending', locale);
    // Back to the usual week: nothing pending any more.
    await monday.click();
    await save.click();
    await expect.poll(async () => (await api<Cal>('/settings/work-calendar')).pending).toBeNull();
    await expect(pending).toHaveCount(0);

    // A week with no working day cannot be saved.
    for (const day of [1, 2, 3, 4, 6, 7]) await page.getByTestId(`weekday-${day}`).click();
    await expect(page.getByText(t['allOff']!)).toBeVisible();
    await expect(save).toBeDisabled();
  });

  test(`calendar: a holiday is added, refused twice, removed after a question, ${locale}`, async () => {
    const t = labels(locale).workCalendar;
    const e = labels(locale).errors;
    const date = locale === 'ar' ? '2027-03-03' : '2027-03-04';
    const page = await open(owner, locale, '/parametres/calendrier');
    await page.locator('#holiday-date').fill(date);
    await page.locator('#holiday-name').fill('Fete de test');
    await page.getByRole('button', { name: t['addHoliday']!, exact: true }).click();
    const list = page.getByTestId('holiday-list');
    await expect(list).toContainText('Fete de test');
    await check(page, 'holidays', locale);

    await page.locator('#holiday-date').fill(date);
    await page.locator('#holiday-name').fill('Une autre fete');
    await page.getByRole('button', { name: t['addHoliday']!, exact: true }).click();
    await expect(page.locator('#holiday-problem')).toContainText(e['HOLIDAY_DATE_TAKEN']!);
    await expect(list).not.toContainText('Une autre fete');

    await page
      .getByRole('button', { name: fill(t['removeHolidayLabel']!, { name: 'Fete de test' }) })
      .click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText(t['removeTitle']!);
    await dialog.getByRole('button', { name: t['remove']!, exact: true }).click();
    await expect(page.getByText('Fete de test')).toHaveCount(0);
  });

  test(`product: the caisse unit is chosen among the units and saved, ${locale}`, async () => {
    const t = labels(locale).products;
    const page = await open(owner, locale, `/produits/${bareProduct.id}`);
    const select = page.locator('#statsUnitId');
    await expect(select).toHaveValue('');
    await expect(page.getByText(t['statsUnitHint']!)).toBeVisible();
    await select.selectOption(cartonUnitId);
    await select.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await check(page, 'product', locale, false);
    const submit = page.locator('form button[type="submit"]');
    await centre(submit);
    await submit.click();
    await expect
      .poll(
        async () =>
          (await api<{ statsUnit: { unitId: string } | null }>(`/products/${bareProduct.id}`))
            .statsUnit?.unitId ?? null,
      )
      .toBe(cartonUnitId);
    // Back to none for the next language.
    await select.selectOption('');
    await centre(submit);
    await submit.click();
    await expect
      .poll(
        async () =>
          (await api<{ statsUnit: unknown }>(`/products/${bareProduct.id}`)).statsUnit ?? null,
      )
      .toBeNull();
  });
}
