-- Hand-written, expand-only (phase 45, F3): ANN documents, the hash-chained fiscal journal and
-- the closings table. New tables and nullable columns only; nothing is rewritten or deleted.
-- Backward compatible: the previous API never reads or writes any of it.

-- AlterEnum (the new value is not used in this transaction)
ALTER TYPE "DocType" ADD VALUE 'ANN';

-- CreateEnum
CREATE TYPE "FiscalJournalKind" AS ENUM ('SALE_VALIDATED', 'RETURN', 'PAYMENT', 'PAYMENT_BOUNCED', 'CANCELLATION');
CREATE TYPE "CancellationTargetType" AS ENUM ('SALE', 'PAYMENT');
CREATE TYPE "FiscalPeriod" AS ENUM ('DAY', 'MONTH', 'YEAR');

-- The hash of the document's journal line.
ALTER TABLE "sales" ADD COLUMN "fiscalHash" CHAR(64);
ALTER TABLE "payments" ADD COLUMN "fiscalHash" CHAR(64);
ALTER TABLE "sale_returns" ADD COLUMN "fiscalHash" CHAR(64);

-- cancellations -------------------------------------------------------------------------
CREATE TABLE "cancellations" (
  "id" UUID NOT NULL,
  "tenantId" UUID NOT NULL,
  "number" VARCHAR(20) NOT NULL,
  "targetType" "CancellationTargetType" NOT NULL,
  "targetId" UUID NOT NULL,
  "targetNumber" VARCHAR(20) NOT NULL,
  "targetDocType" "DocType" NOT NULL,
  "documentDate" DATE NOT NULL,
  "totalHt" DECIMAL(14,2),
  "totalTva" DECIMAL(14,2),
  "totalTtc" DECIMAL(14,2),
  "timbre" DECIMAL(14,2),
  "amount" DECIMAL(14,2),
  "reason" VARCHAR(255) NOT NULL,
  "createdBy" UUID,
  "createdAt" TIMESTAMPTZ(3) NOT NULL,
  "softwareVersion" VARCHAR(40),
  "backfilled" BOOLEAN NOT NULL DEFAULT false,
  "groupedFromBls" BOOLEAN NOT NULL DEFAULT false,
  "fiscalHash" CHAR(64),
  CONSTRAINT "cancellations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "cancellations_tenantId_number_key" ON "cancellations"("tenantId", "number");
CREATE UNIQUE INDEX "cancellations_tenantId_targetType_targetId_key" ON "cancellations"("tenantId", "targetType", "targetId");
CREATE INDEX "cancellations_tenantId_documentDate_idx" ON "cancellations"("tenantId", "documentDate");
ALTER TABLE "cancellations" ADD CONSTRAINT "cancellations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- fiscal_journal ------------------------------------------------------------------------
CREATE TABLE "fiscal_journal" (
  "id" UUID NOT NULL,
  "tenantId" UUID NOT NULL,
  "docType" "DocType" NOT NULL,
  "year" SMALLINT NOT NULL,
  "seq" INTEGER NOT NULL,
  "kind" "FiscalJournalKind" NOT NULL,
  "refId" UUID NOT NULL,
  "number" VARCHAR(20) NOT NULL,
  "documentDate" DATE NOT NULL,
  "businessDay" DATE NOT NULL,
  "clientId" UUID,
  "totalHt" DECIMAL(14,2),
  "totalTva" DECIMAL(14,2),
  "totalTtc" DECIMAL(14,2),
  "timbre" DECIMAL(14,2),
  "amount" DECIMAL(14,2),
  "paymentMode" "PaymentMode",
  "softwareVersion" VARCHAR(40),
  "createdAt" TIMESTAMPTZ(3) NOT NULL,
  "prevHash" CHAR(64) NOT NULL,
  "hash" CHAR(64) NOT NULL,
  "backfilled" BOOLEAN NOT NULL DEFAULT false,
  "groupedFromBls" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "fiscal_journal_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "fiscal_journal_tenantId_docType_year_seq_key" ON "fiscal_journal"("tenantId", "docType", "year", "seq");
CREATE INDEX "fiscal_journal_tenantId_refId_idx" ON "fiscal_journal"("tenantId", "refId");
CREATE INDEX "fiscal_journal_tenantId_documentDate_idx" ON "fiscal_journal"("tenantId", "documentDate");
ALTER TABLE "fiscal_journal" ADD CONSTRAINT "fiscal_journal_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- fiscal_closings (filled by the closing job, a later run) ---------------------------------
CREATE TABLE "fiscal_closings" (
  "id" UUID NOT NULL,
  "tenantId" UUID NOT NULL,
  "period" "FiscalPeriod" NOT NULL,
  "periodStart" DATE NOT NULL,
  "periodEnd" DATE NOT NULL,
  "totals" JSONB NOT NULL,
  "cancellationsTotal" JSONB NOT NULL,
  "returnsTotal" JSONB NOT NULL,
  "paymentsByMode" JSONB NOT NULL,
  "lastSeq" JSONB NOT NULL,
  "grandTotal" JSONB NOT NULL,
  "seq" INTEGER NOT NULL,
  "prevHash" CHAR(64) NOT NULL,
  "hash" CHAR(64) NOT NULL,
  "signature" TEXT,
  "signingKeyId" VARCHAR(32),
  "createdAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "fiscal_closings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "fiscal_closings_tenantId_period_periodStart_key" ON "fiscal_closings"("tenantId", "period", "periodStart");
CREATE UNIQUE INDEX "fiscal_closings_tenantId_seq_key" ON "fiscal_closings"("tenantId", "seq");
ALTER TABLE "fiscal_closings" ADD CONSTRAINT "fiscal_closings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-level security, as every tenant table ---------------------------------------------
ALTER TABLE "cancellations" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "cancellations"
  USING ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "fiscal_journal" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "fiscal_journal"
  USING ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "fiscal_closings" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "fiscal_closings"
  USING ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on');

-- Append-only: no UPDATE, no DELETE, even through raw SQL by the app role ------------------
CREATE FUNCTION "fiscal_tables_append_only"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Fiscal lock: % is append-only (% refused)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'FL001';
END;
$$;

CREATE TRIGGER "cancellations_no_update_delete"
  BEFORE UPDATE OR DELETE ON "cancellations"
  FOR EACH ROW EXECUTE FUNCTION "fiscal_tables_append_only"();
CREATE TRIGGER "fiscal_journal_no_update_delete"
  BEFORE UPDATE OR DELETE ON "fiscal_journal"
  FOR EACH ROW EXECUTE FUNCTION "fiscal_tables_append_only"();
CREATE TRIGGER "fiscal_closings_no_update_delete"
  BEFORE UPDATE OR DELETE ON "fiscal_closings"
  FOR EACH ROW EXECUTE FUNCTION "fiscal_tables_append_only"();

-- F1 locks, one change each: "fiscalHash" joins the allow-list, as null to set only ---------
-- (sale_returns keeps its append-only trigger: an old avoir keeps a null hash.)
CREATE OR REPLACE FUNCTION "sales_fiscal_lock"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_allowed text[] := ARRAY[
    'status', 'cancelReason', 'cancelledAt', 'cancelledBy',
    'invoiceId',
    'sellerId', 'supervisorId', 'areaManagerId', 'supervisorZoneId', 'areaZoneId', 'teamFrozenAt',
    'warehouseId',
    'fiscalHash',
    'version', 'updatedAt'
  ];
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'Fiscal lock: sales DELETE refused on % (status %)',
        COALESCE(OLD.number, OLD.id::text), OLD.status USING ERRCODE = 'FL001';
    END IF;
    RETURN OLD;
  END IF;

  -- A draft has no number worth keeping yet: it is edited, validated or abandoned freely.
  IF OLD.status = 'DRAFT' THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'CANCELLED' THEN
    IF (to_jsonb(OLD) - ARRAY['version', 'updatedAt']) IS DISTINCT FROM
       (to_jsonb(NEW) - ARRAY['version', 'updatedAt']) THEN
      RAISE EXCEPTION 'Fiscal lock: sales UPDATE refused on % (cancelled)',
        COALESCE(OLD.number, OLD.id::text) USING ERRCODE = 'FL001';
    END IF;
    RETURN NEW;
  END IF;

  -- VALIDATED: every column outside the allow-list must be unchanged.
  IF (to_jsonb(OLD) - v_allowed) IS DISTINCT FROM (to_jsonb(NEW) - v_allowed) THEN
    RAISE EXCEPTION 'Fiscal lock: sales UPDATE refused on % (a fiscal column changed)',
      COALESCE(OLD.number, OLD.id::text) USING ERRCODE = 'FL001';
  END IF;

  IF NEW.status <> OLD.status THEN
    -- The only status change: VALIDATED -> CANCELLED, with the three cancel columns set.
    IF NEW.status <> 'CANCELLED'
       OR OLD."cancelReason" IS NOT NULL OR OLD."cancelledAt" IS NOT NULL OR OLD."cancelledBy" IS NOT NULL
       OR NEW."cancelReason" IS NULL OR NEW."cancelledAt" IS NULL OR NEW."cancelledBy" IS NULL THEN
      RAISE EXCEPTION 'Fiscal lock: sales UPDATE refused on % (status change %)',
        COALESCE(OLD.number, OLD.id::text), OLD.status || ' -> ' || NEW.status USING ERRCODE = 'FL001';
    END IF;
  ELSIF NEW."cancelReason" IS DISTINCT FROM OLD."cancelReason"
     OR NEW."cancelledAt" IS DISTINCT FROM OLD."cancelledAt"
     OR NEW."cancelledBy" IS DISTINCT FROM OLD."cancelledBy" THEN
    RAISE EXCEPTION 'Fiscal lock: sales UPDATE refused on % (cancel columns without a cancel)',
      COALESCE(OLD.number, OLD.id::text) USING ERRCODE = 'FL001';
  END IF;

  -- The dépôt may be filled on an old row, never changed.
  IF OLD."warehouseId" IS NOT NULL AND NEW."warehouseId" IS DISTINCT FROM OLD."warehouseId" THEN
    RAISE EXCEPTION 'Fiscal lock: sales UPDATE refused on % (warehouseId already set)',
      COALESCE(OLD.number, OLD.id::text) USING ERRCODE = 'FL001';
  END IF;

  -- The fiscal hash may be filled once (null to set), never changed or erased.
  IF OLD."fiscalHash" IS NOT NULL AND NEW."fiscalHash" IS DISTINCT FROM OLD."fiscalHash" THEN
    RAISE EXCEPTION 'Fiscal lock: sales UPDATE refused on % (fiscalHash already set)',
      COALESCE(OLD.number, OLD.id::text) USING ERRCODE = 'FL001';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "payments_fiscal_lock"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_allowed text[] := ARRAY[
    'status', 'cancelReason', 'cancelledBy', 'cancelledAt',
    'bounceReason', 'bouncedBy', 'bouncedAt',
    'collectedBy', 'cashAccountId', 'warehouseId',
    'fiscalHash',
    'version', 'updatedAt'
  ];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Fiscal lock: payments DELETE refused on %', OLD.number USING ERRCODE = 'FL001';
  END IF;

  IF (to_jsonb(OLD) - v_allowed) IS DISTINCT FROM (to_jsonb(NEW) - v_allowed) THEN
    RAISE EXCEPTION 'Fiscal lock: payments UPDATE refused on % (a fiscal column changed)', OLD.number
      USING ERRCODE = 'FL001';
  END IF;

  IF NEW.status <> OLD.status THEN
    -- VALID -> CANCELLED or VALID -> BOUNCED, with that outcome's columns set.
    IF OLD.status <> 'VALID' THEN
      RAISE EXCEPTION 'Fiscal lock: payments UPDATE refused on % (status change % -> %)',
        OLD.number, OLD.status, NEW.status USING ERRCODE = 'FL001';
    END IF;
    IF NEW.status = 'CANCELLED' THEN
      IF OLD."cancelReason" IS NOT NULL OR OLD."cancelledBy" IS NOT NULL OR OLD."cancelledAt" IS NOT NULL
         OR NEW."cancelReason" IS NULL OR NEW."cancelledBy" IS NULL OR NEW."cancelledAt" IS NULL
         OR NEW."bounceReason" IS DISTINCT FROM OLD."bounceReason"
         OR NEW."bouncedBy" IS DISTINCT FROM OLD."bouncedBy"
         OR NEW."bouncedAt" IS DISTINCT FROM OLD."bouncedAt" THEN
        RAISE EXCEPTION 'Fiscal lock: payments UPDATE refused on % (cancel columns)', OLD.number
          USING ERRCODE = 'FL001';
      END IF;
    ELSIF NEW.status = 'BOUNCED' THEN
      IF OLD."bounceReason" IS NOT NULL OR OLD."bouncedBy" IS NOT NULL OR OLD."bouncedAt" IS NOT NULL
         OR NEW."bounceReason" IS NULL OR NEW."bouncedBy" IS NULL OR NEW."bouncedAt" IS NULL
         OR NEW."cancelReason" IS DISTINCT FROM OLD."cancelReason"
         OR NEW."cancelledBy" IS DISTINCT FROM OLD."cancelledBy"
         OR NEW."cancelledAt" IS DISTINCT FROM OLD."cancelledAt" THEN
        RAISE EXCEPTION 'Fiscal lock: payments UPDATE refused on % (bounce columns)', OLD.number
          USING ERRCODE = 'FL001';
      END IF;
    ELSE
      RAISE EXCEPTION 'Fiscal lock: payments UPDATE refused on % (status change % -> %)',
        OLD.number, OLD.status, NEW.status USING ERRCODE = 'FL001';
    END IF;
  ELSIF NEW."cancelReason" IS DISTINCT FROM OLD."cancelReason"
     OR NEW."cancelledBy" IS DISTINCT FROM OLD."cancelledBy"
     OR NEW."cancelledAt" IS DISTINCT FROM OLD."cancelledAt"
     OR NEW."bounceReason" IS DISTINCT FROM OLD."bounceReason"
     OR NEW."bouncedBy" IS DISTINCT FROM OLD."bouncedBy"
     OR NEW."bouncedAt" IS DISTINCT FROM OLD."bouncedAt" THEN
    RAISE EXCEPTION 'Fiscal lock: payments UPDATE refused on % (cancel or bounce columns without a status change)',
      OLD.number USING ERRCODE = 'FL001';
  END IF;

  -- Backfills fill a gap, they never change a value.
  IF (OLD."cashAccountId" IS NOT NULL AND NEW."cashAccountId" IS DISTINCT FROM OLD."cashAccountId")
     OR (OLD."warehouseId" IS NOT NULL AND NEW."warehouseId" IS DISTINCT FROM OLD."warehouseId") THEN
    RAISE EXCEPTION 'Fiscal lock: payments UPDATE refused on % (cashAccountId or warehouseId already set)',
      OLD.number USING ERRCODE = 'FL001';
  END IF;

  -- The fiscal hash may be filled once (null to set), never changed or erased.
  IF OLD."fiscalHash" IS NOT NULL AND NEW."fiscalHash" IS DISTINCT FROM OLD."fiscalHash" THEN
    RAISE EXCEPTION 'Fiscal lock: payments UPDATE refused on % (fiscalHash already set)', OLD.number
      USING ERRCODE = 'FL001';
  END IF;

  RETURN NEW;
END;
$$;
