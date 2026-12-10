-- Extra expected figures of the test 37 seed (api/stats-seed.ts), written for T37-06 (part A).
-- stats-truth.sql is not edited: this file adds what it does not cover, from the raw tables,
-- sharing no code with apps/api.
--
--   docker exec -i t37-db psql -U erp -d erp_test37 -q --csv < e2e/sql/stats-truth-extra.sql
--
-- Run it as the owner role. It writes only temporary tables. Newest "T37 Stats A" and "T37 Stats B".
--
-- Output: tenant, range, view, key, measure, value (same layout as stats-truth.sql).
--   day:<kind>     one row per Algiers day (key = day) and kind: caTtc, nbBl, versements. The
--                  TS suite sums them over any period (month ends, 31/10 23:30, 01/12 00:30,
--                  leap day, week and month buckets).
--   range          NOV, OCT, DEC, Q4 (2026-10-01..2026-12-31), E1031, E1201: whole figures
--                  per dimension below.
--   dim:<name>     clientDaira, member, supervisor, areaManager, supervisorPost, areaPost,
--                  route, canal. key = the id the API gives, NONE when there is none.
--   measure        caTtc, nbBl, activeClients.
--
-- Daïra: the daïra is not stored; the two communes of the seed (501 Batna, 2801 M'Sila) are
-- mapped by hand in t37x_daira below (daïra keys "05-batna" and "28-m-sila", the keys the
-- commune list of packages/shared gives them).
--
-- The seller of a sale is sellerId, else its creator. Supervisor, chef de zone and posts are
-- the values frozen on the sale (teamFrozenAt set); the seed freezes every sale, and the file
-- says so by reporting how many counted sales are not frozen (view "check:unfrozen").
-- The route of a sale is routeId; its canal is the route's segment, else the client's.

SET client_min_messages = warning;
DROP TABLE IF EXISTS t37x_t, t37x_r, t37x_daira, t37x_sale, t37x_ret, t37x_out;

CREATE TEMP TABLE t37x_t AS
  (SELECT 'A' AS t, id FROM tenants WHERE name LIKE 'T37 Stats A %' ORDER BY "createdAt" DESC LIMIT 1)
  UNION ALL
  (SELECT 'B', id FROM tenants WHERE name LIKE 'T37 Stats B %' ORDER BY "createdAt" DESC LIMIT 1);

CREATE TEMP TABLE t37x_r (r text, d1 date, d2 date);
INSERT INTO t37x_r VALUES
  ('NOV', '2026-11-01', '2026-11-30'), ('OCT', '2026-10-01', '2026-10-31'),
  ('DEC', '2026-12-01', '2026-12-31'), ('Q4', '2026-10-01', '2026-12-31'),
  ('E1031', '2026-10-31', '2026-10-31'), ('E1201', '2026-12-01', '2026-12-01'),
  ('E1130', '2026-11-30', '2026-11-30'), ('E1101', '2026-11-01', '2026-11-01');

CREATE TEMP TABLE t37x_daira (commune int, daira text);
INSERT INTO t37x_daira VALUES (501, '05-batna'), (2801, '28-m-sila');

CREATE OR REPLACE FUNCTION pg_temp.d(x timestamptz) RETURNS date
  LANGUAGE sql AS $$ SELECT (x AT TIME ZONE 'Africa/Algiers')::date $$;

-- counted sales: validated, never a facture that groups BLs
CREATE TEMP TABLE t37x_sale AS
  SELECT k.t, s.id, s."clientId", pg_temp.d(s."validatedAt") AS day, s."totalTtc" AS ttc,
         coalesce(s."sellerId", s."createdBy") AS member, s."teamFrozenAt", s."supervisorId",
         s."areaManagerId", s."supervisorZoneId", s."areaZoneId", s."routeId",
         coalesce(rt."segmentId", c."segmentId") AS canal, c."communeCode"
  FROM sales s JOIN t37x_t k ON k.id = s."tenantId"
  LEFT JOIN routes rt ON rt.id = s."routeId"
  LEFT JOIN clients c ON c.id = s."clientId"
  WHERE s.status = 'VALIDATED'
    AND s.id NOT IN (SELECT "invoiceId" FROM sales WHERE "invoiceId" IS NOT NULL);

-- avoirs on counted sales, on the day they were made (the sale's own attributes)
CREATE TEMP TABLE t37x_ret AS
  SELECT s.t, pg_temp.d(r."createdAt") AS day, -r."totalTtc" AS ttc, s.member, s."supervisorId",
         s."areaManagerId", s."supervisorZoneId", s."areaZoneId", s."routeId", s.canal,
         s."communeCode", s."clientId"
  FROM sale_returns r JOIN t37x_sale s ON s.id = r."saleId";

CREATE TEMP TABLE t37x_out (tenant text, range text, view text, key text, measure text, value text);

-- per day
INSERT INTO t37x_out
  SELECT t, 'ALL', 'day:caTtc', day::text, 'caTtc', round(sum(ttc), 2)::text
  FROM (SELECT t, day, ttc FROM t37x_sale UNION ALL SELECT t, day, ttc FROM t37x_ret) x GROUP BY t, day;
INSERT INTO t37x_out
  SELECT t, 'ALL', 'day:nbBl', day::text, 'nbBl', count(*)::text FROM t37x_sale GROUP BY t, day;
INSERT INTO t37x_out
  SELECT k.t, 'ALL', 'day:versements', pg_temp.d(p."receivedAt")::text, 'versements',
         round(sum(p.amount), 2)::text
  FROM payments p JOIN t37x_t k ON k.id = p."tenantId" WHERE p.status = 'VALID' GROUP BY 1, 2, 3, 4;

-- whole ranges, per dimension (caTtc, nbBl, activeClients)
CREATE TEMP VIEW t37x_atoms AS
  SELECT t, day, "clientId" AS client, member, "supervisorId" AS sup, "areaManagerId" AS area,
         "supervisorZoneId" AS spost, "areaZoneId" AS apost, "routeId" AS route, canal,
         "communeCode" AS commune, ttc, 1 AS bl, id AS sale FROM t37x_sale
  UNION ALL
  SELECT t, day, "clientId", member, "supervisorId", "areaManagerId", "supervisorZoneId",
         "areaZoneId", "routeId", canal, "communeCode", ttc, 0, NULL FROM t37x_ret;

INSERT INTO t37x_out
  SELECT t, r, 'dim:' || dim, coalesce(key::text, 'NONE'), m.measure, m.value
  FROM (
    SELECT a.t, r.r, d.dim, d.key,
           round(sum(a.ttc), 2) AS ca, count(DISTINCT a.sale) AS bl,
           count(DISTINCT a.client) FILTER (WHERE a.bl = 1) AS clients
    FROM t37x_atoms a JOIN t37x_r r ON a.day BETWEEN r.d1 AND r.d2
    LEFT JOIN t37x_daira dd ON dd.commune = a.commune
    CROSS JOIN LATERAL (VALUES
      ('clientDaira', dd.daira), ('member', a.member::text), ('supervisor', a.sup::text),
      ('areaManager', a.area::text), ('supervisorPost', a.spost::text),
      ('areaPost', a.apost::text), ('route', a.route::text), ('canal', a.canal::text)
    ) d(dim, key)
    GROUP BY 1, 2, 3, 4
  ) g
  CROSS JOIN LATERAL (VALUES
    ('caTtc', g.ca::text), ('nbBl', g.bl::text), ('activeClients', g.clients::text)) m(measure, value);

-- whole ranges, total
INSERT INTO t37x_out
  SELECT a.t, r.r, 'overview', 'total', m.measure, m.value
  FROM (SELECT t, r, d1, d2 FROM t37x_t CROSS JOIN t37x_r) r
  CROSS JOIN LATERAL (
    SELECT t, round(sum(ttc), 2) AS ca, count(DISTINCT sale) AS bl,
           count(DISTINCT client) FILTER (WHERE bl = 1) AS clients
    FROM t37x_atoms WHERE t = r.t AND day BETWEEN r.d1 AND r.d2 GROUP BY t) a
  CROSS JOIN LATERAL (VALUES
    ('caTtc', a.ca::text), ('nbBl', a.bl::text), ('activeClients', a.clients::text)) m(measure, value);

-- counted sales whose team was not frozen (the supervisor / chef de zone values would then be today's)
INSERT INTO t37x_out
  SELECT t, 'ALL', 'check:unfrozen', 'total', 'sales', count(*)::text
  FROM t37x_sale WHERE "teamFrozenAt" IS NULL GROUP BY t;

SELECT tenant, range, view, key, measure, value FROM t37x_out
ORDER BY tenant, range, view, key, measure;
