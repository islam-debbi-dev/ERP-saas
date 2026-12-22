import { z } from 'zod';
import {
  NO_SALE_REASONS,
  NoSaleReason,
  ORDER_STATUSES,
  ROUTE_DAY_ACTIONS,
  RouteDayAction,
  PAYMENT_MODES,
  VISIT_OUTCOMES,
  VisitOutcome,
  type DayStopStatus,
  type NoSaleReason as NoSaleReasonValue,
  type OrderStatus,
  type SellerSessionStatus,
  type VisitOutcome as VisitOutcomeValue,
} from '../enums';
import { rangeLength } from '../periods';
import { amountString, normalizeDecimal, quantityString, wilayaCodesQuery } from './common';
import { type GeoCheckResultDto, geoInputSchema } from './geo';
import { offlineInputSchema } from './offline';
import { packagingReturnedSchema, saleLineInputSchema, type SaleWarning } from './sales';
import { type VehicleRef, type VehicleTypeRef } from './vehicles';
import { type StockTransferLineDto } from './warehouses';

const id = z.uuid();
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'invalid_date');
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .default(null);
const reason = z.string().trim().min(3).max(255);

interface UserRef {
  id: string;
  fullName: string;
}

// ---------------------------------------------------------------- routes (tournées)

/** 0 = Sunday … 6 = Saturday (Algerian week), each day once, sorted. */
const weekdays = z
  .array(z.number().int().min(0).max(6))
  .min(1)
  .max(7)
  .transform((days) => [...new Set(days)].sort((a, b) => a - b));

/**
 * A tournée is planned for a vehicle (phase 36) or, as before, for a seller. With a
 * `vehicleId` the seller is ignored and stored null; with neither: ROUTE_NEEDS_OWNER.
 */
export const createRouteSchema = z.object({
  name: z.string().trim().min(1).max(80),
  sellerId: id.optional(),
  vehicleId: id.optional(),
  weekdays,
  active: z.boolean().default(true),
  /** The route's canal (phase 40c): a live client segment of the company; null = none. */
  segmentId: id.nullable().optional(),
});
export type CreateRouteInput = z.infer<typeof createRouteSchema>;

export const updateRouteSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    sellerId: id.nullable(),
    /** A vehicle clears the seller; null goes back to a seller route (give `sellerId`). */
    vehicleId: id.nullable(),
    weekdays,
    active: z.boolean(),
    /** The canal; null removes it. */
    segmentId: id.nullable(),
  })
  .partial()
  .strict();
export type UpdateRouteInput = z.infer<typeof updateRouteSchema>;

/**
 * The whole ordered list of stops; replaces the previous one.
 *
 * `baseClientIds` is the list the caller read before changing it. When given, the save is
 * refused with `ROUTE_STOPS_CHANGED` if the route no longer holds exactly that list: a
 * replace built on a stale read would silently undo what another planner just saved
 * (REPORT-35, A-7). Omitted = replace whatever is there, as before phase 35.
 */
export const setRouteStopsSchema = z.object({
  clientIds: z
    .array(id)
    .max(300)
    .refine((ids) => new Set(ids).size === ids.length, { message: 'duplicate_client' }),
  baseClientIds: z.array(id).max(300).optional(),
});
export type SetRouteStopsInput = z.infer<typeof setRouteStopsSchema>;

export const routeListQuerySchema = z.object({
  sellerId: id.optional(),
  vehicleId: id.optional(),
  /** Only routes that run on this weekday. */
  weekday: z.coerce.number().int().min(0).max(6).optional(),
  /** Phase 41c, the wilaya filter: routes whose truck is in one of these wilayas. */
  wilayaCodes: wilayaCodesQuery,
});
export type RouteListQuery = z.infer<typeof routeListQuerySchema>;

export interface RouteStopDto {
  position: number;
  client: {
    id: string;
    code: string;
    name: string;
    commune: string | null;
    phone: string | null;
    /** The client's saved point (phase 17), for the map picker (phase 35). */
    lat: number | null;
    lng: number | null;
  };
}

/** The truck a tournée is planned for, with who drives it today. */
export interface RouteVehicleDto extends VehicleRef {
  wilayaCode: number | null;
  type: VehicleTypeRef | null;
  driver: UserRef | null;
}

