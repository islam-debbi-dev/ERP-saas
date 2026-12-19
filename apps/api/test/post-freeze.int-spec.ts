import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type AuthResponse,
  type ClientDto,
  type ProductDto,
  type Role,
  type SaleResultDto,
  type VisitDto,
  type ZoneDto,
} from '@erp/shared';
import { ClockService } from '../src/clock/clock.service';
import { PostsBackfillService } from '../src/sales-force/posts-backfill.service';
import {
  asTenant,
  bearer,
  catalogOf,
  createTestApp,
  grantAllWarehouses,
  type RegisteredTenant,
  registerTenant,
  tamper,
  type TestApp,
  uniqueEmail,
  withoutGeoCheck,
} from './helpers';
import { ownerTamper } from './owner-fixture';

/** 10:00 in Algiers on the day it is set to; the real time until then. */
class SetClock extends ClockService {
  private at: Date | null = null;
  override now(): Date {
    return this.at ?? new Date();
  }
  set(day: string): void {
    this.at = new Date(Date.parse(`${day}T09:00:00.000Z`));
  }
  reset(): void {
    this.at = null;
  }
}

// A month ahead of the real time: the zones (and their first holder rows) are older.
const MONTH = (() => {
  const d = new Date();
  return `${d.getUTCFullYear() + 1}-03`;
})();
const DAY_3 = `${MONTH}-03`;
const DAY_15 = `${MONTH}-15`;
const DAY_20 = `${MONTH}-20`;

interface Member {
  id: string;
  auth: { accessToken: string };
}
type Posts = {
  supervisorId: string | null;
  areaManagerId: string | null;
  supervisorZoneId: string | null;
  areaZoneId: string | null;
};

/**
 * Phase 41a task 02: the post is frozen on sales and visits with the team, and old rows get
 * theirs from the holder history (db:backfill-posts).
 */
