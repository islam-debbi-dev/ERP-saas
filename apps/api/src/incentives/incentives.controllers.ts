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
  StreamableFile,
} from '@nestjs/common';
import {
  type BulkTargets,
  bulkTargetsSchema,
  type CopyTargets,
  copyTargetsSchema,
  type CopyTargetsResultDto,
  type CreatePlanInput,
  createPlanSchema,
  Feature,
  Permission,
  type IncentivePlanDto,
  type IncentiveRunDetailDto,
  type IncentiveRunDto,
  type MyObjectivesDto,
  type NewPlanVersionInput,
  newPlanVersionSchema,
  type ParsedRuleInput,
  type PreviewRunInput,
  previewRunSchema,
  type PutTargets,
  putTargetsSchema,
  type PutTargetsResultDto,
  ruleInputSchema,
  type RunListQuery,
  runListQuerySchema,
  type SalesTargetDto,
  type SalesTargetQuery,
  salesTargetQuerySchema,
  type TargetsGridDto,
  type TransferTargetsResultDto,
  type TargetsGridQuery,
  targetsGridQuerySchema,
  type TargetsPeriodQuery,
  targetsPeriodQuerySchema,
  type UpdatePlanInput,
  updatePlanSchema,
  TEAM_LEAD_ROLES,
} from '@erp/shared';
import type { CurrentUserInfo } from '../auth/auth.types';
import { CurrentUser, RequireFeature, RequirePermission, Roles } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { MANAGERS } from './incentive-common';
import { ObjectivesService } from './objectives.service';
import { PlansService } from './plans.service';
import { buildRunXlsx, runFileName } from './run-xlsx';
import { RunsService } from './runs.service';
import { TargetsGridService } from './targets-grid.service';
import { TargetsService } from './targets.service';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

@Controller('sales-targets')
@RequireFeature(Feature.INCENTIVES)
export class SalesTargetsController {
  constructor(private readonly targets: TargetsService) {}

