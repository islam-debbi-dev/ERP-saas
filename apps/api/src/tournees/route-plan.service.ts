import { Injectable } from '@nestjs/common';
import { Role, weekdayOf } from '@erp/shared';
import { type Tx } from '../prisma/prisma.service';
import { VehiclesService } from '../stock/vehicles.service';
import { dateColumn, plannedOn, runsOnDay } from './route-day-plan';

/**
 * Which route of a day a client was planned on (phase 40e). The same plan as `/me/today`
 * (`RoutesService.today`) and the phase 37 planned visits: the active routes of that
 * weekday of the seller's truck (or his old seller routes), their stops and the changes
 * made to that date (`plannedOn`, which is `planOfDay`). Lives apart from the tournées
 * module so that sales can freeze it without a module cycle.
 */
@Injectable()
export class RoutePlanService {
  constructor(private readonly vehicles: VehiclesService) {}

  /**
   * The route (by name then id, as `/me/today` orders them) of `day` that has `clientId`
   * among its planned stops, for the truck `sellerId` drives or his own routes. null when
   * the client is off plan that day, or there is no seller.
   */
  async routeOfClient(
    tx: Tx,
    sellerId: string | null,
    clientId: string | null,
    day: string,
  ): Promise<string | null> {
    if (!sellerId || !clientId) return null;
    const vehicle = await this.vehicles.currentVehicleOf(sellerId, tx);
    const found = await tx.route.findMany({
      where: {
        active: true,
        deletedAt: null,
        weekdays: { has: weekdayOf(day) },
        OR: [{ vehicleId: null, sellerId }, ...(vehicle ? [{ vehicleId: vehicle.id }] : [])],
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      include: {
        stops: {
          orderBy: { position: 'asc' },
          include: { client: { select: { deletedAt: true } } },
        },
      },
    });
    const routes = found.filter((r) => runsOnDay(r, day));
    if (routes.length === 0) return null;
    const changes = await tx.routeDayOverride.findMany({
      where: { routeId: { in: routes.map((r) => r.id) }, date: dateColumn(day) },
      include: { client: { select: { deletedAt: true } } },
    });
    const hit = routes.find((r) => plannedOn(r, day, changes).some((s) => s.clientId === clientId));
    return hit?.id ?? null;
  }

  /**
   * The route a pré-vendeur's commande was taken on (phase 40d rule, used for the BL made
   * when it is delivered): one of HIS OWN routes (a pré-vendeur has no truck) that planned
   * the client on `day`, the day the commande was confirmed. As in the livreur's day, the
   * route's `active` flag of today is not read (switching a route off must not erase past
   * days); `runsOnDay` still keeps the routes created and not archived on that day.
   * null when the client was off plan; undefined when the seller is not a pré-vendeur (the
   * caller then reads the plan of the day, `routeOfClient`).
   */
  async routeOfPreSeller(
    tx: Tx,
    sellerId: string | null,
    clientId: string | null,
    day: string,
  ): Promise<string | null | undefined> {
    if (!sellerId) return undefined;
    const seller = await tx.user.findFirst({
      where: { id: sellerId, role: Role.PREVENDEUR },
      select: { id: true },
    });
    if (!seller || !clientId) return seller ? null : undefined;
    const found = await tx.route.findMany({
      where: { vehicleId: null, sellerId },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      include: {
        stops: {
          orderBy: { position: 'asc' },
          include: { client: { select: { deletedAt: true } } },
        },
      },
    });
    const routes = found.map((r) => ({ ...r, active: true })).filter((r) => runsOnDay(r, day));
    if (routes.length === 0) return null;
    const changes = await tx.routeDayOverride.findMany({
      where: { routeId: { in: routes.map((r) => r.id) }, date: dateColumn(day) },
      include: { client: { select: { deletedAt: true } } },
    });
    const hit = routes.find((r) => plannedOn(r, day, changes).some((s) => s.clientId === clientId));
    return hit?.id ?? null;
  }
}
