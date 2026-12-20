import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import {
  algiersDay,
  CancellationTargetType,
  DocType,
  FiscalJournalKind,
  type PaymentMode,
} from '@erp/shared';
import { negated } from '../documents/cancellation-writer.service';
import { documentYear, DocumentNumberingService } from '../documents/document-numbering.service';
import { type FiscalLineInput, FiscalJournalService } from '../documents/fiscal-journal.service';
import { tenantContext } from '../common/tenant-context';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { FiscalClosingService } from './fiscal-closing.service';
import { type MissingCounts, missingCounts } from './fiscal-queries';

export interface BackfillCheck {
  tenants: Array<{ tenantId: string; missing: MissingCounts }>;
  total: number;
}

export interface BackfillReport {
  tenants: number;
  /** Journal lines written (all flagged `backfilled`). */
  lines: number;
  /** ANN documents written for cancellations made before F3. */
  annWritten: number;
  /** `sales.fiscalHash` and `payments.fiscalHash` set (null to set, once). */
  hashesSet: number;
  /** Old factures recognised as made from BLs. */
  groupedFactures: number;
  /** Cancelled FAC with no sign of being from BLs and no stock movement: to look at by hand. */
  undetermined: string[];
  /** Documents appended after live lines of an existing chain (should not happen). */
  warnings: string[];
  /** Closings written at the end (0 with `close: false`). */
  closed: number;
}

interface SaleRow {
  id: string;
  type: string;
  number: string;
  status: string;
  documentDate: string;
  clientId: string | null;
  totalHt: string;
  totalTva: string;
  totalTtc: string;
  timbre: string;
  softwareVersion: string | null;
  at: Date;
  cancelledAt: Date | null;
  cancelReason: string | null;
  cancelledBy: string | null;
  grouped: boolean;
  noStock: boolean;
}

interface PaymentRow {
  id: string;
  number: string;
  status: string;
  clientId: string | null;
  amount: string;
  mode: PaymentMode;
  softwareVersion: string | null;
  createdAt: Date;
  bouncedAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  cancelledBy: string | null;
}

interface ReturnRow {
  id: string;
  number: string;
  clientId: string | null;
  totalHt: string;
  totalTva: string;
  totalTtc: string;
  softwareVersion: string | null;
  createdAt: Date;
}

const CHUNK = 1000;

/**
 * One chain of one tenant is written in one transaction, so a chain is never left half done.
 * A real tenant has tens of thousands of old documents (staging: 37 529), far past Prisma's
 * default 5 s for an interactive transaction. The backfill runs while the api is stopped
 * (deploy.sh) or by hand, and it only holds the chain's numbering row, so a long limit is safe.
 */
export const BACKFILL_TX = { maxWait: 30_000, timeout: 15 * 60_000 } as const;

const SALE_SELECT = `
  s.id, s.type::text AS type, s.number, s.status::text AS status,
  s."documentDate"::text AS "documentDate", s."clientId",
  s."totalHt"::text AS "totalHt", s."totalTva"::text AS "totalTva",
  s."totalTtc"::text AS "totalTtc", s.timbre::text AS timbre,
  s."softwareVersion", COALESCE(s."validatedAt", s."createdAt") AS at,
  s."cancelledAt", s."cancelReason", s."cancelledBy",
  (s.type = 'FACTURE' AND (
     EXISTS (SELECT 1 FROM sales bl WHERE bl."tenantId" = s."tenantId" AND bl."invoiceId" = s.id)
     OR EXISTS (SELECT 1 FROM audit_logs a WHERE a."tenantId" = s."tenantId"
                AND a.action = 'INVOICE_CREATED_FROM_BLS' AND a.entity = 'Sale'
                AND a."entityId" = s.id::text)
     OR EXISTS (SELECT 1 FROM sale_lines l WHERE l."tenantId" = s."tenantId"
                AND l."saleId" = s.id AND l."sourceLineId" IS NOT NULL))) AS grouped,
  (s.type = 'FACTURE' AND NOT EXISTS (SELECT 1 FROM stock_movements m
                WHERE m."tenantId" = s."tenantId" AND m."refType" = 'Sale'
                AND m."refId"::text = s.id::text)) AS "noStock"`;

/**
 * Journals the documents that existed before F3 (phase 45, F3): every validated or cancelled
 * sale, avoir, versement, bounced cheque, and one backfilled ANN for each sale and versement
 * cancelled before. It only adds rows: the lines are flagged `backfilled`, dated at the
 * document's own time, and chained in number order (ANN: by cancel time). It runs inside each
 * tenant's context like a request, with the app role and no trigger bypass.
 *
 * Idempotent: a document that already has its line is skipped, so a second run writes nothing.
 * It runs in `deploy.sh`, with the API stopped, before the new API takes writes.
 */
