#!/usr/bin/env bash
# Tests infra/scripts/compare-dbs.sh against a real database.
#
#   OWNER_URL=postgresql://user:pass@host:port/erp_test infra/ci/compare-dbs-test.sh
#
# OWNER_URL is a database that already holds data (in CI: erp_test after `pnpm test`).
# The test:
#   1. copies it into a throwaway database erp_compare_<random> (pg_dump custom format
#      and pg_restore, schema and data);
#   2. compares the original with the copy: must exit 0;
#   3. adds 0.01 to one cached client balance of the copy: must exit 1 and name the check;
#   4. restores that balance, deletes one ledger row of the copy: must exit 1.
# The throwaway database is dropped on exit, whatever happens. Only the database this
# run created is dropped (the name is checked against the prefix and the random suffix).
#
# The client tools (psql, pg_dump, pg_restore) run from a postgres:18 image, because the
# runner's psql can be older than the server. Needs Docker. URLs go in with `-e NAME`.
set -euo pipefail

: "${OWNER_URL:?compare-dbs-test: OWNER_URL is not set}"
IMAGE="${CLIENT_IMAGE:-postgres:18}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SCRIPTS="$(cd "$HERE/../scripts" && pwd)"

# Split the URL: server part (everything before the database name) and database name.
BASE="${OWNER_URL%%\?*}"
SERVER="${BASE%/*}"
SRC_DB="${BASE##*/}"
[ -n "$SRC_DB" ] && [ "$SERVER" != "$BASE" ] || { echo "compare-dbs-test: OWNER_URL has no database name" >&2; exit 2; }

SUFFIX="$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n' | head -c 10)"
COPY_DB="erp_compare_${SUFFIX}"
SRC_URL="$SERVER/$SRC_DB"
COPY_URL="$SERVER/$COPY_DB"
ADMIN_URL="$SERVER/postgres"

# Docker Desktop (macOS) has no host network: reach the host by its alias there.
DOCKER_NET=(--network host)
if [ "$(uname -s)" = Darwin ]; then
  DOCKER_NET=(--add-host host.docker.internal:host-gateway)
  to_container() { sed -e 's#@localhost#@host.docker.internal#' -e 's#@127\.0\.0\.1#@host.docker.internal#' <<<"$1"; }
else
  to_container() { printf '%s\n' "$1"; }
fi
export C_SRC_URL C_COPY_URL C_ADMIN_URL
C_SRC_URL="$(to_container "$SRC_URL")"
C_COPY_URL="$(to_container "$COPY_URL")"
C_ADMIN_URL="$(to_container "$ADMIN_URL")"

# Runs a command in the client image. Names after "--" are the env vars to pass in.
client() {
  docker run --rm -i "${DOCKER_NET[@]}" -e C_SRC_URL -e C_COPY_URL -e C_ADMIN_URL \
    -v "$SCRIPTS:/scripts:ro" -v "$WORK:/work" "$IMAGE" "$@"
}

WORK="$(mktemp -d)"
created=0
cleanup() {
  local rc=$?
  # Drop only the database this run created.
  if [ "$created" = 1 ] && [[ "$COPY_DB" =~ ^erp_compare_[a-z0-9]{10}$ ]] && [ "$COPY_DB" = "erp_compare_${SUFFIX}" ]; then
    client bash -c "psql -X -q \"\$C_ADMIN_URL\" -c 'DROP DATABASE IF EXISTS \"$COPY_DB\" WITH (FORCE)'" >/dev/null 2>&1 \
      || echo "compare-dbs-test: could not drop $COPY_DB, drop it by hand" >&2
  fi
  rm -rf "$WORK"
  exit "$rc"
}
trap cleanup EXIT

sql() { # $1 = copy|src, $2 = SQL
  local var=C_COPY_URL
  [ "$1" = src ] && var=C_SRC_URL
  client bash -c "psql -X -q -At -v ON_ERROR_STOP=1 \"\$$var\" -c \"\$0\"" "$2"
}

# Runs compare-dbs.sh: SOURCE is the original, TARGET the copy. Output goes to $WORK/out.
compare() {
  client bash -c 'SOURCE_URL="$C_SRC_URL" TARGET_URL="$C_COPY_URL" /scripts/compare-dbs.sh' >"$WORK/out" 2>&1
}

fails=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; fails=$((fails + 1)); }

echo "== source $SRC_DB: checking that it holds data"
tenants="$(sql src 'SELECT count(*) FROM tenants')"
sales="$(sql src 'SELECT count(*) FROM client_ledger_entries')"
echo "tenants: $tenants, client ledger rows: $sales"
if [ "$tenants" -lt 1 ] || [ "$sales" -lt 1 ]; then
  echo "compare-dbs-test: the source database is empty; run pnpm test first" >&2
  exit 2
fi

echo "== copy into $COPY_DB (pg_dump custom format, schema and data)"
client bash -c "psql -X -q \"\$C_ADMIN_URL\" -v ON_ERROR_STOP=1 -c 'CREATE DATABASE \"$COPY_DB\"'"
created=1
client bash -c 'pg_dump --format=custom --no-owner --no-privileges -f /work/src.dump "$C_SRC_URL"'
client bash -c 'pg_restore --no-owner --no-privileges --exit-on-error -d "$C_COPY_URL" /work/src.dump'

echo "== 1. equal databases: expect exit 0"
if compare; then pass "equal copy gives exit 0"; else fail "equal copy did not give exit 0 (see output below)"; cat "$WORK/out"; fi

echo "== 2. one cached client balance +0.01: expect exit 1 naming client_balance"
# By primary key: an UPDATE gives the row a new ctid, so the undo below must find it by id.
balance_id="$(sql copy 'SELECT id FROM client_balances ORDER BY id LIMIT 1')"
sql copy "UPDATE client_balances SET balance = balance + 0.01 WHERE id = '$balance_id'" >/dev/null
if compare; then rc=0; else rc=$?; fi
if [ "$rc" = 1 ] && grep -q 'client_balance.*DIFF' "$WORK/out"; then
  pass "changed client balance gives exit 1 and names client_balance"
else
  fail "changed client balance: exit $rc (want 1 with a client_balance DIFF line)"; cat "$WORK/out"
fi
sql copy "UPDATE client_balances SET balance = balance - 0.01 WHERE id = '$balance_id'" >/dev/null
# The balance is back: only the ledger change below may show.

echo "== 3. one deleted ledger row: expect exit 1 naming client_ledger"
# The ledger is append-only by trigger; switch the triggers off on the copy only.
sql copy 'ALTER TABLE client_ledger_entries DISABLE TRIGGER USER' >/dev/null
sql copy 'DELETE FROM client_ledger_entries WHERE ctid = (SELECT ctid FROM client_ledger_entries LIMIT 1)' >/dev/null
if compare; then rc=0; else rc=$?; fi
if [ "$rc" = 1 ] && grep -q 'client_ledger.*DIFF' "$WORK/out" && ! grep -q 'client_balance.*DIFF' "$WORK/out"; then
  pass "deleted ledger row gives exit 1 and names client_ledger"
else
  fail "deleted ledger row: exit $rc (want 1 with a client_ledger DIFF line and no client_balance DIFF)"; cat "$WORK/out"
fi

echo
if [ "$fails" = 0 ]; then echo "compare-dbs-test: PASS"; else echo "compare-dbs-test: FAIL ($fails)"; exit 1; fi
