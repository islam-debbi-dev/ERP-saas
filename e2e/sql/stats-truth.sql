-- Expected figures of the test 37 seed (api/stats-seed.ts), computed from the raw tables.
-- This file shares no code and no SQL with apps/api: it is the second opinion.
--
--   docker exec -i t37-db psql -U erp -d erp_test37 -q --csv < e2e/sql/stats-truth.sql
--
-- Run it as the owner role (it reads two tenants). It writes only temporary tables. It
-- takes the newest "T37 Stats A" and "T37 Stats B" companies.
--
-- Output: one row per (tenant, range, view, key, measure, value).
--   tenant  A | B
--   range   NOV (2026-11-01..30), OCT (compare=previous of NOV), NOV2025 (compare=lastYear),
--           LEAP (2024-02-29)
--   view    overview | by-vehicle | dim:<dimension> | timeline:day|week|month | vehicle-day
--           | dispersion | visits | noSaleReason | targets | lost-clients
--   key     total, truck code, type code, dépôt code, wilaya number, commune code, segment
--           code, sector / brand / category name, product reference, client code, day,
--           "<truck>|<day>"; NONE = "Sans véhicule / dépôt", "Sans type", no segment...
--   value   formatted like the API: DA 2 decimals, tonnes 6, rates 1 (percent), SKU / BL 2,
--           quantities 3, counts 0. NULL (empty) = no base (0 BL, 0 planned, no capacity, and
--           for recouvrement a CA of 0 or less).
--
-- ============================================================ HAND COMPUTATION, NOV 2026
-- Prices TTC per piece: P1 119 (0.5 kg), P2 238 (1.25 kg), P3 59.50 (no weight),
-- P4 33.33 HT (2 kg at validation, 3 kg since).
--
-- CA TTC / BL by truck
--   VAN-01  S01 2380 + S02 2618 + S03 2380 + S04 79.33 + S16 1190 = 8647.33
--           - R1 238 - R3 119 (avoir of an October sale)          = 8290.33   5 BL
--   VAN-02  S06 3570 + S07 1071 + S08 238 (30/11 23:30) + S10 714 (01/11 00:30)
--           - R2 595                                              = 4998.00   4 BL
--   LIV-01  S-O1 4760 + S-O2 1428                                 = 6188.00   2 BL
--   VAN-03  S13                                                   =  952.00   1 BL
--   PRV-01, LIV-02: nothing                                       =    0.00   0 BL
--   NONE    S14 1428 + S15 595 + S17 1190 - R4 238                = 2975.00   3 BL
--   total   23403.33, 15 BL (not counted: S05 cancelled, F-GROUP, S09 on 01/12 00:30,
--           S11 on 31/10 23:30)
--   drop size 23403.33 / 15 = 1560.22
-- S04 = 66.66 HT, TVA 12.67, TTC 79.33; its two lines are 39.66 each: the 0.01 goes to P4.
--
-- SKU / BL: VAN-01 2+2+1+1+1 = 7; VAN-02 1+2+1+1 = 5; LIV-01 2+1 = 3; VAN-03 1;
--   NONE 2+1+1 = 4; total 20 / 15 = 1.33
--
-- Weight (kg), net of avoirs
--   VAN-01  11.25 + 10 + 12.5 (S03, estimated) + 4 + 5 - 1 - 0.5  = 41.25   1 unknown line
--   VAN-02  15 + 2.5 + 1 + 3 - 2.5 (R2, estimated)                = 19.00   1 unknown line
--   LIV-01  22.5 + 6                                              = 28.50
--   VAN-03  5                                                     =  5.00
--   NONE    6.25 + 2.5 + 0 - 1.25                                 =  7.50   1 unknown line
--   total   101.25 kg = 0.101250 t, 3 unknown lines, estimated
--
-- Clients actifs: VAN-01 K1 K4 K2 K5 = 4; VAN-02 K5 K3 K2 K1 = 4; LIV-01 2; VAN-03 1;
--   NONE 3; total K1..K5 = 5. Véhicules actifs: VAN-01 VAN-02 LIV-01 VAN-03 = 4.
--
-- Versements
--   VAN-01  PY1 1000 (recorded at the dépôt: found by the driver history); the cheque of
--           2000 bounced                                          = 1000.00
--   VAN-02  PY3 1500 + PY8 238                                    = 1738.00
--   LIV-01  3000 (livreur 1, 10/11) + 500 (livreur 2, 18/11)      = 3500.00
--   VAN-03  952 + PY14 1000                                       = 1952.00
--   NONE    PY4 700 (PY10 of 250 is cancelled)                    =  700.00
--   total   8890.00
-- Recouvrement: total 8890 / 23403.33 = 38.0; VAN-01 12.1; VAN-02 34.8; LIV-01 56.6;
--   VAN-03 205.0 (old debt); NONE 23.5
--
-- Bons de commande (taken by PRV-01): O1 5236 + O2 1428 + O4 595 = 7259.00, 3 (O3 is
--   cancelled). J-1 (29/11): O4, 1 and 595.00. Open: O4 (on LIV-01) = 1.
-- Livraison: ordered O1 34 + O2 12 + O3 5 = 51; delivered 20 + 10 + 12 + 0 = 42 = 82.4.
--   LIV-01 42 / 46 = 91.3; NONE (O3, cancelled before any truck) 0 / 5 = 0.0
--
-- Chargements (count, kg, cost, TTC level 1, fill)
--   VAN-01  2, 132.5 + 10 (estimated) = 142.5, 13400 + 1200 = 14600,
--           26576.63 + 2380 = 28956.63, 142.5 / 2000 = 7.1
--   VAN-02  1, 75, 9000, 17850, 75 / 500 = 15.0
--   LIV-01  1, 55, 6000, 11900, 55 / 2000 = 2.8
--   VAN-03  1, 25, 2400, 4760, none (no capacity)
--   total   5, 297.5 kg, 32000.00, 63466.63, 272.5 / 4500 = 6.1
--
-- Avaries: VAN-01 R1 (2 pieces, 238) + R3 (1, 119) = 3.000, 357.00; nowhere else.
-- Écart de caisse: VAN-01 -100; VAN-02 +50 recounted -30; total -130.00.
--
-- Visits (planned / planned visited / planned success / done / success)
--   VAN-01  5 Mondays x 3 = 15 / 4 / 1 / 5 / 2   -> 26.7, 6.7, 40.0
--   VAN-02  route born 10/11: 3 Wednesdays x 2 = 6 / 2 / 1 / 3 / 2 -> 33.3, 16.7, 66.7
--   PRV-01  0 planned / 3 done / 2 success       -> succès/visités 66.7
--   NONE    seller route, 4 Thursdays = 4 / 1 / 0 / 0 / 0
--   total   25 / 7 / 2 / 11 / 6                  -> 28.0, 8.0, 54.5
--   Non-achat: CLOSED 3 (VS2, VS5, VS13), HAS_STOCK 1 (VS4), NO_MONEY 1 (VS6; VS3 was
--   corrected), OTHER 1 (VS9) = 6
--
-- CA by dimension (each column adds to 23403.33)
--   product   P1 117 x 119 = 13923.00; P2 31 x 238 = 7378.00; P3 34 x 59.50 = 2023.00;
--             P4 79.33
--   brand     Alpha 15946.00; Beta 7378.00; NONE 79.33
--   family    Boissons 21301.00; Biscuits 2023.00; NONE 79.33
--   sub       Jus 13923.00; Sodas 7378.00; NONE 2102.33
--   client    K1 2935.33; K2 8568.00; K3 2261.00; K4 2618.00; K5 7140.00; K6 -119.00
--   segment   DET 10075.33; SUP 8568.00; OLD (archived) 2618.00; NONE 2142.00
--   sector    Nord 5553.33; Sud 15708.00; NONE 2142.00
--   client wilaya 28: 5434.33; 5: 15708.00; NONE 2261.00
--   type      MXT 14240.33; LIV 6188.00; PRV 0.00; NONE 2975.00 (activity: same split)
--   dépôt     CDD-MSI 13288.33; CDD-BAT 7378.00; MAIN 2737.00
--   truck wilaya 28: 13288.33; 5: 7140.00; NONE 2975.00
-- CA by day: 01: 714; 02: 2380; 03: 2499; 04: 3570; 06: 1428; 07: 595; 09: -238;
--   10: 8330; 11: 476; 15: 952; 18: 2618; 20: 79.33; 21: -238; 30: 238.
--
-- Targets of November: VAN-01 CA 8290.33 / 10000 = 82.9; poids 41.25 / 50 = 82.5;
--   BL 5 / 10 = 50.0; clients 4 / 5 = 80.0. VAN-02 CA 4998 / 4000 = 125.0.
--   LIV-01 BL 2 / 4 = 50.0.
--
-- Other ranges
--   OCT      S11 952 + S20 1190 + S21 238 = 2380.00, 3 BL; versements 400 + 800 = 1200.00.
--            CA change NOV vs OCT = +883.3 %. Client lost: K6 (1190.00 in October).
--   NOV2025  S22 714.00, 1 BL
--   LEAP     S23 119.00, 1 BL (2024-02-29)
--
-- ============================================================ HAND COMPUTATION, TENANT B
--   S01 58310 + S02 39270 + S03 15470 - R1 8330 = 104720.00, 3 BL; versements 12345.67;
--   weight 490 + 330 - 70 = 750 kg (1 unknown line); loads 9000 kg, cost 500000.00;
--   BC 1, 16660.00; avaries 8330.00; écart -999.00.

