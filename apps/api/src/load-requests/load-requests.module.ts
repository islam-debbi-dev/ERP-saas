import { Module } from '@nestjs/common';
import { SalesForceModule } from '../sales-force/sales-force.module';
import { StockModule } from '../stock/stock.module';
import { LoadRequestsController } from './load-requests.controllers';
import { LoadRequestsService } from './load-requests.service';

/** Loading requests (phase 48). Stock moves through StockTransfersService only. */
@Module({
  imports: [StockModule, SalesForceModule],
  controllers: [LoadRequestsController],
  providers: [LoadRequestsService],
})
export class LoadRequestsModule {}
