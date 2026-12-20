import { randomUUID } from 'node:crypto';
import {
  algiersDay,
  type ClientDto,
  type PaymentDto,
  type ProductDto,
  type SaleDto,
  type SaleResultDto,
} from '@erp/shared';
import { ClockService } from '../src/clock/clock.service';
import {
  bearer,
  catalogOf,
  type RegisteredTenant,
  type TenantCatalog,
  type TestApp,
} from './helpers';

/** Test helpers of the phase 45 F3 closing, backfill and verify specs. */

/** A clock tests set by hand: an instant (ISO), or the real time when null. */
export class SetClock extends ClockService {
  private at: Date | null = null;

  override now(): Date {
    return this.at ? new Date(this.at) : new Date();
  }

  set(at: string | Date | null): void {
    this.at = at === null ? null : new Date(at);
  }
}

export interface Item {
  id: string;
  carton: string;
}

let seq = 0;

/** What a grossiste does in one day, through the real API. */
export class FiscalKit {
  catalog!: TenantCatalog;

  constructor(
    readonly t: TestApp,
    readonly who: RegisteredTenant,
    readonly clock: ClockService,
  ) {}

  static async of(t: TestApp, who: RegisteredTenant, clock: ClockService): Promise<FiscalKit> {
    const kit = new FiscalKit(t, who, clock);
    kit.catalog = await catalogOf(t, who);
    return kit;
  }

  get day(): string {
    return algiersDay(this.clock.now());
  }

  get(url: string) {
    return this.t
      .http()
      .get(url)
      .set(...bearer(this.who.auth.accessToken));
  }

  post(url: string, body: object = {}, key: string | null = randomUUID()) {
    const req = this.t
      .http()
      .post(url)
      .set(...bearer(this.who.auth.accessToken));
    if (key) req.set('Idempotency-Key', key);
    return req.send(body);
  }

  async product(stock = 4800): Promise<Item> {
    const piece = this.catalog.units['PIECE']!.id;
    const carton = this.catalog.units['CARTON']!.id;
    const res = await this.post(
      '/products',
      {
        reference: `FK-${Date.now()}-${++seq}`,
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
        prices: this.catalog.levels.slice(0, 3).flatMap((l) => [
          { unitId: piece, priceLevelId: l.id, priceHt: '100' },
          { unitId: carton, priceLevelId: l.id, priceHt: '2300' },
        ]),
      },
      null,
    ).expect(201);
    const id = (res.body as ProductDto).id;
    await this.post('/stock/opening', {
      lines: [{ productId: id, unitId: piece, qty: String(stock), unitCost: '80' }],
    }).expect(201);
    return { id, carton };
  }

  async client(): Promise<ClientDto> {
    return (
      await this.post('/clients', { code: `FK${++seq}`, name: `Client ${seq}` }, null).expect(201)
    ).body as ClientDto;
  }

  lines(p: Item, qty = '1') {
    return [{ productId: p.id, unitId: p.carton, qty }];
  }

  /** A BL validated now, dated today unless `documentDate` says otherwise. */
  async bl(p: Item, c: ClientDto | null, extra: object = {}, qty = '1'): Promise<SaleDto> {
    return (
      (
        await this.post('/sales/quick', {
          documentDate: this.day,
          ...(c ? { clientId: c.id } : {}),
          lines: this.lines(p, qty),
          ...extra,
        }).expect(201)
      ).body as SaleResultDto
    ).sale;
  }

  /** A validated facture (draft then validate). */
  async facture(p: Item, c: ClientDto, qty = '1'): Promise<SaleDto> {
    const draft = (
      await this.post(
        '/sales',
        { documentDate: this.day, clientId: c.id, type: 'FACTURE', lines: this.lines(p, qty) },
        null,
      ).expect(201)
    ).body as SaleDto;
    return ((await this.post(`/sales/${draft.id}/validate`, {}).expect(200)).body as SaleResultDto)
      .sale;
  }

  async invoiceFromBls(ids: string[]): Promise<SaleDto> {
    return (
      (await this.post('/invoices/from-bls', { saleIds: ids, documentDate: this.day }).expect(201))
        .body as SaleResultDto
    ).sale;
  }

  async avoir(sale: SaleDto, qty = '1'): Promise<SaleDto> {
    return (
      (
        await this.post(`/sales/${sale.id}/returns`, {
          disposition: 'RESTOCK',
          reason: 'retour client',
          lines: [{ saleLineId: sale.lines[0]!.id, qty }],
        }).expect(201)
      ).body as SaleResultDto
    ).sale;
  }

  async cancel(sale: SaleDto): Promise<void> {
    await this.post(`/sales/${sale.id}/cancel`, { reason: 'erreur de saisie' }).expect(200);
  }

  async pay(c: ClientDto, amount: string, mode = 'ESPECES'): Promise<PaymentDto> {
    return (await this.post('/payments', { clientId: c.id, amount, mode }).expect(201))
      .body as PaymentDto;
  }

  async cheque(c: ClientDto, amount: string): Promise<PaymentDto> {
    return (
      await this.post('/payments', {
        clientId: c.id,
        amount,
        mode: 'CHEQUE',
        reference: `CH${++seq}`,
        bank: 'BNA',
        dueDate: this.day,
      }).expect(201)
    ).body as PaymentDto;
  }

  async bounce(p: PaymentDto): Promise<void> {
    await this.post(`/payments/${p.id}/bounce`, { reason: 'sans provision' }).expect(200);
  }

  async cancelPayment(p: PaymentDto): Promise<void> {
    await this.post(`/payments/${p.id}/cancel`, { reason: 'erreur' }).expect(200);
  }
}
