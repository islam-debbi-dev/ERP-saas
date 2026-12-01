-- Phase 40e (expand only): the base of the sales objectives. The product's "caisse" unit
-- and the caisses frozen on sale and avoir lines; the company's work calendar; the team
-- and the route frozen on a sale. The running version ignores all of it: new columns are
-- nullable or have a default, and nothing is backfilled.

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "statsUnitId" UUID;

-- AlterTable
ALTER TABLE "sale_lines" ADD COLUMN     "caisses" DECIMAL(14,3);

-- AlterTable
ALTER TABLE "sale_return_lines" ADD COLUMN     "caisses" DECIMAL(14,3);

-- AlterTable
ALTER TABLE "sales" ADD COLUMN     "areaManagerId" UUID,
ADD COLUMN     "routeId" UUID,
ADD COLUMN     "teamFrozenAt" TIMESTAMPTZ(3),
ADD COLUMN     "supervisorId" UUID;

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "weeklyOffDays" SMALLINT[] NOT NULL DEFAULT ARRAY[5];

-- CreateTable
CREATE TABLE "tenant_holidays" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "createdBy" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_holidays_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tenant_holidays_tenantId_date_key" ON "tenant_holidays"("tenantId", "date");

-- CreateIndex
CREATE INDEX "products_tenantId_statsUnitId_idx" ON "products"("tenantId", "statsUnitId");

-- CreateIndex
CREATE INDEX "sales_tenantId_supervisorId_idx" ON "sales"("tenantId", "supervisorId");

-- CreateIndex
CREATE INDEX "sales_tenantId_areaManagerId_idx" ON "sales"("tenantId", "areaManagerId");

-- CreateIndex
CREATE INDEX "sales_tenantId_routeId_idx" ON "sales"("tenantId", "routeId");

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_statsUnitId_fkey" FOREIGN KEY ("statsUnitId") REFERENCES "product_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_supervisorId_fkey" FOREIGN KEY ("supervisorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_areaManagerId_fkey" FOREIGN KEY ("areaManagerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "routes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_holidays" ADD CONSTRAINT "tenant_holidays_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_holidays" ADD CONSTRAINT "tenant_holidays_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ISO weekdays, and at least one day of the week stays worked.
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_weeklyOffDays_check"
  CHECK ("weeklyOffDays" <@ ARRAY[1,2,3,4,5,6,7]::SMALLINT[] AND cardinality("weeklyOffDays") <= 6);

-- Row-Level Security, same policy as 20261028090000_row_level_security.
ALTER TABLE "tenant_holidays" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "tenant_holidays"
  USING ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on');
