/**
 * Web audit: the dashboard in a real browser against the real API.
 *
 * The data is seeded through the API (fast and precise), the behaviour is
 * checked in the browser. The UI is Arabic by default, so every page gets the
 * NEXT_LOCALE=en cookie first.
 *
 * The tenant, the catalog and the session come from the global setup (see
 * global-setup.ts): the login limiter counts successful logins, so the suite
 * logs in once and shares the session.
 */
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildFixture, makeSale, uniq, type Fixture } from '../api/fixture.ts';
import { call, idemKey, login as apiLogin } from '../lib/http.ts';
import { setOffer } from '../lib/offer.ts';

const WEB = process.env['WEB'] ?? 'http://localhost:3005';
const PASSWORD = 'Audit1234!';
const FIXTURE_FILE = fileURLToPath(new URL('../.auth/fixture.json', import.meta.url));
const STATE_FILE = fileURLToPath(new URL('../.auth/state.json', import.meta.url));

let cached: Fixture | null = null;
/** The tenant prepared by the global setup (written after the test files load). */
function shared(): Fixture {
  if (!cached) cached = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8')) as Fixture;
  return cached;
}

async function useEnglish(page: Page): Promise<void> {
  await page.context().addCookies([{ name: 'NEXT_LOCALE', value: 'en', url: WEB }]);
}

/** Navigates and waits for the page to have finished its calls. */
async function open(page: Page, path: string): Promise<void> {
  await page.goto(`${WEB}${path}`);
  await page.waitForLoadState('networkidle');
}

async function login(page: Page, email: string, password = PASSWORD): Promise<void> {
  await page.goto(`${WEB}/login`);
  await page.locator('#identifier').fill(email);
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
  // The dashboard, or the Vue d'ensemble for a user with several dépôts (phase 26).
  await page.waitForURL(/\/(tableau-de-bord|vue-ensemble)/);
  // The login page redirects on its own: wait for it, or the next navigation
  // is thrown back to the dashboard.
  await page.waitForLoadState('networkidle');
}

/** A client of its own, with a validated BL of 1190,00 DA to pay. */
async function clientWithDebt(name: string): Promise<string> {
  const f = shared();
  const client = (
    await call<{ id: string }>('/clients', {
      method: 'POST',
      token: f.session.token,
      idempotencyKey: idemKey('cli'),
      body: { code: uniq('C-'), name, type: 'PARTICULIER' },
    })
  ).body;
  await makeSale(f, { qty: '1', clientId: client.id });
  return client.id;
}

// The refresh cookie rotates on every call: the shared state must follow, or
// the next test replays an old token (the API answers 401 on a replay).
test.afterEach(async ({ page }) => {
  const cookies = await page.context().cookies();
  if (cookies.some((c) => c.name === 'erp_rt')) {
    await page.context().storageState({ path: STATE_FILE });
  }
});

test.describe('the login itself', () => {
  // These checks start from nothing: no cookie, no session.
  test.use({ storageState: { cookies: [], origins: [] } });

  test('an anonymous visitor is sent to the login page', async ({ page }) => {
    await useEnglish(page);
    await open(page, '/clients');
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByLabel(/Email|Phone/i)).toBeVisible();
  });

  test('a wrong password is refused and says nothing about the secret', async ({ page }) => {
    const f = shared();
    await useEnglish(page);
    await page.goto(`${WEB}/login`);
    await page.locator('#identifier').fill(f.session.email);
    await page.locator('#password').fill('Wrong1234!');
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(
      page.getByRole('alert').filter({ hasNotText: 'Notifications' }).first(),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.locator('body')).not.toContainText('Wrong1234!');
    await expect(page.locator('body')).not.toContainText(f.session.email);
  });

  test('the right credentials open the dashboard', async ({ page }) => {
    const f = shared();
    await useEnglish(page);
    await login(page, f.session.email);
    await expect(page).toHaveURL(/\/(tableau-de-bord|vue-ensemble)/);
    if (!page.url().includes('/tableau-de-bord')) await open(page, '/tableau-de-bord');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Hello');
    // The dashboard loaded its numbers (the card is there, not a skeleton).
    await expect(page.getByText('Sales today')).toBeVisible();
  });
});

