import { Injectable } from '@nestjs/common';
import {
  type CancellationDto,
  CancellationTargetType,
  ErrorCode,
  Permission,
  toMoneyString,
} from '@erp/shared';
import type { CurrentUserInfo } from '../auth/auth.types';
import { requirePermission } from '../auth/permissions';
import { AppException } from '../common/app-exception';
import { PaymentsService } from '../payments/payments.service';
import { PrismaService } from '../prisma/prisma.service';
import { SalesService } from '../sales/sales.service';

const day = (d: Date): string => d.toISOString().slice(0, 10);
const str = (v: { toString(): string } | null): string | null =>
  v === null ? null : toMoneyString(v.toString());

/** Reads of ANN documents. The right to read one is the right to read the document it cancels. */
@Injectable()
export class CancellationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sales: SalesService,
    private readonly payments: PaymentsService,
  ) {}

  async get(id: string, user: CurrentUserInfo): Promise<CancellationDto> {
    const c = await this.prisma.db.cancellation.findFirst({ where: { id } });
    if (!c) throw new AppException(ErrorCode.NOT_FOUND, 'Cancellation not found');
    if (c.targetType === CancellationTargetType.SALE) {
      requirePermission(user, Permission.SALES_VIEW);
      // 404 when the sale is outside the user's scope (phase 14).
      await this.sales.get(c.targetId, user);
    } else {
      requirePermission(user, Permission.PAYMENTS_VIEW);
      await this.payments.get(c.targetId, user);
    }
    const author = c.createdBy
      ? await this.prisma.db.user.findUnique({
          where: { id: c.createdBy },
          select: { id: true, fullName: true },
        })
      : null;
    return {
      id: c.id,
      number: c.number,
      targetType: c.targetType,
      targetId: c.targetId,
      targetNumber: c.targetNumber,
      targetDocType: c.targetDocType,
      documentDate: day(c.documentDate),
      totalHt: str(c.totalHt),
      totalTva: str(c.totalTva),
      totalTtc: str(c.totalTtc),
      timbre: str(c.timbre),
      amount: str(c.amount),
      reason: c.reason,
      createdBy: author,
      createdAt: c.createdAt.toISOString(),
      softwareVersion: c.softwareVersion,
      fiscalHash: c.fiscalHash,
    };
  }
}
