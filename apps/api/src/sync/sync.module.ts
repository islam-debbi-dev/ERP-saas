import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { CatalogModule } from '../catalog/catalog.module';
import { ClientsModule } from '../clients/clients.module';
import { OfflineModule } from '../offline/offline.module';
import { PromotionsModule } from '../promotions/promotions.module';
import { StockModule } from '../stock/stock.module';
import { TenantsModule } from '../tenants/tenants.module';
import { TourneesModule } from '../tournees/tournees.module';
import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';

/** The morning download of the app (phase 47). */
@Module({
  imports: [
    BillingModule,
    CatalogModule,
    ClientsModule,
    OfflineModule,
    PromotionsModule,
    StockModule,
    TenantsModule,
    TourneesModule,
  ],
  controllers: [SyncController],
  providers: [SyncService],
})
export class SyncModule {}
