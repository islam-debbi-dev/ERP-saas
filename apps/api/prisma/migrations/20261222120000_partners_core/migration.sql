-- Phase 46 P1: partners (apporteurs d'affaires). Expand only: new enums and tables, new
-- nullable columns, and `adminId` of subscription_payments becomes nullable (a payment
-- recorded by a partner has no admin). The deployed code keeps working: it always sets adminId.

-- Enums
CREATE TYPE "PartnerStatus" AS ENUM ('ACTIVE', 'SUSPENDED');
CREATE TYPE "PartnerRole" AS ENUM ('APPORT', 'APPORT_SUPPORT');
CREATE TYPE "PartnerEntryKind" AS ENUM ('COLLECTED', 'COMMISSION', 'REMITTED', 'PAID_OUT', 'REVERSAL');
CREATE TYPE "PartnerActorKind" AS ENUM ('ADMIN', 'PARTNER', 'SYSTEM');

-- partners
CREATE TABLE "partners" (
    "id" UUID NOT NULL,
    "code" VARCHAR(12) NOT NULL,
    "fullName" VARCHAR(120) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "phone" VARCHAR(30) NOT NULL,
    "passwordHash" VARCHAR(255),
    "status" "PartnerStatus" NOT NULL DEFAULT 'ACTIVE',
    "maxBalance" DECIMAL(14,2) NOT NULL DEFAULT 300000,
    "settlementDays" INTEGER NOT NULL DEFAULT 30,
    "allowedEditions" "Edition"[] DEFAULT ARRAY['ESSENTIEL', 'DISTRIBUTION']::"Edition"[],
    "failedLoginCount" SMALLINT NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMPTZ(3),
    "deletedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdByAdminId" UUID,

    CONSTRAINT "partners_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "partners_code_key" ON "partners"("code");
CREATE UNIQUE INDEX "partners_email_key" ON "partners"("email");
ALTER TABLE "partners"
  ADD CONSTRAINT "partners_maxBalance_check" CHECK ("maxBalance" >= 0),
  ADD CONSTRAINT "partners_settlementDays_check" CHECK ("settlementDays" BETWEEN 1 AND 365);

-- partner_sessions
CREATE TABLE "partner_sessions" (
    "id" UUID NOT NULL,
    "partnerId" UUID NOT NULL,
    "refreshTokenHash" CHAR(64) NOT NULL,
    "previousRefreshTokenHash" CHAR(64),
    "rotatedAt" TIMESTAMPTZ(3),
    "userAgent" VARCHAR(255),
    "ip" VARCHAR(45),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "partner_sessions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "partner_sessions_partnerId_revokedAt_idx" ON "partner_sessions"("partnerId", "revokedAt");
ALTER TABLE "partner_sessions"
  ADD CONSTRAINT "partner_sessions_partnerId_fkey" FOREIGN KEY ("partnerId")
  REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- partner_assignments
CREATE TABLE "partner_assignments" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "partnerId" UUID NOT NULL,
    "role" "PartnerRole" NOT NULL,
    "ratePercent" DECIMAL(5,2) NOT NULL,
    "validFrom" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validTo" TIMESTAMPTZ(3),
    "createdByKind" "PartnerActorKind" NOT NULL,
    "createdById" UUID,
    "reason" VARCHAR(200),

    CONSTRAINT "partner_assignments_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "partner_assignments_tenantId_validFrom_idx" ON "partner_assignments"("tenantId", "validFrom");
CREATE INDEX "partner_assignments_partnerId_validTo_idx" ON "partner_assignments"("partnerId", "validTo");
-- One current partner per company.
CREATE UNIQUE INDEX "partner_assignments_one_current" ON "partner_assignments"("tenantId") WHERE "validTo" IS NULL;
ALTER TABLE "partner_assignments"
  ADD CONSTRAINT "partner_assignments_partnerId_fkey" FOREIGN KEY ("partnerId")
  REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "partner_assignments_tenantId_fkey" FOREIGN KEY ("tenantId")
  REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "partner_assignments_rate_check" CHECK ("ratePercent" BETWEEN 0 AND 50);

-- The only update allowed: closing the row (validTo from NULL to a value).
CREATE FUNCTION "partner_assignments_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'partner_assignments is append-only (DELETE not allowed)';
  END IF;
  IF OLD."validTo" IS NOT NULL
     OR NEW."validTo" IS NULL
     OR NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
     OR NEW."partnerId" IS DISTINCT FROM OLD."partnerId"
     OR NEW."role" IS DISTINCT FROM OLD."role"
     OR NEW."ratePercent" IS DISTINCT FROM OLD."ratePercent"
     OR NEW."validFrom" IS DISTINCT FROM OLD."validFrom"
     OR NEW."createdByKind" IS DISTINCT FROM OLD."createdByKind"
     OR NEW."createdById" IS DISTINCT FROM OLD."createdById"
     OR NEW."reason" IS DISTINCT FROM OLD."reason" THEN
    RAISE EXCEPTION 'partner_assignments is append-only (only validTo may be closed, once)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "partner_assignments_guard"
  BEFORE UPDATE OR DELETE ON "partner_assignments"
  FOR EACH ROW EXECUTE FUNCTION "partner_assignments_guard"();

-- subscription_payments: who collected, and cancellation (done before the ledger, which points at it)
ALTER TABLE "subscription_payments"
  ALTER COLUMN "adminId" DROP NOT NULL,
  ADD COLUMN "collectedByPartnerId" UUID,
  ADD COLUMN "cancelledAt" TIMESTAMPTZ(3),
  ADD COLUMN "cancelledByAdminId" UUID,
  ADD COLUMN "cancelReason" VARCHAR(200);
ALTER TABLE "subscription_payments"
  ADD CONSTRAINT "subscription_payments_collectedByPartnerId_fkey" FOREIGN KEY ("collectedByPartnerId")
  REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Exactly one of adminId / collectedByPartnerId. Added NOT VALID, then validated, so the
-- lock on a big table is short.
ALTER TABLE "subscription_payments"
  ADD CONSTRAINT "subscription_payments_one_collector_check"
  CHECK (("adminId" IS NOT NULL AND "collectedByPartnerId" IS NULL)
      OR ("adminId" IS NULL AND "collectedByPartnerId" IS NOT NULL)) NOT VALID;
ALTER TABLE "subscription_payments" VALIDATE CONSTRAINT "subscription_payments_one_collector_check";

-- Only the three cancel columns may go from NULL to a value, once. Nothing else changes, no delete.
CREATE FUNCTION "subscription_payments_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'subscription_payments is append-only (DELETE not allowed)';
  END IF;
  IF OLD."cancelledAt" IS NOT NULL
     OR NEW."cancelledAt" IS NULL
     OR NEW."cancelledByAdminId" IS NULL
     OR NEW."cancelReason" IS NULL
     OR (to_jsonb(NEW) - 'cancelledAt' - 'cancelledByAdminId' - 'cancelReason')
        IS DISTINCT FROM (to_jsonb(OLD) - 'cancelledAt' - 'cancelledByAdminId' - 'cancelReason') THEN
    RAISE EXCEPTION 'subscription_payments is append-only (only a first cancellation is allowed)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "subscription_payments_guard"
  BEFORE UPDATE OR DELETE ON "subscription_payments"
  FOR EACH ROW EXECUTE FUNCTION "subscription_payments_guard"();

-- partner_ledger_entries
CREATE TABLE "partner_ledger_entries" (
    "id" UUID NOT NULL,
    "partnerId" UUID NOT NULL,
    "tenantId" UUID,
    "kind" "PartnerEntryKind" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "baseAmount" DECIMAL(14,2),
    "ratePercent" DECIMAL(5,2),
    "subscriptionPaymentId" UUID,
    "reversesId" UUID,
    "method" "SubscriptionPaymentMethod",
    "reference" VARCHAR(80),
    "note" VARCHAR(300),
    "createdByKind" "PartnerActorKind" NOT NULL,
    "createdById" UUID,
    "idempotencyKey" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partner_ledger_entries_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "partner_ledger_entries_reversesId_key" ON "partner_ledger_entries"("reversesId");
CREATE UNIQUE INDEX "partner_ledger_entries_idempotencyKey_key" ON "partner_ledger_entries"("idempotencyKey");
CREATE INDEX "partner_ledger_entries_partnerId_createdAt_idx" ON "partner_ledger_entries"("partnerId", "createdAt");
CREATE INDEX "partner_ledger_entries_subscriptionPaymentId_idx" ON "partner_ledger_entries"("subscriptionPaymentId");
ALTER TABLE "partner_ledger_entries"
  ADD CONSTRAINT "partner_ledger_entries_partnerId_fkey" FOREIGN KEY ("partnerId")
  REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "partner_ledger_entries_subscriptionPaymentId_fkey" FOREIGN KEY ("subscriptionPaymentId")
  REFERENCES "subscription_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "partner_ledger_entries_reversesId_fkey" FOREIGN KEY ("reversesId")
  REFERENCES "partner_ledger_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Append-only, like audit_logs: refuse UPDATE and DELETE even from raw SQL.
CREATE FUNCTION "partner_ledger_entries_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'partner_ledger_entries is append-only (% not allowed)', TG_OP;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "partner_ledger_entries_no_update_delete"
  BEFORE UPDATE OR DELETE ON "partner_ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION "partner_ledger_entries_append_only"();

-- subscription_quantity_holds (used from P2; created now so the commission hook can settle one)
CREATE TABLE "subscription_quantity_holds" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "before" JSONB NOT NULL,
    "after" JSONB NOT NULL,
    "prorataAmount" DECIMAL(14,2) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "settledByPaymentId" UUID,
    "revertedAt" TIMESTAMPTZ(3),
    "createdByKind" "PartnerActorKind" NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_quantity_holds_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "subscription_quantity_holds_tenantId_createdAt_idx" ON "subscription_quantity_holds"("tenantId", "createdAt");
CREATE INDEX "subscription_quantity_holds_expiresAt_idx" ON "subscription_quantity_holds"("expiresAt");
-- At most one open hold per company.
CREATE UNIQUE INDEX "subscription_quantity_holds_one_open" ON "subscription_quantity_holds"("tenantId")
  WHERE "settledByPaymentId" IS NULL AND "revertedAt" IS NULL;
ALTER TABLE "subscription_quantity_holds"
  ADD CONSTRAINT "subscription_quantity_holds_tenantId_fkey" FOREIGN KEY ("tenantId")
  REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- platform_audit_logs
ALTER TABLE "platform_audit_logs" ADD COLUMN "partnerId" UUID;

-- Row-Level Security. Tables with a tenantId: same policy as 20261028090000_row_level_security.
-- Partner accounts and sessions are platform data: only the system context sees them,
-- like platform_admins.
ALTER TABLE "partner_assignments" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "partner_assignments"
  USING ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "subscription_quantity_holds" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "subscription_quantity_holds"
  USING ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on');

-- The partner's account: tenant policy (it has a tenantId); every partner flow runs in the
-- system context, and the API never returns these rows to a company.
ALTER TABLE "partner_ledger_entries" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "partner_ledger_entries"
  USING ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("tenantId" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "partners" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "system_only" ON "partners"
  USING (current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK (current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "partner_sessions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "system_only" ON "partner_sessions"
  USING (current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK (current_setting('app.rls_bypass', true) = 'on');

-- Grants: erp_app gets SELECT/INSERT/UPDATE/DELETE on new tables through the default
-- privileges of app-role.sql (the append-only triggers do the refusing).

-- One-time set-password link of a partner.
ALTER TABLE "partners" ADD COLUMN "setPasswordTokenHash" CHAR(64);
ALTER TABLE "partners" ADD COLUMN "setPasswordExpiresAt" TIMESTAMPTZ(3);
CREATE UNIQUE INDEX "partners_setPasswordTokenHash_key" ON "partners"("setPasswordTokenHash");
