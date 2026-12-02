import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { TenantsController } from './tenants.controller';
import { TenantsService } from './tenants.service';
import { WorkCalendarController } from './work-calendar.controller';
import { WorkCalendarService } from './work-calendar.service';

@Module({
  imports: [CatalogModule],
  controllers: [TenantsController, WorkCalendarController],
  providers: [TenantsService, WorkCalendarService],
  exports: [TenantsService, WorkCalendarService],
})
export class TenantsModule {}
