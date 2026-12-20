import { randomUUID } from 'node:crypto';
import {
  Activity,
  type CancellationDto,
  formatDA,
  type ClientDto,
  type OrderDto,
  type PaymentDto,
  type ProductDto,
  type SaleDto,
  type SaleResultDto,
} from '@erp/shared';
import { PrintingService } from '../src/printing/printing.service';
import type { CurrentUserInfo } from '../src/auth/auth.types';
import { AuditService } from '../src/audit/audit.service';
import { isDocumentLockedError } from '../src/common/all-exceptions.filter';
import { tenantContext } from '../src/common/tenant-context';
import { canonicalString, fiscalHash, GENESIS_HASH } from '../src/documents/fiscal-canonical';
import {
  asTenant,
  bearer,
  catalogOf,
  createTestApp,
  registerTenant,
  type RegisteredTenant,
  type TenantCatalog,
  type TestApp,
  withoutGeoCheck,
} from './helpers';
import { closeOwnerFixturePool, ownerTamper } from './owner-fixture';

const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date());
const YEAR = Number(TODAY.slice(0, 4));

/**
 * Phase 45, F3: ANN documents and the hash-chained fiscal journal (real test database).
 */
describe('fiscal journal and ANN documents (phase 45 F3)', () => {
  let t: TestApp;
  let a: RegisteredTenant;
  let b: RegisteredTenant;
  let cat: TenantCatalog;
  let n = 0;

  const as = (who: RegisteredTenant) => ({
    get: (url: string) =>
      t
        .http()
        .get(url)
        .set(...bearer(who.auth.accessToken)),
    post: (url: string, body: object = {}, key: string | null = randomUUID()) => {
      const req = t
        .http()
        .post(url)
        .set(...bearer(who.auth.accessToken));
      if (key) req.set('Idempotency-Key', key);
      return req.send(body);
    },
  });

  interface Item {
    id: string;
    carton: string;
  }

  async function product(who: RegisteredTenant, stock = 4800, catalog = cat): Promise<Item> {
    const piece = catalog.units['PIECE']!.id;
    const carton = catalog.units['CARTON']!.id;
    const res = await as(who)
      .post(
        '/products',
        {
          reference: `FJ-${Date.now()}-${++n}`,
          designation: `Article ${n}`,
          baseUnitId: piece,
          tvaRate: '19',
          units: [
            {
              unitId: piece,
              factorToBase: '1',
              barcode: null,
              isDefaultSale: false,
              isDefaultPurchase: false,
            },
            {
              unitId: carton,
              factorToBase: '24',
              barcode: null,
              isDefaultSale: true,
              isDefaultPurchase: true,
            },
          ],
          prices: catalog.levels.slice(0, 3).flatMap((l) => [
            { unitId: piece, priceLevelId: l.id, priceHt: '100' },
            { unitId: carton, priceLevelId: l.id, priceHt: '2300' },
          ]),
        },
        null,
      )
      .expect(201);
    const id = (res.body as ProductDto).id;
    await as(who)
      .post('/stock/opening', {
        lines: [{ productId: id, unitId: piece, qty: String(stock), unitCost: '80' }],
      })
      .expect(201);
    return { id, carton };
  }

  const client = async (who = a) =>
    (
      await as(who)
        .post('/clients', { code: `FJ${++n}`, name: `Client ${n}` }, null)
        .expect(201)
    ).body as ClientDto;

  const cartons = (p: Item, qty: string) => ({ productId: p.id, unitId: p.carton, qty });
  const quick = (body: object, key: string | null = randomUUID(), who = a) =>
    as(who).post('/sales/quick', { documentDate: TODAY, ...body }, key);

  const asA = <T>(fn: () => Promise<T>) => asTenant(a.tenantId, fn);
  const journalOf = (docType: string, year = YEAR, who = a) =>
    asTenant(who.tenantId, () =>
      t.prisma.db.fiscalJournal.findMany({
        where: { docType: docType as 'BL' },
        orderBy: { seq: 'asc' },
      }),
    ).then((rows) => rows.filter((r) => r.year === year));
  const linesOf = (refId: string) =>
    asA(() =>
      t.prisma.db.fiscalJournal.findMany({ where: { refId }, orderBy: { createdAt: 'asc' } }),
    );

  /** Recomputes a whole chain from the stored rows with the canonical function. */
  async function expectChainValid(docType: string, year = YEAR, who = a): Promise<number> {
    const rows = await journalOf(docType, year, who);
    let prev = GENESIS_HASH;
    rows.forEach((r, i) => {
      expect(r.seq).toBe(i + 1);
      expect(r.prevHash).toBe(prev);
      expect(r.hash).toBe(fiscalHash(prev, r));
      expect(canonicalString(r)).toContain(`|${r.docType}|${r.year}|${r.seq}|`);
      prev = r.hash;
    });
    return rows.length;
  }

  const lockedRaw = async (sql: string) => {
    const err = await tenantContext
      .runAsSystem(() => t.prisma.db.$executeRawUnsafe(sql))
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(err).not.toBeNull();
    expect(isDocumentLockedError(err)).toBe(true);
    return err as Error;
  };

  beforeAll(async () => {
    t = await createTestApp();
    a = await registerTenant(t, 'Journal A', { activity: Activity.DISTRIBUTEUR });
    b = await registerTenant(t, 'Journal B', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, a);
    await withoutGeoCheck(t, b);
    cat = await catalogOf(t, a);
  });
  afterAll(async () => {
    await closeOwnerFixturePool();
    await t.close();
  });

  describe('one line per wired path', () => {
    it('quick sale: BL line, hash on the sale, version stored', async () => {
      const p = await product(a);
      const c = await client();
      const sale = (
        (await quick({ clientId: c.id, lines: [cartons(p, '2')] }).expect(201))
          .body as SaleResultDto
      ).sale;
      const lines = await linesOf(sale.id);
      expect(lines).toHaveLength(1);
      const l = lines[0]!;
      expect(l).toMatchObject({
        docType: 'BL',
        kind: 'SALE_VALIDATED',
        year: YEAR,
        number: sale.number,
        clientId: c.id,
        backfilled: false,
      });
      expect(l.totalTtc!.toFixed(2)).toBe(sale.totalTtc);
      expect(l.softwareVersion).toBeTruthy();
      expect(sale.fiscalHash).toBe(l.hash);
      expect(sale.cancellation).toBeNull();
      expect(await expectChainValid('BL')).toBeGreaterThan(0);
    });

    it('draft then validate: a FAC line when the sale is a facture', async () => {
      const p = await product(a);
      const c = await client();
      const draft = (
        await as(a)
          .post(
            '/sales',
            { documentDate: TODAY, clientId: c.id, type: 'FACTURE', lines: [cartons(p, '1')] },
            null,
          )
          .expect(201)
      ).body as SaleDto;
      const res = (await as(a).post(`/sales/${draft.id}/validate`, {}).expect(200))
        .body as SaleResultDto;
      expect(res.sale.number).toMatch(/^FAC-/);
      const [l] = await linesOf(draft.id);
      expect(l).toMatchObject({ docType: 'FAC', kind: 'SALE_VALIDATED', number: res.sale.number });
      expect(res.sale.fiscalHash).toBe(l!.hash);
      await expectChainValid('FAC');
    });

    it('BL from a commande', async () => {
      const p = await product(a);
      const c = await client();
      const draft = (
        await as(a)
          .post('/orders', { clientId: c.id, lines: [cartons(p, '2')] })
          .expect(201)
      ).body as OrderDto;
      const order = (await as(a).post(`/orders/${draft.id}/confirm`).expect(200)).body as OrderDto;
      const res = (
        await as(a)
          .post(`/orders/${order.id}/deliver`, {
            lines: [{ orderLineId: order.lines[0]!.id, qty: '2' }],
          })
          .expect(200)
      ).body as { sale: { id: string } };
      const sale = (await as(a).get(`/sales/${res.sale.id}`).expect(200)).body as SaleDto;
      const lines = await linesOf(sale.id);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ docType: 'BL', kind: 'SALE_VALIDATED' });
      expect(sale.fiscalHash).toBe(lines[0]!.hash);
    });

    it('facture from BLs: its own FAC line and hash, BLs keep theirs', async () => {
      const p = await product(a);
      const c = await client();
      const bl = async () =>
        (
          (await quick({ clientId: c.id, lines: [cartons(p, '1')] }).expect(201))
            .body as SaleResultDto
        ).sale;
      const [bl1, bl2] = [await bl(), await bl()];
      const key = randomUUID();
      const body = { saleIds: [bl1.id, bl2.id], documentDate: TODAY };
      const fac = (
        (await as(a).post('/invoices/from-bls', body, key).expect(201)).body as SaleResultDto
      ).sale;
      const replay = (
        (await as(a).post('/invoices/from-bls', body, key).expect(201)).body as SaleResultDto
      ).sale;
      expect(replay.id).toBe(fac.id);
      const lines = await linesOf(fac.id);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
        docType: 'FAC',
        kind: 'SALE_VALIDATED',
        number: fac.number,
      });
      expect(lines[0]!.timbre!.toString()).toBe('0');
      expect(fac.fiscalHash).toBe(lines[0]!.hash);
      expect(fac.sourceBls.map((x) => x.id).sort()).toEqual([bl1.id, bl2.id].sort());
      expect(await linesOf(bl1.id)).toHaveLength(1);
      await expectChainValid('FAC');
    });

    it('avoir: RETURN line in the AV chain, hash on the avoir row', async () => {
      const p = await product(a);
      const c = await client();
      const sale = (
        (await quick({ clientId: c.id, lines: [cartons(p, '2')] }).expect(201))
          .body as SaleResultDto
      ).sale;
      const res = (
        await as(a)
          .post(`/sales/${sale.id}/returns`, {
            disposition: 'RESTOCK',
            reason: 'retour client',
            lines: [{ saleLineId: sale.lines[0]!.id, qty: '1' }],
          })
          .expect(201)
      ).body as SaleResultDto;
      const av = res.sale.returns[0]!;
      const [l] = await linesOf(av.id);
      expect(l).toMatchObject({ docType: 'AV', kind: 'RETURN', number: av.number, year: YEAR });
      expect(l!.totalTtc!.toFixed(2)).toBe(av.totalTtc);
      expect(av.fiscalHash).toBe(l!.hash);
      await expectChainValid('AV');
    });

    it('payment create and the payment inside a sale: PAYMENT lines in the VER chain', async () => {
      const p = await product(a);
      const c = await client();
      const sale = (
        (
          await quick({
            clientId: c.id,
            lines: [cartons(p, '1')],
            paidAmount: '500',
            paymentMode: 'ESPECES',
          }).expect(201)
        ).body as SaleResultDto
      ).sale;
      const inner = sale.payments[0]!;
      const [li] = await linesOf(inner.id);
      expect(li).toMatchObject({
        docType: 'VER',
        kind: 'PAYMENT',
        number: inner.number,
        paymentMode: 'ESPECES',
      });
      expect(li!.amount!.toString()).toBe('500');
      const pay = (await as(a).post('/payments', { clientId: c.id, amount: '300' }).expect(201))
        .body as PaymentDto;
      const [lp] = await linesOf(pay.id);
      expect(lp).toMatchObject({ docType: 'VER', kind: 'PAYMENT', number: pay.number });
      expect(lp!.amount!.toString()).toBe('300');
      expect(pay.fiscalHash).toBe(lp!.hash);
      expect(pay.cancellation).toBeNull();
      await expectChainValid('VER');
    });

    it('bounce: a negative PAYMENT_BOUNCED line, same number, VER chain of the bounce year', async () => {
      const c = await client();
      const cheque = (
        await as(a)
          .post('/payments', {
            clientId: c.id,
            amount: '700',
            mode: 'CHEQUE',
            reference: '0001',
            bank: 'BNA',
            dueDate: `${YEAR}-12-31`,
          })
          .expect(201)
      ).body as PaymentDto;
      const before = (await journalOf('VER')).length;
      await as(a).post(`/payments/${cheque.id}/bounce`, { reason: 'sans provision' }).expect(200);
      const lines = await linesOf(cheque.id);
      expect(lines.map((l) => l.kind)).toEqual(['PAYMENT', 'PAYMENT_BOUNCED']);
      const bounce = lines[1]!;
      expect(bounce).toMatchObject({
        docType: 'VER',
        year: YEAR,
        number: cheque.number,
        paymentMode: 'CHEQUE',
      });
      expect(bounce.amount!.toString()).toBe('-700');
      expect(bounce.documentDate.toISOString().slice(0, 10)).toBe(TODAY);
      expect((await journalOf('VER')).length).toBe(before + 1);
      // The document row keeps its first hash: nothing on a validated payment changes.
      const after = (await as(a).get(`/payments/${cheque.id}`).expect(200)).body as PaymentDto;
      expect(after.fiscalHash).toBe(lines[0]!.hash);
      await expectChainValid('VER');
    });
  });

  describe('chain under concurrency', () => {
    it('20 concurrent quick sales: seq 1..20, no gap, no fork, numbers in seq order', async () => {
      const c = await client();
      const p = await product(a, 4800);
      const before = await journalOf('BL');
      const res = await Promise.all(
        Array.from({ length: 20 }, () => quick({ clientId: c.id, lines: [cartons(p, '1')] })),
      );
      res.forEach((r) => expect(r.status).toBe(201));
      const rows = await journalOf('BL');
      expect(rows.length).toBe(before.length + 20);
      const mine = rows.slice(before.length);
      expect(mine.map((r) => r.seq)).toEqual(
        Array.from({ length: 20 }, (_, i) => before.length + i + 1),
      );
      mine.forEach((r, i) => {
        expect(r.prevHash).toBe(
          i === 0 ? (before.at(-1)?.hash ?? GENESIS_HASH) : mine[i - 1]!.hash,
        );
        const num = Number(r.number.split('-')[2]);
        expect(num).toBe(r.seq);
      });
      await expectChainValid('BL');
    });
  });

  describe('idempotent replay', () => {
    it('validate, quick, return, payment create and cancel write nothing the second time', async () => {
      const p = await product(a);
      const c = await client();
      const total = () => asA(() => t.prisma.db.fiscalJournal.count());
      const annCount = () => asA(() => t.prisma.db.cancellation.count());

      const quickKey = randomUUID();
      const q1 = (await quick({ clientId: c.id, lines: [cartons(p, '2')] }, quickKey).expect(201))
        .body as SaleResultDto;
      let count = await total();
      const q2 = (await quick({ clientId: c.id, lines: [cartons(p, '2')] }, quickKey).expect(201))
        .body as SaleResultDto;
      expect(q2.sale.id).toBe(q1.sale.id);
      expect(await total()).toBe(count);

      const draft = (
        await as(a)
          .post('/sales', { documentDate: TODAY, clientId: c.id, lines: [cartons(p, '1')] }, null)
          .expect(201)
      ).body as SaleDto;
      const vKey = randomUUID();
      await as(a).post(`/sales/${draft.id}/validate`, {}, vKey).expect(200);
      count = await total();
      await as(a).post(`/sales/${draft.id}/validate`, {}, vKey).expect(200);
      expect(await total()).toBe(count);

      const rKey = randomUUID();
      const rBody = {
        disposition: 'RESTOCK',
        reason: 'retour client',
        lines: [{ saleLineId: q1.sale.lines[0]!.id, qty: '1' }],
      };
      await as(a).post(`/sales/${q1.sale.id}/returns`, rBody, rKey).expect(201);
      count = await total();
      await as(a).post(`/sales/${q1.sale.id}/returns`, rBody, rKey).expect(201);
      expect(await total()).toBe(count);

      const pKey = randomUUID();
      await as(a).post('/payments', { clientId: c.id, amount: '120' }, pKey).expect(201);
      count = await total();
      await as(a).post('/payments', { clientId: c.id, amount: '120' }, pKey).expect(201);
      expect(await total()).toBe(count);

      const cKey = randomUUID();
      await as(a).post(`/sales/${draft.id}/cancel`, { reason: 'erreur' }, cKey).expect(200);
      count = await total();
      const anns = await annCount();
      await as(a).post(`/sales/${draft.id}/cancel`, { reason: 'erreur' }, cKey).expect(200);
      expect(await total()).toBe(count);
      expect(await annCount()).toBe(anns);
    });
  });

  describe('ANN documents', () => {
    it('sale cancel with 2 payments: 3 ANN, 3 CANCELLATION lines, negative totals', async () => {
      const p = await product(a);
      const c = await client();
      const sale = (
        (
          await quick({
            clientId: c.id,
            lines: [cartons(p, '2')],
            paidAmount: '1000',
            paymentMode: 'ESPECES',
          }).expect(201)
        ).body as SaleResultDto
      ).sale;
      // A second versement tied to the sale: only the owner fixture can build it (saleId is a
      // fiscal column), the API ties exactly one versement to a sale.
      const extra = (await as(a).post('/payments', { clientId: c.id, amount: '200' }).expect(201))
        .body as PaymentDto;
      await ownerTamper`UPDATE payments SET "saleId" = ${sale.id}::uuid WHERE id = ${extra.id}::uuid`;
      const paymentIds = [sale.payments[0]!.id, extra.id];
      const annBefore = await asA(() => t.prisma.db.cancellation.count());
      const lineBefore = await asA(() =>
        t.prisma.db.fiscalJournal.count({ where: { kind: 'CANCELLATION' } }),
      );
      await as(a).post(`/sales/${sale.id}/cancel`, { reason: 'erreur de saisie' }).expect(200);
      const anns = await asA(() =>
        t.prisma.db.cancellation.findMany({
          where: {
            OR: [{ targetId: sale.id }, { targetId: { in: paymentIds } }],
          },
          orderBy: { number: 'asc' },
        }),
      );
      expect(anns).toHaveLength(3);
      const saleAnn = anns.find((x) => x.targetType === 'SALE')!;
      expect(saleAnn).toMatchObject({
        targetNumber: sale.number,
        targetDocType: 'BL',
        reason: 'erreur de saisie',
        backfilled: false,
      });
      expect(saleAnn.number).toMatch(new RegExp(`^ANN-${YEAR}-\\d{6}$`));
      expect(saleAnn.totalTtc!.toString()).toBe(`-${sale.totalTtc.replace(/\.00$/, '')}`);
      expect(saleAnn.documentDate.toISOString().slice(0, 10)).toBe(TODAY);
      const payAnn = anns.find((x) => x.targetId === sale.payments[0]!.id)!;
      expect(payAnn.amount!.toString()).toBe('-1000');
      expect(anns.find((x) => x.targetId === extra.id)!.amount!.toString()).toBe('-200');
      expect(payAnn.targetDocType).toBe('VER');
      expect(payAnn.totalTtc).toBeNull();
      const lines = await asA(() =>
        t.prisma.db.fiscalJournal.count({ where: { kind: 'CANCELLATION' } }),
      );
      expect(lines - lineBefore).toBe(anns.length);
      expect((await asA(() => t.prisma.db.cancellation.count())) - annBefore).toBe(anns.length);
      for (const ann of anns) {
        const [l] = await linesOf(ann.id);
        expect(l).toMatchObject({ docType: 'ANN', kind: 'CANCELLATION', number: ann.number });
        expect(ann.fiscalHash).toBe(l!.hash);
      }
      await expectChainValid('ANN');
      const cancelled = (await as(a).get(`/sales/${sale.id}`).expect(200)).body as SaleDto;
      expect(cancelled.cancellation).toEqual({ id: saleAnn.id, number: saleAnn.number });
      const payDto = (await as(a).get(`/payments/${payAnn.targetId}`).expect(200))
        .body as PaymentDto;
      expect(payDto.cancellation).toEqual({ id: payAnn.id, number: payAnn.number });
    });

    it('the ANN of a sale cancel is in the same transaction: a failure after it leaves nothing', async () => {
      const p = await product(a);
      const c = await client();
      const sale = (
        (
          await quick({
            clientId: c.id,
            lines: [cartons(p, '1')],
            paidAmount: '300',
            paymentMode: 'ESPECES',
          }).expect(201)
        ).body as SaleResultDto
      ).sale;
      const audit = t.app.get(AuditService);
      const original = audit.log.bind(audit);
      const spy = jest.spyOn(audit, 'log').mockImplementation((tx, entry) => {
        if (entry.action === 'SALE_CANCELLED') return Promise.reject(new Error('forced failure'));
        return original(tx, entry);
      });
      const annBefore = await asA(() => t.prisma.db.cancellation.count());
      const linesBefore = await asA(() => t.prisma.db.fiscalJournal.count());
      try {
        const res = await as(a).post(`/sales/${sale.id}/cancel`, { reason: 'erreur' });
        expect(res.status).toBe(500);
      } finally {
        spy.mockRestore();
      }
      expect(await asA(() => t.prisma.db.cancellation.count())).toBe(annBefore);
      expect(await asA(() => t.prisma.db.fiscalJournal.count())).toBe(linesBefore);
      const after = (await as(a).get(`/sales/${sale.id}`).expect(200)).body as SaleDto;
      expect(after.status).toBe('VALIDATED');
      // The chain is intact and the numbers are given back: the next cancel works.
      await as(a).post(`/sales/${sale.id}/cancel`, { reason: 'erreur' }).expect(200);
      await expectChainValid('ANN');
    });

    it('payment cancel: one ANN with a negative amount; GET and PDF of the ANN', async () => {
      const c = await client();
      const pay = (await as(a).post('/payments', { clientId: c.id, amount: '450' }).expect(201))
        .body as PaymentDto;
      const done = (
        await as(a).post(`/payments/${pay.id}/cancel`, { reason: 'erreur' }).expect(200)
      ).body as PaymentDto;
      expect(done.cancellation).not.toBeNull();
      const ann = (await as(a).get(`/cancellations/${done.cancellation!.id}`).expect(200))
        .body as CancellationDto;
      expect(ann).toMatchObject({
        number: done.cancellation!.number,
        targetType: 'PAYMENT',
        targetNumber: pay.number,
        amount: '-450.00',
        totalTtc: null,
        reason: 'erreur',
      });
      expect(ann.fiscalHash).toMatch(/^[0-9a-f]{64}$/);
      const pdf = await as(a)
        .get(`/documents/ANN/${ann.id}/pdf`)
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (d: Buffer) => chunks.push(d));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(pdf.status).toBe(200);
      expect(pdf.headers['content-type']).toContain('application/pdf');
    });

    it('a second cancel of a payment is refused and adds no ANN', async () => {
      const c = await client();
      const pay = (await as(a).post('/payments', { clientId: c.id, amount: '60' }).expect(201))
        .body as PaymentDto;
      await as(a).post(`/payments/${pay.id}/cancel`, { reason: 'erreur' }).expect(200);
      const before = await asA(() => t.prisma.db.cancellation.count());
      await as(a).post(`/payments/${pay.id}/cancel`, { reason: 'encore' });
      expect(await asA(() => t.prisma.db.cancellation.count())).toBe(before);
    });
  });

  describe('printing', () => {
    const userOf = (who: RegisteredTenant): CurrentUserInfo => ({
      id: who.auth.user.id,
      tenantId: who.tenantId,
      sessionId: randomUUID(),
      role: who.auth.user.role,
      email: who.email,
      phone: null,
      fullName: who.auth.user.fullName,
      permissions: who.auth.user.permissions,
      mustChangePassword: false,
    });
    const print = (who: RegisteredTenant, type: 'BL' | 'FAC' | 'AV' | 'ANN', id: string) =>
      asTenant(who.tenantId, () =>
        t.app.get(PrintingService).document(type, id, undefined, userOf(who)),
      ).then((d) => d.html);

    it('BL, avoir, receipt and ANN show the first 8 characters of the hash', async () => {
      const p = await product(a);
      const c = await client();
      const sale = (
        (
          await quick({
            clientId: c.id,
            lines: [cartons(p, '2')],
            paidAmount: '500',
            paymentMode: 'ESPECES',
          }).expect(201)
        ).body as SaleResultDto
      ).sale;
      expect(await print(a, 'BL', sale.id)).toContain(
        `Empreinte : ${sale.fiscalHash!.slice(0, 8)}`,
      );
      const withAvoir = (
        await as(a)
          .post(`/sales/${sale.id}/returns`, {
            disposition: 'RESTOCK',
            reason: 'retour client',
            lines: [{ saleLineId: sale.lines[0]!.id, qty: '1' }],
          })
          .expect(201)
      ).body as SaleResultDto;
      const av = withAvoir.sale.returns[0]!;
      expect(await print(a, 'AV', av.id)).toContain(`Empreinte : ${av.fiscalHash!.slice(0, 8)}`);
      // An avoir made before F3 has no hash on its row: the journal line gives it.
      await ownerTamper`UPDATE sale_returns SET "fiscalHash" = NULL WHERE id = ${av.id}::uuid`;
      const old = (await as(a).get(`/sales/${sale.id}`).expect(200)).body as SaleDto;
      expect(old.returns[0]!.fiscalHash).toBe(av.fiscalHash);
      expect(await print(a, 'AV', av.id)).toContain(`Empreinte : ${av.fiscalHash!.slice(0, 8)}`);
      const receipt = await t
        .http()
        .get(`/payments/${sale.payments[0]!.id}/receipt.pdf`)
        .set(...bearer(a.auth.accessToken));
      expect(receipt.status).toBe(200);
      // An ANN document: number, original, negative figures, version, fingerprint.
      await as(a).post(`/sales/${sale.id}/cancel`, { reason: 'erreur de saisie' }).expect(200);
      const cancelled = (await as(a).get(`/sales/${sale.id}`).expect(200)).body as SaleDto;
      const ann = (await as(a).get(`/cancellations/${cancelled.cancellation!.id}`).expect(200))
        .body as CancellationDto;
      const html = await print(a, 'ANN', ann.id);
      expect(html).toContain(ann.number);
      expect(html).toContain('ANNULATION');
      expect(html).toContain(sale.number!);
      expect(html).toContain('erreur de saisie');
      expect(html).toContain('Debvora v');
      expect(html).toContain(`Empreinte : ${ann.fiscalHash!.slice(0, 8)}`);
      expect(ann.totalTtc!.startsWith('-')).toBe(true);
      expect(html).toContain(formatDA(ann.totalTtc!, { currency: false }));
      // The original keeps its stamp.
      expect(await print(a, 'BL', sale.id)).toContain('ANNULÉ');
    });
  });

  describe('append-only and the fiscalHash rule (app role)', () => {
    it('cancellations and fiscal_journal refuse UPDATE and DELETE (FL001)', async () => {
      const c = await client();
      const pay = (await as(a).post('/payments', { clientId: c.id, amount: '10' }).expect(201))
        .body as PaymentDto;
      const done = (
        await as(a).post(`/payments/${pay.id}/cancel`, { reason: 'erreur' }).expect(200)
      ).body as PaymentDto;
      const annId = done.cancellation!.id;
      const [l] = await linesOf(pay.id);
      for (const sql of [
        `UPDATE cancellations SET reason = 'autre' WHERE id = '${annId}'::uuid`,
        `DELETE FROM cancellations WHERE id = '${annId}'::uuid`,
        `UPDATE fiscal_journal SET "totalTtc" = 1 WHERE id = '${l!.id}'::uuid`,
        `UPDATE fiscal_journal SET hash = '${'0'.repeat(64)}' WHERE id = '${l!.id}'::uuid`,
        `DELETE FROM fiscal_journal WHERE id = '${l!.id}'::uuid`,
      ]) {
        const err = await lockedRaw(sql);
        expect(err.message).toContain('Fiscal lock');
      }
    });

    it('the Prisma client refuses updates and deletes of the new models', async () => {
      const row = await asA(() => t.prisma.db.fiscalJournal.findFirstOrThrow());
      await expect(
        asA(() => t.prisma.db.fiscalJournal.update({ where: { id: row.id }, data: { hash: 'x' } })),
      ).rejects.toThrow('append-only');
      await expect(asA(() => t.prisma.db.cancellation.deleteMany({}))).rejects.toThrow(
        'append-only',
      );
      await expect(asA(() => t.prisma.db.fiscalClosing.updateMany({ data: {} }))).rejects.toThrow(
        'append-only',
      );
    });

    it('sale and payment fiscalHash: null to set once, never changed, never erased', async () => {
      const p = await product(a);
      const c = await client();
      const sale = (
        (
          await quick({
            clientId: c.id,
            lines: [cartons(p, '1')],
            paidAmount: '100',
            paymentMode: 'ESPECES',
          }).expect(201)
        ).body as SaleResultDto
      ).sale;
      const payId = sale.payments[0]!.id;
      const other = 'a'.repeat(64);
      // An old row has a null hash (owner fixture builds it: the app role cannot).
      await ownerTamper`UPDATE sales SET "fiscalHash" = NULL WHERE id = ${sale.id}::uuid`;
      await ownerTamper`UPDATE payments SET "fiscalHash" = NULL WHERE id = ${payId}::uuid`;
      const run = (sql: string) =>
        tenantContext.runAsSystem(() => t.prisma.db.$executeRawUnsafe(sql));
      // Null to set: allowed for the app role (the backfill).
      await expect(
        run(`UPDATE sales SET "fiscalHash" = '${other}' WHERE id = '${sale.id}'::uuid`),
      ).resolves.toBe(1);
      await expect(
        run(`UPDATE payments SET "fiscalHash" = '${other}' WHERE id = '${payId}'::uuid`),
      ).resolves.toBe(1);
      // A set value never changes and never goes back to null.
      for (const [table, id] of [
        ['sales', sale.id],
        ['payments', payId],
      ] as const) {
        const e1 = await lockedRaw(
          `UPDATE ${table} SET "fiscalHash" = '${'b'.repeat(64)}' WHERE id = '${id}'::uuid`,
        );
        expect(e1.message).toContain('fiscalHash already set');
        const e2 = await lockedRaw(
          `UPDATE ${table} SET "fiscalHash" = NULL WHERE id = '${id}'::uuid`,
        );
        expect(e2.message).toContain('fiscalHash already set');
      }
      // Other fiscal columns stay locked next to it.
      await lockedRaw(
        `UPDATE sales SET "totalTtc" = 1, "fiscalHash" = '${other}' WHERE id = '${sale.id}'::uuid`,
      );
    });
  });

  describe('tenant isolation', () => {
    it('tenant B reads nothing of tenant A: journal, cancellations, GET and PDF', async () => {
      const c = await client();
      const pay = (await as(a).post('/payments', { clientId: c.id, amount: '80' }).expect(201))
        .body as PaymentDto;
      const done = (
        await as(a).post(`/payments/${pay.id}/cancel`, { reason: 'erreur' }).expect(200)
      ).body as PaymentDto;
      expect((await journalOf('VER', YEAR, b)).length).toBe(0);
      expect(await asTenant(b.tenantId, () => t.prisma.db.cancellation.count())).toBe(0);
      expect(
        await asTenant(b.tenantId, () =>
          t.prisma.db.fiscalJournal.count({ where: { refId: pay.id } }),
        ),
      ).toBe(0);
      await as(b).get(`/cancellations/${done.cancellation!.id}`).expect(404);
      await as(b).get(`/documents/ANN/${done.cancellation!.id}/pdf`).expect(404);
      // Raw SQL as tenant B (RLS): the rows of A are invisible.
      const seen = await asTenant(b.tenantId, () =>
        t.prisma.db.$queryRawUnsafe<{ n: number }[]>(
          `SELECT count(*)::int AS n FROM fiscal_journal`,
        ),
      );
      expect(seen[0]!.n).toBe(0);
    });
  });
});
