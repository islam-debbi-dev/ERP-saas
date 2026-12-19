import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type ApiError,
  type AuthResponse,
  type ClientDto,
  ErrorCode,
  type ProductDto,
  type Role,
  type SaleResultDto,
  ZoneKind,
  type ZoneDto,
  type ZoneHolderChangeDto,
} from '@erp/shared';
import { ClockService } from '../src/clock/clock.service';
import { PostsBackfillService } from '../src/sales-force/posts-backfill.service';
import { holderOfZoneAt, postsHeldAt } from '../src/sales-force/posts';
import { teamOf } from '../src/sales-force/team-of';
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

/** The real time, or a fixed instant once `set`. */
class FixedClock extends ClockService {
  private at: Date | null = null;
  override now(): Date {
    return this.at ? new Date(this.at.getTime()) : new Date();
  }
  set(at: Date): void {
    this.at = at;
  }
  reset(): void {
    this.at = null;
  }
}

const errorOf = (res: { body: unknown }) => res.body as ApiError;
interface Member {
  id: string;
  auth: AuthResponse;
}
type Who = { auth: { accessToken: string } };
type Tx = Parameters<Parameters<TestApp['prisma']['db']['$transaction']>[0]>[0];

// Instants a year ahead of the real time: every zone and its first holder row are older.
const YEAR = new Date().getUTCFullYear() + 1;
const at = (iso: string) => new Date(`${YEAR}-${iso}Z`);

/**
 * Phase 41a independent QA (task 04q): holder change edge cases, the freeze at the change
 * instant, the backfill interrupted mid batch, the rights of every role. Only what the tests
 * of tasks 01 to 03 do not already prove.
 */
