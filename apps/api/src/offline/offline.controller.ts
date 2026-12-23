import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import {
  type OfflineListQuery,
  offlineListQuerySchema,
  type OfflineOperationPage,
  type OfflineRejectedInput,
  offlineRejectedSchema,
  Role,
  TEAM_LEAD_ROLES,
} from '@erp/shared';
import type { CurrentUserInfo } from '../auth/auth.types';
import { AllowWhenSuspended, CurrentUser, Roles } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { OFFLINE_ROLES, OfflineOperationsService } from './offline-operations.service';

@Controller('offline-operations')
export class OfflineController {
  constructor(private readonly offline: OfflineOperationsService) {}

  @Get()
  @Roles(Role.OWNER, Role.MANAGER, ...TEAM_LEAD_ROLES, ...OFFLINE_ROLES)
  list(
    @Query(new ZodValidationPipe(offlineListQuerySchema)) query: OfflineListQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<OfflineOperationPage> {
    return this.offline.list(query, user);
  }

  /** Open to a suspended company too: that refusal is one of those to report. */
  @Post('rejected')
  @AllowWhenSuspended()
  @Roles(...OFFLINE_ROLES)
  rejected(
    @Body(new ZodValidationPipe(offlineRejectedSchema)) body: OfflineRejectedInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<{ id: string }> {
    return this.offline.reject(body, user);
  }
}
