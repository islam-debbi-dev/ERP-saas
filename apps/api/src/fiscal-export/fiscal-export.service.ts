import { createHash } from 'node:crypto';
import { type Writable } from 'node:stream';
import { Inject, Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { AuditService } from '../audit/audit.service';
import { tenantContext } from '../common/tenant-context';
import { APP_CONFIG, type AppConfig, softwareVersion } from '../config/app-config';
import { FiscalSigningService } from '../fiscal/fiscal-signing';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CSV_BOM, csvHeader, csvLine, type CsvRow } from './csv';
import {
  CHECKSUMS_NAME,
  EXPORT_FILES,
  type ExportFileDef,
  README_NAME,
} from './fiscal-export-content';
import {
  BATCH_TIMEOUT_MS,
  EXPORT_BATCH,
  EXPORT_READS,
  type ExportReader,
} from './fiscal-export-queries';
import { exportReadme } from './fiscal-export-readme';
import { ZipWriter } from './zip-writer';

/** An export that runs longer is stopped. */
export const EXPORT_LIMIT_MS = 10 * 60 * 1000;

export interface PeriodOptions {
  /** Date of the ZIP entries: the caller's, so the same data gives the same bytes. */
  entryDate: Date;
  /** "Date de l'export" of LISEZMOI.txt (an archive passes its closing's `createdAt`). */
  madeAt: Date;
  /** Aborting it stops the queries and fails the write. */
  signal?: AbortSignal;
  /** Filled as the files are written, so a failed export can still say how far it got. */
  rowCounts?: Record<string, number>;
}

export interface PeriodExport {
  rowCounts: Record<string, number>;
  /** SHA-256 of `empreintes.sha256`. */
  checksumsSha256: string;
  /** Of the whole ZIP. */
  sha256: string;
  bytes: number;
}

const lower = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

/**
 * The export of a period for a tax inspection (phase 45, F4). Only reads fiscal data: one
 * REPEATABLE READ, READ ONLY transaction, so every file shows the same instant, on one
 * connection, streamed as it is read.
 */
@Injectable()
export class FiscalExportService {
  private readonly logger = new Logger('FiscalExport');
  /** Tests lower these to cross a batch boundary or the time limit. */
  batchSize = EXPORT_BATCH;
  limitMs = EXPORT_LIMIT_MS;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly signing: FiscalSigningService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** `debvora-fiscal-<nif, else company name>-<from>_<to>.zip`. */
  async fileName(from: string, to: string): Promise<string> {
    const id = tenantContext.requireTenantId();
    const t = await this.prisma.db.tenant.findUniqueOrThrow({
      where: { id },
      select: { nif: true, name: true },
    });
    const who = lower(t.nif ?? '') || lower(t.name) || id.slice(0, 8);
    return `debvora-fiscal-${who}-${from}_${to}.zip`;
  }

  /**
   * Writes the ZIP of the days `from` to `to` to `output` and ends it. Reads no clock of its
   * own: everything dated in the ZIP comes from `options`.
   */
  writePeriod(
    tenantId: string,
    from: string,
    to: string,
    output: Writable,
    options: PeriodOptions,
  ): Promise<PeriodExport> {
    const tooLong = new AbortController();
    const timer = setTimeout(
      () => tooLong.abort(new Error('The fiscal export took too long and was stopped')),
      this.limitMs,
    );
    const signal = options.signal
      ? AbortSignal.any([options.signal, tooLong.signal])
      : tooLong.signal;

    return tenantContext
      .run({ ...tenantContext.get(), tenantId, system: false }, () =>
        this.write(tenantId, from, to, output, options, signal),
      )
      .finally(() => clearTimeout(timer));
  }

  private async write(
    tenantId: string,
    from: string,
    to: string,
    output: Writable,
    options: PeriodOptions,
    signal: AbortSignal,
  ): Promise<PeriodExport> {
    const rowCounts = options.rowCounts ?? {};
    const zip = new ZipWriter(output, options.entryDate, signal);
    const checksums: string[] = [];

    try {
      await this.prisma.db.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET TRANSACTION READ ONLY`;
          await tx.$queryRaw`SELECT set_config('statement_timeout', ${String(BATCH_TIMEOUT_MS)}, true)`;
          const company = await tx.tenant.findUniqueOrThrow({
            where: { id: tenantId },
            select: { raisonSociale: true, adresse: true, nif: true, rc: true, ai: true },
          });
          const reader: ExportReader = {
            tx,
            period: { tenantId, from, to },
            check: () => signal.throwIfAborted(),
            batchSize: this.batchSize,
          };
          for (const file of EXPORT_FILES) {
            const entry = await zip.addEntry(file.name, this.csv(file, reader, rowCounts));
            checksums.push(`${entry.sha256}  ${entry.name}\n`);
          }
          const readme = exportReadme({
            company,
            from,
            to,
            madeAt: options.madeAt,
            softwareVersion: softwareVersion(this.config),
            rowCounts,
            keys: this.signing.knownKeys(),
          });
          const entry = await zip.addEntry(README_NAME, [readme]);
          checksums.push(`${entry.sha256}  ${entry.name}\n`);
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
          timeout: this.limitMs + 30_000,
        },
      );

      const list = checksums.join('');
      await zip.addEntry(CHECKSUMS_NAME, [list]);
      const whole = await zip.finish();
      return {
        rowCounts,
        checksumsSha256: createHash('sha256').update(list).digest('hex'),
        ...whole,
      };
    } catch (err) {
      zip.abort(err);
      throw err;
    }
  }

  private async *csv(
    file: ExportFileDef,
    reader: ExportReader,
    rowCounts: Record<string, number>,
  ): AsyncGenerator<string> {
    const read = EXPORT_READS[file.name] as (r: ExportReader) => AsyncGenerator<CsvRow[]>;
    rowCounts[file.name] = 0;
    yield CSV_BOM + csvHeader(file.columns);
    for await (const rows of read(reader)) {
      rowCounts[file.name] = (rowCounts[file.name] ?? 0) + rows.length;
      yield rows.map((row) => csvLine(file.columns, row)).join('');
    }
  }

  /**
   * One `FISCAL_EXPORT` audit row, in its own transaction, after the stream. Never throws: the
   * file is already sent (or already failed), the caller cannot be told anymore.
   */
  async recordExport(entry: {
    from: string;
    to: string;
    ok: boolean;
    rowCounts: Record<string, number>;
    checksumsSha256: string | null;
  }): Promise<void> {
    try {
      await this.prisma.db.$transaction((tx) =>
        this.audit.log(tx, { action: 'FISCAL_EXPORT', entity: 'FiscalExport', after: entry }),
      );
    } catch (err) {
      this.logger.error(`FISCAL_EXPORT audit row not written: ${String(err)}`);
      Sentry.captureException(err);
    }
  }
}
