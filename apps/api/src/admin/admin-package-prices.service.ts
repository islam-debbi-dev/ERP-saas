import { Injectable } from '@nestjs/common';
import {
  computeYearlyPrice,
  type Edition,
  EDITIONS,
  type PackageGridInput,
  type PackagePriceDto,
  PRICE_EXAMPLE_QUANTITIES,
  toMoneyString,
} from '@erp/shared';
import { BillingService, priceOf, toGrid } from '../billing/billing.service';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import type { CurrentAdminInfo } from './admin.types';
import { PlatformAuditService } from './platform-audit.service';

/**
 * The price grid of each edition (phase 38). Platform data. A company's price is frozen:
 * changing a grid touches no subscription.
 */
@Injectable()
export class AdminPackagePricesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  async list(): Promise<PackagePriceDto[]> {
    const rows = await this.prisma.db.packagePrice.findMany();
    return Promise.all(
      EDITIONS.flatMap((edition) => rows.filter((r) => r.edition === edition)).map(async (row) =>
        this.dto(row.edition, toGrid(row), row.updatedAt),
      ),
    );
  }

  async update(
    admin: CurrentAdminInfo,
    edition: Edition,
    grid: PackageGridInput,
  ): Promise<PackagePriceDto> {
    const updatedAt = await this.prisma.db.$transaction(async (tx) => {
      // Two edits at once: the second one's "before" is the first one's result.
      await tx.$queryRaw`SELECT edition FROM package_prices
        WHERE edition::text = ${edition} FOR UPDATE`;
      const before = await tx.packagePrice.findUnique({ where: { edition } });
      const after = await tx.packagePrice.upsert({
        where: { edition },
        create: { edition, ...grid },
        update: grid,
      });
      await this.platformAudit.log(tx, {
        adminId: admin.id,
        sessionId: admin.sessionId,
        action: 'PACKAGE_PRICE_UPDATED',
        detail: { edition, before: before && toGrid(before), after: toGrid(after) },
      });
      return after.updatedAt;
    });
    return this.dto(edition, await this.gridNow(this.prisma.db, edition), updatedAt);
  }

  private async gridNow(db: Pick<Tx, 'packagePrice'>, edition: Edition) {
    return toGrid(await db.packagePrice.findUniqueOrThrow({ where: { edition } }));
  }

  private async dto(
    edition: Edition,
    grid: PackageGridInput,
    updatedAt: Date,
  ): Promise<PackagePriceDto> {
    const subs = await this.prisma.db.subscription.findMany({
      where: { edition, priceIsCustom: false },
      select: {
        yearlyPrice: true,
        priceIsCustom: true,
        vehicles: true,
        officeUsers: true,
        warehouses: true,
      },
    });
    return {
      edition,
      grid,
      updatedAt: updatedAt.toISOString(),
      companiesOnOlderPrice: subs.filter((s) => priceOf({ ...s, grid }).priceFromOlderGrid).length,
      example: {
        quantities: { ...PRICE_EXAMPLE_QUANTITIES },
        total: toMoneyString(computeYearlyPrice(grid, PRICE_EXAMPLE_QUANTITIES).total),
      },
    };
  }
}
