import { Injectable } from '@nestjs/common';
import { ErrorCode, Feature, SupplierPackagingEntryType } from '@erp/shared';
import { FeaturesService } from '../billing/features.service';
import { AppException } from '../common/app-exception';
import { tenantContext } from '../common/tenant-context';
import { Prisma } from '../generated/prisma/client';
import { type Tx } from '../prisma/prisma.service';

export interface SupplierPackagingEntryInput {
  supplierId: string;
  packagingTypeId: string;
  type: SupplierPackagingEntryType;
  /** Signed: + we hold more of the supplier's packaging, − given back. Never 0. */
  qty: number;
  label: string;
  note?: string | null;
  refType?: string | null;
  refId?: string | null;
}

/** One supplier and packaging type: the count before and after the entries posted. */
export interface SupplierPackagingCount {
  supplierId: string;
  packagingTypeId: string;
  before: number;
  after: number;
}

/** A bon de réception whose goods just entered, with the packaging typed on it. */
export interface ReceivedPackaging {
  id: string;
  number: string | null;
  supplierId: string;
  packaging: { packagingTypeId: string; qty: number }[];
}

interface Row {
  supplierId: string;
  packagingTypeId: string;
  balance: number;
  hasOpening: boolean;
}

const keyOf = (p: { supplierId: string; packagingTypeId: string }) =>
  `${p.supplierId}:${p.packagingTypeId}`;

/**
 * The only way to change a supplier's packaging count (phase 49, AGENTS.md rules 1 and 3).
 * Lock order: after the stock and supplier account rows, the packaging balances by
 * (supplierId, packagingTypeId). Never linked to the client ledger.
 */
@Injectable()
export class SupplierPackagingLedgerService {
  constructor(private readonly features: FeaturesService) {}

  async enabled(): Promise<boolean> {
    const tenantId = tenantContext.requireTenantId();
    return (await this.features.of(tenantId)).features.includes(Feature.PACKAGING);
  }

  async requireEnabled(): Promise<void> {
    if (!(await this.enabled())) {
      throw new AppException(ErrorCode.FEATURE_NOT_IN_PLAN, 'This module is not in your plan', {
        feature: Feature.PACKAGING,
      });
    }
  }

  /** Posts the entries and returns each count before and after, for the audit log. */
  async post(tx: Tx, entries: SupplierPackagingEntryInput[]): Promise<SupplierPackagingCount[]> {
    if (entries.length === 0) return [];
    const rows = await this.lock(tx, entries);
    const counts = new Map<string, SupplierPackagingCount>();
    const tenantId = tenantContext.requireTenantId();
    const createdBy = tenantContext.get()?.userId ?? null;
    for (const e of entries) {
      const row = rows.get(keyOf(e));
      if (!row) throw new Error(`packaging balance row missing for ${keyOf(e)}`);
      const count = counts.get(keyOf(e)) ?? {
        supplierId: e.supplierId,
        packagingTypeId: e.packagingTypeId,
        before: row.balance,
        after: row.balance,
      };
      if (e.type === SupplierPackagingEntryType.OPENING) {
        if (row.hasOpening) {
          throw new AppException(
            ErrorCode.SUPPLIER_PACKAGING_OPENING_ALREADY_SET,
            'Opening packaging count already set',
            { supplierId: e.supplierId, packagingTypeId: e.packagingTypeId },
          );
        }
        row.hasOpening = true;
      }
      row.balance += e.qty;
      count.after = row.balance;
      counts.set(keyOf(e), count);
    }
    await tx.supplierPackagingEntry.createMany({
      data: entries.map((e) => ({
        tenantId,
        supplierId: e.supplierId,
        packagingTypeId: e.packagingTypeId,
        type: e.type,
        qty: e.qty,
        label: e.label,
        note: e.note ?? null,
        refType: e.refType ?? null,
        refId: e.refId ?? null,
        createdBy,
      })),
    });
    for (const row of rows.values()) {
      const { supplierId, packagingTypeId, balance, hasOpening } = row;
      await tx.supplierPackagingBalance.update({
        where: { supplierId_packagingTypeId: { supplierId, packagingTypeId } },
        data: { balance, hasOpening },
      });
    }
    return [...counts.values()];
  }

