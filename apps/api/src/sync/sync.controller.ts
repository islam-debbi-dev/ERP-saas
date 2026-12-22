import { Controller, Get, Query, UseInterceptors } from '@nestjs/common';
import {
  Permission,
  type SyncClientsPage,
  type SyncDayDto,
  type SyncDayQuery,
  syncDayQuerySchema,
  type SyncPage,
  type SyncPageQuery,
  syncPageQuerySchema,
  type SyncProductDto,
  type SyncPromotionsDto,
  type SyncSettingsDto,
} from '@erp/shared';
import type { CurrentUserInfo } from '../auth/auth.types';
import { CurrentUser, RequirePermission, Roles } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { OFFLINE_ROLES } from '../offline/offline-operations.service';
import { SyncAnswerInterceptor } from './sync-answer.interceptor';
import { SyncService } from './sync.service';

/** The day on the phone (phase 47): read only, field roles, app sessions. */
@Controller('sync')
@Roles(...OFFLINE_ROLES)
@UseInterceptors(SyncAnswerInterceptor)
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  @Get('catalog')
  @RequirePermission(Permission.PRODUCTS_VIEW)
  catalog(
    @Query(new ZodValidationPipe(syncPageQuerySchema)) query: SyncPageQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<SyncPage<SyncProductDto>> {
    return this.sync.catalog(query, user);
  }

  @Get('clients')
  @RequirePermission(Permission.CLIENTS_VIEW)
  clients(
    @Query(new ZodValidationPipe(syncPageQuerySchema)) query: SyncPageQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<SyncClientsPage> {
    return this.sync.clients(query, user);
  }

  @Get('promotions')
  promotions(@CurrentUser() user: CurrentUserInfo): Promise<SyncPromotionsDto> {
    return this.sync.promotions(user);
  }

  @Get('settings')
  settings(@CurrentUser() user: CurrentUserInfo): Promise<SyncSettingsDto> {
    return this.sync.settings(user);
  }

  @Get('day')
  day(
    @Query(new ZodValidationPipe(syncDayQuerySchema)) query: SyncDayQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<SyncDayDto> {
    return this.sync.day(query, user);
  }
}
