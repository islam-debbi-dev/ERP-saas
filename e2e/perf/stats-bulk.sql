-- Test 37 part C: bulk activity for one tenant. Run by stats-bulk.ts through psql, as the
-- owner role `erp` (a superuser here: RLS does not apply to it).
--   -v step=setup  -v tenant=<uuid> -v stops=25 -v communes='28:2801;28:2802;...'
--   -v step=month  -v tenant=<uuid> -v month=2026-11-01 -v perday=16 -v stops=25 -v seed=0.5
--   -v step=finish
-- Only INSERTs on business tables (no UPDATE, so no dead rows). The append-only triggers
-- block UPDATE and DELETE, not INSERT. The one exception is in `setup`: the dates of the
-- rows the API has just created (users, trucks, posts, driver history) are moved before the
-- activity year, with the two append-only triggers disabled for that statement only.
-- Left out on purpose, because no statistics query reads them: client and cash ledgers, and
-- stock movements other than the TRANSFER_IN of the chargements.
\set ON_ERROR_STOP on
\set QUIET on

SELECT :'step' = 'setup' AS is_setup, :'step' = 'month' AS is_month,
       :'step' = 'finish' AS is_finish \gset

\if :is_setup
BEGIN;
CREATE SCHEMA IF NOT EXISTS perf;
CREATE TABLE IF NOT EXISTS perf.truck (
  tenant uuid, k int, truck uuid, seller uuid, sup uuid, area uuid, szone uuid, azone uuid,
  depot uuid, wilaya int, PRIMARY KEY (tenant, k));
CREATE TABLE IF NOT EXISTS perf.product (
  tenant uuid, n int, product uuid, unit uuid, carton uuid, price numeric, tva numeric,
  weight numeric, name text, PRIMARY KEY (tenant, n));
CREATE TABLE IF NOT EXISTS perf.route (
  tenant uuid, k int, dow int, route uuid, PRIMARY KEY (tenant, k, dow));
CREATE TABLE IF NOT EXISTS perf.commune (w int, code int, i int);
TRUNCATE perf.commune;
INSERT INTO perf.commune
SELECT split_part(x, ':', 1)::int, split_part(x, ':', 2)::int,
       row_number() OVER (PARTITION BY split_part(x, ':', 1) ORDER BY split_part(x, ':', 2)::int)
FROM unnest(string_to_array(:'communes', ';')) x;
CREATE TABLE IF NOT EXISTS perf.stop (
  tenant uuid, k int, dow int, pos int, client uuid, PRIMARY KEY (tenant, k, dow, pos));

UPDATE users SET "createdAt" = '2025-10-01' WHERE "tenantId" = :'tenant';
UPDATE warehouses SET "createdAt" = '2025-10-01' WHERE "tenantId" = :'tenant';
UPDATE field_zones SET "createdAt" = '2025-10-01' WHERE "tenantId" = :'tenant';
ALTER TABLE vehicle_assignments DISABLE TRIGGER USER;
UPDATE vehicle_assignments SET "fromAt" = '2025-10-01', "createdAt" = '2025-10-01'
WHERE "tenantId" = :'tenant';
ALTER TABLE vehicle_assignments ENABLE TRIGGER USER;
ALTER TABLE zone_responsible_assignments DISABLE TRIGGER USER;
UPDATE zone_responsible_assignments SET "fromAt" = '2025-10-01', "createdAt" = '2025-10-01'
WHERE "tenantId" = :'tenant';
ALTER TABLE zone_responsible_assignments ENABLE TRIGGER USER;
ALTER TABLE seller_zone_assignments DISABLE TRIGGER USER;
UPDATE seller_zone_assignments SET "validFrom" = '2025-10-01', "createdAt" = '2025-10-01'
WHERE "tenantId" = :'tenant';
ALTER TABLE seller_zone_assignments ENABLE TRIGGER USER;

INSERT INTO perf.truck
SELECT w."tenantId", row_number() OVER (ORDER BY w.code), w.id, w."assignedUserId",
       s.id, a.id, cz.id, az.id, w."parentWarehouseId", w."wilayaCode"
