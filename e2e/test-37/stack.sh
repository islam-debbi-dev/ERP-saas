#!/bin/sh
# The stack of the test 37 seed and API suites: container t37-db (postgres:18-alpine) on
# 127.0.0.1:5441, database erp_test37, and the built API (apps/api/dist) on port 3371
# connected as erp_app, so row-level security applies. Same raised rate limits and long
# access token as e2e/web-stack.sh.
#
#   e2e/test-37/stack.sh db        (creates and starts t37-db if needed, volume t37-db-data)
#   e2e/test-37/stack.sh migrate   (prisma migrate deploy on erp_test37)
#   e2e/test-37/stack.sh api       (port 3371, needs a prior `pnpm build`)
#
# The JWT secret is made up once and kept in e2e/.auth/ (git-ignored), so the tokens of
# the seed fixture stay valid when the API is restarted.
set -eu
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
APP_URL="postgresql://erp_app:erp_app@127.0.0.1:5441/erp_test37?schema=public"
OWNER_URL="postgresql://erp:erp@127.0.0.1:5441/erp_test37?schema=public"
SECRET_FILE="$ROOT/e2e/.auth/t37-jwt-secret"
case "${1:-}" in
  db)
    if docker inspect t37-db >/dev/null 2>&1; then
      exec docker start t37-db
    fi
    exec docker run -d --name t37-db \
      -e POSTGRES_USER=erp -e POSTGRES_PASSWORD=erp -e POSTGRES_DB=erp_test37 \
      -p 127.0.0.1:5441:5432 -v t37-db-data:/var/lib/postgresql \
      -v "$ROOT/infra/postgres/init:/docker-entrypoint-initdb.d:ro" postgres:18-alpine
    ;;
  migrate)
    cd "$ROOT/apps/api"
    DATABASE_URL="$APP_URL" DATABASE_URL_MIGRATE="$OWNER_URL" exec npx prisma migrate deploy
    ;;
  api)
    mkdir -p "$ROOT/e2e/.auth"
    [ -s "$SECRET_FILE" ] || (umask 077 && openssl rand -hex 32 >"$SECRET_FILE")
    cd "$ROOT/apps/api"
    DATABASE_URL="$APP_URL" \
    DATABASE_URL_MIGRATE="$OWNER_URL" \
    PORT=3371 \
    WEB_ORIGIN="http://localhost:${WEB_PORT:-3005}" \
    LOG_LEVEL="${LOG_LEVEL:-warn}" \
    RATE_LIMIT_PER_MINUTE=1000000 \
    RATE_LIMIT_AUTH_PER_MINUTE=100000 \
    ACCESS_TOKEN_TTL_SECONDS=43200 \
    COOKIE_SECURE=true \
    JWT_ACCESS_SECRET="$(cat "$SECRET_FILE")" \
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
