import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type ApiError,
  type AuthResponse,
  type ClientDto,
  ErrorCode,
  type HolidayList,
  money,
  type ObjectivesDto,
  type ProductDto,
  type Role,
  type SaleResultDto,
  type StatsOverviewDto,
  type StatsTimelineDto,
  type StatsVisitsDto,
  type TargetsGridDto,
} from '@erp/shared';
import { ClockService } from '../src/clock/clock.service';
import {
  asTenant,
  bearer,
  catalogOf,
  createTestApp,
  type RegisteredTenant,
  registerTenant,
  tamper,
  type TestApp,
  uniqueEmail,
  withoutGeoCheck,
} from './helpers';
import { ownerTamper } from './owner-fixture';

class SetClock extends ClockService {
  private at: Date | null = null;
  override now(): Date {
    return this.at ?? new Date();
  }
  /** 10:00 in Algiers on `day`. */
  set(day: string): void {
    this.at = new Date(Date.parse(`${day}T09:00:00.000Z`));
  }
  reset(): void {
    this.at = null;
  }
}

const errorOf = (res: { body: unknown }) => res.body as ApiError;

interface Member {
  id: string;
  auth: { accessToken: string };
}
type Who = { auth: { accessToken: string } };

/**
 * Phase 40e, independent QA (task 05). Each block uses its own month so the blocks do not
 * see each other's sales, and the calendar block its own company (it changes the calendar).
 *
 * Company `d`: chef (chef de zone) over supA (v1, v2, livreur) and supB (v3); chef2 over
 * supC (vC); `loner` reports to nobody. P1: carton of 24 = 1 caisse = 2 856 TTC. P6: carton
 * of 6 = 1 caisse. Company `other`: oSup over oSeller, product oP.
 */
