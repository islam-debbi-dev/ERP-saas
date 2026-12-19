import {
  type ClientDto,
  type KpiCardDto,
  KPI_MEASURES,
  money,
  type OrderDto,
  type StatsOverviewDto,
  type StatsTimelineDto,
  type StatsVisitsDto,
} from '@erp/shared';
import { communesOf, findCommune } from '@erp/shared/communes';
import {
  cardOf,
  createKit,
  type Kit,
  type Line,
  type Member,
  valuesOf,
  type Who,
} from './kpi-qa-kit';
import { ownerTamper } from './owner-fixture';

const PERIOD = '2027-02';
const TODAY = '2027-02-10';
const MSILA = findCommune("M'Sila", 28)[0]!.commune;
const BOUSAADA = communesOf(68)[0]!;
const BLIDA = findCommune('Blida', 9)[0]!.commune;

/**
 * Independent QA of phase 40f, on the fixed seed of the phase prompt: 2 wilayas (28 and 68),
 * 2 areas and 3 city zones, a chef de zone, 2 supervisors under him, 4 sellers, 2 pré-vendeurs,
 * 2 livreurs, routes with a canal, one changed day, sales, a commande delivered, an avoir, a
 * cancelled sale, visits and targets. A third supervisor and a lone seller are outside the area.
 */
