import {
  computeTotals,
  Permission,
  type PurchaseDto,
  PurchaseStatus,
  toMoneyString,
  toQtyString,
} from '@erp/shared';
import type { CurrentUserInfo } from '../auth/auth.types';
import { can } from '../auth/permissions';
import { Prisma } from '../generated/prisma/client';

export const purchaseInclude = {
  supplier: { select: { id: true, name: true } },
  warehouse: { select: { id: true, name: true } },
  importFile: { select: { id: true, number: true, status: true } },
  paidCashAccount: { select: { id: true, name: true } },
  lines: { orderBy: { position: 'asc' }, include: { returnLines: { select: { qtyBase: true } } } },
  returns: { orderBy: { createdAt: 'asc' }, include: { lines: true } },
  packaging: {
    orderBy: [{ packagingType: { name: 'asc' } }, { packagingTypeId: 'asc' }],
    include: { packagingType: { select: { name: true } } },
  },
} satisfies Prisma.PurchaseInclude;

export type PurchaseWithRelations = Prisma.PurchaseGetPayload<{ include: typeof purchaseInclude }>;

export const toIsoDate = (d: Date): string => d.toISOString().slice(0, 10);
export const fromIsoDate = (s: string): Date => new Date(`${s}T00:00:00.000Z`);

/**
 * Who reads the costs of a BR (audit-02 B-7): VIEW_COST_AND_MARGIN, and, while it is a
 * draft, whoever can enter it (he types those figures).
 */
export function showsPurchaseCost(
  user: Pick<CurrentUserInfo, 'permissions'>,
  status: PurchaseStatus,
): boolean {
  return (
    can(user, Permission.VIEW_COST_AND_MARGIN) ||
    (status === PurchaseStatus.DRAFT && can(user, Permission.PURCHASES_CREATE))
  );
}

/**
 * Supplier documents always show the supplier's TVA (see snapshotLines). Without
 * `showCost` every amount is null; quantities, products and parties stay.
 */
export function toPurchaseDto(p: PurchaseWithRelations, showCost: boolean): PurchaseDto {
  const cost = <T>(value: T): T | null => (showCost ? value : null);
  const totals = computeTotals(
    p.lines.map((l) => ({
      qty: l.qty.toString(),
      unitPrice: l.unitCost.toString(),
      tvaRate: l.tvaRate.toString(),
    })),
    true,
  );
  return {
    id: p.id,
    number: p.number,
    status: p.status,
    supplier: p.supplier,
    warehouse: p.warehouse,
    documentDate: toIsoDate(p.documentDate),
    supplierRef: p.supplierRef,
    note: p.note,
    totalHt: cost(toMoneyString(p.totalHt.toString())),
    totalTva: cost(toMoneyString(p.totalTva.toString())),
    totalTtc: cost(toMoneyString(p.totalTtc.toString())),
    tvaByRate: cost(
      totals.tvaByRate.map((r) => ({
        rate: r.rate.toFixed(2),
        baseHt: toMoneyString(r.baseHt),
        tva: toMoneyString(r.tva),
      })),
    ),
    paidAmount: cost(toMoneyString(p.paidAmount.toString())),
    paidMode: p.paidMode,
    paidCashAccount: p.paidCashAccount,
    currency: p.currency,
    exchangeRate: p.exchangeRate.toString(),
    totalCurrency: p.totalCurrency ? cost(toMoneyString(p.totalCurrency.toString())) : null,
    importFile: p.importFile,
    version: p.version,
    createdAt: p.createdAt.toISOString(),
    validatedAt: p.validatedAt?.toISOString() ?? null,
    cancelledAt: p.cancelledAt?.toISOString() ?? null,
    lines: p.lines.map((l) => ({
      id: l.id,
      position: l.position,
      productId: l.productId,
      unitId: l.unitId,
      designation: l.designation,
      unitCode: l.unitCode,
      unitName: l.unitName,
      factorToBase: toQtyString(l.factorToBase.toString()),
      tvaRate: l.tvaRate.toFixed(2),
      qty: toQtyString(l.qty.toString()),
      qtyBase: toQtyString(l.qtyBase.toString()),
      unitCost: cost(l.unitCost.toFixed(4)),
      lineHt: cost(toMoneyString(l.lineHt.toString())),
      unitCostCurrency: cost(l.unitCostCurrency?.toFixed(4) ?? null),
      landedUnitCostBase: cost(l.landedUnitCostBase?.toFixed(4) ?? null),
      returnedQtyBase: toQtyString(
        l.returnLines.reduce((sum, r) => sum.plus(r.qtyBase), new Prisma.Decimal(0)).toString(),
      ),
    })),
    returns: p.returns.map((r) => ({
      id: r.id,
      number: r.number,
      note: r.note,
      totalHt: cost(toMoneyString(r.totalHt.toString())),
      totalTva: cost(toMoneyString(r.totalTva.toString())),
      totalTtc: cost(toMoneyString(r.totalTtc.toString())),
      createdAt: r.createdAt.toISOString(),
      lines: r.lines.map((rl) => ({
        purchaseLineId: rl.purchaseLineId,
        qty: toQtyString(rl.qty.toString()),
        qtyBase: toQtyString(rl.qtyBase.toString()),
        lineHt: cost(toMoneyString(rl.lineHt.toString())),
      })),
    })),
    packagingReceived: p.packaging.map((x) => ({
      packagingTypeId: x.packagingTypeId,
      name: x.packagingType.name,
      qty: x.qty,
    })),
  };
}