  /**
   * RECEIPT for each BR, when its goods enter the stock: at validation, or at the close of
   * its dossier. No module check: what was typed while the module was on is posted.
   */
  receive(tx: Tx, purchases: ReceivedPackaging[]): Promise<SupplierPackagingCount[]> {
    return this.post(
      tx,
      purchases.flatMap((p) =>
        p.packaging.map((line) => ({
          supplierId: p.supplierId,
          packagingTypeId: line.packagingTypeId,
          type: SupplierPackagingEntryType.RECEIPT,
          qty: line.qty,
          label: p.number ?? '',
          refType: 'Purchase',
          refId: p.id,
        })),
      ),
    );
  }

  /** Cancel of a BR: takes back exactly the net its entries left, per packaging. */
  async reverseForPurchase(
    tx: Tx,
    purchase: { id: string; number: string | null },
  ): Promise<SupplierPackagingCount[]> {
    const nets = await tx.supplierPackagingEntry.groupBy({
      by: ['supplierId', 'packagingTypeId'],
      where: { refType: 'Purchase', refId: purchase.id },
      _sum: { qty: true },
    });
    return this.post(
      tx,
      nets
        .filter((n) => (n._sum.qty ?? 0) !== 0)
        .map((n) => ({
          supplierId: n.supplierId,
          packagingTypeId: n.packagingTypeId,
          type: SupplierPackagingEntryType.REVERSAL,
          qty: -(n._sum.qty ?? 0),
          label: purchase.number ?? '',
          refType: 'Purchase',
          refId: purchase.id,
        })),
    );
  }

  /** Packaging to give back per supplier: the sum of the positive counts (one query). */
  async toReturn(db: Tx, supplierIds: string[]): Promise<Map<string, number>> {
    if (supplierIds.length === 0) return new Map();
    const rows = await db.supplierPackagingBalance.groupBy({
      by: ['supplierId'],
      where: { supplierId: { in: supplierIds }, balance: { gt: 0 } },
      _sum: { balance: true },
    });
    return new Map(rows.map((r) => [r.supplierId, r._sum.balance ?? 0]));
  }

  /** Every id must be a live packaging type of the company. */
  async checkLiveTypes(tx: Tx, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const found = await tx.packagingType.count({ where: { id: { in: ids }, deletedAt: null } });
    if (found !== new Set(ids).size) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, 'Unknown packaging type', {
        field: 'packagingTypeId',
      });
    }
  }

  /** Creates missing balance rows, then locks them in (supplierId, packagingTypeId) order. */
  private async lock(tx: Tx, entries: SupplierPackagingEntryInput[]): Promise<Map<string, Row>> {
    const tenantId = tenantContext.requireTenantId();
    const pairs = [...new Map(entries.map((e) => [keyOf(e), e] as const)).values()].sort((a, b) =>
      keyOf(a).localeCompare(keyOf(b)),
    );
    for (const p of pairs) {
      await tx.$executeRaw`
        INSERT INTO supplier_packaging_balances
          ("id", "tenantId", "supplierId", "packagingTypeId", "updatedAt")
        VALUES (gen_random_uuid(), ${tenantId}::uuid, ${p.supplierId}::uuid,
                ${p.packagingTypeId}::uuid, CURRENT_TIMESTAMP)
        ON CONFLICT ("supplierId", "packagingTypeId") DO NOTHING`;
    }
    const rows = await tx.$queryRaw<Row[]>`
      SELECT "supplierId"::text AS "supplierId", "packagingTypeId"::text AS "packagingTypeId",
             balance, "hasOpening"
      FROM supplier_packaging_balances
      WHERE "tenantId" = ${tenantId}::uuid
        AND ("supplierId", "packagingTypeId") IN (${Prisma.join(
          pairs.map((p) => Prisma.sql`(${p.supplierId}::uuid, ${p.packagingTypeId}::uuid)`),
        )})
      ORDER BY "supplierId", "packagingTypeId"
      FOR UPDATE`;
    return new Map(rows.map((r) => [keyOf(r), r]));
  }
}
