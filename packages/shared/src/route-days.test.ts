import { describe, expect, it } from 'vitest';
import { DayStopStatus, NoSaleReason, RouteDayAction, VisitOutcome } from './enums';
import { ErrorCode } from './errors';
import {
  applyDayEdit,
  countStops,
  planOfDay,
  type RouteDayOverride,
  type RouteDayTemplate,
  stopResult,
} from './route-days';
import { myRoutesQuerySchema, putRouteDayOverridesSchema } from './schemas/tournees';

// 2026-11-29 is a Sunday (0), 2026-11-30 a Monday (1).
const SUNDAY = '2026-11-29';
const MONDAY = '2026-11-30';

const template: RouteDayTemplate = {
  weekdays: [0],
  stops: [
    { clientId: 'b', position: 2 },
    { clientId: 'a', position: 1 },
    { clientId: 'c', position: 3 },
  ],
};

const change = (
  clientId: string,
  action: RouteDayAction,
  position: number | null = null,
  createdAt = '2026-11-28T10:00:00.000Z',
): RouteDayOverride => ({ date: SUNDAY, clientId, action, position, createdAt });
const add = (clientId: string, position: number | null = null, createdAt?: string) =>
  change(clientId, RouteDayAction.ADD, position, createdAt);
const remove = (clientId: string) => change(clientId, RouteDayAction.REMOVE);

const ids = (overrides: RouteDayOverride[], date = SUNDAY, t = template) =>
  planOfDay(t, overrides, date).map((s) => s.clientId);

function edit(
  overrides: RouteDayOverride[],
  action: RouteDayAction,
  clientId: string,
  date = SUNDAY,
) {
  return applyDayEdit(template, overrides, { date, clientId, action });
}

describe('planOfDay', () => {
  it('is the template in position order without changes', () => {
    expect(ids([])).toEqual(['a', 'b', 'c']);
    expect(planOfDay(template, [], SUNDAY).every((s) => !s.added)).toBe(true);
  });

  it('is empty on a day the route does not run, whatever the changes', () => {
    expect(ids([], MONDAY)).toEqual([]);
    expect(ids([{ ...add('x'), date: MONDAY }], MONDAY)).toEqual([]);
  });

  it('only applies the changes of that date', () => {
    expect(ids([remove('a'), add('x')], '2026-12-06')).toEqual(['a', 'b', 'c']);
  });

  it('drops a REMOVEd stop and marks an ADDed one', () => {
    expect(planOfDay(template, [remove('b'), add('x')], SUNDAY)).toEqual([
      { clientId: 'a', added: false },
      { clientId: 'c', added: false },
      { clientId: 'x', added: true },
    ]);
  });

  it('puts a positioned ADD before the stop at that position, ties by client id', () => {
    expect(ids([add('y', 2), add('x', 2), add('z', 1), add('w', 99)])).toEqual([
      'z',
      'a',
      'x',
      'y',
      'b',
      'c',
      'w',
    ]);
  });

  it('keeps the place of a position whose stop is taken off', () => {
    expect(ids([remove('b'), add('x', 2)])).toEqual(['a', 'x', 'c']);
  });

  it('puts ADDs without a position at the end, oldest first, after positioned ones', () => {
    expect(
      ids([
        add('late', null, '2026-11-28T12:00:00.000Z'),
        add('early', null, '2026-11-28T09:00:00.000Z'),
        add('far', 500),
      ]),
    ).toEqual(['a', 'b', 'c', 'far', 'early', 'late']);
  });

  it('is tolerant after the template changed', () => {
    // A REMOVE of a client that left the template, and an ADD of one now in it.
    expect(ids([remove('gone'), add('a', 3)])).toEqual(['a', 'b', 'c']);
    expect(planOfDay(template, [add('a', 3)], SUNDAY)[0]).toEqual({ clientId: 'a', added: false });
  });
});