FROM warehouses w
JOIN users d ON d.id = w."assignedUserId"
JOIN users s ON s.id = d."managerId"
JOIN users a ON a.id = s."managerId"
JOIN field_zones cz ON cz."responsibleUserId" = s.id AND cz.kind = 'CITY'
JOIN field_zones az ON az.id = cz."parentZoneId"
WHERE w."tenantId" = :'tenant' AND w.type = 'VEHICLE';

UPDATE products p SET "statsUnitId" = pu.id FROM product_units pu
JOIN units u ON u.id = pu."unitId"
WHERE pu."productId" = p.id AND u.code = 'CARTON' AND p."tenantId" = :'tenant';

INSERT INTO perf.product
SELECT p."tenantId", row_number() OVER (ORDER BY p.reference), p.id, p."baseUnitId", p."statsUnitId",
       pr."priceHt", p."tvaRate", p."weightKg", p.designation
FROM products p
JOIN LATERAL (
  SELECT pp."priceHt" FROM product_prices pp
  JOIN product_units pu ON pu.id = pp."productUnitId" AND pu."unitId" = p."baseUnitId"
  WHERE pp."productId" = p.id ORDER BY pp."priceHt" DESC LIMIT 1) pr ON TRUE
WHERE p."tenantId" = :'tenant';

-- One route per truck and working weekday (Friday off), `stops` clients each.
INSERT INTO perf.route
SELECT t.tenant, t.k, d.dow, gen_random_uuid()
FROM perf.truck t CROSS JOIN unnest(ARRAY[0,1,2,3,4,6]) d(dow)
WHERE t.tenant = :'tenant';
INSERT INTO perf.stop
SELECT r.tenant, r.k, r.dow, p, gen_random_uuid()
FROM perf.route r CROSS JOIN generate_series(1, :stops) p
WHERE r.tenant = :'tenant';

WITH seg AS (
  SELECT array_agg(id ORDER BY code) AS ids FROM client_segments WHERE "tenantId" = :'tenant'),
sec AS (
  SELECT array_agg(id ORDER BY name) AS ids FROM sectors WHERE "tenantId" = :'tenant'),
c AS (
  SELECT s.*, t.wilaya, t.seller, row_number() OVER (ORDER BY s.k, s.dow, s.pos) AS n
  FROM perf.stop s JOIN perf.truck t ON t.tenant = s.tenant AND t.k = s.k
  WHERE s.tenant = :'tenant')
INSERT INTO clients (id, "tenantId", code, name, "wilayaCode", "communeCode", "segmentId",
  "sectorId", "assignedSellerId", "createdAt", "updatedAt")
SELECT c.client, c.tenant, 'BC' || lpad(c.n::text, 6, '0'), 'Client bulk ' || c.n, c.wilaya,
       (SELECT m.code FROM perf.commune m WHERE m.w = c.wilaya AND m.i = 1 + c.n % 10),
       CASE WHEN c.n % 10 = 0 THEN NULL ELSE seg.ids[1 + c.n % array_length(seg.ids, 1)] END,
       sec.ids[1 + c.n % array_length(sec.ids, 1)], c.seller, '2025-10-01', '2025-10-01'
FROM c, seg, sec;

WITH seg AS (
  SELECT array_agg(id ORDER BY code) AS ids FROM client_segments WHERE "tenantId" = :'tenant')
INSERT INTO routes (id, "tenantId", name, "sellerId", "vehicleId", weekdays, "segmentId",
  "createdAt", "updatedAt")
SELECT r.route, r.tenant, 'Tournee ' || r.k || '-' || r.dow, t.seller, t.truck,
       ARRAY[r.dow]::smallint[],
       CASE WHEN r.k % 2 = 0 THEN seg.ids[1 + r.dow % array_length(seg.ids, 1)] END,
       '2025-10-01', '2025-10-01'
FROM perf.route r JOIN perf.truck t ON t.tenant = r.tenant AND t.k = r.k, seg
WHERE r.tenant = :'tenant';
INSERT INTO route_stops (id, "tenantId", "routeId", "clientId", position, "createdAt")
SELECT gen_random_uuid(), s.tenant, r.route, s.client, s.pos, '2025-10-01'
FROM perf.stop s JOIN perf.route r ON r.tenant = s.tenant AND r.k = s.k AND r.dow = s.dow
WHERE s.tenant = :'tenant';