@Injectable()
export class FiscalBackfillService {
  private readonly logger = new Logger('FiscalBackfill');

  constructor(
    private readonly prisma: PrismaService,
    private readonly numbering: DocumentNumberingService,
    private readonly journal: FiscalJournalService,
    private readonly closing: FiscalClosingService,
  ) {}

  private async tenantIds(only?: string): Promise<string[]> {
    const tenants = await tenantContext.runAsSystem(() =>
      this.prisma.db.tenant.findMany({
        where: only ? { id: only } : {},
        select: { id: true },
        orderBy: { id: 'asc' },
      }),
    );
    return tenants.map((t) => t.id);
  }

  /** Counts the documents without a journal line; writes nothing. */
  async check(only?: string): Promise<BackfillCheck> {
    const out: BackfillCheck = { tenants: [], total: 0 };
    for (const tenantId of await this.tenantIds(only)) {
      const missing = await tenantContext.run({ tenantId }, () =>
        missingCounts(this.prisma.db, tenantId),
      );
      out.tenants.push({ tenantId, missing });
      out.total += missing.total;
    }
    return out;
  }

  async run(opts: { tenantId?: string; close?: boolean } = {}): Promise<BackfillReport> {
    const report: BackfillReport = {
      tenants: 0,
      lines: 0,
      annWritten: 0,
      hashesSet: 0,
      groupedFactures: 0,
      undetermined: [],
      warnings: [],
      closed: 0,
    };
    for (const tenantId of await this.tenantIds(opts.tenantId)) {
      report.tenants += 1;
      await tenantContext.run({ tenantId }, () => this.tenant(tenantId, report));
    }
    if (opts.close !== false) {
      report.closed = (await this.closing.closeAllDue(opts.tenantId)).closed;
    }
    return report;
  }

  private async tenant(tenantId: string, report: BackfillReport): Promise<void> {
    await this.sales(tenantId, report);
    await this.returns(tenantId, report);
    await this.payments(tenantId, report);
    await this.cancellations(tenantId, report);
  }

  // ------------------------------------------------------------------ sales (BL and FAC)

  private async sales(tenantId: string, report: BackfillReport): Promise<void> {
    const chains = await this.prisma.db.$queryRaw<Array<{ doc: string; year: number }>>`
        SELECT DISTINCT split_part(s.number, '-', 1) AS doc, split_part(s.number, '-', 2)::int AS year
        FROM sales s
        WHERE s."tenantId" = ${tenantId}::uuid AND s.status IN ('VALIDATED', 'CANCELLED')
          AND s.number IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM fiscal_journal j WHERE j."tenantId" = s."tenantId"
                          AND j."refId" = s.id AND j.kind = 'SALE_VALIDATED')
        ORDER BY 1, 2`;
    for (const { doc, year } of chains) {
      await this.prisma.db.$transaction(async (tx) => {
        await this.numbering.lockChainInTx(tx, tenantId, doc as DocType, year);
        const rows = await tx.$queryRawUnsafe<SaleRow[]>(
          `SELECT ${SALE_SELECT} FROM sales s
           WHERE s."tenantId" = $1::uuid AND s.status IN ('VALIDATED', 'CANCELLED')
             AND s.number LIKE $2
             AND NOT EXISTS (SELECT 1 FROM fiscal_journal j WHERE j."tenantId" = s."tenantId"
                             AND j."refId" = s.id AND j.kind = 'SALE_VALIDATED')
           ORDER BY s.number`,
          tenantId,
          `${doc}-${year}-%`,
        );
        if (rows.length === 0) return;
        await this.warnIfLive(
          tx,
          doc as DocType,
          year,
          rows.map((r) => r.number),
          report,
        );
        const lines: FiscalLineInput[] = rows.map((r) => ({
          docType: doc as DocType,
          kind: FiscalJournalKind.SALE_VALIDATED,
          refId: r.id,
          number: r.number,
          documentDate: r.documentDate,
          clientId: r.clientId,
          totalHt: r.totalHt,
          totalTva: r.totalTva,
          totalTtc: r.totalTtc,
          timbre: r.timbre,
          groupedFromBls: r.grouped,
          softwareVersion: r.softwareVersion,
          createdAt: r.at,
          year,
          backfilled: true,
        }));
        const written = await this.journal.appendManyInTx(tx, lines);
        report.lines += written.length;
        report.groupedFactures += rows.filter((r) => r.grouped).length;
        for (const r of rows) {
          if (r.status === 'CANCELLED' && r.type === 'FACTURE' && !r.grouped && r.noStock) {
            report.undetermined.push(r.number);
          }
        }
        // A cancelled sale keeps a null hash (its row is locked); the journal line holds it.
        const live = rows.flatMap((r, i) =>
          r.status === 'VALIDATED' ? [{ id: r.id, hash: written[i]?.hash ?? '' }] : [],
        );
        for (let i = 0; i < live.length; i += CHUNK) {
          const part = live.slice(i, i + CHUNK);
          report.hashesSet += await tx.$executeRaw`
            UPDATE sales s SET "fiscalHash" = u.h
            FROM unnest(${part.map((p) => p.id)}::uuid[], ${part.map((p) => p.hash)}::text[]) AS u(id, h)
            WHERE s.id = u.id AND s."tenantId" = ${tenantId}::uuid
              AND s."fiscalHash" IS NULL AND s.status = 'VALIDATED'`;
        }
      }, BACKFILL_TX);
    }
  }