test('the session survives a reload (the refresh cookie is used)', async ({ page }) => {
  await useEnglish(page);
  await open(page, '/tableau-de-bord');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Hello');
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(page).toHaveURL(/\/tableau-de-bord/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Hello');
});

test('the token stays out of the browser storage and the cookie is httpOnly', async ({ page }) => {
  await useEnglish(page);
  await open(page, '/tableau-de-bord');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Hello');
  const stored = await page.evaluate(() => ({
    local: Object.entries(localStorage),
    session: Object.entries(sessionStorage),
  }));
  expect(JSON.stringify(stored)).not.toContain('eyJ');
  const cookies = await page.context().cookies();
  const refresh = cookies.find((c) => c.name === 'erp_rt');
  expect(refresh).toBeDefined();
  expect(refresh?.httpOnly).toBe(true);
  expect(refresh?.path).toBe('/auth');
});

test('the balance of a client is shown exactly, in DA', async ({ page }) => {
  await useEnglish(page);
  await clientWithDebt('Web money');
  await open(page, '/clients');
  await expect(page.getByText(/1\s*190,00\s*DA/).first()).toBeVisible();
  // No float noise, no second decimal place.
  await expect(page.getByText(/1190,\d{3}/)).toHaveCount(0);
});

test('a hostile client name is shown as text, not executed', async ({ page }) => {
  const f = shared();
  const name = '<img src=x onerror="window.__pwned=1">';
  await call('/clients', {
    method: 'POST',
    token: f.session.token,
    idempotencyKey: idemKey('xss'),
    body: { code: uniq('X-'), name, type: 'PARTICULIER' },
  });
  await useEnglish(page);
  await open(page, '/clients');
  await expect(page.getByText(name)).toBeVisible();
  const pwned = await page.evaluate(
    () => (window as unknown as Record<string, unknown>)['__pwned'],
  );
  expect(pwned).toBeUndefined();
});

test('a hostile id in the URL gives a message, not a crash', async ({ page }) => {
  await useEnglish(page);
  await open(page, "/clients/'; DROP TABLE clients;--");
  // The API refuses the id, the screen says so and the app is still alive.
  await expect(
    page.getByRole('alert').filter({ hasNotText: 'Notifications' }).first(),
  ).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main menu' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Application error');
});

test('a payment made from the screen carries an idempotency key', async ({ page }) => {
  const clientId = await clientWithDebt('Web payment');
  await useEnglish(page);
  await open(page, `/clients/${clientId}`);
  await page.getByRole('button', { name: /New payment/i }).click();
  await page.locator('#pay-amount').fill('100');
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/payments') && r.request().method() === 'POST'),
    page.getByRole('button', { name: /^Save payment$/ }).click(),
  ]);
  expect(response.status()).toBe(201);
  expect(response.request().headers()['idempotency-key']).toBeTruthy();
  await expect(page.locator('#pay-amount')).toBeHidden();
});

