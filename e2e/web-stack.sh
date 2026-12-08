#!/bin/sh
# The stack of the main Playwright config (web/playwright.config.ts: desktop, mobile,
# mobile-360) on a production build: the built API and web on their own ports and their
# own local database, so the dev stack (3000 / 3001, database `erp`) is left alone.
#
#   NEXT_PUBLIC_API_URL=http://localhost:3003 pnpm build     (once, from the repo root)
#   e2e/web-stack.sh migrate   (creates nothing: applies the migrations to $E2E_DB)
#   e2e/web-stack.sh api       (port 3003, connected as erp_app: RLS applies)
#   e2e/web-stack.sh web       (port 3005, next start)
#
# Only environment variables differ from production, and only in this launcher: the app's
# own defaults (30 auth requests a minute per address, a 900 s access token) are not
# changed. The main config opens many signed-in browser contexts from one address, and
# each page load asks /auth/refresh: with the default auth limit the pages fall back to the
# login screen (429). The run lasts more than 15 minutes, and mobile.spec calls the API with
# the token of the global setup, so the access token lives 12 h here.
#
# Database: E2E_DB (default erp_e2e) on E2E_DB_HOST (default localhost:5432). The global
# setup creates its super-admin with the API's CLI, which reads DATABASE_URL: run
# Playwright with the same DATABASE_URL as the API (see e2e/README.md).
#
# Production mode refuses a non-Secure cookie and the example secrets: the cookie is Secure
# (Chromium accepts it on http://localhost) and the JWT secret is made up at each start.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DBNAME="${E2E_DB:-erp_e2e}"
DBHOST="${E2E_DB_HOST:-localhost:5432}"
APP_URL="postgresql://erp_app:erp_app@$DBHOST/$DBNAME?schema=public"
OWNER_URL="postgresql://erp:erp@$DBHOST/$DBNAME?schema=public"
case "${1:-}" in
  migrate)
    cd "$ROOT/apps/api"
    DATABASE_URL="$APP_URL" DATABASE_URL_MIGRATE="$OWNER_URL" exec npx prisma migrate deploy
    ;;
  api)
    cd "$ROOT/apps/api"
    DATABASE_URL="$APP_URL" \
    DATABASE_URL_MIGRATE="$OWNER_URL" \
    PORT="${API_PORT:-3003}" \
    WEB_ORIGIN="http://localhost:${WEB_PORT:-3005}" \
    LOG_LEVEL="${LOG_LEVEL:-warn}" \
    RATE_LIMIT_PER_MINUTE=1000000 \
    RATE_LIMIT_AUTH_PER_MINUTE=100000 \
    ACCESS_TOKEN_TTL_SECONDS=43200 \
    COOKIE_SECURE=true \
    JWT_ACCESS_SECRET="${E2E_JWT_ACCESS_SECRET:-$(openssl rand -hex 32)}" \
    SEED_OWNER_PASSWORD= \
    SENTRY_DSN="${SENTRY_DSN:-}" \
    TRUST_PROXY="${TRUST_PROXY:-}" \
    PUBLIC_PATH_PREFIX="${PUBLIC_PATH_PREFIX:-}" \
    NODE_ENV=production \
    exec node dist/main.js
    ;;
  web)
    cd "$ROOT/apps/web"
    exec ./node_modules/.bin/next start --port "${WEB_PORT:-3005}"
    ;;
  *)
    echo "usage: $0 migrate|api|web" >&2
    exit 2
    ;;
esac
