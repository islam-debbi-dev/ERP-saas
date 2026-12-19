import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type ApiError,
  type AuthResponse,
  type ClientDto,
  ErrorCode,
  money,
  type ObjectivesDto,
  type ProductDto,
  type Role,
  type RouteDto,
  type SaleResultDto,
  type VisitDto,
  type StatsOverviewDto,
  type StatsTimelineDto,
  type StatsVisitsDto,
  type WarehouseDto,
} from '@erp/shared';
import { findCommune } from '@erp/shared/communes';
import { ClockService } from '../src/clock/clock.service';
import { tenantContext } from '../src/common/tenant-context';
import { StatsQueryService } from '../src/distribution-stats/stats-query.service';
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
const MSILA_TOWN = findCommune("M'Sila", 28)[0]!.commune;
const BATNA_TOWN = findCommune('Batna', 5)[0]!.commune;

// February 2027: Mondays 1, 8, 15, 22; Fridays 5, 12, 19, 26 (off). 24 working days.
const PERIOD = '2027-02';
const D1 = '2027-02-02'; // Tuesday
const D2 = '2027-02-03'; // Wednesday
const TODAY = '2027-02-10'; // Wednesday: 8 working days elapsed, 16 left (today counts)
const TUE_WED = [2, 3];

interface Member {
  id: string;
  auth: { accessToken: string };
}

/**
 * Phase 40e, the SVP figures on one fixed month (February 2027, today = Wednesday the 10th):
 *
 * Team A (supervisor A, under the chef de zone): vendeurs v1, v2 and the pré-vendeur pv.
 * Team B (supervisor B, under the same chef): vendeurs v3, v4.
 * Carton of P1 = 24 pieces = 1 caisse = 2 856 TTC; P2: caisse = carton of 12 pieces, a
 * piece is 238 TTC; P3 has no caisse unit (a piece is 119 TTC).
 *
 * | Sale | Day | Seller | Lines                  | TTC    | Caisses | Route / canal      |
 * | S1   | D1  | v1     | P1 x2 cartons, P2 x6 p | 7 140  | 2,5     | R1 / Détail        |
 * | S2   | D1  | v3     | P1 x3 cartons          | 8 568  | 3       | R3 / Horeca        |
 * | S3   | D1  | v2     | P1 x1 carton           | 2 856  | 1       | none / Horeca (c3) |
 * | S4   | D2  | v1     | P1 x1 carton           | 2 856  | 1       | R1 / Détail        |
 * | S5   | D2  | v4     | P3 x10 pieces          | 1 190  | unknown | R4 / Horeca        |
 * | S6   | D1  | v4     | P1 x1 carton           | 2 856  | 1       | R4 / Horeca        |
 * An avoir of 1 carton of P1 on S1 (D2): -2 856 and -1 caisse, team A.
 * Team A: CA 9 996, caisses 3,5, 3 BL. Team B: CA 12 614, caisses 4, 3 BL. Company: 22 610,
 * 7,5 caisses, 6 BL.
 */
