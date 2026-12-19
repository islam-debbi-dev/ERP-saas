import { randomUUID } from 'node:crypto';
import type { ArgumentsHost } from '@nestjs/common';
import * as argon2 from 'argon2';
import pg from 'pg';
import {
  Activity,
  type ClientDto,
  ErrorCode,
  type OrderDto,
  type PaymentDto,
  type ProductDto,
  type SaleDto,
  type SaleResultDto,
} from '@erp/shared';
import { AllExceptionsFilter, isDocumentLockedError } from '../src/common/all-exceptions.filter';
import { tenantContext } from '../src/common/tenant-context';
import { TreasuryBackfillService } from '../src/treasury/treasury-backfill.service';
import { UnitBackfillService } from '../src/stock/unit-backfill.service';
import {
  asTenant,
  bearer,
  catalogOf,
  createTestApp,
  registerTenant,
  type RegisteredTenant,
  tamper,
  type TenantCatalog,
  type TestApp,
  uniqueEmail,
  withoutGeoCheck,
} from './helpers';
import { loadTestEnv } from './load-test-env';

const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date());

/**
 * Phase 45, F1: the database refuses to change or delete a validated sale, its lines, an avoir
 * or a versement. Raw SQL goes through the app Prisma client (role erp_app, system context,
 * past RLS) like a buggy script or an attacker holding the app credentials would.
 */
