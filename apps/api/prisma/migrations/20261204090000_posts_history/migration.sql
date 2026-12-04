-- Phase 41a (expand only): the post (a field zone) before the person.
--   - zone_responsible_assignments: who held a post from when (append-only, like
--     vehicle_assignments); field_zones.responsibleUserId stays the cached current holder.
--   - sales, visits: the posts frozen with the team (supervisorZoneId, areaZoneId). Orders
--     have no frozen team (40f froze sales and visits only), so they get no post either.
--   - sales_targets: a target may be on a truck (vehicleId) or on a post (zoneId).
--   - visits: two indexes for the dated route queries (phase 40g audits P2 and C3).
-- Every new column is nullable and nothing is backfilled here (db:backfill-posts does it);
-- no existing row changes.

-- AlterTable
ALTER TABLE "sales" ADD COLUMN     "areaZoneId" UUID,
ADD COLUMN     "supervisorZoneId" UUID;

-- AlterTable
ALTER TABLE "sales_targets" ADD COLUMN     "vehicleId" UUID,
ADD COLUMN     "zoneId" UUID;

-- AlterTable
ALTER TABLE "visits" ADD COLUMN     "areaZoneId" UUID,
ADD COLUMN     "supervisorZoneId" UUID;

-- CreateTable
CREATE TABLE "zone_responsible_assignments" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "zoneId" UUID NOT NULL,
    "userId" UUID,
    "fromAt" TIMESTAMPTZ(3) NOT NULL,
    "setBy" UUID,
    "reason" VARCHAR(120),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "zone_responsible_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "zone_responsible_assignments_tenantId_zoneId_fromAt_idx" ON "zone_responsible_assignments"("tenantId", "zoneId", "fromAt" DESC);

-- CreateIndex
CREATE INDEX "zone_responsible_assignments_tenantId_userId_fromAt_idx" ON "zone_responsible_assignments"("tenantId", "userId", "fromAt" DESC);

-- CreateIndex
CREATE INDEX "sales_tenantId_supervisorZoneId_idx" ON "sales"("tenantId", "supervisorZoneId");

-- CreateIndex
CREATE INDEX "sales_tenantId_areaZoneId_idx" ON "sales"("tenantId", "areaZoneId");

-- CreateIndex
CREATE INDEX "visits_tenantId_supervisorZoneId_idx" ON "visits"("tenantId", "supervisorZoneId");

-- CreateIndex
CREATE INDEX "visits_tenantId_areaZoneId_idx" ON "visits"("tenantId", "areaZoneId");

-- CreateIndex
CREATE INDEX "visits_tenantId_routeId_startedAt_idx" ON "visits"("tenantId", "routeId", "startedAt");

-- CreateIndex
CREATE INDEX "visits_tenantId_startedAt_idx" ON "visits"("tenantId", "startedAt");

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_supervisorZoneId_fkey" FOREIGN KEY ("supervisorZoneId") REFERENCES "field_zones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_areaZoneId_fkey" FOREIGN KEY ("areaZoneId") REFERENCES "field_zones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_supervisorZoneId_fkey" FOREIGN KEY ("supervisorZoneId") REFERENCES "field_zones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_areaZoneId_fkey" FOREIGN KEY ("areaZoneId") REFERENCES "field_zones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_zoneId_fkey" FOREIGN KEY ("zoneId") REFERENCES "field_zones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "zone_responsible_assignments" ADD CONSTRAINT "zone_responsible_assignments_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "zone_responsible_assignments" ADD CONSTRAINT "zone_responsible_assignments_zoneId_fkey" FOREIGN KEY ("zoneId") REFERENCES "field_zones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "zone_responsible_assignments" ADD CONSTRAINT "zone_responsible_assignments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "zone_responsible_assignments" ADD CONSTRAINT "zone_responsible_assignments_setBy_fkey" FOREIGN KEY ("setBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Hand-written: a target is for at most one subject: a seller, a team, a truck or a post.
-- All null = the company's own target (phase 40f). Every existing row passes (the new
-- columns are null on all of them).
ALTER TABLE "sales_targets" DROP CONSTRAINT "sales_targets_subject_check";
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_subject_check"
  CHECK (num_nonnulls("userId", "teamManagerId", "vehicleId", "zoneId") <= 1);

-- One truck target and one post target per month, metric and scope.
CREATE UNIQUE INDEX "sales_targets_vehicle_key" ON "sales_targets"
  ("tenantId", "periodStart", "vehicleId", "metric", "scopeKey")
  WHERE "vehicleId" IS NOT NULL;
CREATE UNIQUE INDEX "sales_targets_zone_key" ON "sales_targets"
  ("tenantId", "periodStart", "zoneId", "metric", "scopeKey")
  WHERE "zoneId" IS NOT NULL;

-- The company key of 40f matched every row with no user and no team, which now includes
-- truck and post rows: two trucks could not have a target on the same figure. The new key
-- is the company row only; it is built before the old one goes, so the rule never lapses.
CREATE UNIQUE INDEX "sales_targets_company_only_key" ON "sales_targets"
  ("tenantId", "periodStart", "metric", "scopeKey")
  WHERE "userId" IS NULL AND "teamManagerId" IS NULL AND "vehicleId" IS NULL AND "zoneId" IS NULL;
DROP INDEX "sales_targets_company_key";

-- The history of a post is never rewritten, even by raw SQL.
CREATE FUNCTION "zone_responsible_assignments_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'zone_responsible_assignments is append-only (% not allowed)', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "zone_responsible_assignments_no_update_delete"
  BEFORE UPDATE OR DELETE ON "zone_responsible_assignments"
  FOR EACH ROW EXECUTE FUNCTION "zone_responsible_assignments_append_only"();

-- Row-Level Security, same policy as 20261028090000_row_level_security.
ALTER TABLE "zone_responsible_assignments" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "zone_responsible_assignments"
  USING ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on');
