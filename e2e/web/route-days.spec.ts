/**
 * Dated routes on screen (phase 40c): the canal of a route, the "Jour" view with its
 * statuses, adding and removing a client for one day, a past day, a day the route does
 * not run, the refusals in words, and a picker that never offers a client out of zone
 * (BY_ZONE). In Arabic (RTL) and French, at the width of the project (393 px on
 * `mobile`, 360 px on `mobile-360`, 1280 px on `desktop`). Nothing scrolls sideways,
 * and what is saved is read back from the API.
 *
 * A route cannot have history the day it is made: the past day is dated back straight in
 * the database (`DB`), so point `DB` at the throwaway database of the stack under test.
 */
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFixture, makeSale, uniq, type Fixture } from '../api/fixture.ts';
import { closeDb, query } from '../lib/db.ts';
import { call, idemKey } from '../lib/http.ts';
import { freshTotp } from '../lib/totp.ts';
import { expectNoHorizontalOverflow } from './mobile-helpers.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
const PASSWORD = 'Audit1234!';
const SHOTS_DIR =
  process.env['SHOTS_DIR'] ?? fileURLToPath(new URL('../artifacts/mobile/', import.meta.url));
const MESSAGES_DIR = fileURLToPath(new URL('../../apps/web/src/messages/', import.meta.url));
const ADMIN_FILE = fileURLToPath(new URL('../.auth/admin.json', import.meta.url));

type Locale = 'ar' | 'fr';
interface Labels {
  common: Record<string, string>;
  errors: Record<string, string>;
  vehicles: Record<string, string>;
  tournees: Record<string, string> & {
    routeDay: Record<string, string> & {
      count: Record<string, string>;
      status: Record<string, string>;
      done: Record<string, string>;
    };
  };
}
const labels = (locale: Locale): Labels =>
  JSON.parse(readFileSync(join(MESSAGES_DIR, `${locale}.json`), 'utf8')) as Labels;

const WILAYA = 38;
const INSIDE = 3809;
/** Alger-Centre: outside the seller's city. */
const OUTSIDE = { wilaya: 16, commune: 1601 };
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