SET client_min_messages = warning;
DROP TABLE IF EXISTS t37_t, t37_r, t37_atom, t37_out, t37_visited;

CREATE TEMP TABLE t37_t AS
  (SELECT 'A' AS t, id FROM tenants WHERE name LIKE 'T37 Stats A %' ORDER BY "createdAt" DESC LIMIT 1)
  UNION ALL
  (SELECT 'B', id FROM tenants WHERE name LIKE 'T37 Stats B %' ORDER BY "createdAt" DESC LIMIT 1);

CREATE TEMP TABLE t37_r (r text, d1 date, d2 date);
INSERT INTO t37_r VALUES
  ('NOV', '2026-11-01', '2026-11-30'), ('OCT', '2026-10-01', '2026-10-31'),
  ('NOV2025', '2025-11-01', '2025-11-30'), ('LEAP', '2024-02-29', '2024-02-29');

-- One atom per contribution. gen = counts in the views without a product; prod = counts in
-- the views by product, brand or family; cli = has a client.
CREATE TEMP TABLE t37_atom (
  t text, day date, wh uuid, client uuid, product uuid, sale uuid,
  m text, v numeric, gen boolean, prod boolean, cli boolean
);

-- the Algiers day of an instant
CREATE OR REPLACE FUNCTION pg_temp.d(x timestamptz) RETURNS date
  LANGUAGE sql AS $$ SELECT (x AT TIME ZONE 'Africa/Algiers')::date $$;