// The log out ends the shared session: it stays the last check.
test.describe('client map and tournée stops from the map (phase 35)', () => {
  const tiles = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64',
  );
  test.beforeEach(async ({ context }) => {
    // CI never hits the tile server.
    await context.route(/tile\.openstreetmap\.org/, (r) =>
      r.fulfill({ contentType: 'image/png', body: tiles }),
    );
  });

  /** Three clients of the owner around Oran, west to east: A, B (2 km), C (4 km). */
  async function oranClients(): Promise<{ id: string; name: string }[]> {
    const f = shared();
    const out: { id: string; name: string }[] = [];
    for (const [i, lng] of [-0.6308, -0.6088, -0.5868].entries()) {
      const name = uniq(`Carte ${'ABC'[i]} `);
      const c = (
        await call<{ id: string }>('/clients', {
          method: 'POST',
          token: f.session.token,
          body: { code: uniq('MAP-'), name, assignedSellerId: f.session.userId },
        })
      ).body;
      await call(`/clients/${c.id}/location`, {
        method: 'PATCH',
        token: f.session.token,
        body: { lat: 35.6971, lng },
      });
      out.push({ id: c.id, name });
    }
    return out;
  }

  const stopNames = (page: Page) => page.locator('ol > li p.font-medium').allTextContents();

  test('picks stops on the map, saves them in tap order, orders them by distance', async ({
    page,
  }) => {
    const [a, b, c] = await oranClients();
    page.on('dialog', (d) => void d.accept());
    await useEnglish(page);
    await open(page, '/tournees');
    await page.getByRole('button', { name: 'New route' }).first().click();
    await page.locator('#route-name').fill(uniq('Oran '));
    // Phase 36: the form asks for a vehicle first; this route is planned for a person.
    await page.getByRole('button', { name: 'Route for a seller (no vehicle)' }).click();
    await page.locator('#route-seller').selectOption(shared().session.userId);
    await page.locator('[role="dialog"] button[aria-pressed]').first().click();
    await page.getByRole('button', { name: 'Create route' }).click();
    await page.waitForURL(/\/tournees\/[0-9a-f-]{36}$/);
    await expect(page.getByText('Pick the clients on the map.')).toBeVisible();

    await page.getByRole('button', { name: 'Pick on the map' }).first().click();
    const sheet = page
      .locator('[role="dialog"]')
      .filter({ has: page.locator('.leaflet-container') });
    for (const x of [a!, c!]) {
      await sheet.locator(`path.cp-${x.id}`).click();
      const bubble = sheet.getByRole('dialog', { name: x.name });
      await bubble.getByRole('button', { name: 'Add to the route' }).click();
      await bubble.getByRole('button', { name: 'Close', exact: true }).click();
    }
    // The added clients are numbered markers now: 1 and 2.
    await expect(sheet.locator('.leaflet-marker-icon')).toHaveCount(2);
    await sheet.getByRole('button', { name: 'Done' }).click();
    expect(await stopNames(page)).toEqual([a!.name, c!.name]);

    await page.getByRole('button', { name: 'Save route' }).click();
    await expect(page.getByText('Route saved').first()).toBeVisible();
    await page.reload();
    await page.waitForLoadState('networkidle');
    expect(await stopNames(page)).toEqual([a!.name, c!.name]);

    // B lies between A and C: ordering by distance from the first stop puts it second.
    await page.getByRole('button', { name: 'Pick on the map' }).first().click();
    await sheet.locator(`path.cp-${b!.id}`).click();
    await sheet.getByRole('button', { name: 'Add to the route' }).click();
    await sheet.getByRole('button', { name: 'Done' }).click();
    expect(await stopNames(page)).toEqual([a!.name, c!.name, b!.name]);
    await page.getByRole('button', { name: 'Order by distance' }).click();
    expect(await stopNames(page)).toEqual([a!.name, b!.name, c!.name]);
  });

  test('refused location explains itself and the map still loads', async ({ page, context }) => {
    await context.clearPermissions();
    await useEnglish(page);
    await open(page, '/clients/carte');
    await page.locator('.leaflet-container').waitFor();
    await page.getByRole('button', { name: 'Near me' }).click();
    await expect(page.getByText(/Location refused/)).toBeVisible();
    await expect(page.locator('.leaflet-container')).toBeVisible();
  });
});

/**
 * Phase 36: the truck is the unit of distribution. The owner creates his own type, a truck
 * with the proposed code, plans a tournée for the truck, then changes its driver: the
 * tournée follows the truck, with no route edit.
 */
