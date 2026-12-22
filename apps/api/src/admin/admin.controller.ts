import {
  Body,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  type AdminAuthResponse,
  type AdminInfo,
  type AdminLoginInput,
  adminLoginSchema,
  type AdminTenantDetail,
  type AdminTenantRow,
  type AdminTenantsQuery,
  adminTenantsQuerySchema,
  CLIENT_TYPE_HEADER,
  ErrorCode,
  type ImpersonationResponse,
  type CancelSubscriptionPaymentInput,
  cancelSubscriptionPaymentSchema,
  type RecordSubscriptionPaymentInput,
  recordSubscriptionPaymentSchema,
  type SubscriptionSummary,
  type UpdateSubscriptionInput,
  updateSubscriptionSchema,
  repriceSubscriptionSchema,
  type RepriceSubscriptionInput,
  type PayrollRateSetDto,
  type PayrollRateSetInput,
  payrollRateSetSchema,
  type AiConfigTestResult,
  type AiProviderConfigDto,
  type AiProviderConfigInput,
  aiProviderConfigSchema,
  type AiUsageDto,
  type AiUsageQuery,
  aiUsageQuerySchema,
  type AllowTenantAiKeyInput,
  allowTenantAiKeySchema,
  type AdminAuditPage,
  type AdminAuditQuery,
  adminAuditQuerySchema,
  type AdminFeatureRow,
  type AdminOverview,
  type AdminTenantUsage,
  type Edition,
  EDITIONS,
  type PackageGridInput,
  packageGridSchema,
  type PackagePriceDto,
  type AdminTenantPartner,
  type AssignTenantPartnerInput,
  assignTenantPartnerSchema,
  type SubscriptionPreview,
} from '@erp/shared';
import { z } from 'zod';
import { AiConfigService } from '../assistant/ai-config.service';
import { AiUsageService } from '../assistant/ai-usage.service';
import type { ClientMeta } from '../auth/auth.types';
import { AppException } from '../common/app-exception';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import {
  ADMIN_SESSION_HOURS,
  type AdminIssuedTokens,
  AdminAuthService,
} from './admin-auth.service';
import { AdminPartnersService } from '../partners/admin-partners.service';
import { AdminCompaniesService } from './admin-companies.service';
import { AdminPackagePricesService } from './admin-package-prices.service';
import { AdminPayrollRatesService } from './admin-payroll-rates.service';
import { AdminTenantUsageService } from './admin-tenant-usage.service';
import { AdminTenantsService } from './admin-tenants.service';
import { AdminController, AdminPublic, CurrentAdmin } from './admin.decorators';
import type { CurrentAdminInfo } from './admin.types';

export const ADMIN_REFRESH_COOKIE = 'erp_admin_rt';
const editionParam = z.enum(EDITIONS as [Edition, ...Edition[]]);

/** The admin refresh cookie only goes to the admin auth routes. */
const cookiePath = (config: AppConfig): string => `${config.PUBLIC_PATH_PREFIX}/admin/auth`;

