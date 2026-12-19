-- Rows of the test 37 seed written by SQL, as the owner role, after the API created them.
-- Run only by api/stats-seed.ts, in one transaction, on a local erp_test37* database. It
-- fills the temporary table t37_at (kind, id, at) first.
--
-- Why SQL: the API stamps every fact "now" and has no way to
--   1. record a document, versement, order, visit, load or clôture in a past month, in
--      particular at 23:30 or 00:30 Africa/Algiers on a month boundary, or on 2024-02-29;
--   2. say when a route, a stop, a driver or a post holder started;
--   3. write a line without its frozen weight (a line from before phase 37);
--   4. keep a versement of a driver on the dépôt (the case the driver history decides).
-- Ledgers, stock movements and audit logs are append-only and are NOT redated: they keep
-- the date of the seed run. No amount, quantity or status is written by this file.
--
-- The driver and post histories are append-only too (a trigger each). To date them, this
-- scratch database switches those three triggers off and on again in the same transaction.
-- Never do this on a database that is not a throwaway test one.

-- Phase 45 F1: the fiscal lock refuses these rewrites of validated rows. They are made here, on
-- the owner connection of the scratch database, with the five lock triggers off until the end
-- of the file (same transaction; a ROLLBACK restores them). The app role cannot do this.
ALTER TABLE sales DISABLE TRIGGER sales_fiscal_lock;
ALTER TABLE sale_lines DISABLE TRIGGER sale_lines_fiscal_lock;
ALTER TABLE sale_returns DISABLE TRIGGER sale_returns_no_update_delete;
ALTER TABLE sale_return_lines DISABLE TRIGGER sale_return_lines_no_update_delete;
ALTER TABLE payments DISABLE TRIGGER payments_fiscal_lock;

-- ---------------------------------------------------------------- sales and avoirs
UPDATE sales s SET
  "validatedAt" = a.at,
  "createdAt" = a.at,
  "documentDate" = (a.at AT TIME ZONE 'Africa/Algiers')::date,
  "teamFrozenAt" = CASE WHEN s."teamFrozenAt" IS NULL THEN NULL ELSE a.at END,
  "cancelledAt" = CASE WHEN s."cancelledAt" IS NULL THEN NULL ELSE a.at + interval '1 hour' END
FROM t37_at a WHERE a.kind = 'sale' AND s.id = a.id;

UPDATE sale_returns r SET "createdAt" = a.at
FROM t37_at a WHERE a.kind = 'return' AND r.id = a.id;

-- ---------------------------------------------------------------- versements
-- receivedAt gives the period, createdAt the driver of that moment.
UPDATE payments p SET "receivedAt" = a.at, "createdAt" = a.at
FROM t37_at a WHERE a.kind = 'payment' AND p.id = a.id;

UPDATE payments p SET "bouncedAt" = a.at
FROM t37_at a WHERE a.kind = 'payment_bounced' AND p.id = a.id;

UPDATE payments p SET "warehouseId" = w."parentWarehouseId"
FROM t37_at a, warehouses w
WHERE a.kind = 'payment_at_depot' AND p.id = a.id AND w.id = p."warehouseId"
  AND w.type = 'VEHICLE' AND w."parentWarehouseId" IS NOT NULL;

-- ---------------------------------------------------------------- commandes
UPDATE orders o SET "confirmedAt" = a.at, "createdAt" = a.at
FROM t37_at a WHERE a.kind = 'order_confirmed' AND o.id = a.id;
UPDATE orders o SET "deliveredAt" = a.at
FROM t37_at a WHERE a.kind = 'order_delivered' AND o.id = a.id;
UPDATE orders o SET "cancelledAt" = a.at
FROM t37_at a WHERE a.kind = 'order_cancelled' AND o.id = a.id;

-- ---------------------------------------------------------------- chargements, visits, clôtures
UPDATE stock_transfers t SET "validatedAt" = a.at, "createdAt" = a.at
FROM t37_at a WHERE a.kind = 'transfer' AND t.id = a.id;

