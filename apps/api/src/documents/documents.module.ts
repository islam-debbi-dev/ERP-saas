import { Module } from '@nestjs/common';
import { CancellationWriter } from './cancellation-writer.service';
import { DocumentNumberingService } from './document-numbering.service';
import { FiscalJournalService } from './fiscal-journal.service';

@Module({
  providers: [DocumentNumberingService, FiscalJournalService, CancellationWriter],
  exports: [DocumentNumberingService, FiscalJournalService, CancellationWriter],
})
export class DocumentsModule {}