  // ------------------------------------------------------------------------------ avoirs

  private async returns(tenantId: string, report: BackfillReport): Promise<void> {
    const chains = await this.prisma.db.$queryRaw<Array<{ year: number }>>`
      SELECT DISTINCT split_part(r.number, '-', 2)::int AS year
      FROM sale_returns r
      WHERE r."tenantId" = ${tenantId}::uuid
        AND NOT EXISTS (SELECT 1 FROM fiscal_journal j WHERE j."tenantId" = r."tenantId"
                        AND j."refId" = r.id AND j.kind = 'RETURN')
      ORDER BY 1`;
    for (const { year } of chains) {
      await this.prisma.db.$transaction(async (tx) => {
        await this.numbering.lockChainInTx(tx, tenantId, DocType.AV, year);
        const rows = await tx.$queryRaw<ReturnRow[]>`
          SELECT r.id, r.number, r."clientId", r."totalHt"::text AS "totalHt",
                 r."totalTva"::text AS "totalTva", r."totalTtc"::text AS "totalTtc",
                 r."softwareVersion", r."createdAt"
          FROM sale_returns r
          WHERE r."tenantId" = ${tenantId}::uuid AND r.number LIKE ${`AV-${year}-%`}
            AND NOT EXISTS (SELECT 1 FROM fiscal_journal j WHERE j."tenantId" = r."tenantId"
                            AND j."refId" = r.id AND j.kind = 'RETURN')
          ORDER BY r.number`;
        if (rows.length === 0) return;
        await this.warnIfLive(
          tx,
          DocType.AV,
          year,
          rows.map((r) => r.number),
          report,
        );
        const written = await this.journal.appendManyInTx(
          tx,
          rows.map((r) => ({
            docType: DocType.AV,
            kind: FiscalJournalKind.RETURN,
            refId: r.id,
            number: r.number,
            documentDate: algiersDay(r.createdAt),
            clientId: r.clientId,
            totalHt: r.totalHt,
            totalTva: r.totalTva,
            totalTtc: r.totalTtc,
            softwareVersion: r.softwareVersion,
            createdAt: r.createdAt,
            year,
            backfilled: true,
          })),
        );
        report.lines += written.length;
      }, BACKFILL_TX);
    }
  }

  // ------------------------------------------------------------- versements and bounces

