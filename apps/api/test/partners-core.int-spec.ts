import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  addMonths,
  algiersDay,
  type AdminAuthResponse,
  ErrorCode,
  type PartnerRole,
  type SubscriptionSummary,
} from '@erp/shared';
import { newTotpSecret, totp } from '../src/admin/totp';
import { BillingService } from '../src/billing/billing.service';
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
const NOW = new Date(`${algiersDay()}T10:00:00.000Z`);

describe('partners core: commission hook and payment cancel', () => {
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
      .set('X-Forwarded-For', `10.46.${Math.floor(Math.random() * 250)}.1`)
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

  const cancel = (
    tenantId: string,
    paymentId: string,
    key: string = randomUUID(),
    reason = 'Erreur de saisie',
  ) =>
    t
      .http()
      .post(`/admin/tenants/${tenantId}/payments/${paymentId}/cancel`)
      .set(...bearer(admin.accessToken))
      .set('Idempotency-Key', key)
      .send({ reason });

  const renewal = (tenantId: string, amount = '117000', key?: string) =>
    pay(tenantId, { amount, method: 'VIREMENT', months: 12 }, key);

  const company = (name = 'Partenaire') =>
    registerTenant(t, `${name} ${randomUUID().slice(0, 8)}`, {
      trial: true,
      activity: Activity.DISTRIBUTEUR,
    });

  const newPartner = () =>
    system(() =>
      t.prisma.db.partner.create({
        data: {
          code: randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase(),
          fullName: 'Partenaire Test',
          email: `partner-${randomUUID().slice(0, 8)}@test.dz`,
          phone: '0550000000',
        },
      }),
    );

  const assign = (tenantId: string, partnerId: string, role: PartnerRole, ratePercent: string) =>
    system(() =>
      t.prisma.db.$transaction(async (tx) => {
        await tx.partnerAssignment.updateMany({
          where: { tenantId, validTo: null },
          data: { validTo: new Date() },
        });
        return tx.partnerAssignment.create({
          data: { tenantId, partnerId, role, ratePercent, createdByKind: 'ADMIN' },
        });
      }),
    );

  const entries = (partnerId: string) =>
    system(() =>
      t.prisma.db.partnerLedgerEntry.findMany({
        where: { partnerId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    );

  const balance = async (partnerId: string) =>
    (await entries(partnerId)).reduce((acc, e) => acc + Math.round(Number(e.amount) * 100), 0) /
    100;

  const payments = (tenantId: string) =>
    system(() =>
      t.prisma.db.subscriptionPayment.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'asc' },
      }),
    );

  const summary = async (who: RegisteredTenant) =>
    (
      await t
        .http()
        .get('/tenant/subscription')
        .set(...bearer(who.auth.accessToken))
        .expect(200)
    ).body as SubscriptionSummary;

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    admin = await loginAdmin();
  });
  afterAll(() => t.close());

  it('APPORT: 117 000 gives a COMMISSION of -11 700, frozen with its rate and base', async () => {
    const who = await company();
    const p = await newPartner();
    await assign(who.tenantId, p.id, 'APPORT', '10.00');
    await renewal(who.tenantId).expect(201);
    const rows = await entries(p.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'COMMISSION',
      tenantId: who.tenantId,
      createdByKind: 'ADMIN',
    });
    expect(rows[0]!.amount.toFixed(2)).toBe('-11700.00');
    expect(rows[0]!.baseAmount?.toFixed(2)).toBe('117000.00');
    expect(rows[0]!.ratePercent?.toFixed(2)).toBe('10.00');
    const [payment] = await payments(who.tenantId);
    expect(rows[0]!.subscriptionPaymentId).toBe(payment!.id);
  });

  it('APPORT_SUPPORT: 117 000 gives -23 400', async () => {
    const who = await company();
    const p = await newPartner();
    await assign(who.tenantId, p.id, 'APPORT_SUPPORT', '20.00');
    await renewal(who.tenantId).expect(201);
    const rows = await entries(p.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.amount.toFixed(2)).toBe('-23400.00');
  });

  it('no partner: no ledger entry at all', async () => {
    const who = await company();
    await renewal(who.tenantId).expect(201);
    const count = await system(() =>
      t.prisma.db.partnerLedgerEntry.count({ where: { tenantId: who.tenantId } }),
    );
    expect(count).toBe(0);
  });

  it('a deleted partner earns nothing', async () => {
    const who = await company();
    const p = await newPartner();
    await assign(who.tenantId, p.id, 'APPORT', '10.00');
    await system(() =>
      t.prisma.db.partner.update({ where: { id: p.id }, data: { deletedAt: new Date() } }),
    );
    await renewal(who.tenantId).expect(201);
    expect(await entries(p.id)).toHaveLength(0);
  });

  it('rate 10 -> 20: the old commission stays, the next payment uses 20', async () => {
    const who = await company();
    const p = await newPartner();
    await assign(who.tenantId, p.id, 'APPORT', '10.00');
    await renewal(who.tenantId).expect(201);
    await assign(who.tenantId, p.id, 'APPORT_SUPPORT', '20.00');
    await renewal(who.tenantId).expect(201);
    const rows = await entries(p.id);
    expect(rows.map((r) => r.amount.toFixed(2))).toEqual(['-11700.00', '-23400.00']);
    expect(rows.map((r) => r.ratePercent?.toFixed(2))).toEqual(['10.00', '20.00']);
  });

  it('partner A -> B: the next commission goes to B, A keeps his', async () => {
    const who = await company();
    const a = await newPartner();
    const b = await newPartner();
    await assign(who.tenantId, a.id, 'APPORT', '10.00');
    await renewal(who.tenantId).expect(201);
    await assign(who.tenantId, b.id, 'APPORT', '10.00');
    await renewal(who.tenantId).expect(201);
    expect((await entries(a.id)).map((e) => e.amount.toFixed(2))).toEqual(['-11700.00']);
    expect((await entries(b.id)).map((e) => e.amount.toFixed(2))).toEqual(['-11700.00']);
  });

  it('PRORATA 7 500 gives a commission of -750', async () => {
    const who = await company();
    const p = await newPartner();
    await assign(who.tenantId, p.id, 'APPORT', '10.00');
    await renewal(who.tenantId, '40000').expect(201);
    await tamper(t)`
      UPDATE subscriptions SET "currentPeriodEnd" = ${addMonths(NOW, 10)}
      WHERE "tenantId" = ${who.tenantId}::uuid`;
    await pay(who.tenantId, { amount: '7500', method: 'ESPECES', kind: 'PRORATA' }).expect(201);
    const rows = await entries(p.id);
    expect(rows.map((r) => r.amount.toFixed(2))).toEqual(['-4000.00', '-750.00']);
    expect(rows[1]!.baseAmount?.toFixed(2)).toBe('7500.00');
  });

  it('a payment collected by a partner adds COLLECTED +amount and settles an open hold', async () => {
    const who = await company();
    const p = await newPartner();
    const other = await newPartner();
    await assign(who.tenantId, p.id, 'APPORT', '10.00');
    await renewal(who.tenantId, '40000').expect(201);
    await tamper(t)`
      UPDATE subscriptions SET "currentPeriodEnd" = ${addMonths(NOW, 10)}
      WHERE "tenantId" = ${who.tenantId}::uuid`;
    const hold = await system(() =>
      t.prisma.db.subscriptionQuantityHold.create({
        data: {
          tenantId: who.tenantId,
          before: { vehicles: 4 },
          after: { vehicles: 6 },
          prorataAmount: '30000',
          expiresAt: addMonths(NOW, 1),
          createdByKind: 'PARTNER',
          createdById: p.id,
        },
      }),
    );
    const billing = t.app.get(BillingService);
    const record = (actor: { partnerId: string }, amount: string) =>
      system(() =>
        t.prisma.db.$transaction((tx) =>
          billing.recordPayment(
            tx,
            who.tenantId,
            actor,
            { amount, method: 'ESPECES', kind: 'PRORATA', months: undefined, reference: null },
            randomUUID(),
          ),
        ),
      );
    // Too small: the hold stays open.
    await record({ partnerId: p.id }, '29999');
    const open = await system(() =>
      t.prisma.db.subscriptionQuantityHold.findUniqueOrThrow({ where: { id: hold.id } }),
    );
    expect(open.settledByPaymentId).toBeNull();
    // Collected by another partner than the assigned one: COLLECTED goes to him.
    const change = await record({ partnerId: other.id }, '30000');
    const settled = await system(() =>
      t.prisma.db.subscriptionQuantityHold.findUniqueOrThrow({ where: { id: hold.id } }),
    );
    expect(settled.settledByPaymentId).toBe(change.payment.id);
    expect(change.payment).toMatchObject({ adminId: null, collectedByPartnerId: other.id });
    expect((await entries(other.id)).map((e) => [e.kind, e.amount.toFixed(2)])).toEqual([
      ['COLLECTED', '30000.00'],
    ]);
    const mine = (await entries(p.id)).map((e) => [e.kind, e.amount.toFixed(2)]);
    expect(mine).toEqual([
      ['COMMISSION', '-4000.00'],
      ['COLLECTED', '29999.00'],
      ['COMMISSION', '-2999.90'],
      ['COMMISSION', '-3000.00'],
    ]);
  });

  it('refuses a payment with both or neither collector (CHECK)', async () => {
    const who = await company();
    await renewal(who.tenantId).expect(201);
    const [payment] = await payments(who.tenantId);
    await expect(
      tamper(t)`INSERT INTO subscription_payments
        (id, "tenantId", amount, method, months, kind, "periodFrom", "periodTo", "planId", "idempotencyKey", "updatedAt")
        SELECT gen_random_uuid(), "tenantId", amount, method, months, kind, "periodFrom", "periodTo", "planId", ${randomUUID()}, now()
        FROM subscription_payments WHERE id = ${payment!.id}::uuid`,
    ).rejects.toThrow();
  });

  it('cancel a RENEWAL: period back, REVERSAL rows, balance back, payment marked', async () => {
    const who = await company();
    const p = await newPartner();
    await assign(who.tenantId, p.id, 'APPORT', '10.00');
    const before = await summary(who);
    const paid = (await renewal(who.tenantId).expect(201)).body as SubscriptionSummary;
    expect(paid.currentPeriodEnd).not.toBe(before.currentPeriodEnd);
    expect(await balance(p.id)).toBe(-11700);
    const [payment] = await payments(who.tenantId);

    const res = await cancel(who.tenantId, payment!.id).expect(200);
    const body = res.body as SubscriptionSummary;
    expect(body.currentPeriodEnd).toBe(payment!.periodFrom.toISOString());
    expect(body.payments[0]).toMatchObject({
      id: payment!.id,
      cancelReason: 'Erreur de saisie',
    });
    expect(body.payments[0]!.cancelledAt).not.toBeNull();
    const rows = await entries(p.id);
    expect(rows.map((r) => [r.kind, r.amount.toFixed(2)])).toEqual([
      ['COMMISSION', '-11700.00'],
      ['REVERSAL', '11700.00'],
    ]);
    expect(rows[1]!.reversesId).toBe(rows[0]!.id);
    expect(await balance(p.id)).toBe(0);
    const row = (await payments(who.tenantId))[0]!;
    expect(row.cancelledAt).not.toBeNull();
    expect(row.cancelledByAdminId).toBe(admin.admin.id);
    const logs = await system(() =>
      t.prisma.db.platformAuditLog.count({
        where: { tenantId: who.tenantId, action: 'SUBSCRIPTION_PAYMENT_CANCELLED' },
      }),
    );
    expect(logs).toBe(1);
    const tenantLog = await system(() =>
      t.prisma.db.auditLog.count({
        where: { tenantId: who.tenantId, action: 'SUBSCRIPTION_PAYMENT_CANCELLED' },
      }),
    );
    expect(tenantLog).toBe(1);
  });

  it('cancel twice: PAYMENT_ALREADY_CANCELLED; an older RENEWAL: PAYMENT_CANCEL_NOT_LATEST', async () => {
    const who = await company();
    await renewal(who.tenantId, '100000').expect(201);
    await renewal(who.tenantId, '200000').expect(201);
    const [older, latest] = await payments(who.tenantId);
    await cancel(who.tenantId, older!.id)
      .expect(409)
      .expect((r) => expect(r.body).toMatchObject({ code: ErrorCode.PAYMENT_CANCEL_NOT_LATEST }));
    await cancel(who.tenantId, latest!.id).expect(200);
    await cancel(who.tenantId, latest!.id)
      .expect(409)
      .expect((r) => expect(r.body).toMatchObject({ code: ErrorCode.PAYMENT_ALREADY_CANCELLED }));
    // With the latest cancelled, the older one is now the latest not cancelled.
    await cancel(who.tenantId, older!.id).expect(200);
  });

  it('cancel a PRORATA: the quantities and the period stay, its ledger rows are reversed', async () => {
    const who = await company();
    const p = await newPartner();
    await assign(who.tenantId, p.id, 'APPORT', '10.00');
    await renewal(who.tenantId, '40000').expect(201);
    await tamper(t)`
      UPDATE subscriptions SET "currentPeriodEnd" = ${addMonths(NOW, 10)}
      WHERE "tenantId" = ${who.tenantId}::uuid`;
    await pay(who.tenantId, { amount: '7500', method: 'ESPECES', kind: 'PRORATA' }).expect(201);
    const [, prorata] = await payments(who.tenantId);
    const res = await cancel(who.tenantId, prorata!.id).expect(200);
    expect((res.body as SubscriptionSummary).currentPeriodEnd).toBe(
      addMonths(NOW, 10).toISOString(),
    );
    expect(await balance(p.id)).toBe(-4000);
  });

  it('replay of a cancel with the same key: same answer, nothing new', async () => {
    const who = await company();
    const p = await newPartner();
    await assign(who.tenantId, p.id, 'APPORT', '10.00');
    await renewal(who.tenantId).expect(201);
    const [payment] = await payments(who.tenantId);
    const key = randomUUID();
    const first = await cancel(who.tenantId, payment!.id, key).expect(200);
    const again = await cancel(who.tenantId, payment!.id, key).expect(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body).toEqual(first.body);
    expect(await entries(p.id)).toHaveLength(2);
    const logs = await system(() =>
      t.prisma.db.platformAuditLog.count({
        where: { tenantId: who.tenantId, action: 'SUBSCRIPTION_PAYMENT_CANCELLED' },
      }),
    );
    expect(logs).toBe(1);
  });

  it('replay of a payment with the same key records one commission', async () => {
    const who = await company();
    const p = await newPartner();
    await assign(who.tenantId, p.id, 'APPORT', '10.00');
    const key = randomUUID();
    await renewal(who.tenantId, '117000', key).expect(201);
    await renewal(who.tenantId, '117000', key).expect(201);
    expect(await entries(p.id)).toHaveLength(1);
    expect(await payments(who.tenantId)).toHaveLength(1);
  });

  it('a cancel on another tenant payment or an unknown id is a 404', async () => {
    const a = await company();
    const b = await company();
    await renewal(a.tenantId).expect(201);
    const [payment] = await payments(a.tenantId);
    await cancel(b.tenantId, payment!.id).expect(404);
    await cancel(a.tenantId, randomUUID()).expect(404);
    await t
      .http()
      .post(`/admin/tenants/${a.tenantId}/payments/${payment!.id}/cancel`)
      .set(...bearer(admin.accessToken))
      .send({ reason: 'x y z' })
      .expect(400);
  });

  it('partner_ledger_entries and subscription_payments cannot be updated or deleted (as erp_app)', async () => {
    const who = await company();
    const p = await newPartner();
    await assign(who.tenantId, p.id, 'APPORT', '10.00');
    await renewal(who.tenantId).expect(201);
    await expect(
      system(
        () =>
          t.prisma.db
            .$executeRaw`UPDATE partner_ledger_entries SET note = 'x' WHERE "partnerId" = ${p.id}::uuid`,
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      system(
        () =>
          t.prisma.db
            .$executeRaw`DELETE FROM partner_ledger_entries WHERE "partnerId" = ${p.id}::uuid`,
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      system(
        () =>
          t.prisma.db
            .$executeRaw`UPDATE subscription_payments SET amount = 1 WHERE "tenantId" = ${who.tenantId}::uuid`,
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      system(
        () =>
          t.prisma.db
            .$executeRaw`DELETE FROM subscription_payments WHERE "tenantId" = ${who.tenantId}::uuid`,
      ),
    ).rejects.toThrow(/append-only/);
    // Closing an assignment is allowed once, and nothing else.
    await expect(
      system(
        () =>
          t.prisma.db
            .$executeRaw`UPDATE partner_assignments SET "ratePercent" = 50 WHERE "tenantId" = ${who.tenantId}::uuid`,
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      system(
        () =>
          t.prisma.db
            .$executeRaw`DELETE FROM partner_assignments WHERE "tenantId" = ${who.tenantId}::uuid`,
      ),
    ).rejects.toThrow(/append-only/);
  });

  it('one current assignment per tenant, and a reversal is unique', async () => {
    const who = await company();
    const p = await newPartner();
    await assign(who.tenantId, p.id, 'APPORT', '10.00');
    await expect(
      system(() =>
        t.prisma.db.partnerAssignment.create({
          data: {
            tenantId: who.tenantId,
            partnerId: p.id,
            role: 'APPORT',
            ratePercent: '10',
            createdByKind: 'ADMIN',
          },
        }),
      ),
    ).rejects.toThrow();
    await renewal(who.tenantId).expect(201);
    const [commission] = await entries(p.id);
    const reverse = () =>
      system(() =>
        t.prisma.db.partnerLedgerEntry.create({
          data: {
            partnerId: p.id,
            kind: 'REVERSAL',
            amount: '11700',
            reversesId: commission!.id,
            createdByKind: 'ADMIN',
          },
        }),
      );
    await reverse();
    await expect(reverse()).rejects.toThrow();
  });

  it('two payments of two tenants of one partner at once: two commissions, right balance', async () => {
    const a = await company();
    const b = await company();
    const p = await newPartner();
    await assign(a.tenantId, p.id, 'APPORT', '10.00');
    await assign(b.tenantId, p.id, 'APPORT_SUPPORT', '20.00');
    const [ra, rb] = await Promise.all([renewal(a.tenantId), renewal(b.tenantId)]);
    expect(ra.status).toBe(201);
    expect(rb.status).toBe(201);
    const rows = await entries(p.id);
    expect(rows).toHaveLength(2);
    expect(await balance(p.id)).toBe(-35100);
  });
});
