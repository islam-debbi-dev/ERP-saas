import { Injectable } from '@nestjs/common';
import {
  Permission,
  type AdjustmentInput,
  type OpeningStockInput,
  StockMovementType,
  type StockOperationResult,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import type { CurrentUserInfo } from '../auth/auth.types';
import { requirePermission } from '../auth/permissions';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { ScopeService } from '../sales-force/scope.service';
import { StockService } from './stock.service';
import { baseUnitCost, toBaseLines } from './unit-conversion';
import { WarehousesService } from './warehouses.service';
import { BUSINESS_TX } from '../prisma/business-tx';

/** Opening stock and manual adjustments (casse, perte...). */
@Injectable()
export class StockOperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly audit: AuditService,
    private readonly warehouses: WarehousesService,
    private readonly scope: ScopeService,
  ) {}

  /** One-time per product. Corrections afterwards go through adjustments. */
  async opening(input: OpeningStockInput, user: CurrentUserInfo): Promise<StockOperationResult> {
    return this.prisma.db.$transaction(async (tx) => {
      const warehouseId = await this.resolve(tx, input.warehouseId, user);
      const converted = await toBaseLines(tx, input.lines);
      const result = await this.stock.applyMovements(
        tx,
        converted.map((c, i) => ({
          productId: c.productId,
          warehouseId,
          type: StockMovementType.OPENING,
          qtyBase: c.qtyBase,
          unitCost: baseUnitCost(input.lines[i]?.unitCost ?? '0', c.factorToBase),
          note: input.note ?? null,
        })),
      );
      await this.audit.log(tx, {
        action: 'STOCK_OPENING',
        entity: 'Stock',
        after: { warehouseId, lines: input.lines, movementIds: result.movementIds },
      });
      return { movements: result.movementIds.length, warnings: result.warnings };
    }, BUSINESS_TX);
  }

  /** Positive lines add stock at the current CUMP; negative lines remove it. */
  async adjust(input: AdjustmentInput, user: CurrentUserInfo): Promise<StockOperationResult> {
    requirePermission(user, Permission.STOCK_ADJUST, { message: 'You may not adjust the stock' });
    return this.prisma.db.$transaction(async (tx) => {
      const warehouseId = await this.resolve(tx, input.warehouseId, user);
      const converted = await toBaseLines(tx, input.lines);
      const result = await this.stock.applyMovements(
        tx,
        converted.map((c) => ({
          productId: c.productId,
          warehouseId,
          type: StockMovementType.ADJUSTMENT,
          qtyBase: c.qtyBase,
          reason: input.reason,
          note: input.note ?? null,
        })),
      );
      await this.audit.log(tx, {
        action: 'STOCK_ADJUSTED',
        entity: 'Stock',
        after: {
          warehouseId,
          reason: input.reason,
          note: input.note,
          lines: input.lines,
          movementIds: result.movementIds,
        },
      });
      return { movements: result.movementIds.length, warnings: result.warnings };
    }, BUSINESS_TX);
  }

  /** The chosen dépôt, else the user's only one, else MAIN; one he works in (phase 24). */
  private async resolve(
    tx: Tx,
    requested: string | null | undefined,
    user: CurrentUserInfo,
  ): Promise<string> {
    const id = await this.warehouses.resolve(tx, requested, () =>
      this.scope.onlyWarehouse(user, tx),
    );
    await this.scope.assertWarehouse(tx, user, id);
    return id;
  }
}