describe('posts frozen on sales and visits (phase 41a)', () => {
  let t: TestApp;
  const clock = new SetClock();
  let d: RegisteredTenant;
  let other: RegisteredTenant;
  let productId: string;
  let piece: string;
  let seq = 0;
  let chef: Member;
  let area: ZoneDto;

  const as = (who: { auth: { accessToken: string } }) => ({
    post: (url: string, body: object = {}, key: string | null = randomUUID()) => {
      const req = t
        .http()
        .post(url)
        .set(...bearer(who.auth.accessToken));
      if (key) void req.set('Idempotency-Key', key);
      return req.send(body);
    },
  });

  const member = async (who: RegisteredTenant, role: Role, managerId?: string): Promise<Member> => {
    const email = uniqueEmail(role.toLowerCase().replace('_', '-'));
    const n = ++seq;
    const user = await asTenant(who.tenantId, async () =>
      t.prisma.db.user.create({
        data: {
          tenantId: who.tenantId,
          email,
          passwordHash: await argon2.hash('Password123!'),
          fullName: `${role} ${n}`,
          role,
          ...(managerId ? { managerId } : {}),
        },
      }),
    );
    await grantAllWarehouses(t, user.id);
    const login = await t
      .http()
      .post('/auth/login')
      .set('X-Forwarded-For', `10.42.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  const zone = async (body: object, who: RegisteredTenant = d): Promise<ZoneDto> =>
    (
      await as(who)
        .post('/field-zones', { name: `Poste ${++seq}`, ...body }, null)
        .expect(201)
    ).body as ZoneDto;

  const client = async (who: RegisteredTenant = d): Promise<ClientDto> =>
    (
      await as(who)
        .post('/clients', { code: `PF${++seq}`, name: `Client ${seq}` }, null)
        .expect(201)
    ).body as ClientDto;

  const setupStock = async (
    who: RegisteredTenant,
  ): Promise<{ productId: string; piece: string }> => {
    const cat = await catalogOf(t, who);
    const unit = cat.units['PIECE']!.id;
    const created = await as(who)
      .post(
        '/products',
        {
          reference: `PF-${Date.now()}-${++seq}`,
          designation: 'Article',
          baseUnitId: unit,
          tvaRate: '19',
          units: [
            {
              unitId: unit,
              factorToBase: '1',
              barcode: null,
              isDefaultSale: true,
              isDefaultPurchase: true,
            },
          ],
          prices: cat.levels
            .slice(0, 3)
            .map((l) => ({ unitId: unit, priceLevelId: l.id, priceHt: '100' })),
        },
        null,
      )
      .expect(201);
    const id = (created.body as ProductDto).id;
    await as(who)
      .post('/stock/opening', {
        lines: [{ productId: id, unitId: unit, qty: '5000', unitCost: '50' }],
      })
      .expect(201);
    return { productId: id, piece: unit };
  };

  /** The owner sells in the name of `sellerId` on the clock's day. */
  const sell = async (
    sellerId: string,
    who: RegisteredTenant = d,
    stock = { productId, piece },
  ): Promise<SaleResultDto> =>
    (
      await as(who)
        .post('/sales/quick', {
          documentDate: clock.now().toISOString().slice(0, 10),
          clientId: (await client(who)).id,
          sellerId,
          lines: [{ productId: stock.productId, unitId: stock.piece, qty: '1' }],
        })
        .expect(201)
    ).body as SaleResultDto;

  const visit = async (sellerId: string, extra: object = {}): Promise<VisitDto> =>
    (
      await as(d)
        .post('/visits', {
          sellerId,
          clientId: (await client()).id,
          startedAt: clock.now().toISOString(),
          outcome: 'NO_SALE',
          reason: 'CLOSED',
          ...extra,
        })
        .expect(201)
    ).body as VisitDto;

  const select = {
    supervisorId: true,
    areaManagerId: true,
    supervisorZoneId: true,
    areaZoneId: true,
  } as const;
  const postsOfSale = (id: string, who: RegisteredTenant = d): Promise<Posts> =>
    asTenant(who.tenantId, () => t.prisma.db.sale.findUniqueOrThrow({ where: { id }, select }));
  const postsOfVisit = (id: string): Promise<Posts> =>
    asTenant(d.tenantId, () => t.prisma.db.visit.findUniqueOrThrow({ where: { id }, select }));

  const changeHolder = (zoneId: string, userId: string | null) =>
    as(d).post(`/field-zones/${zoneId}/holder`, { userId, reason: 'relève' }).expect(200);

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'Postes figés', { activity: Activity.DISTRIBUTEUR });
    other = await registerTenant(t, 'Autres postes figés', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    ({ productId, piece } = await setupStock(d));
    chef = await member(d, 'AREA_MANAGER');
    area = await zone({
      name: 'Hodna',
      kind: 'AREA',
      wilayaCodes: [28],
      responsibleUserId: chef.id,
    });
  }, 120_000);
  afterAll(() => t.close());
  afterEach(() => clock.reset());

  it('a holder change mid-month: the sales and visits before and after are on the same post', async () => {
    const supOld = await member(d, 'SUPERVISOR', chef.id);
    const supNew = await member(d, 'SUPERVISOR', chef.id);
    const seller = await member(d, 'SELLER', supOld.id);
    const msila = await zone({
      name: "M'Sila",
      kind: 'CITY',
      parentZoneId: area.id,
      communeCodes: [2801],
      responsibleUserId: supOld.id,
    });

    clock.set(DAY_3);
    const before = await sell(seller.id);
    const door = await client();
    const visitBefore = await visit(seller.id, { clientId: door.id });
    expect(await postsOfSale(before.sale.id)).toEqual({
      supervisorId: supOld.id,
      areaManagerId: chef.id,
      supervisorZoneId: msila.id,
      areaZoneId: area.id,
    });
    expect(await postsOfVisit(visitBefore.id)).toEqual(await postsOfSale(before.sale.id));

    clock.set(DAY_15);
    await changeHolder(msila.id, supNew.id);

    clock.set(DAY_20);
    const after = await sell(seller.id);
    const visitAfter = await visit(seller.id);
    expect(await postsOfSale(after.sale.id)).toEqual({
      supervisorId: supNew.id,
      areaManagerId: chef.id,
      supervisorZoneId: msila.id,
      areaZoneId: area.id,
    });
    expect(await postsOfVisit(visitAfter.id)).toEqual(await postsOfSale(after.sale.id));
    // The old sale keeps the old holder AND the same post.
    expect(await postsOfSale(before.sale.id)).toMatchObject({
      supervisorId: supOld.id,
      supervisorZoneId: msila.id,
    });

    // A correction made after the change keeps the team and post of the visit it replaces.
    const fix = await visit(seller.id, {
      clientId: door.id,
      startedAt: `${DAY_3}T09:00:00.000Z`,
      correctsVisitId: visitBefore.id,
    });
    expect(await postsOfVisit(fix.id)).toEqual(await postsOfVisit(visitBefore.id));
  });

  it('a supervisor holding two cities: the city of the seller assignment, else no supervisor post', async () => {
    const sup = await member(d, 'SUPERVISOR', chef.id);
    const c4 = await zone({
      kind: 'CITY',
      parentZoneId: area.id,
      communeCodes: [2804],
      responsibleUserId: sup.id,
    });
    const c5 = await zone({
      kind: 'CITY',
      parentZoneId: area.id,
      communeCodes: [2805],
      responsibleUserId: sup.id,
    });
    const placed = await member(d, 'SELLER', sup.id);
    const byCommunes = await member(d, 'SELLER', sup.id);
    const nowhere = await member(d, 'SELLER', sup.id);
    await as(d).post(`/users/${placed.id}/zone-assignment`, { zoneId: c5.id }, null).expect(201);
    await as(d)
      .post(`/users/${byCommunes.id}/zone-assignment`, { communeCodes: [2804] }, null)
      .expect(201);

    clock.set(DAY_3);
    expect(await postsOfSale((await sell(placed.id)).sale.id)).toMatchObject({
      supervisorZoneId: c5.id,
      areaZoneId: area.id,
    });
    expect(await postsOfVisit((await visit(placed.id)).id)).toMatchObject({
      supervisorZoneId: c5.id,
      areaZoneId: area.id,
    });
    expect(await postsOfSale((await sell(byCommunes.id)).sale.id)).toMatchObject({
      supervisorZoneId: c4.id,
      areaZoneId: area.id,
    });
    // No assignment: no way to choose the city; the area is the chef de zone's.
    expect(await postsOfSale((await sell(nowhere.id)).sale.id)).toEqual({
      supervisorId: sup.id,
      areaManagerId: chef.id,
      supervisorZoneId: null,
      areaZoneId: area.id,
    });
  });

  it('a vacant post: the team goes to the chef de zone, the area post stays', async () => {
    const sup = await member(d, 'SUPERVISOR', chef.id);
    const seller = await member(d, 'SELLER', sup.id);
    const city = await zone({
      kind: 'CITY',
      parentZoneId: area.id,
      communeCodes: [2803],
      responsibleUserId: sup.id,
    });
    clock.set(DAY_15);
    await changeHolder(city.id, null);
    clock.set(DAY_20);
    expect(await postsOfSale((await sell(seller.id)).sale.id)).toEqual({
      supervisorId: null,
      areaManagerId: chef.id,
      supervisorZoneId: null,
      areaZoneId: area.id,
    });
    // The supervisor himself holds no post any more: no supervisor post, the area stays.
    expect(await postsOfSale((await sell(sup.id)).sale.id)).toEqual({
      supervisorId: sup.id,
      areaManagerId: chef.id,
      supervisorZoneId: null,
      areaZoneId: area.id,
    });
  });

  it('backfills old sales and visits from the history at their own time, then a second run changes 0 rows', async () => {
    const supOld = await member(d, 'SUPERVISOR', chef.id);
    const supNew = await member(d, 'SUPERVISOR', chef.id);
    const seller = await member(d, 'SELLER', supOld.id);
    const city = await zone({
      kind: 'CITY',
      parentZoneId: area.id,
      communeCodes: [2806],
      responsibleUserId: supOld.id,
    });
    clock.set(DAY_3);
    const s1 = await sell(seller.id);
    const s2 = await sell(seller.id);
    const v1 = await visit(seller.id);
    const unfrozen = await sell(seller.id);
    clock.set(DAY_15);
    await changeHolder(city.id, supNew.id);
    clock.set(DAY_20);
    const s3 = await sell(seller.id);
    const kept = await sell(seller.id);

    // Rows from before the deploy: a frozen team and no post; one from before 40e.
    const old = [s1.sale.id, s2.sale.id, s3.sale.id, unfrozen.sale.id];
    await ownerTamper`UPDATE sales SET "supervisorZoneId" = NULL, "areaZoneId" = NULL
      WHERE id = ANY(${old}::uuid[])`;
    await tamper(t)`UPDATE visits SET "supervisorZoneId" = NULL, "areaZoneId" = NULL
      WHERE id = ${v1.id}::uuid`;
    await ownerTamper`UPDATE sales SET "teamFrozenAt" = NULL, "supervisorId" = NULL,
      "areaManagerId" = NULL WHERE id = ${unfrozen.sale.id}::uuid`;
    // A row that already has a post is never touched, even a different one.
    const elsewhere = await zone({ kind: 'CITY', communeCodes: [3101], responsibleUserId: null });
    await ownerTamper`UPDATE sales SET "supervisorZoneId" = ${elsewhere.id}::uuid, "areaZoneId" = NULL
      WHERE id = ${kept.sale.id}::uuid`;

    const backfill = t.app.get(PostsBackfillService);
    // Batches of 2 rows: the cursor walks several batches.
    const first = await backfill.run({ tenantIds: [d.tenantId], batchSize: 2 });
    expect(first.sales.resolved).toBe(3);
    expect(first.visits.resolved).toBe(1);

    expect(await postsOfSale(s1.sale.id)).toEqual({
      supervisorId: supOld.id,
      areaManagerId: chef.id,
      supervisorZoneId: city.id,
      areaZoneId: area.id,
    });
    expect(await postsOfSale(s2.sale.id)).toEqual(await postsOfSale(s1.sale.id));
    expect(await postsOfSale(s3.sale.id)).toEqual({
      supervisorId: supNew.id,
      areaManagerId: chef.id,
      supervisorZoneId: city.id,
      areaZoneId: area.id,
    });
    expect(await postsOfVisit(v1.id)).toEqual(await postsOfSale(s1.sale.id));
    expect(await postsOfSale(unfrozen.sale.id)).toMatchObject({
      supervisorZoneId: null,
      areaZoneId: null,
    });
    expect(await postsOfSale(kept.sale.id)).toMatchObject({
      supervisorZoneId: elsewhere.id,
      areaZoneId: null,
    });

    const second = await backfill.run({ tenantIds: [d.tenantId], batchSize: 2 });
    expect(second).toMatchObject({
      holders: 0,
      sales: { resolved: 0, leftNull: first.sales.leftNull },
      visits: { resolved: 0, leftNull: first.visits.leftNull },
    });
    expect(first.sales.leftNull).toBeGreaterThanOrEqual(1);
  });

  it('tenant isolation: the backfill of one company never touches another', async () => {
    const stock = await setupStock(other);
    const chefO = await member(other, 'AREA_MANAGER');
    const supO = await member(other, 'SUPERVISOR', chefO.id);
    const sellerO = await member(other, 'SELLER', supO.id);
    const areaO = await zone(
      { kind: 'AREA', wilayaCodes: [28], responsibleUserId: chefO.id },
      other,
    );
    const cityO = await zone(
      { kind: 'CITY', parentZoneId: areaO.id, communeCodes: [2801], responsibleUserId: supO.id },
      other,
    );
    clock.set(DAY_3);
    const sale = await sell(sellerO.id, other, stock);
    expect(await postsOfSale(sale.sale.id, other)).toMatchObject({
      supervisorZoneId: cityO.id,
      areaZoneId: areaO.id,
    });
    await ownerTamper`UPDATE sales SET "supervisorZoneId" = NULL, "areaZoneId" = NULL
      WHERE id = ${sale.sale.id}::uuid`;

    const backfill = t.app.get(PostsBackfillService);
    await backfill.run({ tenantIds: [d.tenantId] });
    expect(await postsOfSale(sale.sale.id, other)).toMatchObject({
      supervisorZoneId: null,
      areaZoneId: null,
    });
    // The other company does not see d's sales either.
    expect(
      await asTenant(other.tenantId, () =>
        t.prisma.db.sale.count({ where: { supervisorZoneId: area.id } }),
      ),
    ).toBe(0);
    const own = await backfill.run({ tenantIds: [other.tenantId] });
    expect(own.sales.resolved).toBe(1);
    expect(await postsOfSale(sale.sale.id, other)).toMatchObject({
      supervisorZoneId: cityO.id,
      areaZoneId: areaO.id,
    });
  });
});
