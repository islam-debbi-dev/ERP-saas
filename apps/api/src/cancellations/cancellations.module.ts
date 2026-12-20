import { Module } from '@nestjs/common';
import { PaymentsModule } from '../payments/payments.module';
import { SalesModule } from '../sales/sales.module';
import { CancellationsController } from './cancellations.controller';
import { CancellationsService } from './cancellations.service';

/** ANN documents (phase 45, F3): reading and printing. They are written by CancellationWriter. */
@Module({
  imports: [SalesModule, PaymentsModule],
  controllers: [CancellationsController],
  providers: [CancellationsService],
  exports: [CancellationsService],
})
export class CancellationsModule {}
