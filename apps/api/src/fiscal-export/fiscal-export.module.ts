import { Module } from '@nestjs/common';
import { FiscalModule } from '../fiscal/fiscal.module';
import { FiscalExportController } from './fiscal-export.controller';
import { FiscalExportService } from './fiscal-export.service';

/** Export of fiscal data (phase 45, F4). Reads only. */
@Module({
  imports: [FiscalModule],
  controllers: [FiscalExportController],
  providers: [FiscalExportService],
  exports: [FiscalExportService],
})
export class FiscalExportModule {}