describe('applyDayEdit', () => {
  const listOf = (result: ReturnType<typeof applyDayEdit>) => {
    if (!result.ok) throw new Error(result.error);
    return result.overrides;
  };

  it('ADD then REMOVE leaves no change', () => {
    const added = listOf(edit([], RouteDayAction.ADD, 'x'));
    expect(ids(added)).toEqual(['a', 'b', 'c', 'x']);
    expect(listOf(edit(added, RouteDayAction.REMOVE, 'x'))).toEqual([]);
  });

  it('REMOVE then ADD puts the stop back in its place', () => {
    const removed = listOf(edit([], RouteDayAction.REMOVE, 'b'));
    expect(ids(removed)).toEqual(['a', 'c']);
    expect(listOf(edit(removed, RouteDayAction.ADD, 'b'))).toEqual([]);
  });

  it('refuses a REMOVE of a client that is not planned', () => {
    expect(edit([], RouteDayAction.REMOVE, 'x')).toEqual({
      ok: false,
      error: ErrorCode.ROUTE_DAY_NOT_PLANNED,
    });
    expect(edit([remove('a')], RouteDayAction.REMOVE, 'a')).toEqual({
      ok: false,
      error: ErrorCode.ROUTE_DAY_NOT_PLANNED,
    });
  });

  it('refuses an ADD of a client already planned', () => {
    for (const [list, client] of [
      [[], 'a'],
      [[add('x')], 'x'],
    ] as const) {
      expect(edit([...list], RouteDayAction.ADD, client)).toEqual({
        ok: false,
        error: ErrorCode.ROUTE_DAY_ALREADY_PLANNED,
      });
    }
  });

  it('refuses any change on a day the route does not run', () => {
    expect(edit([], RouteDayAction.ADD, 'x', MONDAY)).toEqual({
      ok: false,
      error: ErrorCode.ROUTE_NOT_ON_DAY,
    });
  });

  it('drops the changes that no longer change anything', () => {
    const next = listOf(edit([remove('gone'), add('a')], RouteDayAction.REMOVE, 'c'));
    expect(next.map((o) => [o.clientId, o.action])).toEqual([['c', RouteDayAction.REMOVE]]);
  });
});

describe('stopResult', () => {
  const visit = (outcome: VisitOutcome, hour: number, reason: NoSaleReason | null = null) => ({
    outcome,
    reason,
    startedAt: `2026-11-29T${String(hour).padStart(2, '0')}:00:00.000Z`,
  });

  it('gives each of the four statuses', () => {
    expect(stopResult([]).status).toBe(DayStopStatus.NOT_VISITED);
    expect(stopResult([visit(VisitOutcome.SALE, 9)]).status).toBe(DayStopStatus.VISITED_SALE);
    expect(stopResult([visit(VisitOutcome.ORDER, 9)]).status).toBe(DayStopStatus.VISITED_ORDER);
    expect(stopResult([visit(VisitOutcome.NO_SALE, 9, NoSaleReason.CLOSED)])).toEqual({
      status: DayStopStatus.VISITED_NO_SALE,
      reason: NoSaleReason.CLOSED,
      paymentOnly: false,
    });
  });

  it('marks a versement only, without a reason', () => {
    expect(stopResult([visit(VisitOutcome.PAYMENT_ONLY, 9)])).toEqual({
      status: DayStopStatus.VISITED_NO_SALE,
      reason: null,
      paymentOnly: true,
    });
  });

  it('ranks a sale over a commande over the rest, whatever the order', () => {
    const noSale = visit(VisitOutcome.NO_SALE, 15, NoSaleReason.CLOSED);
    const order = visit(VisitOutcome.ORDER, 10);
    const sale = visit(VisitOutcome.SALE, 8);
    expect(stopResult([noSale, order, sale]).status).toBe(DayStopStatus.VISITED_SALE);
    expect(stopResult([noSale, order]).status).toBe(DayStopStatus.VISITED_ORDER);
  });

  it('lets the latest of the other visits speak', () => {
    const noSale = visit(VisitOutcome.NO_SALE, 9, NoSaleReason.NO_MONEY);
    expect(stopResult([noSale, visit(VisitOutcome.PAYMENT_ONLY, 11)]).paymentOnly).toBe(true);
    expect(stopResult([visit(VisitOutcome.PAYMENT_ONLY, 8), noSale]).reason).toBe(
      NoSaleReason.NO_MONEY,
    );
  });

  it('counts planned, visited and productive stops', () => {
    expect(
      countStops(
        [
          DayStopStatus.NOT_VISITED,
          DayStopStatus.VISITED_SALE,
          DayStopStatus.VISITED_ORDER,
          DayStopStatus.VISITED_NO_SALE,
        ].map((status) => ({ status })),
      ),
    ).toEqual({ planned: 4, visited: 3, productive: 2 });
  });
});

describe('dated route schemas', () => {
  it('takes at most 92 days and real dates', () => {
    const ok = (from: string, to: string) => myRoutesQuerySchema.safeParse({ from, to }).success;
    expect(ok('2026-09-01', '2026-12-01')).toBe(true);
    expect(ok('2026-09-01', '2026-12-02')).toBe(false);
    expect(ok('2026-12-02', '2026-12-01')).toBe(false);
    expect(ok('2026-02-30', '2026-03-01')).toBe(false);
  });

  it('refuses a client twice and a position on a REMOVE', () => {
    const clientId = '4f9a3a52-6a4e-4a43-9a3f-0d9d0f2b6a11';
    const ok = (overrides: object[]) => putRouteDayOverridesSchema.safeParse({ overrides }).success;
    expect(ok([{ clientId, action: 'ADD', position: 2 }])).toBe(true);
    expect(ok([{ clientId, action: 'REMOVE', position: 2 }])).toBe(false);
    expect(
      ok([
        { clientId, action: 'ADD' },
        { clientId, action: 'REMOVE' },
      ]),
    ).toBe(false);
  });
});
