import {
  Activity,
  type AreaHomeDto,
  type ClientDto,
  ErrorCode,
  type HomeCommuneDto,
  money,
  type OrderDto,
  type OrderPage,
  type SalePage,
  type StatsOverviewDto,
  type StatsTimelineDto,
  type TeamHomeDto,
} from '@erp/shared';
import { communesOf, findCommune } from '@erp/shared/communes';
import { asTenant, type RegisteredTenant, registerTenant, tamper } from './helpers';
import {
  cardOf,
  createKit,
  errorOf,
  type Kit,
  type Line,
  type Member,
  type Who,
} from './kpi-qa-kit';

const town = (name: string, wilaya: number) => findCommune(name, wilaya)[0]!.commune;
const MSILA = town("M'Sila", 28);
const BATNA = town('Batna', 5);
const BLIDA = town('Blida', 9);
const SETIF = town('Sétif', 19);
const P = '2027-02';
const TODAY = '2027-02-10';

/** Independent QA of phase 40f: who reads what, the counters, the long lists, the map. */
describe('QA 40f: rights, counters, long lists and map', () => {
  let k: Kit;
  let other: RegisteredTenant;
  let chef: Member;
  let chef2: Member;
  let supA: Member;
  let supB: Member;
  let v1: Member;
  let v2: Member;
  let pv: Member;
  let livreur: Member;
  let storekeeper: Member;
  let manager: Member;
  let p1: string;
  let c1: ClientDto;
  const x = (n: string): Line => [p1, k.carton, n];
  const at = () => k.at(P, TODAY);

  beforeAll(async () => {
    k = await createKit('QA 40f droits', 73);
    other = await registerTenant(k.t, 'QA 40f voisin', { activity: Activity.DISTRIBUTEUR });
    chef = await k.member('AREA_MANAGER');
    chef2 = await k.member('AREA_MANAGER');
    supA = await k.member('SUPERVISOR', chef.id);
    supB = await k.member('SUPERVISOR', chef2.id);
    v1 = await k.member('SELLER', supA.id);
    v2 = await k.member('SELLER', supB.id);
    pv = await k.member('PREVENDEUR', supA.id);
    livreur = await k.member('LIVREUR', supA.id);
    storekeeper = await k.member('STOREKEEPER');
    manager = await k.member('MANAGER');
    p1 = await k.product('Jus');
    c1 = await k.client('Un', { communeCode: MSILA.code });
    await k.sell('2027-02-02', v1, c1, [x('1')]);
    await k.sell('2027-02-02', v2, c1, [x('2')]);
  }, 120_000);
  afterAll(() => k.t.close());
  afterEach(() => k.clock.reset());

  const status = async (who: Who, url: string) => {
    k.clock.set(TODAY);
    const res = await k.as(who).get(url);
    return res.status === 200 ? '200' : `${res.status} ${errorOf(res).code}`;
  };
  const urls = {
    home: () => `/stats/home?period=${P}`,
    kpi: (scope = '') => `/stats/kpi/caTtc?period=${P}${scope}`,
    member: (m: { id: string }) => `/stats/members/${m.id}?period=${P}`,
    routes: (m: { id: string }) => `/users/${m.id}/routes?from=2027-02-01&to=2027-02-10`,
  };
  const FORBIDDEN = `403 ${ErrorCode.FORBIDDEN}`;
  const MISSING = `404 ${ErrorCode.NOT_FOUND}`;
  const INVALID = `400 ${ErrorCode.VALIDATION_FAILED}`;

  // ------------------------------------------------------------------ rights

  it('every role on the four endpoints, about v1', async () => {
    const table: Record<string, string[]> = {};
    for (const [name, who] of Object.entries({
      owner: k.d,
      manager,
      chef,
      chef2,
      supA,
      supB,
      v1,
      v2,
      pv,
      livreur,
      storekeeper,
      other,
    })) {
      table[name] = [
        await status(who, urls.home()),
        await status(who, urls.kpi()),
        await status(who, urls.kpi(`&scope=member&id=${v1.id}`)),
        await status(who, urls.member(v1)),
        await status(who, urls.routes(v1)),
      ];
    }
    const no = FORBIDDEN;
    expect(table).toEqual({
      owner: [no, '200', '200', '200', '200'],
      manager: [no, '200', '200', '200', '200'],
      chef: ['200', '200', '200', '200', '200'],
      chef2: ['200', '200', no, no, no],
      supA: ['200', '200', '200', '200', '200'],
      supB: ['200', '200', no, no, no],
      v1: [no, '200', '200', '200', '200'],
      v2: [no, '200', no, no, no],
      pv: [no, '200', no, no, no],
      livreur: [no, no, no, no, no],
      storekeeper: [no, no, no, no, no],
      other: [no, '200', MISSING, MISSING, MISSING],
    });
    k.clock.reset();
    for (const url of [urls.home(), urls.kpi(), urls.member(v1), urls.routes(v1)]) {
      expect((await k.t.http().get(url)).status).toBe(401);
    }
  });

  it('a scope above or beside the caller is refused, and a lead of the wrong kind', async () => {
    const kpi = (who: Who, scope: string, id?: string) =>
      status(who, urls.kpi(`&scope=${scope}${id ? `&id=${id}` : ''}`));
    expect(await kpi(supA, 'company')).toBe(FORBIDDEN);
    expect(await kpi(supA, 'area', chef.id)).toBe(FORBIDDEN);
    expect(await kpi(supA, 'area')).toBe(INVALID);
    expect(await kpi(chef, 'area', chef2.id)).toBe(FORBIDDEN);
    expect(await kpi(chef, 'team', supB.id)).toBe(FORBIDDEN);
    expect(await kpi(v1, 'team', v1.id)).toBe(FORBIDDEN);
    expect(await kpi(k.d, 'team', v1.id)).toBe(INVALID);
    expect(await kpi(k.d, 'team')).toBe(INVALID);
    // A livreur of his team has no figure of his own, but is in his tree: never a 500.
    expect((await status(supA, urls.member(livreur))).slice(0, 1)).not.toBe('5');
  });

  it('a malformed id, period, measure or range is a 400', async () => {
    for (const url of [
      `/stats/members/abc?period=${P}`,
      `/stats/members/${v1.id}`,
      `/stats/members/${v1.id}?period=2027-2`,
      '/stats/kpi/caTtc?period=2027-13',
      '/stats/kpi/caTtc?period=0000-00',
      '/stats/kpi/caTtc',
      `/stats/kpi/CATTC?period=${P}`,
      `/stats/kpi/caTtc?period=${P}&scope=team&id=1`,
      `/stats/kpi/caTtc?period=${P}&scope=planet`,
      '/users/abc/routes?from=2027-02-01&to=2027-02-10',
      `/users/${v1.id}/routes?from=2027-02-10&to=2027-02-01`,
      `/users/${v1.id}/routes?from=2027-02-30&to=2027-03-01`,
      `/users/${v1.id}/routes?from=2000-01-01&to=2027-03-01`,
      `/users/${v1.id}/routes`,
    ]) {
      expect([url, await status(k.d, url)]).toEqual([url, INVALID]);
    }
    for (const period of ['2027-13', '', "2027-02' OR 1=1"]) {
      const url = `/stats/home?period=${encodeURIComponent(period)}`;
      expect([url, await status(supA, url)]).toEqual([url, INVALID]);
    }
  });

  it('a supervisor with no team and a chef with no supervisor get an empty home', async () => {
    const lonely = await k.member('SUPERVISOR');
    const alone = await k.member('AREA_MANAGER');
    const team = await at().team(lonely);
    expect([team.members, cardOf(team.strip, 'caTtc').value]).toEqual([[], '0.00']);
    expect(cardOf(team.strip, 'activeClients')).toMatchObject({ value: '0', percent: null });
    expect(team.counters.ordersToAssign!.count).toBe(0);
    const area = await at().area(alone);
    expect([area.ranking, area.communes]).toEqual([[], []]);
  });

  it('a deactivated member keeps his sales on the team, and nobody else reads him', async () => {
    const gone = await k.member('SELLER', supA.id);
    await k.sell('2027-02-03', gone, c1, [x('3')]);
    const before = cardOf((await at().team(supA)).strip, 'caTtc').value;
    await asTenant(k.d.tenantId, () =>
      k.t.prisma.db.user.update({ where: { id: gone.id }, data: { deletedAt: new Date() } }),
    );
    const home = await at().team(supA);
    expect(cardOf(home.strip, 'caTtc').value).toBe(before);
    const card = home.members.find((m) => m.id === gone.id)!;
    expect(card.nbBl).toBe('1');
    expect(card.link).toBe(`/equipe/${gone.id}?period=${P}`);
    expect(await status(supA, urls.member(gone))).toBe('200');
    expect(await status(supB, urls.member(gone))).toBe(FORBIDDEN);
    expect((await status(gone, urls.member(gone))).slice(0, 3)).not.toBe('200');
  });

  it('without a module: statistics, tournées, incentives, position check', async () => {
    const tenant = async (feature: string) => {
      const who = await registerTenant(k.t, `Sans ${feature}`, {
        activity: Activity.DISTRIBUTEUR,
      });
      await tamper(k.t)`UPDATE tenants SET "featureRevokes" = ARRAY[${feature}]
        WHERE id = ${who.tenantId}::uuid`;
      const boss = await k.member('AREA_MANAGER', undefined, who);
      const lead = await k.member('SUPERVISOR', boss.id, who);
      return { who, boss, lead, seller: await k.member('SELLER', lead.id, who) };
    };
    const OFF = `403 ${ErrorCode.FEATURE_NOT_IN_PLAN}`;
    const stats = await tenant('DISTRIBUTION_STATS');
    for (const url of [urls.home(), urls.kpi(), urls.member(stats.seller)]) {
      expect([url, await status(stats.lead, url)]).toEqual([url, OFF]);
    }
    expect(await status(stats.lead, urls.routes(stats.seller))).toBe('200');

    const tournees = await tenant('TOURNEES');
    expect(await status(tournees.lead, urls.routes(tournees.seller))).toBe(OFF);
    expect((await at().team(tournees.lead)).counters.ordersToAssign).toBeNull();

    const incentives = await tenant('INCENTIVES');
    const home = await at().team(incentives.lead);
    expect(home.targetsAvailable).toBe(false);
    expect(home.strip.every((c) => c.objectif === null && c.state === null)).toBe(true);

    const geo = await tenant('GEO_CHECK');
    expect((await at().area(geo.boss)).mapAvailable).toBe(false);
  }, 60_000);

  // ------------------------------------------------------------------ counters

  it('the two counters are the number of rows of the list behind, and follow the team', async () => {
    const counters = async (who: Who) =>
      (await k.read<TeamHomeDto>(who, urls.home(), TODAY)).counters;
    const rows = async (who: Who) => {
      const list = await k.read<OrderPage>(who, '/orders?toAssign=true&limit=100', TODAY);
      const clients = await k.read<{ total: number; items: unknown[] }>(
        who,
        '/clients/without-commune?limit=100',
        TODAY,
      );
      expect(clients.items).toHaveLength(clients.total);
      return [list.items.length, clients.items.length];
    };
    const take = async (by: Member, c: ClientDto) => {
      const order = (
        await k
          .as(by)
          .post('/orders', {
            clientId: c.id,
            lines: [{ productId: p1, unitId: k.carton, qty: '1' }],
          })
          .expect(201)
      ).body as OrderDto;
      await k.as(by).post(`/orders/${order.id}/confirm`, {}).expect(200);
    };
    const before = { a: await rows(supA), b: await rows(supB) };
    k.clock.reset();
    const pvB = await k.member('PREVENDEUR', supB.id);
    for (let i = 0; i < 3; i++) await take(pv, c1);
    await take(pvB, c1);
    for (let i = 0; i < 2; i++) await k.client(`Sans commune ${i}`, { assignedSellerId: v1.id });
    const check = async (who: Who, was: number[], more: number[]) => {
      const c = await counters(who);
      const now = [c.ordersToAssign!.count, c.clientsWithoutCommune!.count];
      expect(now).toEqual(was.map((n, i) => n + more[i]!));
      expect(await rows(who)).toEqual(now);
    };
    await check(supA, before.a, [3, 2]);
    await check(supB, before.b, [1, 0]);
    // Without the right to read clients: no counter, and the list is refused.
    await tamper(k.t)`UPDATE users SET "permissionRevokes" = ARRAY['CLIENTS_VIEW']
      WHERE id = ${supB.id}::uuid`;
    expect((await counters(supB)).clientsWithoutCommune).toBeNull();
    expect(await status(supB, '/clients/without-commune')).toBe(FORBIDDEN);
    await tamper(k.t)`UPDATE users SET "permissionRevokes" = ARRAY[]::text[]
      WHERE id = ${supB.id}::uuid`;
  });

  // ------------------------------------------------------------------ more than 50 rows

  it('53 members, products and communes: others is right and each link opens the same figure', async () => {
    const M = '2027-04';
    const today = '2027-04-20';
    const N = 53;
    const chefL = await k.member('AREA_MANAGER');
    const towns = [...communesOf(16), ...communesOf(9)].slice(0, N);
    expect(towns).toHaveLength(N);
    for (let i = 0; i < N; i++) {
      const product = i === 0 ? p1 : await k.product(`Long ${i}`);
      const seller = await asTenant(k.d.tenantId, () =>
        k.t.prisma.db.user.create({
          data: {
            tenantId: k.d.tenantId,
            email: `long-${i}-${Date.now()}@test.dz`,
            passwordHash: 'x',
            fullName: `Long ${String(i).padStart(2, '0')}`,
            role: 'SELLER',
            managerId: chefL.id,
          },
        }),
      );
      const c = await k.client(`Long ${i}`, { communeCode: towns[i]!.code });
      await k.sell('2027-04-05', { id: seller.id } as Member, c, [
        [product, k.carton, String(1 + (i % 4))],
      ]);
    }
    /** The figure the opened screen shows: the sales list, or the statistics with the filter. */
    const opened = async (link: string, measure: string) => {
      const [path, query] = link.split('?') as [string, string];
      if (path === '/ventes') {
        const list = await k.read<SalePage>(k.d, `/sales?${query}&summary=true&limit=100`, today);
        return measure === 'nbBl' ? String(list.items.length) : list.summary!.netTtc;
      }
      expect(path).toBe('/statistiques');
      const q = new URLSearchParams(query);
      q.delete('view');
      if (measure === 'caisses') {
        const line = await k.read<StatsTimelineDto>(
          k.d,
          `/stats/distribution/timeline?${q.toString()}&measure=caisses&groupBy=month`,
          today,
        );
        return line.buckets[0]!.value;
      }
      const dto = await k.read<StatsOverviewDto>(
        k.d,
        `/stats/distribution/overview?${q.toString()}`,
        today,
      );
      return dto.tiles.find((y) => y.measure === measure)!.value;
    };
    for (const measure of ['caTtc', 'caisses', 'nbBl', 'activeClients']) {
      const dto = await k.at(M, today).kpi(k.d, measure);
      for (const b of dto.breakdowns.filter((y) =>
        ['member', 'product', 'clientCommune'].includes(y.dimension),
      )) {
        const where = `${measure} ${b.dimension}`;
        expect([where, b.rows.length, b.others?.count]).toEqual([where, 50, 3]);
        const shown = b.rows.reduce((n, r) => n.plus(r.value), money(0));
        if (b.additive) {
          expect([where, money(b.others!.value!).plus(shown).eq(dto.card.value)]).toEqual([
            where,
            true,
          ]);
        } else expect([where, b.others!.value]).toEqual([where, null]);
        // The rows not shown are the smallest.
        expect(b.rows.every((r, i) => i === 0 || money(r.value).lte(b.rows[i - 1]!.value))).toBe(
          true,
        );
        if (measure === 'activeClients' || (measure === 'caisses' && b.dimension === 'member'))
          continue;
        for (const row of [b.rows[0]!, b.rows[25]!, b.rows[49]!]) {
          expect([where, row.label, await opened(row.link!, measure)]).toEqual([
            where,
            row.label,
            row.value,
          ]);
        }
      }
    }
    // The same list for the chef de zone: his 53 sellers, in the ranking too.
    expect((await k.at(M, today).area(chefL)).ranking).toHaveLength(N);
  }, 180_000);

  // ------------------------------------------------------------------ map

  describe('the map of a chef de zone', () => {
    let boss: Member;
    let neighbour: Member;
    const M = '2027-05';
    const home = (who: Member) => k.at(M, '2027-05-12').area(who);
    const of = (dto: AreaHomeDto, code: number): HomeCommuneDto | undefined =>
      dto.communes.find((c) => c.code === code);
    const named: ClientDto[] = [];

    beforeAll(async () => {
      boss = await k.member('AREA_MANAGER');
      neighbour = await k.member('AREA_MANAGER');
      const s1 = await k.member('SELLER', boss.id);
      const s2 = await k.member('SELLER', neighbour.id);
      const zone = (who: Member, name: string, communeCodes: number[]) =>
        k
          .as(k.d)
          .post(
            '/field-zones',
            { name, kind: 'AREA', responsibleUserId: who.id, communeCodes, wilayaCodes: [] },
            null,
          )
          .expect(201);
      await zone(boss, 'Zone boss', [BATNA.code, BLIDA.code]);
      await zone(neighbour, 'Zone voisin', [SETIF.code]);
      const put = async (name: string, code: number, lat?: string, lng?: string) => {
        const c = await k.client(name, { communeCode: code });
        if (lat && lng) await k.locate(c, lat, lng);
        named.push(c);
        return c;
      };
      const batna = await put('Client Batna Alpha', BATNA.code, '35.500001', '6.100001');
      await put('Client Batna Beta', BATNA.code, '35.600001', '6.300001');
      const off = await put('Client Batna Off', BATNA.code, '35.999999', '6.999999');
      await tamper(k.t)`UPDATE clients SET active = FALSE WHERE id = ${off.id}::uuid`;
      const blida = await put('Client Blida Seul', BLIDA.code);
      const setif = await put('Client Setif Voisin', SETIF.code, '36.123456', '5.654321');
      for (const c of [batna, blida, setif]) await k.sell('2027-05-04', s1, c, [x('1')]);
      await k.sell('2027-05-04', s2, setif, [x('1')]);
    }, 60_000);

    it('one point per commune he may read: the middle, none without a located client, none of another chef', async () => {
      const dto = await home(boss);
      expect(dto.mapAvailable).toBe(true);
      // Two live located clients; the switched off one is not counted.
      expect(of(dto, BATNA.code)!.point).toEqual({ lat: 35.550001, lng: 6.200001 });
      expect(of(dto, BLIDA.code)!.point).toBeNull();
      // His seller sold in Sétif: the figure is his, the client's position is not.
      expect(of(dto, SETIF.code)).toMatchObject({ current: '2856.00', point: null });
      const next = await home(neighbour);
      expect(next.communes.map((c) => c.code)).toEqual([SETIF.code]);
      expect(of(next, SETIF.code)!.point).toEqual({ lat: 36.123456, lng: 5.654321 });
    });

    it('says no client name, id or other position, and no shared cache may keep it', async () => {
      k.clock.set('2027-05-12');
      const res = await k.as(boss).get(`/stats/home?period=${M}`).expect(200);
      expect(res.headers['cache-control']).toBe('private, no-store');
      for (const c of named) {
        expect(res.text).not.toContain(c.id);
        expect(res.text).not.toContain(c.name);
        expect(res.text).not.toContain(c.code);
      }
      for (const raw of ['35.500001', '6.300001', '35.999999', '36.123456']) {
        expect(res.text).not.toContain(raw);
      }
      // The KPI page and the member page carry no position at all.
      for (const url of [`/stats/kpi/caTtc?period=${M}`, `/stats/objectives?period=${M}`]) {
        const page = await k.as(boss).get(url).expect(200);
        expect(page.text).not.toMatch(/"(lat|lng)"/);
      }
    }, 60_000);

    it('a supervisor home has no map, and a chef without the client map has no point', async () => {
      k.clock.set('2027-05-12');
      const res = await k.as(supA).get(`/stats/home?period=${M}`).expect(200);
      expect(res.text).not.toMatch(/"(lat|lng|point)"/);
      await tamper(k.t)`UPDATE users SET "permissionRevokes" = ARRAY['CLIENTS_VIEW']
        WHERE id = ${boss.id}::uuid`;
      const dto = await home(boss);
      expect([dto.mapAvailable, dto.communes.every((c) => c.point === null)]).toEqual([
        false,
        true,
      ]);
    });
  });
});
