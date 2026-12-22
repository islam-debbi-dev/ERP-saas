import { createHash, randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  algiersDay,
  type AdminAuthResponse,
  type AdminTenantDetail,
  type AdminTenantRow,
  ErrorCode,
  type PartnerDetailDto,
  type PartnerDto,
  type PartnerLedgerPageDto,
  type PartnerMovementDto,
  type PartnerOverviewDto,
  type PartnerResetLinkDto,
} from '@erp/shared';
import { newTotpSecret, totp } from '../src/admin/totp';
import { BillingService } from '../src/billing/billing.service';
import { tenantContext } from '../src/common/tenant-context';
import {
  bearer,
  createTestApp,
  FixedClock,
  registerTenant,
  uniqueEmail,
  type TestApp,
} from './helpers';

const PASSWORD = 'Admin-Password-1!';
const NOW = new Date(`${algiersDay()}T10:00:00.000Z`);

describe('partners admin API', () => {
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
      .set('X-Forwarded-For', `10.47.${Math.floor(Math.random() * 250)}.1`)
      .send({ email, password: PASSWORD, code: totp(secret) })
      .expect(200);
    return res.body as AdminAuthResponse;
  };

  const get = (path: string) =>
    t
      .http()
      .get(path)
      .set(...bearer(admin.accessToken));
  const post = (path: string, body: object = {}, key?: string) => {
    const req = t
      .http()
      .post(path)
      .set(...bearer(admin.accessToken));
    return (key ? req.set('Idempotency-Key', key) : req).send(body);
  };
  const patch = (path: string, body: object) =>
    t
      .http()
      .patch(path)
      .set(...bearer(admin.accessToken))
      .send(body);
  const put = (path: string, body: object) =>
    t
      .http()
      .put(path)
      .set(...bearer(admin.accessToken))
      .send(body);

  const newPartner = async (overrides: object = {}): Promise<PartnerDto> => {
    const res = await post('/admin/partners', {
      fullName: 'Partenaire Admin',
      email: uniqueEmail('partner'),
      phone: '0550123456',
      ...overrides,
    }).expect(201);
    return res.body as PartnerDto;
  };

  const company = (name = 'Client') =>
    registerTenant(t, `${name} ${randomUUID().slice(0, 8)}`, {
      trial: true,
      activity: Activity.DISTRIBUTEUR,
    });

  const assignTo = (tenantId: string, body: object) =>
    put(`/admin/tenants/${tenantId}/partner`, body);

  const assignments = (tenantId: string) =>
    system(() =>
      t.prisma.db.partnerAssignment.findMany({
        where: { tenantId },
        orderBy: { validFrom: 'asc' },
      }),
    );

  const entries = (partnerId: string) =>
    system(() =>
      t.prisma.db.partnerLedgerEntry.findMany({
        where: { partnerId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    );

  const remit = (partnerId: string, amount: string, key: string = randomUUID()) =>
    post(
      `/admin/partners/${partnerId}/remittances`,
      { amount, method: 'ESPECES', reference: 'REC-1', note: 'Remise' },
      key,
    );

  const registerWith = (partnerCode?: string) =>
    t
      .http()
      .post('/auth/register')
      .set('X-Client-Type', 'native')
      .send({
        companyName: `Ref ${randomUUID().slice(0, 8)}`,
        fullName: 'Owner Ref',
        email: uniqueEmail('ref'),
        password: 'Password123!',
        deviceName: 'jest',
        ...(partnerCode === undefined ? {} : { partnerCode }),
      });

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    admin = await loginAdmin();
  });
  afterAll(() => t.close());

  describe('access', () => {
    it('no token and a tenant token get 401 on every partners route', async () => {
      const owner = await company();
      const id = randomUUID();
      await t.http().get('/admin/partners').expect(401);
      await t.http().get('/admin/partners/overview').expect(401);
      await t.http().post('/admin/partners').send({}).expect(401);
      await t.http().get(`/admin/partners/${id}/ledger`).expect(401);
      await t
        .http()
        .get('/admin/partners')
        .set(...bearer(owner.auth.accessToken))
        .expect(401);
      await t
        .http()
        .put(`/admin/tenants/${owner.tenantId}/partner`)
        .set(...bearer(owner.auth.accessToken))
        .send({ partnerId: null })
        .expect(401);
    });
  });

  describe('accounts', () => {
    it('creates a partner with a generated code, defaults and no password', async () => {
      const p = await newPartner();
      expect(p.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
      expect(p).toMatchObject({
        status: 'ACTIVE',
        maxBalance: '300000.00',
        settlementDays: 30,
        allowedEditions: ['ESSENTIEL', 'DISTRIBUTION'],
        hasPassword: false,
        clients: 0,
      });
      expect(JSON.stringify(p)).not.toMatch(/passwordHash|setPassword|token/i);
      const row = await system(() =>
        t.prisma.db.partner.findUniqueOrThrow({ where: { id: p.id } }),
      );
      expect(row.passwordHash).toBeNull();
      expect(row.createdByAdminId).toBe(admin.admin.id);
    });

    it('validates input and refuses a duplicate email', async () => {
      const ok = await newPartner();
      await post('/admin/partners', { fullName: 'A', email: 'nope', phone: '1' }).expect(400);
      await post('/admin/partners', {
        fullName: 'Autre Partenaire',
        email: ok.email,
        phone: '0550123456',
      })
        .expect(409)
        .expect((r) =>
          expect((r.body as { code: string }).code).toBe(ErrorCode.EMAIL_ALREADY_USED),
        );
      await patch(`/admin/partners/${ok.id}`, {}).expect(400);
      await patch(`/admin/partners/${ok.id}`, { maxBalance: '-5' }).expect(400);
      await get(`/admin/partners/${randomUUID()}`)
        .expect(404)
        .expect((r) => expect((r.body as { code: string }).code).toBe(ErrorCode.PARTNER_NOT_FOUND));
    });

    it('lists, reads and edits a partner', async () => {
      const p = await newPartner({ maxBalance: '120000', settlementDays: 15 });
      expect(p).toMatchObject({ maxBalance: '120000.00', settlementDays: 15 });
      const list = (await get('/admin/partners').expect(200)).body as PartnerDto[];
      expect(list.map((x) => x.id)).toContain(p.id);
      const edited = (
        await patch(`/admin/partners/${p.id}`, {
          fullName: 'Nom Modifie',
          phone: '0661000000',
          maxBalance: '200000',
          allowedEditions: ['ESSENTIEL'],
        }).expect(200)
      ).body as PartnerDto;
      expect(edited).toMatchObject({
        fullName: 'Nom Modifie',
        phone: '0661000000',
        maxBalance: '200000.00',
        allowedEditions: ['ESSENTIEL'],
      });
      const detail = (await get(`/admin/partners/${p.id}`).expect(200)).body as PartnerDetailDto;
      expect(detail.clientList).toEqual([]);
      const audit = await system(() =>
        t.prisma.db.platformAuditLog.findMany({ where: { partnerId: p.id } }),
      );
      expect(audit.map((a) => a.action).sort()).toEqual(['PARTNER_CREATED', 'PARTNER_UPDATED']);
    });

    it('reset-password returns the link once, stores only a hash, and a new reset replaces it', async () => {
      const p = await newPartner();
      const first = (await post(`/admin/partners/${p.id}/reset-password`).expect(200))
        .body as PartnerResetLinkDto;
      expect(first.url).toMatch(/^\/partenaire\/mot-de-passe\?token=[A-Za-z0-9_-]{40,}$/);
      const token = new URL(first.url, 'http://x').searchParams.get('token')!;
      const row = await system(() =>
        t.prisma.db.partner.findUniqueOrThrow({ where: { id: p.id } }),
      );
      expect(row.setPasswordTokenHash).toBe(createHash('sha256').update(token).digest('hex'));
      expect(row.setPasswordTokenHash).not.toContain(token);
      expect(new Date(first.expiresAt).getTime()).toBeGreaterThan(Date.now());
      // Neither the detail nor the list ever show the link.
      expect(JSON.stringify((await get(`/admin/partners/${p.id}`).expect(200)).body)).not.toContain(
        token,
      );
      const second = (await post(`/admin/partners/${p.id}/reset-password`).expect(200))
        .body as PartnerResetLinkDto;
      expect(second.url).not.toBe(first.url);
      const again = await system(() =>
        t.prisma.db.partner.findUniqueOrThrow({ where: { id: p.id } }),
      );
      expect(again.setPasswordTokenHash).not.toBe(row.setPasswordTokenHash);
      const audit = await system(() =>
        t.prisma.db.platformAuditLog.findMany({
          where: { partnerId: p.id, action: 'PARTNER_PASSWORD_RESET' },
        }),
      );
      expect(JSON.stringify(audit)).not.toContain(token);
    });

    it('suspending revokes his sessions', async () => {
      const p = await newPartner();
      const session = await system(() =>
        t.prisma.db.partnerSession.create({
          data: {
            partnerId: p.id,
            refreshTokenHash: createHash('sha256').update(randomUUID()).digest('hex'),
            expiresAt: new Date(Date.now() + 86_400_000),
          },
        }),
      );
      const done = (await patch(`/admin/partners/${p.id}`, { status: 'SUSPENDED' }).expect(200))
        .body as PartnerDto;
      expect(done.status).toBe('SUSPENDED');
      const after = await system(() =>
        t.prisma.db.partnerSession.findUniqueOrThrow({ where: { id: session.id } }),
      );
      expect(after.revokedAt).not.toBeNull();
    });

    it('soft delete is refused while a company is assigned, allowed after', async () => {
      const p = await newPartner();
      const who = await company();
      await assignTo(who.tenantId, { partnerId: p.id, role: 'APPORT' }).expect(200);
      await t
        .http()
        .delete(`/admin/partners/${p.id}`)
        .set(...bearer(admin.accessToken))
        .expect(409);
      await assignTo(who.tenantId, { partnerId: null }).expect(200);
      await t
        .http()
        .delete(`/admin/partners/${p.id}`)
        .set(...bearer(admin.accessToken))
        .expect(204);
      const row = await system(() =>
        t.prisma.db.partner.findUniqueOrThrow({ where: { id: p.id } }),
      );
      expect(row.deletedAt).not.toBeNull();
      await get(`/admin/partners/${p.id}`).expect(404);
      const list = (await get('/admin/partners').expect(200)).body as PartnerDto[];
      expect(list.map((x) => x.id)).not.toContain(p.id);
    });
  });

  describe('assignment of a company', () => {
    it('assign, change role and rate, change partner, remove: each step keeps its history row', async () => {
      const a = await newPartner();
      const b = await newPartner();
      const who = await company();

      const first = (await assignTo(who.tenantId, { partnerId: a.id, role: 'APPORT' }).expect(200))
        .body as { partner: { id: string; role: string; ratePercent: string } };
      expect(first.partner).toMatchObject({ id: a.id, role: 'APPORT', ratePercent: '10.00' });

      await assignTo(who.tenantId, {
        partnerId: a.id,
        role: 'APPORT_SUPPORT',
        ratePercent: '25',
        reason: 'Il suit le client',
      }).expect(200);
      await assignTo(who.tenantId, { partnerId: b.id, role: 'APPORT_SUPPORT' }).expect(200);
      const removed = await assignTo(who.tenantId, { partnerId: null }).expect(200);
      expect((removed.body as { partner: unknown }).partner).toBeNull();

      const rows = await assignments(who.tenantId);
      expect(
        rows.map((r) => [r.partnerId, r.role, r.ratePercent.toFixed(2), r.validTo !== null]),
      ).toEqual([
        [a.id, 'APPORT', '10.00', true],
        [a.id, 'APPORT_SUPPORT', '25.00', true],
        [b.id, 'APPORT_SUPPORT', '20.00', true],
      ]);
      expect(rows[1]!.reason).toBe('Il suit le client');
      expect(rows[0]!.createdById).toBe(admin.admin.id);
      const actions = (
        await system(() =>
          t.prisma.db.platformAuditLog.findMany({
            where: { tenantId: who.tenantId },
            orderBy: { createdAt: 'asc' },
          }),
        )
      ).map((r) => r.action);
      expect(actions).toEqual([
        'PARTNER_ASSIGNED',
        'PARTNER_ASSIGNMENT_CHANGED',
        'PARTNER_ASSIGNMENT_CHANGED',
        'PARTNER_UNASSIGNED',
      ]);
    });

    it('sending what is already true changes nothing', async () => {
      const p = await newPartner();
      const who = await company();
      const body = { partnerId: p.id, role: 'APPORT', ratePercent: '12.5' };
      await assignTo(who.tenantId, body).expect(200);
      await assignTo(who.tenantId, body).expect(200);
      await assignTo(who.tenantId, {
        partnerId: p.id,
        role: 'APPORT',
        ratePercent: '12.50',
      }).expect(200);
      expect(await assignments(who.tenantId)).toHaveLength(1);
      const audit = await system(() =>
        t.prisma.db.platformAuditLog.count({ where: { tenantId: who.tenantId } }),
      );
      expect(audit).toBe(1);
      // Removing from a company that has nobody is also a no-op.
      const empty = await company();
      await assignTo(empty.tenantId, { partnerId: null }).expect(200);
      expect(await assignments(empty.tenantId)).toHaveLength(0);
    });

    it('rate must be 0 to 50; unknown partner and unknown company are 404', async () => {
      const p = await newPartner();
      const who = await company();
      await assignTo(who.tenantId, {
        partnerId: p.id,
        role: 'APPORT',
        ratePercent: '50.01',
      }).expect(400);
      await assignTo(who.tenantId, { partnerId: p.id, role: 'APPORT', ratePercent: '-1' }).expect(
        400,
      );
      await assignTo(who.tenantId, { partnerId: p.id, role: 'APPORT', ratePercent: 'abc' }).expect(
        400,
      );
      await assignTo(who.tenantId, { partnerId: p.id, role: 'APPORT', ratePercent: '50' }).expect(
        200,
      );
      await assignTo(who.tenantId, { partnerId: p.id, role: 'APPORT', ratePercent: '0' }).expect(
        200,
      );
      await assignTo(who.tenantId, { partnerId: randomUUID(), role: 'APPORT' }).expect(404);
      await assignTo(randomUUID(), { partnerId: p.id, role: 'APPORT' }).expect(404);
      expect(await assignments(who.tenantId)).toHaveLength(2);
    });

    it('the company list and the company page show the partner; ?partnerId= filters', async () => {
      const p = await newPartner();
      const other = await newPartner();
      const mine = await company('Mine');
      const alone = await company('Alone');
      const theirs = await company('Theirs');
      await assignTo(mine.tenantId, { partnerId: p.id, role: 'APPORT_SUPPORT' }).expect(200);
      await assignTo(theirs.tenantId, { partnerId: other.id, role: 'APPORT' }).expect(200);

      const filtered = (await get(`/admin/tenants?partnerId=${p.id}`).expect(200))
        .body as AdminTenantRow[];
      expect(filtered.map((r) => r.id)).toEqual([mine.tenantId]);
      expect(filtered[0]!.partner).toEqual({
        id: p.id,
        code: p.code,
        name: p.fullName,
        role: 'APPORT_SUPPORT',
        ratePercent: '20.00',
      });
      const all = (await get('/admin/tenants').expect(200)).body as AdminTenantRow[];
      expect(all.find((r) => r.id === alone.tenantId)!.partner).toBeNull();
      await get('/admin/tenants?partnerId=not-a-uuid').expect(400);

      const detail = (await get(`/admin/tenants/${mine.tenantId}`).expect(200))
        .body as AdminTenantDetail;
      expect(detail.partner).toMatchObject({
        id: p.id,
        role: 'APPORT_SUPPORT',
        ratePercent: '20.00',
      });
      const noPartner = (await get(`/admin/tenants/${alone.tenantId}`).expect(200))
        .body as AdminTenantDetail;
      expect(noPartner.partner).toBeNull();

      const clients = (await get(`/admin/partners/${p.id}`).expect(200)).body as PartnerDetailDto;
      expect(clients.clients).toBe(1);
      expect(clients.clientList.map((c) => c.tenantId)).toEqual([mine.tenantId]);
    });
  });

  describe('ledger, remittances, payouts, reversals', () => {
    it('remittance: negative entry, balance, replay returns the same body and adds nothing', async () => {
      const p = await newPartner();
      const key = randomUUID();
      const first = await remit(p.id, '25000.50', key).expect(201);
      const body = first.body as PartnerMovementDto;
      expect(body.entry).toMatchObject({
        kind: 'REMITTED',
        amount: '-25000.50',
        method: 'ESPECES',
        reference: 'REC-1',
        note: 'Remise',
        createdByKind: 'ADMIN',
        reversed: false,
      });
      const replay = await remit(p.id, '25000.50', key).expect(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body).toEqual(first.body);
      expect(await entries(p.id)).toHaveLength(1);
      const audit = await system(() =>
        t.prisma.db.platformAuditLog.count({
          where: { partnerId: p.id, action: 'PARTNER_REMITTANCE_RECORDED' },
        }),
      );
      expect(audit).toBe(1);
      const ledger = (await get(`/admin/partners/${p.id}/ledger`).expect(200))
        .body as PartnerLedgerPageDto;
      expect(ledger.balance).toBe('-25000.50');
    });

    it('payout: positive entry; the same key on another kind or another partner is refused', async () => {
      const p = await newPartner();
      const q = await newPartner();
      const key = randomUUID();
      const out = await post(
        `/admin/partners/${p.id}/payouts`,
        { amount: '10000', method: 'VIREMENT' },
        key,
      ).expect(201);
      expect((out.body as PartnerMovementDto).entry).toMatchObject({
        kind: 'PAID_OUT',
        amount: '10000.00',
        reference: null,
        note: null,
      });
      const again = await post(
        `/admin/partners/${p.id}/payouts`,
        { amount: '10000', method: 'VIREMENT' },
        key,
      ).expect(201);
      expect(again.body).toEqual(out.body);
      await remit(p.id, '10000', key)
        .expect(409)
        .expect((r) =>
          expect((r.body as { code: string }).code).toBe(ErrorCode.IDEMPOTENCY_KEY_REUSED),
        );
      await remit(q.id, '10000', key).expect(409);
      expect(await entries(p.id)).toHaveLength(1);
      expect(await entries(q.id)).toHaveLength(0);
    });

    it('requires an Idempotency-Key and a positive amount', async () => {
      const p = await newPartner();
      await post(`/admin/partners/${p.id}/remittances`, { amount: '100', method: 'ESPECES' })
        .expect(400)
        .expect((r) =>
          expect((r.body as { code: string }).code).toBe(ErrorCode.IDEMPOTENCY_KEY_REQUIRED),
        );
      await remit(p.id, '0').expect(400);
      await remit(p.id, '-5').expect(400);
      await post(
        `/admin/partners/${randomUUID()}/remittances`,
        { amount: '5', method: 'ESPECES' },
        randomUUID(),
      ).expect(404);
      expect(await entries(p.id)).toHaveLength(0);
    });

    it('reverse: opposite entry, balance back, replay is identical, a second reversal is refused', async () => {
      const p = await newPartner();
      const made = (await remit(p.id, '40000').expect(201)).body as PartnerMovementDto;
      const key = randomUUID();
      const path = `/admin/partners/${p.id}/entries/${made.entry.id}/reverse`;
      const first = await post(path, { reason: 'Montant faux' }, key).expect(201);
      const rev = (first.body as PartnerMovementDto).entry;
      expect(rev).toMatchObject({
        kind: 'REVERSAL',
        amount: '40000.00',
        reversesId: made.entry.id,
        note: 'Montant faux',
      });
      const replay = await post(path, { reason: 'Montant faux' }, key).expect(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body).toEqual(first.body);
      expect(await entries(p.id)).toHaveLength(2);

      await post(path, { reason: 'Encore une fois' }, randomUUID())
        .expect(409)
        .expect((r) => expect((r.body as { code: string }).code).toBe(ErrorCode.CONFLICT));
      expect(await entries(p.id)).toHaveLength(2);

      const ledger = (await get(`/admin/partners/${p.id}/ledger`).expect(200))
        .body as PartnerLedgerPageDto;
      expect(ledger.balance).toBe('0.00');
      expect(ledger.items.find((e) => e.id === made.entry.id)!.reversed).toBe(true);
      expect(ledger.items.find((e) => e.id === rev.id)!.reversed).toBe(false);
    });

    it('reverse refuses a reversal, a commission, another partner entry and a bad reason', async () => {
      const p = await newPartner();
      const q = await newPartner();
      const made = (await remit(p.id, '1000').expect(201)).body as PartnerMovementDto;
      const rev = (
        await post(
          `/admin/partners/${p.id}/entries/${made.entry.id}/reverse`,
          { reason: 'Erreur' },
          randomUUID(),
        ).expect(201)
      ).body as PartnerMovementDto;
      await post(
        `/admin/partners/${p.id}/entries/${rev.entry.id}/reverse`,
        { reason: 'Erreur' },
        randomUUID(),
      ).expect(400);
      await post(
        `/admin/partners/${q.id}/entries/${made.entry.id}/reverse`,
        { reason: 'Erreur' },
        randomUUID(),
      ).expect(404);
      await post(
        `/admin/partners/${p.id}/entries/${made.entry.id}/reverse`,
        { reason: 'x' },
        randomUUID(),
      ).expect(400);
      // A commission is undone by cancelling its payment, not by hand.
      const who = await company();
      await assignTo(who.tenantId, { partnerId: p.id, role: 'APPORT' }).expect(200);
      await post(
        `/admin/tenants/${who.tenantId}/payments`,
        { amount: '117000', method: 'VIREMENT', months: 12 },
        randomUUID(),
      ).expect(201);
      const commission = (await entries(p.id)).find((e) => e.kind === 'COMMISSION')!;
      await post(
        `/admin/partners/${p.id}/entries/${commission.id}/reverse`,
        { reason: 'Erreur' },
        randomUUID(),
      ).expect(400);
    });

    it('ledger pages by cursor, newest first, with balance and block status', async () => {
      const p = await newPartner({ maxBalance: '50000' });
      const who = await company();
      await assignTo(who.tenantId, { partnerId: p.id, role: 'APPORT' }).expect(200);
      // The partner collects 117 000 himself: COLLECTED +117 000, COMMISSION -11 700.
      const billing = t.app.get(BillingService);
      await system(() =>
        t.prisma.db.$transaction((tx) =>
          billing.recordPayment(
            tx,
            who.tenantId,
            { partnerId: p.id },
            { amount: '117000', method: 'ESPECES', kind: 'RENEWAL', months: 12, reference: null },
            randomUUID(),
          ),
        ),
      );
      await remit(p.id, '5000').expect(201);

      const page1 = (await get(`/admin/partners/${p.id}/ledger?limit=2`).expect(200))
        .body as PartnerLedgerPageDto;
      expect(page1.items).toHaveLength(2);
      expect(page1.nextCursor).toBe(page1.items[1]!.id);
      expect(page1.balance).toBe('100300.00');
      expect(page1.settlementBlock).toEqual({ reason: 'OVER_MAX', since: null });
      expect(page1.maxBalance).toBe('50000.00');
      const page2 = (
        await get(`/admin/partners/${p.id}/ledger?limit=2&cursor=${page1.nextCursor}`).expect(200)
      ).body as PartnerLedgerPageDto;
      expect(page2.items).toHaveLength(1);
      expect(page2.nextCursor).toBeNull();
      const kinds = [...page1.items, ...page2.items].map((e) => e.kind).sort();
      expect(kinds).toEqual(['COLLECTED', 'COMMISSION', 'REMITTED']);
      const ids = new Set([...page1.items, ...page2.items].map((e) => e.id));
      expect(ids.size).toBe(3);
      expect(page2.balance).toBe(page1.balance);

      await get(`/admin/partners/${p.id}/ledger?limit=101`).expect(400);
      await get(`/admin/partners/${p.id}/ledger?cursor=${randomUUID()}`).expect(400);
      await get(`/admin/partners/${randomUUID()}/ledger`).expect(404);
    });
  });

  describe('overview', () => {
    it('counts clients, this month figures, balance and totals', async () => {
      const p = await newPartner();
      const paying = await company('Paying');
      const trial = await company('Trial');
      await assignTo(paying.tenantId, { partnerId: p.id, role: 'APPORT' }).expect(200);
      await assignTo(trial.tenantId, { partnerId: p.id, role: 'APPORT' }).expect(200);
      const billing = t.app.get(BillingService);
      await system(() =>
        t.prisma.db.$transaction((tx) =>
          billing.recordPayment(
            tx,
            paying.tenantId,
            { partnerId: p.id },
            { amount: '117000', method: 'ESPECES', kind: 'RENEWAL', months: 12, reference: null },
            randomUUID(),
          ),
        ),
      );
      await remit(p.id, '100000').expect(201);

      const view = (await get('/admin/partners/overview').expect(200)).body as PartnerOverviewDto;
      const row = view.partners.find((r) => r.id === p.id)!;
      expect(row.clients).toEqual({ total: 2, paying: 1, trial: 1, late: 0 });
      expect(row.collectedThisMonth).toBe('117000.00');
      expect(row.commissionsThisMonth).toBe('11700.00');
      expect(row.balance).toBe('5300.00');
      expect(row.blocked).toBeNull();
      expect(JSON.stringify(row)).not.toMatch(/email|phone/);
      expect(Number(view.totals.moneyHeld)).toBeGreaterThanOrEqual(5300);
      expect(view.totals.commissionsDue).toMatch(/^\d+\.\d{2}$/);

      // A reversed remittance and a cancelled payment leave the month figures right.
      const owed = await newPartner();
      const who = await company();
      await assignTo(who.tenantId, { partnerId: owed.id, role: 'APPORT_SUPPORT' }).expect(200);
      await post(
        `/admin/tenants/${who.tenantId}/payments`,
        { amount: '117000', method: 'VIREMENT', months: 12 },
        randomUUID(),
      ).expect(201);
      const after = (await get('/admin/partners/overview').expect(200)).body as PartnerOverviewDto;
      const owedRow = after.partners.find((r) => r.id === owed.id)!;
      expect(owedRow.commissionsThisMonth).toBe('23400.00');
      expect(owedRow.collectedThisMonth).toBe('0.00');
      expect(owedRow.balance).toBe('-23400.00');
      expect(Number(after.totals.commissionsDue)).toBeGreaterThanOrEqual(23400);
      const payment = await system(() =>
        t.prisma.db.subscriptionPayment.findFirstOrThrow({ where: { tenantId: who.tenantId } }),
      );
      await post(
        `/admin/tenants/${who.tenantId}/payments/${payment.id}/cancel`,
        { reason: 'Erreur de saisie' },
        randomUUID(),
      ).expect(200);
      const cancelled = (await get('/admin/partners/overview').expect(200))
        .body as PartnerOverviewDto;
      const cancelledRow = cancelled.partners.find((r) => r.id === owed.id)!;
      expect(cancelledRow.commissionsThisMonth).toBe('0.00');
      expect(cancelledRow.balance).toBe('0.00');
    });
  });

  describe('referral on signup', () => {
    const assignedTo = (tenantId: string) =>
      system(() => t.prisma.db.partnerAssignment.findMany({ where: { tenantId, validTo: null } }));

    it('a valid code (any case) gives the company to the partner as APPORT 10 %', async () => {
      const p = await newPartner();
      const res = await registerWith(p.code.toLowerCase()).expect(201);
      const tenantId = (res.body as { user: { tenantId: string } }).user.tenantId;
      const rows = await assignedTo(tenantId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        partnerId: p.id,
        role: 'APPORT',
        createdByKind: 'SYSTEM',
      });
      expect(rows[0]!.ratePercent.toFixed(2)).toBe('10.00');
      const audit = await system(() =>
        t.prisma.db.platformAuditLog.findMany({ where: { tenantId, partnerId: p.id } }),
      );
      expect(audit.map((a) => a.action)).toEqual(['PARTNER_REFERRAL_ASSIGNED']);
    });

    it('an unknown, suspended, deleted or malformed code is ignored and signup still works', async () => {
      const suspended = await newPartner();
      await patch(`/admin/partners/${suspended.id}`, { status: 'SUSPENDED' }).expect(200);
      const deleted = await newPartner();
      await t
        .http()
        .delete(`/admin/partners/${deleted.id}`)
        .set(...bearer(admin.accessToken))
        .expect(204);
      for (const code of ['ZZZZZZ', suspended.code, deleted.code, '  ', "'; DROP TABLE x;--"]) {
        const res = await registerWith(code).expect(201);
        const tenantId = (res.body as { user: { tenantId: string } }).user.tenantId;
        expect(await assignedTo(tenantId)).toHaveLength(0);
      }
      const none = await registerWith().expect(201);
      expect(
        await assignedTo((none.body as { user: { tenantId: string } }).user.tenantId),
      ).toHaveLength(0);
    });
  });
});
