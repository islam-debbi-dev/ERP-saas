import { generateKeyPairSync } from 'node:crypto';
import argon2 from 'argon2';
import {
  Activity,
  ErrorCode,
  type AuthResponse,
  type FiscalClosingsPageDto,
  type FiscalOpenDaysDto,
  type FiscalStatusDto,
  type FiscalVerifyResultDto,
  type FiscalVerifyStateDto,
} from '@erp/shared';
import { tenantContext } from '../src/common/tenant-context';
import { FiscalClosingService } from '../src/fiscal/fiscal-closing.service';
import { closingHash } from '../src/fiscal/fiscal-closing-content';
import { FiscalVerifyJob } from '../src/fiscal/fiscal-verify.job';
import { FiscalVerifyService } from '../src/fiscal/fiscal-verify.service';
import { parseSigningKey, signHash } from '../src/fiscal/fiscal-signing';
import {
  asTenant,
  bearer,
  createTestApp,
  registerTenant,
  type RegisteredTenant,
  type TestApp,
  uniqueEmail,
  withoutGeoCheck,
} from './helpers';
import { closeOwnerFixturePool, ownerTamper } from './owner-fixture';
import { FiscalKit, SetClock } from './fiscal-kit';

const KEY = generateKeyPairSync('ed25519')
  .privateKey.export({ type: 'pkcs8', format: 'der' })
  .toString('base64');
process.env['FISCAL_SIGNING_KEY'] = KEY;

const at = (day: string, time = '10:00:00') => `${day}T${time}+01:00`;

/**
 * Phase 45, F3: `POST` and `GET /fiscal/verify` (background run, stored result), status, closings and open days, on chains the owner
 * fixture tampers with (the triggers are off for that one statement, test database only).
 */