/** The canal of a route (phase 40c, decision 17): one of the company's client segments. */
export interface RouteSegmentRef {
  id: string;
  code: string;
  name: string;
}

export interface RouteDto {
  id: string;
  name: string;
  segment: RouteSegmentRef | null;
  /** Null on a vehicle route (phase 36). */
  seller: UserRef | null;
  /** Null on an old seller route. */
  vehicle: RouteVehicleDto | null;
  weekdays: number[];
  active: boolean;
  stopCount: number;
  /** Filled on the detail, empty in lists. */
  stops: RouteStopDto[];
  /**
   * Where "Ordonner par proximité" starts (phase 35): the dépôt of the route's seller when it
   * has a point. Filled on the detail, null in lists.
   */
  start: { lat: number; lng: number } | null;
}

// ---------------------------------------------------------------- seller today

export interface TodayStopDto {
  routeId: string;
  position: number;
  client: {
    id: string;
    code: string;
    name: string;
    phone: string | null;
    address: string | null;
    commune: string | null;
    /** Saved point (phase 17), for the day's map (phase 35). */
    lat: number | null;
    lng: number | null;
  };
  balance: string;
  lastVisit: {
    id: string;
    outcome: VisitOutcomeValue;
    reason: NoSaleReasonValue | null;
    startedAt: string;
  } | null;
  lastSale: { id: string; number: string | null; totalTtc: string; validatedAt: string } | null;
  /** A visit was recorded for this client today (Algiers day). */
  visitedToday: boolean;
  /** The caller's latest documents for this client today, to link to the visit. */
  today: { saleId: string | null; orderId: string | null; paymentId: string | null };
}

export interface TodayDto {
  /** Algiers day, `YYYY-MM-DD`. */
  day: string;
  weekday: number;
  /** The truck the caller drives now (phase 36); its tournées are his today. */
  vehicle: (VehicleRef & { wilayaCode: number | null }) | null;
  routes: { id: string; name: string; segment: RouteSegmentRef | null }[];
  /** A client on two of today's routes appears once, at his first route. */
  stops: TodayStopDto[];
  planned: number;
  visited: number;
}

// ---------------------------------------------------------------- dated routes (phase 40c)

/** A real calendar day, `YYYY-MM-DD`. */
export const routeDaySchema = z.iso.date();

/** The longest span of one `GET /me/routes`. */
export const MY_ROUTES_MAX_DAYS = 92;

export const myRoutesQuerySchema = z
  .object({
    from: routeDaySchema,
    to: routeDaySchema,
    /** The last date of the previous page: this page holds the dates before it. */
    cursor: routeDaySchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(31),
  })
  .superRefine((q, ctx) => {
    if (q.from > q.to) {
      ctx.addIssue({ code: 'custom', message: 'from_after_to', path: ['to'] });
    } else if (rangeLength(q) > MY_ROUTES_MAX_DAYS) {
      ctx.addIssue({ code: 'custom', message: 'span_too_long', path: ['to'] });
    }
  });
export type MyRoutesQuery = z.infer<typeof myRoutesQuerySchema>;

const dayOverrideItem = z.object({
  clientId: id,
  action: z.enum(ROUTE_DAY_ACTIONS),
  /** ADD only: the template position it goes before; null = at the end of the day. */
  position: z.number().int().min(1).max(32767).nullable().default(null),
});

const uniqueClients = (list: { clientId: string }[]) =>
  new Set(list.map((o) => o.clientId)).size === list.length;

/**
 * The whole list of changes of one day; replaces the previous one. The order of the list
 * is the order new ADDs without a position are shown in.
 *
 * `base` is the list the caller read before changing it. When given, the save is refused
 * with `ROUTE_STOPS_CHANGED` if the day no longer holds exactly those changes.
 */
export const putRouteDayOverridesSchema = z.object({
  overrides: z
    .array(
      dayOverrideItem.refine((o) => o.position === null || o.action === RouteDayAction.ADD, {
        message: 'position_add_only',
        path: ['position'],
      }),
    )
    .max(600)
    .refine(uniqueClients, { message: 'duplicate_client' }),
  base: z.array(dayOverrideItem).max(600).optional(),
});
export type PutRouteDayOverridesInput = z.infer<typeof putRouteDayOverridesSchema>;

