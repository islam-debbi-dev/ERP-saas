import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import ExcelJS from 'exceljs';
import pg from 'pg';
import {
  Activity,
  type ApiError,
  type AuthResponse,
  ErrorCode,
  Feature,
  type ImportFileDto,
  type ImportPreviewDto,
  type PackagingTypeDto,
  type PurchaseDto,
  type Role,
  type SupplierDto,
  type SupplierPackagingDto,
  type SupplierPackagingMovementResultDto,
  type SupplierPage,
} from '@erp/shared';
import { FeaturesService } from '../src/billing/features.service';
import { tenantContext } from '../src/common/tenant-context';
import { RECONCILE_CHECKS } from '../src/reconcile/reconcile-sql';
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
import { loadTestEnv } from './load-test-env';

const errorOf = (res: { body: unknown }) => res.body as ApiError;
type Who = { auth: { accessToken: string } };
type Line = { packagingTypeId: string; qty: number };

/**
 * Phase 49: the supplier packaging we hold. Counts only, a ledger apart from the client
 * side: entered on a BR, given back or corrected by hand, opened by hand or by import.
 */
describe('supplier pallets and returnable packaging (phase 49)', () => {
  const urls = loadTestEnv();
  let t: TestApp;
  let a: RegisteredTenant;
  let b: RegisteredTenant;
  let off: RegisteredTenant;
  let storekeeper: { id: string; auth: AuthResponse };
  let seller: { id: string; auth: AuthResponse };
  let palette: PackagingTypeDto;
  let casier: PackagingTypeDto;
  let seq = 0;

  const as = (who: Who) => ({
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
      if (key) void req.set('Idempotency-Key', key);
      return req.send(body);
    },
    put: (url: string, body: object) =>
      t
        .http()
        .put(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
    delete: (url: string) =>
      t
        .http()
        .delete(url)
        .set(...bearer(who.auth.accessToken)),
  });

  const member = async (who: RegisteredTenant, role: Role) => {
    const email = uniqueEmail(role.toLowerCase());
    const user = await asTenant(who.tenantId, async () =>
      t.prisma.db.user.create({
        data: {
          tenantId: who.tenantId,
          email,
          passwordHash: await argon2.hash('Password123!'),
          fullName: `${role} ${++seq}`,
          role,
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

  /** A company with packaging (DISTRIBUTION) and dossiers d'importation. */
  async function company(name: string): Promise<RegisteredTenant> {
    const who = await registerTenant(t, name, { activity: Activity.DISTRIBUTEUR });
    await tamper(t)`
      UPDATE tenants SET "featureGrants" = array_append("featureGrants", 'IMPORT_COSTS'),
        "geoCheckMode" = 'OFF'
      WHERE id = ${who.tenantId}::uuid`;
    t.app.get(FeaturesService).invalidate(who.tenantId);
    return who;
  }

  async function setPackagingModule(who: RegisteredTenant, on: boolean): Promise<void> {
    await tamper(t)`
      UPDATE tenants SET "featureRevokes" = ${on ? [] : [Feature.PACKAGING]}::text[]
      WHERE id = ${who.tenantId}::uuid`;
    t.app.get(FeaturesService).invalidate(who.tenantId);
  }

  const packagingType = async (who: RegisteredTenant, name?: string, depositValue?: string) =>
    (
      await as(who)
        .post('/packaging-types', {
          name: name ?? `Emballage ${++seq}`,
          depositValue: depositValue ?? null,
        })
        .expect(201)
    ).body as PackagingTypeDto;

  const supplier = async (who: RegisteredTenant = a, code?: string) =>
    (
      await as(who)
        .post('/suppliers', { name: `Fournisseur ${++seq}`, ...(code ? { code } : {}) }, null)
        .expect(201)
    ).body as SupplierDto;

  const items = new Map<string, { id: string; unitId: string }>();
  async function item(who: RegisteredTenant) {
    let found = items.get(who.tenantId);
    if (!found) {
      const p = await createProduct(t, who, await catalogOf(t, who));
      found = { id: p.id, unitId: p.cartonUnitId };
      items.set(who.tenantId, found);
    }
    return found;
  }

  const body = async (who: RegisteredTenant, supplierId: string, extra: object = {}) => {
    const p = await item(who);
    return {
      supplierId,
      documentDate: '2026-12-01',
      lines: [{ productId: p.id, unitId: p.unitId, qty: '2', unitCost: '100' }],
      ...extra,
    };
  };

  const draft = async (
    who: RegisteredTenant,
    supplierId: string,
    packagingReceived?: Line[],
    importFileId?: string,
  ) =>
    (
      await as(who)
        .post(
          '/purchases',
          await body(who, supplierId, {
            ...(packagingReceived ? { packagingReceived } : {}),
            ...(importFileId ? { importFileId } : {}),
          }),
        )
        .expect(201)
    ).body as PurchaseDto;

  const validate = async (who: RegisteredTenant, id: string) =>
    (await as(who).post(`/purchases/${id}/validate`, {}).expect(200)).body as PurchaseDto;
  const cancel = async (who: RegisteredTenant, id: string) =>
    (await as(who).post(`/purchases/${id}/cancel`, {}).expect(200)).body as PurchaseDto;
  const received = async (who: RegisteredTenant, supplierId: string, lines: Line[]) =>
    validate(who, (await draft(who, supplierId, lines)).id);

  const newFile = async (who: RegisteredTenant) =>
    (
      await as(who)
        .post('/import-files', { reference: `BL-${++seq}`, containerNo: 'MSKU1234567' })
        .expect(201)
    ).body as ImportFileDto;

  const move = (
    who: Who,
    supplierId: string,
    packagingTypeId: string,
    type: 'RETURN' | 'ADJUST' | 'OPENING',
    qty: number,
    key: string = randomUUID(),
  ) =>
    as(who).post(
      '/supplier-packaging-movements',
      {
        supplierId,
        packagingTypeId,
        type,
        qty,
        ...(type === 'ADJUST' ? { note: 'Recompté' } : {}),
      },
      key,
    );

  const view = async (who: Who, supplierId: string, query = '') =>
    (await as(who).get(`/suppliers/${supplierId}/packaging${query}`).expect(200))
      .body as SupplierPackagingDto;
  const countOf = async (who: Who, supplierId: string, typeId: string) =>
    (await view(who, supplierId)).balances.find((x) => x.packagingTypeId === typeId)?.balance ?? 0;
  const entryCount = (who: RegisteredTenant, supplierId: string) =>
    asTenant(who.tenantId, () =>
      t.prisma.db.supplierPackagingEntry.count({ where: { supplierId } }),
    );

  const mismatches = async (who: RegisteredTenant) => {
    const checks = RECONCILE_CHECKS.filter((c) => c.name.startsWith('supplier_packaging_'));
    expect(checks).toHaveLength(2);
    const out: string[] = [];
    for (const check of checks) {
      const rows = await tenantContext.runAsSystem(() =>
        t.prisma.db.$queryRawUnsafe<{ tenantId: string }[]>(check.sql),
      );
      out.push(...rows.filter((r) => r.tenantId === who.tenantId).map(() => check.name));
    }
    return out;
  };

  beforeAll(async () => {
    t = await createTestApp();
    a = await company('Depot Palettes A');
    b = await company('Depot Palettes B');
    off = await company('Depot Palettes Off');
    palette = await packagingType(a, 'Palette', '1500');
    casier = await packagingType(a, 'Casier');
    storekeeper = await member(a, 'STOREKEEPER');
    seller = await member(a, 'SELLER');
  });

  afterAll(() => t.close());

  // ---------------------------------------------------------------- bon de réception

  it('saves pallets on a draft, posts them at validation and takes them back at cancel', async () => {
    const s = await supplier();
    const br = await draft(a, s.id, [{ packagingTypeId: palette.id, qty: 4 }]);
    expect(br.packagingReceived).toEqual([
      { packagingTypeId: palette.id, name: 'Palette', qty: 4 },
    ]);
    expect(await entryCount(a, s.id)).toBe(0);

    // A draft edit replaces the lines; omitted = unchanged; [] = cleared.
    const update = async (version: number, extra: object) =>
      (
        await as(a)
          .put(`/purchases/${br.id}`, await body(a, s.id, { version, ...extra }))
          .expect(200)
      ).body as PurchaseDto;
    let edited = await update(br.version, {
      packagingReceived: [
        { packagingTypeId: palette.id, qty: 6 },
        { packagingTypeId: casier.id, qty: 30 },
      ],
    });
    expect(edited.packagingReceived.map((p) => [p.name, p.qty])).toEqual([
      ['Casier', 30],
      ['Palette', 6],
    ]);
    edited = await update(edited.version, {});
    expect(edited.packagingReceived).toHaveLength(2);
    edited = await update(edited.version, { packagingReceived: [] });
    expect(edited.packagingReceived).toEqual([]);
    await update(edited.version, {
      packagingReceived: [{ packagingTypeId: palette.id, qty: 7 }],
    });

    const validated = await validate(a, br.id);
    expect(validated.packagingReceived).toEqual([
      { packagingTypeId: palette.id, name: 'Palette', qty: 7 },
    ]);
    let seen = await view(a, s.id);
    expect(seen.balances).toEqual([
      {
        packagingTypeId: palette.id,
        name: 'Palette',
        balance: 7,
        hasOpening: false,
        depositValue: '1500.00',
        indicativeValue: '10500.00',
        archived: false,
      },
    ]);
    expect(seen.indicativeTotal).toBe('10500.00');
    expect(seen.entries[0]).toMatchObject({
      type: 'RECEIPT',
      qty: 7,
      balanceAfter: 7,
      label: validated.number,
      refType: 'Purchase',
      refId: br.id,
    });
    // A validated BR is frozen.
    await as(a)
      .put(`/purchases/${br.id}`, await body(a, s.id, { version: validated.version }))
      .expect(409);
    // Counts only: the supplier account holds the goods and nothing for the pallets.
    const account = (await as(a).get(`/suppliers/${s.id}`).expect(200)).body as SupplierDto;
    expect(account.balance).toBe(validated.totalTtc);
    expect(account.packagingToReturn).toBe(7);

    await cancel(a, br.id);
    seen = await view(a, s.id);
    expect(seen.balances[0]).toMatchObject({ balance: 0 });
    expect(seen.entries[0]).toMatchObject({ type: 'REVERSAL', qty: -7, balanceAfter: 0 });

    const audit = await asTenant(a.tenantId, () =>
      t.prisma.db.auditLog.findMany({ where: { entityId: br.id }, orderBy: { createdAt: 'asc' } }),
    );
    const afterOf = (action: string) =>
      audit.find((l) => l.action === action)?.after as Record<string, unknown>;
    expect(afterOf('PURCHASE_DRAFT_CREATED')).toMatchObject({
      packagingReceived: [{ packagingTypeId: palette.id, qty: 4 }],
    });
    expect(afterOf('PURCHASE_VALIDATED')).toMatchObject({
      packaging: [{ supplierId: s.id, packagingTypeId: palette.id, before: 0, after: 7 }],
    });
    expect(afterOf('PURCHASE_CANCELLED')).toMatchObject({
      packaging: [{ before: 7, after: 0 }],
    });
  });

  it('posts to the supplier the BR has when it is validated, not the first one typed', async () => {
    const first = await supplier();
    const second = await supplier();
    const br = await draft(a, first.id, [{ packagingTypeId: palette.id, qty: 2 }]);
    await as(a)
      .put(`/purchases/${br.id}`, await body(a, second.id, { version: br.version }))
      .expect(200);
    await validate(a, br.id);
    expect(await entryCount(a, first.id)).toBe(0);
    expect(await countOf(a, second.id, palette.id)).toBe(2);
  });

  it('leaves the count alone on a retour fournisseur', async () => {
    const s = await supplier();
    const br = await received(a, s.id, [{ packagingTypeId: palette.id, qty: 3 }]);
    await as(a)
      .post(`/purchases/${br.id}/returns`, {
        lines: [{ purchaseLineId: br.lines[0]!.id, qty: '1' }],
      })
      .expect(201);
    expect(await countOf(a, s.id, palette.id)).toBe(3);
    await cancel(a, br.id);
    expect(await countOf(a, s.id, palette.id)).toBe(0);
  });

  it('keeps what was given back when its BR is cancelled afterwards', async () => {
    const s = await supplier();
    const br = await received(a, s.id, [{ packagingTypeId: palette.id, qty: 10 }]);
    await move(a, s.id, palette.id, 'RETURN', 4).expect(201);
    await cancel(a, br.id);
    const seen = await view(a, s.id);
    expect(seen.balances[0]!.balance).toBe(-4);
    expect(seen.entries[0]).toMatchObject({ type: 'REVERSAL', qty: -10 });
  });

  // ---------------------------------------------------------------- dossier d'importation

  it('posts a dossier BR once, when the dossier closes', async () => {
    const s = await supplier();
    const file = await newFile(a);
    const br = await draft(a, s.id, [{ packagingTypeId: palette.id, qty: 5 }], file.id);
    const key = randomUUID();
    const validated = await validate(a, br.id);
    expect(validated.status).toBe('IN_TRANSIT');
    expect(await entryCount(a, s.id)).toBe(0);

    await as(a).post(`/import-files/${file.id}/close`, {}, key).expect(200);
    expect(await countOf(a, s.id, palette.id)).toBe(5);
    await as(a).post(`/import-files/${file.id}/close`, {}, key).expect(200);
    const again = await as(a).post(`/import-files/${file.id}/close`, {}).expect(409);
    expect(errorOf(again).code).toBe(ErrorCode.IMPORT_FILE_NOT_OPEN);
    expect(await entryCount(a, s.id)).toBe(1);
    expect((await view(a, s.id)).entries[0]).toMatchObject({
      type: 'RECEIPT',
      label: validated.number,
      refId: br.id,
    });
    const audit = await asTenant(a.tenantId, () =>
      t.prisma.db.auditLog.findFirstOrThrow({
        where: { entityId: file.id, action: 'IMPORT_FILE_CLOSED' },
      }),
    );
    expect(audit.after).toMatchObject({ packaging: [{ before: 0, after: 5 }] });
  });

  it('posts no reversal for a BR cancelled before its dossier closed', async () => {
    const s = await supplier();
    const file = await newFile(a);
    const br = await draft(a, s.id, [{ packagingTypeId: palette.id, qty: 5 }], file.id);
    await validate(a, br.id);
    await cancel(a, br.id);
    expect(await entryCount(a, s.id)).toBe(0);
  });

  // ---------------------------------------------------------------- movements

  it('returns, adjusts and opens by hand, warning when the count goes negative', async () => {
    const s = await supplier();
    const opened = (await move(a, s.id, palette.id, 'OPENING', 3).expect(201))
      .body as SupplierPackagingMovementResultDto;
    expect(opened).toMatchObject({
      balance: 3,
      negative: false,
      entry: { type: 'OPENING', qty: 3, label: 'Stock initial' },
    });
    const twice = await move(a, s.id, palette.id, 'OPENING', 3).expect(409);
    expect(errorOf(twice).code).toBe(ErrorCode.SUPPLIER_PACKAGING_OPENING_ALREADY_SET);
    const back = (await move(a, s.id, palette.id, 'RETURN', 5).expect(201))
      .body as SupplierPackagingMovementResultDto;
    expect(back).toMatchObject({ balance: -2, negative: true, entry: { qty: -5 } });
    const fixed = (await move(a, s.id, palette.id, 'ADJUST', 6).expect(201))
      .body as SupplierPackagingMovementResultDto;
    expect(fixed).toMatchObject({ balance: 4, negative: false, entry: { note: 'Recompté' } });

    const audit = await asTenant(a.tenantId, () =>
      t.prisma.db.auditLog.findMany({
        where: { entityId: s.id, action: 'SUPPLIER_PACKAGING_MOVEMENT_CREATED' },
        orderBy: { createdAt: 'asc' },
      }),
    );
    expect(audit.map((l) => [l.before, (l.after as { balance: number }).balance])).toEqual([
      [{ balance: 0 }, 3],
      [{ balance: 3 }, -2],
      [{ balance: -2 }, 4],
    ]);
    expect(audit[0]!.userId).toBeTruthy();

    // Newest first, by pages.
    const first = await view(a, s.id, '?limit=2');
    expect(first.entries.map((e) => e.type)).toEqual(['ADJUST', 'RETURN']);
    const next = await view(a, s.id, `?limit=2&cursor=${first.nextCursor}`);
    expect(next.entries.map((e) => e.type)).toEqual(['OPENING']);
    expect(next.nextCursor).toBeNull();
    await as(a).get(`/suppliers/${s.id}/packaging?limit=101`).expect(400);

    // The list counts only what we still have to give back.
    await move(a, s.id, casier.id, 'RETURN', 9).expect(201);
    const list = (await as(a).get('/suppliers?limit=100').expect(200)).body as SupplierPage;
    expect(list.items.find((x) => x.id === s.id)?.packagingToReturn).toBe(4);
  });

  it('answers a replay with the same response and creates nothing', async () => {
    const s = await supplier();
    const key = randomUUID();
    const first = await move(a, s.id, palette.id, 'RETURN', 2, key).expect(201);
    const second = await move(a, s.id, palette.id, 'RETURN', 2, key).expect(201);
    expect(second.body).toEqual(first.body);
    expect(await entryCount(a, s.id)).toBe(1);
    expect(await countOf(a, s.id, palette.id)).toBe(-2);
  });

  it('loses no update with two returns at once, and takes one opening of two', async () => {
    const s = await supplier();
    await received(a, s.id, [{ packagingTypeId: palette.id, qty: 10 }]);
    const returns = await Promise.all([
      move(a, s.id, palette.id, 'RETURN', 3),
      move(a, s.id, palette.id, 'RETURN', 4),
    ]);
    expect(returns.map((r) => r.status)).toEqual([201, 201]);
    expect(await countOf(a, s.id, palette.id)).toBe(3);

    const openings = await Promise.all([
      move(a, s.id, casier.id, 'OPENING', 8),
      move(a, s.id, casier.id, 'OPENING', 8),
    ]);
    expect(openings.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await countOf(a, s.id, casier.id)).toBe(8);
  });

  it('lets a storekeeper give back but not correct or open, and a seller nothing', async () => {
    const s = await supplier();
    await move(storekeeper, s.id, palette.id, 'RETURN', 1).expect(201);
    for (const type of ['ADJUST', 'OPENING'] as const) {
      const res = await move(storekeeper, s.id, palette.id, type, 1).expect(403);
      expect(errorOf(res).details).toMatchObject({ permission: 'SUPPLIERS_ACCOUNT' });
    }
    for (const type of ['RETURN', 'ADJUST', 'OPENING'] as const) {
      await move(seller, s.id, palette.id, type, 1).expect(403);
    }
    expect(await entryCount(a, s.id)).toBe(1);
    await view(storekeeper, s.id);
  });

  it('keeps an archived supplier returnable and correctable, without an opening', async () => {
    const s = await supplier();
    await received(a, s.id, [{ packagingTypeId: palette.id, qty: 2 }]);
    await as(a).delete(`/suppliers/${s.id}`).expect(204);
    await move(a, s.id, palette.id, 'RETURN', 1).expect(201);
    await move(a, s.id, palette.id, 'ADJUST', 1).expect(201);
    const res = await move(a, s.id, casier.id, 'OPENING', 1).expect(400);
    expect(errorOf(res).details).toMatchObject({ rule: 'supplier_archived' });
    expect(await countOf(a, s.id, palette.id)).toBe(2);
  });

  it('handles a packaging type archived after it was used', async () => {
    const s = await supplier();
    const other = await supplier();
    const old = await packagingType(a);
    const br = await draft(a, s.id, [{ packagingTypeId: old.id, qty: 3 }]);
    await as(a).delete(`/packaging-types/${old.id}`).expect(204);

    // The draft that holds it can be saved again and validated.
    await as(a)
      .put(
        `/purchases/${br.id}`,
        await body(a, s.id, {
          version: br.version,
          packagingReceived: [{ packagingTypeId: old.id, qty: 4 }],
        }),
      )
      .expect(200);
    await validate(a, br.id);
    expect((await view(a, s.id)).balances[0]).toMatchObject({ balance: 4, archived: true });

    // A new BR or an opening needs a live type.
    await as(a)
      .post(
        '/purchases',
        await body(a, s.id, { packagingReceived: [{ packagingTypeId: old.id, qty: 1 }] }),
      )
      .expect(400);
    await move(a, s.id, old.id, 'OPENING', 1).expect(400);
    // Return and correction only where a count exists.
    await move(a, s.id, old.id, 'RETURN', 1).expect(201);
    await move(a, s.id, old.id, 'ADJUST', -1).expect(201);
    await move(a, other.id, old.id, 'RETURN', 1).expect(400);
    await move(a, other.id, old.id, 'ADJUST', 1).expect(400);
    expect(await entryCount(a, other.id)).toBe(0);
    expect(await countOf(a, s.id, old.id)).toBe(2);
  });

  // ---------------------------------------------------------------- module off

  it('with the module turned off, posts what was typed, refuses new entries and reads', async () => {
    const type = await packagingType(off);
    const s = await supplier(off);
    const lines = [{ packagingTypeId: type.id, qty: 6 }];
    const typed = await draft(off, s.id, lines);
    const plain = await draft(off, s.id);
    const file = await newFile(off);
    const transit = await draft(off, s.id, [{ packagingTypeId: type.id, qty: 2 }], file.id);
    await setPackagingModule(off, false);

    const emptied = await as(off)
      .put(
        `/purchases/${typed.id}`,
        await body(off, s.id, { version: typed.version, packagingReceived: [] }),
      )
      .expect(403);
    expect(errorOf(emptied).code).toBe(ErrorCode.FEATURE_NOT_IN_PLAN);
    const sent = await as(off)
      .post('/purchases', await body(off, s.id, { packagingReceived: lines }))
      .expect(403);
    expect(errorOf(sent).code).toBe(ErrorCode.FEATURE_NOT_IN_PLAN);
    // An empty list over nothing changes nothing; a BR without pallets still works.
    await as(off)
      .put(
        `/purchases/${plain.id}`,
        await body(off, s.id, { version: plain.version, packagingReceived: [] }),
      )
      .expect(200);
    await validate(off, plain.id);

    await validate(off, typed.id);
    await validate(off, transit.id);
    await as(off).post(`/import-files/${file.id}/close`).expect(200);
    expect(await countOf(off, s.id, type.id)).toBe(8);
    for (const movement of ['RETURN', 'ADJUST', 'OPENING'] as const) {
      const res = await move(off, s.id, type.id, movement, 1).expect(403);
      expect(errorOf(res).code).toBe(ErrorCode.FEATURE_NOT_IN_PLAN);
    }
    await cancel(off, typed.id);
    expect(await countOf(off, s.id, type.id)).toBe(2);
    expect(await mismatches(off)).toEqual([]);
  });

  // ---------------------------------------------------------------- import

  describe('opening counts by import', () => {
    const file = async (rows: (string | number)[][]) => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Feuil1');
      ws.addRow(['Code fournisseur', 'Emballage', 'Quantité']);
      for (const r of rows) ws.addRow(r);
      return Buffer.from(await wb.xlsx.writeBuffer());
    };
    const preview = (who: RegisteredTenant, data: Buffer) =>
      t
        .http()
        .post('/imports/SUPPLIER_PACKAGING_OPENING/preview')
        .set(...bearer(who.auth.accessToken))
        .attach('file', data, 'emballages.xlsx');

    it('reports row errors', async () => {
      const ok = await supplier(a, `F${++seq}`);
      const gone = await supplier(a, `F${++seq}`);
      await as(a).delete(`/suppliers/${gone.id}`).expect(204);
      const res = await preview(
        a,
        await file([
          ['NOPE', 'Palette', 1],
          [gone.code!, 'Palette', 1],
          [ok.code!, 'Inconnu', 1],
          [ok.code!, 'Palette', 0],
          [ok.code!, 'Casier', 2],
          [ok.code!, 'casier', 2],
          [ok.code!, 'Palette', 100_001],
        ]),
      ).expect(200);
      const rows = (res.body as ImportPreviewDto).rows;
      const codes = rows.map((r) => r.errors.map((e) => e.code));
      expect(codes[0]).toContain('supplier_not_found');
      expect(codes[1]).toContain('supplier_archived');
      expect(codes[2]).toContain('packaging_not_found');
      expect(codes[3]!.length).toBeGreaterThan(0);
      expect(codes[4]).toEqual([]);
      expect(codes[5]!.length).toBeGreaterThan(0);
      expect(codes[6]).toContain('too_large');
      const refused = await as(a)
        .post(`/imports/${(res.body as ImportPreviewDto).jobId}/confirm`)
        .expect(422);
      expect(errorOf(refused).code).toBe(ErrorCode.IMPORT_HAS_ERRORS);
      expect(await entryCount(a, ok.id)).toBe(0);
    });

    it('opens once: a replay and a second import add nothing', async () => {
      const s = await supplier(a, `F${++seq}`);
      const data = await file([
        [s.code!, 'Palette', 12],
        [s.code!, 'Casier', 40],
      ]);
      const first = (await preview(a, data).expect(200)).body as ImportPreviewDto;
      expect(first.counts.errors).toBe(0);
      const key = randomUUID();
      await as(a).post(`/imports/${first.jobId}/confirm`, {}, key).expect(200);
      await as(a).post(`/imports/${first.jobId}/confirm`, {}, key).expect(200);
      expect(await entryCount(a, s.id)).toBe(2);
      expect(await countOf(a, s.id, palette.id)).toBe(12);
      expect(await countOf(a, s.id, casier.id)).toBe(40);
      expect((await view(a, s.id)).balances.every((x) => x.hasOpening)).toBe(true);
      const second = (await preview(a, data).expect(200)).body as ImportPreviewDto;
      expect(JSON.stringify(second.rows)).toContain('opening_already_set');
      const audit = await asTenant(a.tenantId, () =>
        t.prisma.db.auditLog.findFirstOrThrow({
          where: { entityId: first.jobId, action: 'SUPPLIER_PACKAGING_OPENING_IMPORTED' },
        }),
      );
      const { packaging } = audit.after as { packaging: { before: number; after: number }[] };
      expect(packaging.map((c) => [c.before, c.after]).sort()).toEqual([
        [0, 12],
        [0, 40],
      ]);
    });

    it('gives a template and is refused without the module', async () => {
      await as(a).get('/imports/templates/SUPPLIER_PACKAGING_OPENING').expect(200);
      await setPackagingModule(off, false);
      const res = await preview(off, await file([['F1', 'Palette', 1]])).expect(403);
      expect(errorOf(res).code).toBe(ErrorCode.FEATURE_NOT_IN_PLAN);
    });
  });

  // ---------------------------------------------------------------- isolation, ledger, reconcile

  describe('tenant isolation', () => {
    let mine: { supplierId: string; typeId: string; brId: string; draftId: string };
    let theirs: { supplierId: string; typeId: string; spareTypeId: string; brId: string };
    let app: pg.Client;

    beforeAll(async () => {
      const s = await supplier(a);
      const br = await received(a, s.id, [{ packagingTypeId: palette.id, qty: 3 }]);
      const open = await draft(a, s.id, [{ packagingTypeId: palette.id, qty: 1 }]);
      mine = { supplierId: s.id, typeId: palette.id, brId: br.id, draftId: open.id };
      const type = await packagingType(b);
      const spare = await packagingType(b);
      const s2 = await supplier(b);
      const br2 = await received(b, s2.id, [{ packagingTypeId: type.id, qty: 9 }]);
      theirs = { supplierId: s2.id, typeId: type.id, spareTypeId: spare.id, brId: br2.id };
      app = new pg.Client({ connectionString: urls.app });
      await app.connect();
      await app.query("SELECT set_config('app.tenant_id', $1, false)", [a.tenantId]);
    });

    afterAll(async () => {
      await app.end();
    });

    it('entries and balances: another company reads and writes nothing through the API', async () => {
      await as(b).get(`/suppliers/${mine.supplierId}/packaging`).expect(404);
      await move(b, mine.supplierId, theirs.typeId, 'RETURN', 1).expect(404);
      await move(b, theirs.supplierId, mine.typeId, 'RETURN', 1).expect(400);
      expect(await countOf(a, mine.supplierId, mine.typeId)).toBe(3);
      expect(await entryCount(a, mine.supplierId)).toBe(1);
      expect((await view(b, theirs.supplierId)).balances.map((x) => x.balance)).toEqual([9]);
    });

    it('BR pallets: another company reads and writes nothing through the API', async () => {
      await as(b).get(`/purchases/${mine.draftId}`).expect(404);
      await as(b)
        .put(
          `/purchases/${mine.draftId}`,
          await body(b, theirs.supplierId, {
            version: 1,
            packagingReceived: [{ packagingTypeId: theirs.typeId, qty: 1 }],
          }),
        )
        .expect(404);
      await as(b)
        .post(
          '/purchases',
          await body(b, theirs.supplierId, {
            packagingReceived: [{ packagingTypeId: mine.typeId, qty: 1 }],
          }),
        )
        .expect(400);
    });

    const inserts = {
      supplier_packaging_entries: () => ({
        sql: `INSERT INTO supplier_packaging_entries
                (id, "tenantId", "supplierId", "packagingTypeId", type, qty, label)
              VALUES ($1, $2, $3, $4, 'ADJUST', 1, 'x')`,
        values: [randomUUID(), b.tenantId, theirs.supplierId, theirs.typeId],
      }),
      supplier_packaging_balances: () => ({
        sql: `INSERT INTO supplier_packaging_balances
                (id, "tenantId", "supplierId", "packagingTypeId", "updatedAt")
              VALUES ($1, $2, $3, $4, now())`,
        values: [randomUUID(), b.tenantId, theirs.supplierId, theirs.spareTypeId],
      }),
      purchase_packagings: () => ({
        sql: `INSERT INTO purchase_packagings (id, "tenantId", "purchaseId", "packagingTypeId", qty)
              VALUES ($1, $2, $3, $4, 1)`,
        values: [randomUUID(), b.tenantId, theirs.brId, theirs.spareTypeId],
      }),
    };

    it.each(Object.keys(inserts) as (keyof typeof inserts)[])(
      '%s: row-level security hides and refuses the rows of another company',
      async (table) => {
        const seen = await app.query<{ tenantId: string }>(`SELECT "tenantId" FROM ${table}`);
        expect(seen.rows.length).toBeGreaterThan(0);
        expect(seen.rows.every((r) => r.tenantId === a.tenantId)).toBe(true);
        const { sql, values } = inserts[table]();
        await expect(app.query(sql, values)).rejects.toThrow(/row-level security/);
      },
    );
  });

  it('refuses to rewrite the ledger or to store an impossible count', async () => {
    const s = await supplier();
    await move(a, s.id, palette.id, 'OPENING', 1).expect(201);
    await expect(
      tamper(t)`UPDATE supplier_packaging_entries SET qty = 5 WHERE "supplierId" = ${s.id}::uuid`,
    ).rejects.toThrow(/append-only/);
    await expect(
      tamper(t)`DELETE FROM supplier_packaging_entries WHERE "supplierId" = ${s.id}::uuid`,
    ).rejects.toThrow(/append-only/);
    await expect(
      asTenant(a.tenantId, () =>
        t.prisma.db.supplierPackagingEntry.deleteMany({ where: { supplierId: s.id } }),
      ),
    ).rejects.toThrow(/append-only/);
    const br = await draft(a, s.id);
    await expect(
      tamper(t)`
        INSERT INTO purchase_packagings (id, "tenantId", "purchaseId", "packagingTypeId", qty)
        VALUES (gen_random_uuid(), ${a.tenantId}::uuid, ${br.id}::uuid, ${palette.id}::uuid, 0)`,
    ).rejects.toThrow(/purchase_packagings_qty_check/);
  });

  it('reconciles clean, and finds a tampered or missing balance', async () => {
    expect(await mismatches(a)).toEqual([]);
    const s = await supplier();
    await move(a, s.id, palette.id, 'OPENING', 5).expect(201);
    const owner = new pg.Client({ connectionString: urls.owner });
    await owner.connect();
    try {
      const where = 'WHERE "tenantId" = $1 AND "supplierId" = $2';
      const ids = [a.tenantId, s.id];
      await owner.query(`UPDATE supplier_packaging_balances SET balance = 99 ${where}`, ids);
      expect(await mismatches(a)).toEqual(['supplier_packaging_balance_equals_ledger']);
      // Only the row this test made.
      await owner.query(`DELETE FROM supplier_packaging_balances ${where}`, ids);
      expect(await mismatches(a)).toEqual(['supplier_packaging_missing_balance']);
      await owner.query(
        `INSERT INTO supplier_packaging_balances
           (id, "tenantId", "supplierId", "packagingTypeId", balance, "hasOpening", "updatedAt")
         VALUES (gen_random_uuid(), $1, $2, $3, 5, true, now())`,
        [...ids, palette.id],
      );
    } finally {
      await owner.end();
    }
    expect(await mismatches(a)).toEqual([]);
    expect(await mismatches(b)).toEqual([]);
  });
});