describe('QA 40f: one figure on every screen', () => {
  let k: Kit;
  let chef: Member;
  let supA: Member;
  let supB: Member;
  let supC: Member;
  let sellers: Member[];
  let pre: Member[];
  let loner: Member;
  let outside: Member;

  beforeAll(async () => {
    k = await createKit('QA 40f figures', 71);
    const { d, as, carton, piece } = k;
    chef = await k.member('AREA_MANAGER');
    supA = await k.member('SUPERVISOR', chef.id);
    supB = await k.member('SUPERVISOR', chef.id);
    supC = await k.member('SUPERVISOR');
    const [v1, v2, v3, v4] = (sellers = [
      await k.member('SELLER', supA.id),
      await k.member('SELLER', supA.id),
      await k.member('SELLER', supB.id),
      await k.member('SELLER', supB.id),
    ]) as [Member, Member, Member, Member];
    pre = [await k.member('PREVENDEUR', supA.id), await k.member('PREVENDEUR', supB.id)];
    await k.member('LIVREUR', supA.id);
    await k.member('LIVREUR', supB.id);
    loner = await k.member('SELLER');
    outside = await k.member('SELLER', supC.id);

    const family = async (name: string) =>
      ((await as(d).post('/categories', { name }, null).expect(201)).body as { id: string }).id;
    const p1 = await k.product('Jus', await family('Jus'));
    const p2 = await k.product('Eau', await family('Eau'));
    const p3 = await k.product('Sans famille');
    const canal = async (code: string, name: string) =>
      (
        (await as(d).post('/client-segments', { code, name }, null).expect(201)).body as {
          id: string;
        }
      ).id;
    const detail = await canal('QD', 'Détail QA');
    const horeca = await canal('QH', 'Horeca QA');

    const town = (c: { code: number }) => ({ communeCode: c.code });
    const clients: ClientDto[] = [];
    for (const [i, where] of [
      town(MSILA),
      town(MSILA),
      town(BOUSAADA),
      town(BOUSAADA),
      {},
      town(MSILA),
    ].entries()) {
      clients.push(await k.client(`Client ${i}`, { ...where, segmentId: i % 2 ? detail : horeca }));
    }
    const [c0, c1, c2, c3, c4, c5] = clients as [
      ClientDto,
      ClientDto,
      ClientDto,
      ClientDto,
      ClientDto,
      ClientDto,
    ];
    for (const [name, kind, who, codes] of [
      ['Area 28', 'AREA', chef, [MSILA.code]],
      ['Area 68', 'AREA', chef, [BOUSAADA.code]],
      ['City A', 'CITY', supA, [MSILA.code]],
      ['City B', 'CITY', supB, [BOUSAADA.code]],
      ['City C', 'CITY', supC, [BLIDA.code]],
    ] as const) {
      await as(d)
        .post(
          '/field-zones',
          { name, kind, responsibleUserId: who.id, communeCodes: codes, wilayaCodes: [] },
          null,
        )
        .expect(201);
    }
    const t1 = await k.truck(v1);
    const t3 = await k.truck(v3);
    const r1 = await k.route({ vehicleId: t1.id }, [c0.id, c1.id], { segmentId: detail });
    await k.route({ vehicleId: t3.id }, [c2.id, c3.id], { segmentId: horeca });
    await k.route({ sellerId: pre[0]!.id }, [c1.id, c4.id], { segmentId: horeca });
    // Tuesday the 2nd is changed for that day only.
    k.clock.set('2027-02-02');
    await as(d)
      .put(`/routes/${r1.id}/days/2027-02-02/overrides`, {
        overrides: [
          { clientId: c1.id, action: 'REMOVE' },
          { clientId: c5.id, action: 'ADD' },
        ],
      })
      .expect(200);

    const x = (id: string, n: string, unit = carton): Line => [id, unit, n];
    await k.sell('2027-01-05', v1, c0, [x(p1, '2')]);
    await k.sell('2027-01-06', v3, c2, [x(p2, '3')]);
    await k.sell('2027-01-28', v1, c0, [x(p1, '9')]);
    const s1 = await k.sell('2027-02-02', v1, c0, [x(p1, '3'), x(p2, '7', piece)]);
    await k.sell('2027-02-02', v2, c5, [x(p3, '1')]);
    await k.sell('2027-02-03', v3, c2, [x(p2, '2')]);
    await k.sell('2027-02-03', v3, c4, [x(p1, '1')]);
    await k.sell('2027-02-05', v4, c3, [x(p1, '5', piece)]);
    // Team A sells in team B's commune: it counts for team A.
    await k.sell('2027-02-06', v2, c3, [x(p2, '4')]);
    await k.sell('2027-02-06', loner, c1, [x(p1, '1')]);
    await k.sell('2027-02-07', outside, c1, [x(p1, '2')]);
    await k.sell('2027-02-07', null, c1, [x(p1, '1')]);
    await k.sell('2027-02-07', supA, c1, [x(p1, '1')]);
    await k.sell('2027-02-07', chef, c1, [x(p1, '1')]);
    await k.sell(TODAY, v1, c1, [x(p1, '2')]);
    const back = await k.sell('2027-02-08', v1, c1, [x(p1, '4')]);
    await k.giveBack(back, '1', '2027-02-09');
    const gone = await k.sell('2027-02-08', v3, c2, [x(p1, '6')]);
    await as(d).post(`/sales/${gone.id}/cancel`, { reason: 'annulée' }).expect(200);

    // A commande of the pré-vendeur, delivered the next day: its BL counts for him.
    k.clock.set('2027-02-08');
    const order = (
      await as(pre[0]!)
        .post('/orders', {
          clientId: c4.id,
          lines: [{ productId: p1, unitId: carton, qty: '2' }],
        })
        .expect(201)
    ).body as OrderDto;
    const confirmed = (await as(pre[0]!).post(`/orders/${order.id}/confirm`, {}).expect(200))
      .body as OrderDto;
    k.clock.set('2027-02-09');
    await as(d)
      .post(`/orders/${order.id}/deliver`, {
        lines: [{ orderLineId: confirmed.lines[0]!.id, qty: '2' }],
      })
      .expect(200);
    await ownerTamper`UPDATE sales SET "validatedAt" = ${new Date('2027-02-09T09:00:00.000Z')}
      WHERE id = (SELECT "saleId" FROM orders WHERE id = ${order.id}::uuid)`;

    k.clock.set(TODAY);
    await k.visit('2027-02-02', v1, c0, { outcome: 'SALE', saleId: s1.id, reason: undefined });
    await k.visit('2027-02-02', v1, c5);
    await k.visit('2027-02-03', v3, c2);
    await k.visit('2027-02-03', v4, c3);
    await k.visit('2027-02-09', pre[0]!, c4);
    await k.visit('2027-02-09', loner, c1);
    await k.visit('2027-02-09', outside, c1);

    const u = (m: Member) => ({ userId: m.id });
    const team = (m: Member) => ({ teamManagerId: m.id });
    await k
      .targets(d, PERIOD, [
        k.cell({ company: true }, 'CA_TTC', '300000'),
        k.cell({ company: true }, 'CAISSES', '90'),
        k.cell({ company: true }, 'NB_BL', '40'),
        k.cell(team(chef), 'CA_TTC', '200000'),
        k.cell(team(supA), 'CA_TTC', '90000'),
        k.cell(team(supA), 'CAISSES', '30', { productId: p1 }),
        k.cell(u(v1), 'CA_TTC', '50000'),
        k.cell(u(v1), 'NB_BL', '10'),
        k.cell(u(v3), 'CAISSES', '12'),
        k.cell(u(v3), 'CAISSES', '6', { productId: p2 }),
      ])
      .expect(200);
  }, 240_000);
  afterAll(() => k.t.close());
  afterEach(() => k.clock.reset());

  type Scope = [scope: string, id: string | null, filter: string | null];
  const scopes = (): Scope[] => [
    ['company', null, null],
    ['area', chef.id, 'areaManagerIds'],
    ...[supA, supB, supC].map((s): Scope => ['team', s.id, 'supervisorIds']),
    ...[...sellers, ...pre, loner, outside, supA, chef].map((m): Scope => [
      'member',
      m.id,
      'memberIds',
    ]),
  ];
  const of = ([scope, id]: Scope) => `&scope=${scope}${id ? `&id=${id}` : ''}`;

  const engine = async (filter: string) => {
    const range = `from=${PERIOD}-01&to=${PERIOD}-28`;
    const get = <T>(path: string) => k.read<T>(k.d, `/stats/distribution/${path}${filter}`, TODAY);
    const tiles = (await get<StatsOverviewDto>(`overview?${range}`)).tiles;
    const visits = (await get<StatsVisitsDto>(`visits?${range}`)).totals;
    const line = await get<StatsTimelineDto>(`timeline?${range}&measure=caisses&groupBy=month`);
    const tile = (m: string) => tiles.find((t) => t.measure === m)!.value;
    return {
      caTtc: tile('caTtc'),
      caisses: line.buckets[0]!.value,
      nbBl: tile('nbBl'),
      visitsDone: visits.find((v) => v.measure === 'visitsDone')!.value,
      activeClients: tile('activeClients'),
    };
  };
  const pageCards = async (who: Who, scope: Scope) => {
    const cards: KpiCardDto[] = [];
    const m = k.at(PERIOD, TODAY);
    for (const measure of KPI_MEASURES) cards.push((await m.kpi(who, measure, of(scope))).card);
    return cards;
  };

  it('the seed has the figures worked out by hand', async () => {
    const m = k.at(PERIOD, TODAY);
    // Team A, cartons: v1 3 + 2 + 4 - 1, v2 1 + 4, the pré-vendeur 2, supA himself 1 = 16,
    // and 7 pieces (7 x 119 = 833 DA, 7 / 24 = 0,292 caisse).
    expect(valuesOf((await m.team(supA)).strip)).toMatchObject({
      caTtc: money('2856').times(16).plus(833).toFixed(2),
      caisses: '16.292',
      nbBl: '7',
      visitsDone: '3',
      // c0, c1, c5, c3, c4.
      activeClients: '5',
    });
    // Team B: v3 2 + 1 cartons (the cancelled 6 do not count), v4 5 pieces.
    expect(valuesOf((await m.team(supB)).strip)).toMatchObject({
      caTtc: money('2856').times(3).plus(595).toFixed(2),
      nbBl: '3',
      visitsDone: '2',
      activeClients: '3',
    });
  });

  it('is equal on the KPI page, the objectives, the distribution, the home and the member page', async () => {
    const m = k.at(PERIOD, TODAY);
    for (const scope of scopes()) {
      const [kind, id, filter] = scope;
      const cards = await pageCards(k.d, scope);
      const { totals } = await m.objectives(k.d, of(scope));
      const want = {
        caTtc: totals.da.realisation,
        caisses: totals.caisses.realisation,
        nbBl: totals.nbBl,
        visitsDone: totals.visitsDone,
        activeClients: totals.activeClients,
      };
      const where = [kind, id];
      expect([where, valuesOf(cards)]).toEqual([where, want]);
      expect([where, await engine(filter ? `&${filter}=${id}` : '')]).toEqual([where, want]);
      for (const [measure, line] of [
        ['caTtc', totals.da],
        ['caisses', totals.caisses],
        ['nbBl', totals.factures],
      ] as const) {
        const { objectif, percent, landing, landingPercent } = cardOf(cards, measure);
        expect([where, measure, objectif, percent, landing, landingPercent]).toEqual([
          where,
          measure,
          line.objectif,
          line.percent,
          line.landing,
          line.landingPercent,
        ]);
      }
      const bare = (list: KpiCardDto[]) => list.map((c) => ({ ...c, link: null }));
      if (kind === 'member') {
        const page = await m.page(k.d, id!);
        expect([where, bare(page.cards)]).toEqual([where, bare(cards)]);
        expect([where, page.member.nbBl]).toEqual([where, want.nbBl]);
      }
    }
    const bare = (list: KpiCardDto[]) => list.map((c) => ({ ...c, link: null }));
    for (const [who, scope, home] of [
      [chef, 'area', await m.area(chef)],
      [supA, 'team', await m.team(supA)],
      [supB, 'team', await m.team(supB)],
      [supC, 'team', await m.team(supC)],
    ] as const) {
      expect(bare(home.strip)).toEqual(bare(await pageCards(who, [scope, who.id, null])));
    }
  }, 120_000);

  it('the days and the rows add up to the card, for every scope and measure', async () => {
    const m = k.at(PERIOD, TODAY);
    for (const scope of scopes()) {
      for (const measure of KPI_MEASURES) {
        const dto = await m.kpi(k.d, measure, of(scope));
        const where = `${scope[0]} ${scope[1]} ${measure}`;
        expect(dto.days).toHaveLength(28);
        const past = dto.days.filter((x) => x.value !== null);
        expect([where, past.at(-1)!.day]).toEqual([where, TODAY]);
        expect([where, past.at(-1)!.cumulative]).toEqual([where, dto.card.value]);
        if (measure !== 'activeClients') {
          const sum = past.reduce((n, x) => n.plus(x.value!), money(0));
          expect([where, 'days', sum.eq(dto.card.value)]).toEqual([where, 'days', true]);
        }
        for (const b of dto.breakdowns.filter((y) => y.available && y.additive)) {
          const sum = b.rows.reduce((n, r) => n.plus(r.value), money(b.others?.value ?? '0'));
          expect([where, b.dimension, sum.toString()]).toEqual([
            where,
            b.dimension,
            money(dto.card.value).toString(),
          ]);
        }
      }
    }
  }, 120_000);

  it('the rows of a home add up to its strip, and the areas to the company', async () => {
    const m = k.at(PERIOD, TODAY);
    for (const who of [supA, supB, supC]) {
      const home = await m.team(who);
      const bl = home.members.reduce((n, x) => n + Number(x.nbBl), 0);
      expect(String(bl)).toBe(cardOf(home.strip, 'nbBl').value);
    }
    const area = await m.area(chef);
    expect(String(area.ranking.reduce((n, x) => n + Number(x.nbBl), 0))).toBe(
      cardOf(area.strip, 'nbBl').value,
    );
    const ca = area.communes.reduce((n, c) => n.plus(c.current), money(0));
    expect(ca.toFixed(2)).toBe(cardOf(area.strip, 'caTtc').value);
    const all = await m.objectives(k.d);
    const sum = all.members.reduce((n, r) => n.plus(r.da.realisation), money(0));
    expect(sum.toFixed(2)).toBe(all.totals.da.realisation);
  });

  it('a commune filter shows the sale of team A made in the commune of team B', async () => {
    const m = k.at(PERIOD, TODAY);
    const at = async (who: Who, extra: string) =>
      (await m.kpi(who, 'caTtc', extra)).breakdowns
        .find((b) => b.dimension === 'clientCommune')!
        .rows.find((r) => r.key === String(BOUSAADA.code))?.value;
    expect(await at(supA, '')).toBe('11424.00');
    expect(await at(supB, '')).toBe('6307.00');
  });

  it('the dates of a sale at 23:30 and 00:30 in Algiers are the Algiers days', async () => {
    const sale = await k.sell('2027-04-05', loner, await k.client('Minuit'), [
      [await k.product('Minuit'), k.carton, '1'],
    ]);
    const stamp = (iso: string) =>
      ownerTamper`UPDATE sales SET "validatedAt" = ${new Date(iso)} WHERE id = ${sale.id}::uuid`;
    const day = async () =>
      (await k.at('2027-04', '2027-04-30').kpi(loner, 'caTtc')).days
        .filter((x) => x.value !== null && !money(x.value).isZero())
        .map((x) => x.day);
    await stamp('2027-04-05T22:30:00.000Z');
    expect(await day()).toEqual(['2027-04-05']);
    await stamp('2027-04-05T23:30:00.000Z');
    expect(await day()).toEqual(['2027-04-06']);
  });
});
