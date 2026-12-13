/**
 * Phase 41a independent QA (task 04q): the carrier note of /objectifs ("Objectif sur le
 * camion X", "Objectif sur le poste Y") with the longest labels a company types: a long truck
 * code with no space and a long Arabic post name. In Arabic (RTL) and French, at the width of
 * the project: the note stays on screen, at 14 px or more, and nothing scrolls sideways.
 *
 * It builds its own company (five users, the trial limit) and needs no global setup, so it
 * can run with its own Playwright config: API on $API, web on $WEB.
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
import { setOffer } from '../lib/offer.ts';
import { call, idemKey } from '../lib/http.ts';
import { expectNoHorizontalOverflow } from './mobile-helpers.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
const PASSWORD = 'Audit1234!';
const SHOTS_DIR =
  process.env['SHOTS_DIR'] ?? fileURLToPath(new URL('../artifacts/mobile/', import.meta.url));
const MESSAGES_DIR = fileURLToPath(new URL('../../apps/web/src/messages/', import.meta.url));

type Locale = 'ar' | 'fr';
const objectives = (locale: Locale) =>
  (
    JSON.parse(readFileSync(join(MESSAGES_DIR, `${locale}.json`), 'utf8')) as {
      objectives: Record<string, string>;
    }
  ).objectives;
const fill = (message: string, values: Record<string, string>) =>
  Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v), message);

interface Staff {
  id: string;
  email: string;
}

let fixture: Fixture;
let owner: { context: BrowserContext; page: Page };
let supervisor: Staff;
let seller: Staff;
let chef: Staff;
// No space to break on: the note must wrap it anyway.
const truckCode = `VANMIXMSILASUDOUEST${Date.now().toString(36).toUpperCase()}`;
const areaName = `منطقة الحضنة الكبرى الجنوبية الغربية ${Date.now().toString(36)}`;
const cityName = `M'Sila Centre Ville Quartier Nord Est ${Date.now().toString(36)}`;

const api = async <T>(path: string, method = 'GET', body?: unknown): Promise<T> =>
  (
    await call<T>(path, {
      method: method as 'GET',
      token: fixture.session.token,
      body,
      ...(method === 'POST' ? { idempotencyKey: idemKey('oq') } : {}),
    })
  ).body;

async function invite(role: string, name: string, managerId: string | null): Promise<Staff> {
  const email = `${uniq('oq')}@audit.local`;
  const invited = await api<{ user: { id: string }; inviteUrl: string }>('/users/invite', 'POST', {
    fullName: `${name} ${uniq('')}`,
    email,
    role,
    managerId,
    mode: 'LINK',
  });
  await call(`/auth/invitations/${invited.inviteUrl.split('/').pop()!}/accept`, {
    method: 'POST',
    body: { password: PASSWORD },
    headers: { 'X-Client-Type': 'native' },
  });
  return { id: invited.user.id, email };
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
  page.on('dialog', (d) => void d.accept());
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
  test.setTimeout(300_000);
  mkdirSync(SHOTS_DIR, { recursive: true });
  fixture = await buildFixture('Objectifs QA 41a', 'DISTRIBUTEUR');
  // Not about limits: free, so the team and the truck below are not held to the offer.
  await setOffer(fixture.tenantId, { isFree: true });
  chef = await invite('AREA_MANAGER', 'Chef', null);
  supervisor = await invite('SUPERVISOR', 'Superviseur', chef.id);
  seller = await invite('SELLER', 'Vendeur', supervisor.id);
  const truck = await api<{ id: string }>('/warehouses', 'POST', {
    name: uniq('Camion '),
    code: truckCode,
    type: 'VEHICLE',
  });
  await api(`/warehouses/${truck.id}/driver`, 'POST', { userId: seller.id });
  const area = await api<{ id: string }>('/field-zones', 'POST', {
    name: areaName,
    kind: 'AREA',
    wilayaCodes: [28],
    responsibleUserId: chef.id,
  });
  await api('/field-zones', 'POST', {
    name: cityName,
    kind: 'CITY',
    parentZoneId: area.id,
    communeCodes: [2801],
    responsibleUserId: supervisor.id,
  });
  owner = await signIn(browser, fixture.session.email, info.project.use);
});

test.afterAll(async () => {
  await owner?.context.close();
});

const isPhone = (page: Page) => page.viewportSize()!.width < 768;

async function open(locale: Locale, teamOf?: string): Promise<Page> {
  const page = owner.page;
  await owner.context.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: WEB }]);
  await page.goto('/objectifs');
  await page.locator('h1').first().waitFor();
  await page.waitForLoadState('networkidle');
  await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  if (teamOf) {
    await page.locator('#objectives-team').selectOption(teamOf);
    await expect(page.locator('#objectives-team')).toHaveValue(teamOf);
  }
  await page.evaluate(() => document.fonts.ready);
  return page;
}

/** On screen, at 14 px or more, and every line of it inside the screen width. */
async function readable(note: Locator, page: Page): Promise<void> {
  await note.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const box = await note.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return {
      left: r.left,
      right: r.right,
      size: parseFloat(getComputedStyle(el).fontSize),
      width: document.documentElement.clientWidth,
    };
  });
  expect(box.size).toBeGreaterThanOrEqual(14);
  expect(box.left).toBeGreaterThanOrEqual(-1);
  expect(box.right).toBeLessThanOrEqual(box.width + 1);
  await expectNoHorizontalOverflow(page);
}

for (const locale of ['ar', 'fr'] as const) {
  test(`a long truck code under the seller's line, ${locale}`, async () => {
    const t = objectives(locale);
    const page = await open(locale, supervisor.id);
    const note = page
      .getByTestId(isPhone(page) ? `pick-u:${seller.id}` : `row-u:${seller.id}`)
      .getByTestId('carrier-note');
    await expect(note).toHaveText(fill(t['onTruck']!, { label: truckCode }));
    await readable(note, page);
    await page.screenshot({
      path: join(SHOTS_DIR, `objectifs-qa41a-truck-${locale}-${page.viewportSize()!.width}.png`),
    });
  });

  test(`long post names under the leads' lines, ${locale}`, async () => {
    const t = objectives(locale);
    const page = await open(locale);
    const line = (id: string) =>
      page.getByTestId(isPhone(page) ? `pick-t:${id}` : `row-t:${id}`).getByTestId('carrier-note');
    await expect(line(chef.id)).toHaveText(fill(t['onPost']!, { label: areaName }));
    await readable(line(chef.id), page);
    await page.screenshot({
      path: join(SHOTS_DIR, `objectifs-qa41a-post-${locale}-${page.viewportSize()!.width}.png`),
    });
    // The superviseur sits under the chef de zone: his line is in the chef's team.
    await page.locator('#objectives-team').selectOption(chef.id);
    await expect(line(supervisor.id)).toHaveText(fill(t['onPost']!, { label: cityName }));
    await readable(line(supervisor.id), page);
  });
}