  private async payments(tenantId: string, report: BackfillReport): Promise<void> {
    const years = await this.prisma.db.$queryRaw<Array<{ year: number }>>`
      SELECT year FROM (
        SELECT split_part(p.number, '-', 2)::int AS year FROM payments p
        WHERE p."tenantId" = ${tenantId}::uuid
          AND NOT EXISTS (SELECT 1 FROM fiscal_journal j WHERE j."tenantId" = p."tenantId"
                          AND j."refId" = p.id AND j.kind = 'PAYMENT')
        UNION
        SELECT EXTRACT(YEAR FROM p."bouncedAt" AT TIME ZONE 'Africa/Algiers')::int FROM payments p
        WHERE p."tenantId" = ${tenantId}::uuid AND p.status = 'BOUNCED' AND p."bouncedAt" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM fiscal_journal j WHERE j."tenantId" = p."tenantId"
                          AND j."refId" = p.id AND j.kind = 'PAYMENT_BOUNCED')
      ) y ORDER BY year`;
    for (const { year } of years) {
      await this.prisma.db.$transaction(async (tx) => {
        await this.numbering.lockChainInTx(tx, tenantId, DocType.VER, year);
        const select = `p.id, p.number, p.status::text AS status, p."clientId",
          p.amount::text AS amount, p.mode::text AS mode, p."softwareVersion",
          p."createdAt", p."bouncedAt", p."cancelledAt", p."cancelReason", p."cancelledBy"`;
        const paid = await tx.$queryRawUnsafe<PaymentRow[]>(
          `SELECT ${select} FROM payments p
           WHERE p."tenantId" = $1::uuid AND p.number LIKE $2
             AND NOT EXISTS (SELECT 1 FROM fiscal_journal j WHERE j."tenantId" = p."tenantId"
                             AND j."refId" = p.id AND j.kind = 'PAYMENT')
           ORDER BY p.number`,
          tenantId,
          `VER-${year}-%`,
        );
        const bounced = await tx.$queryRawUnsafe<PaymentRow[]>(
          `SELECT ${select} FROM payments p
           WHERE p."tenantId" = $1::uuid AND p.status = 'BOUNCED' AND p."bouncedAt" IS NOT NULL
             AND EXTRACT(YEAR FROM p."bouncedAt" AT TIME ZONE 'Africa/Algiers')::int = $2::int
             AND NOT EXISTS (SELECT 1 FROM fiscal_journal j WHERE j."tenantId" = p."tenantId"
                             AND j."refId" = p.id AND j.kind = 'PAYMENT_BOUNCED')
           ORDER BY p."bouncedAt", p.number`,
          tenantId,
          year,
        );
        if (paid.length + bounced.length === 0) return;
        await this.warnIfLive(
          tx,
          DocType.VER,
          year,
          [...paid, ...bounced].map((p) => p.number),
          report,
        );
        const lines: FiscalLineInput[] = [
          ...paid.map((p) => ({
            docType: DocType.VER,
            kind: FiscalJournalKind.PAYMENT,
            refId: p.id,
            number: p.number,
            documentDate: algiersDay(p.createdAt),
            clientId: p.clientId,
            amount: p.amount,
            paymentMode: p.mode,
            softwareVersion: p.softwareVersion,
            createdAt: p.createdAt,
            year,
            backfilled: true,
          })),
          ...bounced.map((p) => {
            const at = p.bouncedAt ?? p.createdAt;
            return {
              docType: DocType.VER,
              kind: FiscalJournalKind.PAYMENT_BOUNCED,
              refId: p.id,
              number: p.number,
              documentDate: algiersDay(at),
              clientId: p.clientId,
              amount: negated(p.amount),
              paymentMode: p.mode,
              softwareVersion: p.softwareVersion,
              createdAt: at,
              year,
              backfilled: true,
            };
          }),
        ];
        const written = await this.journal.appendManyInTx(tx, lines);
        report.lines += written.length;
        // The payment trigger lets the hash be set once in any status.
        for (let i = 0; i < paid.length; i += CHUNK) {
          const part = paid.slice(i, i + CHUNK).map((p, k) => ({
            id: p.id,
            hash: written[i + k]?.hash ?? '',
          }));
          report.hashesSet += await tx.$executeRaw`
            UPDATE payments p SET "fiscalHash" = u.h
            FROM unnest(${part.map((x) => x.id)}::uuid[], ${part.map((x) => x.hash)}::text[]) AS u(id, h)
            WHERE p.id = u.id AND p."tenantId" = ${tenantId}::uuid AND p."fiscalHash" IS NULL`;
        }
      }, BACKFILL_TX);
    }
  }

  // ----------------------------------------------------------------- ANN of old cancels

