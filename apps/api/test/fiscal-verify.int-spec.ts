import { generateKeyPairSync } from 'node:crypto';
import argon2 from 'argon2';
import {
  Activity,
  type AuthResponse,
  ErrorCode,
  type FiscalClosingsPageDto,
  type FiscalOpenDaysDto,
  type FiscalStatusDto,
  type FiscalVerifyResultDto,
} from '@erp/shared';
import { tenantContext } from '../src/common/tenant-context';
import { FiscalClosingService } from '../src/fiscal/fiscal-closing.service';
import { closingHash } from '../src/fiscal/fiscal-closing-content';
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
 * Phase 45, F3: `GET /fiscal/verify`, status, closings and open days, on chains the owner
 * fixture tampers with (the triggers are off for that one statement, test database only).
 */
describe('fiscal verify (phase 45 F3)', () => {
  const clock = new SetClock();
  let t: TestApp;
  let closing: FiscalClosingService;
  let verify: FiscalVerifyService;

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
  const run = (who: RegisteredTenant) =>
    tenantContext.run({ tenantId: who.tenantId }, () => verify.verify());

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    closing = t.app.get(FiscalClosingService);
    verify = t.app.get(FiscalVerifyService);
  });
  afterAll(async () => {
    clock.set(null);
    await closeOwnerFixturePool();
    await t.close();
  });

  it('an untouched company is ok, with its chains, closings and signatures counted', async () => {
    const { who } = await closedTenant('Vérif propre', '2026-07-07');
    const res = (await http(who, '/fiscal/verify').expect(200)).body as FiscalVerifyResultDto;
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
      const res = (await http(who, '/fiscal/verify').expect(200)).body as FiscalVerifyResultDto;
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
      const res = (await http(who, '/fiscal/verify').expect(200)).body as FiscalVerifyResultDto;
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
      expect(
        ((await http(a.who, '/fiscal/verify').expect(200)).body as FiscalVerifyResultDto).ok,
      ).toBe(false);
      const resB = (await http(b.who, '/fiscal/verify').expect(200)).body as FiscalVerifyResultDto;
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
    });

    it('one verification at a time per company: the second answers FISCAL_VERIFY_BUSY', async () => {
      const { who } = await closedTenant('Vérif une à la fois', '2026-07-07');
      const other = await closedTenant('Vérif autre société', '2026-07-07');
      const first = run(who);
      await expect(run(who)).rejects.toMatchObject({ code: ErrorCode.FISCAL_VERIFY_BUSY });
      // Another company is not held up by it.
      expect((await run(other.who)).ok).toBe(true);
      expect((await first).ok).toBe(true);
      // And the next one runs once it is done.
      expect((await run(who)).ok).toBe(true);
    });
  });
});
