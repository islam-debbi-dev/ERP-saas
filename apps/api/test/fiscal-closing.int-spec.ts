import { generateKeyPairSync } from 'node:crypto';
import { addDays, Activity, type FiscalClosingContent } from '@erp/shared';
import { FiscalClosingJob } from '../src/fiscal/fiscal-closing.job';
import { closingDueAt, FiscalClosingService } from '../src/fiscal/fiscal-closing.service';
import { closingHash } from '../src/fiscal/fiscal-closing-content';
import {
  FiscalSigningService,
  keyIdOf,
  parseSigningKey,
  verifyHash,
} from '../src/fiscal/fiscal-signing';
import { GENESIS_HASH } from '../src/documents/fiscal-canonical';
import { loadConfig } from '../src/config/app-config';
import {
  asTenant,
  createTestApp,
  registerTenant,
  type RegisteredTenant,
  type TestApp,
  withoutGeoCheck,
} from './helpers';
import { closeOwnerFixturePool, ownerTamper, withOwnerFixture } from './owner-fixture';
import { FiscalKit, SetClock } from './fiscal-kit';

const newKey = () =>
  generateKeyPairSync('ed25519')
    .privateKey.export({ type: 'pkcs8', format: 'der' })
    .toString('base64');
const KEY = newKey();
process.env['FISCAL_SIGNING_KEY'] = KEY;

const at = (day: string, time = '10:00:00') => `${day}T${time}+01:00`;

/**
 * Phase 45, F3: the closings of the fiscal journal (real test database, a clock set by hand).
 */