test('a tournée planned for a truck follows its driver of the day (phase 36)', async ({ page }) => {
  test.setTimeout(5 * 60_000);
  const f = shared();
  const token = f.session.token;
  // The login limiter counts every login of the suite: wait out a refusal once.
  const patientLogin = async (email: string, password: string) => {
    try {
      return await apiLogin(email, password);
    } catch (err) {
      if (!String(err).includes('429')) throw err;
      await new Promise((r) => setTimeout(r, 61_000));
      return apiLogin(email, password);
    }
  };
  // Driver A is the owner (he may drive, and the suite already holds his session); driver
  // B is one invited seller.
  const a = { id: f.session.userId, fullName: /Owner/, token };
  const b = await (async () => {
    const email = `${uniq('driver-').toLowerCase()}@audit.test`;
    const fullName = uniq('Driver B ');
    const res = await call<{ user: { id: string } }>('/users/invite', {
      method: 'POST',
      token,
      body: { fullName, email, role: 'SELLER', mode: 'PASSWORD', password: 'Temp1234!' },
    });
    // An invited user sets his own password before anything else.
    const first = await patientLogin(email, 'Temp1234!');
    await call('/auth/password', {
      method: 'POST',
      token: first.token,
      body: { currentPassword: 'Temp1234!', newPassword: PASSWORD },
    });
    const session = await patientLogin(email, PASSWORD);
    return { id: res.body.user.id, fullName, token: session.token };
  })();
  const typeCode = uniq('T').slice(-6).toUpperCase();
  interface Today {
    vehicle: { code: string | null } | null;
    stops: { client: { id: string } }[];
  }
  const todayOf = async (who: { token: string }): Promise<Today> =>
    (await call<Today>('/me/today', { token: who.token })).body;
  const stopsOf = (t: Today) => t.stops.map((x) => x.client.id);

  await useEnglish(page);
  try {
    await test.step('the owner creates his own vehicle type', async () => {
      await open(page, '/parametres/types-vehicules');
      await page.getByRole('button', { name: 'New type', exact: true }).click();
      await page.locator('#type-code').fill(typeCode);
      await page.locator('#type-prefix').fill('VAN');
      await page.locator('#type-name').fill('Gros + détail');
      await page.getByRole('radio', { name: /Van sales/ }).check();
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.getByText('Type created').first()).toBeVisible();
      await expect(page.getByText(typeCode, { exact: true }).first()).toBeVisible();
    });

    const code = `VAN-28 ${typeCode} 01`;
    await test.step('a truck takes the proposed code and its driver', async () => {
      await open(page, '/stock/vehicules');
      await page.getByRole('button', { name: 'New vehicle', exact: true }).click();
      const typeId = await page
        .locator('#vehicle-type option', { hasText: typeCode })
        .getAttribute('value');
      await page.locator('#vehicle-type').selectOption(typeId);
      await page.locator('#vehicle-wilaya').selectOption('28');
      await page.getByRole('button', { name: 'Suggest a code' }).click();
      await expect(page.locator('#vehicle-code')).toHaveValue(code);
      await page.locator('#vehicle-name').fill(uniq('Camion E2E '));
      await page.locator('#vehicle-driver').selectOption(a.id);
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.getByText('Vehicle created').first()).toBeVisible();
      const card = page.locator('[data-testid="vehicle-cards"] li', { hasText: code });
      await expect(card.locator('[data-testid="vehicle-driver"]')).toHaveText(a.fullName);
    });

    const routeName = uniq('Route E2E ');
    await test.step('a tournée is planned for the truck', async () => {
      await open(page, '/tournees');
      await page.getByRole('button', { name: 'New route', exact: true }).click();
      const dialog = page.getByRole('dialog');
      const vehicleId = await dialog
        .locator('#route-vehicle option', { hasText: code })
        .getAttribute('value');
      await dialog.locator('#route-vehicle').selectOption(vehicleId);
      await dialog.locator('#route-name').fill(routeName);
      // Every day: each press takes one button out of the unpressed set.
      const unpressed = dialog.locator('button[aria-pressed="false"]');
      while ((await unpressed.count()) > 0) await unpressed.first().click();
      await dialog.locator('button[type="submit"]').click();
      await page.waitForURL(/\/tournees\/[0-9a-f-]{36}$/);
      const routeId = page.url().split('/').pop()!;
      await call(`/routes/${routeId}/stops`, {
        method: 'PUT',
        token,
        body: { clientIds: [f.clientId] },
      });
    });

    await test.step('driver A has the tournée today, driver B does not', async () => {
      const forA = await todayOf(a);
      expect(forA.vehicle?.code).toBe(code);
      expect(stopsOf(forA)).toContain(f.clientId);
      expect((await todayOf(b)).stops).toEqual([]);
    });

    await test.step('the owner changes the driver from the tournées page', async () => {
      await open(page, '/tournees');
      const group = page.locator('[data-testid="vehicle-routes"]', { hasText: code });
      await expect(group.locator('[data-testid="route-driver"]')).toHaveText(a.fullName);
      await expect(group.getByText(routeName)).toBeVisible();
      await group.getByRole('button', { name: 'Who drives today?' }).click();
      await page.locator('#driver-user').selectOption(b.id);
      await page.getByRole('dialog').locator('button[type="submit"]').click();
      await expect(page.getByText('Driver saved').first()).toBeVisible();
      await expect(group.locator('[data-testid="route-driver"]')).toHaveText(b.fullName);
    });

    await test.step('now B has it and A no longer does', async () => {
      const forB = await todayOf(b);
      expect(forB.vehicle?.code).toBe(code);
      expect(stopsOf(forB)).toEqual([f.clientId]);
      // The owner keeps his own seller routes, without the truck's stop.
      const forA = await todayOf(a);
      expect(forA.vehicle).toBeNull();
      expect(stopsOf(forA)).not.toContain(f.clientId);
    });
  } finally {
    // Nobody stays on the truck: the owner's later sales would leave from it.
    const mine = (
      await call<{ id: string; code: string | null; assignedUser: { id: string } | null }[]>(
        '/warehouses?type=VEHICLE',
        { token },
      )
    ).body.find((w) => w.code === `VAN-28 ${typeCode} 01`);
    if (mine?.assignedUser) {
      await call(`/warehouses/${mine.id}/driver`, {
        method: 'POST',
        token,
        body: { userId: null },
        idempotencyKey: idemKey('web-driver'),
      });
    }
    // Keeps the offer's seats for the phone projects.
    await call(`/users/${b.id}/deactivate`, { method: 'POST', token });
  }
});