export const routeDayCandidatesQuerySchema = z.object({
  search: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type RouteDayCandidatesQuery = z.infer<typeof routeDayCandidatesQuerySchema>;

export interface RouteDayClientRef {
  id: string;
  code: string;
  name: string;
  commune: string | null;
  communeCode: number | null;
}

/** Stops of a day: planned, of those visited, of those with a sale or a commande. */
export interface DayCountsDto {
  planned: number;
  visited: number;
  productive: number;
}

export interface MyRouteDayRouteDto extends DayCountsDto {
  id: string;
  name: string;
  segment: RouteSegmentRef | null;
}

/**
 * One date of `GET /me/routes`. The day's totals count a client once per truck (or per
 * seller on an old route), like the phase 37 statistics, so they can be less than the sum
 * of the routes when a client is on two of them.
 */
export interface MyRouteDayDto extends DayCountsDto {
  date: string;
  weekday: number;
  routes: MyRouteDayRouteDto[];
}

export interface MyRouteDayPage {
  /** Newest first. Only the dates with at least one route. */
  items: MyRouteDayDto[];
  nextCursor: string | null;
}

export interface RouteDayStopDto {
  /** 1-based rank in the day's plan; null off plan. */
  position: number | null;
  client: RouteDayClientRef;
  status: DayStopStatus;
  /** NO_SALE only. */
  reason: NoSaleReasonValue | null;
  /** Visited without a sale or a commande, but a versement was taken. */
  paymentOnly: boolean;
  /** Added for this day only. */
  added: boolean;
  /** Visited that day without being planned. */
  offPlan: boolean;
}

/** One day of one route. The counts are those of `stops`; off-plan visits are apart. */
export interface RouteDayViewDto extends DayCountsDto {
  date: string;
  weekday: number;
  route: {
    id: string;
    name: string;
    segment: RouteSegmentRef | null;
    vehicle: VehicleRef | null;
    seller: UserRef | null;
  };
  /** The route runs that day: its weekday, active, and live then. */
  runs: boolean;
  /** The caller may change this day now (a planner, today or later, a day it runs). */
  editable: boolean;
  stops: RouteDayStopDto[];
  /** Template stops taken off for this day; `position` is the template's. */
  removed: { position: number; client: RouteDayClientRef }[];
  offPlan: RouteDayStopDto[];
}

export interface RouteDayOverrideDto {
  client: RouteDayClientRef;
  action: RouteDayAction;
  position: number | null;
  createdBy: UserRef | null;
  createdAt: string;
}

export interface RouteDayOverridesDto {
  date: string;
  runs: boolean;
  editable: boolean;
  overrides: RouteDayOverrideDto[];
}

/** The clients a planner may add to this day (his scope, the zone, not already planned). */
export interface RouteDayCandidatesDto {
  items: RouteDayClientRef[];
}

// ---------------------------------------------------------------- visits

export const createVisitSchema = z
  .object({
    clientId: id,
    routeId: id.nullable().default(null),
    /** Office roles may record for a seller; a SELLER always records his own. */
    sellerId: id.optional(),
    startedAt: z.iso.datetime({ offset: true }),
    endedAt: z.iso.datetime({ offset: true }).nullable().default(null),
    outcome: z.enum(VISIT_OUTCOMES),
    reason: z.enum(NO_SALE_REASONS).nullable().default(null),
    note: optionalText(255),
    saleId: id.nullable().default(null),
    orderId: id.nullable().default(null),
    paymentId: id.nullable().default(null),
    /** This visit replaces an earlier one (never edited in place). */
    correctsVisitId: id.nullable().default(null),
    /** Device position (phase 17, GEO_CHECK); ignored when the module is off. */
    geo: geoInputSchema.optional(),
    /** Recorded on a phone first (phase 47). */
    offline: offlineInputSchema.optional(),
  })
  .superRefine((v, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', message, path: [path] });
    if (v.outcome === VisitOutcome.NO_SALE) {
      if (!v.reason) issue('reason', 'reason_required');
      if (v.reason === NoSaleReason.OTHER && !v.note) issue('note', 'note_required');
    } else if (v.reason) {
      issue('reason', 'reason_no_sale_only');
    }
    // The document behind the outcome, so reports and bonuses count real sales.
    if (v.outcome === VisitOutcome.SALE && !v.saleId) issue('saleId', 'sale_required');
    if (v.outcome === VisitOutcome.ORDER && !v.orderId) issue('orderId', 'order_required');
    if (v.outcome === VisitOutcome.PAYMENT_ONLY && !v.paymentId) {
      issue('paymentId', 'payment_required');
    }
    if (v.endedAt && v.endedAt < v.startedAt) issue('endedAt', 'ends_before_start');
  });
export type CreateVisitInput = z.infer<typeof createVisitSchema>;

export const visitListQuerySchema = z.object({
  sellerId: id.optional(),
  /** The truck frozen on the visit (phase 36). */
  vehicleId: id.optional(),
  clientId: id.optional(),
  from: dateString.optional(),
  to: dateString.optional(),
  cursor: id.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type VisitListQuery = z.infer<typeof visitListQuerySchema>;

export interface VisitDto {
  id: string;
  seller: UserRef;
  client: { id: string; code: string; name: string };
  routeId: string | null;
  /** The truck the seller drove at `startedAt` (phase 36); null = none or unknown. */
  vehicle: VehicleRef | null;
  startedAt: string;
  endedAt: string | null;
  outcome: VisitOutcomeValue;
  reason: NoSaleReasonValue | null;
  note: string | null;
  saleId: string | null;
  orderId: string | null;
  paymentId: string | null;
  correctsVisitId: string | null;
  /** A later visit corrects this one: it no longer counts. */
  corrected: boolean;
  createdAt: string;
  /** Only on the create response (phase 17). */
  geoCheck?: GeoCheckResultDto | null;
}

export interface VisitPage {
  items: VisitDto[];
  nextCursor: string | null;
}

// ---------------------------------------------------------------- bons de commande

const orderFields = {
  clientId: id,
  /** Office roles pick the seller; a SELLER's orders are always his. */
  sellerId: id.nullable().optional(),
  /** Dépôt to deliver from. null = decided at delivery (livreur's truck, else MAIN). */
  warehouseId: id.nullable().default(null),
  requestedDate: dateString.nullable().default(null),
  note: optionalText(255),
  lines: z.array(saleLineInputSchema).max(300),
};

export const createOrderSchema = z.object(orderFields);
export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const updateOrderSchema = z.object({ ...orderFields, version: z.number().int().min(1) });
export type UpdateOrderInput = z.infer<typeof updateOrderSchema>;

/**
 * Who delivers a confirmed order: a person (`livreurId`), or a delivery truck (phase 36):
 * then the livreur is the truck's driver, and the order follows the truck when he changes.
 * A `livreurId` alone clears the truck; both null clear everything.
 */
export const assignLivreurSchema = z
  .object({
    livreurId: id.nullable().optional(),
    deliveryVehicleId: id.nullable().optional(),
  })
  .refine((a) => a.livreurId !== undefined || a.deliveryVehicleId !== undefined, {
    message: 'livreur_or_vehicle_required',
    path: ['livreurId'],
  });
export type AssignLivreurInput = z.infer<typeof assignLivreurSchema>;

/** The delivery truck of a pré-vendeur (phase 40d); null = none. */
export const setLinkedVehicleSchema = z.object({ vehicleId: id.nullable() });
export type SetLinkedVehicleInput = z.infer<typeof setLinkedVehicleSchema>;

/** A pré-vendeur's delivery truck, with who drives it now. */
export interface LinkedVehicleRef {
  id: string;
  name: string;
  driver: UserRef | null;
}

export interface LinkedVehicleDto {
  /** The pré-vendeur. */
  userId: string;
  /** null = none, or the truck linked before is archived or switched off. */
  linkedVehicle: LinkedVehicleRef | null;
}

export const cancelOrderSchema = z.object({ reason });
export type CancelOrderInput = z.infer<typeof cancelOrderSchema>;

export const deliverOrderSchema = z.object({
  /** Quantity actually delivered per line, in the line's unit. Omitted line = 0. */
  lines: z
    .array(
      z.object({
        orderLineId: id,
        qty: quantityString({ positive: false }).transform(normalizeDecimal),
      }),
    )
    .min(1)
    .max(300)
    .refine((ls) => new Set(ls.map((l) => l.orderLineId)).size === ls.length, {
      message: 'duplicate_line',
    }),
  paidAmount: amountString.transform(normalizeDecimal).default('0'),
  paymentMode: z.enum(PAYMENT_MODES).default('ESPECES'),
  forceCredit: z.boolean().default(false),
  /** Empties the client hands back at delivery (phase 20, PACKAGING). */
  packagingReturned: packagingReturnedSchema,
  /**
   * Device position when the BL is validated (phase 39, A3; GEO_CHECK), checked like a
   * van sale: field roles only, FLAG / BLOCK per the tenant.
   */
  geo: geoInputSchema.optional(),
});
export type DeliverOrderInput = z.infer<typeof deliverOrderSchema>;

export const orderListQuerySchema = z.object({
  status: z.enum(ORDER_STATUSES).optional(),
  sellerId: id.optional(),
  livreurId: id.optional(),
  /** The prévendeur's truck when the order was taken (phase 36). */
  vehicleId: id.optional(),
  /** The truck that delivers / delivered it (phase 36). */
  deliveryVehicleId: id.optional(),
  clientId: id.optional(),
  /** Only this dépôt (phase 24); one outside the user's reach gives nothing. */
  warehouseId: id.optional(),
  /**
   * "À assigner" (phase 40d): confirmed commandes with neither a livreur nor a delivery
   * truck, or on a delivery truck switched off or archived. Same visibility as the list.
   */
  toAssign: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  /** Requested delivery date range. */
  from: dateString.optional(),
  to: dateString.optional(),
  /** Confirmed between these Algiers days (phase 37, the statistics' drill-down). */
  confirmedFrom: dateString.optional(),
  confirmedTo: dateString.optional(),
  /** Phase 41c, the wilaya filter: orders of clients in one of these wilayas. */
  wilayaCodes: wilayaCodesQuery,
  cursor: id.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type OrderListQuery = z.infer<typeof orderListQuerySchema>;

export interface OrderLineDto {
  id: string;
  position: number;
  productId: string;
  reference: string;
  designation: string;
  unitId: string;
  unitCode: string;
  factorToBase: string;
  qty: string;
  qtyBase: string;
  unitPriceHt: string;
  discountPct: string;
  tvaRate: string;
  lineHt: string;
  qtyDelivered: string | null;
  qtyNotDelivered: string | null;
  /** A free line (UG) of a promotion, priced 0 (phase 20). */
  isFree: boolean;
  promotion: { id: string; name: string } | null;
  freeOfPosition: number | null;
  /** Stock available now in the delivery dépôt (base unit), for information only. */
  availableBase: string;
}

export interface OrderDto {
  id: string;
  number: string | null;
  status: OrderStatus;
  client: { id: string; code: string; name: string; phone: string | null };
  seller: UserRef | null;
  livreur: UserRef | null;
  /** The prévendeur's truck at creation, and the delivery truck (phase 36). */
  vehicle: VehicleRef | null;
  deliveryVehicle: VehicleRef | null;
  /**
   * "À assigner", by the rule of the list's `toAssign` filter. With a delivery truck on the
   * order, it says that truck is switched off or archived.
   */
  toAssign: boolean;
  warehouse: { id: string; name: string } | null;
  requestedDate: string | null;
  note: string | null;
  /** The tenant's TVA regime when the order was last priced. */
  assujettiTva: boolean;
  totalHt: string;
  totalTva: string;
  totalTtc: string;
  sale: { id: string; number: string | null } | null;
  cancelReason: string | null;
  createdAt: string;
  confirmedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  version: number;
  lines: OrderLineDto[];
}

export interface OrderSummaryDto {
  id: string;
  number: string | null;
  status: OrderStatus;
  client: { id: string; code: string; name: string };
  seller: UserRef | null;
  livreur: UserRef | null;
  deliveryVehicle: VehicleRef | null;
  requestedDate: string | null;
  totalTtc: string;
  lineCount: number;
  /** Lines whose ordered quantity is above the dépôt's stock right now. */
  shortLines: number;
  sale: { id: string; number: string | null } | null;
  createdAt: string;
}

export interface OrderPage {
  items: OrderSummaryDto[];
  nextCursor: string | null;
}

/** Who can be put on an order to deliver it. */
export interface DelivererDto {
  id: string;
  fullName: string;
  role: 'LIVREUR' | 'SELLER';
}

export interface DeliverOrderResultDto {
  order: OrderDto;
  sale: { id: string; number: string | null; totalTtc: string };
  warnings: SaleWarning[];
  change: string;
  /** The position check of the delivery (phase 39, A3); absent when not checked. */
  geoCheck?: GeoCheckResultDto | null;
}

// ---------------------------------------------------------------- livreur's day (phase 40d)

export const meDeliveriesQuerySchema = z.object({
  /** Delivery date, Algiers day; omitted = today. */
  date: routeDaySchema.optional(),
});
export type MeDeliveriesQuery = z.infer<typeof meDeliveriesQuerySchema>;

export interface MeDeliveryOrderDto {
  id: string;
  number: string | null;
  status: 'CONFIRMED' | 'DELIVERED';
  /**
   * The client's 1-based rank in the pré-vendeur's route of the day the order was
   * confirmed; null = not on it (those come after, by confirmation time).
   */
  position: number | null;
  /** The delivery date (Algiers day); null on the undated ones. */
  requestedDate: string | null;
  /** Who took the commande, pré-vendeur or not; null = no seller on it. */
  seller: UserRef | null;
  client: {
    id: string;
    code: string;
    name: string;
    phone: string | null;
    address: string | null;
    commune: string | null;
    lat: number | null;
    lng: number | null;
  };
  totalHt: string;
  totalTva: string;
  totalTtc: string;
  lineCount: number;
  confirmedAt: string | null;
  deliveredAt: string | null;
  deliveryVehicle: VehicleRef | null;
  sale: { id: string; number: string | null } | null;
}

export interface MeDeliveriesGroupDto {
  /**
   * null = the orders of every other seller (and without one), after the pré-vendeurs;
   * also on the late and undated groups, which mix them all.
   */
  preVendeur: UserRef | null;
  /**
   * The confirmed orders whose delivery date has passed: today only, always the first
   * group, oldest date first (their `position` is null).
   */
  late: boolean;
  /** The confirmed orders without a delivery date: today only, always the last group. */
  undated: boolean;
  orderCount: number;
  totalTtc: string;
  orders: MeDeliveryOrderDto[];
}

/**
 * `GET /me/deliveries`: what the caller delivers on one date, per pré-vendeur. The counts
 * and the total cover every group, the late and undated ones too.
 */
export interface MeDeliveriesDto {
  date: string;
  orderCount: number;
  /** Of `orderCount`, those already delivered. */
  deliveredCount: number;
  /** Sum of the commandes (what was ordered, not what was delivered). */
  totalTtc: string;
  groups: MeDeliveriesGroupDto[];
}

// ---------------------------------------------------------------- clôture de tournée

export const openSellerSessionSchema = z.object({
  sellerId: id,
  /** Algiers day; omitted = today. */
  date: dateString.optional(),
});
export type OpenSellerSessionInput = z.infer<typeof openSellerSessionSchema>;

export const closeSellerSessionSchema = z.object({
  handedCash: amountString.transform(normalizeDecimal),
  note: optionalText(255),
});
export type CloseSellerSessionInput = z.infer<typeof closeSellerSessionSchema>;

/** A correction after closing: a new row, the closed session never changes. */
export const adjustSellerSessionSchema = z.object({
  /** The amount counted again, if it changed. */
  handedCash: amountString.transform(normalizeDecimal).nullable().default(null),
  note: reason,
});
export type AdjustSellerSessionInput = z.infer<typeof adjustSellerSessionSchema>;

export const sellerSessionListQuerySchema = z.object({ date: dateString.optional() });
export type SellerSessionListQuery = z.infer<typeof sellerSessionListQuerySchema>;

export interface ExpectedCashDto {
  /** Cash part of the sales he collected himself. */
  fromSales: string;
  /** Cash versements he collected. */
  fromVersements: string;
  total: string;
}

export interface SellerSessionAdjustmentDto {
  id: string;
  handedCash: string | null;
  ecart: string | null;
  note: string | null;
  by: UserRef | null;
  at: string;
}

export interface SellerSessionDto {
  id: string;
  seller: UserRef;
  date: string;
  status: SellerSessionStatus;
  warehouse: { id: string; name: string } | null;
  /** Frozen at closing; computed live while OPEN. */
  expected: ExpectedCashDto;
  handedCash: string | null;
  ecart: string | null;
  note: string | null;
  closedBy: UserRef | null;
  closedAt: string | null;
  adjustments: SellerSessionAdjustmentDto[];
}

/** One line of the clôture screen: a seller and his day, session or not. */
export interface SellerDayDto {
  seller: UserRef;
  date: string;
  session: SellerSessionDto | null;
  /** Live figure (same rule as at closing). */
  expected: ExpectedCashDto;
  vehicle: { id: string; name: string } | null;
}

export interface VehicleStockLineDto {
  productId: string;
  reference: string;
  designation: string;
  unitId: string;
  unitCode: string;
  qtyBase: string;
}

// ---------------------------------------------------------------- my day (phase 39, A2)

/**
 * A validated chargement / déchargement of the caller's truck today, as the road roles
 * see it in the app: number, time and quantities only (no CUMP, no value).
 */
export interface MeDayTransferDto {
  id: string;
  number: string | null;
  type: 'LOAD' | 'UNLOAD';
  validatedAt: string;
  from: { id: string; name: string };
  to: { id: string; name: string };
  /** In the unit that was typed (`qty`) and in the base unit (`qtyBase`). */
  lines: StockTransferLineDto[];
}

/**
 * `GET /me/day`: the caller's own day on the road (SELLER, LIVREUR, a SUPERVISOR for
 * himself). `/seller-sessions` is for planners and `/stock-transfers` needs
 * STOCK_TRANSFER; this is the read-only view of the same facts for one user.
 */
export interface MeDayDto {
  /** Algiers day, `YYYY-MM-DD`. */
  day: string;
  /** The truck the caller drives now; null = none. */
  vehicle: (VehicleRef & { wilayaCode: number | null }) | null;
  /** His session of today (open or closed), if one was opened. */
  session: SellerSessionDto | null;
  /** Live expected cash, the clôture's rule (frozen figures once the session is closed). */
  expected: ExpectedCashDto;
  /** What is on the truck now, in the base unit. Empty without a truck. */
  stock: VehicleStockLineDto[];
  /** Today's validated LOAD / UNLOAD of that truck, oldest first. Empty without a truck. */
  transfers: MeDayTransferDto[];
}

export interface SellerSessionCloseResultDto {
  session: SellerSessionDto;
  /** What is left on the truck, to offer a déchargement. Empty without a truck. */
  vehicleStock: VehicleStockLineDto[];
}

// ---------------------------------------------------------------- reports

export const tourneeReportQuerySchema = z
  .object({
    from: dateString,
    to: dateString,
    sellerId: id.optional(),
    /** `vehicle` (phase 36): one row per truck, from the truck frozen on each operation. */
    by: z.enum(['seller', 'vehicle']).default('seller'),
    vehicleId: id.optional(),
  })
  .refine((q) => q.from <= q.to, { message: 'from_after_to', path: ['to'] });
export type TourneeReportQuery = z.infer<typeof tourneeReportQuerySchema>;

export interface TourneeReportRowDto {
  seller: UserRef;
  /** Stops of the seller's routes, summed over each day of the period. */
  plannedStops: number;
  visitedStops: number;
  /** visitedStops / plannedStops, 0..1; null without planned stops. */
  visitRate: number | null;
  visits: number;
  /** Visits with a sale or an order. */
  productiveVisits: number;
  /** productiveVisits / visits, 0..1; null without visits. */
  strikeRate: number | null;
  noSale: Record<NoSaleReasonValue, number>;
  orders: number;
  ordersTtc: string;
  delivered: number;
  deliveredTtc: string;
  /** Order lines delivered short (rupture). */
  shortLines: number;
  closings: number;
  /** Sum of the écarts of his closed sessions (adjustments included). */
  ecart: string;
}

/** The same figures per truck; `vehicle` null = operations whose truck is not known. */
export type TourneeVehicleReportRowDto = Omit<TourneeReportRowDto, 'seller'> & {
  vehicle: VehicleRef | null;
};

export interface TourneeReportDto {
  from: string;
  to: string;
  /** Filled with `by=seller` (the default). */
  rows: TourneeReportRowDto[];
  /** Filled with `by=vehicle` (phase 36). */
  vehicleRows: TourneeVehicleReportRowDto[];
}
