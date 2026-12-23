-- Phase 47, expand only: the offline mode setting (off by default) and the operations
-- phones recorded without a connection. The running version ignores all of it.
ALTER TABLE "tenants" ADD COLUMN "offlineModeEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "tenants" ADD COLUMN "offlineModeEnabledAt" TIMESTAMPTZ(3);

CREATE TYPE "OfflineKind" AS ENUM ('SALE', 'PAYMENT', 'VISIT', 'ORDER', 'DELIVERY');

CREATE TABLE "offline_operations" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "deviceId" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "ref" VARCHAR(20) NOT NULL,
    "kind" "OfflineKind" NOT NULL,
    "userId" UUID NOT NULL,
    "capturedAt" TIMESTAMPTZ(3) NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "refType" VARCHAR(30) NOT NULL,
    "refId" UUID NOT NULL,
    "refNumber" VARCHAR(20),
    "flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "expectedTtc" DECIMAL(14,2),
    "bodyHash" CHAR(64) NOT NULL,
    CONSTRAINT "offline_operations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "offline_operations_seq_check" CHECK ("seq" > 0)
);
CREATE UNIQUE INDEX "offline_operations_tenantId_deviceId_seq_key" ON "offline_operations"("tenantId", "deviceId", "seq");
CREATE UNIQUE INDEX "offline_operations_tenantId_ref_key" ON "offline_operations"("tenantId", "ref");
CREATE INDEX "offline_operations_tenantId_receivedAt_idx" ON "offline_operations"("tenantId", "receivedAt");
CREATE INDEX "offline_operations_tenantId_userId_receivedAt_idx" ON "offline_operations"("tenantId", "userId", "receivedAt");
ALTER TABLE "offline_operations" ADD CONSTRAINT "offline_operations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "offline_operations" ADD CONSTRAINT "offline_operations_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "offline_rejections" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "deviceId" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "ref" VARCHAR(20) NOT NULL,
    "kind" "OfflineKind" NOT NULL,
    "userId" UUID NOT NULL,
    "capturedAt" TIMESTAMPTZ(3) NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "code" VARCHAR(60) NOT NULL,
    "message" VARCHAR(500) NOT NULL,
    "body" JSONB NOT NULL,
    CONSTRAINT "offline_rejections_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "offline_rejections_seq_check" CHECK ("seq" > 0)
);
CREATE UNIQUE INDEX "offline_rejections_tenantId_ref_code_key" ON "offline_rejections"("tenantId", "ref", "code");
CREATE INDEX "offline_rejections_tenantId_receivedAt_idx" ON "offline_rejections"("tenantId", "receivedAt");
ALTER TABLE "offline_rejections" ADD CONSTRAINT "offline_rejections_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "offline_rejections" ADD CONSTRAINT "offline_rejections_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Append-only, even for raw SQL (as stock_movements).
CREATE FUNCTION "offline_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% not allowed)', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "offline_operations_no_update_delete"
  BEFORE UPDATE OR DELETE ON "offline_operations"
  FOR EACH ROW EXECUTE FUNCTION "offline_append_only"();
CREATE TRIGGER "offline_rejections_no_update_delete"
  BEFORE UPDATE OR DELETE ON "offline_rejections"
  FOR EACH ROW EXECUTE FUNCTION "offline_append_only"();

ALTER TABLE "offline_operations" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "offline_operations"
  USING ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "offline_rejections" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "offline_rejections"
  USING ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on');