-- Monthly targets: the 37 truck targets, and the company / truck / post grid of 40f and 41a.
INSERT INTO vehicle_targets (id, "tenantId", "vehicleId", "periodStart", metric, "targetValue",
  "createdAt", "updatedAt")
SELECT gen_random_uuid(), t.tenant, t.truck, m::date, x.metric::"VehicleTargetMetric", x.v,
       now(), now()
FROM perf.truck t
CROSS JOIN generate_series('2025-12-01'::date, '2026-11-01', interval '1 month') m
CROSS JOIN (VALUES ('CA_TTC', 5000000), ('POIDS_KG', 20000), ('NB_BL', 400),
                   ('CLIENTS_ACTIFS', 140)) x(metric, v)
WHERE t.tenant = :'tenant';
INSERT INTO sales_targets (id, "tenantId", "periodStart", "vehicleId", "zoneId", metric,
  "targetValue", "createdAt", "updatedAt")
SELECT gen_random_uuid(), :'tenant', m::date, x.vehicle, x.zone, y.metric, y.v, now(), now()
FROM generate_series('2025-12-01'::date, '2026-11-01', interval '1 month') m
CROSS JOIN (
  SELECT NULL::uuid AS vehicle, NULL::uuid AS zone
  UNION ALL SELECT truck, NULL FROM perf.truck WHERE tenant = :'tenant'
  UNION ALL SELECT NULL, id FROM field_zones WHERE "tenantId" = :'tenant') x
CROSS JOIN (VALUES ('CAISSES', 3000), ('CA_TTC', 5000000), ('NB_BL', 400)) y(metric, v);
COMMIT;
SELECT 'trucks ' || count(*) FROM perf.truck WHERE tenant = :'tenant';
\endif

\if :is_month
BEGIN;
-- Phase 45 F1: a line cannot be inserted under a validated sale. This bulk load inserts the
-- validated BL first, then its lines, so the lines lock is off for this transaction only and on
-- again before COMMIT (throwaway erp_test37* database, owner role; the app role cannot do this).
ALTER TABLE sale_lines DISABLE TRIGGER sale_lines_fiscal_lock;
SET LOCAL synchronous_commit = off;
SELECT setseed(:seed) \g /dev/null

-- The BL of the month: `perday` per truck and working day, 08:00 to 17:00 in Algiers.
CREATE TEMP TABLE t_s ON COMMIT DROP AS
SELECT row_number() OVER (ORDER BY d.day, t.k, j) AS n, d.day, t.k, j, t.truck, t.seller, t.sup,
       t.area, t.szone, t.azone, t.depot, r.route, s.client, gen_random_uuid() AS id,
       ((d.day + time '08:00' + (j * interval '30 minutes') + random() * interval '25 minutes')
         AT TIME ZONE 'Africa/Algiers') AS at,
       1 + floor(random() * 9)::int AS nlines, floor(random() * 997)::int AS p0,
       random() AS r_fact, random() AS r_ret, random() AS r_pay, random() AS r_ord,
       random() AS r_x
FROM (SELECT g::date AS day
      FROM generate_series(:'month'::date, :'month'::date + interval '1 month' - interval '1 day',
                           interval '1 day') g
      WHERE EXTRACT(DOW FROM g) <> 5) d
CROSS JOIN perf.truck t
CROSS JOIN generate_series(1, :perday) j
JOIN perf.route r ON r.tenant = t.tenant AND r.k = t.k AND r.dow = EXTRACT(DOW FROM d.day)::int
JOIN perf.stop s ON s.tenant = r.tenant AND s.k = r.k AND s.dow = r.dow AND s.pos = j
WHERE t.tenant = :'tenant';

CREATE TEMP TABLE t_l ON COMMIT DROP AS
SELECT s.id AS sale, l AS position, gen_random_uuid() AS id, p.product, p.unit, p.name,
       q.qty, p.price, p.tva, round(q.qty * p.price, 2) AS ht,
       round(q.qty * p.weight, 3) AS kg, round(q.qty / 12.0, 3) AS cs, s.at
FROM t_s s
CROSS JOIN LATERAL generate_series(1, s.nlines) l
JOIN perf.product p ON p.tenant = :'tenant'
  AND p.n = 1 + ((s.p0 + l * 17) % (SELECT count(*) FROM perf.product WHERE tenant = :'tenant'))
