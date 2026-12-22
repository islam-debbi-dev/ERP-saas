import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  type AdjustSellerSessionInput,
  adjustSellerSessionSchema,
  type AssignLivreurInput,
  type ConvertRoutesResultDto,
  assignLivreurSchema,
  type CancelOrderInput,
  cancelOrderSchema,
  type CloseSellerSessionInput,
  closeSellerSessionSchema,
  type CreateOrderInput,
  createOrderSchema,
  type CreateRouteInput,
  createRouteSchema,
  type CreateVisitInput,
  createVisitSchema,
  type DelivererDto,
  type DeliverOrderInput,
  type DeliverOrderResultDto,
  deliverOrderSchema,
  Feature,
  type MeDayDto,
  type MeDeliveriesDto,
  type MeDeliveriesQuery,
  meDeliveriesQuerySchema,
  type OpenSellerSessionInput,
  openSellerSessionSchema,
  type OrderDto,
  type OrderListQuery,
  orderListQuerySchema,
  type OrderPage,
  Role,
  type RouteDto,
  type RouteListQuery,
  routeListQuerySchema,
  type SellerDayDto,
  type SellerSessionCloseResultDto,
  type SellerSessionDto,
  type SellerSessionListQuery,
  sellerSessionListQuerySchema,
  type SetRouteStopsInput,
  setRouteStopsSchema,
  type TodayDto,
  type TourneeReportDto,
  type TourneeReportQuery,
  tourneeReportQuerySchema,
  type UpdateOrderInput,
  updateOrderSchema,
  type UpdateRouteInput,
  updateRouteSchema,
  type VisitDto,
  type VisitListQuery,
  visitListQuerySchema,
  type VisitPage,
  FIELD_SELLER_ROLES,
  TEAM_LEAD_ROLES,
  type MyRouteDayPage,
  type MyRoutesQuery,
  myRoutesQuerySchema,
  type PutRouteDayOverridesInput,
  putRouteDayOverridesSchema,
  type RouteDayCandidatesDto,
  type RouteDayCandidatesQuery,
  routeDayCandidatesQuerySchema,
  type RouteDayOverridesDto,
  routeDaySchema,
  type RouteDayViewDto,
} from '@erp/shared';
import type { CurrentUserInfo } from '../auth/auth.types';
import { CurrentUser, RequireFeature, Roles } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Idempotent } from '../idempotency/idempotent.decorator';
import { DeliveriesService } from './deliveries.service';
import { OrdersService } from './orders.service';
import { RouteDaysService } from './route-days.service';
import { RoutesService } from './routes.service';
import { SellerSessionsService } from './seller-sessions.service';
import { PLANNERS } from './tournee-scope';
import { TourneeReportsService } from './tournee-reports.service';
import { OfflineMeta, type OfflineMetaInfo } from '../offline/offline-operation';
import { VisitsService } from './visits.service';

/** Who takes orders and records visits. */
const SELLERS = [...PLANNERS, ...FIELD_SELLER_ROLES];
/** Who hands over the goods of an order (it makes a BL): never a pré-vendeur. */
const DELIVERERS = [...PLANNERS, Role.SELLER, Role.LIVREUR];
/** Whose day of deliveries it is: those an order is given to. */
const ON_DELIVERY = [Role.LIVREUR, Role.SELLER];

@Controller('routes')
@RequireFeature(Feature.TOURNEES)
export class RoutesController {
  constructor(
    private readonly routes: RoutesService,
    private readonly days: RouteDaysService,
  ) {}

