import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { SalesForceModule } from '../sales-force/sales-force.module';
import {
  ClientPackagingController,
  PackagingTypesController,
  SupplierPackagingController,
} from './packaging.controllers';
import { PackagingLedgerService } from './packaging-ledger.service';
import { PackagingService } from './packaging.service';
import { SupplierPackagingLedgerService } from './supplier-packaging-ledger.service';
import { SupplierPackagingService } from './supplier-packaging.service';

/** Emballages consignés: counts per client (phase 20) and per supplier (phase 49), no money. */
@Module({
  imports: [BillingModule, SalesForceModule],
  controllers: [PackagingTypesController, ClientPackagingController, SupplierPackagingController],
  providers: [
    PackagingLedgerService,
    PackagingService,
    SupplierPackagingLedgerService,
    SupplierPackagingService,
  ],
  exports: [PackagingLedgerService, PackagingService, SupplierPackagingLedgerService],
})
export class PackagingModule {}
