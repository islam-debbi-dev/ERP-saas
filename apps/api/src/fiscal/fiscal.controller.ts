import { Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import {
  type FiscalClosingsPageDto,
  type FiscalClosingsQuery,
  fiscalClosingsQuerySchema,
  type FiscalOpenDaysDto,
  type FiscalStatusDto,
  type FiscalVerifyStateDto,
  Permission,
} from '@erp/shared';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import type { CurrentUserInfo } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { FiscalStatusService } from './fiscal-status.service';
import { FiscalVerifyJob } from './fiscal-verify.job';

/**
 * Integrity of the fiscal journal (phase 45, F3), for Paramètres > Intégrité des données.
 * The OWNER holds every permission, so REPORTS_FINANCE covers OWNER and the managers the
 * OWNER grants it to; a SELLER gets 403.
 */
@Controller('fiscal')
@RequirePermission(Permission.REPORTS_FINANCE)
export class FiscalController {
  constructor(
    private readonly verify: FiscalVerifyJob,
    private readonly status: FiscalStatusService,
  ) {}

  /**
   * Starts a verification in the background, or answers with the one already running (200 both
   * ways, never an error). Poll `GET /fiscal/verify` for the result.
   */
  @Post('verify')
  @HttpCode(200)
  startVerify(@CurrentUser() user: CurrentUserInfo): Promise<FiscalVerifyStateDto> {
    return this.verify.start(user.id);
  }

  /** The verification in progress, and the last stored result (no recomputation). */
  @Get('verify')
  verifyState(): Promise<FiscalVerifyStateDto> {
    return this.verify.state();
  }

  /** The last closing, the chains and the public keys, without recomputing. */
  @Get('status')
  getStatus(): Promise<FiscalStatusDto> {
    return this.status.status();
  }

  /** Closed periods: `?period=DAY|MONTH|YEAR&from=&to=&cursor=&limit=`. */
  @Get('closings')
  closings(
    @Query(new ZodValidationPipe(fiscalClosingsQuerySchema)) query: FiscalClosingsQuery,
  ): Promise<FiscalClosingsPageDto> {
    return this.status.closings(query);
  }

  /** Days with lines that are not closed yet, computed live from the journal. */
  @Get('open-days')
  openDays(): Promise<FiscalOpenDaysDto> {
    return this.status.openDays();
  }
}
