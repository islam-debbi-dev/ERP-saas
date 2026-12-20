import { Injectable, Logger } from '@nestjs/common';
import {
  addDays,
  algiersDay,
  algiersDayBounds,
  daysInMonth,
  type FiscalClosingContent,
  FiscalPeriod,
} from '@erp/shared';
import { ClockService } from '../clock/clock.service';
import { tenantContext } from '../common/tenant-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { GENESIS_HASH } from '../documents/fiscal-canonical';
import {
  buildContent,
  closingHash,
  type GrandTotal,
  ZERO_GRAND_TOTAL,
} from './fiscal-closing-content';
import { FiscalSigningService } from './fiscal-signing';
import { chainHeadsUpTo, firstJournalDay, journalGroups, missingCounts } from './fiscal-queries';

/** A period of the calendar, `YYYY-MM-DD` both ends included. */
export interface PeriodRange {
  period: FiscalPeriod;
  start: string;
  end: string;
}

/** The instant a period closes: two days after its last day, at 00:10 Algiers. */
export function closingDueAt(end: string): Date {
  return new Date(algiersDayBounds(addDays(end, 2)).start.getTime() + 10 * 60 * 1000);
}

export function monthRange(day: string): PeriodRange {
  const start = `${day.slice(0, 7)}-01`;
  const end = `${day.slice(0, 7)}-${String(daysInMonth(Number(day.slice(0, 4)), Number(day.slice(5, 7)))).padStart(2, '0')}`;
  return { period: FiscalPeriod.MONTH, start, end };
}

export function yearRange(day: string): PeriodRange {
  const y = day.slice(0, 4);
  return { period: FiscalPeriod.YEAR, start: `${y}-01-01`, end: `${y}-12-31` };
}

export function dayRange(day: string): PeriodRange {
  return { period: FiscalPeriod.DAY, start: day, end: day };
}

export interface TenantCloseResult {
  tenantId: string;
  closed: number;
  /** Why nothing was closed for this tenant, when it was skipped. */
  skipped?: string;
}

const LOCK_PREFIX = 'fiscal-closing:';

/**
 * A closing totals a whole day, month or year of a tenant's journal in one transaction; a
 * month or a year of a busy tenant can pass Prisma's default 5 s. Closings run in the
 * background job or a CLI, never in a request.
 */
const CLOSING_TX = { maxWait: 30_000, timeout: 2 * 60_000 } as const;

/**
 * Closes the days, months and years of the fiscal journal (phase 45, F3).
 *
 * - Day D closes on D+2 at 00:10 Algiers: a document can still be backdated to D during D+1.
 *   A month closes on day 2 of the next month, a year on January 2, each after its parts.
 * - The grouping key is the `documentDate` of the journal lines, never the clock of the write.
 * - One transaction per closing, in order, no gap: a missing day closes before a later one.
 *   Idempotent: the unique key (tenant, period, periodStart) makes a second run a no-op.
 * - A tenant with a document that has no journal line yet (the backfill has not run) is skipped.
 * - One chain of closings per tenant (`seq`, `prevHash`, `hash`), signed when a key is set.
 */
