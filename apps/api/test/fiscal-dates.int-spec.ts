import { randomUUID } from 'node:crypto';
import {
  Activity,
  addDays,
  algiersDay,
  type ClientDto,
  type ClientPackagingDto,
  type DeliverOrderResultDto,
  ErrorCode,
  type OrderDto,
  type PackagingTypeDto,
  type ProductDto,
  type SaleDto,
  type SaleResultDto,
  SaleStatus,
  type StockLevelDto,
} from '@erp/shared';
import type { CurrentUserInfo } from '../src/auth/auth.types';
import { ClockService } from '../src/clock/clock.service';
import { tenantContext } from '../src/common/tenant-context';
import { PrintingService } from '../src/printing/printing.service';
import { ownerTamper } from './owner-fixture';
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

const VERSION = '2026.12.20-abc1234';
const DAY_MS = 24 * 3600 * 1000;

/** The clock of the suite: real time moved by whole days, or frozen at one instant. */
class TestClock extends ClockService {
  fixed: Date | null = null;
  days = 0;

  override now(): Date {
    return this.fixed ?? new Date(Date.now() + this.days * DAY_MS);
  }

  reset(): void {
    this.fixed = null;
    this.days = 0;
  }
}

/**
 * Phase 45, F2: the date rule at validation, the same-day cancel, the avoir that leaves
 * stock, account, cash and crates as a cancel would, and the software version.
 */
