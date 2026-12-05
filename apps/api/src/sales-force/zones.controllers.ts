import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  type AssignSellerZoneInput,
  assignSellerZoneSchema,
  type ChangeZoneHolderInput,
  changeZoneHolderSchema,
  type CreateZoneInput,
  createZoneSchema,
  Feature,
  Permission,
  Role,
  type SellerZoneAssignmentDto,
  type SellerZoneAssignmentPage,
  TEAM_LEAD_ROLES,
  type UpdateZoneInput,
  updateZoneSchema,
  type ZoneAssignmentQuery,
  zoneAssignmentQuerySchema,
  type ZoneDto,
  type ZoneHolderChangeDto,
  type MyWilayasDto,
  type ZoneHolderHistoryDto,
  type ZoneListQuery,
  zoneListQuerySchema,
} from '@erp/shared';
import type { CurrentUserInfo } from '../auth/auth.types';
import { CurrentUser, RequireFeature, RequirePermission, Roles } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Idempotent } from '../idempotency/idempotent.decorator';
import { ScopeService } from './scope.service';
import { SellerZonesService } from './seller-zones.service';
import { ZonesService } from './zones.service';

const MANAGERS = [Role.OWNER, Role.MANAGER];
/** Who reads zones and assigns sellers: the office and the team leads. */
const LEADS = [...MANAGERS, ...TEAM_LEAD_ROLES];

/**
 * The wilayas the caller may filter lists on (phase 41c): the company's for the office, those
 * of his posts for a team lead (`ScopeService.wilayasOf`, as the statistics' own list). Any
 * other role (seller, livreur, cashier...) gets an empty list: the filter is a screen of
 * responsables and must not tell them where the company works.
 */
@Controller('wilayas')
export class WilayasController {
  constructor(private readonly scope: ScopeService) {}

  @Get('mine')
  async mine(@CurrentUser() user: CurrentUserInfo): Promise<MyWilayasDto> {
    if (!LEADS.includes(user.role)) return { wilayaCodes: [] };
    return { wilayaCodes: await this.scope.wilayasOf(user) };
  }
}

/** Field zones (phase 40b). A team lead reads his own; only the office writes. */
@Controller('field-zones')
@RequireFeature(Feature.SALES_FORCE)
export class FieldZonesController {
  constructor(private readonly zones: ZonesService) {}

  @Get()
  @Roles(...LEADS)
  list(
    @Query(new ZodValidationPipe(zoneListQuerySchema)) query: ZoneListQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<ZoneDto[]> {
    return this.zones.list(user, query);
  }

  @Get(':id')
  @Roles(...LEADS)
  get(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<ZoneDto> {
    return this.zones.get(id, user);
  }

  /** The holdings of a post, newest first (phase 41c). */
  @Get(':id/holders')
  @Roles(...LEADS)
  holders(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<ZoneHolderHistoryDto[]> {
    return this.zones.history(id, user);
  }

  @Post()
  @Roles(...MANAGERS)
  create(
    @Body(new ZodValidationPipe(createZoneSchema)) body: CreateZoneInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<ZoneDto> {
    return this.zones.create(body, user);
  }

  @Put(':id')
  @Roles(...MANAGERS)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateZoneSchema)) body: UpdateZoneInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<ZoneDto> {
    return this.zones.update(id, body, user);
  }

  /**
   * Who holds the post from now on (phase 41a); null leaves it vacant. Moves the post's
   * team with it. The office only, like every zone write of 40b, and with the users
   * permission, since the team's managers change (04s S2).
   */
  @Post(':id/holder')
  @Roles(...MANAGERS)
  @RequirePermission(Permission.USERS_MANAGE)
  @Idempotent()
  @HttpCode(HttpStatus.OK)
  changeHolder(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(changeZoneHolderSchema)) body: ChangeZoneHolderInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<ZoneHolderChangeDto> {
    return this.zones.changeHolder(id, body, user);
  }

  @Delete(':id')
  @Roles(...MANAGERS)
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.zones.remove(id);
  }
}

/** Where a seller or pré-vendeur works (phase 40b). */
@Controller('users')
@RequireFeature(Feature.SALES_FORCE)
export class SellerZonesController {
  constructor(private readonly assignments: SellerZonesService) {}

  @Post(':id/zone-assignment')
  @Roles(...LEADS)
  assign(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(assignSellerZoneSchema)) body: AssignSellerZoneInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<SellerZoneAssignmentDto> {
    return this.assignments.assign(id, body, user);
  }

  /** His own history, or that of someone the caller leads (checked in the service). */
  @Get(':id/zone-assignments')
  history(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(zoneAssignmentQuerySchema)) query: ZoneAssignmentQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<SellerZoneAssignmentPage> {
    return this.assignments.history(id, query, user);
  }
}