const algiers = (instant: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(instant);
const shift = (day: string, days: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

interface Client {
  id: string;
  name: string;
}

let fixture: Fixture;
let context: BrowserContext;
let page: Page;
let sellerId: string;
let cityId: string;
let segment: { id: string; name: string };

const api = async <T>(path: string, method = 'GET', body?: unknown) =>
  (
    await call<T>(path, {
      method: method as 'GET',
      token: fixture.session.token,
      body,
      ...(method === 'POST' ? { idempotencyKey: idemKey('rd') } : {}),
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

async function invite(role: string, name: string, managerId: string | null): Promise<string> {
  const invited = await api<{ user: { id: string }; inviteUrl: string }>('/users/invite', 'POST', {
    fullName: `${name} ${uniq('')}`,
    email: `${uniq('rd')}@audit.local`,
    role,
    managerId,
    mode: 'LINK',
  });
  await call(`/auth/invitations/${invited.inviteUrl.split('/').pop()!}/accept`, {
    method: 'POST',
    body: { password: PASSWORD },
    headers: { 'X-Client-Type': 'native' },
  });
  return invited.user.id;
}

async function newClient(name: string, place = { wilaya: WILAYA, commune: INSIDE }) {
  const full = `${name} ${uniq('')}`;
  const { id } = await api<{ id: string }>('/clients', 'POST', {
    code: uniq('RD-'),
    name: full,
    type: 'PARTICULIER',
    wilayaCode: place.wilaya,
    communeCode: place.commune,
    assignedSellerId: sellerId,
  });
  return { id, name: full } satisfies Client;
}

/** The client form sends the whole client with the version it read. */
async function move(client: Client, place: { wilaya: number; commune: number }) {
  const now = await api<{ code: string; version: number }>(`/clients/${client.id}`);
  await api(`/clients/${client.id}`, 'PATCH', {
    code: now.code,
    name: client.name,
    type: 'PARTICULIER',
    wilayaCode: place.wilaya,
    communeCode: place.commune,
    assignedSellerId: sellerId,
    version: now.version,
  });
}

async function newRoute(name: string, stops: Client[], weekdays = EVERY_DAY) {
  const route = await api<{ id: string }>('/routes', 'POST', {
    name: `${name} ${uniq('')}`,
    sellerId,
    weekdays,
    segmentId: segment.id,
  });
  await api(`/routes/${route.id}/stops`, 'PUT', { clientIds: stops.map((c) => c.id) });
  return route.id;
}

const visit = (routeId: string, client: Client, outcome: string, extra: object, at = new Date()) =>
  api('/visits', 'POST', {
    clientId: client.id,
    routeId,
    sellerId,
    startedAt: at.toISOString(),
    outcome,
    ...extra,
  });

test.beforeAll(async ({ browser }, info) => {
  test.setTimeout(180_000);
  mkdirSync(SHOTS_DIR, { recursive: true });
  fixture = await buildFixture('Route days audit', 'DISTRIBUTEUR');
  await liftLimits(fixture.session.tenantId);
  const chef = await invite('AREA_MANAGER', 'Chef de zone', null);
  const supervisor = await invite('SUPERVISOR', 'Superviseur', chef);
  sellerId = await invite('SELLER', 'Vendeur', supervisor);
  const area = await api<{ id: string }>('/field-zones', 'POST', {
    name: 'Zone Tissemsilt',
    kind: 'AREA',
    wilayaCodes: [WILAYA],
    responsibleUserId: chef,
  });
  cityId = (
    await api<{ id: string }>('/field-zones', 'POST', {
      name: 'Ville Bordj',
      kind: 'CITY',
      parentZoneId: area.id,
      communeCodes: [INSIDE],
      responsibleUserId: supervisor,
    })
  ).id;
  await api(`/users/${sellerId}/zone-assignment`, 'POST', { zoneId: cityId });
  await api('/tenant/settings', 'PATCH', { sellerScope: 'BY_ZONE' });
  segment = await api('/client-segments', 'POST', { code: uniq('K'), name: 'Détail gros volume' });

  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = info.project.use as never;
  context = await browser.newContext({
    viewport,
    userAgent,
    deviceScaleFactor,
    isMobile,
    hasTouch,
    baseURL: WEB,
    storageState: { cookies: [], origins: [] },
  });
  await context.addCookies([{ name: 'NEXT_LOCALE', value: 'fr', url: WEB }]);
  page = await context.newPage();
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.locator('#identifier').fill(fixture.session.email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL(/\/(tableau-de-bord|vue-ensemble)/);
});

test.afterAll(async () => {
  await context?.close();
  await closeDb();
});

const setLocale = (locale: Locale) =>
  context.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: WEB }]);

async function open(path: string): Promise<void> {
  await page.goto(path);
  await page.locator('h1').first().waitFor();
  await page.waitForLoadState('networkidle');
}

async function check(name: string, locale: Locale, fullPage = true): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  // The sheet and dialog entry animations.
  await page.waitForTimeout(600);
  await expectNoHorizontalOverflow(page, { soft: true });
  const width = page.viewportSize()!.width;
  await page.screenshot({
    path: join(SHOTS_DIR, `route-days-${name}-${locale}-${width}.png`),
    fullPage,
  });
}

/** Fully on screen from side to side, and tall enough for a thumb. */
async function expectTapTarget(target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  const box = (await target.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  if (page.viewportSize()!.width < 768) expect(box.height).toBeGreaterThanOrEqual(44);
}

async function openDay(routeId: string, locale: Locale): Promise<void> {
  await setLocale(locale);
  await open(`/tournees/${routeId}`);
  await page
    .getByRole('button', { name: labels(locale).tournees['viewDay']!, exact: true })
    .click();
  await expect(page.getByTestId('day-title')).toBeVisible();
  await page.waitForLoadState('networkidle');
}

const stopRow = (client: Client, within: Page | Locator = page) =>
  within.getByTestId('day-stop').filter({ hasText: client.name });

interface Overrides {
  overrides: { client: { id: string }; action: string }[];
}
const saved = async (routeId: string, day: string) =>
  (await api<Overrides>(`/routes/${routeId}/days/${day}/overrides`)).overrides.map(
    (o) => `${o.action}:${o.client.id}`,
  );

for (const locale of ['ar', 'fr'] as const) {
  test(`canal: new route, list and route page, ${locale}`, async () => {
    const m = labels(locale);
    const tt = m.tournees;
    const second = await api<{ id: string; name: string }>('/client-segments', 'POST', {
      code: uniq('K'),
      name: `Cafés ${locale}`,
    });
    await setLocale(locale);
    await open('/tournees');
    await page.getByRole('button', { name: tt['newRoute']!, exact: true }).first().click();
    const dialog = page.getByRole('dialog').last();
    await dialog.locator('#route-canal').selectOption(segment.id);
    // A route for a seller: "pour un vendeur" when the form starts on trucks.
    const seller = dialog.locator('#route-seller');
    if ((await dialog.locator('#route-vehicle').count()) > 0) {
      await dialog.getByRole('button', { name: m.vehicles['forSeller']!, exact: true }).click();
    }
    await seller.selectOption(sellerId);
    const name = `Canal ${locale} ${uniq('')}`;
    await dialog.locator('#route-name').fill(name);
    await dialog.locator('fieldset button').first().click();
    await check('canal-new', locale, false);
    await dialog.getByRole('button', { name: tt['createRoute']!, exact: true }).click();
    await page.waitForURL(/\/tournees\/[0-9a-f-]{36}$/);
    const id = page.url().split('/').pop()!;
    const read = () => api<{ segment: { id: string } | null }>(`/routes/${id}`);
    expect((await read()).segment?.id).toBe(segment.id);
    const named = (canal: string) => tt['canalNamed']!.replace('{name}', canal);
    await expect(page.getByText(named(segment.name)).first()).toBeVisible();

    await page.locator('#route-canal').selectOption(second.id);
    await page.getByRole('button', { name: tt['saveRoute']!, exact: true }).click();
    await expect.poll(async () => (await read()).segment?.id).toBe(second.id);
    await expect(page.getByText(named(second.name)).first()).toBeVisible();
    await check('canal-route', locale);

    await open('/tournees');
    await expect(
      page.getByRole('link', { name: new RegExp(name) }).getByTestId('route-canal'),
    ).toHaveText(named(second.name));
    await check('canal-list', locale);

    // Removed again.
    await open(`/tournees/${id}`);
    await page.locator('#route-canal').selectOption('');
    await page.getByRole('button', { name: tt['saveRoute']!, exact: true }).click();
    await expect.poll(async () => (await read()).segment).toBeNull();
  });

  test(`day: statuses, off plan, remove, put back, add, ${locale}`, async () => {
    const m = labels(locale);
    const tt = m.tournees;
    const rd = tt.routeDay;
    const today = algiers(new Date());
    const [sale, order, noSale, paid, waiting, extra, off] = await Promise.all(
      [
        'Superette En Nour avec un nom vraiment tres long pour le telephone',
        'Cafe Commande',
        'Epicerie Fermee',
        'Alimentation Versement',
        'Boulangerie Attente',
        'Kiosque Ajoute',
        'Passage Hors Programme',
      ].map((n) => newClient(n)),
    );
    const routeId = await newRoute(`Jour ${locale}`, [sale!, order!, noSale!, paid!, waiting!]);

    const bl = await makeSale(fixture, { qty: '1', clientId: sale!.id });
    await visit(routeId, sale!, 'SALE', { saleId: bl.id });
    const bc = await api<{ id: string }>('/orders', 'POST', {
      clientId: order!.id,
      sellerId,
      lines: [],
    });
    await visit(routeId, order!, 'ORDER', { orderId: bc.id });
    await visit(routeId, noSale!, 'NO_SALE', { reason: 'CLOSED' });
    const payment = await api<{ id: string }>('/payments', 'POST', {
      clientId: paid!.id,
      amount: '500',
      mode: 'ESPECES',
    });
    await visit(routeId, paid!, 'PAYMENT_ONLY', { paymentId: payment.id });
    await visit(routeId, off!, 'NO_SALE', { reason: 'HAS_STOCK' });

    await openDay(routeId, locale);
    const status = (client: Client) => stopRow(client).getByTestId('day-status');
    const reason = (word: string) =>
      rd['statusReason']!.replace('{status}', rd.status['VISITED_NO_SALE']!).replace(
        '{reason}',
        word,
      );
    await expect(status(sale!)).toHaveText(rd.status['VISITED_SALE']!);
    await expect(status(order!)).toHaveText(rd.status['VISITED_ORDER']!);
    await expect(status(noSale!)).toHaveText(reason(tt['reasonCLOSED']!));
    await expect(status(paid!)).toHaveText(rd.status['VISITED_NO_SALE']!);
    await expect(stopRow(paid!).getByText(rd['paymentOnly']!, { exact: true })).toBeVisible();
    await expect(status(waiting!)).toHaveText(rd.status['NOT_VISITED']!);
    // A chip is an icon and a word.
    await expect(status(waiting!).locator('svg')).toBeVisible();
    for (const client of [sale!, order!, noSale!, paid!, waiting!]) {
      await expect(status(client)).toBeVisible();
    }
    const offPlan = page.getByTestId('day-off-plan');
    await expect(offPlan.getByRole('heading', { name: rd['offPlanTitle']! })).toBeVisible();
    await expect(stopRow(off!, offPlan).getByTestId('day-status')).toHaveText(
      reason(tt['reasonHAS_STOCK']!),
    );
    await expect(page.getByTestId('day-count-planned')).toHaveText('5');
    await expect(page.getByTestId('day-count-visited')).toHaveText('4');
    await expect(page.getByTestId('day-count-productive')).toHaveText('2');
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
    await check('statuses', locale);

    // Remove for today only.
    const removeButton = page.getByRole('button', {
      name: rd['removeNamed']!.replace('{name}', waiting!.name),
    });
    await expectTapTarget(removeButton);
    await removeButton.click();
    const removed = page.getByTestId('day-removed');
    await expect(removed).toContainText(waiting!.name);
    await expect(removed).toContainText(rd['removedMark']!);
    await expect(stopRow(waiting!)).toHaveCount(0);
    await expect(page.getByTestId('day-count-planned')).toHaveText('4');
    expect(await saved(routeId, today)).toEqual([`REMOVE:${waiting!.id}`]);
    await check('removed', locale);

    // Put it back: it returns to its place and nothing is left stored.
    const restore = removed.getByRole('button', {
      name: rd['restoreNamed']!.replace('{name}', waiting!.name),
    });
    await expectTapTarget(restore);
    await restore.click();
    await expect(stopRow(waiting!)).toBeVisible();
    await expect(removed).toHaveCount(0);
    await expect.poll(() => saved(routeId, today)).toEqual([]);

    // Add a client for today, found by search.
    const add = page.getByRole('button', { name: rd['addClient']!, exact: true });
    await expectTapTarget(add);
    await add.click();
    const picker = page.getByRole('dialog').last();
    await picker.getByRole('searchbox').fill(extra!.name);
    const candidates = picker.getByTestId('day-candidates').getByRole('button');
    await expect(candidates).toHaveCount(1);
    await check('picker', locale, false);
    await candidates.first().click();
    await expect(stopRow(extra!)).toContainText(rd['addedMark']!);
    await expect(page.getByTestId('day-count-planned')).toHaveText('6');
    expect(await saved(routeId, today)).toEqual([`ADD:${extra!.id}`]);
    await check('added', locale);

    // Then remove the added one: the addition is dropped, it is not "removed".
    await page
      .getByRole('button', { name: rd['removeNamed']!.replace('{name}', extra!.name) })
      .click();
    await expect(stopRow(extra!)).toHaveCount(0);
    await expect(page.getByTestId('day-removed')).toHaveCount(0);
    await expect.poll(() => saved(routeId, today)).toEqual([]);
    // The weekly list never changed.
    const template = await api<{ stopCount: number }>(`/routes/${routeId}`);
    expect(template.stopCount).toBe(5);
  });

  test(`day: out of zone is not offered, and refusals are in words, ${locale}`, async () => {
    const m = labels(locale);
    const rd = m.tournees.routeDay;
    const today = algiers(new Date());
    const tag = uniq('Zonetest');
    const planned = await newClient('Client prevu');
    const inside = await newClient(`${tag} dedans`);
    const outside = await newClient(`${tag} dehors`, OUTSIDE);
    const routeId = await newRoute(`Zone ${locale}`, [planned]);

    await openDay(routeId, locale);
    const add = page.getByRole('button', { name: rd['addClient']!, exact: true });
    await add.click();
    const picker = page.getByRole('dialog').last();
    await picker.getByRole('searchbox').fill(tag);
    const candidates = picker.getByTestId('day-candidates').getByRole('button');
    await expect(candidates).toHaveCount(1);
    await expect(candidates.first()).toContainText(inside.name);
    await expect(picker).not.toContainText(outside.name);
    await check('zone-picker', locale, false);

    // He leaves the zone while the list is open: the API refuses, in words.
    await move(inside, OUTSIDE);
    await candidates.first().click();
    const refusal = page.getByTestId('day-error');
    await expect(refusal).toContainText(m.errors['CLIENT_OUT_OF_ZONE']!);
    await expect(refusal).toBeInViewport();
    expect(await saved(routeId, today)).toEqual([]);
    await check('refused-zone', locale);

    // Another planner changes the day behind this screen: refused, then reloaded.
    await move(inside, { wilaya: WILAYA, commune: INSIDE });
    await api(`/routes/${routeId}/days/${today}/overrides`, 'PUT', {
      overrides: [{ clientId: inside.id, action: 'ADD' }],
    });
    await page
      .getByRole('button', { name: rd['removeNamed']!.replace('{name}', planned.name) })
      .click();
    await expect(refusal).toContainText(m.errors['ROUTE_STOPS_CHANGED']!);
    await expect(stopRow(inside)).toBeVisible();
    await expect(stopRow(planned)).toBeVisible();
    expect(await saved(routeId, today)).toEqual([`ADD:${inside.id}`]);
    await check('refused-changed', locale);
  });

  // 40d: the base of a save carries each position, or a placed ADD answers 409 for ever.
  test(`day: a second change saves after an ADD with a position, ${locale}`, async () => {
    const rd = labels(locale).tournees.routeDay;
    const today = algiers(new Date());
    const first = await newClient('Client en tete');
    const second = await newClient('Client en second');
    const placed = await newClient('Client ajoute a une place');
    const routeId = await newRoute(`Place ${locale}`, [first, second]);
    await api(`/routes/${routeId}/days/${today}/overrides`, 'PUT', {
      overrides: [{ clientId: placed.id, action: 'ADD', position: 2 }],
    });

    await openDay(routeId, locale);
    await expect(stopRow(placed)).toContainText(rd['addedMark']!);
    await page
      .getByRole('button', { name: rd['removeNamed']!.replace('{name}', second.name) })
      .click();
    await expect(page.getByTestId('day-removed')).toContainText(second.name);
    await expect(page.getByTestId('day-error')).toHaveCount(0);
    await expect
      .poll(async () => (await saved(routeId, today)).sort())
      .toEqual([`ADD:${placed.id}`, `REMOVE:${second.id}`]);
    await check('placed-add', locale);
  });

  test(`day: past day read only, arrows, and a day off, ${locale}`, async () => {
    const m = labels(locale);
    const tt = m.tournees;
    const rd = tt.routeDay;
    const today = algiers(new Date());
    const yesterday = shift(today, -1);
    const tomorrow = shift(today, 1);
    const seen = await newClient('Client visite hier');
    const missed = await newClient('Client manque hier');
    // Every day but tomorrow's weekday.
    const routeId = await newRoute(
      `Passe ${locale}`,
      [seen, missed],
      EVERY_DAY.filter((d) => d !== weekday(tomorrow)),
    );
    // Dated back, so the route and its stops existed yesterday.
    await query(`UPDATE routes SET "createdAt" = now() - interval '10 days' WHERE id = $1::uuid`, [
      routeId,
    ]);
    await query(
      `UPDATE route_stops SET "createdAt" = now() - interval '10 days' WHERE "routeId" = $1::uuid`,
      [routeId],
    );
    await visit(
      routeId,
      seen,
      'NO_SALE',
      { reason: 'NO_MONEY' },
      new Date(`${yesterday}T09:00:00Z`),
    );

    await openDay(routeId, locale);
    const date = page.getByLabel(rd['date']!, { exact: true });
    await expect(date).toHaveValue(today);
    await expect(page.getByRole('button', { name: rd['addClient']!, exact: true })).toBeVisible();

    const previous = page.getByRole('button', { name: rd['previous']!, exact: true });
    const next = page.getByRole('button', { name: rd['next']!, exact: true });
    await expectTapTarget(previous);
    await expectTapTarget(next);
    // Arabic reads right to left: "previous" sits on the right of "next".
    const [p, n] = [(await previous.boundingBox())!, (await next.boundingBox())!];
    expect(p.x > n.x).toBe(locale === 'ar');
    await previous.click();
    await expect(date).toHaveValue(yesterday);
    await expect(page.getByText(rd['pastNote']!, { exact: true })).toBeVisible();
    await expect(stopRow(seen).getByTestId('day-status')).toContainText(tt['reasonNO_MONEY']!);
    await expect(stopRow(missed).getByTestId('day-status')).toHaveText(rd.status['NOT_VISITED']!);
    // No edit button of any kind.
    await expect(page.getByRole('button', { name: rd['addClient']!, exact: true })).toHaveCount(0);
    for (const word of ['remove', 'restore']) {
      await expect(
        page.getByTestId('route-day').getByRole('button', { name: new RegExp(`^${rd[word]!}`) }),
      ).toHaveCount(0);
    }
    await check('past', locale);

    await page.getByRole('button', { name: rd['backToToday']!, exact: true }).click();
    await expect(date).toHaveValue(today);
    await next.click();
    await expect(date).toHaveValue(tomorrow);
    await expect(page.getByTestId('day-not-running')).toContainText(rd['notRunTitle']!);
    await expect(page.getByRole('button', { name: rd['addClient']!, exact: true })).toHaveCount(0);
    await check('not-running', locale);

    // A later day it does run is open to changes. A date can be typed too.
    await date.fill(shift(today, 2));
    await expect(page.getByRole('button', { name: rd['addClient']!, exact: true })).toBeVisible();

    // The weekly list and the day view are two views of one page.
    await page.getByRole('button', { name: tt['viewRoute']!, exact: true }).click();
    await expect(page.getByRole('button', { name: tt['saveRoute']!, exact: true })).toBeVisible();
    await expect(page.getByTestId('route-day')).toHaveCount(0);
    await check('route-view', locale);
  });
}
