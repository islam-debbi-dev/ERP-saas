-- Hand-written: fiscal lock (phase 45, F1). A validated sale, its lines, an avoir and a
-- versement cannot be changed or deleted, even by raw SQL through the app role.
-- Every refusal raises SQLSTATE FL001; the API maps it to DOCUMENT_LOCKED (409).
-- The allow-lists compare to_jsonb(OLD) and to_jsonb(NEW) minus the allowed columns, so a
-- column added later is locked by default. No setting or flag can switch a trigger off:
-- only the table owner (migrations, tests) can disable them.

-- sales ---------------------------------------------------------------------------------
CREATE FUNCTION "sales_fiscal_lock"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_allowed text[] := ARRAY[
    'status', 'cancelReason', 'cancelledAt', 'cancelledBy',
    'invoiceId',
    'sellerId', 'supervisorId', 'areaManagerId', 'supervisorZoneId', 'areaZoneId', 'teamFrozenAt',
    'warehouseId',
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

  RETURN NEW;
END;
$$;

CREATE TRIGGER "sales_fiscal_lock"
  BEFORE UPDATE OR DELETE ON "sales"
  FOR EACH ROW EXECUTE FUNCTION "sales_fiscal_lock"();

-- sale_lines ----------------------------------------------------------------------------
-- SECURITY DEFINER: the parent sale must be readable whatever the caller's row-level
-- security setting (the owner is not bound by the policies). The search_path is fixed, the
-- function only reads one column of "sales", and a missing parent is a refusal.
CREATE FUNCTION "sale_lines_fiscal_lock"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_sale_id uuid;
  v_status text;
  v_number text;
BEGIN
  FOREACH v_sale_id IN ARRAY (
    CASE TG_OP
      WHEN 'INSERT' THEN ARRAY[NEW."saleId"]
      WHEN 'DELETE' THEN ARRAY[OLD."saleId"]
      ELSE ARRAY[OLD."saleId", NEW."saleId"]
    END
  ) LOOP
    SELECT s.status::text, s.number INTO v_status, v_number
      FROM public."sales" s WHERE s.id = v_sale_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Fiscal lock: sale_lines % refused (parent sale % not found)',
        TG_OP, v_sale_id USING ERRCODE = 'FL001';
    END IF;
    IF v_status <> 'DRAFT' THEN
      RAISE EXCEPTION 'Fiscal lock: sale_lines % refused on % (status %)',
        TG_OP, COALESCE(v_number, v_sale_id::text), v_status USING ERRCODE = 'FL001';
    END IF;
  END LOOP;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "sale_lines_fiscal_lock"
  BEFORE INSERT OR UPDATE OR DELETE ON "sale_lines"
  FOR EACH ROW EXECUTE FUNCTION "sale_lines_fiscal_lock"();

-- sale_returns, sale_return_lines: append-only --------------------------------------------
CREATE FUNCTION "sale_returns_append_only"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Fiscal lock: % is append-only (% refused)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'FL001';
END;
$$;

CREATE TRIGGER "sale_returns_no_update_delete"
  BEFORE UPDATE OR DELETE ON "sale_returns"
  FOR EACH ROW EXECUTE FUNCTION "sale_returns_append_only"();

CREATE TRIGGER "sale_return_lines_no_update_delete"
  BEFORE UPDATE OR DELETE ON "sale_return_lines"
  FOR EACH ROW EXECUTE FUNCTION "sale_returns_append_only"();

-- payments ------------------------------------------------------------------------------
CREATE FUNCTION "payments_fiscal_lock"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_allowed text[] := ARRAY[
    'status', 'cancelReason', 'cancelledBy', 'cancelledAt',
    'bounceReason', 'bouncedBy', 'bouncedAt',
    'collectedBy', 'cashAccountId', 'warehouseId',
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

  RETURN NEW;
END;
$$;

CREATE TRIGGER "payments_fiscal_lock"
  BEFORE UPDATE OR DELETE ON "payments"
  FOR EACH ROW EXECUTE FUNCTION "payments_fiscal_lock"();
