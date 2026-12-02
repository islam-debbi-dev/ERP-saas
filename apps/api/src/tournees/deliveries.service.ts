import { Injectable } from '@nestjs/common';
import {
  algiersDay,
  commandeTakenOn,
  type MeDeliveriesDto,
  type MeDeliveriesGroupDto,
  type MeDeliveriesQuery,
  type MeDeliveryOrderDto,
  money,
  OrderStatus,
  Role,
  toMoneyString,
} from '@erp/shared';
import { type CurrentUserInfo } from '../auth/auth.types';
import { ClockService } from '../clock/clock.service';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { fromIsoDate, toIsoDate } from '../sales/sale.mapper';
import { OrdersService } from './orders.service';
import { dateColumn, plannedOn, runsOnDay } from './route-day-plan';

const deliveryInclude = {
  client: {
    select: {
      id: true,
      code: true,
      name: true,
      phone: true,
      address: true,
      commune: true,
      lat: true,
      lng: true,
    },
  },
  seller: { select: { id: true, fullName: true, role: true } },
  deliveryVehicle: { select: { id: true, code: true, name: true } },
  sale: { select: { id: true, number: true } },
  _count: { select: { lines: true } },
} satisfies Prisma.OrderInclude;

type DeliveryRow = Prisma.OrderGetPayload<{ include: typeof deliveryInclude }>;

const routeSelect = {
  id: true,
  sellerId: true,
  vehicleId: true,
  weekdays: true,
  active: true,
  createdAt: true,
  deletedAt: true,
  stops: {
    orderBy: { position: 'asc' },
    select: {
      clientId: true,
      position: true,
      createdAt: true,
      client: { select: { deletedAt: true } },
    },
  },
} satisfies Prisma.RouteSelect;

/** The pré-vendeur whose route orders a commande; null = another seller, or none. */
const preSellerOf = (o: DeliveryRow) => (o.seller?.role === Role.PREVENDEUR ? o.seller : null);

/**
 * Ranked commandes by day taken then rank (ranks of two days never interleave), before
 * those without a rank, which compare equal.
 */
function byRound(dayA: string, a: number | null, dayB: string, b: number | null): number {
  if (a === null || b === null) return Number(a === null) - Number(b === null);
  return dayA.localeCompare(dayB) || a - b;
}

const total = (orders: { totalTtc: string }[]): string =>
  toMoneyString(orders.reduce((sum, o) => sum.plus(o.totalTtc), money('0')));

/**
 * The livreur's day (phase 40d): what the caller delivers on one date, by pré-vendeur.
 * Today also holds what still waits for him from a past date (apart and first, oldest
 * date first) and with no date at all (apart and last).
 * Inside a group the order is the pré-vendeur's round of the day he took the commande
 * (the day he visited, whenever it was confirmed):
 * his routes of that day by name (as on "Ma tournée du jour"), with that day's changes,
 * each client once. A group holding two such days gives the older day's round first, then
 * the next one's. The clients that were not on their round come after, by confirmation time.
 */