-- counted sales: validated, and not a facture that groups BLs
CREATE TEMP VIEW t37_sale AS
  SELECT k.t, s.* FROM sales s JOIN t37_t k ON k.id = s."tenantId"
  WHERE s.status = 'VALIDATED'
    AND s.id NOT IN (SELECT "invoiceId" FROM sales WHERE "invoiceId" IS NOT NULL);

INSERT INTO t37_atom
  SELECT t, pg_temp.d("validatedAt"), "warehouseId", "clientId", NULL, id, m, v, TRUE, FALSE, TRUE
  FROM t37_sale CROSS JOIN LATERAL (VALUES ('ca', "totalTtc"), ('bl', 1)) x(m, v);

INSERT INTO t37_atom
  SELECT s.t, pg_temp.d(r."createdAt"), s."warehouseId", s."clientId", NULL, NULL, 'ca', -r."totalTtc",
         TRUE, FALSE, TRUE
  FROM sale_returns r JOIN t37_sale s ON s.id = r."saleId";

-- avaries
INSERT INTO t37_atom
  SELECT s.t, pg_temp.d(r."createdAt"), s."warehouseId", s."clientId", NULL, NULL, x.m, x.v,
         TRUE, FALSE, TRUE
  FROM sale_returns r JOIN t37_sale s ON s.id = r."saleId"
  CROSS JOIN LATERAL (VALUES
    ('damagedTtc', r."totalTtc"),
    ('damagedQty', (SELECT sum(l."qtyBase") FROM sale_return_lines l WHERE l."returnId" = r.id))
  ) x(m, v)
  WHERE r.disposition = 'DAMAGED';

-- CA per product: the line's TTC, the document's leftover centimes on its last line
WITH l AS (
  SELECT s.t, pg_temp.d(s."validatedAt") AS day, s."warehouseId" AS wh, s."clientId" AS client,
         s.id AS sale, l."productId" AS product, l.position, s."totalTtc" AS doc,
         CASE WHEN s."assujettiTva" THEN round(l."lineHt" * (1 + l."tvaRate" / 100), 2)
              ELSE l."lineHt" END AS ttc
  FROM sale_lines l JOIN t37_sale s ON s.id = l."saleId"
), x AS (
  SELECT *, doc - sum(ttc) OVER (PARTITION BY sale) AS rest,
         row_number() OVER (PARTITION BY sale ORDER BY position DESC) AS last
  FROM l
)
INSERT INTO t37_atom
  SELECT t, day, wh, client, product, sale, y.m, y.v, FALSE, TRUE, TRUE
  FROM x CROSS JOIN LATERAL (VALUES
    ('ca', ttc + CASE WHEN last = 1 THEN rest ELSE 0 END), ('bl', 1)) y(m, v);

WITH l AS (
  SELECT s.t, pg_temp.d(r."createdAt") AS day, s."warehouseId" AS wh, s."clientId" AS client,
         r.id AS doc_id, rl.id AS line_id, rl."productId" AS product, r."totalTtc" AS doc,
         CASE WHEN s."assujettiTva" THEN round(rl."lineHt" * (1 + rl."tvaRate" / 100), 2)
              ELSE rl."lineHt" END AS ttc
  FROM sale_return_lines rl JOIN sale_returns r ON r.id = rl."returnId"
  JOIN t37_sale s ON s.id = r."saleId"
), x AS (
  SELECT *, doc - sum(ttc) OVER (PARTITION BY doc_id) AS rest,
         row_number() OVER (PARTITION BY doc_id ORDER BY line_id::text DESC) AS last
  FROM l
)
INSERT INTO t37_atom
  SELECT t, day, wh, client, product, NULL, 'ca',
         -(ttc + CASE WHEN last = 1 THEN rest ELSE 0 END), FALSE, TRUE, TRUE
  FROM x;

-- distinct products per BL
INSERT INTO t37_atom
  SELECT DISTINCT s.t, pg_temp.d(s."validatedAt"), s."warehouseId", s."clientId", l."productId", s.id,
         'skuLines', 1, TRUE, TRUE, TRUE
  FROM sale_lines l JOIN t37_sale s ON s.id = l."saleId";

-- weights: frozen on the line, else today's product weight (estimated), else unknown
INSERT INTO t37_atom
  SELECT s.t, pg_temp.d(s."validatedAt"), s."warehouseId", s."clientId", l."productId", s.id, x.m, x.v,
         TRUE, TRUE, TRUE
  FROM sale_lines l JOIN t37_sale s ON s.id = l."saleId" JOIN products p ON p.id = l."productId"
  CROSS JOIN LATERAL (VALUES
    ('kg', coalesce(l."weightKg", round(l."qtyBase" * p."weightKg", 3), 0)),
    ('unk', (l."weightKg" IS NULL AND p."weightKg" IS NULL)::int),
    ('est', (l."weightKg" IS NULL AND p."weightKg" IS NOT NULL)::int)) x(m, v);

