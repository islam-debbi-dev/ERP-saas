#!/bin/bash
# Test 37 baseline: gates and the three Playwright projects, on Node 22.
#
#   bash e2e/test-37/baseline.sh                 everything (db, gates, e2e, cleanup)
#   bash e2e/test-37/baseline.sh db|gates|retest|e2e|rerun-failed|down
#   bash e2e/test-37/baseline.sh one <project> <spec[:line]>   rerun one failing test
#
# Uses its own throwaway Postgres 18 (container t37-base-db, 127.0.0.1:5440, data in
# memory), API on 3003 and web on 3005. Never touches 5432 or 5433.
# NODE22 may point at the folder holding a Node 22 binary.
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="$ROOT/e2e/artifacts/test-37/baseline"
NODE22="${NODE22:-/Users/islamdebbi/.npm/_npx/52027bd8fc0022aa/node_modules/node/bin}"
export PATH="$NODE22:$PATH"
case "$(node -v)" in v22.*) ;; *) echo "Node 22 required, got $(node -v)" >&2; exit 2 ;; esac

CONTAINER=t37-base-db
HOST=localhost:5440
TEST_URL="postgresql://erp:erp@$HOST/erp_test37_base?schema=public"
mkdir -p "$OUT"

db_up() {
  docker run -d --name "$CONTAINER" --tmpfs /var/lib/postgresql -p 127.0.0.1:5440:5432 \
    -e POSTGRES_USER=erp -e POSTGRES_PASSWORD=erp -e POSTGRES_DB=erp_test37_base \
    -v "$ROOT/infra/postgres/init:/docker-entrypoint-initdb.d:ro" postgres:18-alpine >/dev/null || exit 1
  # The init server restarts once: wait for the TCP listener, not only the socket.
  until docker exec "$CONTAINER" pg_isready -h 127.0.0.1 -U erp >/dev/null 2>&1; do sleep 1; done
  docker exec "$CONTAINER" createdb -U erp erp_e2e || exit 1
}

# step <name> <command...>: runs from the repo root, logs to $OUT/<name>.txt, records time.
step() {
  local name="$1" start code
  shift
  start=$(date +%s)
  (cd "$ROOT" && "$@") >"$OUT/$name.txt" 2>&1
  code=$?
  echo "$name exit=$code seconds=$(($(date +%s) - start)) cmd=$*" | tee -a "$OUT/summary.txt"
  return $code
}

# --force: turbo shares its cache between worktrees, a replayed result is not a baseline.
gates() {
  export DATABASE_URL_TEST="$TEST_URL"
  export DATABASE_URL="$TEST_URL"
  export JWT_ACCESS_SECRET=ci-only-secret-not-used-anywhere-else-123456
  step lint pnpm lint --force
  step typecheck pnpm typecheck --force
  step test pnpm test --force --concurrency=1
  step build env NEXT_PUBLIC_API_URL=http://localhost:3003 pnpm build --force
}

# After a red `pnpm test`: turbo stops the web tests, and the API integration project runs again alone.
retest() {
  export DATABASE_URL_TEST="$TEST_URL"
  export DATABASE_URL="$TEST_URL"
  step test-web pnpm --filter @erp/web test
  step test-api-rerun pnpm --filter @erp/api test:int
}

API_PID=
WEB_PID=
stack_up() {
  for port in 3003 3005; do
    if lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null; then echo "port $port is busy" >&2; exit 1; fi
  done
  export E2E_DB_HOST="$HOST"
  step e2e-migrate e2e/web-stack.sh migrate || exit 1
  docker exec -i "$CONTAINER" psql -q -v ON_ERROR_STOP=1 -U erp -d erp_e2e \
    <"$ROOT/apps/api/prisma/app-role.sql" || exit 1
  "$ROOT/e2e/web-stack.sh" api >"$OUT/api-server.txt" 2>&1 &
  API_PID=$!
  "$ROOT/e2e/web-stack.sh" web >"$OUT/web-server.txt" 2>&1 &
  WEB_PID=$!
  trap stack_down EXIT
  for port in 3003 3005; do
    local i=0
    until lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null; do
      i=$((i + 1))
      [ $i -gt 120 ] && { echo "nothing listens on $port" >&2; exit 1; }
      sleep 1
    done
  done
}

stack_down() {
  [ -n "$API_PID" ] && kill "$API_PID" 2>/dev/null
  [ -n "$WEB_PID" ] && kill "$WEB_PID" 2>/dev/null
  wait $API_PID $WEB_PID 2>/dev/null
}

playwright() {
  cd "$ROOT/e2e" || exit 1
  DB="postgresql://erp:erp@$HOST/erp_e2e?schema=public" \
    DATABASE_URL="postgresql://erp_app:erp_app@$HOST/erp_e2e?schema=public" \
    DATABASE_URL_MIGRATE="postgresql://erp:erp@$HOST/erp_e2e?schema=public" \
    DATABASE_URL_TEST="$TEST_URL" \
    API=http://localhost:3003 WEB=http://localhost:3005 \
    npx playwright test --config web/playwright.config.ts "$@"
}

e2e() {
  # A sleeping laptop stalls the API and fails the run (seen once): stay awake while this runs.
  command -v caffeinate >/dev/null && { caffeinate -dimsu -w $$ & }
  docker exec "$CONTAINER" dropdb -U erp --if-exists erp_e2e && docker exec "$CONTAINER" createdb -U erp erp_e2e || exit 1
  stack_up
  for project in desktop mobile mobile-360; do
    step "e2e-$project" playwright "--project=$project"
    [ -f "$ROOT/e2e/artifacts/web.json" ] && cp "$ROOT/e2e/artifacts/web.json" "$OUT/web-$project.json"
    [ -d "$ROOT/e2e/test-results" ] && cp -R "$ROOT/e2e/test-results" "$ROOT/e2e/.auth/results-$project"
  done
  git -C "$ROOT" checkout -- e2e/artifacts/web.json
}

down() { docker rm -f "$CONTAINER" >/dev/null && echo "removed $CONTAINER"; }

case "${1:-all}" in
  db) db_up ;;
  gates) gates ;;
  retest) retest ;;
  e2e) e2e ;;
  down) down ;;
  rerun-failed)
    # Failed run: mobile-360 --last-failed (its state is the last run's), then mobile.spec.ts alone in
    # both phone projects (covers the tests that did not run after the failures).
    command -v caffeinate >/dev/null && { caffeinate -dimsu -w $$ & }
    stack_up
    step rerun-mobile-360-last-failed playwright --project=mobile-360 --last-failed
    step rerun-mobile-spec playwright --project=mobile --project=mobile-360 web/mobile.spec.ts
    git -C "$ROOT" checkout -- e2e/artifacts/web.json
    ;;
  one)
    stack_up
    name="rerun-$2-$(echo "$3" | tr '/:' '__')"
    step "$name" playwright "--project=$2" "$3"
    git -C "$ROOT" checkout -- e2e/artifacts/web.json
    ;;
  all) : >"$OUT/summary.txt"; db_up; gates; e2e; down ;;
  *) echo "usage: $0 [db|gates|retest|e2e|rerun-failed|down|one <project> <spec[:line]>]" >&2; exit 2 ;;
esac
