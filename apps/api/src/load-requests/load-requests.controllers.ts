import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  type AcceptLoadRequestInput,
  acceptLoadRequestSchema,
  type CreateLoadRequestInput,
  createLoadRequestSchema,
  Feature,
  type LoadRequestCountDto,
  type LoadRequestDto,
  type LoadRequestListQuery,
  loadRequestListQuerySchema,
  type LoadRequestMineDto,
  type LoadRequestMineItemDto,
  type LoadRequestPage,
  type LoadRequestProductPage,
  type LoadRequestProductsQuery,
  loadRequestProductsQuerySchema,
  type LoadRequestResultDto,
  Permission,
  type RefuseLoadRequestInput,
  refuseLoadRequestSchema,
  type UpdateLoadRequestInput,
  updateLoadRequestSchema,
} from '@erp/shared';
import type { CurrentUserInfo } from '../auth/auth.types';
import { CurrentUser, RequireFeature, RequirePermission } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Idempotent } from '../idempotency/idempotent.decorator';
import { LoadRequestsService } from './load-requests.service';

/**
 * LOAD_REQUEST asks, for the truck the user drives; STOCK_TRANSFER decides, for the dépôts
 * the user works in. Static routes come before ':id'.
 */
@Controller('load-requests')
@RequireFeature(Feature.WAREHOUSES)
export class LoadRequestsController {
  constructor(private readonly requests: LoadRequestsService) {}

  @Get('mine')
  @RequirePermission(Permission.LOAD_REQUEST)
  mine(@CurrentUser() user: CurrentUserInfo): Promise<LoadRequestMineDto> {
    return this.requests.mine(user);
  }

  @Get('products')
  @RequirePermission(Permission.LOAD_REQUEST)
  products(
    @Query(new ZodValidationPipe(loadRequestProductsQuerySchema)) query: LoadRequestProductsQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<LoadRequestProductPage> {
    return this.requests.products(query, user);
  }

  @Get('count')
  @RequirePermission(Permission.STOCK_TRANSFER)
  count(@CurrentUser() user: CurrentUserInfo): Promise<LoadRequestCountDto> {
    return this.requests.count(user);
  }

  @Get()
  @RequirePermission(Permission.STOCK_TRANSFER)
  list(
    @Query(new ZodValidationPipe(loadRequestListQuerySchema)) query: LoadRequestListQuery,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<LoadRequestPage> {
    return this.requests.list(query, user);
  }

  @Get(':id')
  @RequirePermission(Permission.STOCK_TRANSFER)
  get(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<LoadRequestDto> {
    return this.requests.get(id, user);
  }

  @Post()
  @RequirePermission(Permission.LOAD_REQUEST)
  @Idempotent()
  create(
    @Body(new ZodValidationPipe(createLoadRequestSchema)) body: CreateLoadRequestInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<LoadRequestMineItemDto> {
    return this.requests.create(body, user);
  }

  @Put(':id')
  @RequirePermission(Permission.LOAD_REQUEST)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateLoadRequestSchema)) body: UpdateLoadRequestInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<LoadRequestMineItemDto> {
    return this.requests.update(id, body, user);
  }

  @Post(':id/cancel')
  @RequirePermission(Permission.LOAD_REQUEST)
  @Idempotent()
  @HttpCode(HttpStatus.OK)
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<LoadRequestMineItemDto> {
    return this.requests.cancel(id, user);
  }

  @Post(':id/accept')
  @RequirePermission(Permission.STOCK_TRANSFER)
  @Idempotent()
  @HttpCode(HttpStatus.OK)
  accept(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(acceptLoadRequestSchema)) body: AcceptLoadRequestInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<LoadRequestResultDto> {
    return this.requests.accept(id, body, user);
  }

  @Post(':id/refuse')
  @RequirePermission(Permission.STOCK_TRANSFER)
  @Idempotent()
  @HttpCode(HttpStatus.OK)
  refuse(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(refuseLoadRequestSchema)) body: RefuseLoadRequestInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<LoadRequestDto> {
    return this.requests.refuse(id, body, user);
  }
}
