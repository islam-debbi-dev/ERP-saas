-- Phase 40c (expand only): the canal of a route and the changes to one day of a route.
-- The running version ignores both. No row is created for a day: the plan of a day is the
-- route's stops for that weekday plus these changes.

-- CreateEnum
CREATE TYPE "RouteDayAction" AS ENUM ('ADD', 'REMOVE');

-- AlterTable
ALTER TABLE "routes" ADD COLUMN     "segmentId" UUID;

-- CreateTable
CREATE TABLE "route_day_overrides" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "clientId" UUID NOT NULL,
    "action" "RouteDayAction" NOT NULL,
    "position" SMALLINT,
    "createdBy" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "route_day_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "route_day_overrides_tenantId_routeId_date_idx" ON "route_day_overrides"("tenantId", "routeId", "date");

-- CreateIndex
CREATE INDEX "route_day_overrides_tenantId_clientId_idx" ON "route_day_overrides"("tenantId", "clientId");

-- CreateIndex
CREATE UNIQUE INDEX "route_day_overrides_tenantId_routeId_date_clientId_key" ON "route_day_overrides"("tenantId", "routeId", "date", "clientId");

-- CreateIndex
CREATE INDEX "routes_tenantId_segmentId_idx" ON "routes"("tenantId", "segmentId");

-- AddForeignKey
ALTER TABLE "routes" ADD CONSTRAINT "routes_segmentId_fkey" FOREIGN KEY ("segmentId") REFERENCES "client_segments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "route_day_overrides" ADD CONSTRAINT "route_day_overrides_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "route_day_overrides" ADD CONSTRAINT "route_day_overrides_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "routes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "route_day_overrides" ADD CONSTRAINT "route_day_overrides_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "route_day_overrides" ADD CONSTRAINT "route_day_overrides_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Only an ADD has a place in the day.
ALTER TABLE "route_day_overrides" ADD CONSTRAINT "route_day_overrides_position_check"
  CHECK ("position" IS NULL OR ("action" = 'ADD' AND "position" >= 1));

-- Row-Level Security, same policy as 20261028090000_row_level_security.
ALTER TABLE "route_day_overrides" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "route_day_overrides"
  USING ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on');
