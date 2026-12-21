import { randomUUID } from 'node:crypto';
import {
  addDays,
  type AgingReportDto,
  type ClientDto,
  type ClientsToRemindDto,
  type PaymentDto,
  type SaleResultDto,
} from '@erp/shared';
import { AgingService } from '../src/credit/aging.service';
import {
  asTenant,
  bearer,
  catalogOf,
  createProduct,
  createTestApp,
  registerTenant,
  type RegisteredTenant,
  type TenantCatalog,
  type TestApp,
} from './helpers';
import { closeOwnerFixturePool, ownerTamper } from './owner-fixture';

const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date());
const YESTERDAY = addDays(TODAY, -1);
const noon = (daysAgo: number) => new Date(`${addDays(TODAY, -daysAgo)}T12:00:00+01:00`);

/**
 * Which documents the balance âgée still counts: the SQL sends only those with something
 * left, so paid, returned, later cancelled or bounced and grouped ones are pinned here.
 * A carton sale of 2 is 5 474 TTC.
 */
describe('balance âgée documents', () => {
  let t: TestApp;
  let a: RegisteredTenant;
  let b: RegisteredTenant;
  let catA: TenantCatalog;
  let catB: TenantCatalog;
  let seq = 0;

  const post = (who: RegisteredTenant, url: string, body: object) =>
    t
      .http()
      .post(url)
      .set(...bearer(who.auth.accessToken))
      .set('Idempotency-Key', randomUUID())
      .send(body);
  const get = async <T>(who: RegisteredTenant, url: string) =>
    (
      await t
        .http()
        .get(url)
        .set(...bearer(who.auth.accessToken))
        .expect(200)
    ).body as T;

  const client = async (who: RegisteredTenant = a) =>
    (await post(who, '/clients', { code: `AD${++seq}`, name: `Client âge ${seq}` }).expect(201))
      .body as ClientDto;

  /** A sale of `daysAgo` days back: document, validation and ledger are all dated then. */
  const sell = async (
    clientId: string,
    daysAgo: number,
    extra: object = {},
    who: RegisteredTenant = a,
    cat: TenantCatalog = catA,
  ) => {
    const p = await createProduct(t, who, cat);
    const { sale } = (
      await post(who, '/sales/quick', {
        documentDate: TODAY,
        clientId,
        lines: [{ productId: p.id, unitId: p.cartonUnitId, qty: '2', unitPriceHt: '2300' }],
        ...extra,
      }).expect(201)
    ).body as SaleResultDto;
    await ownerTamper`UPDATE sales SET "documentDate" = ${addDays(TODAY, -daysAgo)}::date,
      "validatedAt" = ${noon(daysAgo)} WHERE id = ${sale.id}::uuid`;
    await ownerTamper`UPDATE client_ledger_entries SET "createdAt" = ${noon(daysAgo)}
      WHERE "clientId" = ${clientId}::uuid AND ("refId" = ${sale.id}::uuid OR type = 'PAYMENT')
        AND "createdAt" > ${noon(1)}`;
    await ownerTamper`UPDATE payments SET "receivedAt" = ${noon(daysAgo)}
      WHERE "saleId" = ${sale.id}::uuid`;
    return sale;
  };

  const rowOf = async (clientId: string, asOf = TODAY, who: RegisteredTenant = a) =>
    (await get<AgingReportDto>(who, `/reports/aging?asOf=${asOf}`)).rows.find(
      (r) => r.party.id === clientId,
    );
  const oldestUnpaid = (clientId: string, who: RegisteredTenant = a) =>
    asTenant(who.tenantId, () => t.app.get(AgingService).oldestUnpaid(clientId));
  const toRemind = async (who: RegisteredTenant = a) =>
    (await get<ClientsToRemindDto>(who, '/clients/to-remind')).items;

  beforeAll(async () => {
    t = await createTestApp();
    a = await registerTenant(t, 'Âge A');
    b = await registerTenant(t, 'Âge B');
    catA = await catalogOf(t, a);
    catB = await catalogOf(t, b);
  });
  afterAll(async () => {
    await closeOwnerFixturePool();
    await t.close();
  });

  it('leaves out paid and fully returned documents, keeps what is left of the others', async () => {
    const c = await client();
    await sell(c.id, 100, { paidAmount: '5474' });
    const returned = await sell(c.id, 80);
    await post(a, `/sales/${returned.id}/returns`, {
      disposition: 'RESTOCK',
      reason: 'invendus',
      lines: [{ saleLineId: returned.lines[0]!.id, qty: '2' }],
    }).expect(201);
    await sell(c.id, 45, { paidAmount: '2474' });

    expect(await rowOf(c.id)).toMatchObject({
      balance: '3000.00',
      buckets: { d0_30: '0.00', d31_60: '3000.00', d61_90: '0.00', d90: '0.00' },
      oldestDays: 45,
    });
    expect(await oldestUnpaid(c.id)).toBe(addDays(TODAY, -45));
    expect((await toRemind()).find((i) => i.client.id === c.id)).toMatchObject({
      balance: '3000.00',
      oldestDays: 45,
    });
  });

  it('a sale cancelled after asOf still counted then', async () => {
    const c = await client();
    // Cancelled today (only possible on its validation day), then dated back.
    const sale = await sell(c.id, 0);
    await post(a, `/sales/${sale.id}/cancel`, { reason: 'erreur' }).expect(200);
    await ownerTamper`UPDATE sales SET "documentDate" = ${addDays(TODAY, -40)}::date,
      "validatedAt" = ${noon(40)} WHERE id = ${sale.id}::uuid`;
    await ownerTamper`UPDATE client_ledger_entries SET "createdAt" = ${noon(40)}
      WHERE "refId" = ${sale.id}::uuid AND type = 'SALE'`;

    expect(await rowOf(c.id, YESTERDAY)).toMatchObject({ balance: '5474.00', oldestDays: 39 });
    expect(await rowOf(c.id)).toBeUndefined();
    expect(await oldestUnpaid(c.id)).toBeNull();
  });

  it('a cheque bounced after asOf still paid then', async () => {
    const c = await client();
    await sell(c.id, 40);
    const payment = (
      await post(a, '/payments', {
        clientId: c.id,
        amount: '5000',
        mode: 'CHEQUE',
        reference: 'CHQ-AD',
        bank: 'BNA',
      }).expect(201)
    ).body as PaymentDto;
    await ownerTamper`UPDATE payments SET "receivedAt" = ${noon(5)} WHERE id = ${payment.id}::uuid`;
    await ownerTamper`UPDATE client_ledger_entries SET "createdAt" = ${noon(5)}
      WHERE "refId" = ${payment.id}::uuid`;
    await post(a, `/payments/${payment.id}/bounce`, { reason: 'sans provision' }).expect(200);

    expect(await rowOf(c.id, YESTERDAY)).toMatchObject({
      balance: '474.00',
      buckets: { d31_60: '474.00' },
    });
    expect(await rowOf(c.id)).toMatchObject({
      balance: '5474.00',
      buckets: { d31_60: '5474.00' },
    });
  });

  it('counts the BLs of a grouped facture, not the facture', async () => {
    const c = await client();
    const first = await sell(c.id, 50);
    const second = await sell(c.id, 50);
    await post(a, '/invoices/from-bls', {
      saleIds: [first.id, second.id],
      documentDate: TODAY,
    }).expect(201);

    expect(await rowOf(c.id)).toMatchObject({
      balance: '10948.00',
      buckets: { d0_30: '0.00', d31_60: '10948.00' },
      oldestDays: 50,
    });
  });

  it('keeps each tenant to its own documents', async () => {
    const mine = await client();
    const theirs = await client(b);
    await sell(mine.id, 35);
    await sell(theirs.id, 70, {}, b, catB);

    expect(await rowOf(theirs.id, TODAY, a)).toBeUndefined();
    expect(await rowOf(mine.id, TODAY, b)).toBeUndefined();
    expect(await rowOf(theirs.id, TODAY, b)).toMatchObject({ balance: '5474.00', oldestDays: 70 });
    expect(await oldestUnpaid(mine.id, b)).toBeNull();
    expect((await toRemind(b)).map((i) => i.client.id)).toEqual([theirs.id]);
  });
});
