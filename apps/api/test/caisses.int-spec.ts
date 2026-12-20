import { randomUUID } from 'node:crypto';
import {
  algiersDay,
  type ApiError,
  type ClientDto,
  ErrorCode,
  type ProductDto,
  type SaleResultDto,
} from '@erp/shared';
import {
  asTenant,
  bearer,
  catalogOf,
  createTestApp,
  type RegisteredTenant,
  registerTenant,
  type TenantCatalog,
  type TestApp,
} from './helpers';

const expectStatus = <R extends { status: number }>(res: R, status: number): R => {
  expect(res.status).toBe(status);
  return res;
};
const errorOf = (res: { body: unknown }) => res.body as ApiError;
const TODAY = algiersDay();

interface Item {
  id: string;
  piece: string;
  carton: string;
}

/** Phase 40e: the caisse unit of a product, and the caisses frozen on sale and avoir lines. */
describe('caisses (phase 40e)', () => {
  let t: TestApp;
  let a: RegisteredTenant;
  let b: RegisteredTenant;
  let cat: TenantCatalog;
  let seq = 0;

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
      if (key) void req.set('Idempotency-Key', key);
      return req.send(body);
    },
    patch: (url: string, body: object) =>
      t
        .http()
        .patch(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
  });

  const unit = (unitId: string, factorToBase: string, isDefault: boolean) => ({
    unitId,
    factorToBase,
    barcode: null,
    isDefaultSale: isDefault,
    isDefaultPurchase: isDefault,
  });

  /** A product sold by the pièce, with a carton of 24; its caisse is the carton by default. */
  const product = async (
    who: RegisteredTenant,
    catalog: TenantCatalog,
    statsUnit: 'carton' | 'piece' | 'none' | 'unset' = 'carton',
  ): Promise<Item> => {
    const piece = catalog.units['PIECE']!.id;
    const carton = catalog.units['CARTON']!.id;
    const statsUnitId =
      statsUnit === 'carton'
        ? carton
        : statsUnit === 'piece'
          ? piece
          : statsUnit === 'none'
            ? null
            : undefined;
    const res = await as(who)
      .post(
        '/products',
        {
          reference: `CS-${Date.now()}-${++seq}`,
          designation: `Caisse ${seq}`,
          baseUnitId: piece,
          tvaRate: '19',
          ...(statsUnitId === undefined ? {} : { statsUnitId }),
          units: [unit(piece, '1', false), unit(carton, '24', true)],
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
        lines: [{ productId: id, unitId: piece, qty: '5000', unitCost: '80' }],
      })
      .expect(201);
    return { id, piece, carton };
  };

  const client = async (who: RegisteredTenant) =>
    (
      await as(who)
        .post('/clients', { code: `CS${++seq}`, name: `Client ${seq}` }, null)
        .expect(201)
    ).body as ClientDto;

  const quick = async (who: RegisteredTenant, lines: object[], extra: object = {}) =>
    (
      await as(who)
        .post('/sales/quick', {
          documentDate: TODAY,
          clientId: (await client(who)).id,
          lines,
          ...extra,
        })
        .expect(201)
    ).body as SaleResultDto;

  const saleLines = (who: RegisteredTenant, saleId: string) =>
    asTenant(who.tenantId, () =>
      t.prisma.db.saleLine.findMany({
        where: { saleId },
        orderBy: { position: 'asc' },
        select: { id: true, qtyBase: true, caisses: true },
      }),
    );
  const caissesOf = async (who: RegisteredTenant, saleId: string) =>
    (await saleLines(who, saleId)).map((l) => l.caisses?.toFixed(3) ?? null);

  const returnLines = (who: RegisteredTenant, saleId: string) =>
    asTenant(who.tenantId, () =>
      t.prisma.db.saleReturnLine.findMany({
        where: { saleLine: { saleId } },
        // Lines of one return share createdAt: the quantity breaks the tie.
        orderBy: [{ createdAt: 'asc' }, { qtyBase: 'asc' }],
        select: { qtyBase: true, caisses: true },
      }),
    );

  /** The product as the edit form sends it back, with changes. */
  const edit = async (who: RegisteredTenant, id: string, changes: object) => {
    const p = (await as(who).get(`/products/${id}`).expect(200)).body as ProductDto;
    return await as(who).patch(`/products/${id}`, {
      reference: p.reference,
      designation: p.designation,
      categoryId: p.categoryId,
      baseUnitId: p.baseUnitId,
      tvaRate: p.tvaRate,
      minStock: p.minStock,
      active: p.active,
      version: p.version,
      units: p.units.map((u) => ({
        unitId: u.unitId,
        factorToBase: u.factorToBase,
        barcode: u.barcode,
        isDefaultSale: u.isDefaultSale,
        isDefaultPurchase: u.isDefaultPurchase,
      })),
      prices: p.prices,
      ...changes,
    });
  };
  const stored = async (who: RegisteredTenant, id: string) =>
    (await as(who).get(`/products/${id}`).expect(200)).body as ProductDto;

  beforeAll(async () => {
    t = await createTestApp();
    a = await registerTenant(t, 'Caisses A');
    b = await registerTenant(t, 'Caisses B');
    cat = await catalogOf(t, a);
  }, 60_000);
  afterAll(() => t.close());

  describe('the caisse unit of a product', () => {
    it('is chosen at creation and shown with its factor', async () => {
      const p = await product(a, cat);
      const dto = await stored(a, p.id);
      expect(dto.statsUnit).toMatchObject({ unitId: p.carton, factorToBase: '24.000' });
      expect(dto.units.map((u) => u.id)).toContain(dto.statsUnit!.id);
    });

    it('is none by default', async () => {
      const p = await product(a, cat, 'unset');
      expect((await stored(a, p.id)).statsUnit).toBeNull();
    });

    it('is refused when it is not one of the product units', async () => {
      const piece = cat.units['PIECE']!.id;
      const res = await as(a)
        .post(
          '/products',
          {
            reference: `CS-X-${++seq}`,
            designation: 'Sans carton',
            baseUnitId: piece,
            tvaRate: '19',
            statsUnitId: cat.units['CARTON']!.id,
            units: [unit(piece, '1', true)],
          },
          null,
        )
        .expect(400);
      expect(errorOf(res).code).toBe(ErrorCode.STATS_UNIT_NOT_ON_PRODUCT);
      // Nor a unit of another company.
      const foreign = (await catalogOf(t, b)).units['CARTON']!.id;
      const res2 = expectStatus(
        await edit(a, (await product(a, cat)).id, { statsUnitId: foreign }),
        400,
      );
      expect(errorOf(res2).code).toBe(ErrorCode.STATS_UNIT_NOT_ON_PRODUCT);
    });

    it('is kept when an edit does not mention it, changed or cleared when it does', async () => {
      const p = await product(a, cat);
      expectStatus(await edit(a, p.id, { designation: 'Renommé' }), 200);
      expect((await stored(a, p.id)).statsUnit?.unitId).toBe(p.carton);
      expectStatus(await edit(a, p.id, { statsUnitId: p.piece }), 200);
      expect((await stored(a, p.id)).statsUnit?.unitId).toBe(p.piece);
      expectStatus(await edit(a, p.id, { statsUnitId: null }), 200);
      expect((await stored(a, p.id)).statsUnit).toBeNull();
    });

    it('cannot be removed from the units in silence', async () => {
      const p = await product(a, cat);
      const piece = cat.units['PIECE']!.id;
      const res = expectStatus(
        await edit(a, p.id, { units: [unit(piece, '1', true)], prices: [] }),
        400,
      );
      expect(errorOf(res).code).toBe(ErrorCode.STATS_UNIT_NOT_ON_PRODUCT);
      // Clearing it in the same edit is fine.
      expectStatus(
        await edit(a, p.id, {
          units: [unit(piece, '1', true)],
          statsUnitId: null,
          prices: [],
        }),
        200,
      );
      expect((await stored(a, p.id)).statsUnit).toBeNull();
    });
  });

  describe('caisses frozen at validation', () => {
    it('are qtyBase over the factor of the caisse unit, null for a product without one', async () => {
      const withCaisse = await product(a, cat);
      const without = await product(a, cat, 'none');
      const sale = await quick(a, [
        { productId: withCaisse.id, unitId: withCaisse.carton, qty: '2' },
        { productId: withCaisse.id, unitId: withCaisse.piece, qty: '6' },
        { productId: withCaisse.id, unitId: withCaisse.piece, qty: '1' },
        { productId: without.id, unitId: without.carton, qty: '1' },
      ]);
      // 48 / 24, 6 / 24, 1 / 24 (0.0416 rounds to 0.042), and none.
      expect(await caissesOf(a, sale.sale.id)).toEqual(['2.000', '0.250', '0.042', null]);
    });

    it('a draft has none yet; they appear when it is validated', async () => {
      const p = await product(a, cat);
      const draft = (
        await as(a)
          .post('/sales', {
            documentDate: TODAY,
            clientId: (await client(a)).id,
            lines: [{ productId: p.id, unitId: p.carton, qty: '3' }],
          })
          .expect(201)
      ).body as { id: string };
      expect(await caissesOf(a, draft.id)).toEqual([null]);
      await as(a).post(`/sales/${draft.id}/validate`, {}).expect(200);
      expect(await caissesOf(a, draft.id)).toEqual(['3.000']);
    });

    it('also on a facture made directly', async () => {
      const p = await product(a, cat);
      const sale = await quick(a, [{ productId: p.id, unitId: p.carton, qty: '5' }], {
        type: 'FACTURE',
      });
      expect(sale.sale.type).toBe('FACTURE');
      expect(await caissesOf(a, sale.sale.id)).toEqual(['5.000']);
    });

    it('stay as they were when the caisse unit changes later; a new sale uses the new one', async () => {
      const p = await product(a, cat);
      const old = await quick(a, [{ productId: p.id, unitId: p.carton, qty: '2' }]);
      expectStatus(await edit(a, p.id, { statsUnitId: p.piece }), 200);
      const fresh = await quick(a, [{ productId: p.id, unitId: p.carton, qty: '2' }]);
      expect(await caissesOf(a, old.sale.id)).toEqual(['2.000']);
      // The caisse is now the pièce: 48 pieces.
      expect(await caissesOf(a, fresh.sale.id)).toEqual(['48.000']);
      expectStatus(await edit(a, p.id, { statsUnitId: null }), 200);
      const none = await quick(a, [{ productId: p.id, unitId: p.carton, qty: '2' }]);
      expect(await caissesOf(a, none.sale.id)).toEqual([null]);
      expect(await caissesOf(a, old.sale.id)).toEqual(['2.000']);
      expect(await caissesOf(a, fresh.sale.id)).toEqual(['48.000']);
    });

    it('stay as they were when the factor of the caisse unit is edited', async () => {
      const p = await product(a, cat);
      const old = await quick(a, [{ productId: p.id, unitId: p.carton, qty: '2' }]);
      const piece = cat.units['PIECE']!.id;
      expectStatus(
        await edit(a, p.id, {
          units: [unit(piece, '1', false), unit(p.carton, '12', true)],
        }),
        200,
      );
      expect(await caissesOf(a, old.sale.id)).toEqual(['2.000']);
      const fresh = await quick(a, [{ productId: p.id, unitId: p.carton, qty: '2' }]);
      expect(await caissesOf(a, fresh.sale.id)).toEqual(['2.000']);
      // 24 base units over a carton of 12.
      expect((await saleLines(a, fresh.sale.id))[0]!.qtyBase.toFixed(3)).toBe('24.000');
    });

    it('are the same on a replayed sale, which creates nothing new', async () => {
      const p = await product(a, cat);
      const key = randomUUID();
      const body = {
        documentDate: TODAY,
        clientId: (await client(a)).id,
        lines: [{ productId: p.id, unitId: p.carton, qty: '1' }],
      };
      const first = (await as(a).post('/sales/quick', body, key).expect(201)).body as SaleResultDto;
      const again = (await as(a).post('/sales/quick', body, key).expect(201)).body as SaleResultDto;
      expect(again.sale.id).toBe(first.sale.id);
      expect(await caissesOf(a, first.sale.id)).toEqual(['1.000']);
    });
  });

  describe('caisses of a return', () => {
    it('are the share of the sale line, pro rata of the quantity', async () => {
      const p = await product(a, cat);
      const none = await product(a, cat, 'none');
      const sale = await quick(a, [
        { productId: p.id, unitId: p.carton, qty: '2' },
        { productId: p.id, unitId: p.piece, qty: '10' },
        { productId: none.id, unitId: none.carton, qty: '1' },
      ]);
      const lines = sale.sale.lines;
      await as(a)
        .post(`/sales/${sale.sale.id}/returns`, {
          disposition: 'RESTOCK',
          reason: 'retour client',
          lines: [
            // A quarter of a carton: 6 of 48 base units, of 2.000 caisses.
            { saleLineId: lines[0]!.id, qty: '0.25' },
            { saleLineId: lines[1]!.id, qty: '10' },
            { saleLineId: lines[2]!.id, qty: '1' },
          ],
        })
        .expect(201);
      const back = await returnLines(a, sale.sale.id);
      expect(back.map((r) => [r.qtyBase.toFixed(3), r.caisses?.toFixed(3) ?? null])).toEqual([
        ['6.000', '0.250'],
        ['10.000', '0.417'],
        ['24.000', null],
      ]);
    });

    it('sum, over several returns, within a thousandth of the sale line', async () => {
      const p = await product(a, cat);
      const sale = await quick(a, [{ productId: p.id, unitId: p.carton, qty: '3' }]);
      const line = sale.sale.lines[0]!;
      for (const q of ['1', '1', '1']) {
        await as(a)
          .post(`/sales/${sale.sale.id}/returns`, {
            disposition: 'RESTOCK',
            reason: 'retour client',
            lines: [{ saleLineId: line.id, qty: q }],
          })
          .expect(201);
      }
      const back = await returnLines(a, sale.sale.id);
      expect(back.map((r) => r.caisses!.toFixed(3))).toEqual(['1.000', '1.000', '1.000']);
    });
  });

  describe('caisses on a facture grouping BLs', () => {
    it('carry the part of each BL line that is kept', async () => {
      const p = await product(a, cat);
      const c = await client(a);
      const bl = async (qty: string) =>
        (
          await as(a)
            .post('/sales/quick', {
              documentDate: TODAY,
              clientId: c.id,
              lines: [{ productId: p.id, unitId: p.carton, qty }],
            })
            .expect(201)
        ).body as SaleResultDto;
      const [bl1, bl2] = [await bl('2'), await bl('1')];
      const fac = (
        await as(a)
          .post('/invoices/from-bls', {
            saleIds: [bl1.sale.id, bl2.sale.id],
            documentDate: TODAY,
          })
          .expect(201)
      ).body as SaleResultDto;
      expect(await caissesOf(a, fac.sale.id)).toEqual(['2.000', '1.000']);
      // The BLs keep theirs.
      expect(await caissesOf(a, bl1.sale.id)).toEqual(['2.000']);
    });

    it('follow a return made on the BL before it is grouped', async () => {
      const p = await product(a, cat);
      const bl = await quick(a, [{ productId: p.id, unitId: p.carton, qty: '4' }]);
      await as(a)
        .post(`/sales/${bl.sale.id}/returns`, {
          disposition: 'RESTOCK',
          reason: 'retour client',
          lines: [{ saleLineId: bl.sale.lines[0]!.id, qty: '1' }],
        })
        .expect(201);
      const fac = (
        await as(a)
          .post('/invoices/from-bls', { saleIds: [bl.sale.id], documentDate: TODAY })
          .expect(201)
      ).body as SaleResultDto;
      // 3 cartons are kept of 4: 3.000 of the BL line's 4.000.
      expect(await caissesOf(a, fac.sale.id)).toEqual(['3.000']);
    });
  });

  it('keeps the caisses of one company out of the other', async () => {
    const pb = await product(b, await catalogOf(t, b));
    const sale = await quick(b, [{ productId: pb.id, unitId: pb.carton, qty: '1' }]);
    expect(
      await asTenant(a.tenantId, () =>
        t.prisma.db.saleLine.count({ where: { saleId: sale.sale.id } }),
      ),
    ).toBe(0);
    expect(await caissesOf(b, sale.sale.id)).toEqual(['1.000']);
  });
});
