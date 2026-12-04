import {
  type ClientDto,
  type CopyTargetsResultDto,
  ErrorCode,
  type KpiPageDto,
  money,
  type TargetsGridDto,
} from '@erp/shared';
import { findCommune } from '@erp/shared/communes';
import { TargetsGridService } from '../src/incentives/targets-grid.service';
import type { CurrentUserInfo } from '../src/auth/auth.types';
import { tenantContext } from '../src/common/tenant-context';
import { asTenant, type RegisteredTenant, registerTenant, tamper } from './helpers';
import { cardOf, createKit, errorOf, type Kit, type Line, type Member } from './kpi-qa-kit';

const MSILA = findCommune("M'Sila", 28)[0]!.commune;
const company = { company: true };

/** Independent QA of phase 40f: frozen teams, company target, NB_BL, states, returns. */
describe('QA 40f: the rules', () => {
  let k: Kit;
  let other: RegisteredTenant;
  let p1: string;
  let c1: ClientDto;
  const x = (n: string): Line => [p1, k.carton, n];

  beforeAll(async () => {
    k = await createKit('QA 40f règles', 72);
    other = await registerTenant(k.t, 'QA 40f voisin', { activity: 'DISTRIBUTEUR' });
    p1 = await k.product('Jus');
    c1 = await k.client('Un', { communeCode: MSILA.code });
  }, 120_000);
  afterAll(() => k.t.close());
  afterEach(() => k.clock.reset());

  // ------------------------------------------------------------------ frozen team

  describe('a member who changes supervisor and chef de zone in the month (June 2027)', () => {
    const at = () => k.at('2027-06', '2027-06-10');
    let chef1: Member;
    let chef2: Member;
    let sup1: Member;
    let sup2: Member;
    let vm: Member;
    let c2: ClientDto;

    beforeAll(async () => {
      chef1 = await k.member('AREA_MANAGER');
      chef2 = await k.member('AREA_MANAGER');
      sup1 = await k.member('SUPERVISOR', chef1.id);
      sup2 = await k.member('SUPERVISOR', chef2.id);
      vm = await k.member('SELLER', sup1.id);
      c2 = await k.client('Deux', { communeCode: MSILA.code });
      await k.sell('2027-06-01', vm, c1, [x('1')]);
      k.clock.set('2027-06-02');
      await k.visit('2027-06-01', vm, c1);
      // Wednesday the 2nd: one sale and one visit, the move, then one sale and one visit.
      await k.sell('2027-06-02', vm, c1, [x('2')]);
      await k.visit('2027-06-02', vm, c1);
      await k.move(vm, sup2.id);
      await k.sell('2027-06-02', vm, c2, [x('4')]);
      await k.visit('2027-06-02', vm, c2);
      await k.sell('2027-06-03', vm, c2, [x('8')]);
    }, 60_000);

    it('keeps sales, visits and days on each side, on the homes, the KPI pages and the objectives', async () => {
      const read = async (who: Member, kind: 'team' | 'area') => {
        const home = kind === 'team' ? await at().team(who) : await at().area(who);
        const people = home.kind === 'team' ? home.members : home.ranking;
        const row = people.find((m) => m.id === (kind === 'team' ? vm.id : sup1.id || ''));
        const obj = (await at().objectives(who)).totals;
        const page = async (m: string) => (await at().kpi(who, m)).card.value;
        return {
          ca: [cardOf(home.strip, 'caTtc').value, await page('caTtc'), obj.da.realisation],
          bl: [cardOf(home.strip, 'nbBl').value, await page('nbBl'), obj.nbBl],
          visits: [
            cardOf(home.strip, 'visitsDone').value,
            await page('visitsDone'),
            obj.visitsDone,
          ],
          days: [obj.daysWorked, ...(kind === 'team' ? [row!.daysWorked] : [])],
        };
      };
      const same = (v: string) => [v, v, v];
      const old = { ca: same('8568.00'), bl: same('2'), visits: same('2') };
      const now = { ca: same('34272.00'), bl: same('2'), visits: same('1') };
      expect(await read(sup1, 'team')).toEqual({ ...old, days: ['2', '2'] });
      expect(await read(chef1, 'area')).toEqual({ ...old, days: ['2'] });
      expect(await read(sup2, 'team')).toEqual({ ...now, days: ['2', '2'] });
      expect(await read(chef2, 'area')).toEqual({ ...now, days: ['2'] });
      // Alone: his whole month, and the 2nd once.
      const page = await at().page(sup2, vm.id);
      expect([cardOf(page.cards, 'caTtc').value, page.member.nbBl, page.member.visitsDone]).toEqual(
        ['42840.00', '4', '3'],
      );
      expect(page.member.daysWorked).toBe('3');
      // The distribution by frozen supervisor says the same.
      for (const [sup, ca] of [
        [sup1, '8568.00'],
        [sup2, '34272.00'],
      ] as const) {
        const dto = await k.read<{ tiles: { measure: string; value: string }[] }>(
          k.d,
          `/stats/distribution/overview?from=2027-06-01&to=2027-06-30&supervisorIds=${sup.id}`,
          '2027-06-10',
        );
        expect(dto.tiles.find((y) => y.measure === 'caTtc')!.value).toBe(ca);
      }
    });

    it("the moved member is nobody else's: the sum of the two areas is the company", async () => {
      const sums = [];
      for (const m of ['caTtc', 'nbBl', 'visitsDone']) {
        const [a, b, all] = [
          await at().kpi(chef1, m),
          await at().kpi(chef2, m),
          await at().kpi(k.d, m),
        ];
        sums.push([m, money(a.card.value).plus(b.card.value).eq(all.card.value)]);
      }
      expect(sums).toEqual([
        ['caTtc', true],
        ['nbBl', true],
        ['visitsDone', true],
      ]);
    });

    it('a correction after the move keeps the old team; an old visit is estimated on every screen that reads the hierarchy', async () => {
      const day = '2027-06-06';
      k.clock.set(day);
      await k.move(vm, sup1.id);
      const first = await k.visit(day, vm, c1);
      await k.move(vm, sup2.id);
      const before = cardOf((await at().team(sup1)).strip, 'visitsDone').value;
      k.clock.set(day);
      await k.visit(day, vm, c1, { correctsVisitId: first.id });
      const card = cardOf((await at().team(sup1)).strip, 'visitsDone');
      expect([card.value, card.estimated]).toEqual([before, false]);

      k.clock.set(day);
      const old = await k.visit('2027-06-07', vm, c1);
      await tamper(k.t)`UPDATE visits SET "teamFrozenAt" = NULL, "supervisorId" = NULL,
        "areaManagerId" = NULL WHERE id = ${old.id}::uuid`;
      const home = await at().team(sup2);
      expect(cardOf(home.strip, 'visitsDone').estimated).toBe(true);
      expect(home.members.find((m) => m.id === vm.id)!.visitsEstimated).toBe(true);
      const page = await at().kpi(sup2, 'visitsDone');
      expect(page.card.estimated).toBe(true);
      expect(
        page.breakdowns.find((b) => b.dimension === 'member')!.rows.find((r) => r.key === vm.id)!
          .estimated,
      ).toBe(true);
      expect(cardOf((await at().area(chef2)).strip, 'visitsDone').estimated).toBe(true);
      // His own page and the company read no hierarchy.
      expect((await at().page(sup2, vm.id)).member.visitsEstimated).toBe(false);
      expect((await at().kpi(k.d, 'visitsDone')).card.estimated).toBe(false);
      expect(cardOf((await at().team(sup1)).strip, 'visitsDone').estimated).toBe(false);
    });
  });

  // ------------------------------------------------------------------ company target, NB_BL

  describe('the company target and NB_BL', () => {
    const P = '2028-01';
    const rows = (tenantId: string) =>
      asTenant(tenantId, () =>
        k.t.prisma.db.salesTarget.findMany({ where: { userId: null, teamManagerId: null } }),
      );
    const grid = async (who: { auth: { accessToken: string } }, period = P) =>
      (await k.as(who).get(`/targets?period=${period}`).expect(200)).body as TargetsGridDto;

    it('is refused to every role but OWNER and MANAGER, a granted TARGETS_EDIT included', async () => {
      const chef = await k.member('AREA_MANAGER');
      const manager = await k.member('MANAGER');
      const people = [
        chef,
        await k.member('SUPERVISOR', chef.id),
        await k.member('SELLER'),
        await k.member('PREVENDEUR'),
        await k.member('LIVREUR'),
        await k.member('STOREKEEPER'),
      ];
      const grant = (column: 'grants' | 'revokes', who: Member) =>
        column === 'grants'
          ? tamper(k.t)`UPDATE users SET "permissionGrants" = ARRAY['TARGETS_EDIT']
              WHERE id = ${who.id}::uuid`
          : tamper(k.t)`UPDATE users SET "permissionRevokes" = ARRAY['TARGETS_EDIT']
              WHERE id = ${who.id}::uuid`;
      for (const granted of [false, true]) {
        for (const who of people) {
          if (granted) await grant('grants', who);
          const res = await k.targets(who, P, [k.cell(company, 'CAISSES', '1')]);
          expect([res.status, errorOf(res).code]).toEqual([403, ErrorCode.FORBIDDEN]);
        }
      }
      // A manager whose right was taken away.
      await grant('revokes', manager);
      expect((await k.targets(manager, P, [k.cell(company, 'CAISSES', '1')])).status).toBe(403);
      expect(await rows(k.d.tenantId)).toEqual([]);
    });

    it('ten parallel PUTs leave one row per figure, and no answer is a 500', async () => {
      for (let round = 0; round < 3; round++) {
        const period = `2028-0${round + 2}`;
        const answers = await Promise.all(
          Array.from({ length: 10 }, (_, i) =>
            k.targets(k.d, period, [
              k.cell(company, 'CA_TTC', String(1000 + i)),
              k.cell(company, 'NB_BL', String(10 + i)),
            ]),
          ),
        );
        for (const res of answers) expect([200, 409]).toContain(res.status);
        const start = new Date(`${period}-01T00:00:00.000Z`).getTime();
        const left = (await rows(k.d.tenantId)).filter((r) => r.periodStart.getTime() === start);
        expect(left.map((r) => r.metric).sort()).toEqual(['CA_TTC', 'NB_BL']);
      }
    });

    it('two PUTs that clear the same company cell at once never answer 500', async () => {
      const month = '2029-02';
      const statuses: number[] = [];
      for (let i = 0; i < 12; i++) {
        const put = (value: string | null) =>
          k.targets(k.d, month, [k.cell(company, 'CAISSES', value)]);
        await put('5').expect(200);
        const answers = await Promise.all([put(null), put(null), put(null), put('6')]);
        statuses.push(...answers.map((r) => r.status));
      }
      expect([...new Set(statuses)].filter((s) => s !== 200 && s !== 409)).toEqual([]);
    });

    it('the same on a member cell, and a save that clashes writes all of its cells or none', async () => {
      const month = '2029-03';
      const v = await k.member('SELLER');
      const others = [await k.member('SELLER'), await k.member('SELLER'), await k.member('SELLER')];
      const service = k.t.app.get(TargetsGridService);
      const owner = {
        id: k.d.auth.user.id,
        tenantId: k.d.tenantId,
        role: 'OWNER',
        permissions: ['TARGETS_EDIT', 'TARGETS_VIEW'],
      };
      const codes = new Set<string>();
      for (let i = 0; i < 12; i++) {
        await k
          .targets(k.d, month, [
            { userId: v.id, metric: 'CAISSES', value: '5' },
            ...others.map((o) => ({ userId: o.id, metric: 'CA_TTC', value: null })),
          ])
          .expect(200);
        // Each writer sets a cell of his own, then clears the shared one.
        const run = (userId: string) =>
          tenantContext.run({ tenantId: k.d.tenantId }, () =>
            service.put(
              { period: month },
              {
                cells: [
                  { userId, metric: 'CA_TTC', scope: null, value: '100' },
                  { userId: v.id, metric: 'CAISSES', scope: null, value: null },
                ],
              },
              owner as unknown as CurrentUserInfo,
            ),
          );
        const answers = await Promise.allSettled(others.map((o) => run(o.id)));
        for (const r of answers) {
          if (r.status === 'rejected') codes.add((r.reason as { code?: string }).code ?? 'none');
        }
        const rows = await asTenant(k.d.tenantId, () =>
          k.t.prisma.db.salesTarget.findMany({
            where: { periodStart: new Date(`${month}-01T00:00:00.000Z`) },
          }),
        );
        const saved = others.filter((_, n) => answers[n]!.status === 'fulfilled');
        expect(rows.map((r) => [r.userId, r.metric]).sort()).toEqual(
          saved.map((o) => [o.id, 'CA_TTC']).sort(),
        );
      }
      expect([...codes].filter((c) => c !== ErrorCode.TARGETS_CHANGED)).toEqual([]);
    });

    it('is above or below the teams without blocking: the reste goes negative', async () => {
      const chef = await k.member('AREA_MANAGER');
      const sup = await k.member('SUPERVISOR', chef.id);
      await k
        .targets(k.d, '2028-06', [
          k.cell(company, 'NB_BL', '100'),
          k.cell({ teamManagerId: chef.id }, 'NB_BL', '130'),
          k.cell({ teamManagerId: sup.id }, 'NB_BL', '500'),
        ])
        .expect(200);
      const g = await grid(k.d, '2028-06');
      expect([g.received!['total']!.nbBl, g.remaining!['total']!.nbBl]).toEqual(['100', '-30']);
      const card = (await k.at('2028-06', '2028-06-10').kpi(k.d, 'nbBl')).card;
      expect(card.objectif).toBe('100');
      expect((await k.at('2028-06', '2028-06-10').kpi(chef, 'nbBl')).card.objectif).toBe('130');
    });

    it('a parallel copy and PUT never duplicate, and the copy is audited', async () => {
      await k.targets(k.d, '2028-07', [k.cell(company, 'CAISSES', '70')]).expect(200);
      const copy = () => k.as(k.d).post('/targets/copy', { from: '2028-07', to: '2028-08' });
      const answers = await Promise.all([
        copy(),
        k.targets(k.d, '2028-08', [k.cell(company, 'CAISSES', '80')]),
        copy(),
      ]);
      for (const res of answers) expect([200, 409]).toContain(res.status);
      const start = new Date('2028-08-01T00:00:00.000Z').getTime();
      const left = (await rows(k.d.tenantId)).filter((r) => r.periodStart.getTime() === start);
      expect(left).toHaveLength(1);
      const done = await k.as(k.d).post('/targets/copy', { from: '2028-07', to: '2028-09' });
      expect((done.body as CopyTargetsResultDto).copied).toBe(1);
      const logs = await asTenant(k.d.tenantId, () =>
        k.t.prisma.db.auditLog.findMany({ where: { action: 'TARGETS_COPIED' } }),
      );
      expect(logs.length).toBeGreaterThan(0);
    });

    it('is not read nor written from another company', async () => {
      await k.targets(k.d, '2028-10', [k.cell(company, 'CAISSES', '5')]).expect(200);
      expect((await grid(other, '2028-10')).received).toEqual({});
      await k.targets(other, '2028-10', [k.cell(company, 'CAISSES', null)]).expect(200);
      await k.as(other).post('/targets/copy', { from: '2028-10', to: '2028-11' }).expect(200);
      expect(await rows(other.tenantId)).toEqual([]);
      expect((await grid(k.d, '2028-10')).received!['total']!.caisses).toBe('5.000');
    });

    it('NB_BL: 0 and the largest value are kept; a decimal, a minus, a product or a family is refused', async () => {
      const month = '2028-12';
      const put = (value: string, scope?: object) =>
        k.targets(k.d, month, [k.cell(company, 'NB_BL', value, scope)]);
      for (const value of ['1.5', '-1', '1e3', '1000000000000']) {
        expect([value, (await put(value)).status]).toEqual([value, 400]);
      }
      expect((await put('5', { productId: p1 })).status).toBe(400);
      for (const value of ['999999999999', '0']) {
        await put(value).expect(200);
        expect((await grid(k.d, month)).received!['total']!.nbBl).toBe(value);
      }
      // An objectif of 0: no percent, no state, no line.
      const dto = await k.at(month, '2028-12-12').kpi(k.d, 'nbBl');
      expect(dto.card).toMatchObject({ objectif: '0', percent: null, state: null });
      expect(dto.days.every((y) => y.objectif === null)).toBe(true);
    });

    it('a bonus rule on NB_BL is refused', async () => {
      const plan = (
        await k
          .as(k.d)
          .post('/incentive-plans', { name: 'NB BL', period: 'MONTH', validFrom: '2028-09-01' })
          .expect(201)
      ).body as { id: string };
      const rule = (metric: string) =>
        k.as(k.d).post(`/incentive-plans/${plan.id}/rules`, {
          name: 'Prime',
          appliesTo: 'ROLE',
          roleOrUserId: 'SELLER',
          params: { type: 'FIXED_ON_TARGET', metric, minPct: '0', amount: '1000', gates: [] },
        });
      const refused = await rule('NB_BL');
      expect([refused.status, refused.text.includes('metric_not_for_bonus')]).toEqual([400, true]);
      await rule('CA_HT').expect(201);
    });
  });

  // ------------------------------------------------------------------ states

  describe('the state of a card on the calendar (February 2027)', () => {
    const P = '2027-02';
    let v: Member;
    const card = async (today: string, period = P): Promise<KpiPageDto> =>
      k.at(period, today).kpi(v, 'caTtc');
    const aim = (value: string, period = P) =>
      k.targets(k.d, period, [k.cell({ userId: v.id }, 'CA_TTC', value)]).expect(200);

    beforeAll(async () => {
      v = await k.member('SELLER');
      // 19 cartons: 54 264 DA.
      await k.sell('2027-02-02', v, c1, [x('19')]);
      k.clock.reset();
    });

    it('is exact at 95 and 105 %, and just under, in a month over', async () => {
      const state = async (objectif: string) => {
        await aim(objectif);
        const c = (await card('2027-03-04')).card;
        expect(c.landing).toBe('54264.00');
        return [c.landingPercent, c.state];
      };
      // 54 264 / 57 120 = 95 % exactly.
      expect(await state('57120')).toEqual(['95.0', 'ON_TRACK']);
      // Prints 95,0 % but is under.
      expect(await state('57120.01')).toEqual(['95.0', 'LATE']);
      expect(await state('57126.02')).toEqual(['95.0', 'LATE']);
      // 54 264 / 51 680 = 105 % exactly.
      expect(await state('51680')).toEqual(['105.0', 'AHEAD']);
      expect(await state('51680.01')).toEqual(['105.0', 'ON_TRACK']);
      expect(await state('51684.93')).toEqual(['105.0', 'ON_TRACK']);
    });

    it('follows the calendar day by day: 1st, Friday, last day, around midnight in Algiers', async () => {
      await aim('60000');
      const R = money('54264');
      const on = async (today: string, elapsed: number, left: number) => {
        const { calendar, card: c, days } = await card(today);
        expect([today, calendar.elapsed, calendar.left]).toEqual([today, elapsed, left]);
        const want = R.plus(R.div(elapsed).times(left));
        expect([today, c.landing]).toEqual([today, want.toFixed(2)]);
        const pct = want.div('60000').times(100);
        expect([today, c.state]).toEqual([
          today,
          pct.gte(105) ? 'AHEAD' : pct.gte(95) ? 'ON_TRACK' : 'LATE',
        ]);
        expect([today, days.filter((y) => y.value !== null).length]).toEqual([
          today,
          Number(calendar.today.slice(8)),
        ]);
        return calendar.today;
      };
      expect((await card('2027-02-01')).card).toMatchObject({ landing: null, state: null });
      await on('2027-02-12', 10, 14);
      // 23:30 in Algiers on the 10th, then 00:30 on the 11th.
      expect(await on('2027-02-10T22:30:00.000Z', 8, 16)).toBe('2027-02-10');
      expect(await on('2027-02-10T23:30:00.000Z', 9, 15)).toBe('2027-02-11');
      // Sunday the 28th, the last day; then 00:30 on the 1st of March.
      await on('2027-02-28', 23, 1);
      const over = await card('2027-02-28T23:30:00.000Z');
      expect(over.calendar).toMatchObject({ today: '2027-03-01', elapsed: 24, left: 0 });
      expect(over.card.landing).toBe('54264.00');
    });

    it('a holiday today: neither elapsed nor left', async () => {
      await aim('60000');
      const made = (
        await k.as(k.d).post('/settings/holidays', { date: '2027-02-14', name: 'Fête' }, null)
      ).body as { id: string };
      try {
        const dto = await card('2027-02-14');
        // Before the 14th: 13 days less the Fridays 5 and 12.
        expect(dto.calendar).toMatchObject({ workingDays: 23, elapsed: 11, left: 12 });
        expect(dto.card.landing).toBe(money('54264').times(23).div(11).toFixed(2));
      } finally {
        k.clock.reset();
        await k.as(k.d).del(`/settings/holidays/${made.id}`).expect(204);
      }
    });

    it('a month starting on a Friday: no state before a working day is over, sales included', async () => {
      const P10 = '2027-10';
      await aim('60000', P10);
      await k.sell('2027-10-01', v, c1, [x('1')]);
      expect((await card('2027-10-01', P10)).card).toMatchObject({
        value: '2856.00',
        landing: null,
        state: null,
      });
      expect((await card('2027-10-02', P10)).card).toMatchObject({ landing: null, state: null });
      const c = await card('2027-10-03', P10);
      expect(c.calendar).toMatchObject({ workingDays: 26, elapsed: 1, left: 25 });
      expect(c.card).toMatchObject({ landing: '74256.00', state: 'AHEAD' });
    });

    it('a month to come: an objectif, no figure, no trend, no state', async () => {
      await aim('60000', '2027-12');
      const dto = await card('2027-02-10', '2027-12');
      expect(dto.card).toMatchObject({
        value: '0.00',
        objectif: '60000.00',
        percent: '0.0',
        landing: null,
        state: null,
        trend: null,
      });
      expect(dto.days.every((y) => y.value === null && y.cumulative === null)).toBe(true);
      expect(dto.days.at(-1)!.objectif).toBe('60000.00');
    });
  });

  // ------------------------------------------------------------------ returns

  describe('a month with only returns (August and September 2027)', () => {
    it('keeps card, percent, trend, days, rows and homes sane with negative figures', async () => {
      const chef = await k.member('AREA_MANAGER');
      const sup = await k.member('SUPERVISOR', chef.id);
      const v = await k.member('SELLER', sup.id);
      const p2 = await k.product('Eau');
      const sale = await k.sell('2027-07-20', v, c1, [x('5')]);
      await k.giveBack(sale, '2', '2027-08-03');
      const cancelled = await k.sell('2027-08-04', v, c1, [[p2, k.carton, '3']]);
      await k.as(k.d).post(`/sales/${cancelled.id}/cancel`, { reason: 'annulée' }).expect(200);
      k.clock.reset();
      await k
        .targets(k.d, '2027-08', [
          k.cell({ userId: v.id }, 'CA_TTC', '10000'),
          k.cell({ userId: v.id }, 'CAISSES', '5', { productId: p1 }),
        ])
        .expect(200);
      const aug = k.at('2027-08', '2027-08-10');
      const dto = await aug.kpi(sup, 'caTtc');
      expect(dto.card).toMatchObject({
        value: '-5712.00',
        percent: '-57.1',
        landing: '-5712.00',
        state: 'LATE',
        trend: { previous: '0.00', percent: null, direction: 'down' },
      });
      expect(dto.days[2]).toMatchObject({ value: '-5712.00', cumulative: '-5712.00' });
      expect(dto.days[9]).toMatchObject({ value: '0.00', cumulative: '-5712.00' });
      for (const b of dto.breakdowns) {
        // No share of a negative total (the phase 37 rule of `ratePercent`).
        expect([b.dimension, b.rows.map((r) => [r.value, r.share])]).toEqual([
          b.dimension,
          [['-5712.00', null]],
        ]);
      }
      expect((await aug.kpi(sup, 'caisses')).card.value).toBe('-2.000');
      expect((await aug.kpi(sup, 'nbBl')).card.value).toBe('0');
      expect((await aug.kpi(sup, 'activeClients')).card.value).toBe('0');
      const home = await aug.team(sup);
      const row = home.members.find((m) => m.id === v.id)!;
      expect(row.target).toMatchObject({ percent: '-57.1', state: 'LATE' });
      expect(row.topProducts[0]).toMatchObject({ realisation: '-2.000', percent: '-40.0' });
      const area = await aug.area(chef);
      expect(area.communes).toEqual([
        expect.objectContaining({ current: '-5712.00', percent: null, level: null }),
      ]);
      // September: 1 carton sold, against a negative month.
      await k.sell('2027-09-02', v, c1, [x('1')]);
      const sep = k.at('2027-09', '2027-09-10');
      expect((await sep.kpi(sup, 'caTtc')).card.trend).toMatchObject({
        previous: '-5712.00',
        percent: null,
        direction: 'up',
      });
      expect((await sep.area(chef)).communes[0]).toMatchObject({ percent: null, level: null });
    });
  });
});