  private async cancellations(tenantId: string, report: BackfillReport): Promise<void> {
    const sales = await this.prisma.db.$queryRawUnsafe<SaleRow[]>(
      `SELECT ${SALE_SELECT} FROM sales s
       WHERE s."tenantId" = $1::uuid AND s.status = 'CANCELLED' AND s.number IS NOT NULL
         AND s."cancelledAt" IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM cancellations c WHERE c."tenantId" = s."tenantId"
                         AND c."targetType" = 'SALE' AND c."targetId" = s.id)`,
      tenantId,
    );
    const payments = await this.prisma.db.$queryRaw<PaymentRow[]>`
      SELECT p.id, p.number, p.status::text AS status, p."clientId", p.amount::text AS amount,
             p.mode::text AS mode, p."softwareVersion", p."createdAt", p."bouncedAt",
             p."cancelledAt", p."cancelReason", p."cancelledBy"
      FROM payments p
      WHERE p."tenantId" = ${tenantId}::uuid AND p.status = 'CANCELLED' AND p."cancelledAt" IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM cancellations c WHERE c."tenantId" = p."tenantId"
                        AND c."targetType" = 'PAYMENT' AND c."targetId" = p.id)`;

    interface Item {
      at: Date;
      rank: number;
      number: string;
      sale?: SaleRow;
      payment?: PaymentRow;
    }
    const items: Item[] = [
      // A payment ANN comes before the ANN of its sale when they share an instant.
      ...payments.map((p) => ({
        at: p.cancelledAt as Date,
        rank: 0,
        number: p.number,
        payment: p,
      })),
      ...sales.map((s) => ({ at: s.cancelledAt as Date, rank: 1, number: s.number, sale: s })),
    ].sort(
      (a, b) =>
        a.at.getTime() - b.at.getTime() || a.rank - b.rank || a.number.localeCompare(b.number),
    );
    const byYear = new Map<number, Item[]>();
    for (const it of items) {
      const y = documentYear(it.at);
      byYear.set(y, [...(byYear.get(y) ?? []), it]);
    }

    for (const [year, list] of [...byYear.entries()].sort((a, b) => a[0] - b[0])) {
      await this.prisma.db.$transaction(async (tx) => {
        await this.numbering.lockChainInTx(tx, tenantId, DocType.ANN, year);
        const done = await tx.cancellation.findMany({
          where: { targetId: { in: list.map((i) => (i.sale ?? i.payment)?.id ?? '') } },
          select: { targetId: true },
        });
        const skip = new Set(done.map((d) => d.targetId));
        const todo = list.filter((i) => !skip.has((i.sale ?? i.payment)?.id ?? ''));
        if (todo.length === 0) return;

        const rows: Array<{
          id: string;
          number: string;
          at: Date;
          item: Item;
          line: FiscalLineInput;
        }> = [];
        for (const it of todo) {
          const id = randomUUID();
          const number = await this.numbering.next(tx, tenantId, DocType.ANN, it.at);
          const s = it.sale;
          const line: FiscalLineInput = {
            docType: DocType.ANN,
            kind: FiscalJournalKind.CANCELLATION,
            refId: id,
            number,
            documentDate: algiersDay(it.at),
            clientId: (s ?? it.payment)?.clientId ?? null,
            ...(s
              ? {
                  totalHt: negated(s.totalHt),
                  totalTva: negated(s.totalTva),
                  totalTtc: negated(s.totalTtc),
                  timbre: negated(s.timbre),
                  groupedFromBls: s.grouped,
                }
              : { amount: negated(it.payment?.amount ?? '0') }),
            softwareVersion: null,
            createdAt: it.at,
            year,
            backfilled: true,
          };
          rows.push({ id, number, at: it.at, item: it, line });
        }
        const written = await this.journal.appendManyInTx(
          tx,
          rows.map((r) => r.line),
        );
        report.lines += written.length;
        report.annWritten += written.length;
        for (const [i, r] of rows.entries()) {
          const s = r.item.sale;
          const p = r.item.payment;
          const l = r.line;
          await tx.cancellation.create({
            data: {
              id: r.id,
              tenantId,
              number: r.number,
              targetType: s ? CancellationTargetType.SALE : CancellationTargetType.PAYMENT,
              targetId: (s ?? p)?.id ?? '',
              targetNumber: (s ?? p)?.number ?? '',
              targetDocType: s ? (s.type === 'FACTURE' ? DocType.FAC : DocType.BL) : DocType.VER,
              documentDate: new Date(`${l.documentDate}T00:00:00.000Z`),
              totalHt: l.totalHt ?? null,
              totalTva: l.totalTva ?? null,
              totalTtc: l.totalTtc ?? null,
              timbre: l.timbre ?? null,
              amount: l.amount ?? null,
              reason: ((s ?? p)?.cancelReason ?? '').slice(0, 255),
              createdBy: (s ?? p)?.cancelledBy ?? null,
              createdAt: r.at,
              softwareVersion: null,
              backfilled: true,
              groupedFromBls: l.groupedFromBls ?? false,
              fiscalHash: written[i]?.hash ?? null,
            },
          });
        }
      }, BACKFILL_TX);
    }
  }

  /** Old documents appended after live lines of the same chain: a warning naming them. */
  private async warnIfLive(
    tx: Tx,
    docType: DocType,
    year: number,
    numbers: string[],
    report: BackfillReport,
  ): Promise<void> {
    const live = await tx.fiscalJournal.count({ where: { docType, year, backfilled: false } });
    if (live === 0) return;
    const message = `chain ${docType}-${year} already has ${live} live line(s): appended after them, flagged backfilled: ${numbers.join(', ')}`;
    this.logger.warn(message);
    report.warnings.push(message);
  }
}
