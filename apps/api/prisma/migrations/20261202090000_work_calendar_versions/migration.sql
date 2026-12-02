-- Phase 40e: history of the weekly off days. A change starts tomorrow and past days keep
-- the calendar they had. Additive only: tenants.weeklyOffDays stays (no longer read).

-- CreateTable
CREATE TABLE "tenant_work_calendar_versions" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "validFrom" DATE NOT NULL,
    "weeklyOffDays" SMALLINT[],
    "createdBy" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_work_calendar_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tenant_work_calendar_versions_tenantId_validFrom_key" ON "tenant_work_calendar_versions"("tenantId", "validFrom");

-- AddForeignKey
ALTER TABLE "tenant_work_calendar_versions" ADD CONSTRAINT "tenant_work_calendar_versions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_work_calendar_versions" ADD CONSTRAINT "tenant_work_calendar_versions_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Same rule as tenants.weeklyOffDays: ISO weekdays, at least one day of the week worked.
ALTER TABLE "tenant_work_calendar_versions" ADD CONSTRAINT "tenant_work_calendar_versions_weeklyOffDays_check"
  CHECK ("weeklyOffDays" <@ ARRAY[1,2,3,4,5,6,7]::SMALLINT[] AND cardinality("weeklyOffDays") <= 6);

-- Every existing company gets one version from long ago holding its current off days, so
-- every day has a version.
INSERT INTO "tenant_work_calendar_versions" ("id", "tenantId", "validFrom", "weeklyOffDays")
SELECT gen_random_uuid(), t."id", DATE '2000-01-01', t."weeklyOffDays"
FROM "tenants" t;

-- Row-Level Security, same policy as 20261028090000_row_level_security.
ALTER TABLE "tenant_work_calendar_versions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "tenant_work_calendar_versions"
  USING ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on');
