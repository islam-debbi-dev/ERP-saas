import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  algiersDay,
  CancellationTargetType,
  DocType,
  FiscalJournalKind,
  money,
  type Money,
} from '@erp/shared';
import { ClockService } from '../clock/clock.service';
import { tenantContext } from '../common/tenant-context';
import { type Tx } from '../prisma/prisma.service';
import { DocumentNumberingService } from './document-numbering.service';
import { FiscalJournalService } from './fiscal-journal.service';

export interface CancellationInput {
  targetType: CancellationTargetType;
  targetId: string;
  targetNumber: string;
  /** BL, FAC or VER. */
  targetDocType: DocType;
  clientId: string | null;
  /** Sale: the cancelled totals (positive, as on the document). */
  totals?: { totalHt: string; totalTva: string; totalTtc: string; timbre: string };
  /** Payment: the cancelled amount (positive). */
  amount?: string;
  /** The facture was made from BLs: its ANN is left out of the grand total. */
  groupedFromBls?: boolean;
  reason: string;
  createdBy: string;
}

/** A negated amount that never prints as "-0.00". */
export function negated(value: string | Money): string {
  const d = money(value.toString());
  return d.isZero() ? '0.00' : d.negated().toFixed(2);
}

/**
 * Writes the ANN document of a cancellation and its journal line (phase 45, F3), in the
 * caller's transaction. The document is dated today (Algiers) because a cancel is same-day only.
 * Lock order: call it after the other locks of the cancel (payment rows, stock) and before the
 * client balance, in every cancel path, so the ANN sequence row never closes a cycle.
 */
@Injectable()
export class CancellationWriter {
  constructor(
    private readonly numbering: DocumentNumberingService,
    private readonly journal: FiscalJournalService,
    private readonly clock: ClockService,
  ) {}

  async recordInTx(tx: Tx, input: CancellationInput): Promise<{ id: string; number: string }> {
    const tenantId = tenantContext.requireTenantId();
    const id = randomUUID();
    const now = this.clock.now();
    const documentDate = algiersDay(now);
    const number = await this.numbering.next(tx, tenantId, DocType.ANN, now);
    const isSale = input.targetType === CancellationTargetType.SALE;
    const figures = isSale
      ? {
          totalHt: negated(input.totals?.totalHt ?? '0'),
          totalTva: negated(input.totals?.totalTva ?? '0'),
          totalTtc: negated(input.totals?.totalTtc ?? '0'),
          timbre: negated(input.totals?.timbre ?? '0'),
          amount: null,
        }
      : {
          totalHt: null,
          totalTva: null,
          totalTtc: null,
          timbre: null,
          amount: negated(input.amount ?? '0'),
        };
    const line = await this.journal.appendInTx(tx, {
      docType: DocType.ANN,
      kind: FiscalJournalKind.CANCELLATION,
      refId: id,
      number,
      documentDate,
      clientId: input.clientId,
      createdAt: now,
      groupedFromBls: input.groupedFromBls ?? false,
      ...figures,
    });
    await tx.cancellation.create({
      data: {
        id,
        tenantId,
        number,
        targetType: input.targetType,
        targetId: input.targetId,
        targetNumber: input.targetNumber,
        targetDocType: input.targetDocType,
        documentDate: new Date(`${documentDate}T00:00:00.000Z`),
        ...figures,
        reason: input.reason,
        createdBy: input.createdBy,
        createdAt: now,
        softwareVersion: this.journal.softwareVersion,
        groupedFromBls: input.groupedFromBls ?? false,
        fiscalHash: line.hash,
      },
    });
    return { id, number };
  }
}

/** The ANN of each target id (a map id to { id, number }); targets with none are absent. */
export async function cancellationRefs(
  db: Pick<Tx, 'cancellation'>,
  targetType: CancellationTargetType,
  targetIds: string[],
): Promise<Map<string, { id: string; number: string }>> {
  if (targetIds.length === 0) return new Map();
  const rows = await db.cancellation.findMany({
    where: { targetType, targetId: { in: targetIds } },
    select: { id: true, number: true, targetId: true },
  });
  return new Map(rows.map((r) => [r.targetId, { id: r.id, number: r.number }]));
}
