import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  addMonths,
  algiersDay,
  type AdminAuthResponse,
  ErrorCode,
  money,
  type SubscriptionPreview,
  type SubscriptionSummary,
  toMoneyString,
} from '@erp/shared';
import { newTotpSecret, totp } from '../src/admin/totp';
import { tenantContext } from '../src/common/tenant-context';
import {
  bearer,
  createTestApp,
  FixedClock,
  registerTenant,
  type RegisteredTenant,
  tamper,
  type TestApp,
} from './helpers';

const PASSWORD = 'Admin-Password-1!';
/** 10:00 UTC of today's Algiers day, so no test crosses midnight. */
const NOW = new Date(`${algiersDay()}T10:00:00.000Z`);

describe('super-admin: prorata when quantities are added mid-period', () => {
  const clock = new FixedClock(NOW);
  let t: TestApp;
  let admin: AdminAuthResponse;

  const system = <T>(fn: () => Promise<T>) => tenantContext.runAsSystem(fn);

  const loginAdmin = async () => {
    const email = `admin-${randomUUID().slice(0, 8)}@platform.dz`;
    const secret = newTotpSecret();
    const passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
    await system(() =>
      t.prisma.db.platformAdmin.create({
        data: { email, fullName: 'Super Admin', passwordHash, totpSecret: secret },
      }),
    );
    const res = await t
      .http()
      .post('/admin/auth/login')
      .set('X-Forwarded-For', `10.39.${Math.floor(Math.random() * 250)}.1`)
      .send({ email, password: PASSWORD, code: totp(secret) })
      .expect(200);
    return res.body as AdminAuthResponse;
  };

  const pay = (tenantId: string, body: object, key: string = randomUUID()) =>
    t
      .http()
      .post(`/admin/tenants/${tenantId}/payments`)
      .set(...bearer(admin.accessToken))
      .set('Idempotency-Key', key)
      .send(body);
  const patch = async (tenantId: string, body: object) =>
    (
      await t
        .http()
        .patch(`/admin/tenants/${tenantId}/subscription`)
        .set(...bearer(admin.accessToken))
        .send(body)
        .expect(200)
    ).body as SubscriptionSummary;
  const preview = async (tenantId: string, body: object) =>
    (
      await t
        .http()
        .post(`/admin/tenants/${tenantId}/subscription/preview`)
        .set(...bearer(admin.accessToken))
        .send(body)
        .expect(200)
    ).body as SubscriptionPreview;

  const summary = async (who: RegisteredTenant) =>
    (
      await t
        .http()
        .get('/tenant/subscription')
        .set(...bearer(who.auth.accessToken))
        .expect(200)
    ).body as SubscriptionSummary;

  const truck = (who: RegisteredTenant) =>
    t
      .http()
      .post('/warehouses')
      .set(...bearer(who.auth.accessToken))
      .set('Idempotency-Key', randomUUID())
      .send({ name: `T ${randomUUID().slice(0, 8)}`, type: 'VEHICLE' });

  const company = (name = 'Prorata') =>
    registerTenant(t, `${name} ${randomUUID().slice(0, 8)}`, {
      trial: true,
      activity: Activity.DISTRIBUTEUR,
    });

  /** Sets the renewal date so that exactly `months` months are left from today. */
  const endsIn = (who: RegisteredTenant, months: number) => tamper(t)`
    UPDATE subscriptions SET "currentPeriodEnd" = ${addMonths(NOW, months)}
    WHERE "tenantId" = ${who.tenantId}::uuid`;

  /** A distributor that has paid once, with `months` months left. */
  const paying = async (months = 10) => {
    const who = await company('Payante');
    await pay(who.tenantId, { amount: '40000', method: 'VIREMENT', months: 12 }).expect(201);
    await endsIn(who, months);
    return who;
  };

  const rows = (tenantId: string) =>
    system(() =>
      t.prisma.db.subscriptionPayment.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'asc' },
      }),
    );

  const prorataBody = (amount: string) => ({ amount, method: 'ESPECES', kind: 'PRORATA' });

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    admin = await loginAdmin();
  });
  afterAll(() => t.close());

  it('+2 trucks with 10 months left: preview 30 000, PRORATA keeps the end, RENEWAL extends', async () => {
    const who = await paying();
    const before = await summary(who);
    const vehicles = before.quantities.vehicles.limit + 2;

    const shown = await preview(who.tenantId, { vehicles });
    expect(shown.prorata).toEqual({
      months: 10,
      days: 0,
      amount: '30000.00',
      until: before.currentPeriodEnd,
    });

    const raised = await patch(who.tenantId, { vehicles });
    expect(raised.yearlyPrice).toBe(toMoneyString(money(before.yearlyPrice).plus(money('36000'))));

    const paid = (await pay(who.tenantId, prorataBody('30000')).expect(201))
      .body as SubscriptionSummary;
    expect(paid.currentPeriodEnd).toBe(before.currentPeriodEnd);
    expect(paid.storedStatus).toBe('ACTIVE');
    expect(paid.payments).toHaveLength(2);
    expect(paid.payments.find((p) => p.kind === 'PRORATA')).toMatchObject({
      amount: '30000.00',
      months: 0,
      periodFrom: NOW.toISOString(),
      periodTo: before.currentPeriodEnd,
    });
    const log = await system(() =>
      t.prisma.db.platformAuditLog.findFirst({
        where: { tenantId: who.tenantId, action: 'SUBSCRIPTION_PAYMENT_RECORDED' },
        orderBy: { createdAt: 'desc' },
      }),
    );
    expect(log?.detail).toMatchObject({ kind: 'PRORATA', months: 0 });

    // `kind` defaults to RENEWAL, which needs months and moves the end.
    await pay(who.tenantId, { amount: '1000', method: 'ESPECES' })
      .expect(400)
      .expect((r) => expect(r.body).toMatchObject({ code: ErrorCode.VALIDATION_FAILED }));
    const renewed = (
      await pay(who.tenantId, { amount: '148000', method: 'VIREMENT', months: 12 }).expect(201)
    ).body as SubscriptionSummary;
    expect(renewed.currentPeriodEnd).toBe(
      addMonths(new Date(before.currentPeriodEnd), 12).toISOString(),
    );
    expect(renewed.payments.filter((p) => p.kind === 'RENEWAL')).toHaveLength(2);
  });

  it('a higher negotiated price is prorated too', async () => {
    const who = await paying(6);
    const { yearlyPrice } = await summary(who);
    const higher = toMoneyString(money(yearlyPrice).plus(money('12000')));
    const shown = await preview(who.tenantId, { customYearlyPrice: higher });
    expect(shown.prorata).toMatchObject({ months: 6, days: 0, amount: '6000.00' });
  });

  it('a replay of the same key returns the same payment and creates nothing', async () => {
    const who = await paying();
    const key = randomUUID();
    const first = (await pay(who.tenantId, prorataBody('15000'), key).expect(201))
      .body as SubscriptionSummary;
    const again = await pay(who.tenantId, prorataBody('15000'), key);
    expect(again.status).toBeLessThan(300);
    expect((again.body as SubscriptionSummary).payments).toEqual(first.payments);
    expect(await rows(who.tenantId)).toHaveLength(2);
  });

  it('lowering trucks: no prorata, no payment, lower limit, rows still usable', async () => {
    const who = await paying();
    const base = (await summary(who)).quantities.vehicles.limit;
    await patch(who.tenantId, { vehicles: base + 2 });
    const made: string[] = [];
    for (let i = 0; i < base + 2; i += 1) {
      made.push(((await truck(who).expect(201)).body as { id: string }).id);
    }

    const shown = await preview(who.tenantId, { vehicles: base + 1 });
    expect(shown.prorata).toBeNull();
    const before = await summary(who);
    const lowered = await patch(who.tenantId, { vehicles: base + 1 });
    expect(lowered.quantities.vehicles.limit).toBe(base + 1);
    expect(money(lowered.yearlyPrice).lt(money(before.yearlyPrice))).toBe(true);
    expect(lowered.currentPeriodEnd).toBe(before.currentPeriodEnd);
    expect(await rows(who.tenantId)).toHaveLength(1);

    const list = await t
      .http()
      .get('/warehouses')
      .set(...bearer(who.auth.accessToken))
      .expect(200);
    const ids = JSON.stringify(list.body);
    for (const id of made) expect(ids).toContain(id);
    await t
      .http()
      .patch(`/warehouses/${made[0]}`)
      .set(...bearer(who.auth.accessToken))
      .send({ name: 'Camion renommé' })
      .expect(200);
    await truck(who).expect((r) => expect(r.status).toBeGreaterThanOrEqual(400));
  });

  it('refuses a PRORATA on a trial, a free company and an ended period', async () => {
    const refused = async (who: RegisteredTenant) => {
      const res = await pay(who.tenantId, prorataBody('1000')).expect(400);
      expect(res.body).toMatchObject({
        code: ErrorCode.VALIDATION_FAILED,
        details: { field: 'kind', rule: 'prorata_not_active' },
      });
    };

    const trial = await company('Essai');
    expect((await preview(trial.tenantId, { vehicles: 9 })).prorata).toBeNull();
    await refused(trial);
    expect(await rows(trial.tenantId)).toHaveLength(0);

    const free = await paying();
    await patch(free.tenantId, { isFree: true });
    expect((await preview(free.tenantId, { vehicles: 9 })).prorata).toBeNull();
    await refused(free);

    const ended = await paying(-1);
    expect((await preview(ended.tenantId, { vehicles: 9 })).prorata).toBeNull();
    await refused(ended);
    expect(await rows(ended.tenantId)).toHaveLength(1);
  });

  it('an action on company A does not touch company B', async () => {
    const a = await paying();
    const b = await paying();
    const bBefore = await summary(b);
    const key = randomUUID();
    await pay(a.tenantId, prorataBody('30000'), key).expect(201);
    await pay(b.tenantId, prorataBody('30000'), key)
      .expect(409)
      .expect((r) => expect(r.body).toMatchObject({ code: ErrorCode.CONFLICT }));
    // A company's own token is not an admin token.
    await t
      .http()
      .post(`/admin/tenants/${b.tenantId}/payments`)
      .set(...bearer(a.auth.accessToken))
      .set('Idempotency-Key', randomUUID())
      .send(prorataBody('1'))
      .expect(401);

    const bAfter = await summary(b);
    expect(bAfter.payments).toEqual(bBefore.payments);
    expect(bAfter.currentPeriodEnd).toBe(bBefore.currentPeriodEnd);
    expect(bAfter.yearlyPrice).toBe(bBefore.yearlyPrice);
    expect(await rows(a.tenantId)).toHaveLength(2);
  });
});
