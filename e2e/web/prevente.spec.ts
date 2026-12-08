/**
 * Pré-vente to the delivery truck (phase 40d) on screen: the "Camion de livraison" of a
 * pré-vendeur (member page and users form) and its refusal in words, the delivery sentence
 * of a confirmed commande, "À assigner" (todo item, filter, count, assign), and the
 * livreur's day by pré-vendeur, today with its late commandes. In Arabic (RTL) and French, at the width of the project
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
type Words = Record<string, string>;
interface Labels {
  auth: Words;
  errors: Words;
  linkedTruck: Words;
  dashboard: Words;
  users: Words;
  orders: Words & { delivery: Words; livreurDay: Words };
  tournees: { routeDay: Words };
}
const labels = (locale: Locale): Labels =>
  JSON.parse(readFileSync(join(MESSAGES_DIR, `${locale}.json`), 'utf8')) as Labels;
const fill = (message: string, values: Words) =>
  Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v), message);

const algiers = (instant: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(instant);
const shift = (day: string, days: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** Tomorrow, or Saturday when tomorrow is a Friday. */
const nextWorking = (day: string) => {
  const next = shift(day, 1);
  return new Date(`${next}T12:00:00Z`).getUTCDay() === 5 ? shift(day, 2) : next;
};

interface Staff {
  id: string;
  name: string;
  email: string;
  token: string;
}
interface Named {
  id: string;
  name: string;
}
interface Order {
  id: string;
  number: string;
  requestedDate: string | null;
  livreur: { id: string } | null;
  deliveryVehicle: { id: string; code: string | null; name: string } | null;
  lines: { id: string }[];
}
interface Session {
  context: BrowserContext;
  page: Page;
}

let fixture: Fixture;
let owner: Session;
let lead: Session;
let preSession: Session;
let driverSession: Session;
let supervisor: Staff;
/** The pré-vendeur whose truck is chosen on screen, by the office and by his supervisor. */
let linking: Staff;
let teamDriver: Staff;
let outsider: Staff;
let teamTruck: Named;
let otherTruck: Named;
/** Confirms in the browser: linked to a truck that is not the day livreur's. */
let confirming: Staff;
let confirmingDriver: Staff;
let confirmingTruck: Named;
/** Confirms in the browser with no truck: "À assigner". */
let dayLivreur: Staff;
let ali: Staff;
let brahim: Staff;
const day: {
  today: string;
  due: string;
  ali: Named[];
  brahim: Named[];
  other: Named;
  undated: Named;
  /** Not delivered on their date: the oldest first. */
  late: { client: Named; date: string; orderId: string }[];
  /** Who took the late ones. */
  lateTaker: string;
} = {} as never;