CROSS JOIN LATERAL (SELECT (1 + ((s.p0 + l * 31 + s.j) % 24))::numeric AS qty) q;
CREATE INDEX ON t_l (sale);
ANALYZE t_s;
ANALYZE t_l;

CREATE TEMP TABLE t_tot ON COMMIT DROP AS
SELECT sale, sum(ht) AS ht, round(sum(ht * tva / 100), 2) AS tva FROM t_l GROUP BY sale;
CREATE INDEX ON t_tot (sale);
ANALYZE t_tot;

INSERT INTO sales (id, "tenantId", type, number, status, "clientId", "clientSnapshot",
  "documentDate", "totalHt", "totalTva", "totalTtc", "createdBy", "sellerId", "supervisorId",
  "areaManagerId", "routeId", "teamFrozenAt", "supervisorZoneId", "areaZoneId", "warehouseId",
  "validatedBy", "validatedAt", "createdAt", "updatedAt")
SELECT s.id, :'tenant', (CASE WHEN s.r_fact < 0.05 THEN 'FACTURE' ELSE 'BL' END)::"SaleType",
       'BLK-' || to_char(s.day, 'YYMM') || '-' || lpad(s.n::text, 6, '0'), 'VALIDATED', s.client,
       jsonb_build_object('name', 'Client bulk', 'code', 'BC'), s.day, x.ht, x.tva, x.ht + x.tva,
       s.seller, s.seller, s.sup, s.area, s.route, s.at, s.szone, s.azone, s.truck, s.seller,
       s.at, s.at, s.at
FROM t_s s JOIN t_tot x ON x.sale = s.id
ORDER BY s.at;

INSERT INTO sale_lines (id, "tenantId", "saleId", position, "productId", "unitId", designation,
  "unitCode", "unitName", "factorToBase", qty, "qtyBase", "unitPriceHt", "tvaRate", "lineHt",
  "unitCostBase", "weightKg", caisses, "createdAt")
SELECT l.id, :'tenant', l.sale, l.position, l.product, l.unit, l.name, 'PIECE', 'Piece', 1, l.qty,
       l.qty, l.price, l.tva, l.ht, round(l.price * 0.8, 4), l.kg, l.cs, l.at
FROM t_l l ORDER BY l.at, l.sale, l.position;

-- Avoirs on 2 % of the BL, two days later, one in four damaged: the first line comes back.
CREATE TEMP TABLE t_r ON COMMIT DROP AS
SELECT s.*, gen_random_uuid() AS rid, row_number() OVER (ORDER BY s.at) AS rn
FROM t_s s WHERE s.r_ret < 0.02;
INSERT INTO sale_returns (id, "tenantId", number, "saleId", "clientId", disposition, reason,
  "warehouseId", "totalHt", "totalTva", "totalTtc", "createdBy", "createdAt")
SELECT r.rid, :'tenant', 'AVK-' || to_char(r.day, 'YYMM') || '-' || lpad(r.rn::text, 6, '0'), r.id,
       r.client, (CASE WHEN r.r_x < 0.25 THEN 'DAMAGED' ELSE 'RESTOCK' END)::"ReturnDisposition",
       'bulk', r.truck, l.ht, round(l.ht * l.tva / 100, 2), l.ht + round(l.ht * l.tva / 100, 2),
       r.seller, r.at + interval '2 days'
FROM t_r r JOIN t_l l ON l.sale = r.id AND l.position = 1;
INSERT INTO sale_return_lines (id, "tenantId", "returnId", "saleLineId", "productId", qty,
  "qtyBase", "unitPriceHt", "tvaRate", "lineHt", "weightKg", caisses, "createdAt")
SELECT gen_random_uuid(), :'tenant', r.rid, l.id, l.product, l.qty, l.qty, l.price, l.tva, l.ht,
       l.kg, l.cs, r.at + interval '2 days'
FROM t_r r JOIN t_l l ON l.sale = r.id AND l.position = 1;

-- Versements on half of the BL: 2 % cancelled, 1 % bounced cheques; one in five is booked on
-- the depot, so its truck comes from the driver history.
INSERT INTO payments (id, "tenantId", number, "clientId", "saleId", amount, mode, status,
  "receivedBy", "collectedBy", "receivedAt", "warehouseId", "createdAt", "updatedAt")
