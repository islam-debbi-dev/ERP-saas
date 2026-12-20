#!/bin/sh
# Phase 45 F3: runs e2e/perf/sale-p95.ts on a scratch database inside the local test container
# (erp-saas-db_test-1, port 5433), with the built API (pnpm build first) connected as erp_app.
# Creates the database erp_f3_perf, migrates it, runs the timing, drops ONLY that database.
#
#   e2e/perf/sale-p95.sh <label>      e.g. A (before the audit chain) or B (with it)
#   CHAIN=off e2e/perf/sale-p95.sh A  same build and migrations, audit chain trigger dropped
#                                     (the columns stay, so the code is identical: only the
#                                     cost of the trigger changes)
set -eu
LABEL="${1:?usage: sale-p95.sh <label>}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DB=erp_f3_perf
PORT="${PERF_PORT:-3391}"
PSQL="docker exec erp-saas-db_test-1 psql -U erp -d postgres -v ON_ERROR_STOP=1"
APP_URL="postgresql://erp_app:erp_app@127.0.0.1:5433/$DB?schema=public"
OWNER_URL="postgresql://erp:erp@127.0.0.1:5433/$DB?schema=public"
cleanup() {
  [ -n "${API_PID:-}" ] && kill "$API_PID" 2>/dev/null || true
  $PSQL -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" >/dev/null
}
trap cleanup EXIT
$PSQL -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" >/dev/null
$PSQL -c "CREATE DATABASE $DB OWNER erp" >/dev/null
(cd "$ROOT/apps/api" && DATABASE_URL="$APP_URL" DATABASE_URL_MIGRATE="$OWNER_URL" npx prisma migrate deploy >/dev/null)
if [ "${CHAIN:-on}" = off ]; then
  docker exec erp-saas-db_test-1 psql -U erp -d "$DB" -v ON_ERROR_STOP=1 \
    -c 'DROP TRIGGER "audit_logs_chain_insert" ON "audit_logs"' >/dev/null
fi
cd "$ROOT/apps/api"
DATABASE_URL="$APP_URL" DATABASE_URL_MIGRATE="$OWNER_URL" PORT="$PORT" \
  WEB_ORIGIN="http://localhost:3395" LOG_LEVEL=warn RATE_LIMIT_PER_MINUTE=1000000 \
  RATE_LIMIT_AUTH_PER_MINUTE=100000 ACCESS_TOKEN_TTL_SECONDS=43200 COOKIE_SECURE=true \
  JWT_ACCESS_SECRET="$(openssl rand -hex 32)" SEED_OWNER_PASSWORD= SENTRY_DSN= NODE_ENV=production \
  node dist/main.js >"${TMPDIR:-/tmp}/f3-perf-api-$LABEL.log" 2>&1 &
API_PID=$!
i=0
until curl -fs "http://127.0.0.1:$PORT/health" >/dev/null; do
  i=$((i + 1)); [ "$i" -lt 300 ] || { echo "API did not start, see ${TMPDIR:-/tmp}/f3-perf-api-$LABEL.log" >&2; exit 1; }
  sleep 0.1
done
cd "$ROOT/e2e"
API="http://127.0.0.1:$PORT" LABEL="$LABEL" npx tsx perf/sale-p95.ts
