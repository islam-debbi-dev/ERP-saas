import { Injectable } from '@nestjs/common';
import {
  DocType,
  ErrorCode,
  OrderStatus,
  Permission,
  type PrintableDocType,
  type PrintFormat,
  PurchaseStatus,
  StockTransferStatus,
  SaleStatus,
  SaleType,
  type StatementQuery,
  type SupplierStatementQuery,
  ShareDocType,
} from '@erp/shared';
import { CancellationsService } from '../cancellations/cancellations.service';
import { AuditService } from '../audit/audit.service';
import type { CurrentUserInfo } from '../auth/auth.types';
import { requirePermission } from '../auth/permissions';
import { ClientsService } from '../clients/clients.service';
import { AppException } from '../common/app-exception';
import { tenantContext } from '../common/tenant-context';
import { ImportFilesService } from '../import-files/import-files.service';
import { PaymentsService } from '../payments/payments.service';
import { PackagingService } from '../packaging/packaging.service';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { ScopeService } from '../sales-force/scope.service';
import { PurchasesService } from '../purchases/purchases.service';
import { SuppliersService } from '../purchases/suppliers.service';
import { SalesService } from '../sales/sales.service';
import { StockTransfersService } from '../stock/stock-transfers.service';
import { TenantsService } from '../tenants/tenants.service';
import { OrdersService } from '../tournees/orders.service';
import {
  annulationDocument,
  avoirDocument,
  orderDocument,
  type PrintContext,
  purchaseDocument,
  transferDocument,
  receiptDocument,
  saleDocument,
  packagingStatementDocument,
  statementDocument,
  supplierStatementDocument,
} from './templates/documents';
import { PrintSlots } from './print-slots';
import { landedCostDocument } from './templates/landed-cost';

/** A document ready to be turned into a PDF. */
export interface PreparedDocument {
  html: string;
  format: PrintFormat;
  filename: string;
  /** Tenant footer text, printed at the bottom of every page. */
  footer: string | null;
}

/** What `prepare` read: the document, short of knowing whether this print is a duplicata. */
interface PrintJob {
  /** The print log line to write; null = not logged (an internal sheet). */
  log: { docType: DocType; docId: string } | null;
  format: PrintFormat;
  build: (duplicate: boolean) => PreparedDocument;
}

/** A cold Chromium can take seconds: the print transaction must outlive the render. */
const PRINT_TX_TIMEOUT_MS = 40_000;
/** Waiting for a free connection of the pool (Prisma's default is 2 s). */
const PRINT_TX_MAX_WAIT_MS = 10_000;
/** A print keeps one connection while it renders: most of the pool (10) stays free. */
const MAX_CONCURRENT_PRINTS = 3;

const SALE_TYPE_OF: Partial<Record<PrintableDocType, SaleType>> = {
  BL: SaleType.BL,
  FAC: SaleType.FACTURE,
};

/**
 * Builds printed documents from the frozen data the owning modules return
 * (SalesService, PurchasesService, PaymentsService, ClientsService) and logs each
 * print: the first print of a document is the original, later ones are DUPLICATA.
 */