SELECT gen_random_uuid(), :'tenant',
       'PYK-' || to_char(s.day, 'YYMM') || '-' || lpad(s.n::text, 6, '0'), s.client, s.id,
       x.ht + x.tva, (CASE WHEN s.r_x > 0.9 THEN 'CHEQUE' ELSE 'ESPECES' END)::"PaymentMode",
       (CASE WHEN s.r_x < 0.02 THEN 'CANCELLED' WHEN s.r_x > 0.99 THEN 'BOUNCED'
             ELSE 'VALID' END)::"PaymentStatus",
       s.seller, s.seller, s.at + interval '3 minutes',
       CASE WHEN s.r_pay < 0.1 THEN s.depot ELSE s.truck END, s.at + interval '3 minutes',
       s.at + interval '3 minutes'
FROM t_s s JOIN t_tot x ON x.sale = s.id WHERE s.r_pay < 0.5
ORDER BY s.at;

-- Bons de commande on 10 % of the BL, confirmed the day before: 83 % delivered (the BL), 5 %
-- cancelled, 12 % still open. One delivered line in ten is short.
CREATE TEMP TABLE t_o ON COMMIT DROP AS
SELECT s.*, gen_random_uuid() AS oid, row_number() OVER (ORDER BY s.at) AS rn,
       CASE WHEN s.r_x < 0.83 THEN 'DELIVERED' WHEN s.r_x < 0.88 THEN 'CANCELLED'
            ELSE 'CONFIRMED' END AS st
FROM t_s s WHERE s.r_ord < 0.10;
INSERT INTO orders (id, "tenantId", number, status, "clientId", "sellerId", "warehouseId",
  "vehicleId", "deliveryVehicleId", "totalHt", "totalTva", "totalTtc", "saleId", "createdBy",
  "confirmedBy", "confirmedAt", "deliveredAt", "cancelledAt", "createdAt", "updatedAt")
SELECT o.oid, :'tenant', 'BCK-' || to_char(o.day, 'YYMM') || '-' || lpad(o.rn::text, 6, '0'),
       o.st::"OrderStatus", o.client, o.seller, o.depot, o.truck, o.truck, x.ht, x.tva,
       x.ht + x.tva, CASE WHEN o.st = 'DELIVERED' THEN o.id END, o.seller, o.seller,
       o.at - interval '1 day', CASE WHEN o.st = 'DELIVERED' THEN o.at END,
       CASE WHEN o.st = 'CANCELLED' THEN o.at END, o.at - interval '1 day', o.at
FROM t_o o JOIN t_tot x ON x.sale = o.id;
INSERT INTO order_lines (id, "tenantId", "orderId", position, "productId", "unitId", designation,
  "unitCode", "unitName", "factorToBase", qty, "qtyBase", "unitPriceHt", "tvaRate", "lineHt",
  "qtyDelivered", "createdAt")
SELECT gen_random_uuid(), :'tenant', o.oid, l.position, l.product, l.unit, l.name, 'PIECE',
       'Piece', 1, l.qty, l.qty, l.price, l.tva, l.ht,
       CASE WHEN o.st = 'DELIVERED'
         THEN CASE WHEN l.position % 10 = 1 THEN l.qty - 1 ELSE l.qty END END,
       o.at - interval '1 day'
FROM t_o o JOIN t_l l ON l.sale = o.id;

-- Visits: every stop of the day's route. A stop with a BL is SALE; of the others, one in
-- eight takes an order and the rest buy nothing.
INSERT INTO visits (id, "tenantId", "sellerId", "clientId", "routeId", "vehicleId", "startedAt",
  "endedAt", outcome, reason, "saleId", "supervisorId", "areaManagerId", "teamFrozenAt",
  "supervisorZoneId", "areaZoneId", "createdBy", "createdAt")
SELECT gen_random_uuid(), :'tenant', t.seller, st.client, r.route, t.truck, v.at,
       v.at + interval '10 minutes',
       (CASE WHEN s.id IS NOT NULL THEN 'SALE' WHEN st.pos % 8 = 0 THEN 'ORDER'
             ELSE 'NO_SALE' END)::"VisitOutcome",
       (CASE WHEN s.id IS NULL AND st.pos % 8 <> 0
             THEN (ARRAY['CLOSED','HAS_STOCK','NO_MONEY','REFUSED','OTHER'])[1 + st.pos % 5]
        END)::"NoSaleReason",
       s.id, t.sup, t.area, v.at, t.szone, t.azone, t.seller, v.at