@Injectable()
export class DeliveriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly clock: ClockService,
  ) {}

  async myDeliveries(query: MeDeliveriesQuery, user: CurrentUserInfo): Promise<MeDeliveriesDto> {
    const today = algiersDay(this.clock.now());
    const date = query.date ?? today;
    const ofDate: Prisma.OrderWhereInput = {
      requestedDate: fromIsoDate(date),
      status: { in: [OrderStatus.CONFIRMED, OrderStatus.DELIVERED] },
    };
    // Today also shows what is still waiting from a past date, or without any date: a
    // commande is never lost.
    const stillWaiting: Prisma.OrderWhereInput = {
      OR: [{ requestedDate: { lt: fromIsoDate(date) } }, { requestedDate: null }],
      status: OrderStatus.CONFIRMED,
    };
    const rows = await this.prisma.db.order.findMany({
      where: {
        AND: [
          await this.orders.deliveredByWhere(user),
          date === today ? { OR: [ofDate, stillWaiting] } : ofDate,
        ],
      },
      include: deliveryInclude,
      orderBy: [{ confirmedAt: 'asc' }, { id: 'asc' }],
    });
    const rankOf = await this.roundRanks(rows);

    const byGroup = new Map<
      string,
      { preVendeur: DeliveryRow['seller']; late: boolean; undated: boolean; rows: DeliveryRow[] }
    >();
    for (const o of rows) {
      const undated = o.requestedDate === null;
      // Only today's query brings a date other than the one asked.
      const late = o.requestedDate !== null && toIsoDate(o.requestedDate) < date;
      const preVendeur = late || undated ? null : preSellerOf(o);
      const key = late ? 'late' : undated ? 'undated' : (preVendeur?.id ?? '');
      const group = byGroup.get(key) ?? { preVendeur, late, undated, rows: [] };
      group.rows.push(o);
      byGroup.set(key, group);
    }
    const groups = [...byGroup.values()]
      // The late ones first; then by name, then the group of the other sellers; the
      // undated ones after all.
      .sort((a, b) => {
        if (a.late || b.late) return Number(b.late) - Number(a.late);
        if (a.undated || b.undated) return Number(a.undated) - Number(b.undated);
        if (!a.preVendeur || !b.preVendeur) return a.preVendeur ? -1 : b.preVendeur ? 1 : 0;
        return (
          a.preVendeur.fullName.localeCompare(b.preVendeur.fullName) ||
          a.preVendeur.id.localeCompare(b.preVendeur.id)
        );
      })
      .map((g): MeDeliveriesGroupDto => {
        const orders = g.rows
          .map((o) => ({
            takenOn: commandeTakenOn(o),
            dto: toDto(o, g.late || g.undated ? null : rankOf(o)),
          }))
          // Stable: ties keep the confirmation order of the query.
          .sort((a, b) =>
            g.late
              ? a.dto.requestedDate!.localeCompare(b.dto.requestedDate!)
              : byRound(a.takenOn, a.dto.position, b.takenOn, b.dto.position),
          )
          .map((o) => o.dto);
        return {
          preVendeur: g.preVendeur
            ? { id: g.preVendeur.id, fullName: g.preVendeur.fullName }
            : null,
          late: g.late,
          undated: g.undated,
          orderCount: orders.length,
          totalTtc: total(orders),
          orders,
        };
      });
    return {
      date,
      orderCount: rows.length,
      deliveredCount: rows.filter((o) => o.status === OrderStatus.DELIVERED).length,
      totalTtc: total(groups),
      groups,
    };
  }

  /** The client's rank in its pré-vendeur's round of the day each commande was taken. */
  private async roundRanks(rows: DeliveryRow[]): Promise<(o: DeliveryRow) => number | null> {
    const sellerIds = [...new Set(rows.flatMap((o) => preSellerOf(o)?.id ?? []))];
    const days = [...new Set(rows.map((o) => commandeTakenOn(o)))];
    // A pré-vendeur never has a truck: his routes are his own. Those of today do not
    // matter, `runsOnDay` keeps the ones created and not yet archived on the day. When a
    // route was switched off is not recorded (and archiving switches it off), so `active`
    // is left out: today's value would erase the rounds of past days.
    const found = sellerIds.length
      ? await this.prisma.db.route.findMany({
          where: { vehicleId: null, sellerId: { in: sellerIds } },
          select: routeSelect,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        })
      : [];
    const routes = found.map((r) => ({ ...r, active: true }));
    const changes = routes.length
      ? await this.prisma.db.routeDayOverride.findMany({
          where: { routeId: { in: routes.map((r) => r.id) }, date: { in: days.map(dateColumn) } },
          include: { client: { select: { deletedAt: true } } },
          orderBy: [{ createdAt: 'asc' }, { clientId: 'asc' }],
        })
      : [];
    const rounds = new Map<string, Map<string, number>>();
    const round = (sellerId: string, day: string) => {
      const key = `${sellerId}|${day}`;
      let ranks = rounds.get(key);
      if (!ranks) {
        const clients = new Set(
          routes
            .filter((r) => r.sellerId === sellerId && runsOnDay(r, day))
            .flatMap((r) => plannedOn(r, day, changes).map((s) => s.clientId)),
        );
        ranks = new Map([...clients].map((id, i) => [id, i + 1]));
        rounds.set(key, ranks);
      }
      return ranks;
    };
    return (o) => {
      const seller = preSellerOf(o);
      if (!seller) return null;
      return round(seller.id, commandeTakenOn(o)).get(o.clientId) ?? null;
    };
  }
}

function toDto(o: DeliveryRow, position: number | null): MeDeliveryOrderDto {
  const { lat, lng, ...client } = o.client;
  return {
    id: o.id,
    number: o.number,
    status: o.status as MeDeliveryOrderDto['status'],
    position,
    requestedDate: o.requestedDate ? toIsoDate(o.requestedDate) : null,
    seller: o.seller ? { id: o.seller.id, fullName: o.seller.fullName } : null,
    client: { ...client, lat: lat?.toNumber() ?? null, lng: lng?.toNumber() ?? null },
    totalHt: toMoneyString(o.totalHt.toString()),
    totalTva: toMoneyString(o.totalTva.toString()),
    totalTtc: toMoneyString(o.totalTtc.toString()),
    lineCount: o._count.lines,
    confirmedAt: o.confirmedAt?.toISOString() ?? null,
    deliveredAt: o.deliveredAt?.toISOString() ?? null,
    deliveryVehicle: o.deliveryVehicle,
    sale: o.sale,
  };
}
