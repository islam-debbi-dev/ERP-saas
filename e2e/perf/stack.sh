#!/bin/sh
# Test 37 part C: the speed stack. Postgres 18 in the container t37-perf-db on 127.0.0.1:5442
# (database erp_test37_perf) and the built API on port 3381, connected as erp_app (RLS on).
#
#   e2e/perf/stack.sh db        create the container (or start it again)
#   e2e/perf/stack.sh migrate   apply the migrations
#   e2e/perf/stack.sh api       run the built API in the foreground (pnpm build first)
#
# Postgres flags are those of infra/deploy/compose.yml (production defaults), plus the three
# WAL flags that keep the disk small on a laptop (not memory settings). Docker's VM has 3.9 GB,
# not the 8 GB of the VPS, so no --memory limit is set.
set -eu
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
APP_URL="postgresql://erp_app:erp_app@127.0.0.1:5442/erp_test37_perf?schema=public"
OWNER_URL="postgresql://erp:erp@127.0.0.1:5442/erp_test37_perf?schema=public"
case "${1:-}" in
  db)
    docker start t37-perf-db 2>/dev/null && exit 0
    docker run -d --name t37-perf-db --cpus=4 --shm-size="${PG_SHM_SIZE:-1gb}" -p 127.0.0.1:5442:5432 \
      -e POSTGRES_USER=erp -e POSTGRES_PASSWORD=erp -e POSTGRES_DB=erp_test37_perf \
      -e APP_DB_PASSWORD=erp_app \
      -v t37-perf-data:/var/lib/postgresql \
      -v "$ROOT/infra/postgres/init:/docker-entrypoint-initdb.d:ro" postgres:18-alpine \
      postgres -c shared_preload_libraries=pg_stat_statements -c pg_stat_statements.track=top \
      -c log_min_duration_statement=500ms \
      -c shared_buffers=1GB -c effective_cache_size=3GB -c work_mem=8MB -c max_connections=100 \
      -c max_parallel_workers_per_gather="${PG_MAX_PARALLEL_WORKERS_PER_GATHER:-1}" \
      -c max_parallel_workers="${PG_MAX_PARALLEL_WORKERS:-4}" \
      -c wal_level=minimal -c max_wal_senders=0 -c max_wal_size=512MB
    ;;
  migrate)
    cd "$ROOT/apps/api"
    DATABASE_URL="$APP_URL" DATABASE_URL_MIGRATE="$OWNER_URL" exec npx prisma migrate deploy
    ;;
  api)
    cd "$ROOT/apps/api"
    DATABASE_URL="$APP_URL" \
    DATABASE_URL_MIGRATE="$OWNER_URL" \
    PORT=3381 \
    WEB_ORIGIN="http://localhost:3385" \
    LOG_LEVEL="${LOG_LEVEL:-warn}" \
    RATE_LIMIT_PER_MINUTE=1000000 \
    RATE_LIMIT_AUTH_PER_MINUTE=100000 \
    ACCESS_TOKEN_TTL_SECONDS=43200 \
    COOKIE_SECURE=true \
    JWT_ACCESS_SECRET="${E2E_JWT_ACCESS_SECRET:-$(openssl rand -hex 32)}" \
    SEED_OWNER_PASSWORD= \
    SENTRY_DSN= \
    NODE_ENV=production \
    exec node dist/main.js
    ;;
  *)
    echo "usage: $0 db|migrate|api" >&2
    exit 2
    ;;
esac
