-- Hand-written, expand-only (phase 45, F3 fixes): the stored result of each fiscal verification.
-- A new type and a new table; nothing is rewritten or deleted. Backward compatible: the previous
-- API never reads or writes it.

CREATE TYPE "FiscalVerifyStatus" AS ENUM ('OK', 'BROKEN', 'FAILED');

CREATE TABLE "fiscal_verify_runs" (
  "id" UUID NOT NULL,
  "tenantId" UUID NOT NULL,
  "startedAt" TIMESTAMPTZ(3) NOT NULL,
  "finishedAt" TIMESTAMPTZ(3) NOT NULL,
  "startedBy" UUID,
  "status" "FiscalVerifyStatus" NOT NULL,
  "chains" INTEGER NOT NULL,
  "lines" INTEGER NOT NULL,
  "closings" INTEGER NOT NULL,
  "firstBreak" JSONB,
  "errorCode" VARCHAR(60),
  "result" JSONB,
  "durationMs" INTEGER NOT NULL,
  CONSTRAINT "fiscal_verify_runs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "fiscal_verify_runs_tenantId_startedAt_idx" ON "fiscal_verify_runs"("tenantId", "startedAt");
ALTER TABLE "fiscal_verify_runs" ADD CONSTRAINT "fiscal_verify_runs_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level security, as every tenant table
ALTER TABLE "fiscal_verify_runs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "fiscal_verify_runs"
  USING ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on');

-- Append-only, like the other fiscal tables (same trigger function)
CREATE TRIGGER "fiscal_verify_runs_no_update_delete"
  BEFORE UPDATE OR DELETE ON "fiscal_verify_runs"
  FOR EACH ROW EXECUTE FUNCTION "fiscal_tables_append_only"();
