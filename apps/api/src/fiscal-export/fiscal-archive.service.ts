import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Readable } from 'node:stream';
import { Inject, Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { ErrorCode, type FiscalArchiveDto, FiscalPeriod } from '@erp/shared';
import { AppException } from '../common/app-exception';
import { tenantContext } from '../common/tenant-context';
import { APP_CONFIG, type AppConfig, softwareVersion } from '../config/app-config';
import { type FiscalArchive, type FiscalClosing } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { type ArchiveFile, type ArchiveStore, S3ArchiveStore } from './archive-store';
import { FiscalExportService } from './fiscal-export.service';
import { streamSha256 } from './sha256';

/** `name.zip`, then `-r2` to this one, when other bytes already sit under a key. */
const LAST_REVISION = 9;

export interface TenantArchiveResult {
  tenantId: string;
  archived: number;
  error?: string;
}

const day = (d: Date): string => d.toISOString().slice(0, 10);

/** `<prefix>/<tenantId>/<YYYY>/debvora-fiscal-<YYYY>[-<MM>][-rN].zip`. */
export function archiveKey(
  prefix: string,
  tenantId: string,
  period: FiscalPeriod,
  periodStart: Date,
  revision: number,
): string {
  const start = day(periodStart);
  const year = start.slice(0, 4);
  const name = period === FiscalPeriod.YEAR ? year : start.slice(0, 7);
  const suffix = revision > 1 ? `-r${revision}` : '';
  return `${prefix}/${tenantId}/${year}/debvora-fiscal-${name}${suffix}.zip`;
}

/**
 * The monthly and yearly archives (phase 45, F4): the export of each closed month and year, kept
 * in the object store. Only reads fiscal data; adds one `fiscal_archives` row per closing. An
 * object is never written over.
 */
@Injectable()
export class FiscalArchiveService {
  private readonly logger = new Logger('FiscalArchive');
  /** null: not configured. Tests put a fake store here. */
  store: ArchiveStore | null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly exports: FiscalExportService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.store = config.FISCAL_ARCHIVE_BUCKET ? new S3ArchiveStore(config) : null;
  }

  get configured(): boolean {
    return this.store !== null;
  }

  /** Every tenant (or `only`), in id order; a suspended company is archived like any other. */
  async archiveAll(only?: string): Promise<{ tenants: TenantArchiveResult[]; archived: number }> {
    if (!this.store) return { tenants: [], archived: 0 };
    const tenants = await tenantContext.runAsSystem(() =>
      this.prisma.db.tenant.findMany({
        where: only ? { id: only } : {},
        select: { id: true },
        orderBy: { id: 'asc' },
      }),
    );
    const results: TenantArchiveResult[] = [];
    for (const t of tenants) {
      const result: TenantArchiveResult = { tenantId: t.id, archived: 0 };
      try {
        await tenantContext.run({ tenantId: t.id }, () => this.archiveTenant(result));
      } catch (err) {
        // One tenant's failure never stops the others; the next run retries it.
        result.error = err instanceof Error ? err.message : String(err);
        this.logger.error(`archive failed for tenant ${t.id}: ${result.error}`);
        Sentry.captureException(err, { tags: { tenantId: t.id } });
      }
      results.push(result);
    }
    return { tenants: results, archived: results.reduce((s, r) => s + r.archived, 0) };
  }

  /** The months and years closed and not archived yet, in the order they were closed. */
  private async archiveTenant(result: TenantArchiveResult): Promise<void> {
    const due = await this.prisma.db.fiscalClosing.findMany({
      where: { period: { in: [FiscalPeriod.MONTH, FiscalPeriod.YEAR] }, archives: { none: {} } },
      orderBy: { seq: 'asc' },
    });
    for (const closing of due) {
      await this.archiveClosing(result.tenantId, closing);
      result.archived += 1;
    }
  }

  private async archiveClosing(tenantId: string, closing: FiscalClosing): Promise<void> {
    const dir = await mkdtemp(join(tmpdir(), 'fiscal-archive-'));
    try {
      const path = join(dir, 'archive.zip');
      // Both dates come from the closing, so the same data gives the same bytes.
      const done = await this.exports.writePeriod(
        tenantId,
        day(closing.periodStart),
        day(closing.periodEnd),
        createWriteStream(path),
        { entryDate: closing.periodEnd, madeAt: closing.createdAt },
      );
      const objectKey = await this.upload(tenantId, closing, {
        path,
        bytes: done.bytes,
        sha256: done.sha256,
      });
      await this.prisma.db.fiscalArchive.create({
        data: {
          tenantId,
          period: closing.period,
          periodStart: closing.periodStart,
          periodEnd: closing.periodEnd,
          closingId: closing.id,
          objectKey,
          sha256: done.sha256,
          bytes: BigInt(done.bytes),
          rowCounts: done.rowCounts,
          softwareVersion: softwareVersion(this.config),
        },
      });
      this.logger.log(`archived ${objectKey} (${done.bytes} bytes)`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** The key under which the store now holds exactly this file. */
  private async upload(
    tenantId: string,
    closing: FiscalClosing,
    file: ArchiveFile,
  ): Promise<string> {
    const store = this.store!;
    for (let revision = 1; revision <= LAST_REVISION; revision++) {
      const key = archiveKey(
        this.config.FISCAL_ARCHIVE_PREFIX!,
        tenantId,
        closing.period,
        closing.periodStart,
        revision,
      );
      if (!(await store.head(key))) {
        await store.put(key, file);
        return key;
      }
      // A run that stopped after the upload: only the row is missing.
      if ((await streamSha256(await store.get(key))) === file.sha256) return key;
      const message = `fiscal archive: another file already sits under ${key} (tenant ${tenantId})`;
      this.logger.error(message);
      Sentry.captureMessage(message, { level: 'error', tags: { tenantId } });
    }
    throw new Error(
      `${LAST_REVISION} different files already exist for this period (tenant ${tenantId})`,
    );
  }

  /** The archives of the company in context, newest period first. */
  async list(): Promise<FiscalArchiveDto[]> {
    const rows = await this.prisma.db.fiscalArchive.findMany({
      orderBy: [{ periodEnd: 'desc' }, { period: 'desc' }],
    });
    return rows.map(toDto);
  }

  /** One archive of the company in context and its content. */
  async open(id: string): Promise<{ archive: FiscalArchive; content: Readable }> {
    const archive = await this.prisma.db.fiscalArchive.findFirst({ where: { id } });
    if (!archive) throw new AppException(ErrorCode.NOT_FOUND, 'Archive not found');
    try {
      if (!this.store) throw new Error('archiving is not configured');
      return { archive, content: await this.store.get(archive.objectKey) };
    } catch (err) {
      this.logger.error(`archive ${archive.objectKey} not readable: ${String(err)}`);
      Sentry.captureException(err, { tags: { tenantId: archive.tenantId } });
      throw new AppException(
        ErrorCode.FISCAL_ARCHIVE_UNAVAILABLE,
        'The archive cannot be read right now',
      );
    }
  }
}

function toDto(a: FiscalArchive): FiscalArchiveDto {
  return {
    id: a.id,
    period: a.period as FiscalArchiveDto['period'],
    periodStart: day(a.periodStart),
    periodEnd: day(a.periodEnd),
    fileName: a.objectKey.slice(a.objectKey.lastIndexOf('/') + 1),
    bytes: Number(a.bytes),
    sha256: a.sha256,
    createdAt: a.createdAt.toISOString(),
  };
}
