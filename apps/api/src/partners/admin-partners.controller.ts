import {
  Body,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  type AdminPartnerLedgerQuery,
  adminPartnerLedgerQuerySchema,
  type CreatePartnerInput,
  createPartnerSchema,
  ErrorCode,
  type PartnerDetailDto,
  type PartnerDto,
  type PartnerLedgerPageDto,
  type PartnerMovementDto,
  type PartnerOverviewDto,
  type PartnerResetLinkDto,
  type RecordPayoutInput,
  recordPayoutSchema,
  type RecordRemittanceInput,
  recordRemittanceSchema,
  type ReversePartnerEntryInput,
  reversePartnerEntrySchema,
  type UpdatePartnerInput,
  updatePartnerSchema,
} from '@erp/shared';
import { AdminController, CurrentAdmin } from '../admin/admin.decorators';
import type { CurrentAdminInfo } from '../admin/admin.types';
import { AppException } from '../common/app-exception';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminPartnersService } from './admin-partners.service';

function requireKey(key: string | undefined): string {
  if (!key || key.length > 100) {
    throw new AppException(ErrorCode.IDEMPOTENCY_KEY_REQUIRED, 'Idempotency-Key header required');
  }
  return key;
}

/** Partners (phase 46), behind the admin guard (token + TOTP at login). */
@AdminController('partners')
export class AdminPartnersController {
  constructor(private readonly partners: AdminPartnersService) {}

  @Get()
  list(): Promise<PartnerDto[]> {
    return this.partners.list();
  }

  /** Declared before `:id` so "overview" is never read as an id. */
  @Get('overview')
  overview(): Promise<PartnerOverviewDto> {
    return this.partners.overview();
  }

  @Post()
  create(
    @CurrentAdmin() admin: CurrentAdminInfo,
    @Body(new ZodValidationPipe(createPartnerSchema)) body: CreatePartnerInput,
  ): Promise<PartnerDto> {
    return this.partners.create(admin, body);
  }

  @Get(':id')
  detail(@Param('id', ParseUUIDPipe) id: string): Promise<PartnerDetailDto> {
    return this.partners.detail(id);
  }

  @Patch(':id')
  update(
    @CurrentAdmin() admin: CurrentAdminInfo,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updatePartnerSchema)) body: UpdatePartnerInput,
  ): Promise<PartnerDto> {
    return this.partners.update(admin, id, body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentAdmin() admin: CurrentAdminInfo,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.partners.remove(admin, id);
  }

  @Post(':id/reset-password')
  @HttpCode(HttpStatus.OK)
  resetPassword(
    @CurrentAdmin() admin: CurrentAdminInfo,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PartnerResetLinkDto> {
    return this.partners.resetPassword(admin, id);
  }

  @Get(':id/ledger')
  ledger(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(adminPartnerLedgerQuerySchema)) query: AdminPartnerLedgerQuery,
  ): Promise<PartnerLedgerPageDto> {
    return this.partners.ledger(id, query);
  }

  @Post(':id/remittances')
  async remit(
    @CurrentAdmin() admin: CurrentAdminInfo,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(recordRemittanceSchema)) body: RecordRemittanceInput,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PartnerMovementDto> {
    const out = await this.partners.recordMovement(admin, id, 'REMITTED', body, requireKey(key));
    if (out.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return out.result;
  }

  @Post(':id/payouts')
  async payout(
    @CurrentAdmin() admin: CurrentAdminInfo,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(recordPayoutSchema)) body: RecordPayoutInput,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PartnerMovementDto> {
    const out = await this.partners.recordMovement(admin, id, 'PAID_OUT', body, requireKey(key));
    if (out.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return out.result;
  }

  @Post(':id/entries/:entryId/reverse')
  async reverse(
    @CurrentAdmin() admin: CurrentAdminInfo,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Body(new ZodValidationPipe(reversePartnerEntrySchema)) body: ReversePartnerEntryInput,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PartnerMovementDto> {
    const out = await this.partners.reverseEntry(admin, id, entryId, body, requireKey(key));
    if (out.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return out.result;
  }
}
