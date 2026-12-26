-- Phase 49: supplier pallets and returnable packaging, counts only. Expand only.

-- CreateEnum
CREATE TYPE "SupplierPackagingEntryType" AS ENUM ('RECEIPT', 'RETURN', 'OPENING', 'ADJUST', 'REVERSAL');

-- AlterEnum
ALTER TYPE "ImportType" ADD VALUE 'SUPPLIER_PACKAGING_OPENING';

-- CreateTable
CREATE TABLE "supplier_packaging_entries" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "tenantId" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "packagingTypeId" UUID NOT NULL,
    "type" "SupplierPackagingEntryType" NOT NULL,
    "qty" INTEGER NOT NULL,
    "label" VARCHAR(160) NOT NULL,
    "note" VARCHAR(255),
    "refType" VARCHAR(30),
    "refId" UUID,
    "createdBy" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "supplier_packaging_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_packaging_balances" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "packagingTypeId" UUID NOT NULL,
    "balance" INTEGER NOT NULL DEFAULT 0,
    "hasOpening" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "supplier_packaging_balances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_packagings" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "purchaseId" UUID NOT NULL,
    "packagingTypeId" UUID NOT NULL,
    "qty" INTEGER NOT NULL,

    CONSTRAINT "purchase_packagings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "supplier_packaging_entries_seq_key" ON "supplier_packaging_entries"("seq");

-- CreateIndex
CREATE INDEX "supplier_packaging_entries_tenantId_supplierId_seq_idx" ON "supplier_packaging_entries"("tenantId", "supplierId", "seq");

-- CreateIndex
CREATE INDEX "supplier_packaging_entries_tenantId_refType_refId_idx" ON "supplier_packaging_entries"("tenantId", "refType", "refId");

-- CreateIndex
CREATE INDEX "supplier_packaging_balances_tenantId_supplierId_idx" ON "supplier_packaging_balances"("tenantId", "supplierId");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_packaging_balances_supplierId_packagingTypeId_key" ON "supplier_packaging_balances"("supplierId", "packagingTypeId");

-- CreateIndex
CREATE INDEX "purchase_packagings_tenantId_purchaseId_idx" ON "purchase_packagings"("tenantId", "purchaseId");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_packagings_purchaseId_packagingTypeId_key" ON "purchase_packagings"("purchaseId", "packagingTypeId");

-- AddForeignKey
ALTER TABLE "supplier_packaging_entries" ADD CONSTRAINT "supplier_packaging_entries_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_packaging_entries" ADD CONSTRAINT "supplier_packaging_entries_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_packaging_entries" ADD CONSTRAINT "supplier_packaging_entries_packagingTypeId_fkey" FOREIGN KEY ("packagingTypeId") REFERENCES "packaging_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_packaging_balances" ADD CONSTRAINT "supplier_packaging_balances_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_packaging_balances" ADD CONSTRAINT "supplier_packaging_balances_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_packaging_balances" ADD CONSTRAINT "supplier_packaging_balances_packagingTypeId_fkey" FOREIGN KEY ("packagingTypeId") REFERENCES "packaging_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_packagings" ADD CONSTRAINT "purchase_packagings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_packagings" ADD CONSTRAINT "purchase_packagings_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "purchases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_packagings" ADD CONSTRAINT "purchase_packagings_packagingTypeId_fkey" FOREIGN KEY ("packagingTypeId") REFERENCES "packaging_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written: the ledger is append-only (AGENTS.md rule 1), even for raw SQL.
CREATE FUNCTION "supplier_packaging_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'supplier_packaging_entries is append-only (% not allowed)', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "supplier_packaging_no_update_delete"
  BEFORE UPDATE OR DELETE ON "supplier_packaging_entries"
  FOR EACH ROW EXECUTE FUNCTION "supplier_packaging_append_only"();

ALTER TABLE "supplier_packaging_entries" ADD CONSTRAINT "supplier_packaging_entries_qty_check" CHECK ("qty" <> 0);
ALTER TABLE "purchase_packagings" ADD CONSTRAINT "purchase_packagings_qty_check" CHECK ("qty" > 0);

-- Row-Level Security, same policy as 20261030102318_distribution_mode.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['supplier_packaging_entries', 'supplier_packaging_balances', 'purchase_packagings']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY "tenant_isolation" ON %I
      USING ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
             OR current_setting('app.rls_bypass', true) = 'on')
      WITH CHECK ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
             OR current_setting('app.rls_bypass', true) = 'on')$p$, t);
  END LOOP;
END $$;
