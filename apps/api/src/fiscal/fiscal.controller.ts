import { Controller, Get, Query } from '@nestjs/common';
import {
  type FiscalClosingsPageDto,
  type FiscalClosingsQuery,
  fiscalClosingsQuerySchema,
  type FiscalOpenDaysDto,
  type FiscalStatusDto,
  type FiscalVerifyResultDto,
  Permission,
} from '@erp/shared';
import { RequirePermission } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { FiscalStatusService } from './fiscal-status.service';
import { FiscalVerifyService } from './fiscal-verify.service';

/**
 * Integrity of the fiscal journal (phase 45, F3), for Paramètres > Intégrité des données.
 * The OWNER holds every permission, so REPORTS_FINANCE covers OWNER and the managers the
 * OWNER grants it to; a SELLER gets 403.
 */
@Controller('fiscal')
@RequirePermission(Permission.REPORTS_FINANCE)
export class FiscalController {
  constructor(
    private readonly verify: FiscalVerifyService,
    private readonly status: FiscalStatusService,
  ) {}

  /** Recomputes every chain and closing of the company. One at a time (429 otherwise). */
  @Get('verify')
  verifyAll(): Promise<FiscalVerifyResultDto> {
    return this.verify.verify();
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
