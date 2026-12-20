import { randomUUID } from 'node:crypto';
import { type SaleDto, type SaleResultDto, SaleStatus } from '@erp/shared';
import {
  bearer,
  createTestApp,
  registerTenant,
  type RegisteredTenant,
  type TestApp,
} from './helpers';

const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date());

/**
 * A draft has no dépôt until it is validated (null = decided then), and the CHECK
 * `sales_warehouse_when_not_draft_check` wants one on every sale that is not a draft.
 * Abandoning a draft sets it to CANCELLED, so it must get a dépôt in the same update
 * (phase 45 F2: it answered 500 before).
 */
describe('abandoning a draft', () => {
  let t: TestApp;
  let a: RegisteredTenant;

  const post = (url: string, body: object = {}) =>
    t
      .http()
      .post(url)
      .set(...bearer(a.auth.accessToken))
      .set('Idempotency-Key', randomUUID())
      .send(body);

  beforeAll(async () => {
    t = await createTestApp();
    a = await registerTenant(t, 'Brouillon SARL');
  });
  afterAll(() => t.close());

  it('cancels a draft that has no dépôt yet and keeps it without a number', async () => {
    const draft = (await post('/sales', { documentDate: TODAY, lines: [] }).expect(201))
      .body as SaleDto;
    expect(draft.warehouse).toBeNull();
    const res = (await post(`/sales/${draft.id}/cancel`, { reason: 'plus besoin' }).expect(200))
      .body as SaleResultDto;
    expect(res.sale.status).toBe(SaleStatus.CANCELLED);
    expect(res.sale.number).toBeNull();
    expect(res.sale.warehouse).not.toBeNull();
  });
});