INSERT INTO t37_atom
  SELECT s.t, pg_temp.d(r."createdAt"), s."warehouseId", s."clientId", l."productId", NULL, x.m, x.v,
         TRUE, TRUE, TRUE
  FROM sale_return_lines l JOIN sale_returns r ON r.id = l."returnId"
  JOIN t37_sale s ON s.id = r."saleId" JOIN products p ON p.id = l."productId"
  CROSS JOIN LATERAL (VALUES
    ('kg', -coalesce(l."weightKg", round(l."qtyBase" * p."weightKg", 3), 0)),
    ('est', (l."weightKg" IS NULL AND p."weightKg" IS NOT NULL)::int)) x(m, v);

-- versements: own truck, else the truck the collector drove when recorded, else the dépôt
INSERT INTO t37_atom
  SELECT k.t, pg_temp.d(p."receivedAt"),
         CASE WHEN w.type = 'VEHICLE' THEN w.id ELSE coalesce((
           SELECT mine."vehicleId"
           FROM (SELECT a."vehicleId" FROM vehicle_assignments a
                 WHERE a."userId" = p."collectedBy" AND a."fromAt" <= p."createdAt"
                 ORDER BY a."fromAt" DESC LIMIT 1) mine
           WHERE p."collectedBy" = (
             SELECT b."userId" FROM vehicle_assignments b
             WHERE b."vehicleId" = mine."vehicleId" AND b."fromAt" <= p."createdAt"
             ORDER BY b."fromAt" DESC, b."createdAt" DESC LIMIT 1)
         ), w.id) END,
         p."clientId", NULL, NULL, 'versements', p.amount, TRUE, FALSE, TRUE
  FROM payments p JOIN t37_t k ON k.id = p."tenantId" JOIN warehouses w ON w.id = p."warehouseId"
  WHERE p.status = 'VALID';

-- bons de commande
INSERT INTO t37_atom
  SELECT k.t, pg_temp.d(o."confirmedAt"), coalesce(o."vehicleId", o."warehouseId"), o."clientId",
         NULL, NULL, x.m, x.v, TRUE, FALSE, TRUE
  FROM orders o JOIN t37_t k ON k.id = o."tenantId"
  CROSS JOIN LATERAL (VALUES ('bcCount', 1), ('bcTtc', o."totalTtc")) x(m, v)
  WHERE o.status IN ('CONFIRMED', 'DELIVERED');

INSERT INTO t37_atom
  SELECT k.t, pg_temp.d(o."confirmedAt"), coalesce(o."deliveryVehicleId", o."warehouseId"),
         o."clientId", NULL, NULL, 'openOrders', 1, TRUE, FALSE, TRUE
  FROM orders o JOIN t37_t k ON k.id = o."tenantId" WHERE o.status = 'CONFIRMED';

INSERT INTO t37_atom
  SELECT k.t, pg_temp.d(o."confirmedAt"), coalesce(o."deliveryVehicleId", o."warehouseId"),
         o."clientId", l."productId", NULL, x.m, x.v, TRUE, TRUE, TRUE
  FROM order_lines l JOIN orders o ON o.id = l."orderId" JOIN t37_t k ON k.id = o."tenantId"
  CROSS JOIN LATERAL (VALUES
    ('orderedQty', l."qtyBase"),
    ('deliveredQty', CASE WHEN o.status = 'DELIVERED'
        THEN round(least(coalesce(l."qtyDelivered", 0), l.qty) * l."factorToBase", 3) ELSE 0 END)
  ) x(m, v)
  WHERE o.status IN ('DELIVERED', 'CANCELLED');

-- chargements
INSERT INTO t37_atom
  SELECT k.t, pg_temp.d(tr."validatedAt"), tr."toWarehouseId", NULL, NULL, NULL, x.m, x.v,
         TRUE, FALSE, FALSE
  FROM stock_transfers tr JOIN t37_t k ON k.id = tr."tenantId"
  JOIN warehouses w ON w.id = tr."toWarehouseId"
  CROSS JOIN LATERAL (
    SELECT sum(coalesce(l."weightKg", round(l."qtyBase" * p."weightKg", 3), 0)) AS kg,
           sum((l."weightKg" IS NULL AND p."weightKg" IS NOT NULL)::int) AS est,
           round(sum(l."qtyBase" * (
             SELECT mv."unitCost" FROM stock_movements mv
             WHERE mv."refId" = tr.id AND mv."productId" = l."productId" AND mv.type = 'TRANSFER_IN'
             LIMIT 1)), 2) AS cost,
           sum(round(l."qtyBase" * (
             SELECT pp."priceHt" / pu."factorToBase" FROM product_prices pp
             JOIN product_units pu ON pu.id = pp."productUnitId" AND pu."deletedAt" IS NULL
             JOIN price_levels pl ON pl.id = pp."priceLevelId"
             WHERE pp."productId" = l."productId"
             ORDER BY pl.position, (pu."unitId" = p."baseUnitId") DESC LIMIT 1
           ) * (1 + p."tvaRate" / 100), 2)) AS ttc
    FROM stock_transfer_lines l JOIN products p ON p.id = l."productId"
    WHERE l."transferId" = tr.id) a
  CROSS JOIN LATERAL (VALUES
    ('loadCount', 1), ('loadKg', a.kg), ('loadCost', a.cost), ('loadTtc', a.ttc),
    ('loadEst', a.est),
    ('loadKgCap', CASE WHEN w."capacityKg" IS NOT NULL THEN a.kg ELSE 0 END),
    ('loadCapKg', coalesce(w."capacityKg", 0))) x(m, v)
  WHERE tr.type = 'LOAD' AND tr.status = 'VALIDATED';