  /** A supervisor reads his team's targets; managers set them. */
  @Get()
  @Roles(...MANAGERS, ...TEAM_LEAD_ROLES)
  list(
    @Query(new ZodValidationPipe(salesTargetQuerySchema)) query: SalesTargetQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<SalesTargetDto[]> {
    return this.targets.list(query, user);
  }

  @Put('bulk')
  @Roles(...MANAGERS)
  bulk(
    @Body(new ZodValidationPipe(bulkTargetsSchema)) body: BulkTargets,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<SalesTargetDto[]> {
    return this.targets.bulk(body, user);
  }
}

/**
 * The SVP targets grid (phase 40e): caisses and DA per member and column. Opening it needs
 * TARGETS_VIEW, which TARGETS_EDIT always brings (owner decision); what is read keeps its
 * scope (without TARGETS_EDIT his own row). Entering needs TARGETS_EDIT, checked in the
 * service against the caller's team (`ScopeService.targetEditScope`).
 */
@Controller('targets')
@RequireFeature(Feature.INCENTIVES)
export class TargetsGridController {
  constructor(private readonly grid: TargetsGridService) {}

  @Get()
  @RequirePermission(Permission.TARGETS_VIEW)
  get(
    @Query(new ZodValidationPipe(targetsGridQuerySchema)) query: TargetsGridQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<TargetsGridDto> {
    return this.grid.grid(query, user);
  }

  /** Bulk, all or nothing. Naturally idempotent: the same body leaves the same targets. */
  @Put()
  put(
    @Query(new ZodValidationPipe(targetsPeriodQuerySchema)) query: TargetsPeriodQuery,
    @Body(new ZodValidationPipe(putTargetsSchema)) body: PutTargets,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<PutTargetsResultDto> {
    return this.grid.put(query, body, user);
  }

  /** Fills the cells that are empty in `to`; never overwrites. */
  @Post('copy')
  @HttpCode(HttpStatus.OK)
  copy(
    @Body(new ZodValidationPipe(copyTargetsSchema)) body: CopyTargets,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<CopyTargetsResultDto> {
    return this.grid.copy(body, user);
  }

  /**
   * Phase 41a, OWNER and MANAGER with TARGETS_EDIT: the current month's person targets go to
   * the person's truck or post. Naturally idempotent: a second run moves nothing.
   */
  @Post('transfer')
  @Roles(...MANAGERS)
  @RequirePermission(Permission.TARGETS_EDIT)
  @HttpCode(HttpStatus.OK)
  transfer(@CurrentUser() user: CurrentUserInfo): Promise<TransferTargetsResultDto> {
    return this.grid.transfer(user);
  }
}

@Controller('incentive-plans')
@RequireFeature(Feature.INCENTIVES)
@Roles(...MANAGERS)
export class IncentivePlansController {
  constructor(private readonly plans: PlansService) {}

  @Get()
  list(): Promise<IncentivePlanDto[]> {
    return this.plans.list();
  }

  @Post()
  create(
    @Body(new ZodValidationPipe(createPlanSchema)) body: CreatePlanInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<IncentivePlanDto> {
    return this.plans.create(body, user);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string): Promise<IncentivePlanDto> {
    return this.plans.get(id);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updatePlanSchema)) body: UpdatePlanInput,
  ): Promise<IncentivePlanDto> {
    return this.plans.update(id, body);
  }

  @Post(':id/rules')
  addRule(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(ruleInputSchema)) body: ParsedRuleInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<IncentivePlanDto> {
    return this.plans.addRule(id, body, user);
  }

  @Put(':id/rules/:ruleId')
  updateRule(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('ruleId', ParseUUIDPipe) ruleId: string,
    @Body(new ZodValidationPipe(ruleInputSchema)) body: ParsedRuleInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<IncentivePlanDto> {
    return this.plans.updateRule(id, ruleId, body, user);
  }

  @Delete(':id/rules/:ruleId')
  removeRule(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('ruleId', ParseUUIDPipe) ruleId: string,
  ): Promise<IncentivePlanDto> {
    return this.plans.removeRule(id, ruleId);
  }

  @Post(':id/activate')
  @HttpCode(HttpStatus.OK)
  activate(@Param('id', ParseUUIDPipe) id: string): Promise<IncentivePlanDto> {
    return this.plans.activate(id);
  }

  @Post(':id/new-version')
  newVersion(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(newPlanVersionSchema)) body: NewPlanVersionInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<IncentivePlanDto> {
    return this.plans.newVersion(id, body, user);
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  archive(@Param('id', ParseUUIDPipe) id: string): Promise<IncentivePlanDto> {
    return this.plans.archive(id);
  }
}

@Controller('incentive-runs')
@RequireFeature(Feature.INCENTIVES)
@Roles(...MANAGERS)
export class IncentiveRunsController {
  constructor(private readonly runs: RunsService) {}

  @Get()
  list(
    @Query(new ZodValidationPipe(runListQuerySchema)) query: RunListQuery,
  ): Promise<IncentiveRunDto[]> {
    return this.runs.list(query);
  }

  /** Computes (or recomputes) the preview of a plan for a period. */
  @Post()
  @HttpCode(HttpStatus.OK)
  preview(
    @Body(new ZodValidationPipe(previewRunSchema)) body: PreviewRunInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<IncentiveRunDetailDto> {
    return this.runs.preview(body, user);
  }

  @Get(':id')
  get(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<IncentiveRunDetailDto> {
    return this.runs.get(id, user);
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  approve(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<IncentiveRunDetailDto> {
    return this.runs.approve(id, user);
  }

  @Get(':id/export.xlsx')
  async export(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<StreamableFile> {
    const run = await this.runs.exportRun(id, user);
    const buffer = await buildRunXlsx(run);
    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="${runFileName(run)}"`,
      length: buffer.length,
    });
  }
}

@Controller('me/objectives')
@RequireFeature(Feature.INCENTIVES)
export class MyObjectivesController {
  constructor(private readonly objectives: ObjectivesService) {}

  /** Anyone sees his own targets (a supervisor his team's too). */
  @Get()
  mine(@CurrentUser() user: CurrentUserInfo): Promise<MyObjectivesDto> {
    return this.objectives.mine(user);
  }
}