@Injectable()
export class FiscalClosingService {
  private readonly logger = new Logger('FiscalClosing');

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly signing: FiscalSigningService,
  ) {}

  /** Every tenant, in id order. */
  async closeAllDue(only?: string): Promise<{ tenants: TenantCloseResult[]; closed: number }> {
    const tenants = await tenantContext.runAsSystem(() =>
      this.prisma.db.tenant.findMany({
        where: only ? { id: only } : {},
        select: { id: true },
        orderBy: { id: 'asc' },
      }),
    );
    const results: TenantCloseResult[] = [];
    for (const t of tenants) {
      try {
        results.push(await tenantContext.run({ tenantId: t.id }, () => this.closeTenant(t.id)));
      } catch (err) {
        // One tenant's failure never stops the others; the next run retries it.
        const message = err instanceof Error ? err.message : String(err);
        this.logger.error(`closing failed for tenant ${t.id}: ${message}`);
        results.push({ tenantId: t.id, closed: 0, skipped: `error: ${message}` });
      }
    }
    return { tenants: results, closed: results.reduce((s, r) => s + r.closed, 0) };
  }

  /** Closes everything due for the tenant of the current context. */
  async closeTenant(tenantId: string): Promise<TenantCloseResult> {
    const missing = await missingCounts(this.prisma.db, tenantId);
    if (missing.total > 0) {
      this.logger.warn(
        `tenant ${tenantId} skipped: ${missing.total} document(s) have no journal line yet (run fiscal:backfill)`,
      );
      return { tenantId, closed: 0, skipped: 'backfill-pending' };
    }
    const first = await firstJournalDay(this.prisma.db, tenantId);
    if (!first) return { tenantId, closed: 0 };

    const now = this.clock.now();
    let closed = 0;
    for (;;) {
      const next = await this.nextDue(tenantId, first, now);
      if (!next) break;
      if (await this.closeOne(tenantId, next)) closed += 1;
      else break; // another process closed it first: stop, the next run continues
    }
    return { tenantId, closed };
  }

  /** The first period that is due, has its parts closed, and is not closed yet. */
  private async nextDue(tenantId: string, first: string, now: Date): Promise<PeriodRange | null> {
    const db = this.prisma.db;
    const last = async (period: FiscalPeriod) =>
      db.fiscalClosing.findFirst({
        where: { period },
        orderBy: { periodStart: 'desc' },
        select: { periodEnd: true },
      });
    const iso = (d: Date): string => d.toISOString().slice(0, 10);

    const lastDay = await last(FiscalPeriod.DAY);
    const nextDay = lastDay ? addDays(iso(lastDay.periodEnd), 1) : first;
    if (closingDueAt(nextDay).getTime() <= now.getTime()) return dayRange(nextDay);

    const lastMonth = await last(FiscalPeriod.MONTH);
    const nextMonth = monthRange(lastMonth ? addDays(iso(lastMonth.periodEnd), 1) : first);
    if (
      closingDueAt(nextMonth.end).getTime() <= now.getTime() &&
      (await this.partsClosed(tenantId, nextMonth, FiscalPeriod.DAY, first))
    ) {
      return nextMonth;
    }

    const lastYear = await last(FiscalPeriod.YEAR);
    const nextYear = yearRange(lastYear ? addDays(iso(lastYear.periodEnd), 1) : first);
    if (
      closingDueAt(nextYear.end).getTime() <= now.getTime() &&
      (await this.partsClosed(tenantId, nextYear, FiscalPeriod.MONTH, first))
    ) {
      return nextYear;
    }
    return null;
  }

  /** Every day (or month) of the range, from the tenant's first day on, has its closing. */
  private async partsClosed(
    tenantId: string,
    range: PeriodRange,
    part: FiscalPeriod,
    first: string,
  ): Promise<boolean> {
    const from = first > range.start ? first : range.start;
    const expected =
      part === FiscalPeriod.DAY
        ? Math.round((Date.parse(range.end) - Date.parse(from)) / 86_400_000) + 1
        : 12 - (Number(from.slice(5, 7)) - 1);
    const have = await this.prisma.db.fiscalClosing.count({
      where: {
        period: part,
        periodStart: { gte: new Date(`${range.start}T00:00:00.000Z`) },
        periodEnd: { lte: new Date(`${range.end}T00:00:00.000Z`) },
      },
    });
    return have >= expected;
  }

  /** One closing in its own transaction. False when it already existed. */
  async closeOne(tenantId: string, range: PeriodRange): Promise<boolean> {
    return this.prisma.db.$transaction(async (tx) => {
      // One closer per tenant at a time; the unique keys are the second guard.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${LOCK_PREFIX + tenantId}))`;
      const start = new Date(`${range.start}T00:00:00.000Z`);
      const exists = await tx.fiscalClosing.findFirst({
        where: { period: range.period, periodStart: start },
        select: { id: true },
      });
      if (exists) return false;

      const head = await tx.fiscalClosing.findFirst({
        orderBy: { seq: 'desc' },
        select: { seq: true, hash: true },
      });
      const prevSame = await tx.fiscalClosing.findFirst({
        where: { period: range.period, periodStart: { lt: start } },
        orderBy: { periodStart: 'desc' },
        select: { grandTotal: true },
      });
      const groups = await journalGroups(tx, tenantId, range.start, range.end);
      const heads = await chainHeadsUpTo(tx, tenantId, range.end);
      const content = buildContent(
        groups,
        heads,
        (prevSame?.grandTotal as GrandTotal | undefined) ?? ZERO_GRAND_TOTAL,
      );

      const seq = (head?.seq ?? 0) + 1;
      const prevHash = head?.hash ?? GENESIS_HASH;
      const createdAt = this.clock.now();
      const hash = closingHash(prevHash, {
        tenantId,
        seq,
        period: range.period,
        periodStart: range.start,
        periodEnd: range.end,
        createdAt,
        content,
      });
      const signed = this.signing.sign(hash);
      await tx.fiscalClosing.create({
        data: {
          tenantId,
          period: range.period,
          periodStart: start,
          periodEnd: new Date(`${range.end}T00:00:00.000Z`),
          totals: content.totals as unknown as Prisma.InputJsonValue,
          cancellationsTotal: content.cancellationsTotal as unknown as Prisma.InputJsonValue,
          returnsTotal: content.returnsTotal as unknown as Prisma.InputJsonValue,
          paymentsByMode: content.paymentsByMode as unknown as Prisma.InputJsonValue,
          lastSeq: content.lastSeq as unknown as Prisma.InputJsonValue,
          grandTotal: content.grandTotal as unknown as Prisma.InputJsonValue,
          seq,
          prevHash,
          hash,
          signature: signed?.signature ?? null,
          signingKeyId: signed?.keyId ?? null,
          createdAt,
        },
      });
      return true;
    }, CLOSING_TX);
  }

  /** The content of a period computed from the journal now (verify and open days use it). */
  async contentOf(
    tenantId: string,
    range: { start: string; end: string },
    previous: GrandTotal,
  ): Promise<FiscalClosingContent> {
    const groups = await journalGroups(this.prisma.db, tenantId, range.start, range.end);
    const heads = await chainHeadsUpTo(this.prisma.db, tenantId, range.end);
    return buildContent(groups, heads, previous);
  }

  /** Today's Algiers day, for callers that print what is due. */
  today(): string {
    return algiersDay(this.clock.now());
  }
}
