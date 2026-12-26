import { Module } from '@nestjs/common';
import { FiscalModule } from '../fiscal/fiscal.module';
import { FiscalArchiveJob } from './fiscal-archive.job';
import { FiscalArchiveService } from './fiscal-archive.service';
import { FiscalExportController } from './fiscal-export.controller';
import { FiscalExportService } from './fiscal-export.service';

/** Export and archives of fiscal data (phase 45, F4). Fiscal data is only read. */
@Module({
  imports: [FiscalModule],
  controllers: [FiscalExportController],
  providers: [FiscalExportService, FiscalArchiveService, FiscalArchiveJob],
  exports: [FiscalExportService, FiscalArchiveService],
})
export class FiscalExportModule {}
