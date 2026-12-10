import {
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import {
  Feature,
  type KpiMeasure,
  kpiMeasureSchema,
  type KpiPageDto,
  type KpiQuery,
  kpiQuerySchema,
  Role,
  type StatsHomeDto,
  type StatsMemberDto,
  type StatsMonthQuery,
  statsMonthQuerySchema,
} from '@erp/shared';
import type { CurrentUserInfo } from '../auth/auth.types';
import { CurrentUser, RequireFeature, Roles } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { KpiStatsService } from './kpi-stats.service';
import { StatsQueueInterceptor } from './stats-limiter';

/**
 * KPI pages, homes of the team leads and member page (phase 40f). Read only, in the module
 * of the statistics. Whose figures: `ScopeService.objectivesSubject`, as `/stats/objectives`.
 */
@Controller('stats')
@RequireFeature(Feature.DISTRIBUTION_STATS)
export class KpiStatsController {
  constructor(private readonly kpi: KpiStatsService) {}

  @Get('kpi/:measure')
  @UseInterceptors(StatsQueueInterceptor)
  page(
    @Param('measure', new ZodValidationPipe(kpiMeasureSchema)) measure: KpiMeasure,
    @Query(new ZodValidationPipe(kpiQuerySchema)) query: KpiQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<KpiPageDto> {
    return this.kpi.page(measure, query, user);
  }

  /** The map points may be a client's position: never kept by a cache. */
  @Get('home')
  @UseInterceptors(StatsQueueInterceptor)
  @Roles(Role.SUPERVISOR, Role.AREA_MANAGER)
  @Header('Cache-Control', 'private, no-store')
  home(
    @Query(new ZodValidationPipe(statsMonthQuerySchema)) query: StatsMonthQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<StatsHomeDto> {
    return this.kpi.home(query.period, user, { by: query.by, wilayaCodes: query.wilayaCodes });
  }

  @Get('members/:userId')
  @UseInterceptors(StatsQueueInterceptor)
  member(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Query(new ZodValidationPipe(statsMonthQuerySchema)) query: StatsMonthQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<StatsMemberDto> {
    return this.kpi.member(userId, query.period, user);
  }
}
