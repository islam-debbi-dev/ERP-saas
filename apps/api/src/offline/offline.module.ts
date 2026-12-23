import { Module } from '@nestjs/common';
import { SalesForceModule } from '../sales-force/sales-force.module';
import { OfflineOperationsService } from './offline-operations.service';
import { OfflineController } from './offline.controller';

/** Operations recorded on phones without a connection (phase 47). */
@Module({
  imports: [SalesForceModule],
  controllers: [OfflineController],
  providers: [OfflineOperationsService],
  exports: [OfflineOperationsService],
})
export class OfflineModule {}