  @Get()
  list(
    @Query(new ZodValidationPipe(routeListQuerySchema)) query: RouteListQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<RouteDto[]> {
    return this.routes.list(query, user);
  }

  @Get(':id')
  get(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<RouteDto> {
    return this.routes.get(id, user);
  }

  @Post()
  @Roles(...PLANNERS)
  create(
    @Body(new ZodValidationPipe(createRouteSchema)) body: CreateRouteInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<RouteDto> {
    return this.routes.create(body, user);
  }

  @Patch(':id')
  @Roles(...PLANNERS)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateRouteSchema)) body: UpdateRouteInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<RouteDto> {
    return this.routes.update(id, body, user);
  }

  /** Every seller route whose seller drives a truck becomes a vehicle route (phase 36). */
  @Post('convert-to-vehicle')
  @Roles(...PLANNERS)
  @HttpCode(HttpStatus.OK)
  @Idempotent()
  convertAll(@CurrentUser() user: CurrentUserInfo): Promise<ConvertRoutesResultDto> {
    return this.routes.convertAllToVehicle(user);
  }

  /** "Convertir en tournée véhicule": the route goes to the truck its seller drives now. */
  @Post(':id/convert-to-vehicle')
  @Roles(...PLANNERS)
  @HttpCode(HttpStatus.OK)
  @Idempotent()
  convert(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<RouteDto> {
    return this.routes.convertToVehicle(id, user);
  }

  @Put(':id/stops')
  @Roles(...PLANNERS)
  setStops(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(setRouteStopsSchema)) body: SetRouteStopsInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<RouteDto> {
    return this.routes.setStops(id, body, user);
  }

  /** One day of the route (phase 40c): its plan, what happened, the off-plan visits. */
  @Get(':id/days/:date')
  @Roles(...PLANNERS)
  day(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('date', new ZodValidationPipe(routeDaySchema)) date: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<RouteDayViewDto> {
    return this.days.routeDay(id, date, user);
  }

  @Get(':id/days/:date/overrides')
  @Roles(...PLANNERS)
  overrides(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('date', new ZodValidationPipe(routeDaySchema)) date: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<RouteDayOverridesDto> {
    return this.days.overrides(id, date, user);
  }

  @Put(':id/days/:date/overrides')
  @Roles(...PLANNERS)
  setOverrides(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('date', new ZodValidationPipe(routeDaySchema)) date: string,
    @Body(new ZodValidationPipe(putRouteDayOverridesSchema)) body: PutRouteDayOverridesInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<RouteDayOverridesDto> {
    return this.days.setOverrides(id, date, body, user);
  }

  /** The clients that may be added to this day: the planner's, in the zone, not planned. */
  @Get(':id/days/:date/candidates')
  @Roles(...PLANNERS)
  candidates(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('date', new ZodValidationPipe(routeDaySchema)) date: string,
    @Query(new ZodValidationPipe(routeDayCandidatesQuerySchema)) query: RouteDayCandidatesQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<RouteDayCandidatesDto> {
    return this.days.candidates(id, date, query, user);
  }

  @Delete(':id')
  @Roles(...PLANNERS)
  @HttpCode(HttpStatus.NO_CONTENT)
  archive(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<void> {
    return this.routes.archive(id, user);
  }
}

@Controller('me')
@RequireFeature(Feature.TOURNEES)
export class MeTodayController {
  constructor(
    private readonly routes: RoutesService,
    private readonly sessions: SellerSessionsService,
    private readonly days: RouteDaysService,
    private readonly deliveries: DeliveriesService,
  ) {}

  /** The livreur's day (phase 40d): what the caller delivers on a date, by pré-vendeur. */
  @Get('deliveries')
  @Roles(...ON_DELIVERY)
  myDeliveries(
    @Query(new ZodValidationPipe(meDeliveriesQuerySchema)) query: MeDeliveriesQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<MeDeliveriesDto> {
    return this.deliveries.myDeliveries(query, user);
  }

  /** The caller's dated routes (phase 40c), newest first. A team lead: his own. */
  @Get('routes')
  @Roles(...FIELD_SELLER_ROLES, ...TEAM_LEAD_ROLES)
  myRoutes(
    @Query(new ZodValidationPipe(myRoutesQuerySchema)) query: MyRoutesQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<MyRouteDayPage> {
    return this.days.myRoutes(query, user);
  }

  @Get('routes/:routeId/days/:date')
  @Roles(...FIELD_SELLER_ROLES, ...TEAM_LEAD_ROLES)
  myDay(
    @Param('routeId', ParseUUIDPipe) routeId: string,
    @Param('date', new ZodValidationPipe(routeDaySchema)) date: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<RouteDayViewDto> {
    return this.days.myDay(routeId, date, user);
  }

  /** The caller's tournée of today (Algiers weekday). */
  @Get('today')
  today(@CurrentUser() user: CurrentUserInfo): Promise<TodayDto> {
    return this.routes.today(user);
  }

  /**
   * The caller's own day on the road (phase 39, A2): truck, session, expected cash, truck
   * stock and today's chargements / déchargements, quantities only. Road roles and a
   * team lead for himself.
   */
  @Get('day')
  @Roles(...FIELD_SELLER_ROLES, Role.LIVREUR, ...TEAM_LEAD_ROLES)
  day(@CurrentUser() user: CurrentUserInfo): Promise<MeDayDto> {
    return this.sessions.myDay(user);
  }
}

/** The dated routes of a member, for his page (phase 40f). One day: `routes/:id/days/:date`. */
@Controller('users')
@RequireFeature(Feature.TOURNEES)
export class MemberRoutesController {
  constructor(private readonly days: RouteDaysService) {}

  @Get(':userId/routes')
  @Roles(...SELLERS)
  memberRoutes(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Query(new ZodValidationPipe(myRoutesQuerySchema)) query: MyRoutesQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<MyRouteDayPage> {
    return this.days.memberRoutes(userId, query, user);
  }
}

@Controller('visits')
@RequireFeature(Feature.TOURNEES)
export class VisitsController {
  constructor(private readonly visits: VisitsService) {}

  @Get()
  list(
    @Query(new ZodValidationPipe(visitListQuerySchema)) query: VisitListQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<VisitPage> {
    return this.visits.list(query, user);
  }

  @Get(':id')
  get(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<VisitDto> {
    return this.visits.get(id, user);
  }

  @Post()
  @Idempotent()
  @Roles(...SELLERS)
  create(
    @Body(new ZodValidationPipe(createVisitSchema)) body: CreateVisitInput,
    @CurrentUser() user: CurrentUserInfo,
    @OfflineMeta() meta: OfflineMetaInfo,
  ): Promise<VisitDto> {
    return this.visits.create(body, user, meta);
  }
}

@Controller('orders')
@RequireFeature(Feature.TOURNEES)
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  list(
    @Query(new ZodValidationPipe(orderListQuerySchema)) query: OrderListQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<OrderPage> {
    return this.orders.list(query, user);
  }

  // Declared before ':id'.
  @Get('deliverers')
  @Roles(...PLANNERS)
  deliverers(@CurrentUser() user: CurrentUserInfo): Promise<DelivererDto[]> {
    return this.orders.deliverers(user);
  }

  @Get(':id')
  get(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<OrderDto> {
    return this.orders.get(id, user);
  }

  @Post()
  @Idempotent()
  @Roles(...SELLERS)
  create(
    @Body(new ZodValidationPipe(createOrderSchema)) body: CreateOrderInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<OrderDto> {
    return this.orders.create(body, user);
  }

  @Put(':id')
  @Roles(...SELLERS)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateOrderSchema)) body: UpdateOrderInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<OrderDto> {
    return this.orders.update(id, body, user);
  }

  @Post(':id/confirm')
  @Idempotent()
  @Roles(...SELLERS)
  @HttpCode(HttpStatus.OK)
  confirm(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<OrderDto> {
    return this.orders.confirm(id, user);
  }

  @Post(':id/cancel')
  @Idempotent()
  @Roles(...SELLERS)
  @HttpCode(HttpStatus.OK)
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(cancelOrderSchema)) body: CancelOrderInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<OrderDto> {
    return this.orders.cancel(id, body.reason, user);
  }

  @Patch(':id/livreur')
  @Roles(...PLANNERS)
  assignLivreur(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(assignLivreurSchema)) body: AssignLivreurInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<OrderDto> {
    return this.orders.assignLivreur(id, body, user);
  }

  @Post(':id/deliver')
  @Idempotent()
  @Roles(...DELIVERERS)
  @HttpCode(HttpStatus.OK)
  deliver(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(deliverOrderSchema)) body: DeliverOrderInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<DeliverOrderResultDto> {
    return this.orders.deliver(id, body, user);
  }
}

@Controller('seller-sessions')
@RequireFeature(Feature.TOURNEES)
@Roles(...PLANNERS)
export class SellerSessionsController {
  constructor(private readonly sessions: SellerSessionsService) {}

  @Get()
  list(
    @Query(new ZodValidationPipe(sellerSessionListQuerySchema)) query: SellerSessionListQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<SellerDayDto[]> {
    return this.sessions.listDay(query.date, user);
  }

  @Get(':id')
  get(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<SellerSessionDto> {
    return this.sessions.get(id, user);
  }

  @Post()
  @Idempotent()
  open(
    @Body(new ZodValidationPipe(openSellerSessionSchema)) body: OpenSellerSessionInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<SellerSessionDto> {
    return this.sessions.open(body, user);
  }

  @Post(':id/close')
  @Idempotent()
  @HttpCode(HttpStatus.OK)
  close(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(closeSellerSessionSchema)) body: CloseSellerSessionInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<SellerSessionCloseResultDto> {
    return this.sessions.close(id, body, user);
  }

  @Post(':id/adjust')
  @Idempotent()
  adjust(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(adjustSellerSessionSchema)) body: AdjustSellerSessionInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<SellerSessionDto> {
    return this.sessions.adjust(id, body, user);
  }
}

@Controller('tournees/reports')
@RequireFeature(Feature.TOURNEES)
@Roles(...SELLERS)
export class TourneeReportsController {
  constructor(private readonly reports: TourneeReportsService) {}

  @Get()
  report(
    @Query(new ZodValidationPipe(tourneeReportQuerySchema)) query: TourneeReportQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<TourneeReportDto> {
    return this.reports.report(query, user);
  }
}
