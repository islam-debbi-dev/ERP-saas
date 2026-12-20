import { Injectable } from '@nestjs/common';
import {
  addDays,
  algiersDay,
  type FiscalClosingsPageDto,
  type FiscalClosingsQuery,
  FiscalPeriod,
  type FiscalOpenDaysDto,
  type FiscalStatusDto,
} from '@erp/shared';
import { ClockService } from '../clock/clock.service';
import { tenantContext } from '../common/tenant-context';
import { PrismaService } from '../prisma/prisma.service';
import { buildContent, ZERO_GRAND_TOTAL } from './fiscal-closing-content';
import { closingDueAt } from './fiscal-closing.service';
import { chainSummary, firstJournalDay, journalGroups } from './fiscal-queries';
import { FiscalSigningService } from './fiscal-signing';
import { toClosingDto } from './fiscal-verify.service';

/** Reads for the Intégrité page: no recomputation, no write. */
@Injectable()
export class FiscalStatusService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly signing: FiscalSigningService,
  ) {}

  async status(): Promise<FiscalStatusDto> {
    const tenantId = tenantContext.requireTenantId();
    const db = this.prisma.db;
    const [last, closingsCount, chains] = await Promise.all([
      db.fiscalClosing.findFirst({ orderBy: { seq: 'desc' } }),
      db.fiscalClosing.count(),
      chainSummary(db, tenantId),
    ]);
    return {
      lastClosing: last ? toClosingDto(last) : null,
      closingsCount,
      chains: chains.map((c) => ({
        chain: `${c.docType}-${c.year}`,
        docType: c.docType,
        year: c.year,
        count: c.count,
        lastSeq: c.lastSeq,
      })),
      signingEnabled: this.signing.enabled,
      currentKey: this.signing.current(),
      knownKeys: this.signing.knownKeys(),
    };
  }

  /** Closed periods, newest first; `cursor` is the `periodStart` of the last item of a page. */
  async closings(q: FiscalClosingsQuery): Promise<FiscalClosingsPageDto> {
    const start: { gte?: Date; lte?: Date; lt?: Date } = {};
    if (q.from) start.gte = new Date(`${q.from}T00:00:00.000Z`);
    if (q.to) start.lte = new Date(`${q.to}T00:00:00.000Z`);
    if (q.cursor) start.lt = new Date(`${q.cursor}T00:00:00.000Z`);
    const rows = await this.prisma.db.fiscalClosing.findMany({
      where: { ...(q.period ? { period: q.period } : {}), periodStart: start },
      orderBy: [{ periodStart: 'desc' }, { seq: 'desc' }],
      take: q.limit + 1,
    });
    const page = rows.slice(0, q.limit);
    const next = rows.length > q.limit ? page[page.length - 1] : undefined;
    return {
      items: page.map(toClosingDto),
      nextCursor: next ? next.periodStart.toISOString().slice(0, 10) : null,
    };
  }

  /** Days that have journal lines and no day closing yet, computed from the journal now. */
  async openDays(): Promise<FiscalOpenDaysDto> {
    const tenantId = tenantContext.requireTenantId();
    const db = this.prisma.db;
    const lastDay = await db.fiscalClosing.findFirst({
      where: { period: FiscalPeriod.DAY },
      orderBy: { periodStart: 'desc' },
      select: { periodEnd: true },
    });
    const from = lastDay
      ? addDays(lastDay.periodEnd.toISOString().slice(0, 10), 1)
      : await firstJournalDay(db, tenantId);
    if (!from) return { items: [] };
    const to = addDays(algiersDay(this.clock.now()), 1);
    const groups = await journalGroups(db, tenantId, from, to);
    const byDay = new Map<string, typeof groups>();
    for (const g of groups) byDay.set(g.day, [...(byDay.get(g.day) ?? []), g]);
    const items = [...byDay.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([day, list]) => {
        const figures = buildContent(list, [], ZERO_GRAND_TOTAL);
        return {
          day,
          dueAt: closingDueAt(day).toISOString(),
          lineCount: list.reduce((s, g) => s + g.n, 0),
          netTtc: figures.grandTotal.ttc,
          figures,
        };
      });
    return { items };
  }
}
