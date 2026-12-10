#!/usr/bin/env bash
# Test-37 part D: upgrade from the commit before phase 37 to this checkout, and frozen weight.
#
#   bash e2e/test-37/part-d.sh
#
# Needs: Docker, Node 22 on PATH, this checkout's API already built (apps/api/dist; this
# script never builds here), ports 3391 / 3392 / 5443 free. It makes the old worktree
# ($OLD, default ../erp-test37-pre, at c3e36f6) when it is missing, and removes it at the
# end only if it made it. Database erp_test37_upg of its own container t37-upg-db is dropped
# and made again. No volume data: the Docker disk is small and shared with other databases.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OLD="${OLD:-$ROOT/../erp-test37-pre}"
PRE=c3e36f6
OUT="$ROOT/e2e/artifacts/test-37/part-d"
mkdir -p "$OUT"
DBN=erp_test37_upg
OWNER_URL=postgresql://erp:erp@127.0.0.1:5443/$DBN
APP_URL=postgresql://erp_app:erp_app@127.0.0.1:5443/$DBN
node -v | grep -q '^v22' || { echo "Node 22 needed" >&2; exit 1; }
test -f "$ROOT/apps/api/dist/main.js" || { echo "build this checkout first (apps/api/dist)" >&2; exit 1; }
for port in 3391 3392; do
  if lsof -tiTCP:$port -sTCP:LISTEN >/dev/null; then echo "port $port is busy" >&2; exit 1; fi
done

API_PID=
MADE_OLD=0
stop_api() { if [ -n "$API_PID" ]; then kill "$API_PID" 2>/dev/null || true; wait "$API_PID" 2>/dev/null || true; API_PID=; fi; }
cleanup() { stop_api; if [ $MADE_OLD = 1 ]; then git -C "$ROOT" worktree remove --force "$OLD"; fi; }
trap cleanup EXIT

docker start t37-upg-db >/dev/null 2>&1 || docker run -d --name t37-upg-db -e POSTGRES_USER=erp -e POSTGRES_PASSWORD=erp \
  -e POSTGRES_DB=$DBN -p 127.0.0.1:5443:5432 -v t37-upg-data:/var/lib/postgresql postgres:18-alpine -c max_wal_size=128MB -c min_wal_size=32MB >/dev/null
for _ in $(seq 1 30); do docker exec t37-upg-db pg_isready -h 127.0.0.1 -U erp >/dev/null 2>&1 && break; sleep 1; done
pq() { local db=$1; shift; docker exec -i t37-upg-db psql -v ON_ERROR_STOP=1 -U erp -d "$db" "$@"; }

if [ ! -d "$OLD" ]; then
  git -C "$ROOT" worktree add --detach "$OLD" $PRE
  MADE_OLD=1
fi
test "$(git -C "$OLD" rev-parse --short HEAD)" = $PRE || { echo "$OLD is not at $PRE" >&2; exit 1; }
if [ ! -f "$OLD/apps/api/dist/main.js" ]; then
  (cd "$OLD" && pnpm install --frozen-lockfile >/dev/null && pnpm exec turbo run build --filter=@erp/api >/dev/null)
fi
printf 'old: %s\nnew: %s\n' "$(git -C "$OLD" log --oneline -1)" "$(git -C "$ROOT" log --oneline -1)" | tee "$OUT/versions.txt"

