/**
 * A slow database (staging after a reboot): the business transactions outlive Prisma's 5 s
 * default, and one that still expires answers 503 SERVER_BUSY with nothing written.
 */
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { PinoLogger } from 'nestjs-pino';
import { symbols } from 'pino';
import {
  algiersDay,
  ErrorCode,
  type ClientDto,
  type PurchaseDto,
  type SaleResultDto,
  type SupplierDto,
} from '@erp/shared';
import { BUSINESS_TX } from '../src/prisma/business-tx';
import { StockService } from '../src/stock/stock.service';
import { CashLedgerService } from '../src/treasury/cash-ledger.service';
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

const TODAY = algiersDay();

describe('transaction timeouts', () => {
  jest.setTimeout(60_000);
  let t: TestApp;
  let who: RegisteredTenant;
  let cat: TenantCatalog;
  const lines: string[] = [];
  const level = process.env['LOG_LEVEL'];

  const post = (url: string, body: object = {}, key: string = randomUUID()) =>
    t
      .http()
      .post(url)
      .set(...bearer(who.auth.accessToken))
      .set('Idempotency-Key', key)
      .send(body);

  /** Delays one method inside the transaction, then runs the real one. */
  function slowDown<T extends object>(service: T, method: keyof T & string, ms: number) {
    const target = service as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const real = target[method]!.bind(service);
    return jest.spyOn(target, method).mockImplementation(async (...args: unknown[]) => {
      await sleep(ms);
      return real(...args);
    });
  }

  interface SlowLine {
    msg: string;
    totalMs: number;
    steps: Record<string, number>;
  }
  const slowSaleLines = (): SlowLine[] =>
    lines.map((l) => JSON.parse(l) as SlowLine).filter((l) => l.msg === 'Slow sale validation');

  async function stocked() {
    const product = await createProduct(t, who, cat);
    await post('/stock/opening', {
      lines: [{ productId: product.id, unitId: product.baseUnitId, qty: '10', unitCost: '80' }],
    }).expect(201);
    const client = (
      await post('/clients', { code: randomUUID().slice(0, 8), name: 'Client lent' }).expect(201)
    ).body as ClientDto;
    const body = {
      documentDate: TODAY,
      clientId: client.id,
      lines: [{ productId: product.id, unitId: product.baseUnitId, qty: '2', unitPriceHt: '100' }],
    };
    return { product, client, body };
  }

  /** Everything a sale of this product and client leaves behind. */
  const written = (productId: string, clientId: string) =>
    asTenant(who.tenantId, async () => ({
      sales: await t.prisma.db.sale.count({ where: { clientId } }),
      movements: await t.prisma.db.stockMovement.count({ where: { productId, type: 'SALE' } }),
      entries: await t.prisma.db.clientLedgerEntry.count({ where: { clientId } }),
      journal: await t.prisma.db.fiscalJournal.count(),
      numbers: (await t.prisma.db.documentSequence.findMany({ where: { docType: 'BL' } })).reduce(
        (sum, s) => sum + s.lastNumber,
        0,
      ),
    }));

  beforeAll(async () => {
    // The warn line is read from pino's own stream: what the server would really print.
    process.env['LOG_LEVEL'] = 'warn';
    t = await createTestApp();
    const stream = (PinoLogger.root as unknown as Record<symbol, { write(s: string): void }>)[
      symbols.streamSym
    ]!;
    jest.spyOn(stream, 'write').mockImplementation((line: string) => void lines.push(line));
    who = await registerTenant(t, 'Base lente');
    cat = await catalogOf(t, who);
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    process.env['LOG_LEVEL'] = level;
    await t.close();
  });

  it('a sale that takes 6 s succeeds, once, and says which step was slow', async () => {
    const { product, client, body } = await stocked();
    const before = await written(product.id, client.id);
    lines.length = 0;
    const slow = slowDown(t.app.get(StockService), 'applyMovements', 6_000);
    let result: SaleResultDto;
    try {
      result = (await post('/sales/quick', body).expect(201)).body as SaleResultDto;
    } finally {
      slow.mockRestore();
    }

    expect(await written(product.id, client.id)).toEqual({
      sales: 1,
      movements: 1,
      entries: 1,
      journal: before.journal + 1,
      numbers: before.numbers + 1,
    });
    const [warn, ...others] = slowSaleLines();
    expect(others).toEqual([]);
    expect(warn).toMatchObject({
      level: 40,
      saleId: result.sale.id,
      tenantId: who.tenantId,
      number: result.sale.number,
    });
    expect(warn!.steps['stockMovements']).toBeGreaterThanOrEqual(5_900);
    expect(warn!.totalMs).toBeGreaterThanOrEqual(warn!.steps['stockMovements']!);
    expect(warn).not.toHaveProperty('failedStep');
    expect(JSON.stringify(warn)).not.toContain('Client lent');
  });

  it('an expired sale answers SERVER_BUSY, writes nothing, and the same key then works', async () => {
    const { product, client, body } = await stocked();
    const before = await written(product.id, client.id);
    const key = randomUUID();
    lines.length = 0;
    // A real Prisma expiry, with a shorter timeout so the test does not wait 20 s.
    const options = BUSINESS_TX as { timeout: number };
    const timeout = options.timeout;
    options.timeout = 2_500;
    const slow = slowDown(t.app.get(StockService), 'applyMovements', 3_000);
    try {
      const busy = await post('/sales/quick', body, key).expect(503);
      expect(busy.body).toMatchObject({ code: ErrorCode.SERVER_BUSY });
      expect(busy.headers['retry-after']).toBe('5');
    } finally {
      slow.mockRestore();
      options.timeout = timeout;
    }

    expect(await written(product.id, client.id)).toEqual(before);
    expect(slowSaleLines()).toEqual([
      expect.objectContaining({ failedStep: 'stockMovements', tenantId: who.tenantId }),
    ]);
    // The failure stays visible: an error line with the Prisma message.
    expect(lines.join('')).toContain('expired transaction');

    const sold = await post('/sales/quick', body, key).expect(201);
    const replay = await post('/sales/quick', body, key).expect(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual(sold.body);
    expect(await written(product.id, client.id)).toEqual({
      sales: 1,
      movements: 1,
      entries: 1,
      journal: before.journal + 1,
      numbers: before.numbers + 1,
    });
  });

  it('a versement that takes 6 s succeeds', async () => {
    const { client } = await stocked();
    const slow = slowDown(t.app.get(CashLedgerService), 'post', 6_000);
    try {
      await post('/payments', { clientId: client.id, amount: '500' }).expect(201);
      expect(slow).toHaveBeenCalled();
    } finally {
      slow.mockRestore();
    }
    await asTenant(who.tenantId, async () => {
      expect(await t.prisma.db.payment.count({ where: { clientId: client.id } })).toBe(1);
      expect(await t.prisma.db.clientLedgerEntry.count({ where: { clientId: client.id } })).toBe(1);
    });
  });

  it('a purchase validation that takes 6 s succeeds', async () => {
    const product = await createProduct(t, who, cat);
    const supplier = (
      await post('/suppliers', { name: 'Fournisseur lent', phone: '0550 00 00 00' }).expect(201)
    ).body as SupplierDto;
    const draft = (
      await post('/purchases', {
        supplierId: supplier.id,
        documentDate: TODAY,
        lines: [{ productId: product.id, unitId: product.baseUnitId, qty: '5', unitCost: '40' }],
      }).expect(201)
    ).body as PurchaseDto;
    const slow = slowDown(t.app.get(StockService), 'applyMovements', 6_000);
    let validated: PurchaseDto;
    try {
      validated = (await post(`/purchases/${draft.id}/validate`).expect(200)).body as PurchaseDto;
    } finally {
      slow.mockRestore();
    }
    expect(validated.number).toMatch(/^BR-/);
    await asTenant(who.tenantId, async () => {
      expect(await t.prisma.db.stockMovement.count({ where: { productId: product.id } })).toBe(1);
      expect(
        await t.prisma.db.supplierLedgerEntry.count({ where: { supplierId: supplier.id } }),
      ).toBe(1);
    });
  });
});