FROM (SELECT g::date AS day
      FROM generate_series(:'month'::date, :'month'::date + interval '1 month' - interval '1 day',
                           interval '1 day') g
      WHERE EXTRACT(DOW FROM g) <> 5) d
CROSS JOIN perf.truck t
JOIN perf.route r ON r.tenant = t.tenant AND r.k = t.k AND r.dow = EXTRACT(DOW FROM d.day)::int
JOIN perf.stop st ON st.tenant = r.tenant AND st.k = r.k AND st.dow = r.dow
LEFT JOIN t_s s ON s.day = d.day AND s.k = t.k AND s.j = st.pos
CROSS JOIN LATERAL (SELECT COALESCE(s.at - interval '5 minutes',
  ((d.day + time '08:00' + st.pos * interval '20 minutes') AT TIME ZONE 'Africa/Algiers')) AS at) v
WHERE t.tenant = :'tenant'
ORDER BY v.at;

-- One chargement (10 products) and one closed session per truck and working day.
CREATE TEMP TABLE t_day ON COMMIT DROP AS
SELECT day, k, truck, seller, depot, gen_random_uuid() AS tid,
       row_number() OVER (ORDER BY day, k) AS rn,
       ((day + time '07:00') AT TIME ZONE 'Africa/Algiers') AS at
FROM (SELECT DISTINCT day, k, truck, seller, depot FROM t_s) x;
INSERT INTO stock_transfers (id, "tenantId", number, type, status, "fromWarehouseId",
  "toWarehouseId", "createdBy", "validatedBy", "validatedAt", "createdAt", "updatedAt")
SELECT tid, :'tenant', 'CHK-' || to_char(day, 'YYMM') || '-' || lpad(rn::text, 6, '0'), 'LOAD',
       'VALIDATED', depot, truck, seller, seller, at, at, at
FROM t_day ORDER BY at;
CREATE TEMP TABLE t_tl ON COMMIT DROP AS
SELECT d.tid, d.truck, d.at, p.product, p.unit, p.price, p.weight,
       (24 + (l * 7 + d.k) % 48)::numeric AS qty
FROM t_day d CROSS JOIN generate_series(1, 10) l
JOIN perf.product p ON p.tenant = :'tenant'
  AND p.n = 1 + ((d.rn + l * 11) % (SELECT count(*) FROM perf.product WHERE tenant = :'tenant'));
INSERT INTO stock_transfer_lines (id, "tenantId", "transferId", "productId", "unitId", qty,
  "qtyBase", "weightKg", "createdAt")
SELECT gen_random_uuid(), :'tenant', tid, product, unit, qty, qty, round(qty * weight, 3), at
FROM t_tl ORDER BY at;
INSERT INTO stock_movements (id, "tenantId", "productId", type, "qtyBase", "unitCost",
  "balanceAfter", "avgCostAfter", "refType", "refId", "warehouseId", "createdAt")
SELECT gen_random_uuid(), :'tenant', product, 'TRANSFER_IN', qty, round(price * 0.8, 4), qty,
       round(price * 0.8, 4), 'StockTransfer', tid, truck, at
FROM t_tl ORDER BY at;
INSERT INTO seller_sessions (id, "tenantId", "sellerId", date, "warehouseId", status,
  "expectedCash", "handedCash", ecart, "closedBy", "closedAt", "createdAt", "updatedAt")
SELECT gen_random_uuid(), :'tenant', seller, day, truck, 'CLOSED', 100000, 100000 - (rn % 7) * 50,
       -(rn % 7) * 50, seller, at + interval '11 hours', at, at
FROM t_day;
SELECT 'BL ' || count(*) || ', lines ' || (SELECT count(*) FROM t_l) FROM t_s;
ALTER TABLE sale_lines ENABLE TRIGGER sale_lines_fiscal_lock;
COMMIT;
\endif

\if :is_finish
DROP SCHEMA IF EXISTS perf CASCADE;
VACUUM (ANALYZE);
CHECKPOINT;
\endif