const request = async <T>(token: string, path: string, method = 'GET', body?: unknown) =>
  (
    await call<T>(path, {
      method: method as 'GET',
      token,
      body,
      ...(method === 'POST' ? { idempotencyKey: idemKey('pv') } : {}),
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
  const email = `${uniq('pv')}@audit.local`;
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
  // This company has more people than the API accepts in one minute: wait for the next.
  const accepted = await accept().catch(async (err: unknown) => {
    if ((err as { status?: number }).status !== 429) throw err;
    await new Promise((resolve) => setTimeout(resolve, 61_000));
    return accept();
  });
  return { id: invited.user.id, name: fullName, email, token: accepted.body.accessToken };
}

const drive = (truck: Named, driver: Staff) =>
  api(`/warehouses/${truck.id}/driver`, 'POST', { userId: driver.id });

async function newTruck(name: string, driver?: Staff): Promise<Named> {
  const full = `${name} ${uniq('')}`;
  const { id } = await api<{ id: string }>('/warehouses', 'POST', {
    name: full,
    type: 'VEHICLE',
  });
  const truck = { id, name: full };
  if (driver) await drive(truck, driver);
  return truck;
}

const link = (user: Staff, truck: Named | null) =>
  api(`/users/${user.id}/linked-vehicle`, 'PUT', { vehicleId: truck?.id ?? null });
const linkedOf = async (user: Staff) =>
  (await api<{ linkedVehicle: { id: string } | null }>(`/users/${user.id}`)).linkedVehicle?.id ??
  null;

async function newClient(name: string, seller: Staff): Promise<Named> {
  const full = `${name} ${uniq('')}`;
  const { id } = await api<{ id: string }>('/clients', 'POST', {
    code: uniq('PV-'),
    name: full,
    type: 'PARTICULIER',
    address: 'Cité 1000 logements, bloc 4',
    assignedSellerId: seller.id,
  });
  return { id, name: full };
}

const draft = (seller: Staff, client: Named, extra: object = {}) =>
  api<Order>('/orders', 'POST', {
    clientId: client.id,
    sellerId: seller.id,
    lines: [{ productId: fixture.productId, unitId: fixture.baseUnitId, qty: '1' }],
    ...extra,
  });
const confirm = (order: Order, token = fixture.session.token) =>
  request<Order>(token, `/orders/${order.id}/confirm`, 'POST', {});
const orderOf = (id: string) => api<Order>(`/orders/${id}`);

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

/** The livreur's day: two pré-vendeurs with rounds, another seller, an undated one, two late. */
async function buildDay(): Promise<void> {
  day.today = algiers(new Date());
  day.due = nextWorking(day.today);
  dayLivreur = await invite('LIVREUR', 'Livreur Yacine', supervisor.id);
  const van = await newTruck('Camion Centre', dayLivreur);
  ali = await invite('PREVENDEUR', 'Ali Prevendeur', supervisor.id);
  brahim = await invite('PREVENDEUR', 'Brahim Prevendeur', supervisor.id);
  await link(ali, van);
  await link(brahim, van);

  const round = [];
  for (const name of [
    'Superette En Nour avec un nom vraiment tres long pour le telephone',
    'Epicerie Deux',
    'Cafe Trois',
  ]) {
    round.push(await newClient(name, ali));
  }
  const offRound = await newClient('Kiosque Hors Tournee', ali);
  const route = await api<{ id: string }>('/routes', 'POST', {
    name: `Tournee Ali ${uniq('')}`,
    sellerId: ali.id,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
  });
  await api(`/routes/${route.id}/stops`, 'PUT', { clientIds: round.map((c) => c.id) });
  // Confirmed in another order than the round.
  for (const client of [offRound, round[2]!, round[0]!, round[1]!]) {
    await confirm(await draft(ali, client));
  }
  day.ali = [...round, offRound];

  day.brahim = [
    await newClient('Boulangerie Brahim', brahim),
    await newClient('Librairie', brahim),
  ];
  await confirm(await draft(brahim, day.brahim[0]!));
  const delivered = await confirm(await draft(brahim, day.brahim[1]!));
  await api(`/orders/${delivered.id}/deliver`, 'POST', {
    lines: [{ orderLineId: delivered.lines[0]!.id, qty: '1' }],
  });

  const seller = await invite('SELLER', 'Vendeur Autre', supervisor.id);
  day.other = await newClient('Client du vendeur', seller);
  day.undated = await newClient('Client sans date', seller);
  for (const order of [
    await draft(seller, day.other, { requestedDate: day.due }),
    await draft(seller, day.undated),
  ]) {
    await confirm(order);
    await api(`/orders/${order.id}/livreur`, 'PATCH', { livreurId: dayLivreur.id });
  }

  // Confirmed the newer date first. Yesterday stays empty, for the day bar check.
  day.late = [];
  day.lateTaker = seller.name;
  for (const [name, ago] of [
    ['Client en retard recent', 2],
    ['Client en retard ancien', 3],
  ] as const) {
    const client = await newClient(name, seller);
    const date = shift(day.today, -ago);
    const order = await confirm(await draft(seller, client, { requestedDate: date }));
    await api(`/orders/${order.id}/livreur`, 'PATCH', { livreurId: dayLivreur.id });
    day.late.unshift({ client, date, orderId: order.id });
  }
}

test.beforeAll(async ({ browser }, info) => {
  test.setTimeout(420_000);
  mkdirSync(SHOTS_DIR, { recursive: true });
  fixture = await buildFixture('Prevente audit', 'DISTRIBUTEUR');
  await liftLimits(fixture.session.tenantId);
  supervisor = await invite('SUPERVISOR', 'Superviseur', null);
  linking = await invite('PREVENDEUR', 'Prevendeur a lier', supervisor.id);
  teamDriver = await invite('LIVREUR', 'Chauffeur equipe', supervisor.id);
  outsider = await invite('LIVREUR', 'Chauffeur dehors', null);
  teamTruck = await newTruck('Camion Equipe', teamDriver);
  otherTruck = await newTruck('Camion Reserve', await invite('LIVREUR', 'Second', supervisor.id));
  confirming = await invite('PREVENDEUR', 'Prevendeur qui confirme', supervisor.id);
  confirmingDriver = await invite('LIVREUR', 'Karim Chauffeur', supervisor.id);
  confirmingTruck = await newTruck('Camion Sud', confirmingDriver);
  await buildDay();

  owner = await signIn(browser, fixture.session.email, info.project.use);
  lead = await signIn(browser, supervisor.email, info.project.use);
  preSession = await signIn(browser, confirming.email, info.project.use);
  driverSession = await signIn(browser, dayLivreur.email, info.project.use);
});

test.afterAll(async () => {
  for (const s of [owner, lead, preSession, driverSession]) await s?.context.close();
});

async function open(s: Session, locale: Locale, path: string): Promise<Page> {
  await s.context.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: WEB }]);
  await s.page.goto(path);
  await s.page.locator('h1').first().waitFor();
  await s.page.waitForLoadState('networkidle');
  await expect(s.page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  return s.page;
}