@AdminController('auth')
export class AdminAuthController {
  constructor(
    private readonly auth: AdminAuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @AdminPublic()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body(new ZodValidationPipe(adminLoginSchema)) body: AdminLoginInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminAuthResponse> {
    const meta: ClientMeta = { userAgent: req.get('user-agent') ?? null, ip: req.ip ?? null };
    return this.respond(req, res, await this.auth.login(body, meta));
  }

  @AdminPublic()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Body() body: { refreshToken?: unknown } | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminAuthResponse> {
    const cookies = req.cookies as Record<string, string | undefined>;
    const fromBody = typeof body?.refreshToken === 'string' ? body.refreshToken : undefined;
    try {
      return this.respond(
        req,
        res,
        await this.auth.refresh(fromBody ?? cookies[ADMIN_REFRESH_COOKIE]),
      );
    } catch (err) {
      res.clearCookie(ADMIN_REFRESH_COOKIE, { path: cookiePath(this.config) });
      throw err;
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @CurrentAdmin() admin: CurrentAdminInfo,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logout(admin);
    res.clearCookie(ADMIN_REFRESH_COOKIE, { path: cookiePath(this.config) });
  }

  @Get('me')
  me(@CurrentAdmin() admin: CurrentAdminInfo): AdminInfo {
    return { id: admin.id, email: admin.email, fullName: admin.fullName };
  }

  private respond(req: Request, res: Response, tokens: AdminIssuedTokens): AdminAuthResponse {
    const { refreshToken, ...rest } = tokens;
    if (req.get(CLIENT_TYPE_HEADER) === 'native')
      return { ...rest, refreshToken } as AdminAuthResponse;
    res.cookie(ADMIN_REFRESH_COOKIE, refreshToken, {
      httpOnly: true,
      secure: this.config.COOKIE_SECURE,
      sameSite: 'strict',
      path: cookiePath(this.config),
      maxAge: ADMIN_SESSION_HOURS * 3_600_000,
    });
    return rest;
  }
}

/** The platform's AI provider and the usage page (phase 30). Responses never hold a key. */
@AdminController('assistant')
export class AdminAssistantController {
  constructor(
    private readonly configs: AiConfigService,
    private readonly usageReport: AiUsageService,
    private readonly tenants: AdminTenantsService,
  ) {}

  @Get('config')
  async config(): Promise<{ config: AiProviderConfigDto | null }> {
    return { config: await this.configs.platformConfig() };
  }

  @Put('config')
  save(
    @CurrentAdmin() admin: CurrentAdminInfo,
    @Body(new ZodValidationPipe(aiProviderConfigSchema)) body: AiProviderConfigInput,
  ): Promise<AiProviderConfigDto> {
    return this.tenants.saveAiConfig(admin, body);
  }

  @Post('config/test')
  @HttpCode(HttpStatus.OK)
  test(
    @Body(new ZodValidationPipe(aiProviderConfigSchema)) body: AiProviderConfigInput,
  ): Promise<AiConfigTestResult> {
    return this.configs.testPlatform(body);
  }

  @Get('usage')
  usage(
    @Query(new ZodValidationPipe(aiUsageQuerySchema)) query: AiUsageQuery,
  ): Promise<AiUsageDto> {
    return this.usageReport.usage(query.month);
  }
}

/** Country-wide paie rates (phase 31b): read and appended, never edited. */
@AdminController('payroll-rate-sets')
export class AdminPayrollRatesController {
  constructor(private readonly rates: AdminPayrollRatesService) {}

  @Get()
  list(): Promise<PayrollRateSetDto[]> {
    return this.rates.list();
  }

  @Post()
  append(
    @CurrentAdmin() admin: CurrentAdminInfo,
    @Body(new ZodValidationPipe(payrollRateSetSchema)) body: PayrollRateSetInput,
  ): Promise<PayrollRateSetDto> {
    return this.rates.append(admin, body);
  }
}

/** The price grid of each edition (phase 38). */
@AdminController('package-prices')
export class AdminPackagePricesController {
  constructor(private readonly prices: AdminPackagePricesService) {}

  @Get()
  list(): Promise<PackagePriceDto[]> {
    return this.prices.list();
  }

  @Patch(':edition')
  update(
    @CurrentAdmin() admin: CurrentAdminInfo,
    @Param('edition', new ZodValidationPipe(editionParam)) edition: Edition,
    @Body(new ZodValidationPipe(packageGridSchema)) body: PackageGridInput,
  ): Promise<PackagePriceDto> {
    return this.prices.update(admin, edition, body);
  }
}

@AdminController('overview')
export class AdminOverviewController {
  constructor(private readonly companies: AdminCompaniesService) {}

  @Get()
  overview(): Promise<AdminOverview> {
    return this.companies.overview();
  }
}

@AdminController('features')
export class AdminFeaturesController {
  constructor(private readonly companies: AdminCompaniesService) {}

  @Get()
  features(): Promise<AdminFeatureRow[]> {
    return this.companies.features();
  }
}

@AdminController('tenants')
export class AdminTenantsController {
  constructor(
    private readonly tenants: AdminTenantsService,
    private readonly companies: AdminCompaniesService,
    private readonly reads: AdminTenantUsageService,
    private readonly partners: AdminPartnersService,
  ) {}

  @Get()
  list(
    @Query(new ZodValidationPipe(adminTenantsQuerySchema)) query: AdminTenantsQuery,
  ): Promise<AdminTenantRow[]> {
    return this.companies.list(query);
  }

  @Get(':id')
  detail(@Param('id', ParseUUIDPipe) id: string): Promise<AdminTenantDetail> {
    return this.tenants.detail(id);
  }

  @Post(':id/payments')
  async recordPayment(
    @CurrentAdmin() admin: CurrentAdminInfo,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(recordSubscriptionPaymentSchema))
    body: RecordSubscriptionPaymentInput,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SubscriptionSummary> {
    if (!key || key.length > 100) {
      throw new AppException(ErrorCode.IDEMPOTENCY_KEY_REQUIRED, 'Idempotency-Key header required');
    }
    const { summary, replayed } = await this.tenants.recordPayment(admin, id, body, key);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    return summary;
  }

  @Post(':id/payments/:paymentId/cancel')
  @HttpCode(HttpStatus.OK)
  async cancelPayment(
    @CurrentAdmin() admin: CurrentAdminInfo,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Body(new ZodValidationPipe(cancelSubscriptionPaymentSchema))
    body: CancelSubscriptionPaymentInput,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SubscriptionSummary> {
    if (!key || key.length > 100) {
      throw new AppException(ErrorCode.IDEMPOTENCY_KEY_REQUIRED, 'Idempotency-Key header required');
    }
    const { summary, replayed } = await this.tenants.cancelPayment(admin, id, paymentId, body, key);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    return summary;
  }

  /** Give the company to a partner, change his role or rate, or remove him (partner: null). */
  @Put(':id/partner')
  assignPartner(
    @CurrentAdmin() admin: CurrentAdminInfo,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(assignTenantPartnerSchema)) body: AssignTenantPartnerInput,
  ): Promise<{ partner: AdminTenantPartner | null }> {
    return this.partners.assign(admin, id, body);
  }

  @Patch(':id/subscription')
  update(
    @CurrentAdmin() admin: CurrentAdminInfo,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateSubscriptionSchema)) body: UpdateSubscriptionInput,
  ): Promise<SubscriptionSummary> {
    return this.tenants.updateSubscription(admin, id, body);
  }