describe('fiscal lock (phase 45 F1)', () => {
  let t: TestApp;
  let a: RegisteredTenant;
  let b: RegisteredTenant;
  let cat: TenantCatalog;
  let seq = 0;
  let sellerOne: { id: string };
  let sellerTwo: { id: string };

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
    patch: (url: string, body: object) =>
      t
        .http()
        .patch(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
  });

  interface Item {
    id: string;
    piece: string;
    carton: string;
  }

  /** A product sold by the carton of 24, with stock. */
  async function product(
    who: RegisteredTenant,
    stock = 480,
    catalog: TenantCatalog = cat,
  ): Promise<Item> {
    const piece = catalog.units['PIECE']!.id;
    const carton = catalog.units['CARTON']!.id;
    const res = await as(who)
      .post(
        '/products',
        {
          reference: `FL-${Date.now()}-${++seq}`,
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
    return { id, piece, carton };
  }

  const client = async (who: RegisteredTenant = a) =>
    (
      await as(who)
        .post('/clients', { code: `FL${++seq}`, name: `Client ${seq}` }, null)
        .expect(201)
    ).body as ClientDto;

  const cartons = (p: Item, qty: string) => ({ productId: p.id, unitId: p.carton, qty });

  const quick = (body: object, who: RegisteredTenant = a, key: string | null = randomUUID()) =>
    as(who).post('/sales/quick', { documentDate: TODAY, ...body }, key);

  const seller = async (who: RegisteredTenant): Promise<{ id: string }> => {
    const user = await asTenant(who.tenantId, async () =>
      t.prisma.db.user.create({
        data: {
          tenantId: who.tenantId,
          email: uniqueEmail('seller'),
          passwordHash: await argon2.hash('Password123!'),
          fullName: `Seller ${++seq}`,
          role: 'SELLER',
        },
      }),
    );
    return { id: user.id };
  };

  /** A validated BL on credit with a payment taken at sale time. */
  const validatedSale = async (opts: { paid?: string; mode?: string } = {}) => {
    const p = await product(a);
    const c = await client();
    const res = (
      await quick({
        clientId: c.id,
        lines: [cartons(p, '2')],
        ...(opts.paid ? { paidAmount: opts.paid, paymentMode: opts.mode ?? 'ESPECES' } : {}),
      }).expect(201)
    ).body as SaleResultDto;
    return { sale: res.sale, p, c };
  };

  /** Runs raw SQL and returns the error it raised (fails the test when nothing is raised). */
  const refused = async (run: () => Promise<unknown>): Promise<unknown> => {
    const err = await run().then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).not.toBeNull();
    expect(isDocumentLockedError(err)).toBe(true);
    return err;
  };

  const lockedUpdate = (sql: string, id: string) =>
    refused(() =>
      tenantContext.runAsSystem(() =>
        t.prisma.db.$executeRawUnsafe(sql.replace('$ID', `'${id}'::uuid`)),
      ),
    );

  const rows = async <R>(sql: string): Promise<R[]> =>
    tenantContext.runAsSystem(() => t.prisma.db.$queryRawUnsafe<R[]>(sql));

  beforeAll(async () => {
    t = await createTestApp();
    a = await registerTenant(t, 'Verrou A', { activity: Activity.DISTRIBUTEUR });
    b = await registerTenant(t, 'Verrou B', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, a);
    cat = await catalogOf(t, a);
    sellerOne = await seller(a);
    sellerTwo = await seller(a);
  });
  afterAll(() => t.close());

  describe('refused writes on a validated sale', () => {
    it.each([
      ['totalTtc', `"totalTtc" = 1`],
      ['totalHt', `"totalHt" = 1`],
      ['timbre', `"timbre" = 5`],
      ['documentDate', `"documentDate" = '2020-01-01'`],
      ['number', `"number" = 'BL-2020-000001'`],
      ['clientId', `"clientId" = NULL`],
      ['clientSnapshot', `"clientSnapshot" = '{"name":"autre"}'::jsonb`],
      ['paidAmount', `"paidAmount" = 1`],
      ['type', `"type" = 'FACTURE'`],
      ['validatedAt', `"validatedAt" = now() - interval '9 days'`],
      ['status back to DRAFT', `"status" = 'DRAFT'`],
      ['warehouseId already set', `"warehouseId" = NULL`],
    ])('UPDATE %s', async (_name, set) => {
      const { sale } = await validatedSale();
      const err = (await lockedUpdate(`UPDATE sales SET ${set} WHERE id = $ID`, sale.id)) as Error;
      expect(String(err.message)).toContain('Fiscal lock');
      expect(String(err.message)).toContain(sale.number!);
      const [row] = await rows<{ totalTtc: string; status: string }>(
        `SELECT "totalTtc"::text, status::text FROM sales WHERE id = '${sale.id}'::uuid`,
      );
      expect(row).toMatchObject({ totalTtc: sale.totalTtc, status: 'VALIDATED' });
    });

    it('cancel columns cannot be set without cancelling, nor a partial cancel', async () => {
      const { sale } = await validatedSale();
      await lockedUpdate(`UPDATE sales SET "cancelReason" = 'x' WHERE id = $ID`, sale.id);
      await lockedUpdate(`UPDATE sales SET status = 'CANCELLED' WHERE id = $ID`, sale.id);
      await lockedUpdate(
        `UPDATE sales SET status = 'CANCELLED', "cancelReason" = 'x' WHERE id = $ID`,
        sale.id,
      );
    });

    it('DELETE a validated sale', async () => {
      const { sale } = await validatedSale();
      await lockedUpdate(`DELETE FROM sales WHERE id = $ID`, sale.id);
    });

    it('a cancelled sale is frozen, apart from a no-op on version and updatedAt', async () => {
      const { sale } = await validatedSale();
      await as(a).post(`/sales/${sale.id}/cancel`, { reason: 'erreur de saisie' }).expect(200);
      await lockedUpdate(`UPDATE sales SET "totalTtc" = 1 WHERE id = $ID`, sale.id);
      await lockedUpdate(`UPDATE sales SET "cancelReason" = 'autre' WHERE id = $ID`, sale.id);
      await lockedUpdate(`UPDATE sales SET status = 'VALIDATED' WHERE id = $ID`, sale.id);
      await lockedUpdate(`DELETE FROM sales WHERE id = $ID`, sale.id);
      const noop = await tenantContext.runAsSystem(() =>
        t.prisma.db.$executeRawUnsafe(
          `UPDATE sales SET version = version, "updatedAt" = now() WHERE id = '${sale.id}'::uuid`,
        ),
      );
      expect(noop).toBe(1);
    });

    it('a draft is free: edit by SQL and delete', async () => {
      const draft = (
        await as(a).post('/sales', { documentDate: TODAY, lines: [] }, null).expect(201)
      ).body as SaleDto;
      await tamper(t)`UPDATE sales SET note = 'ok', "totalTtc" = 5 WHERE id = ${draft.id}::uuid`;
      const n = await tamper(t)`DELETE FROM sales WHERE id = ${draft.id}::uuid`;
      expect(n).toBe(1);
    });
  });

  describe('refused writes on lines, avoirs and versements', () => {
    it('sale_lines: update, delete and insert on a validated sale', async () => {
      const { sale, p } = await validatedSale();
      const lineId = sale.lines[0]!.id;
      await lockedUpdate(`UPDATE sale_lines SET "unitPriceHt" = 1 WHERE id = $ID`, lineId);
      await lockedUpdate(`UPDATE sale_lines SET qty = 99 WHERE id = $ID`, lineId);
      await lockedUpdate(`DELETE FROM sale_lines WHERE id = $ID`, lineId);
      await refused(() =>
        tenantContext.runAsSystem(() =>
          t.prisma.db.$executeRawUnsafe(`
            INSERT INTO sale_lines (id, "tenantId", "saleId", position, "productId", "unitId", designation,
              "unitCode", "factorToBase", qty, "qtyBase", "unitPriceHt", "tvaRate", "lineHt")
            SELECT gen_random_uuid(), "tenantId", "saleId", 9, "productId", "unitId", 'ajout',
              "unitCode", 1, 1, 1, 100, 19, 100
            FROM sale_lines WHERE id = '${lineId}'::uuid`),
        ),
      );
      expect(sale.lines[0]!.productId).toBe(p.id);
    });

    it('sale_lines: a line of a cancelled sale is locked too', async () => {
      const { sale } = await validatedSale();
      await as(a).post(`/sales/${sale.id}/cancel`, { reason: 'erreur' }).expect(200);
      await lockedUpdate(`UPDATE sale_lines SET qty = 99 WHERE id = $ID`, sale.lines[0]!.id);
    });

    it('sale_lines: moving a draft line onto a validated sale is refused', async () => {
      const { sale } = await validatedSale();
      const p = await product(a);
      const draft = (
        await as(a)
          .post('/sales', { documentDate: TODAY, lines: [cartons(p, '1')] }, null)
          .expect(201)
      ).body as SaleDto;
      await lockedUpdate(
        `UPDATE sale_lines SET "saleId" = '${sale.id}'::uuid WHERE id = $ID`,
        draft.lines[0]!.id,
      );
    });

    it('sale_returns and their lines are append-only', async () => {
      const { sale } = await validatedSale();
      const res = (
        await as(a)
          .post(`/sales/${sale.id}/returns`, {
            disposition: 'RESTOCK',
            reason: 'retour client',
            lines: [{ saleLineId: sale.lines[0]!.id, qty: '1' }],
          })
          .expect(201)
      ).body as SaleResultDto;
      const ret = res.sale.returns[0]!;
      await lockedUpdate(`UPDATE sale_returns SET "totalTtc" = 1 WHERE id = $ID`, ret.id);
      await lockedUpdate(`UPDATE sale_returns SET reason = 'autre' WHERE id = $ID`, ret.id);
      await lockedUpdate(`DELETE FROM sale_returns WHERE id = $ID`, ret.id);
      const [line] = await rows<{ id: string }>(
        `SELECT id FROM sale_return_lines WHERE "returnId" = '${ret.id}'::uuid`,
      );
      await lockedUpdate(`UPDATE sale_return_lines SET qty = 9 WHERE id = $ID`, line!.id);
      await lockedUpdate(`DELETE FROM sale_return_lines WHERE id = $ID`, line!.id);
    });

    it('payments: amount, number, client, mode and DELETE are refused', async () => {
      const c = await client();
      const pay = (await as(a).post('/payments', { clientId: c.id, amount: '500' }).expect(201))
        .body as PaymentDto;
      await lockedUpdate(`UPDATE payments SET amount = 1 WHERE id = $ID`, pay.id);
      await lockedUpdate(`UPDATE payments SET number = 'VER-X' WHERE id = $ID`, pay.id);
      await lockedUpdate(`UPDATE payments SET mode = 'VIREMENT' WHERE id = $ID`, pay.id);
      await lockedUpdate(`UPDATE payments SET "clientId" = NULL WHERE id = $ID`, pay.id);
      await lockedUpdate(
        `UPDATE payments SET "receivedAt" = now() - interval '9 days' WHERE id = $ID`,
        pay.id,
      );
      await lockedUpdate(`UPDATE payments SET status = 'BOUNCED' WHERE id = $ID`, pay.id);
      await lockedUpdate(`DELETE FROM payments WHERE id = $ID`, pay.id);
    });

    it('payments: a cancelled payment cannot be revived or edited', async () => {
      const c = await client();
      const pay = (await as(a).post('/payments', { clientId: c.id, amount: '500' }).expect(201))
        .body as PaymentDto;
      await as(a).post(`/payments/${pay.id}/cancel`, { reason: 'erreur' }).expect(200);
      await lockedUpdate(`UPDATE payments SET status = 'VALID' WHERE id = $ID`, pay.id);
      await lockedUpdate(`UPDATE payments SET "cancelReason" = 'autre' WHERE id = $ID`, pay.id);
      await lockedUpdate(`UPDATE payments SET status = 'BOUNCED' WHERE id = $ID`, pay.id);
    });

    it('the tenant extension refuses Prisma updates of avoirs', async () => {
      const { sale } = await validatedSale();
      const res = (
        await as(a)
          .post(`/sales/${sale.id}/returns`, {
            disposition: 'RESTOCK',
            reason: 'retour client',
            lines: [{ saleLineId: sale.lines[0]!.id, qty: '1' }],
          })
          .expect(201)
      ).body as SaleResultDto;
      await expect(
        asTenant(a.tenantId, () =>
          t.prisma.db.saleReturn.update({
            where: { id: res.sale.returns[0]!.id },
            data: { reason: 'autre' },
          }),
        ),
      ).rejects.toThrow('append-only');
    });
  });

  describe('the API maps a lock to 409 DOCUMENT_LOCKED', () => {
    it('turns the trigger error into a clean 409, not a 500', async () => {
      const { sale } = await validatedSale();
      const err = await lockedUpdate(`UPDATE sales SET "totalTtc" = 1 WHERE id = $ID`, sale.id);
      let status = 0;
      let body: unknown;
      const res = {
        status(s: number) {
          status = s;
          return this;
        },
        setHeader: () => undefined,
        json(b: unknown) {
          body = b;
        },
      };
      const host = {
        switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ id: 'req-1' }) }),
      } as unknown as ArgumentsHost;
      new AllExceptionsFilter().catch(err, host);
      expect(status).toBe(409);
      expect(body).toMatchObject({ code: ErrorCode.DOCUMENT_LOCKED });
    });
  });

  describe('every legitimate flow still passes', () => {
    it('draft edit, validate, cancel', async () => {
      const p = await product(a);
      const c = await client();
      const draft = (
        await as(a)
          .post('/sales', { documentDate: TODAY, clientId: c.id, lines: [cartons(p, '1')] }, null)
          .expect(201)
      ).body as SaleDto;
      const edited = (
        await as(a)
          .put(`/sales/${draft.id}`, {
            documentDate: TODAY,
            clientId: c.id,
            lines: [cartons(p, '2')],
            version: draft.version,
          })
          .expect(200)
      ).body as SaleDto;
      expect(edited.totalTtc).toBe('5474.00');
      const v = (await as(a).post(`/sales/${draft.id}/validate`, {}).expect(200))
        .body as SaleResultDto;
      expect(v.sale.status).toBe('VALIDATED');
      await as(a).post(`/sales/${draft.id}/cancel`, { reason: 'erreur' }).expect(200);
      const [row] = await rows<{ status: string; cancelReason: string; cancelledBy: string }>(
        `SELECT status::text, "cancelReason", "cancelledBy"::text FROM sales WHERE id = '${draft.id}'::uuid`,
      );
      expect(row).toMatchObject({ status: 'CANCELLED', cancelReason: 'erreur' });
      expect(row!.cancelledBy).not.toBeNull();
    });

    it('quick sale with a payment, then cancel reverses the payment', async () => {
      const { sale } = await validatedSale({ paid: '1000' });
      await as(a).post(`/sales/${sale.id}/cancel`, { reason: 'erreur' }).expect(200);
      const pays = await rows<{ status: string }>(
        `SELECT status::text FROM payments WHERE "saleId" = '${sale.id}'::uuid`,
      );
      expect(pays.map((x) => x.status)).toEqual(['CANCELLED']);
    });

    it('avoir (full and partial) on a validated sale', async () => {
      const { sale } = await validatedSale();
      const res = (
        await as(a)
          .post(`/sales/${sale.id}/returns`, {
            disposition: 'RESTOCK',
            reason: 'retour client',
            lines: [{ saleLineId: sale.lines[0]!.id, qty: '1' }],
          })
          .expect(201)
      ).body as SaleResultDto;
      expect(res.sale.returns[0]!.number).toMatch(/^AV-/);
    });

    it('BL from a commande (draft, then validate)', async () => {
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
      const bl = (await as(a).get(`/sales/${res.sale.id}`).expect(200)).body as SaleDto;
      expect(bl).toMatchObject({ status: 'VALIDATED', type: 'BL' });
      expect(bl.number).toMatch(/^BL-/);
    });

    it('facture from BLs, its replay, and the cancel that un-groups the BLs', async () => {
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
      const first = (await as(a).post('/invoices/from-bls', body, key).expect(201))
        .body as SaleResultDto;
      const replay = (await as(a).post('/invoices/from-bls', body, key).expect(201))
        .body as SaleResultDto;
      expect(replay.sale.id).toBe(first.sale.id);
      expect(first.sale).toMatchObject({ type: 'FACTURE', status: 'VALIDATED' });
      expect(first.sale.number).toMatch(/^FAC-/);
      expect(first.sale.lines).toHaveLength(2);
      const [fac] = await rows<{ validatedBy: string | null; validatedAt: string | null }>(
        `SELECT "validatedBy"::text, "validatedAt"::text FROM sales WHERE id = '${first.sale.id}'::uuid`,
      );
      expect(fac!.validatedBy).not.toBeNull();
      expect(fac!.validatedAt).not.toBeNull();
      const count = await rows<{ n: number }>(
        `SELECT count(*)::int AS n FROM sales WHERE "invoiceId" = '${first.sale.id}'::uuid`,
      );
      expect(count[0]!.n).toBe(2);
      // The facture's lines are locked once it is validated.
      await lockedUpdate(`UPDATE sale_lines SET qty = 9 WHERE id = $ID`, first.sale.lines[0]!.id);

      await as(a).post(`/sales/${first.sale.id}/cancel`, { reason: 'erreur' }).expect(200);
      const after = await rows<{ n: number }>(
        `SELECT count(*)::int AS n FROM sales WHERE "invoiceId" = '${first.sale.id}'::uuid`,
      );
      expect(after[0]!.n).toBe(0);
    });

    it('two facture-from-BLs in parallel on the same BLs: one facture, one business refusal', async () => {
      const p = await product(a);
      const c = await client();
      const bl = async () =>
        (
          (await quick({ clientId: c.id, lines: [cartons(p, '1')] }).expect(201))
            .body as SaleResultDto
        ).sale;
      const [bl1, bl2] = [await bl(), await bl()];
      const body = { saleIds: [bl1.id, bl2.id], documentDate: TODAY };
      const [r1, r2] = await Promise.all([
        as(a).post('/invoices/from-bls', body, randomUUID()),
        as(a).post('/invoices/from-bls', body, randomUUID()),
      ]);
      const statuses = [r1.status, r2.status].sort();
      expect(statuses).toEqual([201, 409]);
      const loser = r1.status === 409 ? r1 : r2;
      expect(loser.body).toMatchObject({ code: ErrorCode.INVOICE_SOURCES_INVALID });
      expect(loser.body).not.toMatchObject({ code: ErrorCode.DOCUMENT_LOCKED });
      const winner = (r1.status === 201 ? r1 : r2).body as SaleResultDto;
      expect(winner.sale).toMatchObject({ type: 'FACTURE', status: 'VALIDATED' });
      expect(winner.sale.lines).toHaveLength(2);
      const grouped = await rows<{ n: number }>(
        `SELECT count(*)::int AS n FROM sales WHERE "invoiceId" = '${winner.sale.id}'::uuid`,
      );
      expect(grouped[0]!.n).toBe(2);
      // No orphan facture: every FACTURE of this client is validated.
      const factures = await rows<{ status: string }>(
        `SELECT status::text FROM sales WHERE "clientId" = '${c.id}'::uuid AND type = 'FACTURE'`,
      );
      expect(factures.map((f) => f.status)).toEqual(['VALIDATED']);
    });

    it('two parallel cancels of the same validated sale: one wins, one cancel recorded', async () => {
      const { sale } = await validatedSale({ paid: '500' });
      const [r1, r2] = await Promise.all([
        as(a).post(`/sales/${sale.id}/cancel`, { reason: 'erreur 1' }),
        as(a).post(`/sales/${sale.id}/cancel`, { reason: 'erreur 2' }),
      ]);
      expect([r1.status, r2.status].sort()).toEqual([200, 409]);
      const loser = r1.status === 409 ? r1 : r2;
      expect((loser.body as { code: string }).code).not.toBe(ErrorCode.DOCUMENT_LOCKED);
      expect((loser.body as { code: string }).code).toBe(ErrorCode.SALE_NOT_VALIDATED);
      const [row] = await rows<{ status: string }>(
        `SELECT status::text FROM sales WHERE id = '${sale.id}'::uuid`,
      );
      expect(row!.status).toBe('CANCELLED');
      const logs = await rows<{ n: number }>(
        `SELECT count(*)::int AS n FROM audit_logs WHERE "entityId" = '${sale.id}' AND action = 'SALE_CANCELLED'`,
      );
      expect(logs[0]!.n).toBe(1);
    });

    it('seller reassign, collector reassign, payment cancel and bounce', async () => {
      const { sale, c } = await validatedSale({ paid: '500' });
      await as(a)
        .patch(`/sales/${sale.id}/seller`, { sellerId: sellerOne.id, reason: 'mauvais vendeur' })
        .expect(200);
      await as(a)
        .patch(`/sales/${sale.id}/seller`, { sellerId: sellerTwo.id, reason: 'encore' })
        .expect(200);
      const [moved] = await rows<{ sellerId: string }>(
        `SELECT "sellerId"::text FROM sales WHERE id = '${sale.id}'::uuid`,
      );
      expect(moved!.sellerId).toBe(sellerTwo.id);

      const pay = (await as(a).post('/payments', { clientId: c.id, amount: '300' }).expect(201))
        .body as PaymentDto;
      await as(a)
        .patch(`/payments/${pay.id}/collector`, { collectedBy: sellerOne.id, reason: 'Karim' })
        .expect(200);
      await as(a).post(`/payments/${pay.id}/cancel`, { reason: 'erreur' }).expect(200);

      const cheque = (
        await as(a)
          .post('/payments', {
            clientId: c.id,
            amount: '700',
            mode: 'CHEQUE',
            reference: '0001',
            bank: 'BNA',
            dueDate: '2026-12-31',
          })
          .expect(201)
      ).body as PaymentDto;
      await as(a).post(`/payments/${cheque.id}/bounce`, { reason: 'sans provision' }).expect(200);
      const [bounced] = await rows<{ status: string; bouncedBy: string | null }>(
        `SELECT status::text, "bouncedBy"::text FROM payments WHERE id = '${cheque.id}'::uuid`,
      );
      expect(bounced!.status).toBe('BOUNCED');
      expect(bounced!.bouncedBy).not.toBeNull();
    });

    it('treasury and unit backfills fill old rows (null columns) and change nothing else', async () => {
      const old = await registerTenant(t, 'Verrou Anciennes lignes', {
        activity: Activity.DISTRIBUTEUR,
      });
      const c = await client(old);
      // An old versement written before the cash accounts existed: no cashAccountId.
      await tamper(t)`
        INSERT INTO payments (id, "tenantId", number, "clientId", amount, mode, "receivedAt", "updatedAt", "warehouseId")
        VALUES (gen_random_uuid(), ${old.tenantId}::uuid, 'VER-OLD-1', ${c.id}::uuid, 900, 'ESPECES',
                '2026-03-10T10:00:00Z'::timestamptz, now(),
                (SELECT id FROM warehouses WHERE "tenantId" = ${old.tenantId}::uuid AND "isDefault"))`;
      const treasury = await t.app.get(TreasuryBackfillService).run();
      expect(treasury.linked).toBeGreaterThanOrEqual(1);
      const [pay] = await rows<{ cashAccountId: string | null; amount: string }>(
        `SELECT "cashAccountId"::text, amount::text FROM payments
         WHERE "tenantId" = '${old.tenantId}'::uuid AND number = 'VER-OLD-1'`,
      );
      expect(pay).toMatchObject({ amount: '900.00' });
      expect(pay!.cashAccountId).not.toBeNull();

      const units = await t.app.get(UnitBackfillService).run({ tenantIds: [old.tenantId] });
      expect(units.balancesBefore).toBe(units.balancesAfter);

      // cashAccountId: already set, so another value is refused.
      await lockedUpdate(
        `UPDATE payments SET "cashAccountId" = NULL WHERE "tenantId" = '${old.tenantId}'::uuid AND number = 'VER-OLD-1' AND id = $ID`,
        (
          await rows<{ id: string }>(
            `SELECT id::text FROM payments WHERE "tenantId" = '${old.tenantId}'::uuid AND number = 'VER-OLD-1'`,
          )
        )[0]!.id,
      );
    }, 120_000);
  });

  describe('warehouseId on an old sale', () => {
    it('may be filled once (null to set), never changed (rolled back, owner connection)', async () => {
      const { sale } = await validatedSale();
      const [wh] = await rows<{ id: string }>(
        `SELECT id::text FROM warehouses WHERE "tenantId" = '${a.tenantId}'::uuid AND "isDefault"`,
      );
      const owner = new pg.Client({ connectionString: loadTestEnv().owner });
      await owner.connect();
      try {
        await owner.query('BEGIN');
        // The CHECK sales_warehouse_when_not_draft_check forbids a null dépôt since the contract
        // release: lift it inside this rolled-back transaction to reproduce an old row.
        await owner.query('ALTER TABLE sales DROP CONSTRAINT sales_warehouse_when_not_draft_check');
        await owner.query('SET LOCAL session_replication_role = replica');
        await owner.query(`UPDATE sales SET "warehouseId" = NULL WHERE id = $1::uuid`, [sale.id]);
        await owner.query('SET LOCAL session_replication_role = origin');
        const filled = await owner.query(
          `UPDATE sales SET "warehouseId" = $2::uuid WHERE id = $1::uuid`,
          [sale.id, wh!.id],
        );
        expect(filled.rowCount).toBe(1);
        const err = await owner
          .query(`UPDATE sales SET "warehouseId" = NULL WHERE id = $1::uuid`, [sale.id])
          .then(
            () => null,
            (e: unknown) => e,
          );
        expect((err as { code?: string } | null)?.code).toBe('FL001');
      } finally {
        await owner.query('ROLLBACK');
        await owner.end();
      }
    });
  });

  describe('tenant isolation is unchanged', () => {
    it("tenant B cannot read or write tenant A's validated sale", async () => {
      const { sale } = await validatedSale();
      await as(b).get(`/sales/${sale.id}`).expect(404);
      await as(b).post(`/sales/${sale.id}/cancel`, { reason: 'intrus' }).expect(404);
      const seen = await asTenant(b.tenantId, () =>
        t.prisma.db.sale.findMany({ where: { id: sale.id } }),
      );
      expect(seen).toHaveLength(0);
      const [row] = await rows<{ status: string }>(
        `SELECT status::text FROM sales WHERE id = '${sale.id}'::uuid`,
      );
      expect(row!.status).toBe('VALIDATED');
    });
  });

  describe('locked by default', () => {
    it('a column added later is locked on a validated sale, even for the owner role', async () => {
      const { sale } = await validatedSale();
      const owner = new pg.Client({ connectionString: loadTestEnv().owner });
      await owner.connect();
      try {
        await owner.query('BEGIN');
        await owner.query('ALTER TABLE sales ADD COLUMN tmp_lock_probe int');
        const err = await owner
          .query(`UPDATE sales SET tmp_lock_probe = 1 WHERE id = $1::uuid`, [sale.id])
          .then(
            () => null,
            (e: unknown) => e,
          );
        expect(err).not.toBeNull();
        expect((err as { code?: string }).code).toBe('FL001');
        expect(String((err as Error).message)).toContain('Fiscal lock');
      } finally {
        await owner.query('ROLLBACK');
        await owner.end();
      }
      const cols = await rows<{ n: number }>(
        `SELECT count(*)::int AS n FROM information_schema.columns
         WHERE table_name = 'sales' AND column_name = 'tmp_lock_probe'`,
      );
      expect(cols[0]!.n).toBe(0);
    });
  });
});
