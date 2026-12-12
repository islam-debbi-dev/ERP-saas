-- Phase 38: one offer, priced per year from the trucks, office users and dépôts.
-- Expand only: the running version keeps reading plans and edition_prices; the drop is in
-- prisma/contract/phase-38/ for a later release.

-- The price grid of each edition. Platform table like plans and edition_prices: no
-- tenantId, no RLS; erp_app gets it through the default privileges (app-role.sql).
CREATE TABLE "package_prices" (
    "edition" "Edition" NOT NULL,
    "baseYearlyPrice" DECIMAL(14,2) NOT NULL,
    "includedWarehouses" INTEGER NOT NULL,
    "includedOfficeUsers" INTEGER NOT NULL,
    "includedVehicles" INTEGER NOT NULL,
    "vehicleYearlyPrice" DECIMAL(14,2) NOT NULL,
    "extraOfficeUserYearlyPrice" DECIMAL(14,2) NOT NULL,
    "extraWarehouseYearlyPrice" DECIMAL(14,2) NOT NULL,
    "fieldUsersPerVehicle" INTEGER NOT NULL,
    "aiQuestionsPerMonth" INTEGER NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "package_prices_pkey" PRIMARY KEY ("edition")
);

-- DEFAULT_PACKAGE_GRID of packages/shared/offer.ts. The seed upserts the same rows.
INSERT INTO "package_prices" ("edition", "baseYearlyPrice", "includedWarehouses",
  "includedOfficeUsers", "includedVehicles", "vehicleYearlyPrice",
  "extraOfficeUserYearlyPrice", "extraWarehouseYearlyPrice", "fieldUsersPerVehicle",
  "aiQuestionsPerMonth", "updatedAt")
SELECT e, 40000.00, 1, 3, 0, 18000.00, 5000.00, 20000.00, 2, 1000, CURRENT_TIMESTAMP
FROM unnest(enum_range(NULL::"Edition")) AS e
ON CONFLICT ("edition") DO NOTHING;

ALTER TABLE "subscriptions"
  ADD COLUMN "vehicles" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "officeUsers" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN "warehouses" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "yearlyPrice" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "priceIsCustom" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "adminNote" VARCHAR(1000);

-- The one plan of the new offer, hidden: subscriptions."planId" stays NOT NULL until the
-- contract step. No limit of its own.
INSERT INTO "plans" ("id", "code", "name", "monthlyPrice", "active", "sortOrder", "updatedAt")
VALUES (gen_random_uuid(), 'PACKAGE', 'Offre unique', 0.00, false, 4, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

-- Existing companies: bought = what they use today, never below what the base includes, so
-- nobody is blocked the day of the deploy. Same counting rules as the API: live warehouses
-- are active and not deleted; a deactivated user has a "deletedAt" and does not count.
-- Office seats follow seatsUsed (offer.ts): office accounts, plus the field accounts beyond
-- "fieldUsersPerVehicle" per truck bought.
-- "planId" is left as it is: the running version still reads it during the deploy.
WITH "usage" AS (
  SELECT s."id",
    (SELECT count(*) FROM "warehouses" w
      WHERE w."tenantId" = s."tenantId" AND w."active" AND w."deletedAt" IS NULL
        AND w."type" = 'VEHICLE')::int AS "vehicles",
    (SELECT count(*) FROM "warehouses" w
      WHERE w."tenantId" = s."tenantId" AND w."active" AND w."deletedAt" IS NULL
        AND w."type" IN ('MAIN', 'SECONDARY'))::int AS "warehouses",
    (SELECT count(*) FROM "users" u
      WHERE u."tenantId" = s."tenantId" AND u."deletedAt" IS NULL
        AND u."role" IN ('OWNER', 'MANAGER', 'STOREKEEPER', 'SUPERVISOR', 'AREA_MANAGER'))::int
      AS "office",
    (SELECT count(*) FROM "users" u
      WHERE u."tenantId" = s."tenantId" AND u."deletedAt" IS NULL
        AND u."role" IN ('SELLER', 'LIVREUR', 'PREVENDEUR'))::int AS "field"
  FROM "subscriptions" s
), "trucks" AS (
  SELECT s."id", GREATEST(u."vehicles", g."includedVehicles") AS "vehicles"
  FROM "subscriptions" s
  JOIN "usage" u ON u."id" = s."id"
  JOIN "package_prices" g ON g."edition" = s."edition"
), "bought" AS (
  SELECT s."id",
    t."vehicles",
    GREATEST(u."warehouses", g."includedWarehouses") AS "warehouses",
    GREATEST(u."office" + GREATEST(0, u."field" - t."vehicles" * g."fieldUsersPerVehicle"),
      g."includedOfficeUsers") AS "officeUsers"
  FROM "subscriptions" s
  JOIN "usage" u ON u."id" = s."id"
  JOIN "trucks" t ON t."id" = s."id"
  JOIN "package_prices" g ON g."edition" = s."edition"
)
UPDATE "subscriptions" s
SET "vehicles" = b."vehicles",
    "warehouses" = b."warehouses",
    "officeUsers" = b."officeUsers",
    "yearlyPrice" = g."baseYearlyPrice"
      + (b."vehicles" - g."includedVehicles") * g."vehicleYearlyPrice"
      + (b."officeUsers" - g."includedOfficeUsers") * g."extraOfficeUserYearlyPrice"
      + (b."warehouses" - g."includedWarehouses") * g."extraWarehouseYearlyPrice",
    "updatedAt" = CURRENT_TIMESTAMP
FROM "bought" b, "package_prices" g
WHERE b."id" = s."id" AND g."edition" = s."edition";
