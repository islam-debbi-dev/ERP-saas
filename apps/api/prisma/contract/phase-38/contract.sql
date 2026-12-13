-- Phase 38 (one offer), contract step. NOT part of the phase 38 release.
--
-- Apply in a LATER release, only after the phase 38 release runs in production and staging,
-- no version of the API or the web that reads plans.max*, plans."aiQuestionsPerMonth" or
-- edition_prices is still in use, and a fresh database backup exists. To ship it: create a
-- migration folder (e.g. migrations/<timestamp>_single_package_contract/), move this file
-- there as migration.sql, and in the same release remove from schema.prisma the
-- EditionPrice model and Plan.maxUsers / maxProducts / maxDocumentsPerMonth /
-- maxMobileSellers / aiQuestionsPerMonth, and from the code and the seeds PLAN_DEFAULTS,
-- TRIAL_PLAN_CODE and EDITION_PRICE_DEFAULTS.
--
-- The old plan rows stay: subscription_payments."planId" records the plan each payment was
-- made under, and business history is never deleted (AGENTS.md rule 2). plans.monthlyPrice
-- stays with them.

-- Refuse before changing anything when the offer plan is missing: subscriptions could not
-- be repointed.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "plans" WHERE "code" = 'PACKAGE') THEN
    RAISE EXCEPTION 'The PACKAGE plan is missing: apply 20261213090000_single_package first';
  END IF;
END $$;

-- Companies nobody edited since phase 38 still point to their old plan.
UPDATE "subscriptions"
SET "planId" = (SELECT "id" FROM "plans" WHERE "code" = 'PACKAGE'),
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "planId" <> (SELECT "id" FROM "plans" WHERE "code" = 'PACKAGE');

-- Refuse to drop the limits while a company still depends on an old plan.
DO $$
DECLARE remaining bigint;
BEGIN
  SELECT count(*) INTO remaining
  FROM "subscriptions" s
  JOIN "plans" p ON p."id" = s."planId"
  WHERE p."code" <> 'PACKAGE';
  IF remaining > 0 THEN
    RAISE EXCEPTION '% subscriptions still point to an old plan', remaining;
  END IF;
END $$;

-- destructive-ok: phase 38 contract step, the API reads package_prices
DROP TABLE "edition_prices";
-- destructive-ok: phase 38 contract step, limits are the subscription's quantities
ALTER TABLE "plans" DROP COLUMN "maxUsers";
-- destructive-ok: phase 38 contract step, products have no limit
ALTER TABLE "plans" DROP COLUMN "maxProducts";
-- destructive-ok: phase 38 contract step, documents have no limit
ALTER TABLE "plans" DROP COLUMN "maxDocumentsPerMonth";
-- destructive-ok: phase 38 contract step, phone seats are not limited
ALTER TABLE "plans" DROP COLUMN "maxMobileSellers";
-- destructive-ok: phase 38 contract step, the AI limit is in package_prices
ALTER TABLE "plans" DROP COLUMN "aiQuestionsPerMonth";
