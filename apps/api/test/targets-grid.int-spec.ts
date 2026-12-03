import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  algiersDay,
  type ApiError,
  type AuthResponse,
  type CopyTargetsResultDto,
  ErrorCode,
  type IncentivePlanDto,
  type IncentiveRunDetailDto,
  type MyObjectivesDto,
  type PutTargetsResultDto,
  type Role,
  type SalesTargetDto,
  type TargetsGridDto,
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

const errorOf = (res: { body: unknown }) => res.body as ApiError;
const MAR = '2027-03';
const FEB = '2027-02';
const APR = '2027-04';
const MAY = '2027-05';
const JUN = '2027-06';

interface Member {
  id: string;
  auth: { accessToken: string };
}

/** Phase 40e: the SVP targets grid (caisses and DA), TARGETS_EDIT, reste à répartir, copy. */
describe('targets grid (phase 40e)', () => {
  let t: TestApp;
  let d: RegisteredTenant;
  let other: RegisteredTenant;
  let seq = 0;

  // Area 1: chef -> sup1 (a1, a2) and sup2 (b1). Another area: sup3 (x1), no chef.
  let chef: Member;
  let sup1: Member;
  let sup2: Member;
  let sup3: Member;
  let a1: Member;
  let a2: Member;
  let b1: Member;
  let x1: Member;
  let prevendeur: Member;
  let family: string;
  let subFamily: string;
  let p1: string;
  let p2: string;
  let p3: string;

  const as = (who: { auth: { accessToken: string } }) => ({
    get: (url: string) =>
      t
        .http()
        .get(url)
        .set(...bearer(who.auth.accessToken)),
    post: (url: string, body: object = {}) =>
      t
        .http()
        .post(url)
        .set(...bearer(who.auth.accessToken))
        .set('Idempotency-Key', randomUUID())
        .send(body),
    put: (url: string, body: object) =>
      t
        .http()
        .put(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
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
    const login = await t
      .http()
      .post('/auth/login')
      .set('X-Forwarded-For', `10.48.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  const grid = async (who: Member | RegisteredTenant, period: string, teamOf?: string) =>
    (
      await as(who)
        .get(`/targets?period=${period}${teamOf ? `&teamOf=${teamOf}` : ''}`)
        .expect(200)
    ).body as TargetsGridDto;

  const put = (who: Member | RegisteredTenant, period: string, cells: object[]) =>
    as(who).put(`/targets?period=${period}`, { cells });

  const cell = (
    subject: { userId: string } | { teamManagerId: string } | { company: true },
    metric: 'CAISSES' | 'CA_TTC' | 'NB_BL',
    value: string | null,
    scope: object | null = null,
  ) => ({ ...subject, metric, scope, value });
  const company = { company: true } as const;
  const u = (m: Member) => ({ userId: m.id });
  const team = (m: Member) => ({ teamManagerId: m.id });

  const stored = (tenantId: string, period: string) =>
    asTenant(tenantId, () =>
      t.prisma.db.salesTarget.findMany({
        where: { periodStart: new Date(`${period}-01T00:00:00.000Z`) },
        orderBy: [{ createdAt: 'asc' }],
      }),
    );

  // Oldest first: a read without an ORDER BY returns rows in disk order, which a busy
  // database changes (the tests pick the last audit row).
  const audits = (tenantId: string, action: string) =>
    asTenant(tenantId, () =>
      t.prisma.db.auditLog.findMany({ where: { action }, orderBy: [{ createdAt: 'asc' }] }),
    );

  beforeAll(async () => {
    t = await createTestApp();
    d = await registerTenant(t, 'Objectifs SVP', { activity: Activity.DISTRIBUTEUR });
    other = await registerTenant(t, 'Autre société', { activity: Activity.DISTRIBUTEUR });
    chef = await member(d, 'AREA_MANAGER');
    sup1 = await member(d, 'SUPERVISOR', chef.id);
    sup2 = await member(d, 'SUPERVISOR', chef.id);
    sup3 = await member(d, 'SUPERVISOR');
    a1 = await member(d, 'SELLER', sup1.id);
    a2 = await member(d, 'SELLER', sup1.id);
    b1 = await member(d, 'SELLER', sup2.id);
    x1 = await member(d, 'SELLER', sup3.id);
    prevendeur = await member(d, 'PREVENDEUR', sup1.id);

    const catalog = await catalogOf(t, d);
    const ids = await asTenant(d.tenantId, async () => {
      const fam = await t.prisma.db.category.create({
        data: { tenantId: d.tenantId, name: 'Boissons' },
      });
      const sub = await t.prisma.db.category.create({
        data: { tenantId: d.tenantId, name: 'Jus', parentId: fam.id },
      });
      return { fam: fam.id, sub: sub.id };
    });
    family = ids.fam;
    subFamily = ids.sub;
    p1 = (await createProduct(t, d, catalog, { designation: 'Eau 1,5 L' })).id;
    p2 = (await createProduct(t, d, catalog, { designation: 'Jus orange' })).id;
    p3 = (await createProduct(t, d, catalog, { designation: 'Sans famille' })).id;
    await asTenant(d.tenantId, async () => {
      await t.prisma.db.product.update({ where: { id: p1 }, data: { categoryId: family } });
      await t.prisma.db.product.update({ where: { id: p2 }, data: { categoryId: subFamily } });
    });
  });
  afterAll(() => t.close());

  describe('metrics: grid figures, not bonus figures', () => {
    it('a bonus rule or gate on CAISSES or CA_TTC is refused; the phase 18 grid is unchanged', async () => {
      const plan = (
        await as(d)
          .post('/incentive-plans', { name: 'Primes', period: 'MONTH', validFrom: '2027-01-01' })
          .expect(201)
      ).body as IncentivePlanDto;
      for (const metric of ['CAISSES', 'CA_TTC', 'NB_BL']) {
        const rule = await as(d).post(`/incentive-plans/${plan.id}/rules`, {
          name: `Prime ${metric}`,
          appliesTo: 'ROLE',
          roleOrUserId: 'SELLER',
          params: { type: 'FIXED_ON_TARGET', metric, minPct: '100', amount: '1000', gates: [] },
        });
        expect(rule.status).toBe(400);
        expect(JSON.stringify(rule.body)).toContain('metric_not_for_bonus');
        const gate = await as(d).post(`/incentive-plans/${plan.id}/rules`, {
          name: `Porte ${metric}`,
          appliesTo: 'ROLE',
          roleOrUserId: 'SELLER',
          params: {
            type: 'FIXED_ON_TARGET',
            metric: 'CA_HT',
            minPct: '100',
            amount: '1000',
            gates: [{ metric, min: '1' }],
          },
        });
        expect(gate.status).toBe(400);
        expect(JSON.stringify(gate.body)).toContain('metric_not_for_bonus');
      }
      // A normal rule still works, and the phase 18 bulk keeps to bonus figures.
      await as(d)
        .post(`/incentive-plans/${plan.id}/rules`, {
          name: 'Prime CA',
          appliesTo: 'ROLE',
          roleOrUserId: 'SELLER',
          params: {
            type: 'FIXED_ON_TARGET',
            metric: 'CA_HT',
            minPct: '100',
            amount: '1000',
            gates: [],
          },
        })
        .expect(201);
      const bulk = await as(d).put('/sales-targets/bulk', {
        period: MAR,
        metric: 'CAISSES',
        rows: [{ userId: a1.id, value: '5' }],
      });
      expect(bulk.status).toBe(400);
      await as(d)
        .put('/sales-targets/bulk', {
          period: MAR,
          metric: 'CA_HT',
          rows: [{ userId: a1.id, value: '5000' }],
        })
        .expect(200);
      await asTenant(d.tenantId, () =>
        t.prisma.db.salesTarget.deleteMany({ where: { metric: 'CA_HT' } }),
      );
    });

    it('the phase 18 list and "mes objectifs" ignore the grid figures', async () => {
      await put(sup1, MAR, [cell(u(a1), 'CAISSES', '10'), cell(u(a1), 'CA_TTC', '500000')]).expect(
        200,
      );
      const list = (await as(d).get(`/sales-targets?period=${MAR}`).expect(200))
        .body as SalesTargetDto[];
      expect(list.filter((x) => x.metric === 'CAISSES' || x.metric === 'CA_TTC')).toEqual([]);
      const mine = await as(a1).get('/me/objectives').expect(200);
      expect((mine.body as MyObjectivesDto).items.map((i) => i.metric)).not.toContain('CAISSES');
      await put(sup1, MAR, [cell(u(a1), 'CAISSES', null), cell(u(a1), 'CA_TTC', null)]).expect(200);
      expect(await stored(d.tenantId, MAR)).toEqual([]);
    });
  });

  describe('the grid and "reste à répartir"', () => {
    it('shows the totals, families (sub-families folded) and products as columns', async () => {
      const g = await grid(sup1, MAR);
      const keys = g.columns.map((c) => c.key);
      expect(keys[0]).toBe('total');
      const fam = g.columns.find((c) => c.key === `c:${family}`)!;
      const sub = g.columns.find((c) => c.key === `c:${subFamily}`)!;
      expect(fam).toMatchObject({ kind: 'FAMILY', label: 'Boissons', parentKey: null });
      expect(sub).toMatchObject({ kind: 'FAMILY', label: 'Jus', parentKey: `c:${family}` });
      expect(g.columns.find((c) => c.key === `p:${p1}`)).toMatchObject({
        kind: 'PRODUCT',
        parentKey: `c:${family}`,
      });
      expect(g.columns.find((c) => c.key === `p:${p3}`)).toMatchObject({
        kind: 'PRODUCT',
        parentKey: null,
      });
    });

    it('a supervisor sees his sellers and pré-vendeurs only, with the team target on top', async () => {
      const g = await grid(sup1, MAR);
      expect(g.lead).toMatchObject({ id: sup1.id, role: 'SUPERVISOR' });
      expect(g.canEdit).toBe(true);
      expect(g.rows.map((r) => r.id).sort()).toEqual([a1.id, a2.id, prevendeur.id].sort());
      expect(g.rows.every((r) => !r.team)).toBe(true);
      // No team target yet: nothing received, nothing to split.
      expect(g.received).toEqual({});
      expect(g.remaining).toEqual({});
    });

    it('reste à répartir: positive, zero, negative, and null without a team target', async () => {
      // The company gave sup1's team 200 caisses and 1 000 000 DA in total, 50 on Boissons.
      await put(d, MAR, [
        cell(team(sup1), 'CAISSES', '200'),
        cell(team(sup1), 'CA_TTC', '1000000'),
        cell(team(sup1), 'CAISSES', '50', { categoryId: family }),
      ]).expect(200);
      // sup1 splits it: a1 100 + a2 60 caisses, a1 400000 DA, and a1 20 on Boissons.
      const res = await put(sup1, MAR, [
        cell(u(a1), 'CAISSES', '100'),
        cell(u(a2), 'CAISSES', '60'),
        cell(u(a1), 'CA_TTC', '400000.50'),
        cell(u(a1), 'CAISSES', '20', { categoryId: family }),
        // A cell on a column with no team target (Jus): the remaining stays null.
        cell(u(a2), 'CAISSES', '5', { categoryId: subFamily }),
      ]).expect(200);
      expect(res.body as PutTargetsResultDto).toEqual({ created: 5, updated: 0, removed: 0 });

      const g = await grid(sup1, MAR);
      expect(g.received).toEqual({
        total: { caisses: '200.000', da: '1000000.00', nbBl: null },
        [`c:${family}`]: { caisses: '50.000', da: null, nbBl: null },
      });
      expect(g.remaining).toEqual({
        total: { caisses: '40.000', da: '599999.50', nbBl: null },
        [`c:${family}`]: { caisses: '30.000', da: null, nbBl: null },
      });
      const row = (id: string) => g.rows.find((r) => r.id === id)!;
      expect(row(a1.id).cells['total']).toEqual({
        caisses: '100.000',
        da: '400000.50',
        nbBl: null,
      });
      expect(row(a2.id).cells[`c:${subFamily}`]).toEqual({
        caisses: '5.000',
        da: null,
        nbBl: null,
      });
      expect(row(prevendeur.id).cells).toEqual({});

      // More given than received: negative, accepted, never blocking.
      await put(sup1, MAR, [cell(u(a2), 'CAISSES', '130')]).expect(200);
      expect((await grid(sup1, MAR)).remaining!['total']!.caisses).toBe('-30.000');
      // Back to exactly zero.
      await put(sup1, MAR, [cell(u(a2), 'CAISSES', '100')]).expect(200);
      expect((await grid(sup1, MAR)).remaining!['total']!.caisses).toBe('0.000');
      // The team target removed: no remaining on that column.
      await put(d, MAR, [cell(team(sup1), 'CAISSES', null)]).expect(200);
      const after = await grid(sup1, MAR);
      expect(after.received!['total']).toEqual({ caisses: null, da: '1000000.00', nbBl: null });
      expect(after.remaining!['total']).toEqual({ caisses: null, da: '599999.50', nbBl: null });
    });

    it('a chef de zone sees the supervisors of his area with their team target', async () => {
      await put(chef, MAR, [
        cell(team(chef), 'CAISSES', '500'),
        cell(team(sup1), 'CAISSES', '300'),
        cell(team(sup2), 'CAISSES', '150'),
      ]).expect(200);
      const g = await grid(chef, MAR);
      expect(g.lead).toMatchObject({ id: chef.id, role: 'AREA_MANAGER' });
      expect(g.rows.map((r) => r.id).sort()).toEqual([sup1.id, sup2.id].sort());
      expect(g.rows.every((r) => r.team)).toBe(true);
      expect(g.received!['total']!.caisses).toBe('500.000');
      expect(g.remaining!['total']!.caisses).toBe('50.000');
      // He can open one of his supervisors' teams too.
      const one = await grid(chef, MAR, sup1.id);
      expect(one.lead!.id).toBe(sup1.id);
      expect(one.rows.map((r) => r.id).sort()).toEqual([a1.id, a2.id, prevendeur.id].sort());
      await put(d, MAR, [
        cell(team(chef), 'CAISSES', null),
        cell(team(sup1), 'CAISSES', null),
        cell(team(sup2), 'CAISSES', null),
      ]).expect(200);
    });

    it('the owner sees the leads of the company, and opens one team with teamOf', async () => {
      const all = await grid(d, MAR);
      expect(all.lead).toBeNull();
      // The company line is there (phase 40f), empty until someone types it.
      expect(all.received).toEqual({});
      expect(all.remaining).toEqual({});
      expect(all.rows.map((r) => r.id).sort()).toEqual([chef.id, sup1.id, sup2.id, sup3.id].sort());
      const one = await grid(d, MAR, sup3.id);
      expect(one.rows.map((r) => r.id)).toEqual([x1.id]);
      // A seller is not a team lead.
      const bad = await as(d).get(`/targets?period=${MAR}&teamOf=${a1.id}`);
      expect(bad.status).toBe(400);
    });

    it('the office sees the sellers with no supervisor and no chef de zone under "Sans superviseur", and edits them', async () => {
      const SEP = '2027-09';
      const OCT = '2027-10';
      const manager = await member(d, 'MANAGER');
      const lone = await member(d, 'SELLER');
      const loneP = await member(d, 'PREVENDEUR', manager.id);
      const direct = await member(d, 'SELLER', chef.id);
      const all = await grid(manager, SEP);
      const grouped = all.rows.filter((r) => r.group === 'noSupervisor');
      expect(grouped.map((r) => r.id).sort()).toEqual([lone.id, loneP.id].sort());
      expect(grouped.every((r) => !r.team)).toBe(true);
      // The leads keep their team rows, with no group; the group comes after them.
      expect(all.rows.filter((r) => r.group === null).every((r) => r.team)).toBe(true);
      const first = all.rows.findIndex((r) => r.group === 'noSupervisor');
      expect(all.rows.slice(first).every((r) => r.group === 'noSupervisor')).toBe(true);
      // A seller under a chef de zone or a supervisor is in that team, not here.
      expect(all.rows.map((r) => r.id)).not.toContain(direct.id);
      expect(all.rows.map((r) => r.id)).not.toContain(a1.id);
      // The manager and the owner type their cells; the grid shows them.
      await put(manager, SEP, [
        cell(u(lone), 'CAISSES', '12'),
        cell(u(loneP), 'CA_TTC', '30000'),
      ]).expect(200);
      const back = await grid(d, SEP);
      expect(back.rows.find((r) => r.id === lone.id)!.cells['total']).toEqual({
        caisses: '12.000',
        da: null,
        nbBl: null,
      });
      // A supervisor's grid never shows them.
      expect((await grid(sup1, SEP)).rows.map((r) => r.id)).not.toContain(lone.id);
      // The company copy brings them to the next month.
      const copied = await as(manager).post('/targets/copy', { from: SEP, to: OCT }).expect(200);
      expect(copied.body as CopyTargetsResultDto).toEqual({ copied: 2, skipped: 0 });
      const oct = await grid(manager, OCT);
      expect(oct.rows.find((r) => r.id === loneP.id)!.cells['total']).toEqual({
        caisses: null,
        da: '30000.00',
        nbBl: null,
      });
    });
  });

  describe('who may edit whom (TARGETS_EDIT)', () => {
    it('a supervisor edits his team, and is refused on another team (nothing is written)', async () => {
      const before = (await stored(d.tenantId, APR)).length;
      // One good cell and one on a member of another team: all refused.
      const res = await put(sup1, APR, [
        cell(u(a1), 'CAISSES', '10'),
        cell(u(b1), 'CAISSES', '10'),
      ]);
      expect(res.status).toBe(403);
      expect(errorOf(res).code).toBe(ErrorCode.FORBIDDEN);
      expect((await stored(d.tenantId, APR)).length).toBe(before);
      // The team target of another supervisor, and of his own chef de zone.
      for (const subject of [team(sup2), team(chef), team(sup3), u(chef)]) {
        const r = await put(sup1, APR, [cell(subject, 'CAISSES', '10')]);
        expect(r.status).toBe(403);
      }
      // His own team and himself.
      await put(sup1, APR, [
        cell(team(sup1), 'CAISSES', '30'),
        cell(u(a1), 'CAISSES', '10'),
      ]).expect(200);
      // Reading another team is refused as well.
      expect((await as(sup1).get(`/targets?period=${APR}&teamOf=${sup2.id}`)).status).toBe(403);
      expect((await as(sup1).get(`/targets?period=${APR}&teamOf=${chef.id}`)).status).toBe(403);
    });

    it('a chef de zone edits his supervisors and their members, not another area', async () => {
      await put(chef, APR, [
        cell(team(sup1), 'CA_TTC', '900000'),
        cell(team(sup2), 'CA_TTC', '700000'),
        cell(u(a2), 'CAISSES', '12'),
        cell(u(b1), 'CAISSES', '14'),
        cell(team(chef), 'CA_TTC', '2000000'),
      ]).expect(200);
      for (const subject of [team(sup3), u(x1), u(sup3)]) {
        const r = await put(chef, APR, [cell(subject, 'CAISSES', '1')]);
        expect(r.status).toBe(403);
      }
      expect((await as(chef).get(`/targets?period=${APR}&teamOf=${sup3.id}`)).status).toBe(403);
    });

    it('the owner edits everyone', async () => {
      await put(d, APR, [
        cell(u(x1), 'CAISSES', '7'),
        cell(team(sup3), 'CAISSES', '70'),
        cell(u(a1), 'CAISSES', '11'),
      ]).expect(200);
      const rows = await stored(d.tenantId, APR);
      expect(rows.find((r) => r.userId === x1.id)?.targetValue.toString()).toBe('7');
    });

    it('a seller reads his own row only, and cannot write', async () => {
      const g = await grid(a1, APR);
      expect(g.canEdit).toBe(false);
      expect(g.lead).toBeNull();
      expect(g.rows.map((r) => r.id)).toEqual([a1.id]);
      expect(g.rows[0]!.cells['total']).toEqual({ caisses: '11.000', da: null, nbBl: null });
      expect(g.received).toBeNull();
      const w = await put(a1, APR, [cell(u(a1), 'CAISSES', '999')]);
      expect(w.status).toBe(403);
      expect(errorOf(w).code).toBe(ErrorCode.FORBIDDEN);
      const c = await as(a1).post('/targets/copy', { from: MAR, to: MAY });
      expect(c.status).toBe(403);
      expect(
        (await as(a1).get(`/targets?period=${APR}&teamOf=${sup1.id}`).expect(200)).body,
      ).toMatchObject({
        canEdit: false,
        rows: [{ id: a1.id }],
      });
    });

    it('is grantable and revocable like any permission, and never above the grantee scope', async () => {
      const keeper = await member(d, 'STOREKEEPER');
      expect((await put(keeper, APR, [cell(u(a1), 'CAISSES', '1')])).status).toBe(403);
      await as(d)
        .put(`/users/${keeper.id}/permissions`, { grants: ['TARGETS_EDIT'], revokes: [] })
        .expect(200);
      // Granted, he still reaches only his own subtree (himself): not a1.
      const keeperLogin = await t
        .http()
        .post('/auth/login')
        .set('X-Forwarded-For', '10.48.250.1')
        .send({
          email: (
            await asTenant(d.tenantId, () =>
              t.prisma.db.user.findUniqueOrThrow({ where: { id: keeper.id } }),
            )
          ).email,
          password: 'Password123!',
        })
        .expect(200);
      const granted = { id: keeper.id, auth: keeperLogin.body as AuthResponse };
      expect((await put(granted, APR, [cell(u(a1), 'CAISSES', '1')])).status).toBe(403);
      // A supervisor whose permission is revoked reads his own row only.
      await as(d)
        .put(`/users/${sup2.id}/permissions`, { grants: [], revokes: ['TARGETS_EDIT'] })
        .expect(200);
      const sup2Login = await t
        .http()
        .post('/auth/login')
        .set('X-Forwarded-For', '10.48.250.2')
        .send({
          email: (
            await asTenant(d.tenantId, () =>
              t.prisma.db.user.findUniqueOrThrow({ where: { id: sup2.id } }),
            )
          ).email,
          password: 'Password123!',
        })
        .expect(200);
      const revoked = { id: sup2.id, auth: sup2Login.body as AuthResponse };
      expect((await put(revoked, APR, [cell(u(b1), 'CAISSES', '1')])).status).toBe(403);
      const g = await grid(revoked, APR);
      expect(g.canEdit).toBe(false);
      expect(g.rows.map((r) => r.id)).toEqual([sup2.id]);
      await as(d).put(`/users/${sup2.id}/permissions`, { grants: [], revokes: [] }).expect(200);
    });

    it('opening the grid needs TARGETS_VIEW (or TARGETS_EDIT); what is read keeps its scope', async () => {
      const relogin = async (who: Member, ip: string): Promise<Member> => {
        const email = (
          await asTenant(d.tenantId, () =>
            t.prisma.db.user.findUniqueOrThrow({ where: { id: who.id } }),
          )
        ).email;
        const res = await t
          .http()
          .post('/auth/login')
          .set('X-Forwarded-For', ip)
          .send({ email, password: 'Password123!' })
          .expect(200);
        return { id: who.id, auth: res.body as AuthResponse };
      };
      const keeper = await member(d, 'STOREKEEPER');
      const livreur = await member(d, 'LIVREUR');
      for (const who of [keeper, livreur]) {
        const res = await as(who).get(`/targets?period=${APR}`);
        expect(res.status).toBe(403);
        expect((res.body as { code: string }).code).toBe('FORBIDDEN');
      }
      // Granted the view, the storekeeper reads his own row only.
      await as(d)
        .put(`/users/${keeper.id}/permissions`, { grants: ['TARGETS_VIEW'], revokes: [] })
        .expect(200);
      const viewer = await grid(await relogin(keeper, '10.48.250.3'), APR);
      expect(viewer.canEdit).toBe(false);
      expect(viewer.rows.map((r) => r.id)).toEqual([keeper.id]);
      // A seller whose view is taken away is refused; a supervisor keeps it with the edit.
      await as(d)
        .put(`/users/${a2.id}/permissions`, { grants: [], revokes: ['TARGETS_VIEW'] })
        .expect(200);
      expect(
        (await as(await relogin(a2, '10.48.250.4')).get(`/targets?period=${APR}`)).status,
      ).toBe(403);
      await as(d)
        .put(`/users/${sup1.id}/permissions`, { grants: [], revokes: ['TARGETS_VIEW'] })
        .expect(200);
      expect((await grid(await relogin(sup1, '10.48.250.5'), APR)).canEdit).toBe(true);
      for (const id of [a2.id, sup1.id]) {
        await as(d).put(`/users/${id}/permissions`, { grants: [], revokes: [] }).expect(200);
      }
    });
  });

  describe('bulk write', () => {
    it('is all or nothing: one bad cell rolls back the others', async () => {
      const before = await stored(d.tenantId, JUN);
      const res = await put(d, JUN, [
        cell(u(a1), 'CAISSES', '10'),
        cell(u(a2), 'CAISSES', '20'),
        cell(u(a1), 'CAISSES', '5', { productId: randomUUID() }),
      ]);
      expect(res.status).toBe(404);
      expect(await stored(d.tenantId, JUN)).toEqual(before);
      // An archived product is refused too.
      const archived = await asTenant(d.tenantId, () =>
        t.prisma.db.product.update({ where: { id: p3 }, data: { deletedAt: new Date() } }),
      );
      const dead = await put(d, JUN, [
        cell(u(a1), 'CAISSES', '10'),
        cell(u(a1), 'CAISSES', '5', { productId: archived.id }),
      ]);
      expect(dead.status).toBe(404);
      expect(await stored(d.tenantId, JUN)).toEqual(before);
      await asTenant(d.tenantId, () =>
        t.prisma.db.product.update({ where: { id: p3 }, data: { deletedAt: null } }),
      );
      // A deactivated user is refused.
      const gone = await member(d, 'SELLER', sup1.id);
      await asTenant(d.tenantId, () =>
        t.prisma.db.user.update({ where: { id: gone.id }, data: { deletedAt: new Date() } }),
      );
      expect((await put(d, JUN, [cell(u(gone), 'CAISSES', '1')])).status).toBe(404);
    });

    it('refuses bad values, a bonus figure and the same cell twice', async () => {
      for (const bad of [
        cell(u(a1), 'CAISSES', '1.1234'),
        cell(u(a1), 'CA_TTC', '10.123'),
        cell(u(a1), 'CAISSES', '-3'),
        { ...u(a1), metric: 'CA_HT', scope: null, value: '1' },
        { ...u(a1), ...team(sup1), metric: 'CAISSES', scope: null, value: '1' },
      ]) {
        expect((await put(d, JUN, [bad])).status).toBe(400);
      }
      const twice = await put(d, JUN, [cell(u(a1), 'CAISSES', '1'), cell(u(a1), 'CAISSES', '2')]);
      expect(twice.status).toBe(400);
      expect(JSON.stringify(twice.body)).toContain('duplicate_cell');
      expect(
        (await as(d).put(`/targets?period=2027-13`, { cells: [cell(u(a1), 'CAISSES', '1')] }))
          .status,
      ).toBe(400);
      expect(await stored(d.tenantId, JUN)).toEqual([]);
    });

    it('takes product, family and brand scopes, updates and clears, and audits one row with the changes', async () => {
      const brand = (
        await as(d)
          .post('/brands', { name: `Marque ${randomUUID().slice(0, 6)}` })
          .expect(201)
      ).body as { id: string };
      const marker = await asTenant(d.tenantId, () => t.prisma.db.auditLog.count());
      const res = await put(d, JUN, [
        cell(u(a1), 'CAISSES', '10'),
        cell(u(a1), 'CAISSES', '4', { productId: p1 }),
        cell(u(a1), 'CAISSES', '6', { categoryId: family }),
        cell(u(a1), 'CA_TTC', '90000', { brandId: brand.id }),
      ]).expect(200);
      expect(res.body).toEqual({ created: 4, updated: 0, removed: 0 });
      const saved = await audits(d.tenantId, 'TARGETS_GRID_SAVED');
      expect(saved.length).toBeGreaterThanOrEqual(1);
      expect(await asTenant(d.tenantId, () => t.prisma.db.auditLog.count())).toBe(marker + 1);
      const row = saved.at(-1)!;
      const after = row.after as {
        changes: { before: string | null; after: string | null; subject: string }[];
      };
      expect(after.changes).toHaveLength(4);
      expect(after.changes.every((c) => c.before === null && c.subject === a1.id)).toBe(true);
      expect(after.changes.map((c) => c.after).sort()).toEqual([
        '10.000',
        '4.000',
        '6.000',
        '90000.00',
      ]);

      // Same body again: nothing changes, no new audit row. A change and a clear are counted.
      const same = await put(d, JUN, [cell(u(a1), 'CAISSES', '10')]).expect(200);
      expect(same.body).toEqual({ created: 0, updated: 0, removed: 0 });
      const two = await put(d, JUN, [
        cell(u(a1), 'CAISSES', '12'),
        cell(u(a1), 'CAISSES', null, { productId: p1 }),
      ]).expect(200);
      expect(two.body).toEqual({ created: 0, updated: 1, removed: 1 });
      const last = (await audits(d.tenantId, 'TARGETS_GRID_SAVED')).at(-1)!;
      const changes = (last.after as { changes: { before: string; after: string | null }[] })
        .changes;
      expect(changes.map((c) => [c.before, c.after]).sort()).toEqual([
        ['10.000', '12.000'],
        ['4.000', null],
      ]);
      // The brand cell is stored, but the grid shows families and products only.
      const g = await grid(d, JUN, sup1.id);
      expect(g.rows.find((r) => r.id === a1.id)!.cells['total']!.caisses).toBe('12.000');
      expect(g.rows.find((r) => r.id === a1.id)!.cells[`c:${family}`]!.caisses).toBe('6.000');
      expect(Object.keys(g.rows.find((r) => r.id === a1.id)!.cells).sort()).toEqual(
        ['total', `c:${family}`].sort(),
      );
      await asTenant(d.tenantId, () =>
        t.prisma.db.salesTarget.deleteMany({
          where: { periodStart: new Date(`${JUN}-01T00:00:00.000Z`) },
        }),
      );
    });

    it('a closed month (bonuses approved) refuses writes and copies', async () => {
      const plan = (
        await as(d)
          .post('/incentive-plans', { name: 'Gelé', period: 'MONTH', validFrom: '2027-01-01' })
          .expect(201)
      ).body as IncentivePlanDto;
      await asTenant(d.tenantId, () =>
        t.prisma.db.incentiveRun.create({
          data: {
            tenantId: d.tenantId,
            planId: plan.id,
            periodStart: new Date('2027-07-01T00:00:00.000Z'),
            periodEnd: new Date('2027-07-31T00:00:00.000Z'),
            status: 'APPROVED',
            computedAt: new Date(),
          },
        }),
      );
      const w = await put(d, '2027-07', [cell(u(a1), 'CAISSES', '1')]);
      expect(w.status).toBe(409);
      expect(errorOf(w).code).toBe(ErrorCode.PERIOD_APPROVED);
      const c = await as(d).post('/targets/copy', { from: MAR, to: '2027-07' });
      expect(c.status).toBe(409);
      expect(errorOf(c).code).toBe(ErrorCode.PERIOD_APPROVED);
      // The month before is open.
      await put(d, '2027-06', [cell(u(a1), 'CAISSES', '1')]).expect(200);
      await put(d, '2027-06', [cell(u(a1), 'CAISSES', null)]).expect(200);
    });
  });

  describe('copy last month', () => {
    it('fills only the empty cells, never overwrites, counts and audits', async () => {
      // FEB: a1 total 10, a2 total 20, a1 on product p1 3, sup1 team 100 DA.
      await put(d, FEB, [
        cell(u(a1), 'CAISSES', '10'),
        cell(u(a2), 'CAISSES', '20'),
        cell(u(a1), 'CAISSES', '3', { productId: p1 }),
        cell(team(sup1), 'CA_TTC', '100000'),
        cell(u(b1), 'CAISSES', '8'),
      ]).expect(200);
      // MAY already holds a1's total (99) and nothing else.
      await put(d, MAY, [cell(u(a1), 'CAISSES', '99')]).expect(200);

      const res = await as(sup1).post('/targets/copy', { from: FEB, to: MAY }).expect(200);
      // sup1's scope: a1 total (skipped, filled), a2 total, a1/p1, his team DA. b1 is not his.
      expect(res.body as CopyTargetsResultDto).toEqual({ copied: 3, skipped: 1 });
      const may = await stored(d.tenantId, MAY);
      expect(may).toHaveLength(4);
      expect(may.find((r) => r.userId === a1.id && r.scopeKey === '')?.targetValue.toString()).toBe(
        '99',
      );
      expect(may.find((r) => r.userId === a2.id)?.targetValue.toString()).toBe('20');
      expect(may.find((r) => r.userId === b1.id)).toBeUndefined();
      const log = (await audits(d.tenantId, 'TARGETS_COPIED')).at(-1)!;
      expect(log.after).toMatchObject({ from: FEB, to: MAY, copied: 3, skipped: 1 });
      expect(log.userId).toBe(sup1.id);

      // A second copy adds nothing and is not audited again.
      const count = (await audits(d.tenantId, 'TARGETS_COPIED')).length;
      const again = await as(sup1).post('/targets/copy', { from: FEB, to: MAY }).expect(200);
      expect(again.body).toEqual({ copied: 0, skipped: 4 });
      expect((await audits(d.tenantId, 'TARGETS_COPIED')).length).toBe(count);

      // The owner copies the rest, for one team or for everyone.
      const all = await as(d).post('/targets/copy', { from: FEB, to: MAY }).expect(200);
      expect(all.body).toEqual({ copied: 1, skipped: 4 });
      expect(
        (await stored(d.tenantId, MAY)).find((r) => r.userId === b1.id)?.targetValue.toString(),
      ).toBe('8');
    });

    it('a team copy stays inside the team, a dead product or user is skipped, same month refused', async () => {
      await put(d, FEB, [
        cell(u(x1), 'CAISSES', '4'),
        cell(u(a1), 'CAISSES', '2', { productId: p3 }),
      ]).expect(200);
      const jun = await as(d)
        .post('/targets/copy', { from: FEB, to: JUN, teamOf: sup3.id })
        .expect(200);
      expect(jun.body).toEqual({ copied: 1, skipped: 0 });
      expect((await stored(d.tenantId, JUN)).map((r) => r.userId)).toEqual([x1.id]);
      // A supervisor cannot open another team's copy.
      expect(
        (await as(sup1).post('/targets/copy', { from: FEB, to: APR, teamOf: sup3.id })).status,
      ).toBe(403);
      // An archived product: the cell is skipped.
      await asTenant(d.tenantId, () =>
        t.prisma.db.product.update({ where: { id: p3 }, data: { deletedAt: new Date() } }),
      );
      const withDead = await as(d)
        .post('/targets/copy', { from: FEB, to: '2027-08', teamOf: sup1.id })
        .expect(200);
      expect((withDead.body as CopyTargetsResultDto).skipped).toBeGreaterThanOrEqual(1);
      expect((await stored(d.tenantId, '2027-08')).some((r) => r.productId === p3)).toBe(false);
      await asTenant(d.tenantId, () =>
        t.prisma.db.product.update({ where: { id: p3 }, data: { deletedAt: null } }),
      );
      expect((await as(d).post('/targets/copy', { from: FEB, to: FEB })).status).toBe(400);
      expect((await as(d).post('/targets/copy', { from: '2027-13', to: FEB })).status).toBe(400);
    });

    it('copies only caisses and CA TTC, never the phase 18 figures', async () => {
      await as(d)
        .put('/sales-targets/bulk', {
          period: FEB,
          metric: 'CA_HT',
          rows: [{ userId: a1.id, value: '123456' }],
        })
        .expect(200);
      await as(d).post('/targets/copy', { from: FEB, to: '2027-09' }).expect(200);
      const copied = await stored(d.tenantId, '2027-09');
      expect(copied.length).toBeGreaterThan(0);
      expect(copied.every((r) => r.metric === 'CAISSES' || r.metric === 'CA_TTC')).toBe(true);
    });
  });

  describe('two writers at once', () => {
    it('two PUTs of the same new cell never answer 500: both land with one row, or one is a clean 409', async () => {
      const period = '2027-10';
      const subjects = [a1, a2, b1, x1, prevendeur];
      for (const [i, who] of subjects.entries()) {
        const value = String(10 + i);
        const answers = await Promise.all([
          put(d, period, [cell(u(who), 'CAISSES', value)]),
          put(d, period, [cell(u(who), 'CAISSES', value)]),
        ]);
        for (const res of answers) {
          expect([res.status, (res.body as { code?: string }).code]).toEqual(
            res.status === 200 ? [200, undefined] : [409, ErrorCode.TARGETS_CHANGED],
          );
        }
        expect(answers.some((res) => res.status === 200)).toBe(true);
        const rows = (await stored(d.tenantId, period)).filter((r) => r.userId === who.id);
        expect(rows.map((r) => r.targetValue.toString())).toEqual([value]);
      }
    });

    it('two copies at once never answer 500, and copy each cell once', async () => {
      const period = '2027-11';
      const answers = await Promise.all([
        as(d).post('/targets/copy', { from: FEB, to: period }),
        as(d).post('/targets/copy', { from: FEB, to: period }),
      ]);
      for (const res of answers) {
        expect([res.status, (res.body as { code?: string }).code]).toEqual(
          res.status === 200 ? [200, undefined] : [409, ErrorCode.TARGETS_CHANGED],
        );
      }
      expect(answers.some((res) => res.status === 200)).toBe(true);
      const said = answers
        .filter((res) => res.status === 200)
        .reduce((n, res) => n + (res.body as CopyTargetsResultDto).copied, 0);
      const copied = await stored(d.tenantId, period);
      expect(copied.length).toBeGreaterThan(0);
      expect(said).toBe(copied.length);
    });
  });

  describe('the company target (phase 40f)', () => {
    const P = '2028-01';
    const companyRows = async (tenantId: string, period: string) =>
      (await stored(tenantId, period)).filter((r) => !r.userId && !r.teamManagerId);

    it('is typed by OWNER and MANAGER, audited, and the reste counts no row twice', async () => {
      const manager = await member(d, 'MANAGER');
      await put(d, P, [
        cell(company, 'CAISSES', '1000'),
        cell(company, 'CA_TTC', '500000', { categoryId: family }),
        cell(team(chef), 'CAISSES', '600'),
        cell(team(sup1), 'CAISSES', '400'),
        cell(team(sup2), 'CAISSES', '300'),
        cell(team(sup3), 'CAISSES', '100'),
        cell(team(sup1), 'CA_TTC', '200000', { categoryId: family }),
      ]).expect(200);
      const g = await grid(d, P);
      expect(g.received).toMatchObject({
        total: { caisses: '1000.000', da: null },
        [`c:${family}`]: { caisses: null, da: '500000.00' },
      });
      // 1000 - 600 (the chef, who holds sup1 and sup2) - 100 (sup3).
      expect(g.remaining!['total']).toMatchObject({ caisses: '300.000', da: null });
      // The chef has no family target: his supervisor's counts.
      expect(g.remaining![`c:${family}`]).toMatchObject({ caisses: null, da: '300000.00' });
      expect(g.rows.find((r) => r.id === sup1.id)!.under).toBe(chef.id);
      expect([chef, sup3].map((m) => g.rows.find((r) => r.id === m.id)!.under)).toEqual([
        null,
        null,
      ]);
      // A manager too; a difference never blocks.
      await put(manager, P, [cell(company, 'CAISSES', '50')]).expect(200);
      expect((await grid(manager, P)).remaining!['total']!.caisses).toBe('-650.000');
      const log = (await audits(d.tenantId, 'TARGETS_GRID_SAVED')).at(-1)!;
      expect(log.userId).toBe(manager.id);
      expect(JSON.stringify(log.after)).toContain('"company":true');
      // One team opened keeps its own received line, not the company's.
      expect((await grid(d, P, sup1.id)).received!['total']!.caisses).toBe('400.000');
      await put(d, P, [cell(company, 'CAISSES', null)]).expect(200);
      expect((await companyRows(d.tenantId, P)).map((r) => r.metric)).toEqual(['CA_TTC']);
      await put(d, P, [cell(company, 'CAISSES', '1000')]).expect(200);
    });

    it('is FORBIDDEN to every other role, in PUT and in the copy, and not shown to them', async () => {
      const before = await stored(d.tenantId, P);
      for (const who of [chef, sup1, a1, prevendeur]) {
        const res = await put(who, P, [cell(company, 'CAISSES', '1')]);
        expect([res.status, errorOf(res).code]).toEqual([403, ErrorCode.FORBIDDEN]);
      }
      // Mixed with a cell he may write: nothing is written.
      expect(
        (await put(sup1, P, [cell(u(a1), 'CAISSES', '1'), cell(company, 'CAISSES', '1')])).status,
      ).toBe(403);
      expect(await stored(d.tenantId, P)).toEqual(before);
      expect((await grid(chef, P)).received!['total']!.caisses).toBe('600.000');
      await as(chef).post('/targets/copy', { from: P, to: '2028-02' }).expect(200);
      expect(await companyRows(d.tenantId, '2028-02')).toEqual([]);
      // One subject per cell.
      expect((await put(d, P, [{ ...cell(company, 'CAISSES', '1'), userId: a1.id }])).status).toBe(
        400,
      );
    });

    it('is copied by the office into empty cells only, never by a team copy', async () => {
      await put(d, '2028-03', [cell(company, 'CAISSES', '7')]).expect(200);
      await as(d).post('/targets/copy', { from: P, to: '2028-03', teamOf: sup1.id }).expect(200);
      expect(await companyRows(d.tenantId, '2028-03')).toHaveLength(1);
      await as(d).post('/targets/copy', { from: P, to: '2028-03' }).expect(200);
      const rows = await companyRows(d.tenantId, '2028-03');
      expect(rows.map((r) => [r.metric, r.scopeKey, r.targetValue.toString()]).sort()).toEqual([
        ['CAISSES', '', '7'],
        ['CA_TTC', `c:${family}`, '500000'],
      ]);
      const again = await as(d).post('/targets/copy', { from: P, to: '2028-03' }).expect(200);
      expect((again.body as CopyTargetsResultDto).copied).toBe(0);
    });

    it('two writers leave one row, and the database refuses a second one', async () => {
      for (let i = 0; i < 4; i++) {
        const period = `2028-0${i + 4}`;
        const answers = await Promise.all([
          put(d, period, [cell(company, 'CAISSES', '5')]),
          put(d, period, [cell(company, 'CAISSES', '5')]),
        ]);
        for (const res of answers) expect([200, 409]).toContain(res.status);
        expect(answers.some((res) => res.status === 200)).toBe(true);
        expect(await companyRows(d.tenantId, period)).toHaveLength(1);
      }
      await expect(
        asTenant(d.tenantId, () =>
          t.prisma.db.salesTarget.create({
            data: {
              tenantId: d.tenantId,
              periodStart: new Date('2028-04-01T00:00:00.000Z'),
              metric: 'CAISSES',
              targetValue: '9',
            },
          }),
        ),
      ).rejects.toMatchObject({ code: 'P2002' });
      await expect(
        asTenant(d.tenantId, () =>
          t.prisma.db.salesTarget.create({
            data: {
              tenantId: d.tenantId,
              periodStart: new Date('2028-04-01T00:00:00.000Z'),
              userId: a1.id,
              teamManagerId: sup1.id,
              metric: 'CAISSES',
              targetValue: '9',
            },
          }),
        ),
      ).rejects.toThrow(/sales_targets_subject_check/);
    });

    it('stays in its company', async () => {
      const g = await grid(other, P);
      expect([g.received, g.remaining]).toEqual([{}, {}]);
      await put(other, P, [cell(company, 'CAISSES', '3')]).expect(200);
      expect((await grid(d, P)).received!['total']!.caisses).toBe('1000.000');
      expect(await companyRows(other.tenantId, P)).toHaveLength(1);
    });

    it('changes no bonus, no phase 18 target and no "mes objectifs"', async () => {
      const month = '2028-09';
      const plan = (
        await as(d)
          .post('/incentive-plans', { name: 'Société', period: 'MONTH', validFrom: '2028-09-01' })
          .expect(201)
      ).body as IncentivePlanDto;
      for (const [appliesTo, roleOrUserId] of [
        ['ROLE', 'SELLER'],
        ['TEAM_MANAGER', sup1.id],
      ]) {
        await as(d)
          .post(`/incentive-plans/${plan.id}/rules`, {
            name: `Prime ${appliesTo}`,
            appliesTo,
            roleOrUserId,
            params: {
              type: 'FIXED_ON_TARGET',
              metric: 'CA_HT',
              minPct: '0',
              amount: '1000',
              gates: [],
            },
          })
          .expect(201);
      }
      await as(d)
        .post(`/incentive-plans/${plan.id}/activate`)
        .expect((r) => {
          expect([200, 201]).toContain(r.status);
        });
      await as(d)
        .put('/sales-targets/bulk', {
          period: month,
          metric: 'CA_HT',
          rows: [{ userId: a1.id, value: '5000' }],
        })
        .expect(200);
      // "Mes objectifs" reads the current month: a target and company rows there too.
      const current = algiersDay().slice(0, 7);
      await as(d)
        .put('/sales-targets/bulk', {
          period: current,
          metric: 'CA_HT',
          rows: [{ userId: a1.id, value: '7000' }],
        })
        .expect(200);
      const read = async () => {
        const run = await as(d).post('/incentive-runs', { planId: plan.id, period: month });
        expect([200, 201]).toContain(run.status);
        const { users, total } = run.body as IncentiveRunDetailDto;
        return {
          total,
          lines: users.map((x) => `${x.user.id} ${x.total}`).sort(),
          list: (await as(d).get(`/sales-targets?period=${month}`).expect(200)).body as unknown,
          mine: (await as(a1).get('/me/objectives').expect(200)).body as unknown,
        };
      };
      const before = await read();
      expect(before.lines.length).toBeGreaterThan(0);
      expect(Number(before.total)).toBeGreaterThan(0);
      expect((before.mine as MyObjectivesDto).items).toHaveLength(1);
      for (const m of [month, current]) {
        await put(d, m, [cell(company, 'CAISSES', '1'), cell(company, 'CA_TTC', '1')]).expect(200);
      }
      // Even a company row on a bonus figure (no screen writes one) is nobody's target.
      await asTenant(d.tenantId, () =>
        t.prisma.db.salesTarget.createMany({
          data: [month, current].map((m) => ({
            tenantId: d.tenantId,
            periodStart: new Date(`${m}-01T00:00:00.000Z`),
            metric: 'CA_HT',
            targetValue: '1',
          })),
        }),
      );
      expect(await read()).toEqual(before);
    });
  });

  describe('NB_BL, the objectif factures (phase 40f)', () => {
    it('is typed on the total, read, split and copied; a scope or a decimal is refused', async () => {
      const P = '2028-10';
      await put(d, P, [
        cell(company, 'NB_BL', '500'),
        cell(team(sup1), 'NB_BL', '200'),
        cell(u(a1), 'NB_BL', '120'),
        cell(u(a2), 'NB_BL', '90'),
      ]).expect(200);
      for (const scope of [{ productId: p1 }, { categoryId: family }]) {
        expect((await put(d, P, [cell(u(a1), 'NB_BL', '1', scope)])).status).toBe(400);
      }
      expect((await put(d, P, [cell(u(a1), 'NB_BL', '1.5')])).status).toBe(400);
      const g = await grid(sup1, P);
      expect(g.received!['total']).toEqual({ caisses: null, da: null, nbBl: '200' });
      expect(g.remaining!['total']).toEqual({ caisses: null, da: null, nbBl: '-10' });
      expect(g.rows.find((r) => r.id === a1.id)!.cells['total']!.nbBl).toBe('120');
      const all = await grid(d, P);
      expect([all.received!['total']!.nbBl, all.remaining!['total']!.nbBl]).toEqual(['500', '300']);
      const res = await as(d).post('/targets/copy', { from: P, to: '2028-11' }).expect(200);
      expect((res.body as CopyTargetsResultDto).copied).toBe(4);
      expect((await grid(d, '2028-11')).received!['total']!.nbBl).toBe('500');
      const list = (await as(d).get(`/sales-targets?period=${P}`).expect(200)).body as unknown[];
      expect(list).toEqual([]);
    });
  });

  describe('the module switch', () => {
    it('without the INCENTIVES module every targets route answers FEATURE_NOT_IN_PLAN', async () => {
      const e = await registerTenant(t, 'Sans objectifs');
      for (const res of [
        await as(e).get(`/targets?period=${MAR}`),
        await as(e).put(`/targets?period=${MAR}`, { cells: [] }),
        await as(e).post('/targets/copy', { from: FEB, to: MAR }),
      ]) {
        expect(res.status).toBe(403);
        expect(errorOf(res).code).toBe(ErrorCode.FEATURE_NOT_IN_PLAN);
      }
    });
  });

  describe('tenant isolation', () => {
    it('another company sees nothing of this grid and cannot write on its users', async () => {
      const g = await grid(other, MAR);
      expect(g.rows).toEqual([]);
      expect(g.columns.map((c) => c.key)).toEqual(['total']);
      expect((await put(other, MAR, [cell(u(a1), 'CAISSES', '1')])).status).toBe(404);
      expect((await put(other, MAR, [cell(team(sup1), 'CAISSES', '1')])).status).toBe(404);
      expect((await as(other).get(`/targets?period=${MAR}&teamOf=${sup1.id}`)).status).toBe(404);
      const copy = await as(other).post('/targets/copy', { from: FEB, to: '2027-10' }).expect(200);
      expect(copy.body).toEqual({ copied: 0, skipped: 0 });
      expect(await stored(other.tenantId, FEB)).toEqual([]);
      // A product of this company is not found for the other.
      const p = await put(other, MAR, [
        cell({ userId: other.auth.user.id }, 'CAISSES', '1', { productId: p1 }),
      ]);
      expect(p.status).toBe(404);
    });
  });
});