-- clôtures: the écart, replaced by the latest correction
INSERT INTO t37_atom
  SELECT k.t, s.date, s."warehouseId", NULL, NULL, NULL, x.m, x.v, TRUE, FALSE, FALSE
  FROM seller_sessions s JOIN t37_t k ON k.id = s."tenantId"
  LEFT JOIN LATERAL (
    SELECT c.ecart, c."handedCash" FROM seller_sessions c
    WHERE c."adjustsSessionId" = s.id AND c.ecart IS NOT NULL
    ORDER BY c."createdAt" DESC LIMIT 1) c ON TRUE
  CROSS JOIN LATERAL (VALUES
    ('cashEcart', coalesce(c.ecart, s.ecart, 0)),
    ('cashExpected', coalesce(s."expectedCash", 0)),
    ('cashHanded', coalesce(c."handedCash", s."handedCash", 0))) x(m, v)
  WHERE s.status = 'CLOSED' AND s."adjustsSessionId" IS NULL;

-- visits: one per (truck, client, day), corrected ones left out
CREATE TEMP TABLE t37_visited AS
  SELECT k.t, v."vehicleId" AS wh, v."clientId" AS client, pg_temp.d(v."startedAt") AS day,
         bool_or(v.outcome IN ('SALE', 'ORDER')) AS success
  FROM visits v JOIN t37_t k ON k.id = v."tenantId"
  WHERE v.id NOT IN (SELECT "correctsVisitId" FROM visits WHERE "correctsVisitId" IS NOT NULL)
  GROUP BY 1, 2, 3, 4;

INSERT INTO t37_atom
  SELECT t, day, wh, client, NULL, NULL, x.m, x.v, TRUE, FALSE, TRUE
  FROM t37_visited
  CROSS JOIN LATERAL (VALUES ('visitsDone', 1), ('visitsSuccess', success::int)) x(m, v);

INSERT INTO t37_atom
  SELECT k.t, pg_temp.d(v."startedAt"), v."vehicleId", v."clientId", NULL, NULL, 'visitsNoSale', 1,
         TRUE, FALSE, TRUE
  FROM visits v JOIN t37_t k ON k.id = v."tenantId"
  WHERE v.outcome = 'NO_SALE'
    AND v.id NOT IN (SELECT "correctsVisitId" FROM visits WHERE "correctsVisitId" IS NOT NULL);

-- planned stops (no day override and no archived client in this seed)
WITH days AS (
  SELECT DISTINCT g::date AS day
  FROM t37_r, generate_series(d1, d2, interval '1 day') g
), stop AS (
  SELECT k.t, d.day, r."vehicleId" AS wh, r."sellerId" AS seller, s."clientId" AS client
  FROM days d
  JOIN routes r ON extract(dow FROM d.day)::int = ANY (r.weekdays) AND r.active
    AND pg_temp.d(r."createdAt") <= d.day
  JOIN t37_t k ON k.id = r."tenantId"
  JOIN route_stops s ON s."routeId" = r.id AND pg_temp.d(s."createdAt") <= d.day
), truck AS (
  SELECT DISTINCT t, day, wh, client FROM stop WHERE wh IS NOT NULL
), seller AS (
  SELECT DISTINCT t, day, seller, client FROM stop WHERE wh IS NULL AND seller IS NOT NULL
), all_stops AS (
  SELECT p.t, p.day, p.wh, p.client, v.client IS NOT NULL AS visited,
         coalesce(v.success, FALSE) AS success
  FROM truck p LEFT JOIN t37_visited v
    ON v.t = p.t AND v.wh = p.wh AND v.client = p.client AND v.day = p.day
  UNION ALL
  SELECT p.t, p.day, NULL, p.client, x.n > 0, coalesce(x.success, FALSE)
  FROM seller p CROSS JOIN LATERAL (
    SELECT count(*) AS n, bool_or(v.outcome IN ('SALE', 'ORDER')) AS success
    FROM visits v
    WHERE v."sellerId" = p.seller AND v."clientId" = p.client AND pg_temp.d(v."startedAt") = p.day
      AND v.id NOT IN (SELECT "correctsVisitId" FROM visits WHERE "correctsVisitId" IS NOT NULL)
  ) x
)
INSERT INTO t37_atom
  SELECT t, day, wh, client, NULL, NULL, x.m, x.v, TRUE, FALSE, TRUE
  FROM all_stops
  CROSS JOIN LATERAL (VALUES
    ('visitsPlanned', 1), ('plannedVisited', visited::int), ('plannedSuccess', success::int)) x(m, v);

