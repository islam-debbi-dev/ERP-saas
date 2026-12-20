import { Injectable } from '@nestjs/common';
import {
  type FiscalBreakDto,
  type FiscalClosingContent,
  type FiscalClosingDto,
  type FiscalVerifyResultDto,
} from '@erp/shared';
import { tenantContext } from '../common/tenant-context';
import { ClockService } from '../clock/clock.service';
import { fiscalHash, GENESIS_HASH } from '../documents/fiscal-canonical';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import {
  buildContent,
  type ChainHead,
  closingHash,
  type GrandTotal,
  stableJson,
  ZERO_GRAND_TOTAL,
} from './fiscal-closing-content';
import { chainHeadsByDay, chainSummary, journalGroups, missingCounts } from './fiscal-queries';
import { FiscalSigningService } from './fiscal-signing';

/** Rows read per batch, one short read each (keyset on `seq`). */
const BATCH = 2000;
/** A batch read that takes longer than this is cut by Postgres (a stuck read never piles up). */
const BATCH_TIMEOUT_MS = 5_000;
/** The whole-table checks of the documents (anti-joins) get more room than a batch. */
const WIDE_TIMEOUT_MS = 30_000;
const MAX_BREAKS = 50;

type ClosingRow = Awaited<ReturnType<PrismaService['db']['fiscalClosing']['findFirst']>> & object;

const day = (d: Date): string => d.toISOString().slice(0, 10);

/** Per chain, the highest seq of the lines dated up to each day that has lines (ascending). */
type HeadsByDay = Awaited<ReturnType<typeof chainHeadsByDay>>;

/** Same answer as `chainHeadsUpTo` (max seq of the lines dated up to `to`), from memory. */
function headsUpTo(heads: HeadsByDay, to: string): ChainHead[] {
  const out: ChainHead[] = [];
  for (const h of heads.values()) {
    let lo = 0;
    let hi = h.days.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (h.days[mid]![0] <= to) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) out.push({ docType: h.docType, year: h.year, lastSeq: h.days[lo - 1]![1] });
  }
  return out;
}

export function toClosingDto(c: ClosingRow): FiscalClosingDto {
  return {
    id: c.id,
    period: c.period,
    periodStart: day(c.periodStart),
    periodEnd: day(c.periodEnd),
    totals: c.totals as unknown as FiscalClosingContent['totals'],
    cancellationsTotal:
      c.cancellationsTotal as unknown as FiscalClosingContent['cancellationsTotal'],
    returnsTotal: c.returnsTotal as unknown as FiscalClosingContent['returnsTotal'],
    paymentsByMode: c.paymentsByMode as unknown as FiscalClosingContent['paymentsByMode'],
    lastSeq: c.lastSeq as unknown as FiscalClosingContent['lastSeq'],
    grandTotal: c.grandTotal as unknown as FiscalClosingContent['grandTotal'],
    seq: c.seq,
    prevHash: c.prevHash,
    hash: c.hash,
    signature: c.signature,
    signingKeyId: c.signingKeyId,
    createdAt: c.createdAt.toISOString(),
  };
}

/**
 * Recomputes the fiscal chains and closings of one tenant and reports the breaks (phase 45,
 * F3). Rows are read in keyset batches of 2000 by `seq`, each in its own short transaction with a
 * low `statement_timeout`, never a whole table at once, so memory stays flat and no read holds a
 * connection for long. This class only computes; "one run at a time" and the stored result are
 * the job's business (`FiscalVerifyJob`).
 *
 * Checks: every journal chain (gap, link to the previous line, own hash recomputed from the
 * stored fields); every document hash and totals against its line; every document has its line;
 * the closing chain (gap, link, hash); each closing's content against the journal and its grand
 * total against the previous closing of its kind; each signature against the key it names.
 */