describe('objectives figures (phase 40e)', () => {
  let t: TestApp;
  let clock: SetClock;
  let d: RegisteredTenant;
  let other: RegisteredTenant;
  let noIncentives: RegisteredTenant;
  let essentiel: RegisteredTenant;
  let seq = 0;

  let chef: Member;
  let supA: Member;
  let supB: Member;
  let v1: Member;
  let v2: Member;
  let v3: Member;
  let v4: Member;
  let pv: Member;
  let livreur: Member;
  let p1: string;
  let p2: string;
  let p3: string;
  let piece: string;
  let carton: string;
  let family: string;
  let subFamily: string;
  let seg1: string;
  let seg2: string;
  let c1: ClientDto;
  let c2: ClientDto;
  let c3: ClientDto;
  let c4: ClientDto;
  let c5: ClientDto;
  let route1: RouteDto;
  let route3: RouteDto;
  let route4: RouteDto;
  let s1: SaleResultDto;
  let s2: SaleResultDto;
  let s4: SaleResultDto;
  let s5: SaleResultDto;
  let zoneId: string;

  const as = (who: { auth: { accessToken: string } }) => ({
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
    del: (url: string) =>
      t
        .http()
        .delete(url)
        .set(...bearer(who.auth.accessToken)),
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
      .set('X-Forwarded-For', `10.49.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  const product = async (
    who: RegisteredTenant,
    name: string,
    body: { cartonFactor?: string; caisse: boolean; categoryId?: string },
  ): Promise<string> => {
    const cat = await catalogOf(t, who);
    const pc = cat.units['PIECE']!.id;
    const ct = cat.units['CARTON']!.id;
    const units = [
      {
        unitId: pc,
        factorToBase: '1',
        barcode: null,
        isDefaultSale: !body.cartonFactor,
        isDefaultPurchase: !body.cartonFactor,
      },
      ...(body.cartonFactor
        ? [
            {
              unitId: ct,
              factorToBase: body.cartonFactor,
              barcode: null,
              isDefaultSale: true,
              isDefaultPurchase: true,
            },
          ]
        : []),
    ];
    const res = await as(who)
      .post(
        '/products',
        {
          reference: `OB-${Date.now()}-${++seq}`,
          designation: name,
          baseUnitId: pc,
          tvaRate: '19',
          units,
          ...(body.caisse ? { statsUnitId: ct } : {}),
          ...(body.categoryId ? { categoryId: body.categoryId } : {}),
          prices: cat.levels.slice(0, 3).flatMap((l) => [
            ...(body.cartonFactor ? [{ unitId: ct, priceLevelId: l.id, priceHt: '2400' }] : []),
            {
              unitId: pc,
              priceLevelId: l.id,
              priceHt: body.cartonFactor === '12' ? '200' : '100',
            },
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

  const client = async (name: string, body: object = {}): Promise<ClientDto> =>
    (
      await as(d)
        .post('/clients', { code: `OB${++seq}`, name, ...body }, null)
        .expect(201)
    ).body as ClientDto;

  const truck = async (driverId: string): Promise<WarehouseDto> => {
    const v = (
      await as(d)
        .post('/warehouses', { name: `Camion ${++seq}`, type: 'VEHICLE' }, null)
        .expect(201)
    ).body as WarehouseDto;
    await as(d).post(`/warehouses/${v.id}/driver`, { userId: driverId }).expect(200);
    return v;
  };

  const route = async (
    owner: { vehicleId: string } | { sellerId: string },
    clientIds: string[],
    segmentId: string,
  ): Promise<RouteDto> => {
    const created = (
      await as(d)
        .post('/routes', { name: `Route ${++seq}`, weekdays: TUE_WED, segmentId, ...owner }, null)
        .expect(201)
    ).body as RouteDto;
    return (await as(d).put(`/routes/${created.id}/stops`, { clientIds }).expect(200))
      .body as RouteDto;
  };

  /** The owner sells in the name of `sellerId`, on a fixed day. */
  const sell = async (
    day: string,
    sellerId: string,
    clientId: string,
    lines: [string, string, string][],
  ): Promise<SaleResultDto> => {
    clock.set(day);
    return (
      await as(d)
        .post('/sales/quick', {
          documentDate: day,
          clientId,
          sellerId,
          lines: lines.map(([productId, unitId, qty]) => ({ productId, unitId, qty })),
        })
        .expect(201)
    ).body as SaleResultDto;
  };

  const visit = (
    day: string,
    sellerId: string,
    clientId: string,
    outcome: 'SALE' | 'NO_SALE',
    extra: object = {},
  ) =>
    as(d)
      .post('/visits', {
        sellerId,
        clientId,
        startedAt: `${day}T09:00:00.000Z`,
        outcome,
        ...(outcome === 'NO_SALE' ? { reason: 'CLOSED' } : {}),
        ...extra,
      })
      .expect(201);

  const objectives = async (
    who: { auth: { accessToken: string } },
    query: string,
    today = TODAY,
  ): Promise<ObjectivesDto> => {
    clock.set(today);
    return (await as(who).get(`/stats/objectives?${query}&by=person`).expect(200))
      .body as ObjectivesDto;
  };
  const q = (extra = '') => `period=${PERIOD}${extra}`;
  const rowOf = (dto: ObjectivesDto, id: string) => dto.members.find((m) => m.id === id)!;

  beforeAll(async () => {
    clock = new SetClock();
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'Objectifs SVP chiffres', { activity: Activity.DISTRIBUTEUR });
    other = await registerTenant(t, 'Autre chiffres', { activity: Activity.DISTRIBUTEUR });
    noIncentives = await registerTenant(t, 'Sans primes', { activity: Activity.DISTRIBUTEUR });
    essentiel = await registerTenant(t, 'Grossiste simple');
    await tamper(
      t,
    )`UPDATE tenants SET "featureRevokes" = ARRAY['INCENTIVES'] WHERE id = ${noIncentives.tenantId}::uuid`;
    await withoutGeoCheck(t, d);
    const cat = await catalogOf(t, d);
    piece = cat.units['PIECE']!.id;
    carton = cat.units['CARTON']!.id;

    // ---- people
    chef = await member(d, 'AREA_MANAGER');
    supA = await member(d, 'SUPERVISOR', chef.id);
    supB = await member(d, 'SUPERVISOR', chef.id);
    v1 = await member(d, 'SELLER', supA.id);
    v2 = await member(d, 'SELLER', supA.id);
    pv = await member(d, 'PREVENDEUR', supA.id);
    v3 = await member(d, 'SELLER', supB.id);
    v4 = await member(d, 'SELLER', supB.id);
    livreur = await member(d, 'LIVREUR', supA.id);

    // ---- catalog: P1 (carton of 24), P2 (carton of 12, sold by the piece), P3 (no caisse)
    const fam = async (name: string, parentId?: string) =>
      (
        (await as(d).post('/categories', { name, parentId }, null).expect(201)).body as {
          id: string;
        }
      ).id;
    family = await fam('Boissons');
    subFamily = await fam('Jus', family);
    p1 = await product(d, 'P1 jus', { cartonFactor: '24', caisse: true, categoryId: subFamily });
    p2 = await product(d, 'P2 eau', { cartonFactor: '12', caisse: true, categoryId: family });
    p3 = await product(d, 'P3 sans caisse', { caisse: false });

    // ---- clients, canals, routes (Tuesday and Wednesday)
    const segment = async (code: string, name: string) =>
      (
        (await as(d).post('/client-segments', { code, name }, null).expect(201)).body as {
          id: string;
        }
      ).id;
    seg1 = await segment('DET', 'Détail');
    seg2 = await segment('HOR', 'Horeca');
    c1 = await client('Épicerie Un', { segmentId: seg1, communeCode: MSILA_TOWN.code });
    c2 = await client('Supérette Deux', { segmentId: seg2, communeCode: BATNA_TOWN.code });
    c3 = await client('Hors route', { segmentId: seg2 });
    c4 = await client('Quatre');
    c5 = await client('Cinq', { segmentId: seg2 });
    const t1 = await truck(v1.id);
    const t2 = await truck(v2.id);
    const t3 = await truck(v3.id);
    const t4 = await truck(v4.id);
    route1 = await route({ vehicleId: t1.id }, [c1.id, c2.id], seg1);
    await route({ vehicleId: t2.id }, [c1.id], seg1);
    route3 = await route({ vehicleId: t3.id }, [c2.id, c4.id], seg2);
    route4 = await route({ vehicleId: t4.id }, [c5.id], seg2);
    await route({ sellerId: pv.id }, [c4.id], seg2);
    zoneId = (
      await asTenant(d.tenantId, () =>
        t.prisma.db.fieldZone.create({
          data: {
            tenantId: d.tenantId,
            name: 'Zone M’Sila',
            kind: 'CITY',
            communeCodes: [MSILA_TOWN.code],
            wilayaCodes: [],
          },
        }),
      )
    ).id;

    // ---- sales (the owner sells in the seller's name, on a fixed day)
    s1 = await sell(D1, v1.id, c1.id, [
      [p1, carton, '2'],
      [p2, piece, '6'],
    ]);
    s2 = await sell(D1, v3.id, c2.id, [[p1, carton, '3']]);
    await sell(D1, v2.id, c3.id, [[p1, carton, '1']]);
    s4 = await sell(D2, v1.id, c1.id, [[p1, carton, '1']]);
    s5 = await sell(D2, v4.id, c5.id, [[p3, piece, '10']]);
    await sell(D1, v4.id, c5.id, [[p1, carton, '1']]);

    // ---- an avoir of 1 carton of P1 on S1, made on D2
    clock.set(D2);
    const line = s1.sale.lines.find((l) => l.productId === p1)!;
    await as(d)
      .post(`/sales/${s1.sale.id}/returns`, {
        disposition: 'RESTOCK',
        reason: 'retour du client',
        lines: [{ saleLineId: line.id, qty: '1' }],
      })
      .expect(201);
    await ownerTamper`UPDATE sale_returns SET "createdAt" = ${new Date(`${D2}T09:00:00.000Z`)}
      WHERE "saleId" = ${s1.sale.id}::uuid`;

    // ---- visits
    await visit(D1, v1.id, c1.id, 'SALE', { saleId: s1.sale.id });
    await visit(D1, v1.id, c2.id, 'NO_SALE');
    await visit(D2, v1.id, c1.id, 'SALE', { saleId: s4.sale.id });
    await visit(D1, v2.id, c3.id, 'NO_SALE');
    await visit(D1, v3.id, c2.id, 'SALE', { saleId: s2.sale.id });
    await visit(D2, v4.id, c5.id, 'SALE', { saleId: s5.sale.id });
    await visit(D1, pv.id, c4.id, 'NO_SALE');

    // ---- targets of the month (the owner types them)
    clock.reset();
    const cell = (
      subject: object,
      metric: 'CAISSES' | 'CA_TTC',
      value: string,
      scope: object | null = null,
    ) => ({ ...subject, metric, scope, value });
    const u = (m: Member) => ({ userId: m.id });
    await as(d)
      .put(`/targets?period=${PERIOD}`, {
        cells: [
          cell(u(v1), 'CAISSES', '10'),
          cell(u(v1), 'CA_TTC', '30000'),
          cell(u(v1), 'CAISSES', '6', { productId: p1 }),
          cell(u(v1), 'CAISSES', '8', { categoryId: family }),
          cell(u(v2), 'CAISSES', '5'),
          cell(u(v3), 'CAISSES', '8'),
          cell(u(v3), 'CA_TTC', '20000'),
          cell(u(v4), 'CAISSES', '4'),
          cell(u(v4), 'CA_TTC', '10000'),
          cell({ teamManagerId: supA.id }, 'CAISSES', '100'),
        ],
      })
      .expect(200);
  }, 180_000);
  afterAll(() => t.close());
  afterEach(() => clock.reset());

  // ------------------------------------------------------------------ the SVP fixture

  describe('a member: réalisation, %, moyenne par jour, reste à faire, atterrissage', () => {
    it('gives every figure of the table for v1 on a fixed today', async () => {
      const dto = await objectives(v1, q());
      expect(dto.scope).toBe('member');
      expect(dto.subject).toMatchObject({ id: v1.id, role: 'SELLER' });
      // 24 working days, 8 elapsed (1st to 9th minus the Friday 5th), 16 left (today counts).
      expect(dto.calendar).toEqual({
        period: PERIOD,
        workingDays: 24,
        elapsed: 8,
        left: 16,
        today: TODAY,
      });
      const { totals } = dto;
      // S1 (2 + 0,5) + S4 (1) - the avoir (1) = 2,5 caisses; 7 140 + 2 856 - 2 856 DA.
      expect(totals.caisses).toMatchObject({
        objectif: '10.000',
        realisation: '2.500',
        percent: '25.0',
        // v1 worked on D1 and D2: 2 days.
        perDay: '1.250',
        // (10 - 2,5) / 16 = 0,46875, rounded half up once at the end.
        remainingPerDay: '0.469',
        // 2,5 + 2,5 / 8 x 16 = 7,5.
        landing: '7.500',
        landingPercent: '75.0',
        estimated: false,
      });
      expect(totals.da).toMatchObject({
        objectif: '30000.00',
        realisation: '7140.00',
        percent: '23.8',
        perDay: '3570.00',
        remainingPerDay: '1428.75',
        landing: '21420.00',
      });
      expect(totals).toMatchObject({
        nbBl: '2',
        daysWorked: '2',
        // 8 working days elapsed, 2 worked: 6 lost.
        daysLost: '6',
        // 3 visits done (c1 and c2 on D1, c1 on D2), 2 with a sale; 8 stops planned
        // (R1: 2 clients, 4 Tuesday-Wednesdays up to today).
        visitsDone: '3',
        visitsProductive: '2',
        visitsPlanned: '8',
        // Nb BL / visits = 2 / 3; productives / done = 2 / 3; done / planned = 3 / 8.
        successRate: '66.7',
        productiveRate: '66.7',
        coverage: '37.5',
        // The universe of his route R1: c1 and c2. Active: c1 only.
        universe: '2',
        activeClients: '1',
        activationRate: '50.0',
        // 2,5 caisses / 2 BL; 7 140 / 2 BL.
        dropCaisses: '1.25',
        dropDa: '3570.00',
      });
    });

    it('gives the same member figures to the member, his supervisor, his chef and the owner', async () => {
      const own = await objectives(v1, q());
      for (const who of [supA, chef, d]) {
        const dto = await objectives(who, q(`&scope=member&id=${v1.id}`));
        expect(dto.totals).toEqual(own.totals);
      }
    });

    it('gives the target of a product, a family and a sub-family, a family counting its sub-families', async () => {
      const dto = await objectives(v1, q());
      const prod = dto.products.find((p) => p.id === p1)!;
      // P1: 2 + 1 - 1 = 2 caisses against 6.
      expect(prod.caisses).toMatchObject({
        objectif: '6.000',
        realisation: '2.000',
        percent: '33.3',
        perDay: '1.000',
        remainingPerDay: '0.250',
        landing: '6.000',
        landingPercent: '100.0',
      });
      // Moyenne par format: 2 caisses / 2 days worked.
      expect(prod.perFormat).toBe('1.00');
      expect(prod.da.realisation).toBe('5712.00');
      // The family Boissons holds P1 (sub-family Jus) and P2: 2 + 0,5 = 2,5 caisses against 8.
      const fam = dto.families.find((f) => f.id === family)!;
      expect(fam.isSubFamily).toBe(false);
      expect(fam.caisses).toMatchObject({
        objectif: '8.000',
        realisation: '2.500',
        percent: '31.3',
      });
      const sub = dto.families.find((f) => f.id === subFamily)!;
      expect(sub.isSubFamily).toBe(true);
      expect(sub.familyId).toBe(family);
      expect(sub.caisses.realisation).toBe('2.000');
      expect(sub.caisses.objectif).toBeNull();
      // Poids par produit: P1 2 of 2,5 caisses, P2 0,5 of 2,5.
      expect(prod.weightCaisses).toBe('80.0');
      expect(dto.products.find((p) => p.id === p2)!.weightCaisses).toBe('20.0');
      expect(dto.products.find((p) => p.id === p2)!.caisses.realisation).toBe('0.500');
    });

    it('divides caisses by the product caisse unit: 6 pieces of a carton of 12 is half a caisse', async () => {
      const dto = await objectives(d, q(`&scope=member&id=${v1.id}`));
      expect(dto.products.find((p) => p.id === p2)!.caisses.realisation).toBe('0.500');
    });
  });

  // ------------------------------------------------------------------ team, area, company

  describe('team, area and company', () => {
    it('gives a team its figures and one row per member', async () => {
      const dto = await objectives(supA, q());
      expect(dto.scope).toBe('team');
      expect(dto.totals.caisses.realisation).toBe('3.500');
      expect(dto.totals.da.realisation).toBe('9996.00');
      expect(dto.totals.nbBl).toBe('3');
      // The team target typed for supervisor A is kept: not the sum of his members' (15).
      expect(dto.totals.caisses.objectif).toBe('100.000');
      // Without a team target on DA, the sum of the members': v1 30 000.
      expect(dto.totals.da.objectif).toBe('30000.00');
      const names = dto.members.map((m) => m.id).sort();
      expect(names).toEqual([v1.id, v2.id, pv.id].sort());
      expect(rowOf(dto, v1.id).caisses.realisation).toBe('2.500');
      expect(rowOf(dto, v2.id).caisses.realisation).toBe('1.000');
      expect(rowOf(dto, pv.id).nbBl).toBe('0');
      // Days: v1 worked D1 and D2, v2 and pv on D1: three member-days over 2 distinct days.
      expect(dto.totals.memberDays).toBe('4');
      expect(dto.totals.daysWorked).toBe('2');
      // Jours perdus of the team: 6 + 7 + 7.
      expect(dto.totals.daysLost).toBe('20');
      // The Σ of the members is the team (caisses and DA).
      const sumDa = dto.members.reduce((n, m) => n + Number(m.da.realisation), 0);
      expect(sumDa.toFixed(2)).toBe(dto.totals.da.realisation);
    });

    it('gives a team without its own target the sum of its members', async () => {
      const dto = await objectives(supB, q());
      expect(dto.totals.caisses.objectif).toBe('12.000');
      expect(dto.totals.da.objectif).toBe('30000.00');
      expect(dto.totals.caisses.realisation).toBe('4.000');
      expect(dto.totals.da.realisation).toBe('12614.00');
    });

    it('gives an area its supervisors as rows, and the company its chef de zone', async () => {
      const area = await objectives(chef, q());
      expect(area.scope).toBe('area');
      expect(area.members.map((m) => [m.id, m.kind]).sort()).toEqual(
        [
          [supA.id, 'team'],
          [supB.id, 'team'],
        ].sort(),
      );
      expect(area.totals.caisses.realisation).toBe('7.500');
      expect(area.totals.da.realisation).toBe('22610.00');
      // Team A has its own target (100); team B the sum of its members' (12).
      expect(area.totals.caisses.objectif).toBe('112.000');
      const company = await objectives(d, q());
      expect(company.scope).toBe('company');
      expect(company.members.map((m) => [m.id, m.kind])).toEqual([[chef.id, 'area']]);
      // Same figures; the universe is the zones of the area (none here) or every client.
      const { universe, activationRate, ...companyFigures } = company.totals;
      const { universe: areaUniverse, activationRate: areaRate, ...areaFigures } = area.totals;
      expect(companyFigures).toEqual(areaFigures);
      expect(areaUniverse).toBe('0');
      expect(areaRate).toBeNull();
      expect(universe).toBe('5');
      expect(activationRate).toBe('80.0');
    });

    it('lists the products and families of a scope with their weights', async () => {
      const dto = await objectives(d, q());
      const total = dto.totals.caisses.realisation;
      expect(total).toBe('7.500');
      const weights = dto.products.map((p) => Number(p.weightCaisses ?? 0));
      // P1 2+3+1+1-1+1 = 7 of 7,5; P2 0,5; P3 has no caisses.
      expect(dto.products.find((p) => p.id === p1)!.caisses.realisation).toBe('7.000');
      expect(dto.products.find((p) => p.id === p1)!.weightCaisses).toBe('93.3');
      expect(weights.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 0);
    });

    it('splits by canal: the route canal first, else the client canal, with the drop size per product', async () => {
      const dto = await objectives(d, q());
      const canal = (id: string | null) => dto.canals.find((c) => c.id === id)!;
      // Détail: S1 (R1) and S4 (R1): 3,5 - 1 = 2,5 caisses; Horeca: S2 (R3), S3 (no route,
      // c3 is Horeca), S5 and S6 (R4): 3 + 1 + 0 + 1 = 5.
      expect(canal(seg1).caisses).toBe('2.500');
      expect(canal(seg1).nbBl).toBe('2');
      expect(canal(seg2).caisses).toBe('5.000');
      expect(canal(seg2).nbBl).toBe('4');
      expect(canal(seg2).dropCaisses).toBe('1.25');
      expect(canal(seg1).weightCaisses).toBe('33.3');
      expect(canal(seg2).weightCaisses).toBe('66.7');
      // Drop size of P1 on Horeca: 5 caisses of P1 / 4 BL.
      expect(canal(seg2).dropByProduct.find((p) => p.productId === p1)!.dropCaisses).toBe('1.25');
      // The CA of P1 in Horeca: S2 8 568 + S3 2 856 + S6 2 856.
      expect(canal(seg2).dropByProduct.find((p) => p.productId === p1)).toMatchObject({
        caisses: '5.000',
        da: '14280.00',
      });
      // Σ canals = total.
      const sum = dto.canals.reduce((n, c) => n + Number(c.caisses), 0);
      expect(sum.toFixed(3)).toBe(dto.totals.caisses.realisation);
    });
  });

  // ------------------------------------------------------------------ calendar

  describe('the calendar', () => {
    it('forecasts nothing on the 1st: no working day has elapsed', async () => {
      const dto = await objectives(d, q(), '2027-02-01');
      expect(dto.calendar).toMatchObject({ elapsed: 0, left: 24 });
      expect(dto.totals.caisses.landing).toBeNull();
      expect(dto.totals.caisses.remainingPerDay).not.toBeNull();
    });

    it('counts today as left, and not as elapsed, when it is a working day; a Friday is neither', async () => {
      // Friday the 5th: 4 elapsed (1 to 4), 20 left (the 6th on, less the Fridays).
      const friday = await objectives(d, q(), '2027-02-05');
      expect(friday.calendar).toMatchObject({ workingDays: 24, elapsed: 4, left: 20 });
      // Landing is the rhythm of the 4 elapsed days over the 20 left.
      expect(friday.totals.caisses.landing).not.toBeNull();
    });

    it('follows a holiday the company typed', async () => {
      const added = (
        await as(d)
          .post('/settings/holidays', { date: '2027-02-11', name: 'Fête' }, null)
          .expect(201)
      ).body as { id: string };
      try {
        const dto = await objectives(d, q());
        expect(dto.calendar).toMatchObject({ workingDays: 23, elapsed: 8, left: 15 });
      } finally {
        await as(d).del(`/settings/holidays/${added.id}`).expect(204);
      }
    });

    it('has nothing left in a month over, and nothing elapsed in a month to come', async () => {
      const past = await objectives(d, q(), '2027-03-15');
      expect(past.calendar).toMatchObject({ elapsed: 24, left: 0 });
      expect(past.totals.caisses.remainingPerDay).toBeNull();
      expect(past.totals.caisses.landing).toBe('7.500');
      const future = await objectives(d, q(), '2027-01-15');
      expect(future.calendar).toMatchObject({ elapsed: 0, left: 24 });
    });
  });

  // ------------------------------------------------------------------ comparisons

  describe('the comparisons', () => {
    it('gives the month to date, the same days of last month, last year Q4 and 12 months', async () => {
      const dto = await objectives(d, q());
      expect(dto.comparisons.monthToDate.days).toBe(10);
      expect(dto.comparisons.monthToDate.current.caisses).toBe('7.500');
      expect(dto.comparisons.monthToDate.previous.caisses).toBe('0.000');
      expect(dto.comparisons.lastYearQ4Average.da).toBe('0.00');
      expect(dto.comparisons.trend).toHaveLength(12);
      expect(dto.comparisons.trend[11]).toMatchObject({
        month: PERIOD,
        caisses: '7.500',
        da: '22610.00',
      });
      expect(dto.comparisons.trend[0]!.month).toBe('2026-03');
    });
  });

  // ------------------------------------------------------------------ the team that counts

  describe('frozen team and zone', () => {
    it('counts a sale for the team of the seller when it was made, and a sale made in another team commune under that commune', async () => {
      // S2 (v3, team B) is to a client in Batna: team A's supervisor does not see it, team B
      // does, and the commune filter shows it under its commune.
      const a = await objectives(supA, q());
      const b = await objectives(supB, q());
      expect(a.totals.da.realisation).toBe('9996.00');
      expect(b.totals.da.realisation).toBe('12614.00');
      const timeline = (
        await as(d)
          .get(
            `/stats/distribution/by-dimension?from=${PERIOD}-01&to=${PERIOD}-28&dimension=clientCommune&supervisorIds=${supB.id}`,
          )
          .expect(200)
      ).body as {
        rows: { key: string | null; cells: { measure: string; value: string | null }[] }[];
      };
      const batna = timeline.rows.find((r) => r.key === String(BATNA_TOWN.code))!;
      expect(batna.cells.find((c) => c.measure === 'caTtc')!.value).toBe('8568.00');
    });

    it('groups by zone: the commune in a zone, the rest as "Sans zone"', async () => {
      const dto = (
        await as(d)
          .get(`/stats/distribution/by-dimension?from=${PERIOD}-01&to=${PERIOD}-28&dimension=zone`)
          .expect(200)
      ).body as {
        rows: { key: string | null; cells: { measure: string; value: string | null }[] }[];
      };
      const keys = dto.rows.map((r) => r.key);
      expect(keys).toContain(zoneId);
      expect(keys).toContain(null);
    });
  });

  // ------------------------------------------------------------------ estimated caisses

  describe('caisses of an old line', () => {
    it('falls back on the current caisse unit and says estimated; the frozen value is not moved by a unit change', async () => {
      const lineId = s2.sale.lines[0]!.id;
      await ownerTamper`UPDATE sale_lines SET caisses = NULL WHERE id = ${lineId}::uuid`;
      try {
        const dto = await objectives(supB, q());
        // 3 cartons of 24 pieces: 72 / 24 = 3 caisses, now marked estimated.
        expect(dto.totals.caisses.realisation).toBe('4.000');
        expect(dto.totals.caisses.estimated).toBe(true);
        expect(rowOf(dto, v3.id).caisses.estimated).toBe(true);
        // v4 has no estimated line.
        expect(rowOf(dto, v4.id).caisses.estimated).toBe(false);
      } finally {
        await ownerTamper`UPDATE sale_lines SET caisses = 3 WHERE id = ${lineId}::uuid`;
      }
      const again = await objectives(supB, q());
      expect(again.totals.caisses.estimated).toBe(false);
    });

    it('counts the lines of a product with no caisse unit apart, never as 0 silently', async () => {
      const dto = await objectives(supB, q());
      expect(dto.totals.caisseUnknownLines).toBe('1');
      expect(rowOf(dto, v4.id).caisseUnknownLines).toBe('1');
    });
  });

  // ------------------------------------------------------------------ same figure, two endpoints

  describe('the same figure on /stats/objectives and /stats/distribution', () => {
    it('is equal for CA TTC, Nb BL, active clients, visits and caisses', async () => {
      const dto = await objectives(d, q());
      const range = `from=${PERIOD}-01&to=${PERIOD}-28`;
      const overview = (await as(d).get(`/stats/distribution/overview?${range}`).expect(200))
        .body as StatsOverviewDto;
      const tile = (m: string) => overview.tiles.find((x) => x.measure === m)!.value;
      expect(tile('caTtc')).toBe(dto.totals.da.realisation);
      expect(tile('nbBl')).toBe(dto.totals.nbBl);
      expect(tile('activeClients')).toBe(dto.totals.activeClients);
      const visits = (await as(d).get(`/stats/distribution/visits?${range}`).expect(200))
        .body as StatsVisitsDto;
      const visitCell = (m: string) => visits.totals.find((x) => x.measure === m)!.value;
      expect(visitCell('visitsDone')).toBe(dto.totals.visitsDone);
      expect(visitCell('visitsSuccess')).toBe(dto.totals.visitsProductive);
      expect(visitCell('visitsPlanned')).toBe(dto.totals.visitsPlanned);
      const timeline = (
        await as(d)
          .get(`/stats/distribution/timeline?${range}&measure=caisses&groupBy=month`)
          .expect(200)
      ).body as StatsTimelineDto;
      expect(timeline.buckets[0]!.value).toBe(dto.totals.caisses.realisation);
      // A team: the supervisor filter of the engine gives the same totals.
      const team = await objectives(supA, q());
      const byTeam = (
        await as(d)
          .get(`/stats/distribution/overview?${range}&supervisorIds=${supA.id}`)
          .expect(200)
      ).body as StatsOverviewDto;
      expect(byTeam.tiles.find((x) => x.measure === 'caTtc')!.value).toBe(
        team.totals.da.realisation,
      );
    });
  });

  // ------------------------------------------------------------------ days worked and lost

  describe('jours travaillés and jours perdus', () => {
    it('counts, per member, the working days with a visit or a BL, and the elapsed ones with none', async () => {
      const dto = await objectives(d, q(`&scope=area&id=${chef.id}`));
      const team = await objectives(d, q(`&scope=team&id=${supB.id}`));
      const rows = new Map(team.members.map((m) => [m.id, m]));
      // v3: the BL and the visit of D1. v4: D1 (S6) and D2 (S5, visit).
      expect([rows.get(v3.id)!.daysWorked, rows.get(v3.id)!.daysLost]).toEqual(['1', '7']);
      expect([rows.get(v4.id)!.daysWorked, rows.get(v4.id)!.daysLost]).toEqual(['2', '6']);
      const a = await objectives(d, q(`&scope=team&id=${supA.id}`));
      const row = (id: string) => a.members.find((m) => m.id === id)!;
      expect([row(v1.id).daysWorked, row(v1.id).daysLost]).toEqual(['2', '6']);
      // The pré-vendeur made a visit and no BL: that is a day worked.
      expect([row(pv.id).daysWorked, row(pv.id).daysLost]).toEqual(['1', '7']);
      expect(dto.totals.memberDays).toBe('7');
    });

    it('does not count a visit corrected by another, nor a day off the calendar', async () => {
      // A BL on Friday the 5th (off): it is in the réalisation, not a day worked.
      const friday = await sell('2027-02-05', v2.id, c3.id, [[p1, carton, '1']]);
      try {
        const dto = await objectives(supA, q());
        const v2row = dto.members.find((m) => m.id === v2.id)!;
        expect(v2row.caisses.realisation).toBe('2.000');
        expect(v2row.daysWorked).toBe('1');
      } finally {
        await ownerTamper`UPDATE sales SET status = 'CANCELLED', "cancelledAt" = now() WHERE id = ${friday.sale.id}::uuid`;
      }
    });

    it('does not lose a day for today being a holiday: today is neither elapsed nor left', async () => {
      const added = (
        await as(d)
          .post('/settings/holidays', { date: TODAY, name: 'Fête du jour' }, null)
          .expect(201)
      ).body as { id: string };
      try {
        const dto = await objectives(d, q());
        expect(dto.calendar).toMatchObject({ workingDays: 23, elapsed: 8, left: 15 });
      } finally {
        await as(d).del(`/settings/holidays/${added.id}`).expect(204);
      }
    });
  });

  // ------------------------------------------------------------------ additivity

  describe('additivity of the new dimensions', () => {
    it('adds up to the total, "Sans ..." included, for every new measure on every new dimension', async () => {
      const engine = t.app.get(StatsQueryService);
      clock.set(TODAY);
      const measures = [
        'caisses',
        'caisseUnknownLines',
        'caTtc',
        'nbBl',
        'skuLines',
        'weightT',
        'visitsDone',
        'visitsSuccess',
        'visitsPlanned',
        'plannedVisited',
        'daysWorked',
      ] as const;
      let checked = 0;
      for (const dimension of [
        'member',
        'supervisor',
        'areaManager',
        'supervisorPost',
        'areaPost',
        'zone',
        'route',
        'canal',
      ] as const) {
        const result = await tenantContext.run({ tenantId: d.tenantId }, () =>
          engine.run({
            range: { from: `${PERIOD}-01`, to: `${PERIOD}-28` },
            measures,
            sets: [[], [dimension]],
            filters: {},
            reach: { warehouseIds: null, defaultWarehouseId: null },
            finance: true,
          }),
        );
        const total = result.sets[0]![0]!.cells;
        for (const measure of measures) {
          const whole = total.find((c) => c.measure === measure)!.value;
          const sum = result.sets[1]!.reduce(
            (n, r) => n + Number(r.cells.find((c) => c.measure === measure)!.value ?? 0),
            0,
          );
          const label = `${measure} by ${dimension}`;
          // Member-days are distinct (member, day): exact on the member, never below the
          // total on a dimension a member can cross in a day (supervisor after a move, zone).
          if (measure === 'daysWorked' && dimension !== 'member') {
            expect([label, sum >= Number(whole)]).toEqual([label, true]);
          } else {
            expect([label, sum.toFixed(6)]).toEqual([label, Number(whole).toFixed(6)]);
          }
          checked += 1;
        }
        // Someone is always in "Sans ...": a sale off any route, a client with no zone...
        expect(result.sets[1]!.length).toBeGreaterThan(0);
      }
      expect(checked).toBe(88);
    });

    it('puts a sale off the plan under "Sans route", and a client without a zone under "Sans zone"', async () => {
      const engine = t.app.get(StatsQueryService);
      const run = (dimension: 'route' | 'zone' | 'supervisor') =>
        tenantContext.run({ tenantId: d.tenantId }, () =>
          engine.run({
            range: { from: `${PERIOD}-01`, to: `${PERIOD}-28` },
            measures: ['caTtc'],
            sets: [[dimension]],
            filters: {},
            reach: { warehouseIds: null, defaultWarehouseId: null },
            finance: false,
          }),
        );
      const byRoute = new Map(
        (await run('route')).sets[0]!.map((r) => [r.keys[0], r.cells[0]!.value]),
      );
      // S3 (v2, c3 is on no route of his truck) is the only sale with no route.
      expect(byRoute.get(null)).toBe('2856.00');
      expect(byRoute.get(route1.id)).toBe('7140.00');
      expect(byRoute.get(route3.id)).toBe('8568.00');
      expect(byRoute.get(route4.id)).toBe('4046.00');
      const byZone = new Map(
        (await run('zone')).sets[0]!.map((r) => [r.keys[0], r.cells[0]!.value]),
      );
      // c1 is in the zone: S1 and S4 less the avoir.
      expect(byZone.get(zoneId)).toBe('7140.00');
    });
  });

  // ------------------------------------------------------------------ scope

  describe('scope', () => {
    const status = async (who: { auth: { accessToken: string } }, query: string) => {
      const res = await as(who).get(`/stats/objectives?${query}`);
      return { status: res.status, code: errorOf(res).code };
    };

    it('refuses another team to a supervisor, the company too', async () => {
      expect(await status(supA, q(`&scope=team&id=${supB.id}`))).toEqual({
        status: 403,
        code: ErrorCode.FORBIDDEN,
      });
      expect((await status(supA, q('&scope=company'))).status).toBe(403);
      expect((await status(supA, q(`&scope=member&id=${v3.id}`))).status).toBe(403);
      expect((await status(supA, q(`&scope=area&id=${chef.id}`))).status).toBe(403);
      expect((await status(supA, q(`&scope=member&id=${v1.id}`))).status).toBe(200);
    });

    it('gives a chef de zone his area only, a seller himself only', async () => {
      expect((await status(chef, q(`&scope=team&id=${supB.id}`))).status).toBe(200);
      expect((await status(chef, q('&scope=company'))).status).toBe(403);
      expect((await status(v1, q(`&scope=member&id=${v2.id}`))).status).toBe(403);
      expect((await status(v1, q(`&scope=team&id=${supA.id}`))).status).toBe(403);
      expect((await status(pv, q())).status).toBe(200);
      expect((await status(livreur, q())).status).toBe(403);
    });

    it('asks for an id, and for a leader of the right role', async () => {
      expect((await status(d, q('&scope=team'))).status).toBe(400);
      expect((await status(d, q(`&scope=team&id=${v1.id}`))).status).toBe(400);
      expect((await status(d, q(`&scope=area&id=${supA.id}`))).status).toBe(400);
    });

    it('keeps companies apart', async () => {
      const res = await as(other).get(`/stats/objectives?${q(`&scope=member&id=${v1.id}`)}`);
      expect(res.status).toBe(404);
      const empty = await objectives(other, q());
      expect(empty.totals.da.realisation).toBe('0.00');
      expect(empty.totals.caisses.realisation).toBe('0.000');
      expect(empty.members).toEqual([]);
    });

    it('is refused without the statistics module', async () => {
      const res = await as(essentiel).get(`/stats/objectives?${q()}`);
      expect(res.status).toBe(403);
    });

    it('shows the figures but no objectif when the incentives module is off', async () => {
      const dto = await objectives(noIncentives, q());
      expect(dto.targetsAvailable).toBe(false);
      expect(dto.totals.caisses.objectif).toBeNull();
      expect(dto.totals.caisses.percent).toBeNull();
      expect(dto.totals.da.remainingPerDay).toBeNull();
      expect(dto.totals.caisses.realisation).toBe('0.000');
    });

    it('validates the period', async () => {
      expect((await status(d, 'period=2027-13')).status).toBe(400);
    });
  });

  // ------------------------------------------------------------------ a seller who changes team

  describe('a seller moved to another supervisor (March 2027)', () => {
    const MARCH = '2027-03';
    const MAR_TODAY = '2027-03-10';
    const qm = (extra = '') => `period=${MARCH}${extra}`;

    it('keeps his old sales on the old team, and reads today for a sale from before the freeze', async () => {
      const vm = await member(d, 'SELLER', supA.id);
      const frozen = await sell('2027-03-02', vm.id, c3.id, [[p1, carton, '1']]);
      const old = await sell('2027-03-03', vm.id, c3.id, [[p1, carton, '1']]);
      // A sale from before phase 40e: nothing frozen, so today's hierarchy decides.
      await ownerTamper`UPDATE sales SET "teamFrozenAt" = NULL, "supervisorId" = NULL,
        "areaManagerId" = NULL WHERE id = ${old.sale.id}::uuid`;
      void frozen;
      const teamA = async () => (await objectives(supA, qm(), MAR_TODAY)).totals.da.realisation;
      const teamB = async () => (await objectives(supB, qm(), MAR_TODAY)).totals.da.realisation;
      expect([await teamA(), await teamB()]).toEqual(['5712.00', '0.00']);

      // The seller moves to supervisor B.
      await asTenant(d.tenantId, () =>
        t.prisma.db.user.update({ where: { id: vm.id }, data: { managerId: supB.id } }),
      );
      await sell('2027-03-04', vm.id, c3.id, [[p1, carton, '1']]);
      // The frozen sale stays with A; the old one follows him to B; the new one is B's.
      expect([await teamA(), await teamB()]).toEqual(['2856.00', '5712.00']);
      // His own row follows nobody: three sales, wherever they were counted.
      const own = await objectives(d, qm(`&scope=member&id=${vm.id}`), MAR_TODAY);
      expect(own.totals.da.realisation).toBe('8568.00');
      // Team A still lists him (he has a sale there), team B lists him too.
      const a = await objectives(supA, qm(), MAR_TODAY);
      const b = await objectives(supB, qm(), MAR_TODAY);
      expect(a.members.find((m) => m.id === vm.id)!.da.realisation).toBe('2856.00');
      expect(b.members.find((m) => m.id === vm.id)!.da.realisation).toBe('5712.00');
      // The company counts each sale once.
      const company = await objectives(d, qm(), MAR_TODAY);
      expect(company.totals.da.realisation).toBe('8568.00');
    });
  });

  // ------------------------------------------------------------------ the team frozen on a visit
  describe('the company objectif (phase 40f)', () => {
    it('is the typed company line when there is one, else the sum of the tops as before', async () => {
      const read = async () => (await objectives(d, q())).totals.caisses.objectif;
      const summed = await read();
      expect(summed).toBe('112.000');
      const type = (value: string | null, scope: object | null = null) =>
        as(d)
          .put(`/targets?period=${PERIOD}`, {
            cells: [{ company: true, metric: 'CAISSES', scope, value }],
          })
          .expect(200);
      const areaBefore = (await objectives(chef, q())).totals.caisses.objectif;
      await type('500');
      await type('50', { productId: p1 });
      const all = await objectives(d, q());
      expect(all.totals.caisses).toMatchObject({ objectif: '500.000', percent: '1.5' });
      expect(all.products.find((p) => p.id === p1)!.caisses.objectif).toBe('50.000');
      expect(all.totals.da.objectif).toBe('60000.00');
      // Nobody else's objectif moves.
      expect((await objectives(chef, q())).totals.caisses.objectif).toBe(areaBefore);
      expect(all.members.find((m) => m.id === chef.id)!.caisses.objectif).toBe(areaBefore);
      await type(null);
      await type(null, { productId: p1 });
      expect(await read()).toBe(summed);
    });
  });

  describe('Nb BL against its objectif (phase 40f)', () => {
    it('gives objectif, %, reste par jour and prévision on a fixed day, and null without a target', async () => {
      const before = (await objectives(d, q())).totals.factures;
      expect(before).toMatchObject({ objectif: null, percent: null, realisation: '6' });
      const type = (v1Value: string | null, companyValue: string | null) =>
        as(d)
          .put(`/targets?period=${PERIOD}`, {
            cells: [
              { userId: v1.id, metric: 'NB_BL', value: v1Value },
              { company: true, metric: 'NB_BL', value: companyValue },
            ],
          })
          .expect(200);
      await type('10', '60');
      // v1: 2 BL in 2 days worked; 8 working days elapsed, 16 left.
      const own = await objectives(v1, q());
      expect(own.totals.factures).toEqual({
        objectif: '10',
        realisation: own.totals.nbBl,
        percent: '20.0',
        perDay: '1.00',
        remainingPerDay: '0.50',
        landing: '6',
        landingPercent: '60.0',
        estimated: false,
        // Phase 41a: v1 drives a truck, so the target typed on his line is the truck's; he
        // drove it all month, so the truck's achievement is his.
        on: {
          kind: 'VEHICLE',
          id: expect.any(String) as string,
          label: expect.stringMatching(/^Camion /) as string,
          realisation: own.totals.nbBl,
          percent: '20.0',
          landing: '6',
          landingPercent: '60.0',
        },
      });
      const a = await objectives(supA, q());
      expect(rowOf(a, v1.id).factures).toEqual(own.totals.factures);
      // No team target: the sum of the members, like caisses.
      expect(a.totals.factures).toMatchObject({ objectif: '10', realisation: '3' });
      const all = await objectives(d, q());
      expect(all.totals.factures).toMatchObject({
        objectif: '60',
        realisation: '6',
        percent: '10.0',
        remainingPerDay: '3.38',
        landing: '18',
        landingPercent: '30.0',
      });
      await type(null, null);
    });
  });

  describe('visits freeze the team (phase 40f, August 2027)', () => {
    // August 2027: Tuesday 3, Wednesday 4, Thursday 5; the Fridays are off.
    const qa = (extra = '') => `period=2027-08${extra}`;
    const AUG_TODAY = '2027-08-12';
    const move = (id: string, managerId: string) =>
      asTenant(d.tenantId, () => t.prisma.db.user.update({ where: { id }, data: { managerId } }));
    const teamOfVisit = (id: string) =>
      asTenant(d.tenantId, () =>
        t.prisma.db.visit.findUniqueOrThrow({
          where: { id },
          select: { supervisorId: true, areaManagerId: true, teamFrozenAt: true },
        }),
      );
    const unfreeze = (id: string) => tamper(t)`UPDATE visits SET "teamFrozenAt" = NULL,
      "supervisorId" = NULL, "areaManagerId" = NULL WHERE id = ${id}::uuid`;
    /** A team's visits done, productive, days worked, and whether they are estimated. */
    const team = async (who: Member) => {
      const { totals } = await objectives(who, qa(), AUG_TODAY);
      return [
        totals.visitsDone,
        totals.visitsProductive,
        totals.daysWorked,
        totals.visitsEstimated,
      ];
    };

    it('keeps the old visits of a moved member on the old team; an old visit reads today and is estimated; a correction keeps the team', async () => {
      const vm = await member(d, 'SELLER', supA.id);
      clock.set('2027-08-03');
      const kept = (await visit('2027-08-03', vm.id, c1.id, 'NO_SALE')).body as VisitDto;
      const old = (await visit('2027-08-04', vm.id, c1.id, 'NO_SALE')).body as VisitDto;
      expect(await teamOfVisit(kept.id)).toEqual({
        supervisorId: supA.id,
        areaManagerId: chef.id,
        teamFrozenAt: expect.any(Date) as Date,
      });
      expect(await team(supA)).toEqual(['2', '0', '2', false]);

      await unfreeze(old.id);
      expect(await team(supA)).toEqual(['2', '0', '2', true]);
      await move(vm.id, supB.id);
      await visit('2027-08-05', vm.id, c1.id, 'NO_SALE');
      // The frozen one stays with A; the old one follows him to B, marked; the new one is B's.
      expect(await team(supA)).toEqual(['1', '0', '1', false]);
      expect(await team(supB)).toEqual(['2', '0', '2', true]);

      // Corrections made after the move: the frozen one stays with A, the old one stays old.
      const fixKept = (
        await visit('2027-08-03', vm.id, c1.id, 'NO_SALE', { correctsVisitId: kept.id })
      ).body as VisitDto;
      const fixOld = (
        await visit('2027-08-04', vm.id, c1.id, 'NO_SALE', { correctsVisitId: old.id })
      ).body as VisitDto;
      expect(await teamOfVisit(fixKept.id)).toEqual(await teamOfVisit(kept.id));
      expect(await teamOfVisit(fixOld.id)).toEqual({
        supervisorId: null,
        areaManagerId: null,
        teamFrozenAt: null,
      });
      expect(await team(supA)).toEqual(['1', '0', '1', false]);
      expect(await team(supB)).toEqual(['2', '0', '2', true]);

      // His own figures and the company total read no hierarchy: nothing estimated there.
      const own = await objectives(d, qa(`&scope=member&id=${vm.id}`), AUG_TODAY);
      expect([own.totals.visitsDone, own.totals.visitsEstimated]).toEqual(['3', false]);
      const company = await objectives(d, qa(), AUG_TODAY);
      expect([company.totals.visitsDone, company.totals.visitsEstimated]).toEqual(['3', false]);
      expect(company.members.find((m) => m.id === chef.id)).toMatchObject({
        visitsDone: '3',
        visitsEstimated: true,
      });

      // Additive on the team dimensions, with frozen and old visits mixed.
      const engine = t.app.get(StatsQueryService);
      const run = await tenantContext.run({ tenantId: d.tenantId }, () =>
        engine.run({
          range: { from: '2027-08-01', to: '2027-08-31' },
          measures: ['visitsDone', 'visitsSuccess', 'visitsNoSale', 'visitsPlanned'],
          sets: [[], ['supervisor'], ['areaManager']],
          filters: {},
          reach: { warehouseIds: null, defaultWarehouseId: null },
          finance: false,
        }),
      );
      for (const set of run.sets.slice(1)) {
        run.sets[0]![0]!.cells.forEach((whole, i) => {
          const sum = set.reduce((n, r) => n + Number(r.cells[i]!.value), 0);
          expect([whole.measure, sum]).toEqual([whole.measure, Number(whole.value)]);
        });
      }
      const noSale = (id: string) =>
        run.sets[1]!.find((r) => r.keys[0] === id)!.cells.find((c) => c.measure === 'visitsNoSale');
      expect(noSale(supA.id)).toMatchObject({ value: '1', estimated: false });
      expect(noSale(supB.id)).toMatchObject({ value: '2', estimated: true });
    });
  });

  // ------------------------------------------------------------------ a pré-vendeur's own route

  describe('a pré-vendeur with his own route (April 2027)', () => {
    // April 2027: Tuesdays 6 and 13, Wednesdays 7 and 14 up to Thursday the 15th.
    const APRIL = '2027-04';
    const APR_TODAY = '2027-04-15';
    const qa = (extra = '') => `period=${APRIL}${extra}`;

    it('counts the stops of his seller route as his planned visits, in his team too', async () => {
      const supC = await member(d, 'SUPERVISOR');
      const vx = await member(d, 'SELLER', supC.id);
      const px = await member(d, 'PREVENDEUR', supC.id);
      const ca = await client('Avril A');
      const cb = await client('Avril B');
      const cp = await client('Avril pré-vente');
      const tx = await truck(vx.id);
      // The vendeur: his truck route, 2 clients on Tuesday and Wednesday, 4 days: 8 stops.
      await route({ vehicleId: tx.id }, [ca.id, cb.id], seg1);
      // The pré-vendeur: his own seller route (no truck), 1 client on Tuesday: 2 stops.
      const own = (
        await as(d)
          .post(
            '/routes',
            { name: `Route ${++seq}`, weekdays: [2], segmentId: seg2, sellerId: px.id },
            null,
          )
          .expect(201)
      ).body as RouteDto;
      await as(d)
        .put(`/routes/${own.id}/stops`, { clientIds: [cp.id] })
        .expect(200);
      await visit('2027-04-06', vx.id, ca.id, 'NO_SALE');
      await visit('2027-04-06', vx.id, cb.id, 'NO_SALE');
      await visit('2027-04-07', vx.id, ca.id, 'NO_SALE');
      await visit('2027-04-06', px.id, cp.id, 'NO_SALE');
      await visit('2027-04-13', px.id, cp.id, 'NO_SALE');

      const mine = await objectives(px, qa(), APR_TODAY);
      expect(mine.totals).toMatchObject({
        visitsPlanned: '2',
        visitsDone: '2',
        coverage: '100.0',
      });
      const team = await objectives(supC, qa(), APR_TODAY);
      expect(team.members.find((m) => m.id === vx.id)).toMatchObject({
        visitsPlanned: '8',
        visitsDone: '3',
        coverage: '37.5',
      });
      expect(team.members.find((m) => m.id === px.id)).toMatchObject({
        visitsPlanned: '2',
        coverage: '100.0',
      });
      // 5 done of 10 planned.
      expect(team.totals).toMatchObject({
        visitsPlanned: '10',
        visitsDone: '5',
        coverage: '50.0',
      });
      // By truck, his stops are under "Sans camion"; the groups add up to the total.
      const engine = t.app.get(StatsQueryService);
      clock.set(APR_TODAY);
      const byTruck = await tenantContext.run({ tenantId: d.tenantId }, () =>
        engine.run({
          range: { from: `${APRIL}-01`, to: `${APRIL}-30` },
          measures: ['visitsPlanned'],
          sets: [[], ['vehicle']],
          filters: { supervisorIds: [supC.id] },
          reach: { warehouseIds: null, defaultWarehouseId: null },
          finance: false,
        }),
      );
      const groups = new Map(byTruck.sets[1]!.map((r) => [r.keys[0], r.cells[0]!.value]));
      expect(byTruck.sets[0]![0]!.cells[0]!.value).toBe('10');
      expect(groups.get(tx.id)).toBe('8');
      expect(groups.get(null)).toBe('2');
    });
  });

  // ------------------------------------------------------------------ pré-vente days worked

  describe('days worked of a pré-vendeur whose commandes are delivered later (May 2027)', () => {
    // May 2027: Saturday 1, Sunday 2, Monday 3, Tuesday 4; today Thursday the 6th, 5 elapsed.
    const MAY = '2027-05';
    const MAY_TODAY = '2027-05-06';
    const qmay = (extra = '') => `period=${MAY}${extra}`;
    const at = (day: string) => new Date(`${day}T09:00:00.000Z`);

    it('counts the BL of a commande on the day it was taken, a van sale on its validation day', async () => {
      const supD = await member(d, 'SUPERVISOR');
      const px = await member(d, 'PREVENDEUR', supD.id);
      const vx = await member(d, 'SELLER', supD.id);
      const deliveredOn = ['2027-05-03', '2027-05-04'];
      for (const day of deliveredOn) {
        clock.set('2027-05-02');
        const cx = await client(`Commande ${day}`);
        const order = (
          await as(px)
            .post('/orders', {
              clientId: cx.id,
              lines: [{ productId: p1, unitId: carton, qty: '1' }],
            })
            .expect(201)
        ).body as { id: string };
        const confirmed = (await as(px).post(`/orders/${order.id}/confirm`, {}).expect(200))
          .body as { lines: { id: string }[] };
        clock.set(day);
        await as(d)
          .post(`/orders/${order.id}/deliver`, {
            lines: [{ orderLineId: confirmed.lines[0]!.id, qty: '1' }],
          })
          .expect(200);
        // The commande was taken on Sunday; its BL is validated on the day it is delivered.
        await tamper(t)`UPDATE orders SET "createdAt" = ${at('2027-05-02')},
          "confirmedAt" = ${at('2027-05-02')} WHERE id = ${order.id}::uuid`;
        await ownerTamper`UPDATE sales SET "validatedAt" = ${at(day)}
          WHERE id = (SELECT "saleId" FROM orders WHERE id = ${order.id}::uuid)`;
      }
      // A van seller's own BL on Monday.
      await sell('2027-05-03', vx.id, c3.id, [[p1, carton, '1']]);

      const team = await objectives(supD, qmay(), MAY_TODAY);
      const row = (id: string) => team.members.find((m) => m.id === id)!;
      expect(team.calendar).toMatchObject({ elapsed: 5 });
      // Both BL are his (the counted seller of a commande) and both count on Sunday.
      expect(row(px.id).nbBl).toBe('2');
      expect([row(px.id).daysWorked, row(px.id).daysLost]).toEqual(['1', '4']);
      expect([row(vx.id).daysWorked, row(vx.id).daysLost]).toEqual(['1', '4']);
    });
  });

  // ------------------------------------------------------------------ days of a moved member

  describe('days of a member who moved team in the month (June 2027)', () => {
    // June 2027: Tuesday 1; Fridays 4 and 11 off. Today Thursday 17: 14 days elapsed.
    const JUNE = '2027-06';
    const JUNE_TODAY = '2027-06-17';
    const qj = (extra = '') => `period=${JUNE}${extra}`;

    it('in team B divides by his team B days; his lost days stay about the person', async () => {
      const vm = await member(d, 'SELLER', supA.id);
      for (const day of ['2027-06-01', '2027-06-02', '2027-06-03']) {
        await sell(day, vm.id, c3.id, [[p1, carton, '1']]);
      }
      await asTenant(d.tenantId, () =>
        t.prisma.db.user.update({ where: { id: vm.id }, data: { managerId: supB.id } }),
      );
      for (const day of ['2027-06-15', '2027-06-16']) {
        await sell(day, vm.id, c3.id, [[p1, carton, '1']]);
      }
      const b = await objectives(supB, qj(), JUNE_TODAY);
      expect(b.calendar).toMatchObject({ elapsed: 14 });
      const row = b.members.find((m) => m.id === vm.id)!;
      // His sales of the month in team B are those made there (frozen team), and so are
      // his days worked in that row: the 15th and the 16th (owner decision, 40e).
      expect(row.nbBl).toBe('2');
      expect(row.daysWorked).toBe('2');
      // Moyenne par jour: his team B réalisation over his team B days.
      expect(row.caisses.perDay).toBe(money(row.caisses.realisation).div(2).toFixed(3));
      expect(row.da.perDay).toBe(money(row.da.realisation).div(2).toFixed(2));
      // Jours perdus stay about the person: 5 worked of 14 elapsed, 9 lost (not 12).
      expect(row.daysLost).toBe('9');
      // The member alone keeps all his days.
      const own = await objectives(d, qj(`&scope=member&id=${vm.id}`), JUNE_TODAY);
      expect([own.totals.daysWorked, own.totals.daysLost]).toEqual(['5', '9']);
      expect(own.totals.caisses.perDay).toBe(
        money(own.totals.caisses.realisation).div(5).toFixed(3),
      );
    });
  });

  // ------------------------------------------------------------------ forecast with sales today

  describe('the forecast on a day with sales today (July 2027)', () => {
    // July 2027: Thursday 1; Friday 2 off. Today Thursday 8: 6 elapsed (1, 3 to 7), 20 left.
    const JULY = '2027-07';
    const JULY_TODAY = '2027-07-08';
    const mineDto = (id: string) =>
      objectives(d, `period=${JULY}&scope=member&id=${id}`, JULY_TODAY);
    const mine = async (id: string) => (await mineDto(id)).totals;
    let vj: Member;
    let vk: Member;

    beforeAll(async () => {
      vj = await member(d, 'SELLER');
      vk = await member(d, 'SELLER');
      await as(d)
        .put(`/targets?period=${JULY}`, {
          cells: [
            { userId: vj.id, metric: 'CAISSES', scope: null, value: '10' },
            { userId: vj.id, metric: 'CA_TTC', scope: null, value: '50000' },
          ],
        })
        .expect(200);
      // vj: 2 caisses on the 1st, 1 today. vk: 5 caisses today, nothing before.
      await sell('2027-07-01', vj.id, c3.id, [[p1, carton, '2']]);
      await sell(JULY_TODAY, vj.id, c3.id, [[p1, carton, '1']]);
      await sell(JULY_TODAY, vk.id, c3.id, [[p1, carton, '5']]);
      clock.reset();
    }, 60_000);

    it('extrapolates the réalisation up to yesterday, and is never below what is sold', async () => {
      const j = await mine(vj.id);
      expect(j.caisses).toMatchObject({
        realisation: '3.000',
        // R = 2 (up to yesterday): 2 + 2 / 6 x 20 = 8.667, not 3 + 3 / 6 x 20 = 13.
        landing: '8.667',
        landingPercent: '86.7',
      });
      expect(j.da).toMatchObject({
        realisation: '8568.00',
        // 5 712 + 5 712 / 6 x 20 = 24 752.
        landing: '24752.00',
        landingPercent: '49.5',
      });
      // A product row follows the same rule: all of vj's caisses are P1.
      const p1row = (await mineDto(vj.id)).products.find((p) => p.id === p1)!;
      expect(p1row.caisses).toMatchObject({ realisation: '3.000', landing: '8.667' });
      const k = await mine(vk.id);
      // R = 0: the forecast is what is already sold, 5 caisses.
      expect(k.caisses).toMatchObject({ realisation: '5.000', landing: '5.000' });
      expect(k.da).toMatchObject({ realisation: '14280.00', landing: '14280.00' });
    });
  });
});
