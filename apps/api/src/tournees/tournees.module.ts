import { Module } from '@nestjs/common';
import { ClientsModule } from '../clients/clients.module';
import { DocumentsModule } from '../documents/documents.module';
import { SalesModule } from '../sales/sales.module';
import { GeoModule } from '../geo/geo.module';
import { PromotionsModule } from '../promotions/promotions.module';
import { OfflineModule } from '../offline/offline.module';
import { SalesForceModule } from '../sales-force/sales-force.module';
import { StockModule } from '../stock/stock.module';
import { TenantsModule } from '../tenants/tenants.module';
import { DeliveriesService } from './deliveries.service';
import { OrdersService } from './orders.service';
import { RouteDaysService } from './route-days.service';
import { RoutesService } from './routes.service';
import { SellerSessionsService } from './seller-sessions.service';
import { TourneeReportsService } from './tournee-reports.service';
import {
  MemberRoutesController,
  MeTodayController,
  OrdersController,
  RoutesController,
  SellerSessionsController,
  TourneeReportsController,
  VisitsController,
} from './tournees.controllers';
import { VisitsService } from './visits.service';

/**
 * Tournées, visites, bons de commande and clôture de tournée (phase 16, TOURNEES).
 * Orders reach stock and client accounts only through the sale workflow (the BL made at
 * delivery); sessions only read payments.
 */
@Module({
  imports: [
    ClientsModule,
    SalesModule,
    StockModule,
    DocumentsModule,
    SalesForceModule,
    GeoModule,
    PromotionsModule,
    TenantsModule,
    OfflineModule,
  ],
  controllers: [
    RoutesController,
    MeTodayController,
    MemberRoutesController,
    VisitsController,
    OrdersController,
    SellerSessionsController,
    TourneeReportsController,
  ],
  providers: [
    RoutesService,
    RouteDaysService,
    VisitsService,
    OrdersService,
    DeliveriesService,
    SellerSessionsService,
    TourneeReportsService,
  ],
  exports: [OrdersService, RoutesService, RouteDaysService, SellerSessionsService],
})
export class TourneesModule {}