describe('fiscal closings (phase 45 F3)', () => {
  const clock = new SetClock();
  let t: TestApp;
  let closing: FiscalClosingService;
  let job: FiscalClosingJob;
  const signingKey = parseSigningKey(KEY);

  /** A fresh company: closings are per tenant, so each scenario has its own. */
  async function company(name: string): Promise<{ who: RegisteredTenant; kit: FiscalKit }> {
    const who = await registerTenant(t, name, { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, who);
    return { who, kit: await FiscalKit.of(t, who, clock) };
  }

  const closeNow = async (who: RegisteredTenant, when: string): Promise<number> => {
    clock.set(when);
    return (await closing.closeAllDue(who.tenantId)).closed;
  };
  const closingsOf = (who: RegisteredTenant) =>
    asTenant(who.tenantId, () => t.prisma.db.fiscalClosing.findMany({ orderBy: { seq: 'asc' } }));
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const row = async (who: RegisteredTenant, period: 'DAY' | 'MONTH' | 'YEAR', start: string) =>
    (await closingsOf(who)).find((c) => c.period === period && iso(c.periodStart) === start);
  const content = (c: { totals: unknown } & Record<string, unknown>) =>
    c as unknown as FiscalClosingContent;

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    closing = t.app.get(FiscalClosingService);
    job = t.app.get(FiscalClosingJob);
  });
  afterAll(async () => {
    clock.set(null);
    await closeOwnerFixturePool();
    await t.close();
  });

  it('the due time is two days after the day at 00:10 Algiers', () => {
    expect(closingDueAt('2026-11-30').toISOString()).toBe('2026-12-01T23:10:00.000Z');
    expect(closingDueAt('2026-12-31').toISOString()).toBe('2027-01-01T23:10:00.000Z');
  });

  describe('a day with every kind of document', () => {
    const D = '2026-11-30';
    let who: RegisteredTenant;

    it('totals equal the SQL truth, the grand total leaves the facture from BLs out', async () => {
      const c0 = await company('Clôture jour');
      who = c0.who;
      const kit = c0.kit;
      clock.set(at(D));
      const p = await kit.product();
      const c = await kit.client();
      const bl = await kit.bl(p, c, { paidAmount: '500', paymentMode: 'ESPECES' }, '2');
      const bl2 = await kit.bl(p, c);
      const bl3 = await kit.bl(p, c);
      const fac = await kit.facture(p, c, '2');
      const grouped = await kit.invoiceFromBls([bl2.id, bl3.id]);
      const grouped2 = await kit.invoiceFromBls([(await kit.bl(p, c)).id]);
      await kit.cancel(grouped2); // a cancelled facture from BLs: its ANN is left out too
      const toCancel = await kit.bl(p, c, { paidAmount: '100', paymentMode: 'ESPECES' });
      await kit.cancel(toCancel);
      await kit.avoir(bl);
      await kit.pay(c, '300', 'VIREMENT');
      const stray = await kit.pay(c, '50');
      await kit.cancelPayment(stray);
      const cheque = await kit.cheque(c, '700');
      await kit.bounce(cheque);
      expect(fac.number).toMatch(/^FAC-/);
      expect(grouped.number).toMatch(/^FAC-/);

      expect(await closeNow(who, '2026-12-01T23:09:00Z')).toBe(0);
      expect(await closeNow(who, '2026-12-01T23:10:00Z')).toBeGreaterThanOrEqual(1);
      const day = await row(who, 'DAY', D);
      if (!day) throw new Error('the day was not closed');
      expect(day.seq).toBe(1);
      expect(day.prevHash).toBe(GENESIS_HASH);
      const k = content(day);

      const sql = await withOwnerFixture(async (db) => {
        const q = async <R extends Record<string, string | number>>(text: string): Promise<R[]> =>
          (await db.query<R>(text, [who.tenantId])).rows;
        const sales = await q<{
          doc: string;
          n: number;
          ht: string;
          tva: string;
          ttc: string;
          timbre: string;
        }>(`
          SELECT CASE WHEN s.type = 'FACTURE' THEN 'FAC' ELSE 'BL' END AS doc,
                 count(*)::int AS n, sum(s."totalHt")::text AS ht, sum(s."totalTva")::text AS tva,
                 sum(s."totalTtc")::text AS ttc, sum(s.timbre)::text AS timbre
          FROM sales s WHERE s."tenantId" = $1 AND s.status IN ('VALIDATED', 'CANCELLED') AND s.number IS NOT NULL
          GROUP BY 1`);
        const grand = await q<{ net: string }>(`
          SELECT sum(CASE WHEN s.status = 'CANCELLED' THEN 0 ELSE s."totalTtc" END)::text AS net
          FROM sales s WHERE s."tenantId" = $1 AND s.number IS NOT NULL
            AND s.status IN ('VALIDATED', 'CANCELLED')
            AND NOT EXISTS (SELECT 1 FROM audit_logs a WHERE a."tenantId" = s."tenantId"
              AND a.action = 'INVOICE_CREATED_FROM_BLS' AND a."entityId" = s.id::text)`);
        const cancels = await q<{ n: number; ttc: string; amount: string }>(`
          SELECT count(*)::int AS n, coalesce(sum("totalTtc"), 0)::text AS ttc, coalesce(sum(amount), 0)::text AS amount
          FROM cancellations WHERE "tenantId" = $1`);
        const returns = await q<{ n: number; ttc: string }>(`
          SELECT count(*)::int AS n, coalesce(sum("totalTtc"), 0)::text AS ttc FROM sale_returns WHERE "tenantId" = $1`);
        const modes = await q<{ mode: string; total: string }>(`
          SELECT mode::text AS mode, (sum(amount) - coalesce(sum(CASE WHEN status = 'BOUNCED' THEN amount END), 0))::text AS total
          FROM payments WHERE "tenantId" = $1 GROUP BY 1`);
        return { sales, grand: grand[0]!, cancels: cancels[0]!, returns: returns[0]!, modes };
      });
      const bySales = Object.fromEntries(sql.sales.map((r) => [r.doc, r])) as Record<
        string,
        (typeof sql.sales)[number]
      >;
      expect(k.totals['BL']).toEqual({
        count: bySales['BL']!.n,
        ht: Number(bySales['BL']!.ht).toFixed(2),
        tva: Number(bySales['BL']!.tva).toFixed(2),
        ttc: Number(bySales['BL']!.ttc).toFixed(2),
        timbre: Number(bySales['BL']!.timbre).toFixed(2),
      });
      expect(k.totals['FAC']).toMatchObject({
        count: bySales['FAC']!.n,
        ttc: Number(bySales['FAC']!.ttc).toFixed(2),
      });
      expect(k.cancellationsTotal.count).toBe(sql.cancels.n);
      expect(k.cancellationsTotal.amount).toBe(Number(sql.cancels.amount).toFixed(2));
      expect(k.cancellationsTotal.ttc).toBe(Number(sql.cancels.ttc).toFixed(2));
      expect(k.returnsTotal).toMatchObject({
        count: sql.returns.n,
        ttc: Number(sql.returns.ttc).toFixed(2),
      });
      // The bounced cheque nets to zero; a cancelled versement stays in its mode (its ANN is in cancellationsTotal).
      for (const m of sql.modes) {
        expect(k.paymentsByMode[m.mode]).toBe(Number(m.total).toFixed(2));
      }
      // Grand total: sales not grouped minus the cancelled ones minus returns; the facture
      // from BLs and its ANN are out (its BLs are already in).
      const net = Number(sql.grand.net) - Number(sql.returns.ttc);
      expect(Number(k.grandTotal.ttc)).toBeCloseTo(net, 2);
      expect(Number(k.totals['FAC']!.ttc)).toBeGreaterThan(Number(fac.totalTtc));
      expect(k.lastSeq[`BL-2026`]).toBeGreaterThan(0);
    });

    it('the closing chain: own seq, prevHash and a valid signature', async () => {
      const day = (await row(who, 'DAY', D))!;
      expect(day.hash).toBe(
        closingHash(day.prevHash, {
          tenantId: who.tenantId,
          seq: day.seq,
          period: day.period,
          periodStart: day.periodStart,
          periodEnd: day.periodEnd,
          createdAt: day.createdAt,
          content: content(day as never),
        }),
      );
      expect(day.signingKeyId).toBe(signingKey.keyId);
      expect(day.signature).toBeTruthy();
      expect(verifyHash(signingKey.publicKey, day.hash, day.signature!)).toBe(true);
      // Anything else than the hash does not verify.
      expect(verifyHash(signingKey.publicKey, `${day.hash.slice(1)}0`, day.signature!)).toBe(false);
    });

    it('a second run, and two at once, write no second row for a period', async () => {
      const before = (await closingsOf(who)).length;
      expect(await closeNow(who, '2026-12-01T23:10:00Z')).toBe(0);
      await Promise.all([closing.closeAllDue(who.tenantId), closing.closeAllDue(who.tenantId)]);
      const rows = await closingsOf(who);
      expect(rows.length).toBe(before);
      const keys = rows.map((r) => `${r.period}|${iso(r.periodStart)}`);
      expect(new Set(keys).size).toBe(keys.length);
      expect(rows.map((r) => r.seq)).toEqual(rows.map((_, i) => i + 1));
      // The job's own entry point goes through the same code (one tenant here).
      expect(await job.closeDue(who.tenantId)).toBe(0);
    });
  });

  describe('timing, order and gaps', () => {
    it('nothing before D+2 00:10; D closes then; a missing day closes before a later one', async () => {
      const { who, kit } = await company('Clôture ordre');
      const D = '2026-10-05';
      clock.set(at(D));
      const p = await kit.product();
      const c = await kit.client();
      await kit.bl(p, c);
      clock.set(at('2026-10-08'));
      await kit.bl(p, c);

      expect(await closeNow(who, `${D}T23:00:00Z`)).toBe(0); // D 00:00 Algiers + 23h = D+1 00:00
      expect(await closeNow(who, '2026-10-06T22:59:00Z')).toBe(0); // D+1 23:59 Algiers
      expect(await closeNow(who, '2026-10-06T23:09:00Z')).toBe(0); // D+2 00:09
      expect(await closeNow(who, '2026-10-06T23:10:00Z')).toBe(1); // D+2 00:10
      expect((await closingsOf(who)).map((r) => iso(r.periodStart))).toEqual([D]);

      // Later: the empty days 06 and 07 close before the 08th, in order, with contiguous seq.
      expect(await closeNow(who, '2026-10-10T23:10:00Z')).toBe(4);
      const days = (await closingsOf(who)).filter((r) => r.period === 'DAY');
      expect(days.map((r) => iso(r.periodStart))).toEqual(
        ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09'].slice(
          0,
          days.length,
        ),
      );
      expect(days.map((r) => r.seq)).toEqual(days.map((_, i) => i + 1));
      const empty = content(days[1] as never);
      expect(empty.totals['BL']!.count).toBe(0);
      expect(empty.grandTotal.ttc).toBe(content(days[0] as never).grandTotal.ttc);
      // Chain: every prevHash is the hash of the closing before.
      days.forEach((r, i) => {
        expect(r.prevHash).toBe(i === 0 ? GENESIS_HASH : days[i - 1]!.hash);
      });
    });

    it('a sale backdated to yesterday lands in that day, which closes at D+1 00:10', async () => {
      const { who, kit } = await company('Clôture antidatée');
      clock.set(at('2026-09-10'));
      const p = await kit.product();
      const c = await kit.client();
      await kit.bl(p, c, { documentDate: '2026-09-09', backdateReason: 'oubli de saisie' });
      await kit.bl(p, c);

      expect(await closeNow(who, '2026-09-10T22:59:00Z')).toBe(0);
      expect(await closeNow(who, '2026-09-10T23:10:00Z')).toBe(1);
      const d9 = (await row(who, 'DAY', '2026-09-09'))!;
      expect(content(d9 as never).totals['BL']!.count).toBe(1);
      expect(await row(who, 'DAY', '2026-09-10')).toBeUndefined();
      expect(await closeNow(who, '2026-09-11T23:10:00Z')).toBe(1);
      expect(content((await row(who, 'DAY', '2026-09-10'))! as never).totals['BL']!.count).toBe(1);
    });

    it('a month closes on day 2 after its days, a year on January 2 after its months', async () => {
      const { who, kit } = await company('Clôture mois année');
      clock.set(at('2026-11-30'));
      const p = await kit.product();
      const c = await kit.client();
      const nov = await kit.bl(p, c);
      clock.set(at('2026-12-15'));
      const dec = await kit.bl(p, c);

      // Day 2 of December at 00:09: Nov 30 is not due yet, so no month.
      await closeNow(who, '2026-12-01T23:09:00Z');
      expect(await row(who, 'MONTH', '2026-11-01')).toBeUndefined();
      await closeNow(who, '2026-12-01T23:10:00Z');
      const month = (await row(who, 'MONTH', '2026-11-01'))!;
      const lastNovDay = (await row(who, 'DAY', '2026-11-30'))!;
      expect(month.seq).toBeGreaterThan(lastNovDay.seq);
      expect(content(month as never).totals['BL']!.count).toBe(1);
      expect(Number(content(month as never).grandTotal.ttc)).toBeCloseTo(Number(nov.totalTtc), 2);
      expect(await row(who, 'YEAR', '2026-01-01')).toBeUndefined();

      await closeNow(who, '2027-01-01T23:09:00Z');
      expect(await row(who, 'YEAR', '2026-01-01')).toBeUndefined();
      await closeNow(who, '2027-01-01T23:10:00Z');
      const decMonth = (await row(who, 'MONTH', '2026-12-01'))!;
      const year = (await row(who, 'YEAR', '2026-01-01'))!;
      expect(year.seq).toBeGreaterThan(decMonth.seq);
      expect(content(year as never).totals['BL']!.count).toBe(2);
      expect(Number(content(year as never).grandTotal.ttc)).toBeCloseTo(
        Number(nov.totalTtc) + Number(dec.totalTtc),
        2,
      );
      // The cumulative grand total of the days ends where the year ends.
      const days = (await closingsOf(who)).filter((r) => r.period === 'DAY');
      expect(content(days[days.length - 1] as never).grandTotal.ttc).toBe(
        content(year as never).grandTotal.ttc,
      );
      expect(year.signature).toBeTruthy();
      expect(addDays('2026-12-31', 2)).toBe('2027-01-02');
    });

    it('a tenant with a document that has no journal line is skipped', async () => {
      const { who, kit } = await company('Clôture non prête');
      clock.set(at('2026-08-03'));
      const p = await kit.product();
      const c = await kit.client();
      const sale = await kit.bl(p, c);
      await ownerTamper`DELETE FROM fiscal_journal WHERE "refId" = ${sale.id}::uuid`;
      clock.set('2026-08-10T23:10:00Z');
      const run = await closing.closeAllDue(who.tenantId);
      expect(run.closed).toBe(0);
      expect(run.tenants[0]?.skipped).toBe('backfill-pending');
      expect(await closingsOf(who)).toHaveLength(0);
    });
  });

  describe('signature', () => {
    const config = (extra: Record<string, string>) =>
      loadConfig({
        DATABASE_URL: 'postgresql://x',
        JWT_ACCESS_SECRET: 'a'.repeat(40),
        ...extra,
      });

    it('without a key: no signature, no key id, and the service says so', () => {
      const s = new FiscalSigningService(config({}));
      expect(s.enabled).toBe(false);
      expect(s.sign('ab'.repeat(32))).toBeNull();
      expect(s.current()).toBeNull();
    });

    it('an invalid key refuses to start, with a message that names the variable', () => {
      expect(() => new FiscalSigningService(config({ FISCAL_SIGNING_KEY: 'not-a-key' }))).toThrow(
        /FISCAL_SIGNING_KEY is not valid/,
      );
      const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
        .privateKey.export({ type: 'pkcs8', format: 'der' })
        .toString('base64');
      expect(() => new FiscalSigningService(config({ FISCAL_SIGNING_KEY: rsa }))).toThrow(
        /Ed25519/,
      );
    });

    it('a rotated key still verifies the closings it signed', () => {
      const old = parseSigningKey(KEY);
      const oldService = new FiscalSigningService(config({ FISCAL_SIGNING_KEY: KEY }));
      const hash = 'c'.repeat(64);
      const signed = oldService.sign(hash)!;
      expect(signed.keyId).toBe(old.keyId);
      expect(keyIdOf(old.publicKey)).toBe(old.keyId);

      const rotatedWithoutList = new FiscalSigningService(config({ FISCAL_SIGNING_KEY: newKey() }));
      expect(rotatedWithoutList.check(hash, signed.signature, signed.keyId)).toBe('UNKNOWN_KEY');
      const rotated = new FiscalSigningService(
        config({ FISCAL_SIGNING_KEY: newKey(), FISCAL_PUBLIC_KEYS: old.publicKey }),
      );
      expect(rotated.check(hash, signed.signature, signed.keyId)).toBe('VALID');
      expect(rotated.check('d'.repeat(64), signed.signature, signed.keyId)).toBe('INVALID');
      expect(rotated.knownKeys().map((k) => k.current)).toEqual([true, false]);
    });
  });
});