describe('fiscal date rules (phase 45 F2)', () => {
  const clock = new TestClock();
  let t: TestApp;
  let a: RegisteredTenant;
  let b: RegisteredTenant;
  let cat: TenantCatalog;
  let casier: PackagingTypeDto;
  let seq = 0;
  const previousVersion = process.env['APP_VERSION'];

  const today = () => algiersDay(clock.now());
  const yesterday = () => addDays(today(), -1);
  const day = (iso: string) => iso.split('-').reverse().join('/');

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
    put: (url: string, body: object) =>
      t
        .http()
        .put(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
  });

  interface Item {
    id: string;
    piece: string;
    carton: string;
  }

  /** A product sold by the carton of 24 (2 300 HT), 4 800 pièces in stock, a casier per carton. */
  async function product(withCasier = false): Promise<Item> {
    const piece = cat.units['PIECE']!.id;
    const carton = cat.units['CARTON']!.id;
    const res = await as(a)
      .post(
        '/products',
        {
          reference: `FD-${Date.now()}-${++seq}`,
          designation: `Article ${seq}`,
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
          prices: cat.levels.slice(0, 3).flatMap((l) => [
            { unitId: piece, priceLevelId: l.id, priceHt: '100' },
            { unitId: carton, priceLevelId: l.id, priceHt: '2300' },
          ]),
        },
        null,
      )
      .expect(201);
    const id = (res.body as ProductDto).id;
    await as(a)
      .post('/stock/opening', {
        lines: [{ productId: id, unitId: piece, qty: '4800', unitCost: '80' }],
      })
      .expect(201);
    if (withCasier) {
      await as(a)
        .put(`/products/${id}/packaging`, [
          { packagingTypeId: casier.id, qtyBasePerPackaging: '24' },
        ])
        .expect(200);
    }
    return { id, piece, carton };
  }

  const client = async () =>
    (
      await as(a)
        .post('/clients', { code: `FD${++seq}`, name: `Client ${seq}` }, null)
        .expect(201)
    ).body as ClientDto;

  const cartons = (p: Item, qty: string) => ({ productId: p.id, unitId: p.carton, qty });
  const pieces = (p: Item, qty: string) => ({ productId: p.id, unitId: p.piece, qty });

  /** Everything is on this client's account unless a test says `clientId: null` (counter sale). */
  let shared: ClientDto;

  const quick = (body: object, key: string | null = randomUUID(), who = a) =>
    as(who).post('/sales/quick', { clientId: shared.id, ...body }, key);

  const draft = async (documentDate: string, lines: object[], extra: object = {}) =>
    (
      await as(a)
        .post('/sales', { clientId: shared.id, documentDate, lines, ...extra }, null)
        .expect(201)
    ).body as SaleDto;

  const validate = (id: string, body: object = {}) => as(a).post(`/sales/${id}/validate`, body);
  const cancel = (id: string, who = a) =>
    as(who).post(`/sales/${id}/cancel`, { reason: 'erreur de saisie' });
  const code = (res: { body: unknown }) => (res.body as { code: string }).code;

  const stockOf = async (id: string) =>
    ((await as(a).get(`/stock/${id}`).expect(200)).body as StockLevelDto).qtyBase;
  const balanceOf = async (clientId: string) =>
    ((await as(a).get(`/clients/${clientId}`).expect(200)).body as ClientDto).balance;
  const crates = async (clientId: string) =>
    (
      (await as(a).get(`/clients/${clientId}/packaging`).expect(200)).body as ClientPackagingDto
    ).balances.find((x) => x.packagingTypeId === casier.id)?.balance ?? 0;
  /** Everything the company holds in its caisses and banks. */
  const cash = async () => {
    const rows = await tenantContext.runAsSystem(
      () =>
        t.prisma.db.$queryRaw<{ total: string }[]>`
        SELECT COALESCE(SUM(balance), 0)::text AS total FROM cash_account_balances
        WHERE "tenantId" = ${a.tenantId}::uuid`,
    );
    return rows[0]!.total;
  };
  const row = async <R>(sql: string): Promise<R> => {
    const rows = await tenantContext.runAsSystem(() => t.prisma.db.$queryRawUnsafe<R[]>(sql));
    return rows[0]!;
  };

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
  const htmlOf = async (type: 'BL' | 'FAC' | 'AV', id: string): Promise<string> =>
    (
      await asTenant(a.tenantId, () =>
        t.app.get(PrintingService).document(type, id, undefined, userOf(a)),
      )
    ).html;

  beforeAll(async () => {
    process.env['APP_VERSION'] = VERSION;
    t = await createTestApp([], { clock });
    a = await registerTenant(t, 'Dates A', { activity: Activity.DISTRIBUTEUR });
    b = await registerTenant(t, 'Dates B', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, a);
    cat = await catalogOf(t, a);
    shared = await client();
    casier = (
      await as(a)
        .post('/packaging-types', { name: 'Casier F2', depositValue: '300' }, null)
        .expect(201)
    ).body as PackagingTypeDto;
  });
  afterEach(() => clock.reset());
  afterAll(async () => {
    if (previousVersion === undefined) delete process.env['APP_VERSION'];
    else process.env['APP_VERSION'] = previousVersion;
    await t.close();
  });

  // ---------------------------------------------------------------- the date rule

  describe('validation date', () => {
    it('today is fine, stores no reason and the software version', async () => {
      const p = await product();
      const d = await draft(today(), [cartons(p, '1')]);
      const sale = ((await validate(d.id).expect(200)).body as SaleResultDto).sale;
      expect(sale).toMatchObject({
        status: SaleStatus.VALIDATED,
        documentDate: today(),
        backdateReason: null,
        softwareVersion: VERSION,
      });
      const r = await row<{ backdatedBy: string | null }>(
        `SELECT "backdatedBy" FROM sales WHERE id = '${sale.id}'::uuid`,
      );
      expect(r.backdatedBy).toBeNull();
    });

    it('a reason sent for a sale dated today is not stored', async () => {
      const p = await product();
      const d = await draft(today(), [cartons(p, '1')], { backdateReason: 'inutile' });
      const sale = ((await validate(d.id).expect(200)).body as SaleResultDto).sale;
      expect(sale.backdateReason).toBeNull();
    });

    it('yesterday needs a reason of 3 to 255 characters', async () => {
      const p = await product();
      const d = await draft(yesterday(), [cartons(p, '1')]);
      const refused = await validate(d.id).expect(422);
      expect(code(refused)).toBe(ErrorCode.BACKDATE_REASON_REQUIRED);
      expect(await stockOf(p.id)).toBe('4800.000');
      expect(code(await validate(d.id, { backdateReason: ' ab ' }).expect(422))).toBe(
        ErrorCode.BACKDATE_REASON_REQUIRED,
      );
      await validate(d.id, { backdateReason: 'x'.repeat(256) }).expect(400);
      // Still a draft after the refusals.
      expect((await as(a).get(`/sales/${d.id}`).expect(200)).body).toMatchObject({
        status: SaleStatus.DRAFT,
        number: null,
      });
    });

    it('yesterday with a reason: stored, audited and printed', async () => {
      const p = await product();
      const d = await draft(yesterday(), [cartons(p, '1')]);
      const sale = (
        (await validate(d.id, { backdateReason: '  panne de réseau  ' }).expect(200))
          .body as SaleResultDto
      ).sale;
      expect(sale).toMatchObject({
        status: SaleStatus.VALIDATED,
        documentDate: yesterday(),
        backdateReason: 'panne de réseau',
        softwareVersion: VERSION,
      });
      const r = await row<{ backdatedBy: string }>(
        `SELECT "backdatedBy" FROM sales WHERE id = '${sale.id}'::uuid`,
      );
      expect(r.backdatedBy).toBe(a.auth.user.id);
      const audit = await row<{ after: { documentDate: string; today: string; reason: string } }>(
        `SELECT after FROM audit_logs WHERE "entityId" = '${sale.id}' AND action = 'SALE_BACKDATED'`,
      );
      expect(audit.after).toEqual({
        documentDate: yesterday(),
        today: today(),
        reason: 'panne de réseau',
      });
      const html = await htmlOf('BL', sale.id);
      expect(html).toContain(
        `Date du document : ${day(yesterday())} (saisie le ${day(today())}, motif : panne de réseau)`,
      );
      expect(html).toContain(`Debvora v${VERSION}`);
    });

    it('the reason of the draft is used when validation sends none, and validation wins', async () => {
      const p = await product();
      const d1 = await draft(yesterday(), [cartons(p, '1')], { backdateReason: 'du brouillon' });
      expect(((await validate(d1.id).expect(200)).body as SaleResultDto).sale.backdateReason).toBe(
        'du brouillon',
      );
      const d2 = await draft(yesterday(), [cartons(p, '1')], { backdateReason: 'du brouillon' });
      expect(
        (
          (await validate(d2.id, { backdateReason: 'de la validation' }).expect(200))
            .body as SaleResultDto
        ).sale.backdateReason,
      ).toBe('de la validation');
    });

    it('two days back and tomorrow are refused, with a reason too', async () => {
      const p = await product();
      for (const date of [addDays(today(), -2), addDays(today(), 1)]) {
        const d = await draft(date, [cartons(p, '1')]);
        const res = await validate(d.id, { backdateReason: 'une bonne raison' }).expect(422);
        expect(code(res)).toBe(ErrorCode.DOCUMENT_DATE_NOT_ALLOWED);
        expect((res.body as { details: object }).details).toEqual({
          documentDate: date,
          today: today(),
        });
      }
      expect(await stockOf(p.id)).toBe('4800.000');
    });

    it('on January 1st, December 31st is refused (another year)', async () => {
      clock.fixed = new Date('2027-01-01T09:00:00Z');
      expect(today()).toBe('2027-01-01');
      const p = await product();
      const d = await draft('2026-12-31', [cartons(p, '1')]);
      const res = await validate(d.id, { backdateReason: 'fin d’année' }).expect(422);
      expect(code(res)).toBe(ErrorCode.DOCUMENT_DATE_NOT_ALLOWED);
      // January 2nd: January 1st is yesterday in the same year.
      clock.fixed = new Date('2027-01-02T09:00:00Z');
      const d2 = await draft('2027-01-01', [cartons(p, '1')]);
      await validate(d2.id, { backdateReason: 'jour férié' }).expect(200);
    });

    it('a draft keeps any date; an old one is refused at validation, then fixed and validated', async () => {
      const p = await product();
      const d = await draft('2020-03-04', [cartons(p, '1')]);
      expect(d.documentDate).toBe('2020-03-04');
      expect(code(await validate(d.id).expect(422))).toBe(ErrorCode.DOCUMENT_DATE_NOT_ALLOWED);
      await as(a)
        .put(`/sales/${d.id}`, {
          clientId: shared.id,
          documentDate: today(),
          lines: [cartons(p, '1')],
          version: d.version,
        })
        .expect(200);
      const sale = ((await validate(d.id).expect(200)).body as SaleResultDto).sale;
      expect(sale.documentDate).toBe(today());
    });

    it('a draft can be abandoned whatever its date', async () => {
      const p = await product();
      const d = await draft('2020-03-04', [cartons(p, '1')]);
      await cancel(d.id).expect(200);
    });

    describe('quick sale', () => {
      it('without documentDate it is the server day', async () => {
        const p = await product();
        const res = (await quick({ lines: [cartons(p, '1')] }).expect(201)).body as SaleResultDto;
        expect(res.sale.documentDate).toBe(today());
        expect(res.sale.softwareVersion).toBe(VERSION);
        clock.days = 1;
        const next = (await quick({ lines: [cartons(p, '1')] }).expect(201)).body as SaleResultDto;
        expect(next.sale.documentDate).toBe(today());
      });

      it('yesterday needs the reason, two days back is refused, nothing is saved', async () => {
        const p = await product();
        const before = await stockOf(p.id);
        const lines = [cartons(p, '1')];
        expect(code(await quick({ documentDate: yesterday(), lines }).expect(422))).toBe(
          ErrorCode.BACKDATE_REASON_REQUIRED,
        );
        expect(code(await quick({ documentDate: addDays(today(), -2), lines }).expect(422))).toBe(
          ErrorCode.DOCUMENT_DATE_NOT_ALLOWED,
        );
        expect(code(await quick({ documentDate: addDays(today(), 1), lines }).expect(422))).toBe(
          ErrorCode.DOCUMENT_DATE_NOT_ALLOWED,
        );
        expect(await stockOf(p.id)).toBe(before);
        const ok = (
          await quick({
            documentDate: yesterday(),
            backdateReason: 'vente de la veille',
            lines,
          }).expect(201)
        ).body as SaleResultDto;
        expect(ok.sale).toMatchObject({
          documentDate: yesterday(),
          backdateReason: 'vente de la veille',
        });
        expect(await stockOf(p.id)).toBe('4776.000');
      });
    });

    describe('BL from a commande', () => {
      it('is dated with the delivery day, even when the commande is older', async () => {
        const p = await product();
        const c = await client();
        const draftOrder = (
          await as(a)
            .post('/orders', {
              clientId: c.id,
              lines: [{ productId: p.id, unitId: p.carton, qty: '2' }],
            })
            .expect(201)
        ).body as OrderDto;
        const order = (await as(a).post(`/orders/${draftOrder.id}/confirm`).expect(200))
          .body as OrderDto;
        clock.days = 1;
        const res = (
          await as(a)
            .post(`/orders/${order.id}/deliver`, {
              lines: [{ orderLineId: order.lines[0]!.id, qty: '2' }],
            })
            .expect(200)
        ).body as DeliverOrderResultDto;
        const bl = (await as(a).get(`/sales/${res.sale.id}`).expect(200)).body as SaleDto;
        expect(bl).toMatchObject({
          documentDate: today(),
          backdateReason: null,
          softwareVersion: VERSION,
        });
      });
    });

    describe('facture from BLs', () => {
      const bls = async (n = 2) => {
        const p = await product();
        const c = await client();
        const out: SaleDto[] = [];
        for (let i = 0; i < n; i += 1) {
          out.push(
            (
              (await quick({ clientId: c.id, lines: [cartons(p, '1')] }).expect(201))
                .body as SaleResultDto
            ).sale,
          );
        }
        return out;
      };
      const invoice = (saleIds: string[], body: object) =>
        as(a).post('/invoices/from-bls', { saleIds, ...body });

      it('follows the same rule', async () => {
        const list = await bls();
        const ids = list.map((s) => s.id);
        expect(code(await invoice(ids, { documentDate: yesterday() }).expect(422))).toBe(
          ErrorCode.BACKDATE_REASON_REQUIRED,
        );
        expect(
          code(
            await invoice(ids, {
              documentDate: addDays(today(), -2),
              backdateReason: 'trop vieux',
            }).expect(422),
          ),
        ).toBe(ErrorCode.DOCUMENT_DATE_NOT_ALLOWED);
        expect(code(await invoice(ids, { documentDate: addDays(today(), 1) }).expect(422))).toBe(
          ErrorCode.DOCUMENT_DATE_NOT_ALLOWED,
        );
        const ok = (
          (await invoice(ids, { documentDate: today() }).expect(201)).body as SaleResultDto
        ).sale;
        expect(ok).toMatchObject({
          status: SaleStatus.VALIDATED,
          documentDate: today(),
          backdateReason: null,
          softwareVersion: VERSION,
        });
      });

      it('yesterday with a reason is stored, audited and printed on the facture', async () => {
        const list = await bls();
        const fac = (
          (
            await invoice(
              list.map((s) => s.id),
              {
                documentDate: yesterday(),
                backdateReason: 'facture de la veille',
              },
            ).expect(201)
          ).body as SaleResultDto
        ).sale;
        expect(fac).toMatchObject({
          documentDate: yesterday(),
          backdateReason: 'facture de la veille',
        });
        const r = await row<{ backdatedBy: string; validatedAt: Date }>(
          `SELECT "backdatedBy", "validatedAt" FROM sales WHERE id = '${fac.id}'::uuid`,
        );
        expect(r.backdatedBy).toBe(a.auth.user.id);
        const n = await row<{ n: string }>(
          `SELECT count(*)::text AS n FROM audit_logs WHERE "entityId" = '${fac.id}' AND action = 'SALE_BACKDATED'`,
        );
        expect(n.n).toBe('1');
        expect(await htmlOf('FAC', fac.id)).toContain(
          `Date du document : ${day(yesterday())} (saisie le ${day(today())}, motif : facture de la veille)`,
        );
      });
    });
  });

  // ---------------------------------------------------------------- cancel

  describe('same-day cancel', () => {
    it('cancels the day it was validated', async () => {
      const p = await product();
      const sale = ((await quick({ lines: [cartons(p, '2')] }).expect(201)).body as SaleResultDto)
        .sale;
      expect(await stockOf(p.id)).toBe('4752.000');
      await cancel(sale.id).expect(200);
      expect(await stockOf(p.id)).toBe('4800.000');
    });

    it('refuses the next day and points to the avoir, nothing is written', async () => {
      const p = await product();
      const c = await client();
      const sale = (
        (await quick({ clientId: c.id, lines: [cartons(p, '2')] }).expect(201))
          .body as SaleResultDto
      ).sale;
      clock.days = 1;
      const res = await cancel(sale.id).expect(409);
      expect(code(res)).toBe(ErrorCode.SALE_CANCEL_DAY_PASSED);
      expect((res.body as { details: object }).details).toEqual({
        hint: 'AVOIR',
        validatedDay: addDays(today(), -1),
      });
      expect((await as(a).get(`/sales/${sale.id}`).expect(200)).body).toMatchObject({
        status: SaleStatus.VALIDATED,
      });
      expect(await stockOf(p.id)).toBe('4752.000');
      expect(await balanceOf(c.id)).toBe('5474.00');
    });

    it('a facture grouping BLs follows the same rule', async () => {
      const p = await product();
      const c = await client();
      const list: SaleDto[] = [];
      for (let i = 0; i < 2; i += 1) {
        list.push(
          (
            (await quick({ clientId: c.id, lines: [cartons(p, '1')] }).expect(201))
              .body as SaleResultDto
          ).sale,
        );
      }
      const fac = (
        (
          await as(a)
            .post('/invoices/from-bls', {
              saleIds: list.map((s) => s.id),
              documentDate: today(),
            })
            .expect(201)
        ).body as SaleResultDto
      ).sale;
      clock.days = 1;
      expect(code(await cancel(fac.id).expect(409))).toBe(ErrorCode.SALE_CANCEL_DAY_PASSED);
      // The same day it still works, and the BLs are free again.
      clock.days = 0;
      await cancel(fac.id).expect(200);
      const bl = (await as(a).get(`/sales/${list[0]!.id}`).expect(200)).body as SaleDto;
      expect(bl.invoice).toBeNull();
    });

    it('two cancels at once give one success', async () => {
      const p = await product();
      const sale = ((await quick({ lines: [cartons(p, '1')] }).expect(201)).body as SaleResultDto)
        .sale;
      const [r1, r2] = await Promise.all([cancel(sale.id), cancel(sale.id)]);
      expect([r1.status, r2.status].sort()).toEqual([200, 409]);
      expect(await stockOf(p.id)).toBe('4800.000');
    });
  });

  // ---------------------------------------------------------------- avoir

  describe('avoir after the day', () => {
    const fullAvoir = (sale: SaleDto) =>
      as(a).post(`/sales/${sale.id}/returns`, {
        disposition: 'RESTOCK',
        reason: 'retour total',
        lines: sale.lines.filter((l) => !l.isFree).map((l) => ({ saleLineId: l.id, qty: l.qty })),
      });

    it('a full avoir the next day leaves what a cancel leaves (client sale with crates)', async () => {
      const p1 = await product(true);
      const p2 = await product(true);
      const c1 = await client();
      const c2 = await client();
      const cash0 = await cash();
      const body = (p: Item, c: ClientDto) => ({
        clientId: c.id,
        lines: [cartons(p, '3'), pieces(p, '30')],
        packagingReturned: [{ packagingTypeId: casier.id, qty: 1 }],
      });
      const s1 = ((await quick(body(p1, c1)).expect(201)).body as SaleResultDto).sale;
      const s2 = ((await quick(body(p2, c2)).expect(201)).body as SaleResultDto).sale;
      expect(await crates(c1.id)).toBe(4);
      expect(await balanceOf(c1.id)).toBe('11781.00');

      await cancel(s1.id).expect(200);
      clock.days = 1;
      await fullAvoir(s2).expect(201);

      expect(await stockOf(p2.id)).toBe(await stockOf(p1.id));
      expect(await stockOf(p2.id)).toBe('4800.000');
      expect(await crates(c2.id)).toBe(await crates(c1.id));
      expect(await crates(c2.id)).toBe(0);
      expect(await balanceOf(c2.id)).toBe(await balanceOf(c1.id));
      expect(await balanceOf(c2.id)).toBe('0.00');
      expect(await cash()).toBe(cash0);
    });

    it('a client sale that was paid keeps the versement: the avoir credits the account, no cash goes out', async () => {
      const p = await product();
      const c = await client();
      const cash0 = await cash();
      const sale = (
        (
          await quick({
            clientId: c.id,
            lines: [cartons(p, '1')],
            paidAmount: '1000',
            paymentMode: 'ESPECES',
          }).expect(201)
        ).body as SaleResultDto
      ).sale;
      expect(Number(await cash())).toBe(Number(cash0) + 1000);
      clock.days = 1;
      await fullAvoir(sale).expect(201);
      expect(await balanceOf(c.id)).toBe('-1000.00');
      expect(Number(await cash())).toBe(Number(cash0) + 1000);
      const n = await row<{ n: string }>(
        `SELECT count(*)::text AS n FROM cash_movements WHERE "refType" = 'SaleReturn' AND "tenantId" = '${a.tenantId}'::uuid AND note LIKE 'AV-%' AND "createdAt" > now() - interval '1 minute' AND amount < 0 AND "refId" IN (SELECT id FROM sale_returns WHERE "saleId" = '${sale.id}'::uuid)`,
      );
      expect(n.n).toBe('0');
    });

    it('a counter sale gives the cash back, and the cash movement is tied to the avoir', async () => {
      const p1 = await product();
      const p2 = await product();
      const cash0 = await cash();
      const body = (p: Item) => ({
        clientId: null,
        lines: [cartons(p, '2')],
        paidAmount: '5474',
        paymentMode: 'ESPECES',
      });
      const s1 = ((await quick(body(p1)).expect(201)).body as SaleResultDto).sale;
      const s2 = ((await quick(body(p2)).expect(201)).body as SaleResultDto).sale;
      expect(Number(await cash())).toBe(Number(cash0) + 2 * 5474);
      await cancel(s1.id).expect(200);
      clock.days = 1;
      const res = (await fullAvoir(s2).expect(201)).body as SaleResultDto;
      expect(await stockOf(p2.id)).toBe(await stockOf(p1.id));
      expect(Number(await cash())).toBe(Number(cash0));
      const avoir = res.sale.returns[0]!;
      const move = await row<{ amount: string; type: string; note: string; date: Date }>(
        `SELECT amount::text, type::text, note, date FROM cash_movements
         WHERE "refType" = 'SaleReturn' AND "refId" = '${avoir.id}'`,
      );
      expect(move).toMatchObject({ amount: '-5474.00', type: 'REVERSAL', note: avoir.number });
      expect(move.date.toISOString().slice(0, 10)).toBe(today());
      // The versement row of the sale did not change.
      const pay = await row<{ status: string; amount: string }>(
        `SELECT status::text, amount::text FROM payments WHERE "saleId" = '${s2.id}'::uuid`,
      );
      expect(pay).toEqual({ status: 'VALID', amount: '5474.00' });
    });

    it('partial avoirs on a counter sale refund their own TTC, never more than was paid', async () => {
      const p = await product();
      const cash0 = await cash();
      const sale = (
        (
          await quick({
            clientId: null,
            lines: [cartons(p, '2')],
            paidAmount: '5474',
            paymentMode: 'ESPECES',
          }).expect(201)
        ).body as SaleResultDto
      ).sale;
      const line = sale.lines[0]!;
      const part = (qty: string) =>
        as(a).post(`/sales/${sale.id}/returns`, {
          disposition: 'RESTOCK',
          reason: 'retour partiel',
          lines: [{ saleLineId: line.id, qty }],
        });
      await part('1').expect(201);
      expect(Number(await cash())).toBe(Number(cash0) + 2737);
      await part('1').expect(201);
      expect(Number(await cash())).toBe(Number(cash0));
      expect(code(await part('1').expect(409))).toBe(ErrorCode.RETURN_EXCEEDS_SOLD);
    });

    it('avoirs in two steps give back all the crates, rounding on the running total', async () => {
      const p = await product(true);
      const c = await client();
      // 30 pièces = 2 casiers (ceil), carried by a line of 1.25 casier of weight.
      const sale = (
        (await quick({ clientId: c.id, lines: [pieces(p, '30')] }).expect(201))
          .body as SaleResultDto
      ).sale;
      expect(await crates(c.id)).toBe(2);
      const line = sale.lines[0]!;
      const part = (qty: string) =>
        as(a).post(`/sales/${sale.id}/returns`, {
          disposition: 'RESTOCK',
          reason: 'retour partiel',
          lines: [{ saleLineId: line.id, qty }],
        });
      clock.days = 1;
      await part('10').expect(201);
      // round(2 x 10/30) = 1 crate back.
      expect(await crates(c.id)).toBe(1);
      await part('20').expect(201);
      expect(await crates(c.id)).toBe(0);
      expect(await stockOf(p.id)).toBe('4800.000');
    });

    it('a sale without the packaging module or crates posts no crate entry', async () => {
      const p = await product(false);
      const c = await client();
      const sale = (
        (await quick({ clientId: c.id, lines: [cartons(p, '1')] }).expect(201))
          .body as SaleResultDto
      ).sale;
      await fullAvoir(sale).expect(201);
      const n = await row<{ n: string }>(
        `SELECT count(*)::text AS n FROM client_packaging_entries WHERE "clientId" = '${c.id}'::uuid`,
      );
      expect(n.n).toBe('0');
    });

    it('stores the software version on the avoir and on the versement, and prints it', async () => {
      const p = await product();
      const sale = (
        (
          await quick({
            clientId: null,
            lines: [cartons(p, '1')],
            paidAmount: '2737',
            paymentMode: 'ESPECES',
          }).expect(201)
        ).body as SaleResultDto
      ).sale;
      const res = (await fullAvoir(sale).expect(201)).body as SaleResultDto;
      const avoir = res.sale.returns[0]!;
      expect(avoir.softwareVersion).toBe(VERSION);
      expect(res.sale.payments).toHaveLength(1);
      const pay = await row<{ softwareVersion: string }>(
        `SELECT "softwareVersion" FROM payments WHERE "saleId" = '${sale.id}'::uuid`,
      );
      expect(pay.softwareVersion).toBe(VERSION);
      expect(await htmlOf('AV', avoir.id)).toContain(`Debvora v${VERSION}`);
    });

    it('a standalone versement carries the version too', async () => {
      const c = await client();
      const res = await as(a)
        .post('/payments', { clientId: c.id, amount: '500', mode: 'ESPECES' })
        .expect(201);
      const id = (res.body as { id: string }).id;
      expect((res.body as { softwareVersion: string }).softwareVersion).toBe(VERSION);
      const pay = await row<{ softwareVersion: string }>(
        `SELECT "softwareVersion" FROM payments WHERE id = '${id}'::uuid`,
      );
      expect(pay.softwareVersion).toBe(VERSION);
    });

    it('an old document without a version prints "Debvora" alone, not the current version', async () => {
      const p = await product();
      const sale = ((await quick({ lines: [cartons(p, '1')] }).expect(201)).body as SaleResultDto)
        .sale;
      // A row from before phase 45: the lock refuses an UPDATE, so the owner fixture is used.
      await ownerTamper`UPDATE sales SET "softwareVersion" = NULL WHERE id = ${sale.id}::uuid`;
      const html = await htmlOf('BL', sale.id);
      expect(html).not.toContain(`Debvora v${VERSION}`);
      expect(html).toMatch(/<footer class="software">\s*Debvora\s*<\/footer>/);
    });
  });

  // ---------------------------------------------------------------- replay and isolation

  describe('replay and isolation', () => {
    it('a replay of quick, validate and an avoir answers the first result and writes nothing new', async () => {
      const p = await product();
      const key = randomUUID();
      const body = {
        documentDate: yesterday(),
        backdateReason: 'rejeu',
        lines: [cartons(p, '1')],
      };
      const first = await quick(body, key).expect(201);
      const replay = await quick(body, key).expect(201);
      expect((replay.body as SaleResultDto).sale.id).toBe((first.body as SaleResultDto).sale.id);
      expect(await stockOf(p.id)).toBe('4776.000');

      const d = await draft(yesterday(), [cartons(p, '1')], { backdateReason: 'rejeu 2' });
      const vkey = randomUUID();
      const v1 = await as(a).post(`/sales/${d.id}/validate`, {}, vkey).expect(200);
      const v2 = await as(a).post(`/sales/${d.id}/validate`, {}, vkey).expect(200);
      expect((v2.body as SaleResultDto).sale.number).toBe((v1.body as SaleResultDto).sale.number);
      const audits = await row<{ n: string }>(
        `SELECT count(*)::text AS n FROM audit_logs WHERE "entityId" = '${d.id}' AND action = 'SALE_BACKDATED'`,
      );
      expect(audits.n).toBe('1');

      const sale = (v1.body as SaleResultDto).sale;
      const rkey = randomUUID();
      const ret = {
        disposition: 'RESTOCK',
        reason: 'retour',
        lines: [{ saleLineId: sale.lines[0]!.id, qty: '1' }],
      };
      await as(a).post(`/sales/${sale.id}/returns`, ret, rkey).expect(201);
      await as(a).post(`/sales/${sale.id}/returns`, ret, rkey).expect(201);
      const n = await row<{ n: string }>(
        `SELECT count(*)::text AS n FROM sale_returns WHERE "saleId" = '${sale.id}'::uuid`,
      );
      expect(n.n).toBe('1');
    });

    it('another company cannot cancel or return a sale, and sees nothing of its reason', async () => {
      const p = await product();
      const sale = (
        (
          await quick({
            documentDate: yesterday(),
            backdateReason: 'privé',
            lines: [cartons(p, '1')],
          }).expect(201)
        ).body as SaleResultDto
      ).sale;
      await cancel(sale.id, b).expect(404);
      await as(b)
        .post(`/sales/${sale.id}/returns`, {
          disposition: 'RESTOCK',
          reason: 'x y z',
          lines: [{ saleLineId: sale.lines[0]!.id, qty: '1' }],
        })
        .expect(404);
      await as(b).get(`/sales/${sale.id}`).expect(404);
    });
  });

  it('the new columns stay locked on a validated sale', async () => {
    const p = await product();
    const sale = ((await quick({ lines: [cartons(p, '1')] }).expect(201)).body as SaleResultDto)
      .sale;
    for (const set of [`"backdateReason" = 'tardif'`, `"softwareVersion" = 'autre'`]) {
      await expect(
        tenantContext.runAsSystem(() =>
          t.prisma.db.$executeRawUnsafe(`UPDATE sales SET ${set} WHERE id = '${sale.id}'::uuid`),
        ),
      ).rejects.toBeDefined();
    }
  });
});