-- ---------------------------------------------------------------- keys of each atom
CREATE TEMP VIEW t37_keyed AS
  SELECT a.*, r.r, k.view, k.key,
         CASE WHEN w.type = 'VEHICLE' THEN w.id END AS truck
  FROM t37_atom a
  JOIN t37_r r ON a.day BETWEEN r.d1 AND r.d2
  JOIN t37_t tn ON tn.t = a.t
  LEFT JOIN warehouses w ON w.id = a.wh
  LEFT JOIN warehouses depot ON depot.id = coalesce(
    CASE WHEN w.type = 'VEHICLE' THEN w."parentWarehouseId" ELSE w.id END,
    (SELECT m.id FROM warehouses m WHERE m."tenantId" = tn.id AND m.type = 'MAIN'))
  LEFT JOIN vehicle_types vt ON vt.id = w."vehicleTypeId" AND w.type = 'VEHICLE'
  LEFT JOIN clients c ON c.id = a.client
  LEFT JOIN client_segments sg ON sg.id = c."segmentId"
  LEFT JOIN sectors se ON se.id = c."sectorId"
  LEFT JOIN products p ON p.id = a.product
  LEFT JOIN brands b ON b.id = p."brandId"
  LEFT JOIN categories cat ON cat.id = p."categoryId"
  LEFT JOIN categories fam ON fam.id = coalesce(cat."parentId", cat.id)
  CROSS JOIN LATERAL (
    SELECT CASE WHEN w.type = 'VEHICLE' THEN w.code ELSE 'NONE' END AS code
  ) tr
  CROSS JOIN LATERAL (VALUES
    ('overview', 'total', a.gen),
    ('by-vehicle', tr.code, a.gen),
    ('dim:vehicleType', coalesce(vt.code, 'NONE'), a.gen),
    ('dim:activity', coalesce(vt.activity::text, 'NONE'), a.gen),
    ('dim:depot', CASE WHEN depot.type = 'MAIN' THEN 'MAIN' ELSE depot.code END, a.gen),
    ('dim:vehicleWilaya',
      coalesce(CASE WHEN w.type = 'VEHICLE' THEN w."wilayaCode"::text END, 'NONE'), a.gen),
    ('dim:clientWilaya', coalesce(c."wilayaCode"::text, 'NONE'), a.gen AND a.cli),
    ('dim:clientCommune', coalesce(c."communeCode"::text, 'NONE'), a.gen AND a.cli),
    ('dim:segment', coalesce(sg.code, 'NONE'), a.gen AND a.cli),
    ('dim:sector', coalesce(se.name, 'NONE'), a.gen AND a.cli),
    ('dim:client', replace(c.code, 'T37-', ''), a.gen AND a.cli),
    ('dim:product', p.reference, a.prod),
    ('dim:brand', coalesce(b.name, 'NONE'), a.prod),
    ('dim:category', coalesce(fam.name, 'NONE'), a.prod),
    ('dim:subCategory',
      coalesce(CASE WHEN cat."parentId" IS NOT NULL THEN cat.name END, 'NONE'), a.prod),
    ('timeline:day', a.day::text, a.gen),
    ('timeline:week', (a.day - extract(dow FROM a.day)::int)::text, a.gen),
    ('timeline:month', date_trunc('month', a.day)::date::text, a.gen),
    ('vehicle-day', tr.code || '|' || a.day, a.gen)
  ) k(view, key, applies)
  WHERE k.applies;

CREATE TEMP TABLE t37_out (tenant text, range text, view text, key text, measure text, value text);

WITH g AS (
  SELECT t, r, view, key,
    coalesce(sum(v) FILTER (WHERE m = 'ca'), 0) AS ca,
    count(DISTINCT sale) FILTER (WHERE m = 'bl') AS bl,
    count(DISTINCT client) FILTER (WHERE m = 'bl') AS clients,
    count(DISTINCT truck) FILTER (WHERE m = 'bl') AS trucks,
    coalesce(sum(v) FILTER (WHERE m = 'skuLines'), 0) AS sku,
    coalesce(sum(v) FILTER (WHERE m = 'kg'), 0) AS kg,
    coalesce(sum(v) FILTER (WHERE m = 'unk'), 0) AS unk,
    coalesce(sum(v) FILTER (WHERE m = 'est'), 0) > 0 AS est,
    coalesce(sum(v) FILTER (WHERE m = 'versements'), 0) AS pay,
    coalesce(sum(v) FILTER (WHERE m = 'bcCount'), 0) AS bcn,
    coalesce(sum(v) FILTER (WHERE m = 'bcTtc'), 0) AS bct,
    coalesce(sum(v) FILTER (WHERE m = 'openOrders'), 0) AS opn,
    coalesce(sum(v) FILTER (WHERE m = 'orderedQty'), 0) AS ordq,
    coalesce(sum(v) FILTER (WHERE m = 'deliveredQty'), 0) AS delq,
    coalesce(sum(v) FILTER (WHERE m = 'loadCount'), 0) AS ln,
    coalesce(sum(v) FILTER (WHERE m = 'loadCost'), 0) AS lcost,
    coalesce(sum(v) FILTER (WHERE m = 'loadTtc'), 0) AS lttc,
    coalesce(sum(v) FILTER (WHERE m = 'loadKg'), 0) AS lkg,
    coalesce(sum(v) FILTER (WHERE m = 'loadEst'), 0) > 0 AS lest,
    coalesce(sum(v) FILTER (WHERE m = 'loadKgCap'), 0) AS lkgc,
    coalesce(sum(v) FILTER (WHERE m = 'loadCapKg'), 0) AS lcap,
    coalesce(sum(v) FILTER (WHERE m = 'damagedQty'), 0) AS dq,
    coalesce(sum(v) FILTER (WHERE m = 'damagedTtc'), 0) AS dt,
    coalesce(sum(v) FILTER (WHERE m = 'cashEcart'), 0) AS ecart,
    coalesce(sum(v) FILTER (WHERE m = 'cashExpected'), 0) AS expected,
    coalesce(sum(v) FILTER (WHERE m = 'cashHanded'), 0) AS handed,
    coalesce(sum(v) FILTER (WHERE m = 'visitsPlanned'), 0) AS vp,
    coalesce(sum(v) FILTER (WHERE m = 'plannedVisited'), 0) AS vpv,
    coalesce(sum(v) FILTER (WHERE m = 'plannedSuccess'), 0) AS vps,
    coalesce(sum(v) FILTER (WHERE m = 'visitsDone'), 0) AS vd,
    coalesce(sum(v) FILTER (WHERE m = 'visitsSuccess'), 0) AS vs,
    coalesce(sum(v) FILTER (WHERE m = 'visitsNoSale'), 0) AS vn
  FROM t37_keyed GROUP BY 1, 2, 3, 4
)
INSERT INTO t37_out
SELECT t, r, view, key, x.measure, x.value
FROM g
CROSS JOIN LATERAL (SELECT
    view IN ('dim:product', 'dim:brand', 'dim:category', 'dim:subCategory') AS byp,
    view IN ('dim:clientWilaya', 'dim:clientCommune', 'dim:segment', 'dim:sector', 'dim:client') AS byc
  ) f
