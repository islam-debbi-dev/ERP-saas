#!/bin/sh
# Runs once, when the Postgres data directory is first created (docker-entrypoint-initdb.d).
# Creates the pg_stat_statements extension in the erp database, for the slow query report.
# The library itself is loaded by the server flags in infra/deploy/compose.yml.
# Existing databases: see docs/runbook.md, "Slow queries".
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
SQL
