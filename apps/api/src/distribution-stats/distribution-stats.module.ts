import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { SalesForceModule } from '../sales-force/sales-force.module';
import { StockModule } from '../stock/stock.module';
import { TenantsModule } from '../tenants/tenants.module';
import { TourneesModule } from '../tournees/tournees.module';
import {
  DistributionStatsController,
  VehicleTargetsController,
} from './distribution-stats.controller';
import { DistributionStatsService } from './distribution-stats.service';
import { KpiStatsController } from './kpi-stats.controller';
import { KpiStatsService } from './kpi-stats.service';
import { ObjectivesStatsController } from './objectives-stats.controller';
import { ObjectivesStatsService } from './objectives-stats.service';
import { PostTopsService } from './post-tops.service';
import { RankingsService } from './rankings.service';
import { StatsLimiter, StatsQueueInterceptor } from './stats-limiter';
import { StatsQueryService } from './stats-query.service';
import { StatsScopeService } from './stats-scope.service';
import { VehicleTargetsService } from './vehicle-targets.service';

/**
 * Statistiques distribution (phase 37). Read only, like `reports`: it reads the other
 * modules' tables through SQL in its own engine (`StatsQueryService`) and writes nothing
 * but the trucks' monthly targets (master data with audit). It imports the scope helpers
 * (`ScopeService`, `VehiclesService`), never another module's internals.
 */
@Module({
  imports: [ClientsModule, SalesForceModule, StockModule, TenantsModule, TourneesModule],
  controllers: [
    DistributionStatsController,
    VehicleTargetsController,
    ObjectivesStatsController,
    KpiStatsController,
  ],
  providers: [
    DistributionStatsService,
    KpiStatsService,
    ObjectivesStatsService,
    PostTopsService,
    RankingsService,
    StatsLimiter,
    StatsQueueInterceptor,
    StatsQueryService,
    StatsScopeService,
    VehicleTargetsService,
  ],
  exports: [PostTopsService],
})
export class DistributionStatsModule {}
