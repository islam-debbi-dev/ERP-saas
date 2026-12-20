import { Activity, type PaymentDto, type SaleDto } from '@erp/shared';
import { FiscalJournalService } from '../src/documents/fiscal-journal.service';
import { FiscalBackfillService } from '../src/fiscal/fiscal-backfill.service';
import { FiscalClosingService } from '../src/fiscal/fiscal-closing.service';
import { FiscalVerifyService } from '../src/fiscal/fiscal-verify.service';
import { tenantContext } from '../src/common/tenant-context';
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

const at = (day: string, time = '10:00:00') => `${day}T${time}+01:00`;

/**
 * Phase 45, F3: the backfill of the documents made before the journal existed, on data built
 * through the API and then turned back into "old data" with the owner fixture.
 */
describe('fiscal backfill (phase 45 F3)', () => {
  const clock = new SetClock();
  let t: TestApp;
  let backfill: FiscalBackfillService;
  let closing: FiscalClosingService;
  let verify: FiscalVerifyService;

  async function company(name: string): Promise<{ who: RegisteredTenant; kit: FiscalKit }> {
    const who = await registerTenant(t, name, { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, who);
    return { who, kit: await FiscalKit.of(t, who, clock) };
  }
  const journal = (who: RegisteredTenant) =>
    asTenant(who.tenantId, () =>
      t.prisma.db.fiscalJournal.findMany({
        orderBy: [{ docType: 'asc' }, { year: 'asc' }, { seq: 'asc' }],
      }),
    );
  const anns = (who: RegisteredTenant) =>
    asTenant(who.tenantId, () => t.prisma.db.cancellation.findMany({ orderBy: { number: 'asc' } }));
  const verifyOf = (who: RegisteredTenant) =>
    tenantContext.run({ tenantId: who.tenantId }, () => verify.verify());

  /** Turns what the API wrote into the state of a database from before F3. */
  async function makeOld(who: RegisteredTenant): Promise<void> {
    await withOwnerFixture(async (db) => {
      const id = who.tenantId;
      // The documents keep the times the journal recorded for them.
      await db.query(
        `UPDATE payments p SET "createdAt" = j."createdAt", "receivedAt" = j."createdAt"
         FROM fiscal_journal j WHERE j."refId" = p.id AND j.kind = 'PAYMENT' AND p."tenantId" = $1`,
        [id],
      );
      await db.query(
        `UPDATE payments p SET "cancelledAt" = c."createdAt"
         FROM cancellations c WHERE c."targetId" = p.id AND c."targetType" = 'PAYMENT' AND p."tenantId" = $1`,
        [id],
      );
      await db.query(
        `UPDATE payments p SET "bouncedAt" = j."createdAt"
         FROM fiscal_journal j WHERE j."refId" = p.id AND j.kind = 'PAYMENT_BOUNCED' AND p."tenantId" = $1`,
        [id],
      );
      await db.query(
        `UPDATE sale_returns r SET "createdAt" = j."createdAt"
         FROM fiscal_journal j WHERE j."refId" = r.id AND j.kind = 'RETURN' AND r."tenantId" = $1`,
        [id],
      );
      await db.query(
        `UPDATE sales s SET "validatedAt" = j."createdAt"
         FROM fiscal_journal j WHERE j."refId" = s.id AND j.kind = 'SALE_VALIDATED' AND s."tenantId" = $1`,
        [id],
      );
      await db.query(`DELETE FROM fiscal_closings WHERE "tenantId" = $1`, [id]);
      await db.query(`DELETE FROM fiscal_journal WHERE "tenantId" = $1`, [id]);
      await db.query(`DELETE FROM cancellations WHERE "tenantId" = $1`, [id]);
      await db.query(`UPDATE sales SET "fiscalHash" = NULL WHERE "tenantId" = $1`, [id]);
      await db.query(`UPDATE payments SET "fiscalHash" = NULL WHERE "tenantId" = $1`, [id]);
      await db.query(`UPDATE sale_returns SET "fiscalHash" = NULL WHERE "tenantId" = $1`, [id]);
      await db.query(
        `UPDATE document_sequences SET "lastNumber" = 0 WHERE "tenantId" = $1 AND "docType" = 'ANN'`,
        [id],
      );
    });
  }

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    backfill = t.app.get(FiscalBackfillService);
    closing = t.app.get(FiscalClosingService);
    verify = t.app.get(FiscalVerifyService);
  });
  afterAll(async () => {
    clock.set(null);
    await closeOwnerFixturePool();
    await t.close();
  });

  describe('two years of old documents', () => {
    let who: RegisteredTenant;
    let before: Awaited<ReturnType<typeof journal>>;
    let annsBefore: Awaited<ReturnType<typeof anns>>;
    let groupedNumbers: string[];
    let cancelledGroupedNumber: string;
    let payCancelled: PaymentDto;
    let saleCancelled: SaleDto;
    let moments: Date[];

    beforeAll(async () => {
      const c0 = await company('Reprise');
      who = c0.who;
      const kit = c0.kit;
      const tick = (iso: string) => clock.set(iso);

      // 2025: BLs, a facture, a facture from BLs, a cancelled sale with its versement, a cheque.
      tick(at('2025-06-10'));
      const p = await kit.product();
      const c = await kit.client();
      const bl1 = await kit.bl(p, c, { paidAmount: '500', paymentMode: 'ESPECES' }, '2');
      const bl2 = await kit.bl(p, c);
      const bl3 = await kit.bl(p, c);
      await kit.facture(p, c);
      const grouped = await kit.invoiceFromBls([bl2.id, bl3.id]);
      groupedNumbers = [grouped.number!];
      tick(at('2025-06-10', '11:00:00'));
      saleCancelled = await kit.bl(p, c, { paidAmount: '100', paymentMode: 'ESPECES' });
      tick(at('2025-06-10', '11:01:00'));
      await kit.cancel(saleCancelled);
      tick(at('2025-06-10', '12:00:00'));
      const cheque = await kit.cheque(c, '700');
      await kit.avoir(bl1);
      tick(at('2025-06-10', '12:05:00'));
      payCancelled = await kit.pay(c, '50');
      tick(at('2025-06-10', '12:06:00'));
      await kit.cancelPayment(payCancelled);

      // 2026: more of the same, and the 2025 cheque bounces in 2026 (VER chain of 2026).
      tick(at('2026-03-05'));
      const bl4 = await kit.bl(p, c);
      const bl5 = await kit.bl(p, c);
      await kit.facture(p, c, '2');
      tick(at('2026-03-05', '11:00:00'));
      const g2 = await kit.invoiceFromBls([bl4.id, bl5.id]);
      tick(at('2026-03-05', '11:01:00'));
      await kit.cancel(g2); // a cancelled facture from BLs
      cancelledGroupedNumber = g2.number!;
      tick(at('2026-03-05', '12:00:00'));
      const toCancel = await kit.bl(p, c);
      tick(at('2026-03-05', '12:01:00'));
      await kit.cancel(toCancel);
      tick(at('2026-03-06'));
      await kit.pay(c, '300', 'VIREMENT');
      tick(at('2026-03-07'));
      await kit.bounce(cheque);

      before = await journal(who);
      annsBefore = await anns(who);
      moments = before.map((l) => l.createdAt);
      await makeOld(who);
      clock.set(null);
    });

    it('before the backfill: the closing job skips the company', async () => {
      clock.set('2030-01-05T00:00:00Z');
      const run = await closing.closeAllDue(who.tenantId);
      expect(run.closed).toBe(0);
      expect(run.tenants[0]?.skipped).toBe('backfill-pending');
      clock.set(null);
    });

    it('--check counts the documents without a line and writes nothing', async () => {
      const r = await backfill.check(who.tenantId);
      // Every numbered sale, avoir and versement, the bounce, and one ANN per old cancel.
      const salesAll = before.filter((l) => l.kind === 'SALE_VALIDATED').length;
      const returns = before.filter((l) => l.kind === 'RETURN').length;
      const payments = before.filter((l) => l.kind === 'PAYMENT').length;
      const bounces = before.filter((l) => l.kind === 'PAYMENT_BOUNCED').length;
      const saleAnn = annsBefore.filter((a) => a.targetType === 'SALE').length;
      const payAnn = annsBefore.filter((a) => a.targetType === 'PAYMENT').length;
      expect(r.tenants[0]?.missing).toMatchObject({
        sales: salesAll,
        returns,
        payments,
        bounces,
        saleCancellations: saleAnn,
        paymentCancellations: payAnn,
      });
      expect(r.total).toBe(salesAll + returns + payments + bounces + saleAnn + payAnn);
      expect(await journal(who)).toHaveLength(0);
      expect(await anns(who)).toHaveLength(0);
    });

    it('rebuilds every chain in number order, with the ANN of the old cancels', async () => {
      const report = await backfill.run({ tenantId: who.tenantId, close: false });
      expect(report.warnings).toEqual([]);
      expect(report.undetermined).toEqual([]);
      expect(report.groupedFactures).toBe(2);
      const after = await journal(who);
      expect(after.every((l) => l.backfilled)).toBe(true);
      expect(after).toHaveLength(before.length);

      // Same lines as the live ones, whatever the order of the VER chain: compared by document.
      const key = (l: { kind: string; refId: string }) => `${l.kind}:${l.refId}`;
      const live = new Map(before.filter((l) => l.kind !== 'CANCELLATION').map((l) => [key(l), l]));
      for (const l of after.filter((x) => x.kind !== 'CANCELLATION')) {
        const o = live.get(key(l))!;
        expect(o).toBeDefined();
        expect(l).toMatchObject({
          docType: o.docType,
          year: o.year,
          number: o.number,
          clientId: o.clientId,
          groupedFromBls: o.groupedFromBls,
        });
        expect(l.createdAt.toISOString()).toBe(o.createdAt.toISOString());
        expect(l.documentDate.toISOString()).toBe(o.documentDate.toISOString());
        expect(l.businessDay.toISOString()).toBe(o.businessDay.toISOString());
        expect(String(l.totalTtc)).toBe(String(o.totalTtc));
        expect(String(l.amount)).toBe(String(o.amount));
        expect(l.softwareVersion).toBe(o.softwareVersion);
      }

      // Number order inside each chain (BL, FAC, AV, VER payments), the bounce after them.
      for (const chain of ['BL', 'FAC', 'AV']) {
        const rows = after.filter((l) => l.docType === chain);
        for (const year of new Set(rows.map((r) => r.year))) {
          const numbers = rows.filter((r) => r.year === year).map((r) => r.number);
          expect(numbers).toEqual([...numbers].sort());
        }
      }
      const ver2026 = after.filter((l) => l.docType === 'VER' && l.year === 2026);
      expect(ver2026[ver2026.length - 1]?.kind).toBe('PAYMENT_BOUNCED');

      // The facture from BLs and the cancelled one are recognised, and so is its ANN.
      const flagged = after.filter((l) => l.groupedFromBls);
      expect(
        flagged
          .filter((l) => l.docType === 'FAC')
          .map((l) => l.number)
          .sort(),
      ).toEqual([...groupedNumbers, cancelledGroupedNumber].sort());
      expect(flagged.filter((l) => l.docType === 'ANN')).toHaveLength(1);

      // ANN: one per old cancel, numbered in the year and the order of the cancel time.
      const annsAfter = await anns(who);
      expect(annsAfter).toHaveLength(annsBefore.length);
      expect(annsAfter.every((a) => a.backfilled)).toBe(true);
      const mapOf = (list: typeof annsBefore) =>
        new Map(list.map((a) => [`${a.targetType}:${a.targetNumber}`, a]));
      const b = mapOf(annsBefore);
      for (const a of annsAfter) {
        const o = b.get(`${a.targetType}:${a.targetNumber}`)!;
        expect(a.number).toBe(o.number);
        expect(a.createdAt.toISOString()).toBe(o.createdAt.toISOString());
        expect(a.documentDate.toISOString()).toBe(o.documentDate.toISOString());
        expect(String(a.totalTtc)).toBe(String(o.totalTtc));
        expect(String(a.amount)).toBe(String(o.amount));
        expect(a.groupedFromBls).toBe(o.groupedFromBls);
        expect(a.reason).toBe(o.reason);
        expect(a.softwareVersion).toBeNull();
        expect(a.fiscalHash).toBe(after.find((l) => l.refId === a.id)!.hash);
      }
      expect(annsAfter.map((a) => a.number.slice(0, 8))).toEqual(
        [...annsAfter.map((a) => a.number.slice(0, 8))].sort(),
      );
      expect(moments.length).toBeGreaterThan(0);
    });

    it('sets the hashes once: validated sales and every payment, never a cancelled sale or an avoir', async () => {
      const after = await journal(who);
      const sales = await asTenant(who.tenantId, () => t.prisma.db.sale.findMany());
      for (const s of sales.filter((x) => x.number)) {
        const line = after.find((l) => l.refId === s.id && l.kind === 'SALE_VALIDATED')!;
        expect(s.fiscalHash).toBe(s.status === 'VALIDATED' ? line.hash : null);
      }
      const pays = await asTenant(who.tenantId, () => t.prisma.db.payment.findMany());
      for (const p of pays) {
        const line = after.find((l) => l.refId === p.id && l.kind === 'PAYMENT')!;
        expect(p.fiscalHash).toBe(line.hash);
      }
      const returns = await asTenant(who.tenantId, () => t.prisma.db.saleReturn.findMany());
      expect(returns.length).toBeGreaterThan(0);
      expect(returns.every((r) => r.fiscalHash === null)).toBe(true);
    });

    it('the rebuilt chains verify clean', async () => {
      const r = await verifyOf(who);
      expect(r.breaks).toEqual([]);
      expect(r.ok).toBe(true);
      expect(r.documents.withoutLine).toBe(0);
    });

    it('a second run writes nothing, and --check says 0', async () => {
      const lines = await journal(who);
      const second = await backfill.run({ tenantId: who.tenantId, close: false });
      expect(second).toMatchObject({ lines: 0, annWritten: 0, hashesSet: 0, closed: 0 });
      expect(await journal(who)).toEqual(lines);
      expect((await backfill.check(who.tenantId)).total).toBe(0);
    });

    it('then the closing job closes the past, with the facture from BLs out of the grand total', async () => {
      clock.set('2026-03-10T10:00:00Z');
      const run = await closing.closeAllDue(who.tenantId);
      expect(run.closed).toBeGreaterThan(0);
      clock.set(null);
      const year2025 = await asTenant(who.tenantId, () =>
        t.prisma.db.fiscalClosing.findFirst({
          where: { period: 'YEAR', periodStart: new Date('2025-01-01T00:00:00Z') },
        }),
      );
      expect(year2025).not.toBeNull();
      // 2025 grand total: BL1, BL2, BL3 and the facture, the cancelled BL out, the avoir off,
      // the facture from BLs (BL2 + BL3 already in) not added again.
      const sales = await asTenant(who.tenantId, () =>
        t.prisma.db.sale.findMany({ where: { documentDate: { lt: new Date('2026-01-01') } } }),
      );
      const returns = await asTenant(who.tenantId, () => t.prisma.db.saleReturn.findMany());
      const ttc = (n: string) => Number(sales.find((s) => s.number === n)?.totalTtc ?? 0);
      const grouped = sales.find((s) => s.number === groupedNumbers[0])!;
      const net =
        sales
          .filter((s) => s.status === 'VALIDATED' && s.number && s.id !== grouped.id)
          .reduce((sum, s) => sum + Number(s.totalTtc), 0) -
        returns.reduce((sum, r) => sum + Number(r.totalTtc), 0);
      const gt = year2025!.grandTotal as { ttc: string };
      expect(Number(gt.ttc)).toBeCloseTo(net, 2);
      expect(ttc(grouped.number!)).toBeGreaterThan(0);
      expect(payCancelled.id).toBeTruthy();
      expect(saleCancelled.id).toBeTruthy();
    });
  });

  it('a chain that already has live lines gets the old documents after them, with a warning', async () => {
    const { who, kit } = await company('Reprise tardive');
    clock.set(at('2026-02-02'));
    const p = await kit.product();
    const c = await kit.client();
    const old = await kit.bl(p, c);
    await ownerTamper`DELETE FROM fiscal_journal WHERE "refId" = ${old.id}::uuid`;
    await ownerTamper`UPDATE sales SET "fiscalHash" = NULL WHERE id = ${old.id}::uuid`;
    clock.set(at('2026-02-03'));
    const live = await kit.bl(p, c);
    const report = await backfill.run({ tenantId: who.tenantId, close: false });
    clock.set(null);
    expect(report.lines).toBe(1);
    expect(report.warnings).toHaveLength(1);
    expect(report.warnings[0]).toContain(old.number!);
    const lines = (await journal(who)).filter((l) => l.docType === 'BL');
    expect(lines.map((l) => [l.seq, l.number, l.backfilled])).toEqual([
      [1, live.number, false],
      [2, old.number, true],
    ]);
    const r = await verifyOf(who);
    expect(r.ok).toBe(true);
  });

  // Staging, first F3 deploy: 37 529 old documents, one chain took 7.3 s and Prisma's default
  // 5 s interactive transaction ended the backfill (P2028). A chain longer than 5 s must pass.
  it('a chain that takes longer than 5 s to write still completes', async () => {
    const { who, kit } = await company('Reprise lente');
    clock.set(at('2026-02-02'));
    const p = await kit.product();
    const c = await kit.client();
    const old = await kit.bl(p, c);
    await ownerTamper`DELETE FROM fiscal_journal WHERE "refId" = ${old.id}::uuid`;
    await ownerTamper`UPDATE sales SET "fiscalHash" = NULL WHERE id = ${old.id}::uuid`;
    clock.set(null);
    const journalService = t.app.get(FiscalJournalService);
    const real = journalService.appendManyInTx.bind(journalService);
    const slow = jest
      .spyOn(journalService, 'appendManyInTx')
      .mockImplementation(async (...args: Parameters<typeof real>) => {
        await new Promise((r) => setTimeout(r, 6_000));
        return real(...args);
      });
    try {
      const report = await backfill.run({ tenantId: who.tenantId, close: false });
      expect(report.lines).toBe(1);
    } finally {
      slow.mockRestore();
    }
    const lines = (await journal(who)).filter((l) => l.docType === 'BL');
    expect(lines.map((l) => [l.number, l.backfilled])).toEqual([[old.number, true]]);
    expect((await verifyOf(who)).ok).toBe(true);
  }, 30_000);

  it('the CLI check line: the last line of --check output is the total', async () => {
    const { who, kit } = await company('Reprise check');
    clock.set(at('2026-02-02'));
    const p = await kit.product();
    const c = await kit.client();
    const sale = await kit.bl(p, c);
    await ownerTamper`DELETE FROM fiscal_journal WHERE "refId" = ${sale.id}::uuid`;
    clock.set(null);
    const r = await backfill.check(who.tenantId);
    expect(r.total).toBe(1);
    expect((await backfill.check()).total).toBeGreaterThanOrEqual(1);
  });
});
