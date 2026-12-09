-- Test-37 part D: the truth, computed from the documents, independently of the stats engine.
-- psql -v tenant=<uuid> -v from=2026-10-01 -v to=2026-11-30 -At -F '|' -f stats-upgrade.sql
-- Output: figure|truck code ('' = whole company)|value

WITH
p AS (SELECT (:'from'::date)::timestamp AT TIME ZONE 'Africa/Algiers' AS a,
             (:'to'::date + 1)::timestamp AT TIME ZONE 'Africa/Algiers' AS b),
-- Counted sales: validated BL and direct factures; a facture grouping BLs is not counted.
s AS (SELECT s.* FROM sales s, p WHERE s."tenantId" = :'tenant' AND s.status = 'VALIDATED'
        AND NOT EXISTS (SELECT 1 FROM sales g WHERE g."invoiceId" = s.id)
        AND s."validatedAt" >= p.a AND s."validatedAt" < p.b),
r AS (SELECT r.*, o."warehouseId" AS wh FROM sale_returns r JOIN sales o ON o.id = r."saleId", p
      WHERE r."tenantId" = :'tenant' AND o.status = 'VALIDATED' AND r."createdAt" >= p.a AND r."createdAt" < p.b),
-- Weight of each line: frozen, else the product's weight of today.
w AS (
  SELECT s."warehouseId" AS wh, l."weightKg" AS frozen, l."qtyBase" * pr."weightKg" AS today, l."qtyBase" AS qty, 1 AS sign, TRUE AS is_sale
    FROM sale_lines l JOIN s ON s.id = l."saleId" JOIN products pr ON pr.id = l."productId"
  UNION ALL
  SELECT r.wh, l."weightKg", l."qtyBase" * pr."weightKg", l."qtyBase", -1, FALSE
    FROM sale_return_lines l JOIN r ON r.id = l."returnId" JOIN products pr ON pr.id = l."productId"
),
loads AS (
  SELECT t."toWarehouseId" AS wh, l."weightKg" AS frozen, l."qtyBase" * pr."weightKg" AS today
  FROM stock_transfers t JOIN stock_transfer_lines l ON l."transferId" = t.id JOIN products pr ON pr.id = l."productId", p
  WHERE t."tenantId" = :'tenant' AND t.type = 'LOAD' AND t.status = 'VALIDATED'
    AND t."validatedAt" >= p.a AND t."validatedAt" < p.b
),
trucks AS (SELECT id, code FROM warehouses WHERE "tenantId" = :'tenant' AND type = 'VEHICLE'),
g AS (SELECT NULL::uuid AS id, '' AS code UNION ALL SELECT id, code FROM trucks)
SELECT f.figure, g.code, f.value FROM g CROSS JOIN LATERAL (
  SELECT 'caTtc' AS figure,
         (COALESCE((SELECT SUM("totalTtc") FROM s WHERE g.id IS NULL OR "warehouseId" = g.id), 0)
          - COALESCE((SELECT SUM("totalTtc") FROM r WHERE g.id IS NULL OR wh = g.id), 0))::text AS value
  UNION ALL SELECT 'nbBl', COUNT(*)::text FROM s WHERE g.id IS NULL OR "warehouseId" = g.id
  UNION ALL SELECT 'activeClients', COUNT(DISTINCT "clientId")::text FROM s WHERE g.id IS NULL OR "warehouseId" = g.id
  UNION ALL SELECT 'weightKg', COALESCE(SUM(sign * ROUND(COALESCE(frozen, today), 3)), 0)::text FROM w WHERE g.id IS NULL OR wh = g.id
  UNION ALL SELECT 'weightEstimated', COALESCE(bool_or(frozen IS NULL AND today IS NOT NULL), FALSE)::text FROM w WHERE g.id IS NULL OR wh = g.id
  UNION ALL SELECT 'weightUnknownLines', COUNT(*)::text FROM w WHERE is_sale AND frozen IS NULL AND today IS NULL AND (g.id IS NULL OR wh = g.id)
  UNION ALL SELECT 'loadWeightKg', COALESCE(SUM(ROUND(COALESCE(frozen, today), 3)), 0)::text FROM loads WHERE g.id IS NULL OR wh = g.id
  UNION ALL SELECT 'loadLinesWithoutWeight', COUNT(*)::text FROM loads WHERE frozen IS NULL AND today IS NULL AND (g.id IS NULL OR wh = g.id)
) f
UNION ALL
SELECT 'versements', '', COALESCE(SUM(amount), 0)::text FROM payments, p
  WHERE "tenantId" = :'tenant' AND status = 'VALID' AND "receivedAt" >= p.a AND "receivedAt" < p.b
UNION ALL
SELECT 'bcCount', '', COUNT(*)::text FROM orders, p
  WHERE "tenantId" = :'tenant' AND "confirmedAt" >= p.a AND "confirmedAt" < p.b
ORDER BY 1, 2;
