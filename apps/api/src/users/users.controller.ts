import {
  Body,
  Controller,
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
  type DashboardLayout,
  type DashboardLayoutInput,
  dashboardLayoutInputSchema,
  ErrorCode,
  Feature,
  type InviteResultDto,
  type InviteUserInput,
  type LinkedVehicleDto,
  type LinkedVehicleRef,
  type SetLinkedVehicleInput,
  setLinkedVehicleSchema,
  inviteUserSchema,
  Permission,
  type ResetPasswordInput,
  resetPasswordSchema,
  Role,
  type TeamNodeDto,
  type UpdateUserInput,
  updateUserSchema,
  type UserAccessDto,
  type UserAccessInput,
  userAccessSchema,
  type UserDto,
  type UserPermissionsInput,
  userPermissionsSchema,
  TEAM_LEAD_ROLES,
  sellersQuerySchema,
  type SellersQuery,
  type SellerOptionDto,
} from '@erp/shared';
import type { CurrentUserInfo } from '../auth/auth.types';
import { CurrentUser, RequireFeature, RequirePermission, Roles } from '../auth/decorators';
import { ScopeService } from '../sales-force/scope.service';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { UserAccessService } from './user-access.service';
import { UsersService } from './users.service';

/**
 * Managers see the team; the OWNER (or USERS_MANAGE, phase 24) invites, changes roles and
 * permissions.
 */
@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly access: UserAccessService,
    private readonly scope: ScopeService,
  ) {}

  @Get()
  @RequirePermission(Permission.USERS_VIEW)
  async list(@CurrentUser() user: CurrentUserInfo): Promise<UserDto[]> {
    await this.scope.assertOperates(user, {
      code: ErrorCode.FORBIDDEN,
      message: 'You work in no dépôt',
    });
    return this.users.list();
  }

  @Post('invite')
  @RequirePermission(Permission.USERS_MANAGE)
  invite(
    @Body(new ZodValidationPipe(inviteUserSchema)) body: InviteUserInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<InviteResultDto> {
    return this.users.invite(body, user);
  }

  /** Active users who can be a sale's seller (phase 14, core): the seller pickers. */
  @Get('sellers')
  @Roles(Role.OWNER, Role.MANAGER, ...TEAM_LEAD_ROLES)
  sellers(
    @Query(new ZodValidationPipe(sellersQuerySchema)) query: SellersQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<SellerOptionDto[]> {
    return this.users.sellers(user, query.orderTakers);
  }

  /** The hierarchy as a tree (phase 14); a supervisor sees his own team. */
  @Get('team')
  @Roles(Role.OWNER, Role.MANAGER, ...TEAM_LEAD_ROLES)
  @RequireFeature(Feature.SALES_FORCE)
  team(@CurrentUser() user: CurrentUserInfo): Promise<TeamNodeDto[]> {
    return this.users.team(user);
  }

  /** Phase 33.5: everyone arranges his own dashboard; declared before `:id`. */
  @Get('me/dashboard-layout')
  dashboardLayout(@CurrentUser() user: CurrentUserInfo): Promise<DashboardLayout> {
    return this.users.dashboardLayout(user);
  }

  @Patch('me/dashboard-layout')
  saveDashboardLayout(
    @Body(new ZodValidationPipe(dashboardLayoutInputSchema)) body: DashboardLayoutInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<DashboardLayout> {
    return this.users.saveDashboardLayout(user, body);
  }

  @Get(':id')
  @RequirePermission(Permission.USERS_VIEW)
  async get(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<UserDto> {
    await this.scope.assertOperates(user);
    return this.users.get(id);
  }

  @Put(':id')
  @RequirePermission(Permission.USERS_MANAGE)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateUserSchema)) body: UpdateUserInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<UserDto> {
    return this.users.update(id, body, user);
  }

  /**
   * A pré-vendeur's delivery truck (phase 40d). The office, or his supervisor / chef de
   * zone for a truck he reaches: no USERS_MANAGE needed.
   */
  @Put(':id/linked-vehicle')
  @Roles(Role.OWNER, Role.MANAGER, ...TEAM_LEAD_ROLES)
  linkedVehicle(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(setLinkedVehicleSchema)) body: SetLinkedVehicleInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<LinkedVehicleDto> {
    return this.users.setLinkedVehicle(id, body, user);
  }

  /** The trucks the caller may give this pré-vendeur: what the save above accepts. */
  @Get(':id/linkable-vehicles')
  @Roles(Role.OWNER, Role.MANAGER, ...TEAM_LEAD_ROLES)
  linkableVehicles(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<LinkedVehicleRef[]> {
    return this.users.linkableVehicles(id, user);
  }

  @Put(':id/permissions')
  @RequirePermission(Permission.USERS_MANAGE)
  permissions(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(userPermissionsSchema)) body: UserPermissionsInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<UserDto> {
    return this.users.setPermissions(id, body, user);
  }

  /** The dépôts this user works in or sees figures of (phase 24). */
  @Get(':id/access')
  @RequirePermission(Permission.USERS_VIEW)
  @RequireFeature(Feature.MULTI_UNIT)
  getAccess(@Param('id', ParseUUIDPipe) id: string): Promise<UserAccessDto> {
    return this.access.get(id);
  }

  /** Replaces his dépôts; never beyond the granter's own reach (ACCESS_ABOVE_GRANTER). */
  @Put(':id/access')
  @RequirePermission(Permission.WAREHOUSE_ACCESS_MANAGE)
  @RequireFeature(Feature.MULTI_UNIT)
  setAccess(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(userAccessSchema)) body: UserAccessInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<UserAccessDto> {
    return this.access.set(id, body, user);
  }

  @Post(':id/deactivate')
  @RequirePermission(Permission.USERS_MANAGE)
  @HttpCode(HttpStatus.OK)
  deactivate(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<UserDto> {
    return this.users.deactivate(id, user);
  }

  @Post(':id/reactivate')
  @RequirePermission(Permission.USERS_MANAGE)
  @HttpCode(HttpStatus.OK)
  reactivate(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<UserDto> {
    return this.users.reactivate(id, user);
  }

  @Post(':id/reset-password')
  @RequirePermission(Permission.USERS_MANAGE)
  @HttpCode(HttpStatus.OK)
  resetPassword(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(resetPasswordSchema)) body: ResetPasswordInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<InviteResultDto> {
    return this.users.resetPassword(id, body, user);
  }
}