@Injectable()
export class FiscalVerifyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly signing: FiscalSigningService,
  ) {}

  /** Recomputes everything for the tenant of the current context (no lock, no storage). */
  async verify(): Promise<FiscalVerifyResultDto> {
    return this.run(tenantContext.requireTenantId());
  }

  /** One short read: its own transaction, `statement_timeout` set for it only. */
  private short<T>(ms: number, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('statement_timeout', ${String(ms)}, true)`;
        return fn(tx);
      },
      { timeout: ms * 4 },
    );
  }

  private async run(tenantId: string): Promise<FiscalVerifyResultDto> {
    const breaks: FiscalBreakDto[] = [];
    const add = (b: FiscalBreakDto): void => {
      if (breaks.length < MAX_BREAKS) breaks.push(b);
    };

    // 1. Journal chains.
    const chains = [];
    for (const c of await this.short(WIDE_TIMEOUT_MS, (tx) => chainSummary(tx, tenantId))) {
      const name = `${c.docType}-${c.year}`;
      const broken = await this.scanChain(c.docType, c.year, name, add);
      chains.push({
        chain: name,
        docType: c.docType,
        year: c.year,
        count: c.count,
        lastSeq: c.lastSeq,
        ok: !broken,
      });
    }

    // 2. Documents against the journal.
    const documents = await this.checkDocuments(tenantId, add);

    // 3. Closings.
    const closings = await this.checkClosings(tenantId, add);

    return {
      ok: breaks.length === 0,
      checkedAt: this.clock.now().toISOString(),
      chains,
      closings,
      documents,
      firstBreak: breaks[0] ?? null,
      breaks,
    };
  }

  /** True when the chain has a break (the scan of that chain stops at the first one). */
  private async scanChain(
    docType: string,
    year: number,
    name: string,
    add: (b: FiscalBreakDto) => void,
  ): Promise<boolean> {
    let cursor = 0;
    let expectedSeq = 1;
    let prev = GENESIS_HASH;
    for (;;) {
      const rows = await this.short(BATCH_TIMEOUT_MS, (tx) =>
        tx.fiscalJournal.findMany({
          where: { docType: docType as never, year, seq: { gt: cursor } },
          orderBy: { seq: 'asc' },
          take: BATCH,
        }),
      );
      if (rows.length === 0) return false;
      for (const row of rows) {
        const base = { chain: name, seq: row.seq, ref: row.number };
        if (row.seq !== expectedSeq) {
          add({
            ...base,
            type: 'CHAIN_GAP',
            expected: String(expectedSeq),
            stored: String(row.seq),
          });
          return true;
        }
        if (row.prevHash !== prev) {
          add({ ...base, type: 'CHAIN_PREV_HASH', expected: prev, stored: row.prevHash });
          return true;
        }
        const computed = fiscalHash(row.prevHash, row);
        if (computed !== row.hash) {
          add({ ...base, type: 'CHAIN_HASH', expected: computed, stored: row.hash });
          return true;
        }
        prev = row.hash;
        expectedSeq += 1;
        cursor = row.seq;
      }
    }
  }

  private checkDocuments(
    tenantId: string,
    add: (b: FiscalBreakDto) => void,
  ): Promise<FiscalVerifyResultDto['documents']> {
    // Each statement of the transaction has its own `statement_timeout`.
    return this.short(WIDE_TIMEOUT_MS, (tx) => this.checkDocumentsIn(tx, tenantId, add));
  }

  private async checkDocumentsIn(
    db: Tx,
    tenantId: string,
    add: (b: FiscalBreakDto) => void,
  ): Promise<FiscalVerifyResultDto['documents']> {
    const missing = await missingCounts(db, tenantId);
    if (missing.total > 0) {
      const first = await db.$queryRaw<Array<{ number: string }>>`
        SELECT s.number FROM sales s
        WHERE s."tenantId" = ${tenantId}::uuid AND s.status IN ('VALIDATED', 'CANCELLED')
          AND s.number IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM fiscal_journal j WHERE j."tenantId" = s."tenantId"
                          AND j."refId" = s.id AND j.kind = 'SALE_VALIDATED')
        UNION ALL
        SELECT p.number FROM payments p
        WHERE p."tenantId" = ${tenantId}::uuid
          AND NOT EXISTS (SELECT 1 FROM fiscal_journal j WHERE j."tenantId" = p."tenantId"
                          AND j."refId" = p.id AND j.kind = 'PAYMENT')
        UNION ALL
        SELECT r.number FROM sale_returns r
        WHERE r."tenantId" = ${tenantId}::uuid
          AND NOT EXISTS (SELECT 1 FROM fiscal_journal j WHERE j."tenantId" = r."tenantId"
                          AND j."refId" = r.id AND j.kind = 'RETURN')
        LIMIT 5`;
      for (const f of first) {
        add({
          type: 'DOCUMENT_WITHOUT_LINE',
          chain: null,
          seq: null,
          ref: f.number,
          expected: 'a journal line',
          stored: null,
        });
      }
      if (first.length === 0) {
        add({
          type: 'DOCUMENT_WITHOUT_LINE',
          chain: null,
          seq: null,
          ref: null,
          expected: 'a journal line or an ANN',
          stored: `${missing.total} document(s)`,
        });
      }
    }

    // The stored hash of a document must be the hash of its line; its figures must be the line's.
    type Mismatch = { number: string; stored: string | null; expected: string | null };
    const hashMismatches: Mismatch[] = [
      ...(await db.$queryRaw<Mismatch[]>`
        SELECT s.number, s."fiscalHash" AS stored, j.hash AS expected FROM sales s
        LEFT JOIN fiscal_journal j ON j."tenantId" = s."tenantId" AND j."refId" = s.id
                                  AND j.kind = 'SALE_VALIDATED'
        WHERE s."tenantId" = ${tenantId}::uuid AND s."fiscalHash" IS NOT NULL
          AND s."fiscalHash" IS DISTINCT FROM j.hash
        ORDER BY s.number LIMIT 5`),
      ...(await db.$queryRaw<Mismatch[]>`
        SELECT p.number, p."fiscalHash" AS stored, j.hash AS expected FROM payments p
        LEFT JOIN fiscal_journal j ON j."tenantId" = p."tenantId" AND j."refId" = p.id
                                  AND j.kind = 'PAYMENT'
        WHERE p."tenantId" = ${tenantId}::uuid AND p."fiscalHash" IS NOT NULL
          AND p."fiscalHash" IS DISTINCT FROM j.hash
        ORDER BY p.number LIMIT 5`),
      ...(await db.$queryRaw<Mismatch[]>`
        SELECT r.number, r."fiscalHash" AS stored, j.hash AS expected FROM sale_returns r
        LEFT JOIN fiscal_journal j ON j."tenantId" = r."tenantId" AND j."refId" = r.id
                                  AND j.kind = 'RETURN'
        WHERE r."tenantId" = ${tenantId}::uuid AND r."fiscalHash" IS NOT NULL
          AND r."fiscalHash" IS DISTINCT FROM j.hash
        ORDER BY r.number LIMIT 5`),
      ...(await db.$queryRaw<Mismatch[]>`
        SELECT c.number, c."fiscalHash" AS stored, j.hash AS expected FROM cancellations c
        LEFT JOIN fiscal_journal j ON j."tenantId" = c."tenantId" AND j."refId" = c.id
                                  AND j.kind = 'CANCELLATION'
        WHERE c."tenantId" = ${tenantId}::uuid AND c."fiscalHash" IS NOT NULL
          AND c."fiscalHash" IS DISTINCT FROM j.hash
        ORDER BY c.number LIMIT 5`),
    ];
    for (const m of hashMismatches) {
      add({
        type: 'DOCUMENT_HASH',
        chain: null,
        seq: null,
        ref: m.number,
        expected: m.expected,
        stored: m.stored,
      });
    }

    const fieldMismatches: Array<{ number: string }> = [
      ...(await db.$queryRaw<Array<{ number: string }>>`
        SELECT s.number FROM sales s
        JOIN fiscal_journal j ON j."tenantId" = s."tenantId" AND j."refId" = s.id
                             AND j.kind = 'SALE_VALIDATED'
        WHERE s."tenantId" = ${tenantId}::uuid
          AND (s."totalHt" IS DISTINCT FROM j."totalHt" OR s."totalTva" IS DISTINCT FROM j."totalTva"
               OR s."totalTtc" IS DISTINCT FROM j."totalTtc" OR s.timbre IS DISTINCT FROM j.timbre
               OR s."documentDate" IS DISTINCT FROM j."documentDate")
        ORDER BY s.number LIMIT 5`),
      ...(await db.$queryRaw<Array<{ number: string }>>`
        SELECT p.number FROM payments p
        JOIN fiscal_journal j ON j."tenantId" = p."tenantId" AND j."refId" = p.id
                             AND j.kind = 'PAYMENT'
        WHERE p."tenantId" = ${tenantId}::uuid
          AND (p.amount IS DISTINCT FROM j.amount OR p.mode IS DISTINCT FROM j."paymentMode")
        ORDER BY p.number LIMIT 5`),
      ...(await db.$queryRaw<Array<{ number: string }>>`
        SELECT r.number FROM sale_returns r
        JOIN fiscal_journal j ON j."tenantId" = r."tenantId" AND j."refId" = r.id
                             AND j.kind = 'RETURN'
        WHERE r."tenantId" = ${tenantId}::uuid
          AND (r."totalHt" IS DISTINCT FROM j."totalHt" OR r."totalTva" IS DISTINCT FROM j."totalTva"
               OR r."totalTtc" IS DISTINCT FROM j."totalTtc")
        ORDER BY r.number LIMIT 5`),
    ];
    for (const m of fieldMismatches) {
      add({
        type: 'DOCUMENT_FIELDS',
        chain: null,
        seq: null,
        ref: m.number,
        expected: 'the figures of its journal line',
        stored: 'different figures on the document',
      });
    }

    return {
      withoutLine: missing.total,
      hashMismatches: hashMismatches.length,
      fieldMismatches: fieldMismatches.length,
    };
  }

  private async checkClosings(
    tenantId: string,
    add: (b: FiscalBreakDto) => void,
  ): Promise<FiscalVerifyResultDto['closings']> {
    // Chain heads by day, read once: the head of a closing is a lookup, not a scan of the journal.
    const heads = await this.short(WIDE_TIMEOUT_MS, (tx) => chainHeadsByDay(tx, tenantId));
    let cursor = 0;
    let expectedSeq = 1;
    let prev = GENESIS_HASH;
    let count = 0;
    let unsigned = 0;
    let broken = false;
    let last: ClosingRow | null = null;
    const previousGrand = new Map<string, GrandTotal>();

    scan: for (;;) {
      const rows = await this.short(BATCH_TIMEOUT_MS, (tx) =>
        tx.fiscalClosing.findMany({
          where: { seq: { gt: cursor } },
          orderBy: { seq: 'asc' },
          take: BATCH,
        }),
      );
      if (rows.length === 0) break;
      for (const row of rows) {
        const base = {
          chain: 'CLOSINGS',
          seq: row.seq,
          ref: `${row.period} ${day(row.periodStart)}`,
        };
        count += 1;
        last = row;
        const fail = (b: FiscalBreakDto): void => {
          broken = true;
          add(b);
        };
        if (row.seq !== expectedSeq) {
          fail({
            ...base,
            type: 'CLOSING_GAP',
            expected: String(expectedSeq),
            stored: String(row.seq),
          });
          break scan;
        }
        if (row.prevHash !== prev) {
          fail({ ...base, type: 'CLOSING_PREV_HASH', expected: prev, stored: row.prevHash });
          break scan;
        }
        const stored = toClosingDto(row);
        const computed = closingHash(row.prevHash, {
          tenantId,
          seq: row.seq,
          period: row.period,
          periodStart: row.periodStart,
          periodEnd: row.periodEnd,
          createdAt: row.createdAt,
          content: stored,
        });
        if (computed !== row.hash) {
          fail({ ...base, type: 'CLOSING_HASH', expected: computed, stored: row.hash });
          break scan;
        }
        prev = row.hash;
        expectedSeq += 1;
        cursor = row.seq;

        // Signature against the key it names.
        if (row.signature === null) {
          unsigned += 1;
        } else {
          const check = this.signing.check(row.hash, row.signature, row.signingKeyId);
          if (check === 'INVALID') {
            fail({
              ...base,
              type: 'SIGNATURE_INVALID',
              expected: row.signingKeyId,
              stored: row.signature,
            });
          } else if (check === 'UNKNOWN_KEY') {
            fail({
              ...base,
              type: 'SIGNATURE_UNKNOWN_KEY',
              expected: null,
              stored: row.signingKeyId,
            });
          }
        }

        // Content against the journal, and the grand total against the previous one.
        const startDay = day(row.periodStart);
        const endDay = day(row.periodEnd);
        const groups = await this.short(BATCH_TIMEOUT_MS, (tx) =>
          journalGroups(tx, tenantId, startDay, endDay),
        );
        const previous = previousGrand.get(row.period) ?? ZERO_GRAND_TOTAL;
        const fresh = buildContent(groups, headsUpTo(heads, endDay), previous);
        const pick = (c: FiscalClosingContent) => ({
          totals: c.totals,
          cancellationsTotal: c.cancellationsTotal,
          returnsTotal: c.returnsTotal,
          paymentsByMode: c.paymentsByMode,
          lastSeq: c.lastSeq,
        });
        if (stableJson(pick(fresh)) !== stableJson(pick(stored))) {
          fail({
            ...base,
            type: 'CLOSING_TOTALS',
            expected: stableJson(pick(fresh)),
            stored: stableJson(pick(stored)),
          });
        } else if (stableJson(fresh.grandTotal) !== stableJson(stored.grandTotal)) {
          fail({
            ...base,
            type: 'CLOSING_GRAND_TOTAL',
            expected: stableJson(fresh.grandTotal),
            stored: stableJson(stored.grandTotal),
          });
        }
        previousGrand.set(row.period, stored.grandTotal);
      }
    }
    return {
      count,
      lastSeq: last?.seq ?? 0,
      unsigned,
      ok: !broken,
      last: last ? toClosingDto(last) : null,
    };
  }
}