describe('objectives QA (phase 40e)', () => {
  let t: TestApp;
  let clock: SetClock;
  let d: RegisteredTenant;
  let other: RegisteredTenant;
  let seq = 0;

  let chef: Member;
  let chef2: Member;
  let supA: Member;
  let supB: Member;
  let supC: Member;
  let v1: Member;
  let v2: Member;
  let v3: Member;
  let vC: Member;
  let loner: Member;
  let oSup: Member;
  let oSeller: Member;
  let piece: string;
  let carton: string;
  let family: string;
  let subFamily: string;
  let p1: string;
  let p6: string;
  let pSub: string;
  let oP: string;
  let c1: ClientDto;
  let c2: ClientDto;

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
    patch: (url: string, body: object) =>
      t
        .http()
        .patch(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
    del: (url: string) =>
      t
        .http()
        .delete(url)
        .set(...bearer(who.auth.accessToken)),
  });

  const member = async (who: RegisteredTenant, role: Role, managerId?: string): Promise<Member> => {
    const email = uniqueEmail(`qa-${role.toLowerCase().replace('_', '-')}`);
    const n = ++seq;
    const user = await asTenant(who.tenantId, async () =>
      t.prisma.db.user.create({
        data: {
          tenantId: who.tenantId,
          email,
          passwordHash: await argon2.hash('Password123!'),
          fullName: `QA ${role} ${n}`,
          role,
          ...(managerId ? { managerId } : {}),
        },
      }),
    );
    const login = await t
      .http()
      .post('/auth/login')
      .set('X-Forwarded-For', `10.57.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  const product = async (
    who: RegisteredTenant,
    name: string,
    cartonFactor: string,
    categoryId?: string,
  ): Promise<string> => {
    const cat = await catalogOf(t, who);
    const pc = cat.units['PIECE']!.id;
    const ct = cat.units['CARTON']!.id;
    const res = await as(who)
      .post(
        '/products',
        {
          reference: `QA-${Date.now()}-${++seq}`,
          designation: name,
          baseUnitId: pc,
          tvaRate: '19',
          units: [
            {
              unitId: pc,
              factorToBase: '1',
              barcode: null,
              isDefaultSale: false,
              isDefaultPurchase: false,
            },
            {
              unitId: ct,
              factorToBase: cartonFactor,
              barcode: null,
              isDefaultSale: true,
              isDefaultPurchase: true,
            },
          ],
          statsUnitId: ct,
          ...(categoryId ? { categoryId } : {}),
          prices: cat.levels.slice(0, 3).flatMap((l) => [
            { unitId: ct, priceLevelId: l.id, priceHt: '2400' },
            { unitId: pc, priceLevelId: l.id, priceHt: '100' },
          ]),
        },
        null,
      )
      .expect(201);
    const id = (res.body as ProductDto).id;
    await as(who)
      .post('/stock/opening', {
        lines: [{ productId: id, unitId: pc, qty: '5000', unitCost: '50' }],
      })
      .expect(201);
    return id;
  };

  const client = async (name: string): Promise<ClientDto> =>
    (
      await as(d)
        .post('/clients', { code: `QA${++seq}`, name }, null)
        .expect(201)
    ).body as ClientDto;

  /** The owner sells in the name of `sellerId` (none: his own sale) on a fixed day. */
  const sell = async (
    day: string,
    sellerId: string | null,
    clientId: string,
    lines: [string, string, string][],
    by: Who = d,
  ): Promise<SaleResultDto> => {
    clock.set(day);
    return (
      await as(by)
        .post('/sales/quick', {
          documentDate: day,
          clientId,
          ...(sellerId ? { sellerId } : {}),
          lines: lines.map(([productId, unitId, qty]) => ({ productId, unitId, qty })),
        })
        .expect(201)
    ).body as SaleResultDto;
  };

  const objectives = async (who: Who, query: string, today: string): Promise<ObjectivesDto> => {
    clock.set(today);
    const res = await as(who).get(`/stats/objectives?${query}&by=person`);
    expect(res.status).toBe(200);
    return res.body as ObjectivesDto;
  };
  const rowOf = (dto: ObjectivesDto, id: string) => dto.members.find((m) => m.id === id);

  beforeAll(async () => {
    clock = new SetClock();
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'QA objectifs', { activity: Activity.DISTRIBUTEUR });
    other = await registerTenant(t, 'QA autre', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    const cat = await catalogOf(t, d);
    piece = cat.units['PIECE']!.id;
    carton = cat.units['CARTON']!.id;

    chef = await member(d, 'AREA_MANAGER');
    chef2 = await member(d, 'AREA_MANAGER');
    supA = await member(d, 'SUPERVISOR', chef.id);
    supB = await member(d, 'SUPERVISOR', chef.id);
    supC = await member(d, 'SUPERVISOR', chef2.id);
    v1 = await member(d, 'SELLER', supA.id);
    v2 = await member(d, 'SELLER', supA.id);
    v3 = await member(d, 'SELLER', supB.id);
    vC = await member(d, 'SELLER', supC.id);
    loner = await member(d, 'SELLER');
    oSup = await member(other, 'SUPERVISOR');
    oSeller = await member(other, 'SELLER', oSup.id);

    const fam = async (name: string, parentId?: string) =>
      (
        (await as(d).post('/categories', { name, parentId }, null).expect(201)).body as {
          id: string;
        }
      ).id;
    family = await fam('QA Boissons');
    subFamily = await fam('QA Sodas', family);
    p1 = await product(d, 'QA P1', '24');
    p6 = await product(d, 'QA P6', '6');
    pSub = await product(d, 'QA soda', '24', subFamily);
    oP = await product(other, 'QA autre produit', '24');
    c1 = await client('QA Client Un');
    c2 = await client('QA Client Deux');
  }, 180_000);
  afterAll(() => t.close());
  afterEach(() => clock.reset());

  // ------------------------------------------------------------------ September 2027

  /**
   * September 2027: Fridays 3, 10, 17, 24; 26 working days. Today = Wednesday the 15th:
   * 12 working days elapsed, 14 left.
   * | v1   | Mon 6 | P1 x2 | 2 caisses | 5 712 | team A           |
   * | v2   | Tue 7 | P1 x1 | 1         | 2 856 | team A           |
   * | v3   | Tue 7 | P1 x3 | 3         | 8 568 | team B           |
   * | supA | Wed 8 | P1 x1 | 1         | 2 856 | team A (his own) |
   * | chef | Wed 8 | P1 x1 | 1         | 2 856 | area, no team    |
   * | vC   | Wed 8 | P1 x1 | 1         | 2 856 | area 2, team C   |
   * Targets: v1 2 caisses (reached), v2 nothing.
   */
  describe('September 2027: one month of a company with two areas', () => {
    const P = 'period=2027-09';
    const TODAY = '2027-09-15';

    beforeAll(async () => {
      const s1 = await sell('2027-09-06', v1.id, c1.id, [[p1, carton, '2']]);
      await sell('2027-09-07', v2.id, c1.id, [[p1, carton, '1']]);
      await sell('2027-09-07', v3.id, c2.id, [[p1, carton, '3']]);
      await sell('2027-09-08', supA.id, c1.id, [[p1, carton, '1']]);
      await sell('2027-09-08', chef.id, c2.id, [[p1, carton, '1']]);
      await sell('2027-09-08', vC.id, c2.id, [[p1, carton, '1']]);
      const visit = (day: string, sellerId: string, clientId: string, extra: object) =>
        as(d)
          .post('/visits', { sellerId, clientId, startedAt: `${day}T09:00:00.000Z`, ...extra })
          .expect(201);
      await visit('2027-09-06', v1.id, c1.id, { outcome: 'SALE', saleId: s1.sale.id });
      await visit('2027-09-07', v3.id, c1.id, { outcome: 'NO_SALE', reason: 'CLOSED' });
      await visit('2027-09-08', vC.id, c1.id, { outcome: 'NO_SALE', reason: 'CLOSED' });
      clock.reset();
      await as(d)
        .put('/targets?period=2027-09', {
          cells: [{ userId: v1.id, metric: 'CAISSES', scope: null, value: '2' }],
        })
        .expect(200);
    }, 120_000);

    it('gives a reste à faire of 0 once the objectif is reached, and no % without objectif', async () => {
      const own = await objectives(v1, P, TODAY);
      expect(own.calendar).toMatchObject({ workingDays: 26, elapsed: 12, left: 14 });
      expect(own.totals.caisses).toMatchObject({
        objectif: '2.000',
        realisation: '2.000',
        percent: '100.0',
        remainingPerDay: '0.000',
      });
      const none = await objectives(v2, P, TODAY);
      expect(none.totals.caisses).toMatchObject({
        objectif: null,
        realisation: '1.000',
        percent: null,
        remainingPerDay: null,
        landingPercent: null,
      });
      // The forecast is still there without objectif: 1 + 1 / 12 x 14, never below 1.
      expect(none.totals.caisses.landing).toBe('2.167');
    });

    it("counts a supervisor's own sale in his team, as his own row", async () => {
      const team = await objectives(supA, P, TODAY);
      expect(team.scope).toBe('team');
      expect(team.totals.caisses.realisation).toBe('4.000');
      expect(team.totals.da.realisation).toBe('11424.00');
      expect(rowOf(team, supA.id)?.caisses.realisation).toBe('1.000');
      const sum = team.members.reduce((n, r) => n + Number(r.caisses.realisation), 0);
      expect(sum).toBe(4);
      // Team B never sees it.
      const b = await objectives(supB, P, TODAY);
      expect(b.totals.caisses.realisation).toBe('3.000');
    });

    it("counts a chef de zone's own sale in his area, in no team, and the rows add up", async () => {
      const area = await objectives(chef, P, TODAY);
      expect(area.scope).toBe('area');
      expect(area.totals.caisses.realisation).toBe('8.000');
      expect(rowOf(area, supA.id)?.caisses.realisation).toBe('4.000');
      expect(rowOf(area, supB.id)?.caisses.realisation).toBe('3.000');
      const rows = area.members.reduce((n, r) => n + Number(r.caisses.realisation), 0);
      expect(rows).toBe(8);
      // Area 2 is apart.
      const area2 = await objectives(chef2, P, TODAY);
      expect(area2.totals.caisses.realisation).toBe('1.000');
      const company = await objectives(d, P, TODAY);
      expect(company.totals.caisses.realisation).toBe('9.000');
    });

    it('gives the same figures on /stats/objectives and /stats/distribution for a team, an area and the company', async () => {
      const range = 'from=2027-09-01&to=2027-09-30';
      const check = async (dto: ObjectivesDto, filter: string) => {
        const overview = (
          await as(d).get(`/stats/distribution/overview?${range}${filter}`).expect(200)
        ).body as StatsOverviewDto;
        const tile = (m: string) => overview.tiles.find((x) => x.measure === m)?.value;
        expect(tile('caTtc')).toBe(dto.totals.da.realisation);
        expect(tile('nbBl')).toBe(dto.totals.nbBl);
        expect(tile('activeClients')).toBe(dto.totals.activeClients);
        const visits = (await as(d).get(`/stats/distribution/visits?${range}${filter}`).expect(200))
          .body as StatsVisitsDto;
        const cell = (m: string) => visits.totals.find((x) => x.measure === m)?.value;
        expect(cell('visitsDone')).toBe(dto.totals.visitsDone);
        expect(cell('visitsSuccess')).toBe(dto.totals.visitsProductive);
        const timeline = (
          await as(d)
            .get(`/stats/distribution/timeline?${range}&measure=caisses&groupBy=month${filter}`)
            .expect(200)
        ).body as StatsTimelineDto;
        expect(timeline.buckets[0]?.value).toBe(dto.totals.caisses.realisation);
      };
      clock.set(TODAY);
      await check(
        await objectives(d, `${P}&scope=team&id=${supA.id}`, TODAY),
        `&supervisorIds=${supA.id}`,
      );
      await check(
        await objectives(d, `${P}&scope=team&id=${supB.id}`, TODAY),
        `&supervisorIds=${supB.id}`,
      );
      await check(
        await objectives(d, `${P}&scope=area&id=${chef.id}`, TODAY),
        `&areaManagerIds=${chef.id}`,
      );
      await check(
        await objectives(d, `${P}&scope=area&id=${chef2.id}`, TODAY),
        `&areaManagerIds=${chef2.id}`,
      );
      await check(await objectives(d, P, TODAY), '');
      await check(
        await objectives(d, `${P}&scope=member&id=${v3.id}`, TODAY),
        `&memberIds=${v3.id}`,
      );
    });

    it('refuses every figure outside the reader scope, never with data', async () => {
      clock.set(TODAY);
      const refused = async (who: Who, query: string, status: number, code: ErrorCode) => {
        const res = await as(who).get(`/stats/objectives?${P}&${query}`);
        expect({ query, status: res.status }).toEqual({ query, status });
        expect(errorOf(res).code).toBe(code);
        expect((res.body as Partial<ObjectivesDto>).totals).toBeUndefined();
      };
      const F = ErrorCode.FORBIDDEN;
      // A seller: another member, his team, the company.
      await refused(v1, `scope=member&id=${v2.id}`, 403, F);
      await refused(v1, `scope=team&id=${supA.id}`, 403, F);
      await refused(v1, 'scope=company', 403, F);
      // A supervisor: a member or the lead of another team, his own chef.
      await refused(supA, `scope=member&id=${v3.id}`, 403, F);
      await refused(supA, `scope=team&id=${supB.id}`, 403, F);
      await refused(supA, `scope=area&id=${chef.id}`, 403, F);
      // A chef de zone: another area, its team, its member.
      await refused(chef, `scope=area&id=${chef2.id}`, 403, F);
      await refused(chef, `scope=team&id=${supC.id}`, 403, F);
      await refused(chef, `scope=member&id=${vC.id}`, 403, F);
      // The office: a team or an area led by the wrong role, no id.
      await refused(d, `scope=team&id=${v1.id}`, 400, ErrorCode.VALIDATION_FAILED);
      await refused(d, `scope=area&id=${supA.id}`, 400, ErrorCode.VALIDATION_FAILED);
      await refused(d, 'scope=team', 400, ErrorCode.VALIDATION_FAILED);
      // Ids of another company: not found for the office, forbidden for a lead.
      await refused(d, `scope=member&id=${oSeller.id}`, 404, ErrorCode.NOT_FOUND);
      await refused(d, `scope=team&id=${oSup.id}`, 404, ErrorCode.NOT_FOUND);
      await refused(supA, `scope=member&id=${oSeller.id}`, 403, F);
      await refused(oSup, `scope=member&id=${v1.id}`, 403, F);
      // A livreur is not in the sales force.
      const livreur = await member(d, 'LIVREUR', supA.id);
      await refused(livreur, '', 403, F);
    });

    it('gives a supervisor nothing of another team on /stats/distribution through the team filter', async () => {
      clock.set(TODAY);
      const res = await as(supA).get(
        `/stats/distribution/overview?from=2027-09-01&to=2027-09-30&supervisorIds=${supB.id}`,
      );
      // Either refused, or an answer that holds none of team B's 8 568 DA.
      if (res.status === 200) {
        const tile = (res.body as StatsOverviewDto).tiles.find((x) => x.measure === 'caTtc');
        expect(tile?.value ?? '0.00').toBe('0.00');
      } else {
        expect(res.status).toBe(403);
      }
    });
  });

  // ------------------------------------------------------------------ October 2027

  /** October 2027: Fridays 1, 8, 15, 22, 29; 26 working days. Today = Wednesday the 20th. */
  describe('October 2027: frozen team, reassign and a facture grouping BLs', () => {
    const P = 'period=2027-10';
    const TODAY = '2027-10-20';

    it('keeps a sale frozen with no team out of the team its seller joins later', async () => {
      const before = await objectives(supA, P, TODAY);
      await sell('2027-10-04', loner.id, c1.id, [[p1, carton, '1']]);
      await tamper(t)`UPDATE users SET "managerId" = ${supA.id}::uuid WHERE id = ${loner.id}::uuid`;
      try {
        const after = await objectives(supA, P, TODAY);
        expect(after.totals.caisses.realisation).toBe(before.totals.caisses.realisation);
        // The same sale with teamFrozenAt null (from before 40e) reads today's hierarchy.
        const old = await sell('2027-10-05', loner.id, c1.id, [[p1, carton, '1']]);
        await ownerTamper`UPDATE sales SET "teamFrozenAt" = NULL, "supervisorId" = NULL,
          "areaManagerId" = NULL WHERE id = ${old.sale.id}::uuid`;
        const read = await objectives(supA, P, TODAY);
        expect(Number(read.totals.caisses.realisation)).toBe(
          Number(before.totals.caisses.realisation) + 1,
        );
        // His own month (scope member) holds both.
        const own = await objectives(d, `${P}&scope=member&id=${loner.id}`, TODAY);
        expect(own.totals.caisses.realisation).toBe('2.000');
      } finally {
        await tamper(t)`UPDATE users SET "managerId" = NULL WHERE id = ${loner.id}::uuid`;
      }
    });

    it('moves a sale to the new seller team by a reassign', async () => {
      const a0 = await objectives(supA, P, TODAY);
      const b0 = await objectives(supB, P, TODAY);
      const s = await sell('2027-10-06', v1.id, c2.id, [[p1, carton, '2']]);
      const a1 = await objectives(supA, P, TODAY);
      expect(Number(a1.totals.caisses.realisation)).toBe(Number(a0.totals.caisses.realisation) + 2);
      clock.set('2027-10-07');
      await as(d)
        .patch(`/sales/${s.sale.id}/seller`, { sellerId: v3.id, reason: 'mauvais vendeur' })
        .expect(200);
      const a2 = await objectives(supA, P, TODAY);
      const b2 = await objectives(supB, P, TODAY);
      expect(a2.totals.caisses.realisation).toBe(a0.totals.caisses.realisation);
      expect(Number(b2.totals.caisses.realisation)).toBe(Number(b0.totals.caisses.realisation) + 2);
      expect(rowOf(b2, v3.id)?.caisses.realisation).toBe(
        (Number(rowOf(b0, v3.id)?.caisses.realisation ?? '0') + 2).toFixed(3),
      );
    });

    it('counts BLs grouped on one facture of one seller once, with the same caisses and CA', async () => {
      const c = await client('QA facture');
      const m0 = await objectives(d, `${P}&scope=member&id=${v2.id}`, TODAY);
      const b1 = await sell('2027-10-11', v2.id, c.id, [[p1, carton, '1']]);
      const b2 = await sell('2027-10-11', v2.id, c.id, [[p6, carton, '2']]);
      const m1 = await objectives(d, `${P}&scope=member&id=${v2.id}`, TODAY);
      clock.set('2027-10-12');
      await as(d)
        .post('/invoices/from-bls', {
          saleIds: [b1.sale.id, b2.sale.id],
          documentDate: '2027-10-12',
        })
        .expect(201);
      const m2 = await objectives(d, `${P}&scope=member&id=${v2.id}`, TODAY);
      expect(m1.totals.caisses.realisation).toBe(
        (Number(m0.totals.caisses.realisation) + 3).toFixed(3),
      );
      expect(m2.totals.caisses.realisation).toBe(m1.totals.caisses.realisation);
      expect(m2.totals.da.realisation).toBe(m1.totals.da.realisation);
      // The facture that groups them is not counted: the two BL stay, each once.
      expect(m2.totals.nbBl).toBe(m1.totals.nbBl);
    });
  });

  // ------------------------------------------------------------------ November 2027

  /** November 2027: Fridays 5, 12, 19, 26; 26 working days. Today = Thursday the 25th. */
  describe('November 2027: caisses of returns, a cancelled sale, a free unit, a removed caisse unit', () => {
    const P = 'period=2027-11';
    const TODAY = '2027-11-25';
    const mine = (who: Member) => objectives(d, `${P}&scope=member&id=${who.id}`, TODAY);

    it('partial returns over several avoirs never give back more caisses than the sale line', async () => {
      const before = await mine(v2);
      // 6 pieces of a carton of 6: 1 caisse, given back in three avoirs of 2 pieces.
      const s = await sell('2027-11-02', v2.id, c1.id, [[p6, piece, '6']]);
      const line = s.sale.lines[0]!;
      for (const day of ['2027-11-03', '2027-11-04', '2027-11-07']) {
        clock.set(day);
        const res = await as(d).post(`/sales/${s.sale.id}/returns`, {
          disposition: 'RESTOCK',
          reason: 'retour partiel',
          lines: [{ saleLineId: line.id, qty: '2' }],
        });
        expect({ status: res.status, body: res.body as unknown }).toMatchObject({ status: 201 });
      }
      await ownerTamper`UPDATE sale_returns SET "createdAt" = ${new Date('2027-11-07T09:00:00.000Z')}
        WHERE "saleId" = ${s.sale.id}::uuid`;
      const back = await asTenant(d.tenantId, () =>
        t.prisma.db.saleReturnLine.findMany({ where: { saleLineId: line.id } }),
      );
      const total = back.reduce((n, r) => n + Number(r.caisses), 0);
      expect(back).toHaveLength(3);
      expect(total).toBeLessThanOrEqual(1);
      const after = await mine(v2);
      expect(Number(after.totals.caisses.realisation)).toBeGreaterThanOrEqual(
        Number(before.totals.caisses.realisation),
      );
    });

    it('counts neither a cancelled sale nor its avoirs', async () => {
      const before = await mine(v1);
      const s = await sell('2027-11-08', v1.id, c1.id, [[p1, carton, '3']]);
      clock.set('2027-11-09');
      await as(d)
        .post(`/sales/${s.sale.id}/returns`, {
          disposition: 'RESTOCK',
          reason: 'retour',
          lines: [{ saleLineId: s.sale.lines[0]!.id, qty: '1' }],
        })
        .expect(201);
      // An avoir is dated by the database clock: put it in the month.
      await ownerTamper`UPDATE sale_returns SET "createdAt" = ${new Date('2027-11-09T09:00:00.000Z')}
        WHERE "saleId" = ${s.sale.id}::uuid`;
      const mid = await mine(v1);
      // 3 cartons sold, 1 carton back.
      expect(Number(mid.totals.caisses.realisation)).toBe(
        Number(before.totals.caisses.realisation) + 2,
      );
      // A sale is cancelled on its validation day only (phase 45 F2): back to 8 November.
      clock.set('2027-11-08');
      await as(d).post(`/sales/${s.sale.id}/cancel`, { reason: 'annulée' }).expect(200);
      const after = await mine(v1);
      expect(after.totals.caisses.realisation).toBe(before.totals.caisses.realisation);
      expect(after.totals.da.realisation).toBe(before.totals.da.realisation);
      expect(after.totals.nbBl).toBe(before.totals.nbBl);
    });

    it('counts the caisses of a free unit (UG) line like a paid one', async () => {
      const before = await mine(v3);
      clock.set('2027-11-10');
      await as(d)
        .post(
          '/promotions',
          {
            name: `QA 10+1 ${++seq}`,
            type: 'FREE_UNITS',
            validFrom: '2027-11-10',
            validTo: '2027-11-10',
            buyProductId: p6,
            buyUnitId: carton,
            buyQty: '10',
            freeUnitId: carton,
            freeQty: '1',
          },
          null,
        )
        .expect(201);
      const s = await sell('2027-11-10', v3.id, c2.id, [[p6, carton, '10']]);
      expect(s.sale.lines.map((l) => l.isFree)).toEqual([false, true]);
      const after = await mine(v3);
      expect(after.totals.caisses.realisation).toBe(
        (Number(before.totals.caisses.realisation) + 11).toFixed(3),
      );
    });

    it('keeps the frozen caisses when the caisse unit is removed later; a line with none is unknown', async () => {
      const pX = await product(d, 'QA retiré', '24');
      const s = await sell('2027-11-11', vC.id, c1.id, [[pX, carton, '2']]);
      const before = await mine(vC);
      await tamper(t)`UPDATE products SET "statsUnitId" = NULL WHERE id = ${pX}::uuid`;
      const after = await mine(vC);
      expect(after.totals.caisses.realisation).toBe(before.totals.caisses.realisation);
      expect(after.totals.caisses.estimated).toBe(false);
      expect(after.totals.caisseUnknownLines).toBe('0');
      // The same line without its frozen value (written before 40e): unknown, not 0 silently.
      await ownerTamper`UPDATE sale_lines SET caisses = NULL WHERE "saleId" = ${s.sale.id}::uuid`;
      const lost = await mine(vC);
      expect(lost.totals.caisseUnknownLines).toBe('1');
      expect(Number(lost.totals.caisses.realisation)).toBe(
        Number(before.totals.caisses.realisation) - 2,
      );
      expect(lost.totals.caisses.estimated).toBe(false);
      // A line without its frozen value whose product still has a caisse unit: the current
      // factor gives it, and the figure says "estimé".
      const old = await sell('2027-11-12', vC.id, c1.id, [[p1, carton, '3']]);
      await ownerTamper`UPDATE sale_lines SET caisses = NULL WHERE "saleId" = ${old.sale.id}::uuid`;
      const guessed = await mine(vC);
      expect(guessed.totals.caisses.estimated).toBe(true);
      expect(Number(guessed.totals.caisses.realisation)).toBe(
        Number(lost.totals.caisses.realisation) + 3,
      );
      expect(guessed.totals.caisseUnknownLines).toBe('1');
    });
  });

  // ------------------------------------------------------------------ December 2027 targets

  describe('December 2027: who writes which target', () => {
    const PERIOD = '2027-12';
    const cell = (subject: object, value: string | null, scope: object | null = null) => ({
      ...subject,
      metric: 'CAISSES',
      scope,
      value,
    });
    const count = () =>
      asTenant(d.tenantId, () =>
        t.prisma.db.salesTarget.count({
          where: { periodStart: new Date('2027-12-01T00:00:00.000Z') },
        }),
      );

    it('refuses targets outside the writer reach and writes nothing', async () => {
      const n0 = await count();
      const refused = async (who: Who, cells: object[], status: number, code: ErrorCode) => {
        const res = await as(who).put(`/targets?period=${PERIOD}`, { cells });
        expect({ status: res.status, code: errorOf(res).code }).toEqual({ status, code });
      };
      const F = ErrorCode.FORBIDDEN;
      // A supervisor: a member of team B, team B's own target, mixed with his own member.
      await refused(supA, [cell({ userId: v3.id }, '5')], 403, F);
      await refused(supA, [cell({ teamManagerId: supB.id }, '5')], 403, F);
      await refused(supA, [cell({ userId: v1.id }, '5'), cell({ userId: v3.id }, '5')], 403, F);
      // A chef de zone outside his area; a seller on himself.
      await refused(chef, [cell({ userId: vC.id }, '5')], 403, F);
      await refused(chef, [cell({ teamManagerId: supC.id }, '5')], 403, F);
      await refused(v1, [cell({ userId: v1.id }, '5')], 403, F);
      // Another company's user or product.
      await refused(supA, [cell({ userId: oSeller.id }, '5')], 403, F);
      await refused(d, [cell({ userId: oSeller.id }, '5')], 404, ErrorCode.NOT_FOUND);
      await refused(d, [cell({ userId: v1.id }, '5', { productId: oP })], 404, ErrorCode.NOT_FOUND);
      expect(await count()).toBe(n0);
      // A seller cannot copy either.
      const copy = await as(v1).post('/targets/copy', { from: '2027-11', to: PERIOD }, null);
      expect(copy.status).toBe(403);
    });

    it('a family target counts its sub-families in the figures, the reste is per exact column', async () => {
      await as(d)
        .put(`/targets?period=${PERIOD}`, {
          cells: [
            cell({ teamManagerId: supA.id }, '10', { categoryId: family }),
            cell({ userId: v1.id }, '4', { categoryId: subFamily }),
            cell({ userId: v2.id }, '3', { categoryId: family }),
          ],
        })
        .expect(200);
      clock.set('2027-12-15');
      const grid = (await as(supA).get(`/targets?period=${PERIOD}`).expect(200))
        .body as TargetsGridDto;
      const famKey = `c:${family}`;
      const subKey = `c:${subFamily}`;
      expect(grid.remaining?.[famKey]?.caisses).toBe('7.000');
      expect(grid.remaining?.[subKey]?.caisses ?? null).toBeNull();

      await sell('2027-12-06', v1.id, c1.id, [[pSub, carton, '1']]);
      const team = await objectives(supA, 'period=2027-12', '2027-12-15');
      const famRow = team.families.find((f) => f.id === family)!;
      const subRow = team.families.find((f) => f.id === subFamily)!;
      expect(famRow.caisses).toMatchObject({ objectif: '10.000', realisation: '1.000' });
      expect(subRow.caisses).toMatchObject({ objectif: '4.000', realisation: '1.000' });
      const own = await objectives(v1, 'period=2027-12', '2027-12-15');
      expect(own.families.find((f) => f.id === family)?.caisses.realisation).toBe('1.000');
    });
  });

  // ------------------------------------------------------------------ the calendar (own company)

  /** January 2028: Fridays 7, 14, 21, 28; 27 working days. */
  describe('the work calendar of a company (January 2028)', () => {
    let k: RegisteredTenant;
    let kSup: Member;
    let kSeller: Member;
    let kP: string;
    let kc: ClientDto;
    const P = 'period=2028-01';

    const kSell = async (day: string, qty = '1') => {
      clock.set(day);
      return (
        await as(k)
          .post('/sales/quick', {
            documentDate: day,
            clientId: kc.id,
            sellerId: kSeller.id,
            lines: [{ productId: kP, unitId: carton, qty }],
          })
          .expect(201)
      ).body as SaleResultDto;
    };
    const kObj = (query: string, today: string) => objectives(k, query, today);

    beforeAll(async () => {
      k = await registerTenant(t, 'QA calendrier', { activity: Activity.DISTRIBUTEUR });
      await withoutGeoCheck(t, k);
      kSup = await member(k, 'SUPERVISOR');
      kSeller = await member(k, 'SELLER', kSup.id);
      kP = await product(k, 'QA K', '24');
      const kCat = await catalogOf(t, k);
      carton = kCat.units['CARTON']!.id;
      kc = (
        await as(k)
          .post('/clients', { code: `QAK${++seq}`, name: 'QA K client' }, null)
          .expect(201)
      ).body as ClientDto;
    }, 60_000);
    afterAll(async () => {
      carton = (await catalogOf(t, d)).units['CARTON']!.id;
    });

    it('counts a holiday typed on the Friday off once, and today on a Friday is neither elapsed nor left', async () => {
      const before = await kObj(P, '2028-01-14');
      expect(before.calendar).toMatchObject({ workingDays: 27, elapsed: 12, left: 15 });
      await as(k)
        .post('/settings/holidays', { date: '2028-01-07', name: 'Vendredi férié' }, null)
        .expect(201);
      const friday = await kObj(P, '2028-01-14');
      expect(friday.calendar).toMatchObject({ workingDays: 27, elapsed: 12, left: 15 });
      await as(k)
        .post('/settings/holidays', { date: '2028-01-10', name: 'Lundi férié' }, null)
        .expect(201);
      const monday = await kObj(P, '2028-01-14');
      expect(monday.calendar).toMatchObject({ workingDays: 26, elapsed: 11, left: 15 });
      // Today on that holiday: neither elapsed nor left.
      const onIt = await kObj(P, '2028-01-10');
      expect(onIt.calendar).toMatchObject({ elapsed: 8, left: 18 });
    });

    it('puts a sale at 23:30 in Algiers on the 31st in that month, one at 00:10 on the 1st in the next', async () => {
      const late = await kSell('2028-01-31');
      const early = await kSell('2028-01-31');
      await ownerTamper`UPDATE sales SET "validatedAt" = ${new Date('2028-01-31T22:30:00.000Z')}
        WHERE id = ${late.sale.id}::uuid`;
      await ownerTamper`UPDATE sales SET "validatedAt" = ${new Date('2028-01-31T23:10:00.000Z')}
        WHERE id = ${early.sale.id}::uuid`;
      const jan = await kObj(`${P}&scope=member&id=${kSeller.id}`, '2028-02-15');
      const feb = await kObj(`period=2028-02&scope=member&id=${kSeller.id}`, '2028-02-15');
      expect(jan.totals.nbBl).toBe('1');
      expect(feb.totals.nbBl).toBe('1');
      expect(jan.totals.caisses.realisation).toBe('1.000');
      expect(feb.totals.caisses.realisation).toBe('1.000');
      // The BL of the 1st (a Tuesday) is a day worked in February.
      expect(feb.totals.daysWorked).toBe('1');
    });

    it('keeps the past days on their calendar when the weekly off days change mid month', async () => {
      // A sale on Saturday the 8th, then on Monday the 17th the company makes Saturday an
      // off day: the change starts tomorrow (the 18th), past days keep their calendar.
      await kSell('2028-01-08');
      const q = `${P}&scope=member&id=${kSeller.id}`;
      const before = await kObj(q, '2028-01-17');
      clock.set('2028-01-17');
      const saved = await as(k)
        .put('/settings/work-calendar', { weeklyOffDays: [5, 6] })
        .expect(200);
      expect(saved.body).toEqual({
        weeklyOffDays: [5],
        pending: { weeklyOffDays: [5, 6], validFrom: '2028-01-18' },
      });
      try {
        const after = await kObj(q, '2028-01-17');
        // Only the Saturdays still to come (22 and 29) leave the month.
        expect(before.calendar.workingDays - after.calendar.workingDays).toBe(2);
        expect(after.calendar.elapsed).toBe(before.calendar.elapsed);
        expect(before.calendar.left - after.calendar.left).toBe(2);
        // The Saturday sale of the 8th stays a day worked.
        expect(after.totals.caisses.realisation).toBe(before.totals.caisses.realisation);
        expect(after.totals.daysWorked).toBe(before.totals.daysWorked);
        // Read on the 31st, the month keeps its past Saturdays 1, 8 and 15 as worked.
        const end = await kObj(q, '2028-01-31');
        expect(end.calendar.workingDays).toBe(after.calendar.workingDays);
      } finally {
        clock.set('2028-01-17');
        await as(k)
          .put('/settings/work-calendar', { weeklyOffDays: [5] })
          .expect(200);
      }
    });

    it('refuses the calendar and the holidays to a supervisor and a seller', async () => {
      for (const who of [kSup, kSeller]) {
        expect((await as(who).get('/settings/work-calendar')).status).toBe(403);
        expect((await as(who).put('/settings/work-calendar', { weeklyOffDays: [5] })).status).toBe(
          403,
        );
        expect((await as(who).get('/settings/holidays')).status).toBe(403);
        expect(
          (await as(who).post('/settings/holidays', { date: '2028-01-20', name: 'x' }, null))
            .status,
        ).toBe(403);
      }
      const list = (await as(k).get('/settings/holidays').expect(200)).body as HolidayList;
      const one = list.items.find((h) => h.date === '2028-01-10')!;
      expect((await as(kSup).del(`/settings/holidays/${one.id}`)).status).toBe(403);
      // Another company cannot remove it either, and does not learn it exists.
      expect((await as(d).del(`/settings/holidays/${one.id}`)).status).toBe(404);
      const still = (await as(k).get('/settings/holidays').expect(200)).body as HolidayList;
      expect(still.items.map((h) => h.id)).toContain(one.id);
      // A second holiday on the same day.
      const dup = await as(k).post('/settings/holidays', { date: one.date, name: 'encore' }, null);
      expect(dup.status).toBe(409);
      expect(errorOf(dup).code).toBe(ErrorCode.HOLIDAY_DATE_TAKEN);
      // All seven days off.
      const none = await as(k).put('/settings/work-calendar', {
        weeklyOffDays: [1, 2, 3, 4, 5, 6, 7],
      });
      expect(none.status).toBe(400);
    });
  });

  describe('bugs found by the QA, fixed (task 07)', () => {
    it('six avoirs of one piece on a 1 caisse line give back 1 caisse, not 1.002', async () => {
      const sup = await member(d, 'SUPERVISOR');
      const v = await member(d, 'SELLER', sup.id);
      const s = await sell('2028-03-01', v.id, c1.id, [[p6, piece, '6']]);
      for (let i = 0; i < 6; i++) {
        clock.set('2028-03-02');
        await as(d)
          .post(`/sales/${s.sale.id}/returns`, {
            disposition: 'RESTOCK',
            reason: 'retour pièce',
            lines: [{ saleLineId: s.sale.lines[0]!.id, qty: '1' }],
          })
          .expect(201);
      }
      await ownerTamper`UPDATE sale_returns SET "createdAt" = ${new Date('2028-03-02T09:00:00.000Z')}
        WHERE "saleId" = ${s.sale.id}::uuid`;
      const dto = await objectives(d, `period=2028-03&scope=member&id=${v.id}`, '2028-03-20');
      // Everything came back: 0 caisses. Was -0.002 (each return line rounded on its own).
      expect(dto.totals.caisses.realisation).toBe('0.000');
    });

    it('a seller who joined on the 15th has no lost days before he joined', async () => {
      // April 2028: Fridays 7, 14, 21, 28. Today Monday the 24th: 20 working days elapsed.
      const sup = await member(d, 'SUPERVISOR');
      const v = await member(d, 'SELLER', sup.id);
      await tamper(t)`UPDATE users SET "createdAt" = ${new Date('2028-04-15T08:00:00.000Z')}
        WHERE id = ${v.id}::uuid`;
      await sell('2028-04-16', v.id, c1.id, [[p6, piece, '6']]);
      await sell('2028-04-17', v.id, c1.id, [[p6, piece, '6']]);
      const dto = await objectives(d, `period=2028-04&scope=member&id=${v.id}`, '2028-04-24');
      expect(dto.calendar.elapsed).toBe(20);
      // Since the 15th: 15, 16, 17, 18, 19, 20, 22, 23 = 8 working days, 2 worked: 6 lost.
      // Was 18 (every elapsed day of the month, before he existed too).
      expect(dto.totals.daysLost).toBe('6');
    });

    it('refuses a team target on a seller and a target on a livreur, who are not grid rows', async () => {
      const sup = await member(d, 'SUPERVISOR');
      const v = await member(d, 'SELLER', sup.id);
      const livreur = await member(d, 'LIVREUR', sup.id);
      const teamOnSeller = await as(d).put('/targets?period=2028-05', {
        cells: [{ teamManagerId: v.id, metric: 'CAISSES', scope: null, value: '50' }],
      });
      const onLivreur = await as(d).put('/targets?period=2028-05', {
        cells: [{ userId: livreur.id, metric: 'CAISSES', scope: null, value: '40' }],
      });
      // And the livreur's hidden target was added to the team objectif.
      const team = await objectives(d, `period=2028-05&scope=team&id=${sup.id}`, '2028-05-10');
      expect({
        teamOnSeller: teamOnSeller.status,
        onLivreur: onLivreur.status,
        teamObjectif: team.totals.caisses.objectif,
      }).toEqual({ teamOnSeller: 400, onLivreur: 400, teamObjectif: null });
    });

    it('writes nothing of a PUT with one such cell, and a copy never creates one', async () => {
      const sup = await member(d, 'SUPERVISOR');
      const v = await member(d, 'SELLER', sup.id);
      const livreur = await member(d, 'LIVREUR', sup.id);
      const targetsOf = (month: string) =>
        asTenant(d.tenantId, () =>
          t.prisma.db.salesTarget.findMany({
            where: {
              periodStart: new Date(`${month}-01T00:00:00.000Z`),
              userId: { in: [v.id, livreur.id] },
            },
          }),
        );
      // A valid cell with a refused one: all or nothing.
      const mixed = await as(d).put('/targets?period=2028-06', {
        cells: [
          { userId: v.id, metric: 'CAISSES', scope: null, value: '30' },
          { userId: livreur.id, metric: 'CAISSES', scope: null, value: '40' },
        ],
      });
      expect({ status: mixed.status, code: errorOf(mixed).code }).toEqual({
        status: 400,
        code: ErrorCode.VALIDATION_FAILED,
      });
      expect(await targetsOf('2028-06')).toHaveLength(0);
      // A livreur's cell left in June (written before the fix) is not copied to July.
      await as(d)
        .put('/targets?period=2028-06', {
          cells: [{ userId: v.id, metric: 'CAISSES', scope: null, value: '30' }],
        })
        .expect(200);
      await asTenant(d.tenantId, () =>
        t.prisma.db.salesTarget.create({
          data: {
            tenantId: d.tenantId,
            periodStart: new Date('2028-06-01T00:00:00.000Z'),
            userId: livreur.id,
            metric: 'CAISSES',
            scopeKey: '',
            targetValue: '40',
          },
        }),
      );
      const copy = await as(d)
        .post('/targets/copy', { from: '2028-06', to: '2028-07', teamOf: sup.id }, null)
        .expect(200);
      expect(copy.body).toEqual({ copied: 1, skipped: 1 });
      const july = await targetsOf('2028-07');
      expect(july.map((r) => r.userId)).toEqual([v.id]);
    });
  });

  describe('owner answers (task 09)', () => {
    it('the company view lists a seller with no supervisor as his own row, and its totals are the sum of its rows (March 2028)', async () => {
      const lone = await member(d, 'SELLER');
      await sell('2028-03-06', lone.id, c1.id, [[p1, carton, '2']]);
      await sell('2028-03-06', vC.id, c2.id, [[p1, carton, '1']]);
      await sell('2028-03-07', v3.id, c1.id, [[p1, carton, '3']]);
      await sell('2028-03-07', chef.id, c2.id, [[p1, carton, '1']]);
      const dto = await objectives(d, 'period=2028-03', '2028-03-15');
      const row = dto.members.find((m) => m.id === lone.id)!;
      expect(row).toMatchObject({ kind: 'member', nbBl: '1' });
      expect(row.caisses.realisation).toBe('2.000');
      const sum = (pick: (m: (typeof dto.members)[number]) => string) =>
        dto.members.reduce((acc, m) => acc.plus(money(pick(m))), money(0));
      expect(sum((m) => m.caisses.realisation).toFixed(3)).toBe(dto.totals.caisses.realisation);
      expect(sum((m) => m.da.realisation).toFixed(2)).toBe(dto.totals.da.realisation);
      expect(sum((m) => m.nbBl).toString()).toBe(dto.totals.nbBl);
    });
  });
});
