import { Inject, Injectable } from '@nestjs/common';
import { algiersDay, type DocType, type FiscalJournalKind, type PaymentMode } from '@erp/shared';
import { ClockService } from '../clock/clock.service';
import { tenantContext } from '../common/tenant-context';
import { APP_CONFIG, type AppConfig, softwareVersion } from '../config/app-config';
import { type Prisma } from '../generated/prisma/client';
import { type Tx } from '../prisma/prisma.service';
import { fiscalHash, GENESIS_HASH } from './fiscal-canonical';

/** What a caller says about the event; the service adds the chain fields and the hash. */
export interface FiscalLineInput {
  docType: DocType;
  kind: FiscalJournalKind;
  refId: string;
  /** The document number (`BL-2026-000001`): its year is the chain's year. */
  number: string;
  /** `YYYY-MM-DD`. */
  documentDate: string;
  clientId?: string | null;
  totalHt?: string | null;
  totalTva?: string | null;
  totalTtc?: string | null;
  timbre?: string | null;
  amount?: string | null;
  paymentMode?: PaymentMode | null;
  /** A facture made from BLs, or its cancellation. */
  groupedFromBls?: boolean;
  /** Written by the backfill only: the line was made after the fact. */
  backfilled?: boolean;
  /** Defaults to the clock; the caller may pass the instant it already read. */
  createdAt?: Date;
  /** Stored version; the backfill passes null (no release made those documents). */
  softwareVersion?: string | null;
  /** The chain's year when it is not the number's (a bounce books into the bounce year). */
  year?: number;
}

export interface FiscalLineResult {
  hash: string;
  seq: number;
  year: number;
}

/** The year inside `PREFIX-YYYY-NNNNNN`: the chain's year, never recomputed from a date. */
export function yearOfNumber(number: string): number {
  const m = /^[A-Z]+-(\d{4})-\d+$/.exec(number);
  if (!m?.[1]) throw new Error(`Fiscal journal: cannot read the year of number ${number}`);
  return Number(m[1]);
}

const fromDay = (d: string): Date => new Date(`${d}T00:00:00.000Z`);

/**
 * The hash-chained fiscal journal (phase 45, F3). One chain per (tenant, docType, year).
 *
 * `appendInTx` MUST run while the `document_sequences` row of that chain is locked by the same
 * transaction: right after `DocumentNumberingService.next` for a numbered document, or after
 * `lockChainInTx` when no number is taken (a bounced cheque). That lock serializes the writers
 * of a chain, so reading the head and inserting the next line cannot fork or leave a gap.
 */
@Injectable()
export class FiscalJournalService {
  constructor(
    private readonly clock: ClockService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.version = softwareVersion(config);
  }

  private readonly version: string;

  /** The release stored on every line. */
  get softwareVersion(): string {
    return this.version;
  }

  async appendInTx(tx: Tx, line: FiscalLineInput): Promise<FiscalLineResult> {
    const [one] = await this.appendManyInTx(tx, [line]);
    if (!one) throw new Error('FiscalJournalService.appendInTx: no line written');
    return one;
  }

  /**
   * Several lines of ONE chain, in order, with the head read once. Same lock rule as
   * `appendInTx`. The backfill uses it to write a whole chain of old documents.
   */
  async appendManyInTx(tx: Tx, lines: FiscalLineInput[]): Promise<FiscalLineResult[]> {
    const ctx = tenantContext.get();
    if (!ctx || ctx.system) {
      throw new Error('FiscalJournalService.appendInTx: needs a request tenant');
    }
    const tenantId = tenantContext.requireTenantId();
    const first = lines[0];
    if (!first) return [];
    const docType = first.docType;
    const year = first.year ?? yearOfNumber(first.number);

    const head = await tx.fiscalJournal.findFirst({
      where: { docType, year },
      orderBy: { seq: 'desc' },
      select: { seq: true, hash: true },
    });
    let seq = head?.seq ?? 0;
    let prevHash = head?.hash ?? GENESIS_HASH;

    const results: FiscalLineResult[] = [];
    const data: Prisma.FiscalJournalCreateManyInput[] = [];
    for (const line of lines) {
      const lineYear = line.year ?? yearOfNumber(line.number);
      if (line.docType !== docType || lineYear !== year) {
        throw new Error('FiscalJournalService.appendManyInTx: lines of one chain only');
      }
      const createdAt = line.createdAt ?? this.clock.now();
      seq += 1;
      const row = {
        tenantId,
        docType,
        year,
        seq,
        kind: line.kind,
        refId: line.refId,
        number: line.number,
        documentDate: line.documentDate,
        businessDay: algiersDay(createdAt),
        clientId: line.clientId ?? null,
        totalHt: line.totalHt ?? null,
        totalTva: line.totalTva ?? null,
        totalTtc: line.totalTtc ?? null,
        timbre: line.timbre ?? null,
        amount: line.amount ?? null,
        paymentMode: line.paymentMode ?? null,
        groupedFromBls: line.groupedFromBls ?? false,
        softwareVersion: line.softwareVersion === undefined ? this.version : line.softwareVersion,
        createdAt,
      };
      const hash = fiscalHash(prevHash, row);
      data.push({
        ...row,
        documentDate: fromDay(row.documentDate),
        businessDay: fromDay(row.businessDay),
        prevHash,
        hash,
        backfilled: line.backfilled ?? false,
      });
      results.push({ hash, seq, year });
      prevHash = hash;
    }
    for (let i = 0; i < data.length; i += 500) {
      await tx.fiscalJournal.createMany({ data: data.slice(i, i + 500) });
    }
    return results;
  }
}
