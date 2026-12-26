import { Injectable } from '@nestjs/common';
import {
  computeTotals,
  DocType,
  ErrorCode,
  isWholeQuantity,
  money,
  type PurchaseDto,
  type PurchaseReturnInput,
  PurchaseStatus,
  qty,
  StockMovementType,
  SupplierLedgerType,
  toBase,
  toQtyString,
  type ValidatePurchaseInput,
  WarehouseType,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { CatalogService } from '../catalog/catalog.service';
import { AppException } from '../common/app-exception';
import { tenantContext } from '../common/tenant-context';
import { DocumentNumberingService } from '../documents/document-numbering.service';
import {
  type SupplierPackagingCount,
  SupplierPackagingLedgerService,
} from '../packaging/supplier-packaging-ledger.service';
import type { CurrentUserInfo } from '../auth/auth.types';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { ScopeService } from '../sales-force/scope.service';
import { StockService } from '../stock/stock.service';
import { baseUnitCost } from '../stock/unit-conversion';
import { WarehousesService } from '../stock/warehouses.service';
import { snapshotLines } from './purchase-lines';
import { lockImportFile, lockImportFileOpen } from './import-file-lock';
import { lockPurchase, PurchasesService } from './purchases.service';
import { SupplierAccountService } from './supplier-account.service';
import { SupplierPaymentsService } from './supplier-payments.service';
import { BUSINESS_TX } from '../prisma/business-tx';

/**
 * The steps of a bon de réception that have effects: validation (stock in, CUMP),
 * cancellation (reversing movements) and supplier returns (retour fournisseur).
 * Every one runs in a single transaction with the purchase row locked.
 */
@Injectable()
export class PurchaseWorkflowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly purchases: PurchasesService,
    private readonly stock: StockService,
    private readonly catalog: CatalogService,
    private readonly numbering: DocumentNumberingService,
    private readonly audit: AuditService,
    private readonly account: SupplierAccountService,
    private readonly warehouses: WarehousesService,
    private readonly scope: ScopeService,
    private readonly supplierPayments: SupplierPaymentsService,
    private readonly packaging: SupplierPackagingLedgerService,
  ) {}

  async validate(
    id: string,
    input: ValidatePurchaseInput,
    user: CurrentUserInfo,
  ): Promise<PurchaseDto> {
    await this.prisma.db.$transaction(async (tx) => {
      await this.purchases.assertInScope(tx, user, id);
      // Lock order with the dossier (phase 22): dossier first, then its BRs, as closing does.
      const peek = await tx.purchase.findUnique({ where: { id }, select: { importFileId: true } });
      if (peek?.importFileId) await lockImportFileOpen(tx, peek.importFileId);
      const current = await lockPurchase(tx, id);
      if (current.status !== PurchaseStatus.DRAFT) {
        throw new AppException(ErrorCode.PURCHASE_NOT_DRAFT, 'Only a draft can be validated', {
          status: current.status,
        });
      }
      if (current.importFileId !== (peek?.importFileId ?? null)) {
        throw new AppException(ErrorCode.PURCHASE_MODIFIED, 'Purchase changed since it was read');
      }
      const inTransit = current.importFileId !== null;
      const purchase = await tx.purchase.findUniqueOrThrow({
        where: { id },
        include: { lines: true, packaging: true },
      });
      if (purchase.lines.length === 0) throw new AppException(ErrorCode.PURCHASE_EMPTY, 'No lines');
      const tenantId = tenantContext.requireTenantId();
      const assujetti = await this.assujettiTva(tx);
      // The supplier's currency today must still be the draft's (it can only change
      // while the supplier has nothing, but a draft can be older than the change).
      const supplierCurrency = await this.account.currencyOf(tx, purchase.supplierId);
      if (supplierCurrency !== purchase.currency) {
        throw new AppException(ErrorCode.CURRENCY_MISMATCH, 'Supplier currency changed', {
          currency: purchase.currency,
          supplierCurrency,
        });
      }
      const fx =
        purchase.currency === 'DZD'
          ? null
          : { currency: purchase.currency, rate: purchase.exchangeRate.toString() };

      // Freeze the lines as the products are today.
      const { lines, totals, totalCurrency } = await snapshotLines(
        tx,
        purchase.lines.map((l) => ({
          productId: l.productId,
          unitId: l.unitId,
          qty: l.qty.toString(),
          // A foreign line is re-converted from the supplier's price, never twice.
          unitCost: (fx ? (l.unitCostCurrency ?? l.unitCost) : l.unitCost).toString(),
        })),
        fx,
      );
      await tx.purchaseLine.deleteMany({ where: { purchaseId: id } });
      await tx.purchaseLine.createMany({
        data: lines.map((l) => ({ ...l, tenantId, purchaseId: id })),
      });

      // The dépôt chosen on the BR, else the default one; one the user works in (phase 24).
      const warehouseId = await this.warehouses.resolve(tx, purchase.warehouseId);
      await this.scope.assertWarehouse(tx, user, warehouseId);
      const number = await this.numbering.next(tx, tenantId, DocType.BR);
      // In a dossier d'importation the goods are on the way: no stock until it is closed
      // at the coût de revient (ImportFilesService.close).
      await this.stock.applyMovements(
        tx,
        (inTransit ? [] : lines).map((l) => ({
          productId: l.productId,
          warehouseId,
          type: StockMovementType.PURCHASE,
          qtyBase: l.qtyBase,
          // Under IFU (not assujetti) purchase TVA cannot be recovered: it is part of the cost.
          unitCost: baseUnitCost(
            assujetti
              ? l.unitCost
              : money(l.unitCost).times(money(l.tvaRate).div(100).plus(1)).toString(),
            l.factorToBase,
          ),
          refType: 'Purchase',
          refId: id,
          note: number,
        })),
      );
      await this.catalog.updatePrices(tx, input.priceUpdates);
      await tx.purchase.update({
        where: { id },
        data: {
          number,
          status: inTransit ? PurchaseStatus.IN_TRANSIT : PurchaseStatus.VALIDATED,
          warehouseId,
          totalHt: totals.totalHt.toString(),
          totalTva: totals.totalTva.toString(),
          totalTtc: totals.totalTtc.toString(),
          totalCurrency: totalCurrency?.toString() ?? null,
          validatedAt: new Date(),
          validatedBy: tenantContext.get()?.userId ?? null,
          version: { increment: 1 },
        },
      });
      // Dettes fournisseurs (phase 21): the BR as it stores it, minus what was paid on the spot.
      if (totals.totalTtc.gt(0)) {
        await this.account.post(tx, [
          {
            supplierId: purchase.supplierId,
            type: SupplierLedgerType.PURCHASE,
            amount: totals.totalTtc.toString(),
            amountCurrency: totalCurrency?.toString() ?? null,
            label: number,
            refType: 'Purchase',
            refId: id,
          },
        ]);
      }
      // Paid on the spot: a real règlement since phase 34, with its mode and its account.
      const paid = money(purchase.paidAmount.toString());
      if (paid.gt(0)) {
        await this.supplierPayments.createForPurchaseInTx(
          tx,
          {
            purchaseId: id,
            purchaseNumber: number,
            supplierId: purchase.supplierId,
            amount: paid.toString(),
            mode: purchase.paidMode,
            cashAccountId: purchase.paidCashAccountId,
            warehouseId,
          },
          user,
        );
      }
      // The supplier's packaging enters with the goods (phase 49): in a dossier, at its close.
      const packaging = inTransit
        ? []
        : await this.packaging.receive(tx, [
            {
              id,
              number,
              supplierId: purchase.supplierId,
              packaging: purchase.packaging,
            },
          ]);
      await this.audit.log(tx, {
        action: 'PURCHASE_VALIDATED',
        entity: 'Purchase',
        entityId: id,
        after: {
          number,
          totalTtc: totals.totalTtc.toString(),
          ...(fx ? { currency: fx.currency, exchangeRate: fx.rate } : {}),
          ...(inTransit ? { status: PurchaseStatus.IN_TRANSIT } : {}),
          priceUpdates: input.priceUpdates.length,
          ...(packaging.length > 0 ? { packaging } : {}),
        },
      });
    }, BUSINESS_TX);
    return this.purchases.get(id, user);
  }

  /**
   * A draft is simply abandoned. A validated BR is reversed with PURCHASE_RETURN
   * movements for what is still received (received minus already returned).
   */
  async cancel(id: string, user: CurrentUserInfo): Promise<PurchaseDto> {
    await this.prisma.db.$transaction(async (tx) => {
      await this.purchases.assertInScope(tx, user, id);
      const peek = await tx.purchase.findUnique({ where: { id }, select: { importFileId: true } });
      if (peek?.importFileId) await lockImportFile(tx, peek.importFileId);
      const current = await lockPurchase(tx, id);
      if (current.status === PurchaseStatus.CANCELLED) {
        throw new AppException(ErrorCode.PURCHASE_NOT_VALIDATED, 'Already cancelled');
      }
      // Its stock entered at the dossier's coût de revient: correct with a retour fournisseur.
      if (current.status === PurchaseStatus.VALIDATED && current.importFileId) {
        throw new AppException(ErrorCode.PURCHASE_IN_IMPORT_FILE, 'Closed dossier: use a return', {
          importFileId: current.importFileId,
        });
      }
      let packaging: SupplierPackagingCount[] = [];
      if (current.status === PurchaseStatus.IN_TRANSIT) {
        // No stock yet: only the supplier account goes back.
        const purchase = await tx.purchase.findUniqueOrThrow({
          where: { id },
          select: { supplierId: true, number: true },
        });
        const net = await this.account.netWithCurrency(tx, { refType: 'Purchase', refIds: [id] });
        if (!net.amount.isZero()) {
          const foreign = (await this.account.currencyOf(tx, purchase.supplierId)) !== 'DZD';
          await this.account.post(tx, [
            {
              supplierId: purchase.supplierId,
              type: SupplierLedgerType.REVERSAL,
              amount: net.amount.negated().toString(),
              amountCurrency: foreign ? net.amountCurrency.negated().toString() : null,
              label: purchase.number ?? '',
              refType: 'Purchase',
              refId: id,
            },
          ]);
        }
        await this.supplierPayments.cancelForPurchaseInTx(tx, id, purchase.number ?? '', user);
      }
      if (current.status === PurchaseStatus.VALIDATED) {
        const purchase = await tx.purchase.findUniqueOrThrow({
          where: { id },
          include: { lines: { include: { returnLines: { select: { qtyBase: true } } } } },
        });
        const reversals = purchase.lines
          .map((l) => ({
            productId: l.productId,
            remaining: qty(l.qtyBase.toString()).minus(
              l.returnLines.reduce((sum, r) => sum.plus(r.qtyBase.toString()), qty(0)),
            ),
          }))
          .filter((r) => r.remaining.gt(0));
        // Out of the dépôt that received it (BR before phase 15: the default one).
        const warehouseId = purchase.warehouseId ?? (await this.warehouses.defaultId(tx));
        await this.stock.applyMovements(
          tx,
          reversals.map((r) => ({
            productId: r.productId,
            warehouseId,
            type: StockMovementType.PURCHASE_RETURN,
            qtyBase: r.remaining.negated().toString(),
            refType: 'Purchase',
            refId: id,
            // Language-neutral: the stock card shows notes as-is in every UI language.
            note: purchase.number,
          })),
        );
        // Take back exactly what the BR and its retours still leave on the account.
        const returnIds = (
          await tx.purchaseReturn.findMany({ where: { purchaseId: id }, select: { id: true } })
        ).map((r) => r.id);
        const ofBr = await this.account.netWithCurrency(tx, { refType: 'Purchase', refIds: [id] });
        const ofReturns = await this.account.netWithCurrency(tx, {
          refType: 'PurchaseReturn',
          refIds: returnIds,
        });
        const net = ofBr.amount.plus(ofReturns.amount);
        const netCurrency = ofBr.amountCurrency.plus(ofReturns.amountCurrency);
        if (!net.isZero()) {
          const foreign = (await this.account.currencyOf(tx, purchase.supplierId)) !== 'DZD';
          await this.account.post(tx, [
            {
              supplierId: purchase.supplierId,
              type: SupplierLedgerType.REVERSAL,
              amount: net.negated().toString(),
              amountCurrency: foreign ? netCurrency.negated().toString() : null,
              label: purchase.number ?? '',
              refType: 'Purchase',
              refId: id,
            },
          ]);
        }
        await this.supplierPayments.cancelForPurchaseInTx(tx, id, purchase.number ?? '', user);
        packaging = await this.packaging.reverseForPurchase(tx, { id, number: purchase.number });
      }
      // A draft may have no dépôt, and a cancelled BR needs one (CHECK
      // purchases_warehouse_when_not_draft_check).
      const warehouseId =
        current.status === PurchaseStatus.DRAFT
          ? await this.draftWarehouse(tx, user, id)
          : undefined;
      await tx.purchase.update({
        where: { id },
        data: {
          status: PurchaseStatus.CANCELLED,
          ...(warehouseId ? { warehouseId } : {}),
          cancelledAt: new Date(),
          cancelledBy: tenantContext.get()?.userId ?? null,
          version: { increment: 1 },
        },
      });
      await this.audit.log(tx, {
        action: 'PURCHASE_CANCELLED',
        entity: 'Purchase',
        entityId: id,
        before: { status: current.status },
        ...(packaging.length > 0 ? { after: { packaging } } : {}),
      });
    }, BUSINESS_TX);
    return this.purchases.get(id, user);
  }

  /**
   * The dépôt an abandoned draft is filed under: its own, else the dépôt principal. Someone
   * who does not work in the dépôt principal gets one of his, or he could no longer open
   * the BR he just cancelled.
   */
  private async draftWarehouse(tx: Tx, user: CurrentUserInfo, id: string): Promise<string> {
    const draft = await tx.purchase.findUniqueOrThrow({
      where: { id },
      select: { warehouseId: true },
    });
    if (draft.warehouseId) return draft.warehouseId;
    const main = await this.warehouses.defaultId(tx);
    const { warehouseIds } = await this.scope.warehouses(user, tx);
    if (!warehouseIds || warehouseIds.includes(main)) return main;
    const own = await tx.warehouse.findFirst({
      where: { id: { in: warehouseIds }, type: { not: WarehouseType.VEHICLE }, deletedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    return own?.id ?? main;
  }

  /** Retour fournisseur: returns part of a validated BR, never more than what is left. */
  async createReturn(
    id: string,
    input: PurchaseReturnInput,
    user: CurrentUserInfo,
  ): Promise<PurchaseDto> {
    await this.prisma.db.$transaction(async (tx) => {
      await this.purchases.assertInScope(tx, user, id);
      const current = await lockPurchase(tx, id);
      if (current.status !== PurchaseStatus.VALIDATED) {
        throw new AppException(
          ErrorCode.PURCHASE_NOT_VALIDATED,
          'Only a validated BR can be returned',
        );
      }
      const purchase = await tx.purchase.findUniqueOrThrow({
        where: { id },
        include: {
          lines: {
            include: {
              returnLines: { select: { qtyBase: true } },
              product: { select: { baseUnit: { select: { allowsDecimal: true } } } },
            },
          },
        },
      });
      const byId = new Map(purchase.lines.map((l) => [l.id, l]));
      const tenantId = tenantContext.requireTenantId();
      const seen = new Set<string>();

      const returnLines = input.lines.map((r) => {
        const line = byId.get(r.purchaseLineId);
        if (!line || seen.has(r.purchaseLineId)) {
          throw new AppException(ErrorCode.VALIDATION_FAILED, 'Unknown or repeated purchase line', {
            purchaseLineId: r.purchaseLineId,
          });
        }
        seen.add(r.purchaseLineId);
        // The factor frozen on the line, not the product's current one.
        const qtyBase = toBase(r.qty, line.factorToBase.toString());
        if (!line.product.baseUnit.allowsDecimal && !isWholeQuantity(qtyBase)) {
          throw new AppException(
            ErrorCode.INVALID_PRODUCT_UNITS,
            'This product is counted in whole units',
            {
              rule: 'whole_quantity_required',
              productId: line.productId,
            },
          );
        }
        const returned = line.returnLines.reduce(
          (sum, x) => sum.plus(x.qtyBase.toString()),
          qty(0),
        );
        const available = qty(line.qtyBase.toString()).minus(returned);
        if (qtyBase.gt(available)) {
          throw new AppException(
            ErrorCode.RETURN_EXCEEDS_RECEIVED,
            'More than what is left to return',
            {
              purchaseLineId: line.id,
              availableQtyBase: toQtyString(available),
            },
          );
        }
        return { line, qty: r.qty, qtyBase };
      });
      const totals = computeTotals(
        returnLines.map((r) => ({
          qty: r.qty,
          unitPrice: r.line.unitCost.toString(),
          tvaRate: r.line.tvaRate.toString(),
        })),
        true,
      );
      // A foreign BR is returned at the supplier's price too (its account is in currency).
      const totalCurrency =
        purchase.currency === 'DZD'
          ? null
          : computeTotals(
              returnLines.map((r) => ({
                qty: r.qty,
                unitPrice: (r.line.unitCostCurrency ?? '0').toString(),
                tvaRate: '0',
              })),
              true,
            ).totalTtc;
      const warehouseId = await this.warehouses.resolve(tx, input.warehouseId, () =>
        Promise.resolve(purchase.warehouseId),
      );
      await this.scope.assertWarehouse(tx, user, warehouseId);
      const number = await this.numbering.next(tx, tenantId, DocType.RF);
      const created = await tx.purchaseReturn.create({
        data: {
          tenantId,
          number,
          warehouseId,
          purchaseId: id,
          supplierId: purchase.supplierId,
          note: input.note,
          totalHt: totals.totalHt.toString(),
          totalTva: totals.totalTva.toString(),
          totalTtc: totals.totalTtc.toString(),
          createdBy: tenantContext.get()?.userId ?? null,
        },
      });
      await tx.purchaseReturnLine.createMany({
        data: returnLines.map((r, i) => ({
          tenantId,
          returnId: created.id,
          purchaseLineId: r.line.id,
          productId: r.line.productId,
          qty: r.qty,
          qtyBase: r.qtyBase.toString(),
          unitCost: r.line.unitCost.toString(),
          tvaRate: r.line.tvaRate.toString(),
          lineHt: totals.lines[i]?.lineHt.toString() ?? '0',
        })),
      });
      // Exits never change the CUMP.
      await this.stock.applyMovements(
        tx,
        returnLines.map((r) => ({
          productId: r.line.productId,
          warehouseId,
          type: StockMovementType.PURCHASE_RETURN,
          qtyBase: r.qtyBase.negated().toString(),
          refType: 'PurchaseReturn',
          refId: created.id,
          note: number,
        })),
      );
      if (totals.totalTtc.gt(0)) {
        await this.account.post(tx, [
          {
            supplierId: purchase.supplierId,
            type: SupplierLedgerType.RETURN,
            amount: totals.totalTtc.negated().toString(),
            amountCurrency: totalCurrency?.negated().toString() ?? null,
            label: number,
            refType: 'PurchaseReturn',
            refId: created.id,
          },
        ]);
      }
      await this.audit.log(tx, {
        action: 'PURCHASE_RETURN_CREATED',
        entity: 'Purchase',
        entityId: id,
        after: { number, lines: input.lines, totalTtc: totals.totalTtc.toString() },
      });
    }, BUSINESS_TX);
    return this.purchases.get(id, user);
  }

  private async assujettiTva(tx: Tx): Promise<boolean> {
    const t = await tx.tenant.findUniqueOrThrow({
      where: { id: tenantContext.requireTenantId() },
      select: { assujettiTva: true },
    });
    return t.assujettiTva;
  }
}