UPDATE visits v SET "startedAt" = a.at, "createdAt" = a.at, "endedAt" = NULL,
  "teamFrozenAt" = CASE WHEN v."teamFrozenAt" IS NULL THEN NULL ELSE a.at END
FROM t37_at a WHERE a.kind = 'visit' AND v.id = a.id;

UPDATE seller_sessions s SET
  date = (a.at AT TIME ZONE 'Africa/Algiers')::date,
  "createdAt" = a.at,
  "closedAt" = CASE WHEN s."closedAt" IS NULL THEN NULL ELSE a.at END
FROM t37_at a WHERE a.kind = 'session' AND s.id = a.id;
-- A correction is created after the clôture it corrects.
UPDATE seller_sessions s SET "createdAt" = s."createdAt" + interval '1 hour'
FROM t37_at a WHERE a.kind = 'session' AND s.id = a.id AND s."adjustsSessionId" IS NOT NULL;

-- ---------------------------------------------------------------- history: routes, drivers, posts
UPDATE routes r SET "createdAt" = a.at
FROM t37_at a WHERE a.kind = 'route' AND r.id = a.id;
UPDATE route_stops s SET "createdAt" = a.at
FROM t37_at a WHERE a.kind = 'route' AND s."routeId" = a.id;

ALTER TABLE vehicle_assignments DISABLE TRIGGER vehicle_assignments_no_update_delete;
ALTER TABLE zone_responsible_assignments
  DISABLE TRIGGER zone_responsible_assignments_no_update_delete;
ALTER TABLE seller_zone_assignments DISABLE TRIGGER seller_zone_assignments_close_only;

-- Every driver since 1 January 2024, except the new driver of the truck whose driver
-- changes in the middle of the month.
UPDATE vehicle_assignments v SET "fromAt" = a.at, "createdAt" = a.at
FROM t37_at a WHERE a.kind = 'tenant' AND v."tenantId" = a.id;
UPDATE vehicle_assignments v SET "fromAt" = a.at, "createdAt" = a.at
FROM t37_at a
WHERE a.kind = 'driver_change' AND v."vehicleId" = a.id
  AND v.id = (
    SELECT x.id FROM vehicle_assignments x
    WHERE x."vehicleId" = a.id AND x."userId" IS NOT NULL
      AND x."userId" = (SELECT "assignedUserId" FROM warehouses WHERE id = a.id)
    LIMIT 1);

UPDATE zone_responsible_assignments z SET "fromAt" = a.at, "createdAt" = a.at
FROM t37_at a WHERE a.kind = 'tenant' AND z."tenantId" = a.id;
UPDATE seller_zone_assignments z SET "validFrom" = a.at, "createdAt" = a.at
FROM t37_at a WHERE a.kind = 'tenant' AND z."tenantId" = a.id;

ALTER TABLE vehicle_assignments ENABLE TRIGGER vehicle_assignments_no_update_delete;
ALTER TABLE zone_responsible_assignments
  ENABLE TRIGGER zone_responsible_assignments_no_update_delete;
ALTER TABLE seller_zone_assignments ENABLE TRIGGER seller_zone_assignments_close_only;

-- ---------------------------------------------------------------- lines from before phase 37
UPDATE sale_lines l SET "weightKg" = NULL
FROM t37_at a WHERE a.kind = 'sale_no_weight' AND l."saleId" = a.id;
UPDATE sale_return_lines l SET "weightKg" = NULL
FROM t37_at a WHERE a.kind = 'return_no_weight' AND l."returnId" = a.id;
UPDATE stock_transfer_lines l SET "weightKg" = NULL
FROM t37_at a WHERE a.kind = 'transfer_no_weight' AND l."transferId" = a.id;

ALTER TABLE sales ENABLE TRIGGER sales_fiscal_lock;
ALTER TABLE sale_lines ENABLE TRIGGER sale_lines_fiscal_lock;
ALTER TABLE sale_returns ENABLE TRIGGER sale_returns_no_update_delete;
ALTER TABLE sale_return_lines ENABLE TRIGGER sale_return_lines_no_update_delete;
ALTER TABLE payments ENABLE TRIGGER payments_fiscal_lock;