describe('posts QA (phase 41a)', () => {
  let t: TestApp;
  const clock = new FixedClock();
  let d: RegisteredTenant;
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
  });

  const member = async (role: Role, managerId?: string | null, who = d): Promise<Member> => {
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
      .set('X-Forwarded-For', `10.44.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  const zone = async (body: object, by: Who = d): Promise<ZoneDto> =>
    (
      await as(by)
        .post('/field-zones', { name: `QA Poste ${++seq}`, ...body }, null)
        .expect((r) => {
          if (r.status !== 201) throw new Error(`zone ${r.status} ${JSON.stringify(r.body)}`);
        })
    ).body as ZoneDto;

  const assign = (userId: string, body: object) =>
    as(d).post(`/users/${userId}/zone-assignment`, body, null).expect(201);

  const change = (zoneId: string, userId: string | null, by: Who = d) =>
    as(by).post(`/field-zones/${zoneId}/holder`, { userId, reason: 'QA' });

  const moved = async (zoneId: string, userId: string | null) =>
    [
      ...((await change(zoneId, userId).expect(200)).body as ZoneHolderChangeDto).movedUserIds,
    ].sort();

  const managerOf = async (userId: string, who = d) =>
    (
      await asTenant(who.tenantId, () =>
        t.prisma.db.user.findUniqueOrThrow({ where: { id: userId }, select: { managerId: true } }),
      )
    ).managerId;

  const historyOf = (zoneId: string) =>
    asTenant(d.tenantId, () =>
      t.prisma.db.zoneResponsibleAssignment.findMany({
        where: { zoneId },
        orderBy: [{ fromAt: 'asc' }, { createdAt: 'asc' }],
      }),
    );

  const auditsOf = (action: string, entityId: string) =>
    asTenant(d.tenantId, () => t.prisma.db.auditLog.count({ where: { action, entityId } }));

  const inTx = <T>(fn: (tx: Tx) => Promise<T>, who = d) =>
    asTenant(who.tenantId, () => t.prisma.db.$transaction(fn));

  const setupStock = async (who: RegisteredTenant) => {
    const cat = await catalogOf(t, who);
    const unit = cat.units['PIECE']!.id;
    const created = await as(who)
      .post(
        '/products',
        {
          reference: `QA41-${Date.now()}-${++seq}`,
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
    const productId = (created.body as ProductDto).id;
    await as(who)
      .post('/stock/opening', {
        lines: [{ productId, unitId: unit, qty: '5000', unitCost: '50' }],
      })
      .expect(201);
    return { productId, piece: unit };
  };

  /** The owner of `who` sells one piece in the name of `sellerId`, at the clock's instant. */
  const sell = async (
    who: RegisteredTenant,
    stock: { productId: string; piece: string },
    sellerId: string,
  ): Promise<string> => {
    const c = (
      await as(who)
        .post('/clients', { code: `QA${++seq}`, name: `Client ${seq}` }, null)
        .expect(201)
    ).body as ClientDto;
    return (
      (
        await as(who)
          .post('/sales/quick', {
            documentDate: clock.now().toISOString().slice(0, 10),
            clientId: c.id,
            sellerId,
            lines: [{ productId: stock.productId, unitId: stock.piece, qty: '1' }],
          })
          .expect(201)
      ).body as SaleResultDto
    ).sale.id;
  };

  const postsOfSale = (id: string, who = d) =>
    asTenant(who.tenantId, () =>
      t.prisma.db.sale.findUniqueOrThrow({
        where: { id },
        select: {
          supervisorId: true,
          areaManagerId: true,
          supervisorZoneId: true,
          areaZoneId: true,
          teamFrozenAt: true,
        },
      }),
    );

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'Postes QA', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
  }, 120_000);
  afterAll(() => t.close());
  afterEach(() => clock.reset());

  // ------------------------------------------------------------------ holder change edges

  it('the same holder again: 200, nothing written, no audit, no version bump', async () => {
    const sup = await member('SUPERVISOR');
    const seller = await member('SELLER', sup.id);
    const city = await zone({ kind: 'CITY', communeCodes: [3501], responsibleUserId: sup.id });
    const res = await change(city.id, sup.id).expect(200);
    const body = res.body as ZoneHolderChangeDto;
    expect(body.previousHolderId).toBe(sup.id);
    expect(body.movedUserIds).toEqual([]);
    expect(body.zone.version).toBe(city.version);
    expect(await historyOf(city.id)).toHaveLength(1);
    expect(await auditsOf('ZONE_HOLDER_CHANGED', city.id)).toBe(0);
    expect(await managerOf(seller.id)).toBe(sup.id);
    // A vacant post set vacant again: the same.
    const empty = await zone({ kind: 'CITY', communeCodes: [3502], responsibleUserId: null });
    expect(
      ((await change(empty.id, null).expect(200)).body as ZoneHolderChangeDto).movedUserIds,
    ).toEqual([]);
    expect(await historyOf(empty.id)).toEqual([]);
  });

  it('vacant, then the same holder back: his team comes back, and the history reads it', async () => {
    const chef = await member('AREA_MANAGER');
    const area = await zone({
      kind: 'AREA',
      communeCodes: [3525, 3504],
      responsibleUserId: chef.id,
    });
    const sup = await member('SUPERVISOR', chef.id);
    const city = await zone({
      kind: 'CITY',
      parentZoneId: area.id,
      communeCodes: [3525],
      responsibleUserId: sup.id,
    });
    const s1 = await member('SELLER', sup.id);
    const s2 = await member('PREVENDEUR', sup.id);
    await assign(s1.id, { zoneId: city.id });
    await assign(s2.id, { communeCodes: [3525] });

    clock.set(at('03-01T08:00:00.000'));
    expect(await moved(city.id, null)).toEqual([s1.id, s2.id].sort());
    expect(await managerOf(s1.id)).toBe(chef.id);
    clock.set(at('03-10T08:00:00.000'));
    expect(await moved(city.id, sup.id)).toEqual([s1.id, s2.id].sort());
    expect(await managerOf(s1.id)).toBe(sup.id);
    expect(await managerOf(s2.id)).toBe(sup.id);
    expect((await historyOf(city.id)).map((r) => r.userId)).toEqual([sup.id, null, sup.id]);

    const holder = (iso: string) => inTx((tx) => holderOfZoneAt(tx, city.id, at(iso)));
    expect(await holder('02-28T08:00:00.000')).toBe(sup.id);
    expect(await holder('03-05T08:00:00.000')).toBeNull();
    expect(await holder('03-10T08:00:00.000')).toBe(sup.id);
  });

  it('a vacant city in an area with no holder: its team reports to nobody, and only its people come back', async () => {
    const area = await zone({ kind: 'AREA', communeCodes: [3505, 3506], responsibleUserId: null });
    const sup = await member('SUPERVISOR');
    const city = await zone({
      kind: 'CITY',
      parentZoneId: area.id,
      communeCodes: [3505],
      responsibleUserId: sup.id,
    });
    const inCity = await member('SELLER', sup.id);
    await assign(inCity.id, { zoneId: city.id });
    // Already reporting to nobody before: one assigned elsewhere, one with no place.
    const lost = await member('SELLER');
    await assign(lost.id, { communeCodes: [3506] });
    const freeLivreur = await member('LIVREUR');

    expect(await moved(city.id, null)).toEqual([inCity.id]);
    expect(await managerOf(inCity.id)).toBeNull();

    const next = await member('SUPERVISOR');
    expect(await moved(city.id, next.id)).toEqual([inCity.id]);
    expect(await managerOf(inCity.id)).toBe(next.id);
    expect(await managerOf(lost.id)).toBeNull();
    expect(await managerOf(freeLivreur.id)).toBeNull();
  });

  it('a chef de zone moved from one area to another: each area keeps its supervisors', async () => {
    const c1 = await member('AREA_MANAGER');
    const a1 = await zone({ kind: 'AREA', communeCodes: [3507, 3508], responsibleUserId: c1.id });
    const sup1 = await member('SUPERVISOR', c1.id);
    await zone({
      kind: 'CITY',
      parentZoneId: a1.id,
      communeCodes: [3507],
      responsibleUserId: sup1.id,
    });
    const a2 = await zone({ kind: 'AREA', communeCodes: [3509, 3510], responsibleUserId: null });
    const sup2 = await member('SUPERVISOR');
    await zone({
      kind: 'CITY',
      parentZoneId: a2.id,
      communeCodes: [3509],
      responsibleUserId: sup2.id,
    });

    // Still holding A1, he cannot take A2: one post of a kind.
    const refused = await change(a2.id, c1.id).expect(409);
    expect(errorOf(refused).code).toBe(ErrorCode.POST_ALREADY_HELD);
    expect(errorOf(refused).details).toMatchObject({ zoneId: a1.id });

    expect(await moved(a1.id, null)).toEqual([sup1.id]);
    expect(await managerOf(sup1.id)).toBeNull();
    expect(await moved(a2.id, c1.id)).toEqual([sup2.id]);
    expect(await managerOf(sup2.id)).toBe(c1.id);
    expect(await managerOf(sup1.id)).toBeNull();

    const c3 = await member('AREA_MANAGER');
    expect(await moved(a1.id, c3.id)).toEqual([sup1.id]);
    expect(await managerOf(sup1.id)).toBe(c3.id);
    expect(await managerOf(sup2.id)).toBe(c1.id);
  });

  it('a supervisor holding two cities (zones from before 41a): only the changed city goes', async () => {
    const sup = await member('SUPERVISOR');
    const x = await zone({ kind: 'CITY', communeCodes: [3511], responsibleUserId: sup.id });
    const y = await zone({ kind: 'CITY', communeCodes: [3512], responsibleUserId: sup.id });
    const inX = await member('SELLER', sup.id);
    const inY = await member('SELLER', sup.id);
    const livreur = await member('LIVREUR', sup.id);
    await assign(inX.id, { zoneId: x.id });
    await assign(inY.id, { communeCodes: [3512] });
    const sup2 = await member('SUPERVISOR');
    expect(await moved(x.id, sup2.id)).toEqual([inX.id]);
    expect(await managerOf(inY.id)).toBe(sup.id);
    // He still holds Y: his livreur with no place is Y's, not X's.
    expect(await managerOf(livreur.id)).toBe(sup.id);
    // And the new holder of X cannot take Y too.
    expect(errorOf(await change(y.id, sup2.id).expect(409)).code).toBe(ErrorCode.POST_ALREADY_HELD);
  });

  it("a new holder from the old holder's own team: the others report to him, he keeps his manager", async () => {
    const sup = await member('SUPERVISOR');
    const city = await zone({ kind: 'CITY', communeCodes: [3513], responsibleUserId: sup.id });
    const deputy = await member('SUPERVISOR', sup.id);
    const seller = await member('SELLER', sup.id);
    await assign(seller.id, { zoneId: city.id });
    expect(await moved(city.id, deputy.id)).toEqual([seller.id]);
    expect(await managerOf(seller.id)).toBe(deputy.id);
    expect(await managerOf(deputy.id)).toBe(sup.id);
  });

  it('refuses a deleted user and an unknown zone, changing nothing', async () => {
    const sup = await member('SUPERVISOR');
    const gone = await member('SUPERVISOR');
    await asTenant(d.tenantId, () =>
      t.prisma.db.user.update({ where: { id: gone.id }, data: { deletedAt: new Date() } }),
    );
    const city = await zone({ kind: 'CITY', communeCodes: [3514], responsibleUserId: sup.id });
    expect(errorOf(await change(city.id, gone.id).expect(400)).code).toBe(
      ErrorCode.VALIDATION_FAILED,
    );
    await change(randomUUID(), sup.id).expect(404);
    expect(await historyOf(city.id)).toHaveLength(1);
  });

  it('two changes of one post at the same moment: the cached holder is the last history row', async () => {
    const s0 = await member('SUPERVISOR');
    const s1 = await member('SUPERVISOR');
    const s2 = await member('SUPERVISOR');
    const city = await zone({ kind: 'CITY', communeCodes: [3520], responsibleUserId: s0.id });
    const seller = await member('SELLER', s0.id);
    await assign(seller.id, { zoneId: city.id });
    const [r1, r2] = await Promise.all([change(city.id, s1.id), change(city.id, s2.id)]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    const rows = await historyOf(city.id);
    expect(rows).toHaveLength(3);
    const cached = await asTenant(d.tenantId, () =>
      t.prisma.db.fieldZone.findUniqueOrThrow({ where: { id: city.id } }),
    );
    const last = await inTx((tx) => holderOfZoneAt(tx, city.id, new Date()));
    expect(cached.responsibleUserId).toBe(last);
    expect(await managerOf(seller.id)).toBe(last);
  });

  it('a change at the instant of the last row is written after it, even when that row was written ahead of the API clock', async () => {
    const s1 = await member('SUPERVISOR');
    const s2 = await member('SUPERVISOR');
    const city = await zone({ kind: 'CITY', communeCodes: [3521], responsibleUserId: null });
    const T = at('06-01T08:00:00.000');
    clock.set(T);
    // A history row of s1 at T whose write time is an hour ahead (clock skew between the
    // database and the API): the same fromAt as the next change, a later createdAt.
    await tamper(t)`INSERT INTO zone_responsible_assignments
      (id, "tenantId", "zoneId", "userId", "fromAt", "createdAt")
      VALUES (gen_random_uuid(), ${d.tenantId}::uuid, ${city.id}::uuid, ${s1.id}::uuid,
        ${T}, now() + interval '1 hour')`;
    await tamper(
      t,
    )`UPDATE field_zones SET "responsibleUserId" = ${s1.id}::uuid WHERE id = ${city.id}::uuid`;
    await change(city.id, s2.id).expect(200);
    const cached = await asTenant(d.tenantId, () =>
      t.prisma.db.fieldZone.findUniqueOrThrow({ where: { id: city.id } }),
    );
    expect(cached.responsibleUserId).toBe(s2.id);
    expect(await inTx((tx) => holderOfZoneAt(tx, city.id, T))).toBe(s2.id);
  });

  // ------------------------------------------------------------------ the change instant

  it('freeze at exactly the change instant: the new holder, on the same post; one millisecond before: the old', async () => {
    const stock = await setupStock(d);
    const chef = await member('AREA_MANAGER');
    const area = await zone({
      kind: 'AREA',
      communeCodes: [3515, 3526],
      responsibleUserId: chef.id,
    });
    const oldSup = await member('SUPERVISOR', chef.id);
    const newSup = await member('SUPERVISOR', chef.id);
    const city = await zone({
      kind: 'CITY',
      parentZoneId: area.id,
      communeCodes: [3515],
      responsibleUserId: oldSup.id,
    });
    const seller = await member('SELLER', oldSup.id);
    await assign(seller.id, { zoneId: city.id });

    const T = at('04-15T10:00:00.000');
    const before = new Date(T.getTime() - 1);
    clock.set(before);
    const saleBefore = await sell(d, stock, seller.id);
    clock.set(T);
    await change(city.id, newSup.id).expect(200);
    const saleAt = await sell(d, stock, seller.id);

    expect(await postsOfSale(saleBefore)).toMatchObject({
      supervisorId: oldSup.id,
      supervisorZoneId: city.id,
      areaZoneId: area.id,
    });
    expect(await postsOfSale(saleAt)).toMatchObject({
      supervisorId: newSup.id,
      areaManagerId: chef.id,
      supervisorZoneId: city.id,
      areaZoneId: area.id,
      teamFrozenAt: T,
    });
    expect(await inTx((tx) => holderOfZoneAt(tx, city.id, before))).toBe(oldSup.id);
    expect(await inTx((tx) => holderOfZoneAt(tx, city.id, T))).toBe(newSup.id);
    expect(await inTx((tx) => postsHeldAt(tx, oldSup.id, ZoneKind.CITY, T))).toEqual([]);
    expect(
      (await inTx((tx) => postsHeldAt(tx, oldSup.id, ZoneKind.CITY, before))).map((p) => p.zoneId),
    ).toEqual([city.id]);

    // Two changes at the very same instant: the one written last holds the post.
    const third = await member('SUPERVISOR', chef.id);
    await change(city.id, third.id).expect(200);
    expect(await inTx((tx) => holderOfZoneAt(tx, city.id, T))).toBe(third.id);
    expect(await inTx((tx) => postsHeldAt(tx, newSup.id, ZoneKind.CITY, T))).toEqual([]);
    const team = await inTx((tx) => teamOf(tx, seller.id, T));
    expect(team).toEqual({
      supervisorId: third.id,
      areaManagerId: chef.id,
      supervisorZoneId: city.id,
      areaZoneId: area.id,
    });
  });

  // ------------------------------------------------------------------ backfill interrupted

  it('the backfill stopped in the middle of a batch: a second run ends with what one clean run gives', async () => {
    const t3 = await registerTenant(t, 'Postes QA coupure', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, t3);
    const stock = await setupStock(t3);
    const chef = await member('AREA_MANAGER', null, t3);
    const area = await zone(
      { kind: 'AREA', communeCodes: [3527, 3518], responsibleUserId: chef.id },
      t3,
    );
    const sup = await member('SUPERVISOR', chef.id, t3);
    const city = await zone(
      { kind: 'CITY', parentZoneId: area.id, communeCodes: [3527], responsibleUserId: sup.id },
      t3,
    );
    const seller = await member('SELLER', sup.id, t3);
    const direct = await member('SELLER', chef.id, t3);
    clock.set(at('05-03T10:00:00.000'));
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) ids.push(await sell(t3, stock, seller.id));
    for (let i = 0; i < 3; i++) ids.push(await sell(t3, stock, direct.id));
    clock.reset();

    const live = new Map<string, unknown>();
    for (const id of ids) live.set(id, await postsOfSale(id, t3));
    // The live freeze gave the seller's sales the city and the chef's direct seller the area.
    expect(
      ids.slice(0, 4).map((id) => (live.get(id) as { supervisorZoneId: string }).supervisorZoneId),
    ).toEqual([city.id, city.id, city.id, city.id]);
    expect(ids.slice(4).map((id) => (live.get(id) as { areaZoneId: string }).areaZoneId)).toEqual([
      area.id,
      area.id,
      area.id,
    ]);
    await ownerTamper`UPDATE sales SET "supervisorZoneId" = NULL, "areaZoneId" = NULL
      WHERE "tenantId" = ${t3.tenantId}::uuid`;

    // The crash: the third row read throws, inside the second batch of 2.
    const backfill = t.app.get(PostsBackfillService);
    type WithIndex = { index: () => Promise<{ postsOf: (...a: never[]) => unknown }> };
    const target = backfill as unknown as WithIndex;
    const real = target.index.bind(backfill);
    const spy = jest.spyOn(target, 'index').mockImplementationOnce(async () => {
      const index = await real();
      const postsOf = index.postsOf.bind(index);
      let calls = 0;
      index.postsOf = (...a: never[]) => {
        if (++calls === 3) throw new Error('QA crash in the middle of a batch');
        return postsOf(...a);
      };
      return index;
    });
    await expect(backfill.run({ tenantIds: [t3.tenantId], batchSize: 2 })).rejects.toThrow(
      'QA crash',
    );
    spy.mockRestore();
    const resolvedAfterCrash = await asTenant(t3.tenantId, () =>
      t.prisma.db.sale.count({
        where: { OR: [{ supervisorZoneId: { not: null } }, { areaZoneId: { not: null } }] },
      }),
    );
    // The first batch is committed, the broken one rolled back whole.
    expect(resolvedAfterCrash).toBe(2);

    const again = await backfill.run({ tenantIds: [t3.tenantId], batchSize: 2 });
    expect(again.sales.resolved).toBe(ids.length - 2);
    for (const id of ids) expect(await postsOfSale(id, t3)).toEqual(live.get(id));
    const third = await backfill.run({ tenantIds: [t3.tenantId], batchSize: 2 });
    expect(third.sales.resolved).toBe(0);
    expect(third.holders).toBe(0);
  });

  // ------------------------------------------------------------------ rights

  it('every role but the owner and the managers with USERS_MANAGE is refused the holder change', async () => {
    const sup = await member('SUPERVISOR');
    const city = await zone({ kind: 'CITY', communeCodes: [3519], responsibleUserId: null });
    const roles: Role[] = [
      'SELLER',
      'STOREKEEPER',
      'SUPERVISOR',
      'LIVREUR',
      'AREA_MANAGER',
      'PREVENDEUR',
    ];
    for (const role of roles) {
      const who = await member(role);
      const res = await change(city.id, sup.id, who);
      expect([role, res.status]).toEqual([role, 403]);
    }
    expect(await historyOf(city.id)).toEqual([]);
    // A manager also needs USERS_MANAGE (phase 41a fix, 04s S2).
    const manager = await member('MANAGER');
    await change(city.id, sup.id, manager).expect(403);
    await tamper(
      t,
    )`UPDATE users SET "permissionGrants" = ARRAY['USERS_MANAGE'] WHERE id = ${manager.id}::uuid`;
    await change(city.id, sup.id, manager).expect(200);
  });
});
