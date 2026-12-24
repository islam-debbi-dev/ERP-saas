-- Phase 48, expand only: what a truck asks its dépôt for. The running version ignores it.
CREATE TYPE "LoadRequestStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REFUSED', 'CANCELLED');

CREATE TABLE "load_requests" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "vehicleId" UUID NOT NULL,
    "fromWarehouseId" UUID NOT NULL,
    "status" "LoadRequestStatus" NOT NULL DEFAULT 'PENDING',
    "version" INTEGER NOT NULL DEFAULT 1,
    "note" VARCHAR(255),
    "requestedBy" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "decidedBy" UUID,
    "decidedAt" TIMESTAMPTZ(3),
    "refuseReason" VARCHAR(255),
    "cancelledBy" UUID,
    "cancelledAt" TIMESTAMPTZ(3),
    "transferId" UUID,
    CONSTRAINT "load_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "load_requests_version_check" CHECK ("version" >= 1)
);
CREATE TABLE "load_request_lines" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "unitId" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "qtyBase" DECIMAL(14,3) NOT NULL,
    CONSTRAINT "load_request_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "load_request_lines_qty_check" CHECK ("qty" > 0)
);

-- One open request per truck, even when two are sent at once.
CREATE UNIQUE INDEX "load_requests_one_pending_key" ON "load_requests"("tenantId", "vehicleId")
  WHERE "status" = 'PENDING';
CREATE UNIQUE INDEX "load_requests_transferId_key" ON "load_requests"("transferId");
CREATE INDEX "load_requests_tenantId_status_createdAt_idx" ON "load_requests"("tenantId", "status", "createdAt");
CREATE INDEX "load_requests_tenantId_fromWarehouseId_status_idx" ON "load_requests"("tenantId", "fromWarehouseId", "status");
CREATE INDEX "load_requests_tenantId_updatedAt_idx" ON "load_requests"("tenantId", "updatedAt");
CREATE INDEX "load_requests_tenantId_vehicleId_updatedAt_idx" ON "load_requests"("tenantId", "vehicleId", "updatedAt");
CREATE UNIQUE INDEX "load_request_lines_requestId_productId_key" ON "load_request_lines"("requestId", "productId");
CREATE INDEX "load_request_lines_tenantId_requestId_idx" ON "load_request_lines"("tenantId", "requestId");

ALTER TABLE "load_requests" ADD CONSTRAINT "load_requests_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "load_requests" ADD CONSTRAINT "load_requests_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "load_requests" ADD CONSTRAINT "load_requests_fromWarehouseId_fkey" FOREIGN KEY ("fromWarehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "load_requests" ADD CONSTRAINT "load_requests_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "stock_transfers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "load_request_lines" ADD CONSTRAINT "load_request_lines_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "load_request_lines" ADD CONSTRAINT "load_request_lines_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "load_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "load_request_lines" ADD CONSTRAINT "load_request_lines_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A request is never deleted, even by raw SQL: it is cancelled or refused.
CREATE FUNCTION "load_requests_no_delete"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% rows are never deleted', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "load_requests_no_delete"
  BEFORE DELETE ON "load_requests"
  FOR EACH ROW EXECUTE FUNCTION "load_requests_no_delete"();

ALTER TABLE "load_requests" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "load_requests"
  USING ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on');
ALTER TABLE "load_request_lines" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "load_request_lines"
  USING ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on');