CROSS JOIN LATERAL (VALUES
  -- measure, value, shown on product views, shown on client views
  ('caTtc', round(ca, 2)::text, TRUE, TRUE),
  ('nbBl', bl::text, TRUE, TRUE),
  ('dropSize', round(ca / nullif(bl, 0), 2)::text, TRUE, TRUE),
  ('skuLines', round(sku, 0)::text, TRUE, TRUE),
  ('skuPerBl', round(sku / nullif(bl, 0), 2)::text, TRUE, TRUE),
  ('weightT', round(kg / 1000, 6)::text, TRUE, TRUE),
  ('weightT.estimated', est::text, TRUE, TRUE),
  ('weightUnknownLines', round(unk, 0)::text, TRUE, TRUE),
  ('activeClients', clients::text, TRUE, TRUE),
  ('activeVehicles', trucks::text, TRUE, TRUE),
  ('orderedQty', round(ordq, 3)::text, TRUE, TRUE),
  ('deliveredQty', round(delq, 3)::text, TRUE, TRUE),
  ('deliveryRate', round(100 * delq / nullif(ordq, 0), 1)::text, TRUE, TRUE),
  ('versements', round(pay, 2)::text, FALSE, TRUE),
  -- a rate on a base of 0 or less is empty (a client with only an avoir has a negative CA)
  ('recouvrement', CASE WHEN ca > 0 THEN round(100 * pay / ca, 1)::text END, FALSE, TRUE),
  ('bcCount', round(bcn, 0)::text, FALSE, TRUE),
  ('bcTtc', round(bct, 2)::text, FALSE, TRUE),
  ('openOrders', round(opn, 0)::text, FALSE, TRUE),
  ('damagedQty', round(dq, 3)::text, FALSE, TRUE),
  ('damagedTtc', round(dt, 2)::text, FALSE, TRUE),
  ('visitsPlanned', round(vp, 0)::text, FALSE, TRUE),
  ('plannedVisited', round(vpv, 0)::text, FALSE, TRUE),
  ('plannedSuccess', round(vps, 0)::text, FALSE, TRUE),
  ('visitsDone', round(vd, 0)::text, FALSE, TRUE),
  ('visitsSuccess', round(vs, 0)::text, FALSE, TRUE),
  ('visitsNoSale', round(vn, 0)::text, FALSE, TRUE),
  ('visitRate', round(100 * vpv / nullif(vp, 0), 1)::text, FALSE, TRUE),
  ('successPlannedRate', round(100 * vps / nullif(vp, 0), 1)::text, FALSE, TRUE),
  ('successRate', round(100 * vs / nullif(vd, 0), 1)::text, FALSE, TRUE),
  ('loadCount', round(ln, 0)::text, FALSE, FALSE),
  ('loadValueCost', round(lcost, 2)::text, FALSE, FALSE),
  ('loadValueTtc', round(lttc, 2)::text, FALSE, FALSE),
  ('loadWeightT', round(lkg / 1000, 6)::text, FALSE, FALSE),
  ('loadWeightT.estimated', lest::text, FALSE, FALSE),
  ('loadWeightCapT', round(lkgc / 1000, 6)::text, FALSE, FALSE),
  ('loadCapacityT', round(lcap / 1000, 6)::text, FALSE, FALSE),
  ('fillRate', round(100 * lkgc / nullif(lcap, 0), 1)::text, FALSE, FALSE),
  ('cashEcart', round(ecart, 2)::text, FALSE, FALSE)
) x(measure, value, onp, onc)
WHERE (NOT f.byp OR x.onp) AND (NOT f.byc OR x.onc)
UNION ALL
SELECT t, r, view, key, y.measure, y.value FROM g
CROSS JOIN LATERAL (VALUES
  ('cashExpected', round(expected, 2)::text), ('cashHanded', round(handed, 2)::text)) y(measure, value)
