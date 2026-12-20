import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module';
import { FiscalBackfillService } from './fiscal-backfill.service';
import { FiscalClosingJob } from './fiscal-closing.job';
import { FiscalClosingService } from './fiscal-closing.service';
import { FiscalController } from './fiscal.controller';
import { FiscalSigningService } from './fiscal-signing';
import { FiscalStatusService } from './fiscal-status.service';
import { FiscalVerifyJob } from './fiscal-verify.job';
import { FiscalVerifyService } from './fiscal-verify.service';

/** Closings, signature, backfill and verification of the fiscal journal (phase 45, F3). */
@Module({
  imports: [DocumentsModule],
  controllers: [FiscalController],
  providers: [
    FiscalSigningService,
    FiscalClosingService,
    FiscalClosingJob,
    FiscalBackfillService,
    FiscalVerifyService,
    FiscalVerifyJob,
    FiscalStatusService,
  ],
  exports: [
    FiscalClosingService,
    FiscalBackfillService,
    FiscalVerifyService,
    FiscalVerifyJob,
    FiscalSigningService,
  ],
})
export class FiscalModule {}
