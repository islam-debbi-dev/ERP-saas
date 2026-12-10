import { Controller, Get, Query, UseInterceptors } from '@nestjs/common';
import {
  Feature,
  type ObjectivesDto,
  type ObjectivesQuery,
  objectivesQuerySchema,
} from '@erp/shared';
import type { CurrentUserInfo } from '../auth/auth.types';
import { CurrentUser, RequireFeature } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ObjectivesStatsService } from './objectives-stats.service';
import { StatsQueueInterceptor } from './stats-limiter';

/**
 * Objectifs SVP (phase 40e): réalisation against objectif, per scope. Read only. No
 * permission of its own: a seller reads himself, a supervisor his team, a chef de zone his
 * area, the office everything; `ScopeService.objectivesSubject` decides and refuses.
 */
@Controller('stats/objectives')
@RequireFeature(Feature.DISTRIBUTION_STATS)
export class ObjectivesStatsController {
  constructor(private readonly objectives: ObjectivesStatsService) {}

  @Get()
  @UseInterceptors(StatsQueueInterceptor)
  get(
    @Query(new ZodValidationPipe(objectivesQuerySchema)) query: ObjectivesQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<ObjectivesDto> {
    return this.objectives.get(query, user);
  }
}