test('the offer limits the trucks: one bought, the second says to contact us (phase 38)', async ({
  browser,
}) => {
  const f = await buildFixture('Offer limit', 'DISTRIBUTEUR');
  await setOffer(f.tenantId, { vehicles: 1, officeUsers: 3, warehouses: 2 });
  // Its own context: the shared one is signed in as another company.
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  try {
    await useEnglish(page);
    await login(page, f.session.email);
    await open(page, '/stock/vehicules');
    const create = async () => {
      await page.getByRole('button', { name: 'New vehicle', exact: true }).click();
      await page.locator('#vehicle-name').fill(uniq('Truck '));
      await page.getByRole('dialog').locator('button[type="submit"]').click();
    };
    await create();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.locator('[data-testid="vehicle-cards"] li')).toHaveCount(1);
    await create();
    await expect(page.getByText('(trucks): contact us to extend your offer')).toBeVisible();
    await expect(page.locator('[data-testid="vehicle-cards"] li')).toHaveCount(1);
  } finally {
    await context.close();
  }
});

test('statistiques: the period moves the tiles, a bar opens its sales with the same total (phase 37)', async ({
  page,
}) => {
  const f = shared();
  await makeSale(f, { qty: '1' });
  await useEnglish(page);
  await open(page, '/statistiques?period=today');
  const caTile = page.locator('a, div').filter({ hasText: /^Sales incl\. tax/ }).first();
  await expect(caTile).toContainText('DA');
  const today = (await caTile.innerText()).trim();
  // Another period: the tiles follow the URL.
  await page.getByRole('button', { name: 'Yesterday', exact: true }).click();
  await expect(page).toHaveURL(/period=yesterday/);
  await expect.poll(async () => (await caTile.innerText()).trim()).not.toBe(today);
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect.poll(async () => (await caTile.innerText()).trim()).toBe(today);
  const total = /([\d\s\u202f]+,\d{2}\u00a0DA)/.exec(today)?.[1];
  expect(total).toBeTruthy();

  // "Sales by depot": one dépôt in this tenant, so its bar carries the whole CA.
  const panel = page.locator('[data-slot="card"]').filter({ hasText: 'Sales by depot' });
  await panel.locator('.recharts-bar-rectangle').first().click();
  await page.waitForURL(/\/ventes\?/);
  expect(page.url()).toContain('validatedFrom=');
  await expect(page.getByTestId('sales-summary')).toContainText(total!);
});

test('logging out ends the session for good', async ({ page }) => {
  await useEnglish(page);
  await open(page, '/tableau-de-bord');
  await page.getByRole('button', { name: /Owner/ }).first().click();
  await page.getByRole('menuitem', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login/);
  await open(page, '/clients');
  await expect(page).toHaveURL(/\/login/);
});
