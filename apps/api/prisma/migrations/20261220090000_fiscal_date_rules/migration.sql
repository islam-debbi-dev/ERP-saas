-- Hand-written, expand-only (phase 45, F2): the date rule and the software version.
-- Nullable columns, no default, nothing rewritten. The F1 locks are unchanged on purpose:
-- on "sales" the columns are written while the row is a DRAFT (the trigger lets a draft be
-- edited and validated freely, and the validating UPDATE starts from a draft); on
-- "sale_returns" and "payments" they are written by the INSERT. A later UPDATE of any of
-- them on a validated row is refused by the existing "locked by default" comparison.
ALTER TABLE "sales" ADD COLUMN "backdateReason" VARCHAR(255);
ALTER TABLE "sales" ADD COLUMN "backdatedBy" UUID;
ALTER TABLE "sales" ADD COLUMN "softwareVersion" VARCHAR(40);
ALTER TABLE "sale_returns" ADD COLUMN "softwareVersion" VARCHAR(40);
ALTER TABLE "payments" ADD COLUMN "softwareVersion" VARCHAR(40);