export JWT_ACCESS_SECRET="$(openssl rand -hex 32)"
# One API or CLI command with the environment of the scratch stack. $1 = apps/api folder.
in_api() {
  local dir=$1; shift
  (cd "$dir" && DATABASE_URL="$APP_URL?schema=public" DATABASE_URL_MIGRATE="$OWNER_URL?schema=public" \
    LOG_LEVEL=warn RATE_LIMIT_PER_MINUTE=1000000 RATE_LIMIT_AUTH_PER_MINUTE=100000 \
    ACCESS_TOKEN_TTL_SECONDS=43200 COOKIE_SECURE=true NODE_ENV=production SENTRY_DSN= "$@")
}
start_api() { # $1 = checkout, $2 = port
  (cd "$1/apps/api" && exec env DATABASE_URL="$APP_URL?schema=public" PORT="$2" WEB_ORIGIN=http://localhost:3000 \
    LOG_LEVEL=warn RATE_LIMIT_PER_MINUTE=1000000 RATE_LIMIT_AUTH_PER_MINUTE=100000 \
    ACCESS_TOKEN_TTL_SECONDS=43200 COOKIE_SECURE=true NODE_ENV=production SENTRY_DSN= node dist/main.js) >> "$OUT/api-$2.log" 2>&1 &
  API_PID=$!
  for _ in $(seq 1 40); do curl -sf "localhost:$2/health" >/dev/null && return 0; sleep 1; done
  echo "API on $2 did not start, see $OUT/api-$2.log" >&2; exit 1
}
run_ts() { # $1 = port, then script and args
  local port=$1; shift
  (cd "$ROOT/e2e" && API=http://localhost:$port DB=$OWNER_URL ./node_modules/.bin/tsx "$@")
}

# 1. database at the pre-37 schema, app role
docker exec t37-upg-db dropdb -U erp --if-exists $DBN
docker exec t37-upg-db createdb -U erp $DBN
pq $DBN -qc "DO \$\$ BEGIN CREATE ROLE erp_app LOGIN PASSWORD 'erp_app'; EXCEPTION WHEN duplicate_object THEN NULL; END \$\$"
(cd "$OLD/apps/api" && DATABASE_URL=$OWNER_URL DATABASE_URL_MIGRATE=$OWNER_URL pnpm exec prisma migrate deploy > "$OUT/migrate-old-schema.txt")
pq $DBN -q < "$ROOT/apps/api/prisma/app-role.sql"
admin=$(cd "$OLD" && DATABASE_URL=$OWNER_URL DATABASE_URL_MIGRATE=$OWNER_URL pnpm --filter @erp/api admin:create --email t37d-admin@platform.dz)
export ADMIN_EMAIL=t37d-admin@platform.dz
export ADMIN_PASSWORD="$(echo "$admin" | sed -n 's/.*Password (shown once): *\([^ ]*\).*/\1/p')"
export ADMIN_TOTP="$(echo "$admin" | sed -n 's/.*TOTP secret: *\([^ ]*\).*/\1/p')"

# 2. old API: history, then the figures the old code shows
: > "$OUT/api-3391.log"; : > "$OUT/api-3392.log"
start_api "$OLD" 3391
run_ts 3391 test-37/part-d-seed.ts | tee "$OUT/seed.txt"
run_ts 3391 test-37/part-d-figures.ts before
stop_api

# 3. runbook: warehouse and unit backfills twice BEFORE the contract migrations (old image)
: > "$OUT/backfills.txt"
data_hash() { # every row of every table (the \restrict lines of pg_dump are random)
  docker exec t37-upg-db pg_dump -U erp --data-only $DBN | grep -v '^\\' | shasum | cut -c1-40
}
backfill() { # $1 = apps/api folder, $2 = cli. Fails when the second run changes any row.
  local dir=$1 cli=$2 first=
  for n in 1 2; do
    echo "== $cli, run $n"
    local args=()
    [ "$cli" = locations/commune-backfill.cli.js ] && args=(--out "$OUT/communes-$n-$$.csv")
    in_api "$dir" node "dist/$cli" ${args[@]+"${args[@]}"} 2>&1 | sed $'s/\x1b\\[[0-9;]*m//g' \
      | grep -v '^\[Nest\]' | sed "s|$OUT/||"
    [ $n = 1 ] && first=$(data_hash)
  done >> "$OUT/backfills.txt"
  if [ "$(data_hash)" = "$first" ]; then
    echo "second run of $cli changed 0 rows (same data hash)" | tee -a "$OUT/backfills.txt"
  else
    echo "second run of $cli CHANGED rows" | tee -a "$OUT/backfills.txt"; exit 1
  fi
}
backfill "$OLD/apps/api" stock/warehouse-backfill.cli.js
backfill "$OLD/apps/api" stock/unit-backfill.cli.js

# 4. the upgrade, then the backfills of the phases in between, twice
(cd "$ROOT/e2e" && DB=$OWNER_URL ./node_modules/.bin/tsx test-37/part-d-lock.ts)
backfill "$ROOT/apps/api" locations/commune-backfill.cli.js
backfill "$ROOT/apps/api" sales-force/posts-backfill.cli.js
rm -f "$OUT/communes-1-$$.csv" "$OUT/communes-2-$$.csv" # the reports hold client names: never kept

# 5. new API: figures again and the checks
start_api "$ROOT" 3392
run_ts 3392 test-37/part-d-figures.ts after
run_ts 3392 test-37/part-d-checks.ts | tee "$OUT/checks.txt"
stop_api
echo "part D done: $OUT"