describe('fiscal verify (phase 45 F3)', () => {
  const clock = new SetClock();
  let t: TestApp;
  let closing: FiscalClosingService;
  let verify: FiscalVerifyService;
  let job: FiscalVerifyJob;

  async function company(name: string): Promise<{ who: RegisteredTenant; kit: FiscalKit }> {
    const who = await registerTenant(t, name, { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, who);
    return { who, kit: await FiscalKit.of(t, who, clock) };
  }

  /** Two BL, a payment and a cancel on `day`, closed on the 4th day after. */
  async function closedTenant(name: string, day: string) {
    const c0 = await company(name);
    clock.set(at(day));
    const p = await c0.kit.product();
    const c = await c0.kit.client();
    const bl1 = await c0.kit.bl(p, c, { paidAmount: '200', paymentMode: 'ESPECES' });
    const bl2 = await c0.kit.bl(p, c);
    await c0.kit.cancel(bl2);
    clock.set(at('2026-07-20'));
    await closing.closeAllDue(c0.who.tenantId);
    return { ...c0, bl1, bl2, product: p, client: c };
  }

  const http = (who: RegisteredTenant, url: string) =>
    t
      .http()
      .get(url)
      .set(...bearer(who.auth.accessToken));
  const post = (who: RegisteredTenant) =>
    t
      .http()
      .post('/fiscal/verify')
      .set(...bearer(who.auth.accessToken));
  /** Starts a run over HTTP, waits for it and returns the stored result in full. */
  async function verifyOver(who: RegisteredTenant): Promise<FiscalVerifyResultDto> {
    await post(who).expect(200);
    await job.whenIdle(who.tenantId);
    const state = (await http(who, '/fiscal/verify').expect(200)).body as FiscalVerifyStateDto;
    return state.last!.result!;
  }
  const run = (who: RegisteredTenant) =>
    tenantContext.run({ tenantId: who.tenantId }, () => verify.verify());

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    closing = t.app.get(FiscalClosingService);
    verify = t.app.get(FiscalVerifyService);
    job = t.app.get(FiscalVerifyJob);
  });
  afterAll(async () => {
    clock.set(null);
    await closeOwnerFixturePool();
    await t.close();
  });

  it('an untouched company is ok, with its chains, closings and signatures counted', async () => {
    const { who } = await closedTenant('Vérif propre', '2026-07-07');
    const res = await verifyOver(who);
    expect(res.ok).toBe(true);
    expect(res.breaks).toEqual([]);
    expect(res.firstBreak).toBeNull();
    expect(res.chains.map((c) => [c.chain, c.count, c.ok])).toEqual([
      ['ANN-2026', 1, true],
      ['BL-2026', 2, true],
      ['VER-2026', 1, true],
    ]);
    expect(res.closings.count).toBeGreaterThanOrEqual(1);
    expect(res.closings.unsigned).toBe(0);
    expect(res.closings.last?.seq).toBe(res.closings.lastSeq);
    expect(res.documents).toEqual({ withoutLine: 0, hashMismatches: 0, fieldMismatches: 0 });
  });

  it('status, closings and open days', async () => {
    const { who, kit } = await closedTenant('Vérif lecture', '2026-07-07');
    const key = parseSigningKey(KEY);
    const status = (await http(who, '/fiscal/status').expect(200)).body as FiscalStatusDto;
    expect(status.signingEnabled).toBe(true);
    expect(status.currentKey).toEqual({
      keyId: key.keyId,
      publicKey: key.publicKey,
      current: true,
    });
    expect(status.knownKeys.map((k) => k.keyId)).toEqual([key.keyId]);
    expect(status.closingsCount).toBeGreaterThan(0);
    expect(status.lastClosing?.signingKeyId).toBe(key.keyId);
    expect(status.chains.find((c) => c.chain === 'BL-2026')).toMatchObject({
      count: 2,
      lastSeq: 2,
    });

    const days = (
      await http(who, '/fiscal/closings?period=DAY&from=2026-07-07&to=2026-07-09').expect(200)
    ).body as FiscalClosingsPageDto;
    expect(days.items.map((c) => c.periodStart)).toEqual([
      '2026-07-09',
      '2026-07-08',
      '2026-07-07',
    ]);
    expect(days.items[2]?.totals['BL']?.count).toBe(2);
    expect(days.nextCursor).toBeNull();
    const page1 = (await http(who, '/fiscal/closings?period=DAY&limit=2').expect(200))
      .body as FiscalClosingsPageDto;
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).toBe(page1.items[1]!.periodStart);
    const page2 = (
      await http(who, `/fiscal/closings?period=DAY&limit=2&cursor=${page1.nextCursor}`).expect(200)
    ).body as FiscalClosingsPageDto;
    expect(page2.items[0]!.periodStart < page1.items[1]!.periodStart).toBe(true);
    await http(who, '/fiscal/closings?limit=101').expect(400);
    await http(who, '/fiscal/closings?period=WEEK').expect(400);

    // A document of a day not closed yet shows in the open days, with its due time.
    clock.set(at('2026-07-20'));
    await kit.bl(await kit.product(), await kit.client());
    const open = (await http(who, '/fiscal/open-days').expect(200)).body as FiscalOpenDaysDto;
    const today = open.items.find((d) => d.day === '2026-07-20')!;
    expect(today.lineCount).toBe(1);
    expect(today.dueAt).toBe('2026-07-21T23:10:00.000Z');
    expect(Number(today.netTtc)).toBeGreaterThan(0);
    expect(open.items.some((d) => d.day === '2026-07-07')).toBe(false);
  });

  describe('tampering', () => {
    it('a changed totalTtc in the journal: that chain and seq, expected against stored', async () => {
      const { who, bl1 } = await closedTenant('Vérif falsifiée', '2026-07-07');
      const before = await asTenant(who.tenantId, () =>
        t.prisma.db.fiscalJournal.findFirstOrThrow({ where: { refId: bl1.id } }),
      );
      await ownerTamper`UPDATE fiscal_journal SET "totalTtc" = 1.00 WHERE id = ${before.id}::uuid`;
      const res = await verifyOver(who);
      expect(res.ok).toBe(false);
      expect(res.firstBreak).toMatchObject({
        type: 'CHAIN_HASH',
        chain: 'BL-2026',
        seq: before.seq,
        ref: bl1.number,
        stored: before.hash,
      });
      expect(res.firstBreak?.expected).toMatch(/^[0-9a-f]{64}$/);
      expect(res.firstBreak?.expected).not.toBe(before.hash);
      expect(res.chains.find((c) => c.chain === 'BL-2026')?.ok).toBe(false);
      expect(res.chains.find((c) => c.chain === 'VER-2026')?.ok).toBe(true);
      // The sale itself no longer matches its line either.
      expect(res.breaks.some((b) => b.type === 'DOCUMENT_FIELDS' && b.ref === bl1.number)).toBe(
        true,
      );
    });

    it('a missing line in the middle of a chain is a gap', async () => {
      const { who, bl1 } = await closedTenant('Vérif trou', '2026-07-07');
      await ownerTamper`DELETE FROM fiscal_journal WHERE "refId" = ${bl1.id}::uuid`;
      const res = await run(who);
      expect(res.ok).toBe(false);
      expect(res.breaks.find((b) => b.chain === 'BL-2026')).toMatchObject({
        type: 'CHAIN_GAP',
        seq: 2,
        expected: '1',
        stored: '2',
      });
      expect(
        res.breaks.some((b) => b.type === 'DOCUMENT_WITHOUT_LINE' && b.ref === bl1.number),
      ).toBe(true);
      expect(res.documents.withoutLine).toBe(1);
    });

    it('a document hash that is not the hash of its line', async () => {
      const { who, bl1 } = await closedTenant('Vérif empreinte', '2026-07-07');
      const bad = 'f'.repeat(64);
      await ownerTamper`UPDATE sales SET "fiscalHash" = ${bad} WHERE id = ${bl1.id}::uuid`;
      const res = await run(who);
      expect(res.ok).toBe(false);
      expect(res.firstBreak).toMatchObject({ type: 'DOCUMENT_HASH', ref: bl1.number, stored: bad });
      expect(res.documents.hashMismatches).toBe(1);
    });

    it('a changed closing: its hash breaks, and its own content against the journal', async () => {
      const { who } = await closedTenant('Vérif clôture', '2026-07-07');
      const last = await asTenant(who.tenantId, () =>
        t.prisma.db.fiscalClosing.findFirstOrThrow({ orderBy: { seq: 'desc' } }),
      );
      const totals = JSON.stringify({
        ...(last.totals as object),
        BL: { count: 9, ht: '1.00', tva: '0.00', ttc: '1.00', timbre: '0.00' },
      });
      await ownerTamper`UPDATE fiscal_closings SET totals = ${totals}::jsonb WHERE id = ${last.id}::uuid`;
      const res = await verifyOver(who);
      expect(res.ok).toBe(false);
      expect(res.closings.ok).toBe(false);
      expect(res.firstBreak).toMatchObject({
        type: 'CLOSING_HASH',
        chain: 'CLOSINGS',
        seq: last.seq,
        stored: last.hash,
      });
    });

    it('closing totals that differ from the journal, hash and signature redone by the attacker', async () => {
      const { who } = await closedTenant('Vérif totaux', '2026-07-07');
      const last = await asTenant(who.tenantId, () =>
        t.prisma.db.fiscalClosing.findFirstOrThrow({ orderBy: { seq: 'desc' } }),
      );
      const forged = {
        ...(last.totals as Record<string, unknown>),
        BL: { count: 9, ht: '1.00', tva: '0.00', ttc: '1.00', timbre: '0.00' },
      };
      const hash = closingHash(last.prevHash, {
        tenantId: who.tenantId,
        seq: last.seq,
        period: last.period,
        periodStart: last.periodStart,
        periodEnd: last.periodEnd,
        createdAt: last.createdAt,
        content: {
          totals: forged,
          cancellationsTotal: last.cancellationsTotal,
          returnsTotal: last.returnsTotal,
          paymentsByMode: last.paymentsByMode,
          lastSeq: last.lastSeq,
          grandTotal: last.grandTotal,
        } as never,
      });
      const signature = signHash(parseSigningKey(KEY), hash);
      await ownerTamper`UPDATE fiscal_closings SET totals = ${JSON.stringify(forged)}::jsonb, hash = ${hash}, signature = ${signature} WHERE id = ${last.id}::uuid`;
      const res = await run(who);
      expect(res.ok).toBe(false);
      expect(res.firstBreak).toMatchObject({
        type: 'CLOSING_TOTALS',
        chain: 'CLOSINGS',
        seq: last.seq,
      });
    });

    it('a signature that is not the signature of the hash, and one from an unknown key', async () => {
      const { who } = await closedTenant('Vérif signature', '2026-07-07');
      const rows = await asTenant(who.tenantId, () =>
        t.prisma.db.fiscalClosing.findMany({ orderBy: { seq: 'asc' } }),
      );
      const other = parseSigningKey(
        generateKeyPairSync('ed25519')
          .privateKey.export({ type: 'pkcs8', format: 'der' })
          .toString('base64'),
      );
      const [a, b] = [rows[0]!, rows[1]!];
      await ownerTamper`UPDATE fiscal_closings SET signature = ${signHash(other, a.hash)} WHERE id = ${a.id}::uuid`;
      await ownerTamper`UPDATE fiscal_closings SET "signingKeyId" = ${other.keyId} WHERE id = ${b.id}::uuid`;
      const res = await run(who);
      expect(res.ok).toBe(false);
      expect(res.breaks.find((x) => x.type === 'SIGNATURE_INVALID')).toMatchObject({
        chain: 'CLOSINGS',
        seq: a.seq,
      });
      expect(res.breaks.find((x) => x.type === 'SIGNATURE_UNKNOWN_KEY')).toMatchObject({
        seq: b.seq,
        stored: other.keyId,
      });
    });
  });

  describe('who can ask, and whose data it is', () => {
    it('company B verifies clean while company A is tampered, and never sees A', async () => {
      const a = await closedTenant('Vérif A', '2026-07-07');
      const b = await closedTenant('Vérif B', '2026-07-07');
      await ownerTamper`UPDATE fiscal_journal SET "totalTtc" = 2.00 WHERE "refId" = ${a.bl1.id}::uuid`;
      expect((await verifyOver(a.who)).ok).toBe(false);
      const resB = await verifyOver(b.who);
      expect(resB.ok).toBe(true);
      expect(resB.chains.find((c) => c.chain === 'BL-2026')?.count).toBe(2);
      const closingsB = (await http(b.who, '/fiscal/closings?limit=100').expect(200))
        .body as FiscalClosingsPageDto;
      const idsA = await asTenant(a.who.tenantId, () => t.prisma.db.fiscalClosing.findMany());
      expect(closingsB.items.some((c) => idsA.some((x) => x.id === c.id))).toBe(false);
      // A `tenantId` in a query is overridden by the token's: B reads only its own lines.
      const seen = await asTenant(b.who.tenantId, () =>
        t.prisma.db.fiscalJournal.findMany({ where: { tenantId: a.who.tenantId } }),
      );
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.every((l) => l.tenantId === b.who.tenantId)).toBe(true);
    });

    it('a seller gets 403, a manager 200, no token 401', async () => {
      const { who } = await closedTenant('Vérif droits', '2026-07-07');
      const login = async (role: 'SELLER' | 'MANAGER') => {
        const email = uniqueEmail(role.toLowerCase());
        await asTenant(who.tenantId, async () =>
          t.prisma.db.user.create({
            data: {
              tenantId: who.tenantId,
              email,
              passwordHash: await argon2.hash('Password123!'),
              fullName: role,
              role,
            },
          }),
        );
        const res = await t
          .http()
          .post('/auth/login')
          .send({ email, password: 'Password123!' })
          .expect(200);
        return (res.body as AuthResponse).accessToken;
      };
      const seller = await login('SELLER');
      const manager = await login('MANAGER');
      for (const url of [
        '/fiscal/verify',
        '/fiscal/status',
        '/fiscal/closings',
        '/fiscal/open-days',
      ]) {
        await t
          .http()
          .get(url)
          .set(...bearer(seller))
          .expect(403);
        await t
          .http()
          .get(url)
          .set(...bearer(manager))
          .expect(200);
        await t.http().get(url).expect(401);
      }
      await t
        .http()
        .post('/fiscal/verify')
        .set(...bearer(seller))
        .expect(403);
      await t
        .http()
        .post('/fiscal/verify')
        .set(...bearer(manager))
        .expect(200);
      await job.whenIdle(who.tenantId);
    });

    it('verify is a pure recomputation: two at once both finish with the same answer', async () => {
      const { who } = await closedTenant('Vérif deux à la fois', '2026-07-07');
      const [a, b] = await Promise.all([run(who), run(who)]);
      expect(a.ok).toBe(true);
      expect({ ...b, checkedAt: '' }).toEqual({ ...a, checkedAt: '' });
    });
  });
  describe('background job (phase 45 F3 fixes)', () => {
    it('stores the result: the page gets it back on load, with who and the counts', async () => {
      const { who } = await closedTenant('Vérif stockée', '2026-07-07');
      const empty = (await http(who, '/fiscal/verify').expect(200)).body as FiscalVerifyStateDto;
      expect(empty).toEqual({ running: null, last: null });

      const started = (await post(who).expect(200)).body as FiscalVerifyStateDto;
      expect(started.running).not.toBeNull();
      await job.whenIdle(who.tenantId);

      const state = (await http(who, '/fiscal/verify').expect(200)).body as FiscalVerifyStateDto;
      expect(state.running).toBeNull();
      expect(state.last).toMatchObject({
        status: 'OK',
        chains: 3,
        lines: 4,
        closings: state.last?.result?.closings.count,
        firstBreak: null,
        errorCode: null,
      });
      expect(state.last?.startedBy?.id).toBe(
        (await asTenant(who.tenantId, () => t.prisma.db.user.findFirstOrThrow())).id,
      );
      expect(state.last?.startedBy?.name).toBeTruthy();
      expect(state.last?.closings).toBeGreaterThan(0);
      expect(state.last?.durationMs).toBeGreaterThanOrEqual(0);
      expect(state.last?.result?.ok).toBe(true);
      const rows = await asTenant(who.tenantId, () => t.prisma.db.fiscalVerifyRun.findMany());
      expect(rows).toHaveLength(1);
      // The next page load still has it, a second run adds a row and becomes the last.
      await post(who).expect(200);
      await job.whenIdle(who.tenantId);
      expect(await asTenant(who.tenantId, () => t.prisma.db.fiscalVerifyRun.count())).toBe(2);
    });

    it('a second start while one runs returns the running job (200, no 429) and one run is stored', async () => {
      const { who } = await closedTenant('Vérif en cours', '2026-07-07');
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const real = verify.verify.bind(verify);
      const spy = jest.spyOn(verify, 'verify').mockImplementation(async () => {
        await gate;
        return real();
      });
      try {
        const first = (await post(who).expect(200)).body as FiscalVerifyStateDto;
        const second = (await post(who).expect(200)).body as FiscalVerifyStateDto;
        expect(first.running).not.toBeNull();
        expect(second.running?.startedAt).toBe(first.running?.startedAt);
        const poll = (await http(who, '/fiscal/verify').expect(200)).body as FiscalVerifyStateDto;
        expect(poll.running).not.toBeNull();
        expect(poll.last).toBeNull();
        release();
        await job.whenIdle(who.tenantId);
        expect(spy).toHaveBeenCalledTimes(1);
      } finally {
        release();
        spy.mockRestore();
      }
      const done = (await http(who, '/fiscal/verify').expect(200)).body as FiscalVerifyStateDto;
      expect(done.running).toBeNull();
      expect(done.last?.status).toBe('OK');
      expect(await asTenant(who.tenantId, () => t.prisma.db.fiscalVerifyRun.count())).toBe(1);
    });

    it('another company is not held up by a run in progress', async () => {
      const a = await closedTenant('Vérif A bloquée', '2026-07-07');
      const b = await closedTenant('Vérif B libre', '2026-07-07');
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const real = verify.verify.bind(verify);
      const spy = jest.spyOn(verify, 'verify').mockImplementation(async () => {
        if (tenantContext.requireTenantId() === a.who.tenantId) await gate;
        return real();
      });
      try {
        await post(a.who).expect(200);
        expect((await verifyOver(b.who)).ok).toBe(true);
        const stateA = (await http(a.who, '/fiscal/verify').expect(200))
          .body as FiscalVerifyStateDto;
        expect(stateA.running).not.toBeNull();
      } finally {
        release();
        await job.whenIdle(a.who.tenantId);
        spy.mockRestore();
      }
    });

    it('a tampered line is still found, and the stored run is BROKEN with the first break', async () => {
      const { who, bl1 } = await closedTenant('Vérif falsifiée stockée', '2026-07-07');
      await ownerTamper`UPDATE fiscal_journal SET "totalTtc" = 3.00 WHERE "refId" = ${bl1.id}::uuid`;
      await post(who).expect(200);
      await job.whenIdle(who.tenantId);
      const last = ((await http(who, '/fiscal/verify').expect(200)).body as FiscalVerifyStateDto)
        .last;
      expect(last?.status).toBe('BROKEN');
      expect(last?.firstBreak).toMatchObject({
        type: 'CHAIN_HASH',
        chain: 'BL-2026',
        ref: bl1.number,
      });
      expect(last?.result?.ok).toBe(false);
      const row = await asTenant(who.tenantId, () =>
        t.prisma.db.fiscalVerifyRun.findFirstOrThrow(),
      );
      expect(row.status).toBe('BROKEN');
      expect(row.firstBreak).toMatchObject({ type: 'CHAIN_HASH', ref: bl1.number });
    });

    it('an exception stores a FAILED run with its code and the API carries on', async () => {
      const { who } = await closedTenant('Vérif en échec', '2026-07-07');
      const spy = jest.spyOn(verify, 'verify').mockRejectedValueOnce(new Error('boom'));
      await post(who).expect(200);
      await job.whenIdle(who.tenantId);
      const state = (await http(who, '/fiscal/verify').expect(200)).body as FiscalVerifyStateDto;
      expect(state.running).toBeNull();
      expect(state.last).toMatchObject({
        status: 'FAILED',
        errorCode: ErrorCode.FISCAL_VERIFY_FAILED,
        result: null,
        firstBreak: null,
      });
      spy.mockRestore();
      // The next start works.
      expect((await verifyOver(who)).ok).toBe(true);
    });

    it('another company never sees the stored result, and a call without a token is refused', async () => {
      const a = await closedTenant('Vérif droits', '2026-07-07');
      const b = await closedTenant('Vérif voisine', '2026-07-07');
      await verifyOver(a.who);
      const other = (await http(b.who, '/fiscal/verify').expect(200)).body as FiscalVerifyStateDto;
      expect(other.last).toBeNull();
      await t.http().post('/fiscal/verify').expect(401);
    });
  });
});