async function check(page: Page, name: string, locale: Locale, fullPage = true): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  // The sheet and dialog entry animations.
  await page.waitForTimeout(600);
  await expectNoHorizontalOverflow(page, { soft: true });
  await page.screenshot({
    path: join(SHOTS_DIR, `prevente-${name}-${locale}-${page.viewportSize()!.width}.png`),
    fullPage,
  });
}

/** Fully on screen from side to side, and tall enough for a thumb. */
async function expectTapTarget(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  const box = (await target.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  if (page.viewportSize()!.width < 768) expect(box.height).toBeGreaterThanOrEqual(44);
}

/** In the middle of the screen, clear of sticky bars, so the screenshot shows it. */
const centre = (target: Locator) => target.evaluate((el) => el.scrollIntoView({ block: 'center' }));

/** The text without the bidi isolates around names and codes. */
const plain = async (target: Locator) =>
  (await target.innerText()).replace(/[⁦-⁩]/g, '').replace(/\s+/g, ' ').trim();

/** The date in words, as the browser writes it in the page's language. */
const inWords = (page: Page, locale: Locale, date: string) =>
  page.evaluate(
    ([l, d]) =>
      new Intl.DateTimeFormat(l, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        timeZone: 'Africa/Algiers',
      }).format(new Date(`${d}T12:00:00Z`)),
    [locale, date] as const,
  );

