import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  money,
  Permission,
  SupplierPackagingEntryType,
  type SupplierPackagingDto,
  type SupplierPackagingEntryDto,
  type SupplierPackagingMovementInput,
  type SupplierPackagingMovementResultDto,
  type SupplierPackagingQuery,
  toMoneyString,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import type { CurrentUserInfo } from '../auth/auth.types';
import { requirePermission } from '../auth/permissions';
import { AppException } from '../common/app-exception';
import { tenantContext } from '../common/tenant-context';
import { Prisma } from '../generated/prisma/client';
import { BUSINESS_TX } from '../prisma/business-tx';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { ScopeService } from '../sales-force/scope.service';
import { SupplierPackagingLedgerService } from './supplier-packaging-ledger.service';

const LABELS = {
  [SupplierPackagingEntryType.RETURN]: 'Retour emballages',
  [SupplierPackagingEntryType.ADJUST]: 'Ajustement',
  [SupplierPackagingEntryType.OPENING]: 'Stock initial',
};

/** The supplier's packaging we hold: manual movements and the relevé (phase 49). */
@Injectable()
export class SupplierPackagingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: SupplierPackagingLedgerService,
    private readonly audit: AuditService,
    private readonly scope: ScopeService,
  ) {}

  /** Given back (PURCHASES_CREATE), or a correction or opening count (SUPPLIERS_ACCOUNT). */
  async move(
    input: SupplierPackagingMovementInput,
    user: CurrentUserInfo,
  ): Promise<SupplierPackagingMovementResultDto> {
    requirePermission(
      user,
      input.type === SupplierPackagingEntryType.RETURN
        ? Permission.PURCHASES_CREATE
        : Permission.SUPPLIERS_ACCOUNT,
    );
    await this.scope.assertOperates(user, {
      code: ErrorCode.FORBIDDEN,
      message: 'You work in no dépôt',
    });
    await this.ledger.requireEnabled();
    const seq = await this.prisma.db.$transaction(async (tx) => {
      await this.checkTargets(tx, input);
      const isReturn = input.type === SupplierPackagingEntryType.RETURN;
      const [count] = await this.ledger.post(tx, [
        {
          supplierId: input.supplierId,
          packagingTypeId: input.packagingTypeId,
          type: input.type,
          qty: isReturn ? -input.qty : input.qty,
          label: LABELS[input.type],
          note: input.note,
          refType: 'SupplierPackagingMovement',
        },
      ]);
      // The balance row is locked: the newest entry of the pair is the one just posted.
      const entry = await tx.supplierPackagingEntry.findFirstOrThrow({
        where: { supplierId: input.supplierId, packagingTypeId: input.packagingTypeId },
        orderBy: { seq: 'desc' },
        select: { id: true, seq: true },
      });
      await this.audit.log(tx, {
        action: 'SUPPLIER_PACKAGING_MOVEMENT_CREATED',
        entity: 'Supplier',
        entityId: input.supplierId,
        before: { balance: count!.before },
        after: { ...input, entryId: entry.id, balance: count!.after },
      });
      return entry.seq;
    }, BUSINESS_TX);
    const [entry] = await this.entries(input.supplierId, { before: seq + 1n, limit: 1 });
    if (!entry) throw new Error('movement not found after write');
    return { entry, balance: entry.balanceAfter, negative: entry.balanceAfter < 0 };
  }

  /** Counts and relevé of one supplier; readable when the module is off. */
  async ofSupplier(
    supplierId: string,
    query: SupplierPackagingQuery,
  ): Promise<SupplierPackagingDto> {
    const db = this.prisma.db;
    const supplier = await db.supplier.findFirst({
      where: { id: supplierId },
      select: { id: true },
    });
    if (!supplier) throw new AppException(ErrorCode.NOT_FOUND, 'Supplier not found');
    const rows = await db.supplierPackagingBalance.findMany({
      where: { supplierId },
      include: { packagingType: { select: { name: true, depositValue: true, deletedAt: true } } },
      orderBy: [{ packagingType: { name: 'asc' } }, { packagingTypeId: 'asc' }],
    });
    let total = money(0);
    const balances = rows.map((r) => {
      const deposit = r.packagingType.depositValue?.toString() ?? null;
      const value = deposit === null ? null : money(deposit).times(r.balance);
      if (value) total = total.plus(value);
      return {
        packagingTypeId: r.packagingTypeId,
        name: r.packagingType.name,
        balance: r.balance,
        hasOpening: r.hasOpening,
        depositValue: deposit === null ? null : toMoneyString(deposit),
        indicativeValue: value ? toMoneyString(value) : null,
        archived: r.packagingType.deletedAt !== null,
      };
    });
    const entries = await this.entries(supplierId, {
      before: query.cursor ? BigInt(query.cursor) : null,
      limit: query.limit + 1,
    });
    const page = entries.slice(0, query.limit);
    return {
      supplierId,
      balances,
      indicativeTotal: toMoneyString(total),
      entries: page,
      nextCursor: entries.length > query.limit ? (page.at(-1)?.seq ?? null) : null,
    };
  }

  /**
   * An archived supplier still takes RETURN and ADJUST (we may owe pallets), no OPENING.
   * An archived type takes them too where a count exists; OPENING needs a live type.
   */
  private async checkTargets(tx: Tx, input: SupplierPackagingMovementInput): Promise<void> {
    const opening = input.type === SupplierPackagingEntryType.OPENING;
    const supplier = await tx.supplier.findFirst({
      where: { id: input.supplierId },
      select: { deletedAt: true },
    });
    if (!supplier) throw new AppException(ErrorCode.NOT_FOUND, 'Supplier not found');
    if (opening && supplier.deletedAt) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, 'Archived supplier', {
        field: 'supplierId',
        rule: 'supplier_archived',
      });
    }
    const type = await tx.packagingType.findFirst({
      where: { id: input.packagingTypeId },
      select: { deletedAt: true },
    });
    const counted =
      type?.deletedAt && !opening
        ? await tx.supplierPackagingBalance.count({
            where: { supplierId: input.supplierId, packagingTypeId: input.packagingTypeId },
          })
        : 0;
    if (!type || (type.deletedAt && counted === 0)) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, 'Unknown packaging type', {
        field: 'packagingTypeId',
      });
    }
  }

  /** Entries newest first, each with the count of its packaging right after it. */
  private async entries(
    supplierId: string,
    page: { before: bigint | null; limit: number },
  ): Promise<SupplierPackagingEntryDto[]> {
    const tenantId = tenantContext.requireTenantId();
    const rows = await this.prisma.db.$queryRaw<
      (Omit<SupplierPackagingEntryDto, 'seq' | 'balanceAfter' | 'createdAt'> & {
        seq: bigint;
        balanceAfter: bigint;
        createdAt: Date;
      })[]
    >`
      SELECT * FROM (
        SELECT e.id::text AS id, e.seq, e."packagingTypeId"::text AS "packagingTypeId",
               t.name AS "packagingName", e.type, e.qty,
               SUM(e.qty) OVER (PARTITION BY e."packagingTypeId" ORDER BY e.seq) AS "balanceAfter",
               e.label, e.note, e."refType", e."refId"::text AS "refId", e."createdAt"
        FROM supplier_packaging_entries e
        JOIN packaging_types t ON t.id = e."packagingTypeId"
        WHERE e."tenantId" = ${tenantId}::uuid AND e."supplierId" = ${supplierId}::uuid
      ) x
      ${page.before === null ? Prisma.empty : Prisma.sql`WHERE x.seq < ${page.before}`}
      ORDER BY x.seq DESC
      LIMIT ${page.limit}`;
    return rows.map((r) => ({
      ...r,
      seq: r.seq.toString(),
      balanceAfter: Number(r.balanceAfter),
      createdAt: r.createdAt.toISOString(),
    }));
  }
}
