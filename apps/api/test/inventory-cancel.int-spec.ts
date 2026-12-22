import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  type ApiError,
  type AuthResponse,
  ErrorCode,
  type InventoryDto,
  Permission,
} from '@erp/shared';
import {
  asTenant,
  bearer,
  catalogOf,
  createProduct,
  createTestApp,
  grantAllWarehouses,
  type RegisteredTenant,
  registerTenant,
  tamper,
  type TestApp,
  uniqueEmail,
} from './helpers';

type Who = { auth: { accessToken: string } };
const errorOf = (res: { body: unknown }) => res.body as ApiError;

/**
 * Cancelling a count (M-20): STOCK_ADJUST cancels any open one, its creator only while
 * nothing is counted. Decided by the API after the row lock; no stock ever moves.
 */
describe('cancel an inventaire', () => {
  let t: TestApp;
  let owner: RegisteredTenant;
  let stranger: RegisteredTenant;
  let keeper: Who & { id: string };
  let colleague: Who & { id: string };
  let product: Awaited<ReturnType<typeof createProduct>>;

  const as = (who: Who) => ({
    get: (url: string) =>
      t
        .http()
        .get(url)
        .set(...bearer(who.auth.accessToken)),
    post: (url: string, body: object = {}, key: string = randomUUID()) =>
      t
        .http()
        .post(url)
        .set(...bearer(who.auth.accessToken))
        .set('Idempotency-Key', key)
        .send(body),
    put: (url: string, body: object) =>
      t
        .http()
        .put(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
  });

  /** A magasinier: STOCK_COUNT, not STOCK_ADJUST. */
  const storekeeper = async (name: string) => {
    const email = uniqueEmail('magasinier');
    const user = await asTenant(owner.tenantId, async () =>
      t.prisma.db.user.create({
        data: {
          tenantId: owner.tenantId,
          email,
          passwordHash: await argon2.hash('Password123!'),
          fullName: name,
          role: 'STOREKEEPER',
        },
      }),
    );
    await grantAllWarehouses(t, user.id);
    const login = await t
      .http()
      .post('/auth/login')
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  const open = async (who: Who) =>
    (await as(who).post('/inventories', {}).expect(201)).body as InventoryDto;
  const count = (who: Who, id: string, qty: string | null = '3') =>
    as(who).put(`/inventories/${id}/lines`, {
      lines: [
        qty === null
          ? { productId: product.id, qty: null }
          : { productId: product.id, unitId: product.baseUnitId, qty },
      ],
    });
  const cancel = (who: Who, id: string, key?: string) =>
    as(who).post(`/inventories/${id}/cancel`, {}, key);
  const statusOf = async (id: string) =>
    asTenant(owner.tenantId, async () => {
      const inv = await t.prisma.db.inventory.findUniqueOrThrow({
        where: { id },
        include: { _count: { select: { lines: true } } },
      });
      return { status: inv.status, lines: inv._count.lines };
    });
  const stock = () =>
    asTenant(owner.tenantId, async () => ({
      movements: await t.prisma.db.stockMovement.count(),
      levels: (await t.prisma.db.warehouseStock.findMany({ orderBy: { productId: 'asc' } })).map(
        (l) => l.qtyBase.toString(),
      ),
    }));

  beforeAll(async () => {
    t = await createTestApp();
    owner = await registerTenant(t, 'Inventaire annulé');
    stranger = await registerTenant(t, 'Inventaire voisin');
    product = await createProduct(t, owner, await catalogOf(t, owner));
    await as(owner)
      .post('/stock/opening', {
        lines: [{ productId: product.id, unitId: product.baseUnitId, qty: '10', unitCost: '100' }],
      })
      .expect(201);
    keeper = await storekeeper('Mag un');
    colleague = await storekeeper('Mag deux');
  });
  afterAll(() => t.close());

  it('STOCK_ADJUST cancels a filled count of someone else; no stock moves', async () => {
    const inv = await open(keeper);
    await count(keeper, inv.id).expect(200);
    const before = await stock();
    const seen = (await as(owner).get(`/inventories/${inv.id}`).expect(200)).body as InventoryDto;
    expect(seen.canCancel).toBe(true);
    const done = (await cancel(owner, inv.id).expect(200)).body as InventoryDto;
    expect(done).toMatchObject({ status: 'CANCELLED', canCancel: false });
    expect(done.cancelledAt).not.toBeNull();
    // No expected quantity was frozen: unknown, not zero.
    expect(done.lines).toMatchObject([
      { countedQtyBase: '3.000', expectedQtyBase: null, diffQtyBase: null },
    ]);
    expect(await stock()).toEqual(before);
    const log = await asTenant(owner.tenantId, () =>
      t.prisma.db.auditLog.findFirstOrThrow({
        where: { action: 'INVENTORY_CANCELLED', entityId: inv.id },
      }),
    );
    expect(log).toMatchObject({ userId: owner.auth.user.id, after: { lineCount: 1 } });
  });

  it('its creator cancels an empty count, once; a replay changes nothing', async () => {
    const inv = await open(keeper);
    expect(inv.canCancel).toBe(true);
    const key = randomUUID();
    const done = (await cancel(keeper, inv.id, key).expect(200)).body as InventoryDto;
    expect(done.status).toBe('CANCELLED');
    const replay = await cancel(keeper, inv.id, key).expect(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    const logs = await asTenant(owner.tenantId, () =>
      t.prisma.db.auditLog.count({ where: { action: 'INVENTORY_CANCELLED', entityId: inv.id } }),
    );
    expect(logs).toBe(1);
  });

  it('its creator is refused once a line is counted, and may again when it is removed', async () => {
    const inv = await open(keeper);
    const filled = (await count(keeper, inv.id).expect(200)).body as InventoryDto;
    expect(filled.canCancel).toBe(false);
    const refused = await cancel(keeper, inv.id).expect(403);
    expect(errorOf(refused)).toMatchObject({
      code: ErrorCode.FORBIDDEN,
      details: { permission: Permission.STOCK_ADJUST, lineCount: 1 },
    });
    expect(await statusOf(inv.id)).toEqual({ status: 'OPEN', lines: 1 });
    const emptied = (await count(keeper, inv.id, null).expect(200)).body as InventoryDto;
    expect(emptied.canCancel).toBe(true);
    await cancel(keeper, inv.id).expect(200);
  });

  it('someone else without the right is refused, even on an empty count', async () => {
    const inv = await open(keeper);
    const seen = (await as(colleague).get(`/inventories/${inv.id}`).expect(200))
      .body as InventoryDto;
    expect(seen.canCancel).toBe(false);
    await cancel(colleague, inv.id).expect(403);
    expect((await statusOf(inv.id)).status).toBe('OPEN');
  });

  it('STOCK_ADJUST granted to a person is enough, taken away it is not', async () => {
    const inv = await open(owner);
    await count(owner, inv.id).expect(200);
    await cancel(colleague, inv.id).expect(403);
    await tamper(
      t,
    )`UPDATE users SET "permissionGrants" = ARRAY['STOCK_ADJUST'] WHERE id = ${colleague.id}::uuid`;
    try {
      await cancel(colleague, inv.id).expect(200);
    } finally {
      await tamper(t)`UPDATE users SET "permissionGrants" = '{}' WHERE id = ${colleague.id}::uuid`;
    }
  });

  it('a line saved at the same moment: never a cancelled count with a line in it', async () => {
    for (let i = 0; i < 12; i++) {
      const inv = await open(keeper);
      const both = [() => count(keeper, inv.id), () => cancel(keeper, inv.id)];
      if (i % 2) both.reverse();
      const answers = await Promise.all(both.map((send) => send().then((r) => r)));
      const [line, close] = i % 2 ? [answers[1]!, answers[0]!] : [answers[0]!, answers[1]!];
      const now = await statusOf(inv.id);
      if (close.status === 200) {
        // The cancel had the lock first: the line finds a closed count.
        expect(line.status).toBe(409);
        expect(errorOf(line).code).toBe(ErrorCode.INVENTORY_CLOSED);
        expect(now).toEqual({ status: 'CANCELLED', lines: 0 });
      } else {
        // The line had it first: the count is no longer empty.
        expect(close.status).toBe(403);
        expect(line.status).toBe(200);
        expect(now).toEqual({ status: 'OPEN', lines: 1 });
      }
    }
  });

  it('waits for a line being saved, then sees it (the lock, not luck)', async () => {
    const inv = await open(keeper);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const ready = new Promise<void>((r) => (locked = r));
    const saving = asTenant(owner.tenantId, () =>
      t.prisma.db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM inventories WHERE id = ${inv.id}::uuid FOR UPDATE`;
        await tx.inventoryLine.create({
          data: {
            tenantId: owner.tenantId,
            inventoryId: inv.id,
            productId: product.id,
            countedQtyBase: '4',
          },
        });
        locked();
        await held;
      }),
    );
    await ready;
    const pending = cancel(keeper, inv.id).then((r) => r);
    await new Promise((r) => setTimeout(r, 300));
    release();
    await saving;
    expect((await pending).status).toBe(403);
    expect(await statusOf(inv.id)).toEqual({ status: 'OPEN', lines: 1 });
  });

  it('an already closed count is refused', async () => {
    const validated = await open(owner);
    await count(owner, validated.id, '10').expect(200);
    await as(owner).post(`/inventories/${validated.id}/validate`).expect(200);
    const cancelled = await open(owner);
    await cancel(owner, cancelled.id).expect(200);
    for (const id of [validated.id, cancelled.id]) {
      const res = await cancel(owner, id).expect(409);
      expect(errorOf(res).code).toBe(ErrorCode.INVENTORY_CLOSED);
    }
    expect((await statusOf(validated.id)).status).toBe('VALIDATED');
  });

  it('keeps tenants apart', async () => {
    const inv = await open(owner);
    await cancel(stranger, inv.id).expect(404);
    expect((await statusOf(inv.id)).status).toBe('OPEN');
  });
});
