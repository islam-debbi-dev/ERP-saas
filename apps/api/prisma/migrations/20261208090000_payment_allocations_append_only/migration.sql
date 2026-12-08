-- Hand-written: payment allocations are append-only (AGENTS.md rule 1), even for raw SQL.
CREATE FUNCTION "payment_allocations_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'payment_allocations is append-only (% not allowed)', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "payment_allocations_no_update_delete"
  BEFORE UPDATE OR DELETE ON "payment_allocations"
  FOR EACH ROW EXECUTE FUNCTION "payment_allocations_append_only"();