for (const locale of ['ar', 'fr'] as const) {
  test(`truck: the supervisor links, is refused in words, and unlinks, ${locale}`, async () => {
    const t = labels(locale).linkedTruck;
    await link(linking, null);
    await drive(teamTruck, teamDriver);
    const page = await open(lead, locale, `/equipe/${linking.id}`);
    const card = page.getByTestId('linked-truck');
    await expect(card).toContainText(t['none']!);
    const choose = card.getByRole('button', { name: t['choose']!, exact: true });
    await expectTapTarget(page, choose);
    await check(page, 'member-none', locale);

    await choose.click();
    const dialog = page.getByRole('dialog').last();
    const row = (truck: Named) => dialog.locator('label').filter({ hasText: truck.name });
    // Each truck with who drives it today.
    await expect(row(teamTruck)).toContainText(teamDriver.name);
    const save = dialog.getByRole('button', { name: t['save']!, exact: true });
    await expect(save).toBeDisabled();
    await row(teamTruck).click();
    await expectTapTarget(page, save);
    await check(page, 'member-picker', locale, false);

    // The truck leaves the team while the list is open: the API refuses, in words.
    await drive(teamTruck, outsider);
    await save.click();
    await expect(dialog.getByTestId('linked-truck-error')).toContainText(t['refusedTruck']!);
    await expect(dialog.getByTestId('linked-truck-error')).toBeInViewport();
    expect(await linkedOf(linking)).toBeNull();
    await check(page, 'member-refused', locale, false);

    await drive(teamTruck, teamDriver);
    await dialog.getByRole('button').first().press('Escape');
    await expect(dialog).toBeHidden();
    await choose.click();
    await row(teamTruck).click();
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(card).toContainText(teamTruck.name);
    await expect(card).toContainText(teamDriver.name);
    expect(await linkedOf(linking)).toBe(teamTruck.id);
    await check(page, 'member-linked', locale);

    await card.getByRole('button', { name: t['change']!, exact: true }).click();
    await dialog.locator('label').filter({ hasText: t['noneOption']! }).last().click();
    await save.click();
    await expect(card).toContainText(t['none']!);
    expect(await linkedOf(linking)).toBeNull();
  });

  test(`truck: the office sets it in the users form, ${locale}`, async () => {
    const m = labels(locale);
    await link(linking, teamTruck);
    const page = await open(owner, locale, '/parametres/utilisateurs');
    await page
      .getByRole('button', { name: m.users['actions']!.replace('{name}', linking.name) })
      .click();
    await page.getByRole('menuitem', { name: m.users['edit']!, exact: true }).click();
    const dialog = page.getByRole('dialog').last();
    const select = dialog.getByLabel(m.linkedTruck['title']!, { exact: true });
    await expect(select).toHaveValue(teamTruck.id);
    await expect(select.locator(`option[value="${otherTruck.id}"]`)).toContainText(otherTruck.name);
    await select.selectOption(otherTruck.id);
    await centre(select);
    await check(page, 'users-edit', locale, false);
    await dialog.getByRole('button', { name: m.users['save']!, exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => linkedOf(linking)).toBe(otherTruck.id);

    // The invitation offers it for a pré-vendeur only.
    await page.getByRole('button', { name: m.users['invite']!, exact: true }).first().click();
    await expect(dialog.locator('#invite-truck')).toHaveCount(0);
    await dialog.locator('#invite-role').selectOption('PREVENDEUR');
    await dialog.locator('#invite-truck').selectOption(teamTruck.id);
    await centre(dialog.locator('#invite-truck'));
    await check(page, 'users-invite', locale, false);
    const name = `Nouveau ${uniq('')}`;
    await dialog.locator('#invite-name').fill(name);
    await dialog.locator('#invite-email').fill(`${uniq('pv')}@audit.local`);
    await dialog.getByRole('button', { name: m.users['invite']!, exact: true }).click();
    await expect
      .poll(async () => {
        const users =
          await api<{ fullName: string; linkedVehicle: { id: string } | null }[]>('/users');
        return users.find((u) => u.fullName === name)?.linkedVehicle?.id;
      })
      .toBe(teamTruck.id);
  });

  test(`order: a pré-vendeur confirms and reads the delivery sentence, ${locale}`, async () => {
    const o = labels(locale).orders;
    await link(confirming, confirmingTruck);
    const client = await newClient('Client qui commande', confirming);
    const order = await draft(confirming, client);
    const page = await open(preSession, locale, `/commandes/${order.id}`);
    await expect(page.getByTestId('delivery-notice')).toHaveCount(0);
    await page.getByRole('button', { name: o['confirm']!, exact: true }).click();
    const notice = page.getByTestId('delivery-notice');
    await expect(notice).toBeVisible();
    const stored = await orderOf(order.id);
    expect(stored.requestedDate).toBe(nextWorking(algiers(new Date())));
    expect(stored.deliveryVehicle?.id).toBe(confirmingTruck.id);
    const truck = stored.deliveryVehicle!;
    expect(await plain(notice)).toBe(
      fill(o.delivery['byTruck']!, {
        date: await inWords(page, locale, stored.requestedDate!),
        truck: truck.code ? `${truck.code} · ${truck.name}` : truck.name,
        driver: confirmingDriver.name,
      }),
    );
    // The status word is whole: the header must not squeeze it.
    expect(
      await page.getByTestId('order-status').evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await check(page, 'order-delivery', locale);

    // Without a truck the commande is confirmed all the same: "À assigner", no button.
    await link(confirming, null);
    const free = await draft(confirming, client);
    await open(preSession, locale, `/commandes/${free.id}`);
    await page.getByRole('button', { name: o['confirm']!, exact: true }).click();
    await expect(notice).toContainText(o.delivery['toAssign']!);
    await expect(notice.getByRole('button')).toHaveCount(0);
    await check(page, 'order-to-assign-prevendeur', locale);
  });

  test(`à assigner: todo item, filter with its count, assign, ${locale}`, async () => {
    const m = labels(locale);
    const o = m.orders;
    await link(confirming, null);
    const client = await newClient('Client a assigner', confirming);
    const waiting = await confirm(await draft(confirming, client));
    const count = async () =>
      (await api<{ items: unknown[] }>('/orders?toAssign=true&limit=100')).items.length;
    const before = await count();

    const page = await open(owner, locale, '/tableau-de-bord');
    const todo = page.locator('a[href="/commandes?aAssigner=1"]').first();
    await expect(todo).toHaveText(m.dashboard['todoAction_assign']!);
    await expectTapTarget(page, todo);
    await centre(todo);
    await check(page, 'todo', locale, false);
    await todo.click();
    await page.waitForURL(/\/commandes\?aAssigner=1$/);
    const chip = page.getByRole('button', { name: new RegExp(o.delivery['toAssign']!) });
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('to-assign-count')).toHaveText(String(before));
    await expect(page.locator(`a[href^="/commandes/"]`)).toHaveCount(before);
    await expectTapTarget(page, chip);
    await check(page, 'filter', locale);

    // Another status leaves the filter, and the chip brings it back.
    await page.getByRole('button', { name: o['statusDELIVERED']!, exact: true }).click();
    await page.waitForURL(/\/commandes$/);
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
    await chip.click();
    await page.waitForURL(/\/commandes\?aAssigner=1$/);

    await page.locator(`a[href="/commandes/${waiting.id}"]`).click();
    const notice = page.getByTestId('delivery-notice');
    await expect(notice).toContainText(o.delivery['toAssign']!);
    const assign = notice.getByRole('button', { name: o.delivery['assign']!, exact: true });
    await expectTapTarget(page, assign);
    await check(page, 'order-to-assign', locale);
    await assign.click();
    const livreur = page.locator('#order-livreur');
    await expect(livreur).toBeFocused();
    await expect(livreur).toBeInViewport();
    await livreur.selectOption(confirmingDriver.id);
    await expect(notice).toContainText(confirmingDriver.name);
    expect((await orderOf(waiting.id)).livreur?.id).toBe(confirmingDriver.id);

    await open(owner, locale, '/commandes?aAssigner=1');
    await expect(page.getByTestId('to-assign-count')).toHaveText(String(before - 1));
    await expect(page.locator(`a[href="/commandes/${waiting.id}"]`)).toHaveCount(0);
  });

  test(`order: a commande on a truck switched off is to assign, ${locale}`, async () => {
    const o = labels(locale).orders;
    const driver = await invite('LIVREUR', 'Chauffeur camion arrete', supervisor.id);
    const doomed = await newTruck('Camion Arrete', driver);
    const code = uniq('X');
    await api(`/warehouses/${doomed.id}`, 'PATCH', { code });
    await link(confirming, doomed);
    const client = await newClient('Client du camion arrete', confirming);
    const waiting = await confirm(await draft(confirming, client));
    expect(waiting.deliveryVehicle?.id).toBe(doomed.id);
    await api(`/warehouses/${doomed.id}`, 'PATCH', { active: false });

    const page = await open(owner, locale, `/commandes/${waiting.id}`);
    const notice = page.getByTestId('delivery-notice');
    await expect(notice).toContainText(o.delivery['toAssign']!);
    await expect(notice.getByTestId('to-assign-icon')).toBeVisible();
    expect(await plain(notice)).toContain(fill(o.delivery['truckOff']!, { truck: code }));
    const assign = notice.getByRole('button', { name: o.delivery['assign']!, exact: true });
    await expectTapTarget(page, assign);
    await check(page, 'order-truck-off', locale);

    // With no delivery truck to offer, the button leads to the livreur, open for a person.
    await assign.click();
    const livreur = page.locator('#order-livreur');
    await expect(livreur).toBeFocused();
    await expect(livreur).toBeEnabled();

    // With one, it leads to the truck, which is what holds the commande.
    const spareDriver = await invite('LIVREUR', 'Chauffeur de rechange', supervisor.id);
    const spare = await newTruck('Camion de rechange', spareDriver);
    const type = await api<{ id: string }>('/vehicle-types', 'POST', {
      code: uniq('L'),
      name: `Livraison ${uniq('')}`,
      activity: 'DELIVERY',
    });
    await api(`/warehouses/${spare.id}`, 'PATCH', { vehicleTypeId: type.id });
    await open(owner, locale, `/commandes/${waiting.id}`);
    await assign.click();
    const trucks = page.locator('#order-delivery-vehicle');
    await expect(trucks).toBeFocused();
    await expect(trucks).toBeInViewport();
    await trucks.selectOption(spare.id);
    await expect(notice).toContainText(spareDriver.name);
    await expect(notice).not.toContainText(o.delivery['toAssign']!);
    await expect(notice.getByRole('button')).toHaveCount(0);
    const stored = await orderOf(waiting.id);
    expect(stored.deliveryVehicle?.id).toBe(spare.id);
    const truck = stored.deliveryVehicle!;
    expect(await plain(notice)).toBe(
      fill(o.delivery['byTruck']!, {
        date: await inWords(page, locale, stored.requestedDate!),
        truck: truck.code ? `${truck.code} · ${truck.name}` : truck.name,
        driver: spareDriver.name,
      }),
    );
    await check(page, 'order-truck-off-assigned', locale);
    // Off, so the next run starts with no delivery truck to offer.
    await api(`/warehouses/${spare.id}`, 'PATCH', { active: false });

    // A pré-vendeur reads the same, without the button.
    await api(`/warehouses/${doomed.id}`, 'PATCH', { active: true });
    await link(confirming, doomed);
    const mine = await confirm(await draft(confirming, client));
    await api(`/warehouses/${doomed.id}`, 'PATCH', { active: false });
    const theirs = (await open(preSession, locale, `/commandes/${mine.id}`)).getByTestId(
      'delivery-notice',
    );
    await expect(theirs).toContainText(o.delivery['toAssign']!);
    await expect(theirs.getByRole('button')).toHaveCount(0);
    await link(confirming, null);
  });

  test(`order: a late commande says it was planned and is late, ${locale}`, async () => {
    const o = labels(locale).orders;
    const late = day.late[0]!;
    const page = await open(owner, locale, `/commandes/${late.orderId}`);
    const notice = page.getByTestId('delivery-notice');
    // A warning in words with an icon, never "will be delivered" on a past date.
    await expect(notice.getByTestId('late-icon')).toBeVisible();
    expect(await plain(notice)).toBe(
      fill(o.delivery['lateByPerson']!, {
        date: await inWords(page, locale, late.date),
        driver: dayLivreur.name,
      }),
    );
    await check(page, 'order-late', locale);
  });

  test(`livreur: the day by pré-vendeur, in route order, ${locale}`, async () => {
    const o = labels(locale).orders;
    const d = o.livreurDay;
    const rd = labels(locale).tournees.routeDay;
    const page = await open(driverSession, locale, '/livraisons');
    const date = page.getByLabel(rd['date']!, { exact: true });
    await expect(date).toHaveValue(day.today);
    const groups = page.getByTestId('delivery-group');
    const names = (group: Locator) => group.getByTestId('delivery-order');
    const expectClients = async (group: Locator, clients: Named[]) => {
      await expect(names(group)).toHaveCount(clients.length);
      for (const [i, c] of clients.entries())
        await expect(names(group).nth(i)).toContainText(c.name);
    };

    // Today: the late commandes on top, oldest date first, then the one without a date.
    await expect(groups).toHaveCount(2);
    const late = groups.first();
    await expect(late.getByRole('heading')).toHaveText(fill(d['late']!, { count: '2' }));
    // A warning in words with an icon, not by its colour alone.
    await expect(late.getByTestId('late-icon')).toBeVisible();
    await expect(late).toContainText(d['lateHelp']!);
    await expectClients(
      late,
      day.late.map((l) => l.client),
    );
    for (const [i, l] of day.late.entries()) {
      expect(await plain(names(late).nth(i).getByTestId('delivery-planned'))).toBe(
        fill(d['plannedOn']!, { date: await inWords(page, locale, l.date) }),
      );
      expect(await plain(names(late).nth(i).getByTestId('delivery-taken-by'))).toBe(
        fill(d['takenBy']!, { name: day.lateTaker }),
      );
    }
    await expectTapTarget(page, names(late).first().getByRole('link'));
    await expect(groups.nth(1).getByRole('heading')).toHaveText(d['undated']!);
    await expectClients(groups.nth(1), [day.undated]);
    await expect(page.getByTestId('day-summary-orders')).toHaveText('3');
    // Said on the late cards only.
    await expect(page.getByTestId('delivery-taken-by')).toHaveCount(day.late.length);
    await check(page, 'livreur-today', locale);

    const previous = page.getByRole('button', { name: rd['previous']!, exact: true });
    const next = page.getByRole('button', { name: rd['next']!, exact: true });
    await expectTapTarget(page, previous);
    await expectTapTarget(page, next);
    // Arabic reads right to left: "previous" sits on the right of "next".
    const [p, n] = [(await previous.boundingBox())!, (await next.boundingBox())!];
    expect(p.x > n.x).toBe(locale === 'ar');
    await previous.click();
    await expect(date).toHaveValue(shift(day.today, -1));
    await expect(page.getByText(d['emptyTitle']!, { exact: true })).toBeVisible();
    // Late is a matter of today: no other date has the group.
    await expect(late.getByTestId('late-icon')).toHaveCount(0);
    await next.click();
    await next.click();
    await expect(date).toHaveValue(shift(day.today, 1));
    if (day.due !== shift(day.today, 1)) await date.fill(day.due);

    await expect(groups).toHaveCount(3);
    await expect(groups.nth(0).getByRole('heading')).toHaveText(ali.name);
    await expect(groups.nth(1).getByRole('heading')).toHaveText(brahim.name);
    await expect(groups.nth(2).getByRole('heading')).toHaveText(d['others']!);
    await expectClients(groups.nth(0), day.ali);
    await expect(groups.nth(0).getByTestId('delivery-group-count')).toContainText('4');
    await expectClients(groups.nth(2), [day.other]);
    const brahimRows = names(groups.nth(1));
    await expect(brahimRows).toHaveCount(2);
    await expect(
      brahimRows.filter({ hasText: day.brahim[1]!.name }).getByTestId('delivery-status'),
    ).toHaveText(d['done']!);
    await expect(
      brahimRows.filter({ hasText: day.brahim[0]!.name }).getByTestId('delivery-status'),
    ).toHaveText(d['toDeliver']!);
    // Each line carries its number, to match the paper bon.
    await expect(
      names(groups.nth(0))
        .first()
        .getByText(/^BC-\d{4}-\d{6}$/),
    ).toBeVisible();
    await expect(page.getByTestId('day-summary-orders')).toHaveText('7');
    await expect(page.getByTestId('day-summary-delivered')).toHaveText('1');
    await expect(page.getByTestId('delivery-planned')).toHaveCount(0);
    await expect(page.getByTestId('delivery-taken-by')).toHaveCount(0);
    const first = names(groups.nth(0)).first().getByRole('link');
    await expectTapTarget(page, first);
    await check(page, 'livreur-day', locale);

    // The order and back: the same day.
    await first.click();
    await expect(page.getByTestId('delivery-notice')).toBeVisible();
    await check(page, 'livreur-order', locale);
    await page.goBack();
    await expect(date).toHaveValue(day.due);
    await page.getByRole('button', { name: rd['backToToday']!, exact: true }).click();
    await expect(date).toHaveValue(day.today);
  });
}
