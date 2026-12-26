-- Hand-written, expand-only (phase 45, F4): one row per monthly or yearly archive kept in the
-- object store. A new table; nothing is rewritten or deleted. Backward compatible: the previous
-- API never reads or writes it.

CREATE TABLE "fiscal_archives" (
  "id" UUID NOT NULL,
  "tenantId" UUID NOT NULL,
  "period" "FiscalPeriod" NOT NULL,
  "periodStart" DATE NOT NULL,
  "periodEnd" DATE NOT NULL,
  "closingId" UUID NOT NULL,
  "objectKey" TEXT NOT NULL,
  "sha256" CHAR(64) NOT NULL,
  "bytes" BIGINT NOT NULL,
  "rowCounts" JSONB NOT NULL,
  "softwareVersion" VARCHAR(40) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "fiscal_archives_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "fiscal_archives_tenantId_period_periodStart_key" ON "fiscal_archives"("tenantId", "period", "periodStart");
ALTER TABLE "fiscal_archives" ADD CONSTRAINT "fiscal_archives_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "fiscal_archives" ADD CONSTRAINT "fiscal_archives_closingId_fkey" FOREIGN KEY ("closingId") REFERENCES "fiscal_closings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level security, as every tenant table
ALTER TABLE "fiscal_archives" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "fiscal_archives"
  USING ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on');

-- Append-only, like the other fiscal tables (same trigger function)
CREATE TRIGGER "fiscal_archives_no_update_delete"
  BEFORE UPDATE OR DELETE ON "fiscal_archives"
  FOR EACH ROW EXECUTE FUNCTION "fiscal_tables_append_only"();