  @Post(':id/subscription/preview')
  @HttpCode(HttpStatus.OK)
  preview(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateSubscriptionSchema)) body: UpdateSubscriptionInput,
  ): Promise<SubscriptionPreview> {
    return this.tenants.previewSubscription(id, body);
  }

  @Post(':id/subscription/reprice')
  @HttpCode(HttpStatus.OK)
  reprice(
    @CurrentAdmin() admin: CurrentAdminInfo,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(repriceSubscriptionSchema)) body: RepriceSubscriptionInput,
  ): Promise<SubscriptionSummary> {
    return this.tenants.reprice(admin, id, body);
  }

  /** A route of its own, not a flag on the one that writes money. */
  @Post(':id/subscription/reprice/preview')
  @HttpCode(HttpStatus.OK)
  previewReprice(@Param('id', ParseUUIDPipe) id: string): Promise<SubscriptionPreview> {
    return this.tenants.previewReprice(id);
  }

  @Get(':id/usage')
  usage(@Param('id', ParseUUIDPipe) id: string): Promise<AdminTenantUsage> {
    return this.reads.usage(id);
  }

  @Get(':id/audit')
  history(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(adminAuditQuerySchema)) query: AdminAuditQuery,
  ): Promise<AdminAuditPage> {
    return this.reads.history(id, query);
  }

  /** May this company use its own AI key (phase 30)? */
  @Patch(':id/ai-key')
  @HttpCode(HttpStatus.NO_CONTENT)
  setAiKey(
    @CurrentAdmin() admin: CurrentAdminInfo,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(allowTenantAiKeySchema)) body: AllowTenantAiKeyInput,
  ): Promise<void> {
    return this.tenants.setAllowTenantAiKey(admin, id, body.allowed);
  }

  @Post(':id/impersonate')
  @HttpCode(HttpStatus.OK)
  impersonate(
    @CurrentAdmin() admin: CurrentAdminInfo,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ImpersonationResponse> {
    return this.tenants.impersonate(admin, id);
  }
}
