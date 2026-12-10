-- Row count and checksum of every table of the public schema, for the "statistics write
-- nothing" check of test 37 part A (api/stats.ts runs it before and after every stats
-- endpoint). Run it by hand the same way:
--
--   docker exec -i t37-db psql -U erp -d erp_test37 -q --csv < e2e/sql/stats-no-write.sql > before.csv
--   (call the endpoints)
--   docker exec -i t37-db psql -U erp -d erp_test37 -q --csv < e2e/sql/stats-no-write.sql > after.csv
--   diff before.csv after.csv
--
-- Read only. Run as the owner role, so row-level security hides nothing (both companies,
-- every tenant). The checksum is md5 over the text of all rows in text order.
--
-- Left out (written by a login, not by statistics; part B logs in at the same time):
--   sessions, refresh_tokens, user_sessions, login_attempts, request_logs, idempotency_keys
-- (only those that exist). audit_logs is NOT excluded: a stats call must not write an audit row.
SELECT t.table_name,
       (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I', t.table_name), false, true, '')))[1]::text AS n,
       (xpath('/row/h/text()', query_to_xml(
         format('SELECT coalesce(md5(string_agg(x::text, ''|'' ORDER BY x::text)), '''') AS h FROM %I x', t.table_name),
         false, true, '')))[1]::text AS h
FROM information_schema.tables t
WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
  AND t.table_name NOT LIKE '\_prisma%'
  AND t.table_name NOT IN ('sessions', 'refresh_tokens', 'user_sessions', 'login_attempts', 'request_logs', 'idempotency_keys')
ORDER BY t.table_name;
