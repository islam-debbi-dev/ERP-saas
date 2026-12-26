import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type AuthResponse,
  type PackagingTypeDto,
  type PurchaseDto,
  PurchaseStatus,
  Role,
  type SupplierDto,
} from '@erp/shared';
import {
  asTenant,
  bearer,
  catalogOf,
  createProduct,
  createTestApp,
  registerTenant,
  type RegisteredTenant,
  type TestApp,
  uniqueEmail,
} from './helpers';

const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date());

/**
 * A draft BR may have no dépôt, and the CHECK `purchases_warehouse_when_not_draft_check`
 * wants one on every BR that is not a draft. Cancelling a draft must give it one in the
 * same update (it answered 500 before), and must move nothing.
 */
describe('abandoning a draft BR', () => {
  let t: TestApp;
  let a: RegisteredTenant;
  let supplier: SupplierDto;
  let palette: PackagingTypeDto;
  let line: { productId: string; unitId: string; qty: string; unitCost: string };

  const post = (token: string, url: string, body: object = {}) =>
    t
      .http()
      .post(url)
      .set(...bearer(token))
      .set('Idempotency-Key', randomUUID())
      .send(body);

  const draft = async (token: string, warehouseId?: string) =>
    (
      await post(token, '/purchases', {
        supplierId: supplier.id,
        documentDate: TODAY,
        lines: [line],
        paidAmount: '50',
        packagingReceived: [{ packagingTypeId: palette.id, qty: 6 }],
        ...(warehouseId ? { warehouseId } : {}),
      }).expect(201)
    ).body as PurchaseDto;

  /** Every entry of the company that a BR can post. */
  const entries = () =>
    asTenant(a.tenantId, async () => ({
      stock: await t.prisma.db.stockMovement.count(),
      supplier: await t.prisma.db.supplierLedgerEntry.count(),
      payments: await t.prisma.db.supplierPayment.count(),
      cash: await t.prisma.db.cashMovement.count(),
      pallets: await t.prisma.db.supplierPackagingEntry.count(),
    }));
  const NOTHING = { stock: 0, supplier: 0, payments: 0, cash: 0, pallets: 0 };

  const secondary = (name: string) =>
    asTenant(a.tenantId, () =>
      t.prisma.db.warehouse.create({
        data: { tenantId: a.tenantId, name, type: 'SECONDARY' },
        select: { id: true },
      }),
    );

  beforeAll(async () => {
    t = await createTestApp();
    a = await registerTenant(t, 'Brouillon BR SARL', { activity: Activity.DISTRIBUTEUR });
    const token = a.auth.accessToken;
    supplier = (await post(token, '/suppliers', { name: 'Fournisseur' }).expect(201))
      .body as SupplierDto;
    palette = (
      await post(token, '/packaging-types', { name: 'Palette', depositValue: null }).expect(201)
    ).body as PackagingTypeDto;
    const product = await createProduct(t, a, await catalogOf(t, a));
    line = { productId: product.id, unitId: product.cartonUnitId, qty: '2', unitCost: '100' };
  });
  afterAll(() => t.close());

  it('files a draft without a dépôt under the dépôt principal and posts nothing', async () => {
    const token = a.auth.accessToken;
    const br = await draft(token);
    expect(br.warehouse).toBeNull();
    const main = await asTenant(a.tenantId, () =>
      t.prisma.db.warehouse.findFirstOrThrow({ where: { isDefault: true } }),
    );
    const res = (await post(token, `/purchases/${br.id}/cancel`).expect(200)).body as PurchaseDto;
    expect(res.status).toBe(PurchaseStatus.CANCELLED);
    expect(res.number).toBeNull();
    expect(res.warehouse?.id).toBe(main.id);
    expect(await entries()).toEqual(NOTHING);
  });

  it('keeps the dépôt a draft already has', async () => {
    const token = a.auth.accessToken;
    const other = await secondary('Dépôt choisi');
    const br = await draft(token, other.id);
    const res = (await post(token, `/purchases/${br.id}/cancel`).expect(200)).body as PurchaseDto;
    expect(res.warehouse?.id).toBe(other.id);
    expect(await entries()).toEqual(NOTHING);
  });

  it('stays readable for a manager who does not work in the dépôt principal', async () => {
    const depots = [await secondary('Dépôt Est'), await secondary('Dépôt Ouest')];
    const email = uniqueEmail('manager');
    await asTenant(a.tenantId, async () => {
      const user = await t.prisma.db.user.create({
        data: {
          tenantId: a.tenantId,
          email,
          passwordHash: await argon2.hash('Password123!'),
          fullName: 'Gérant Est',
          role: Role.MANAGER,
        },
      });
      await t.prisma.db.userWarehouseAccess.createMany({
        data: depots.map((d) => ({
          tenantId: a.tenantId,
          userId: user.id,
          warehouseId: d.id,
          level: 'OPERATE' as const,
        })),
      });
    });
    const login = await t
      .http()
      .post('/auth/login')
      .send({ email, password: 'Password123!' })
      .expect(200);
    const token = (login.body as AuthResponse).accessToken;

    // Two dépôts: none is chosen for him, so the draft has none.
    const br = await draft(token);
    expect(br.warehouse).toBeNull();
    const res = (await post(token, `/purchases/${br.id}/cancel`).expect(200)).body as PurchaseDto;
    expect(res.status).toBe(PurchaseStatus.CANCELLED);
    expect(depots.map((d) => d.id)).toContain(res.warehouse?.id);
    expect(await entries()).toEqual(NOTHING);
  });
});