WHERE view = 'vehicle-day' AND expected <> 0;

-- dispersion: CA and BL per truck and day
INSERT INTO t37_out
  SELECT tenant, range, 'dispersion', key, measure, value FROM t37_out
  WHERE view = 'vehicle-day' AND measure IN ('caTtc', 'nbBl') AND range = 'NOV';

-- visits view: the same figures per truck and in total, and the reasons
INSERT INTO t37_out
  SELECT tenant, range, 'visits', key, measure, value FROM t37_out
  WHERE view IN ('overview', 'by-vehicle') AND range = 'NOV'
    AND measure IN ('visitsPlanned', 'plannedVisited', 'plannedSuccess', 'visitsDone',
      'visitsSuccess', 'visitsNoSale', 'visitRate', 'successPlannedRate', 'successRate');

INSERT INTO t37_out
  SELECT k.t, r.r, 'noSaleReason', v.reason::text, 'visitsNoSale', count(*)::text
  FROM visits v JOIN t37_t k ON k.id = v."tenantId"
  JOIN t37_r r ON pg_temp.d(v."startedAt") BETWEEN r.d1 AND r.d2
  WHERE v.outcome = 'NO_SALE'
    AND v.id NOT IN (SELECT "correctsVisitId" FROM visits WHERE "correctsVisitId" IS NOT NULL)
  GROUP BY 1, 2, 4;

-- "BC J-1": the day before the end of the period
INSERT INTO t37_out
  SELECT k.t, r.r, 'overview', 'total', x.measure, x.value
  FROM t37_t k CROSS JOIN t37_r r
  CROSS JOIN LATERAL (
    SELECT count(*) AS n, coalesce(sum(o."totalTtc"), 0) AS ttc FROM orders o
    WHERE o."tenantId" = k.id AND o.status IN ('CONFIRMED', 'DELIVERED')
      AND pg_temp.d(o."confirmedAt") = r.d2 - 1) o
  CROSS JOIN LATERAL (VALUES
    ('bcPreviousDay.count', o.n::text), ('bcPreviousDay.ttc', round(o.ttc, 2)::text)) x(measure, value);

-- compare=previous and lastYear of November, per tile
INSERT INTO t37_out
  SELECT n.tenant, 'NOV', 'compare:' || c.name, 'total', n.measure || '.previous', o.value
  FROM t37_out n
  CROSS JOIN (VALUES ('previous', 'OCT'), ('lastYear', 'NOV2025')) c(name, range)
  JOIN t37_out o ON o.tenant = n.tenant AND o.range = c.range AND o.view = 'overview'
    AND o.measure = n.measure
  WHERE n.range = 'NOV' AND n.view = 'overview'
    AND n.measure IN ('caTtc', 'nbBl', 'dropSize', 'weightT', 'activeClients', 'versements');

-- réalisation vs objectif
INSERT INTO t37_out
  SELECT k.t, 'NOV', 'targets', w.code || '|' || vt.metric, x.measure, x.value
  FROM vehicle_targets vt JOIN t37_t k ON k.id = vt."tenantId"
  JOIN warehouses w ON w.id = vt."vehicleId"
  CROSS JOIN LATERAL (
    SELECT value::numeric * CASE WHEN vt.metric = 'POIDS_KG' THEN 1000 ELSE 1 END AS figure
    FROM t37_out o
    WHERE o.tenant = k.t AND o.range = 'NOV' AND o.view = 'by-vehicle' AND o.key = w.code
      AND o.measure = CASE vt.metric::text WHEN 'CA_TTC' THEN 'caTtc' WHEN 'POIDS_KG' THEN 'weightT'
        WHEN 'NB_BL' THEN 'nbBl' ELSE 'activeClients' END) f
  CROSS JOIN LATERAL (VALUES
    ('target', vt."targetValue"::text),
    ('achieved', f.figure::text),
    ('percent', round(100 * f.figure / vt."targetValue", 1)::text)) x(measure, value)
  WHERE vt."periodStart" = '2026-11-01';

-- clients lost: bought in October, not in November
INSERT INTO t37_out
  SELECT o.tenant, 'NOV', 'lost-clients', o.key, 'previousCaTtc', o.value
  FROM t37_out o
  WHERE o.range = 'OCT' AND o.view = 'dim:client' AND o.measure = 'caTtc'
    AND EXISTS (SELECT 1 FROM t37_out b WHERE b.tenant = o.tenant AND b.range = 'OCT'
      AND b.view = 'dim:client' AND b.key = o.key AND b.measure = 'nbBl' AND b.value <> '0')
    AND NOT EXISTS (SELECT 1 FROM t37_out n WHERE n.tenant = o.tenant AND n.range = 'NOV'
      AND n.view = 'dim:client' AND n.key = o.key AND n.measure = 'nbBl' AND n.value <> '0');

SELECT tenant, range, view, key, measure, value FROM t37_out
ORDER BY tenant, range, view, key, measure;