@Injectable()
export class PrintingService {
  private readonly slots = new PrintSlots(MAX_CONCURRENT_PRINTS);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly tenants: TenantsService,
    private readonly sales: SalesService,
    private readonly purchases: PurchasesService,
    private readonly payments: PaymentsService,
    private readonly clients: ClientsService,
    private readonly scope: ScopeService,
    private readonly suppliers: SuppliersService,
    private readonly transfers: StockTransfersService,
    private readonly orders: OrdersService,
    private readonly importFiles: ImportFilesService,
    private readonly packaging: PackagingService,
    private readonly cancellations: CancellationsService,
  ) {}

  /** The document as `printDocument` prints it, without a PDF. Counts as a print. */
  document(
    type: PrintableDocType,
    id: string,
    format: PrintFormat | undefined,
    user: CurrentUserInfo,
  ): Promise<PreparedDocument> {
    return this.printDocument(type, id, format, user, (doc) => Promise.resolve(doc));
  }

  /** Builds the document, logs the print and renders it (see `print`). */
  printDocument<T>(
    type: PrintableDocType,
    id: string,
    format: PrintFormat | undefined,
    user: CurrentUserInfo,
    render: (doc: PreparedDocument) => Promise<T>,
  ): Promise<T> {
    return this.print(() => this.prepare(type, id, format, user), user, render);
  }

  /** Everything a document print reads and checks. No transaction, nothing written. */
  private async prepare(
    type: PrintableDocType,
    id: string,
    format: PrintFormat | undefined,
    user: CurrentUserInfo,
  ): Promise<PrintJob> {
    const seller = await this.tenants.getSettings();
    const fmt = format ?? seller.defaultPrintFormat;
    const ctx = (duplicate: boolean): PrintContext => ({ seller, format: fmt, duplicate });
    const done = (html: string, number: string | null): PreparedDocument => ({
      html,
      format: fmt,
      filename: `${number ?? type}.pdf`,
      footer: seller.documentFooter,
    });
    const job = (
      docType: DocType,
      number: string | null,
      html: (c: PrintContext) => string,
    ): PrintJob => ({
      log: { docType, docId: id },
      format: fmt,
      build: (duplicate) => done(html(ctx(duplicate)), number),
    });

    if (type === DocType.AV) {
      const sale = await this.sales.get(await this.sales.saleIdOfReturn(id), user);
      const number = sale.returns.find((r) => r.id === id)?.number ?? null;
      return job(DocType.AV, number, (c) => avoirDocument(sale, id, c));
    }
    if (type === DocType.ANN) {
      // Same right as reading the cancelled document (checked by CancellationsService.get).
      const cancellation = await this.cancellations.get(id, user);
      return job(DocType.ANN, cancellation.number, (c) => annulationDocument(cancellation, c));
    }
    if (type === DocType.TR) {
      const transfer = await this.transfers.get(id);
      if (transfer.status === StockTransferStatus.DRAFT) {
        throw new AppException(ErrorCode.TRANSFER_NOT_VALIDATED, 'A draft transfer is not printed');
      }
      return job(DocType.TR, transfer.number, (c) => transferDocument(transfer, c));
    }
    if (type === DocType.BC) {
      const order = await this.orders.get(id, user);
      if (order.status === OrderStatus.DRAFT) {
        throw new AppException(ErrorCode.ORDER_NOT_CONFIRMED, 'A draft order is not printed');
      }
      return job(DocType.BC, order.number, (c) => orderDocument(order, c));
    }
    if (type === DocType.DI) {
      // Costs and margins: an internal sheet, never a legal document (no DUPLICATA).
      requirePermission(user, Permission.VIEW_COST_AND_MARGIN, {
        message: 'You may not see costs and margins',
      });
      const file = await this.importFiles.get(id);
      const preview = await this.importFiles.preview(id);
      const sheet = done(landedCostDocument(file, preview, ctx(false)), file.number);
      return { log: null, format: 'A4', build: () => ({ ...sheet, format: 'A4' }) };
    }
    if (type === DocType.BR) {
      // As GET /purchases/:id: his dépôts only, and no price without the right to costs.
      const purchase = await this.purchases.get(id, user);
      if (purchase.status === PurchaseStatus.DRAFT) {
        throw new AppException(
          ErrorCode.PURCHASE_NOT_VALIDATED,
          'A draft bon de réception is not printed',
        );
      }
      return job(DocType.BR, purchase.number, (c) => purchaseDocument(purchase, c));
    }
    const sale = await this.sales.get(id, user);
    // /documents/BL/<facture id> is a wrong link, not another way to print it.
    if (sale.type !== SALE_TYPE_OF[type]) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Sale not found');
    }
    if (sale.status === SaleStatus.DRAFT) {
      throw new AppException(ErrorCode.SALE_NOT_VALIDATED, 'A draft is not printed');
    }
    return job(type, sale.number, (c) => saleDocument(sale, c));
  }

  /** 404 unless the user may read this facture or this client's relevé (phase 14 scope). */
  async assertShareable(
    docType: ShareDocType,
    docId: string,
    user: CurrentUserInfo,
  ): Promise<void> {
    if (docType === ShareDocType.FACTURE) await this.sales.get(docId, user);
    else {
      await this.scope.assertOperates(user);
      await this.clients.get(docId, user);
    }
  }

  /** A versement's receipt: logged and rendered like a document. */
  printReceipt<T>(
    id: string,
    format: PrintFormat | undefined,
    user: CurrentUserInfo,
    render: (doc: PreparedDocument) => Promise<T>,
  ): Promise<T> {
    const prepare = async (): Promise<PrintJob> => {
      const seller = await this.tenants.getSettings();
      const fmt = format ?? seller.defaultPrintFormat;
      const payment = await this.payments.get(id, user);
      return {
        log: { docType: DocType.VER, docId: id },
        format: fmt,
        build: (duplicate) => ({
          html: receiptDocument(payment, { seller, format: fmt, duplicate }),
          format: fmt,
          filename: `${payment.number}.pdf`,
          footer: seller.documentFooter,
        }),
      };
    };
    return this.print(prepare, user, render);
  }

  /** The relevé is a report of the account as it is now: never a duplicata. */
  async statement(
    clientId: string,
    query: StatementQuery,
    format: PrintFormat | undefined,
    user?: CurrentUserInfo,
  ): Promise<PreparedDocument> {
    const seller = await this.tenants.getSettings();
    const fmt = format ?? seller.defaultPrintFormat;
    const client = await this.clients.get(clientId, user);
    const statement = await this.clients.statement(clientId, query, user);
    return {
      html: statementDocument(statement, client, { seller, format: fmt }),
      format: fmt,
      filename: `releve-${client.code}-${query.from}-${query.to}.pdf`,
      footer: seller.documentFooter,
    };
  }

  /** Relevé d'emballages (phase 20): every entry of the client, never a duplicata. */
  async packagingStatement(
    clientId: string,
    format: PrintFormat | undefined,
    user: CurrentUserInfo,
  ): Promise<PreparedDocument> {
    const seller = await this.tenants.getSettings();
    const fmt = format ?? seller.defaultPrintFormat;
    const client = await this.clients.get(clientId, user);
    const entries = await this.packaging.statement(clientId, user);
    const { balances } = await this.packaging.ofClient(clientId, { limit: 1 }, user);
    return {
      html: packagingStatementDocument(entries, balances, client, { seller, format: fmt }),
      format: fmt,
      filename: `emballages-${client.code}.pdf`,
      footer: seller.documentFooter,
    };
  }

  /** Relevé fournisseur (phase 21): a report of the account, never a duplicata. */
  async supplierStatement(
    supplierId: string,
    query: SupplierStatementQuery,
    format: PrintFormat | undefined,
  ): Promise<PreparedDocument> {
    const seller = await this.tenants.getSettings();
    const fmt = format ?? seller.defaultPrintFormat;
    // The route asks SUPPLIERS_ACCOUNT.
    const supplier = await this.suppliers.get(supplierId, true);
    const statement = await this.suppliers.statement(supplierId, query);
    return {
      html: supplierStatementDocument(statement, supplier, { seller, format: fmt }),
      format: fmt,
      filename: `releve-fournisseur-${supplier.code ?? supplier.id.slice(0, 8)}-${query.from}-${query.to}.pdf`,
      footer: seller.documentFooter,
    };
  }

  /**
   * A facture opened through a share link (phase 21). Not a print: nothing is added to
   * the print log, and it is a DUPLICATA once the original was printed.
   */
  async sharedFacture(id: string): Promise<PreparedDocument> {
    const seller = await this.tenants.getSettings();
    const sale = await this.sales.get(id);
    if (sale.type !== SaleType.FACTURE || sale.status === SaleStatus.DRAFT) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Sale not found');
    }
    const printed = await this.prisma.db.documentPrint.count({
      where: { docType: DocType.FAC, docId: id },
    });
    const fmt = seller.defaultPrintFormat;
    return {
      html: saleDocument(sale, { seller, format: fmt, duplicate: printed > 0 }),
      format: fmt,
      filename: `${sale.number ?? 'FAC'}.pdf`,
      footer: seller.documentFooter,
    };
  }

  /**
   * Reads the document, then logs the print and renders the PDF in one transaction, so a
   * render that fails or times out logs nothing: the retry is still the original, not a
   * DUPLICATA. The advisory lock is held until the PDF exists, so two simultaneous first
   * prints still make exactly one original.
   *
   * The reads come first, outside the transaction. A print that asks the pool for a
   * connection while its transaction holds one deadlocks with the others as soon as there
   * are as many prints as connections (12 at once blocked the whole API for 40 s).
   */
  private print<T>(
    prepare: () => Promise<PrintJob>,
    user: CurrentUserInfo,
    render: (doc: PreparedDocument) => Promise<T>,
  ): Promise<T> {
    return this.slots.run(async () => {
      const { log, format, build } = await prepare();
      if (!log) return render(build(false));
      return this.prisma.db.$transaction(
        async (tx) => render(build(await this.writePrint(tx, log, format, user))),
        { timeout: PRINT_TX_TIMEOUT_MS, maxWait: PRINT_TX_MAX_WAIT_MS },
      );
    });
  }

  /** Appends to the print log and says whether this print is a duplicata. `tx` only. */
  private async writePrint(
    tx: Tx,
    { docType, docId }: { docType: DocType; docId: string },
    format: PrintFormat,
    user: CurrentUserInfo,
  ): Promise<boolean> {
    const tenantId = tenantContext.requireTenantId();
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${docId}, 0))`;
    const earlier = await tx.documentPrint.count({ where: { docType, docId } });
    await tx.documentPrint.create({
      data: { tenantId, docType, docId, format, printedBy: user.id },
    });
    await this.audit.log(tx, {
      action: 'DOCUMENT_PRINTED',
      entity: docType,
      entityId: docId,
      after: { format, duplicate: earlier > 0 },
    });
    return earlier > 0;
  }
}
