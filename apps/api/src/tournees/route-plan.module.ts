import { Module } from '@nestjs/common';
import { StockModule } from '../stock/stock.module';
import { RoutePlanService } from './route-plan.service';

/** The plan of a route on a day, readable by modules that tournées itself depends on. */
@Module({
  imports: [StockModule],
  providers: [RoutePlanService],
  exports: [RoutePlanService],
})
export class RoutePlanModule {}
