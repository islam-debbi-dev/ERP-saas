#!/usr/bin/env bash
# Moves the data of the Neon database into the stack database of this server.
# Runs on the VPS, from /srv/erp, as the deploy user:
#
#   /srv/erp/scripts/migrate-from-neon.sh [--env production|staging] [--dry-run] [--force-empty-target]
#
# It asks for the Neon owner URL (direct host, not the pooler, sslmode=require) with a
# hidden prompt. The URL is never an argument and never printed: it goes to the throwaway
# container by name (`docker run -e SOURCE_URL`).
#
# The work is done in a throwaway container of the stack's own Postgres image (same
# major as Neon, with wal-g) on the stack network. Its steps are in
# migrate-from-neon-steps.sh. Then, here: reconcile on the target and the final line.
#
#   --dry-run             steps 1 to 5 (checks, dump, copy to the bucket), no change to the target
#   --force-empty-target  allow a target that already has business rows: a full dump of it is
#                         taken, then it is emptied (you type the environment name to confirm)
#
# Exit code 0 only when the last line is "MIGRATION OK" (or "DRY RUN OK").
set -euo pipefail

ROOT="${ERP_ROOT:-/srv/erp}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ENV_NAME="production"
FORCE_EMPTY=0
DRY_RUN=0

STEP="arguments"
LOG=""
on_exit() {
  local rc=$?
  [ -z "$LOG" ] || rm -f "$LOG"
  if [ "$rc" -ne 0 ]; then echo "FAILED in step: $STEP (exit $rc)" >&2; fi
}
trap on_exit EXIT
step() {
  STEP="$*"
  echo "== $STEP"
}
die() {
  echo "ERROR: $*" >&2
  exit 1
}

# Any argument that looks like a URL is refused before anything else (it would be in the process list).
for a in "$@"; do
  case "$a" in
    *://*) die "no URL as an argument: the script asks for the Neon URL with a hidden prompt" ;;
  esac
done
while [ $# -gt 0 ]; do
  case "$1" in
    --env)
      [ $# -ge 2 ] || die "--env needs production or staging"
      ENV_NAME="$2"
      shift 2
      ;;
    --force-empty-target) FORCE_EMPTY=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    *) die "unknown argument. Usage: migrate-from-neon.sh [--env production|staging] [--dry-run] [--force-empty-target]" ;;
  esac
done
case "$ENV_NAME" in production | staging) ;; *) die "--env must be production or staging" ;; esac

PROJECT="erp-$ENV_NAME"
ENV_FILE="$ROOT/$ENV_NAME.env"

# ---------------------------------------------------------------------------------
step "1/11 preconditions on this server"
[ -f "$ENV_FILE" ] || die "missing $ENV_FILE"
mode="$(stat -c '%a' "$ENV_FILE" 2>/dev/null || stat -f '%Lp' "$ENV_FILE")"
[ "$mode" = 600 ] || die "$ENV_FILE must be chmod 600 (it is $mode)"
[ -f "$HERE/migrate-from-neon-steps.sh" ] && [ -f "$HERE/compare-dbs.sh" ] && [ -f "$HERE/lib-pg-url.sh" ] \
  || die "the helper scripts are missing next to this one ($HERE)"

NETWORK="${PROJECT}_default"
docker network inspect "$NETWORK" >/dev/null 2>&1 || die "network $NETWORK not found: is the $ENV_NAME stack up?"
db_container="$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=db" | head -n 1)"
[ -n "$db_container" ] || die "no running db container for $PROJECT"
health="$(docker inspect --format '{{.State.Health.Status}}' "$db_container")"
[ "$health" = healthy ] || die "the $ENV_NAME db is $health, not healthy"

# The stack's own image: same Postgres major as the running db, and it has wal-g.
image_prefix="$(grep -E '^IMAGE_PREFIX=' "$ENV_FILE" | tail -n 1 | cut -d= -f2-)"
postgres_tag="$(grep -E '^POSTGRES_TAG=' "$ENV_FILE" | tail -n 1 | cut -d= -f2- || true)"
[ -n "$image_prefix" ] || die "IMAGE_PREFIX is not set in $ENV_FILE"
IMAGE="$image_prefix/postgres:${postgres_tag:-18-walg-v3.0.10}"
echo "image: $IMAGE, network: $NETWORK"

# ---------------------------------------------------------------------------------
step "2/11 the Neon URL"
read -r -s -p 'Neon owner URL (direct host, sslmode=require): ' SOURCE_URL
echo
[ -n "$SOURCE_URL" ] || die "the URL is empty"
case "$SOURCE_URL" in postgres://* | postgresql://*) ;; *) die "the URL must start with postgresql://" ;; esac
case "$SOURCE_URL" in *sslmode=require*) ;; *) die "the URL needs sslmode=require" ;; esac
# Only the host part is checked: the pooler host has -pooler in its first label.
host_part="${SOURCE_URL#*@}"
host_part="${host_part%%/*}"
case "$host_part" in *-pooler*) die "that is the pooler host: use the direct host (no -pooler)" ;; esac
export SOURCE_URL

# ---------------------------------------------------------------------------------
step "3/11 does the target already have business rows?"
tenants="$(docker exec "$db_container" psql -U erp -d erp -X -At -c 'SELECT count(*) FROM tenants' </dev/null)"
echo "target tenants: $tenants"
FORCE_CONFIRMED=0
if [ "$tenants" -gt 0 ]; then
  [ "$FORCE_EMPTY" = 1 ] || die "the $ENV_NAME database already has $tenants tenant(s). Use --force-empty-target only if you mean to empty it."
  if [ "$DRY_RUN" = 0 ]; then
    read -r -p "This empties the $ENV_NAME database (a full dump of it is taken first). Type $ENV_NAME to continue: " answer
    [ "$answer" = "$ENV_NAME" ] || die "not confirmed"
    FORCE_CONFIRMED=1
  fi
fi

# ---------------------------------------------------------------------------------
step "4/11 steps 1 to 9 in the throwaway container"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
LOG="$(mktemp)"
umask 077
# --user makes the dump files belong to the deploy user. wal-g refuses to start for a uid
# without a passwd entry, so the host passwd file is mounted read-only.
docker run --rm -i \
  --network "$NETWORK" \
  --env-file "$ENV_FILE" \
  -e SOURCE_URL \
  -e "ENV_NAME=$ENV_NAME" -e "STAMP=$STAMP" -e "DUMP_DIR=$ROOT" \
  -e "FORCE_EMPTY=$FORCE_EMPTY" -e "FORCE_CONFIRMED=$FORCE_CONFIRMED" -e "DRY_RUN=$DRY_RUN" \
  -e HOME=/tmp \
  --user "$(id -u):$(id -g)" \
  -v "$ROOT:$ROOT" \
  -v /etc/passwd:/etc/passwd:ro \
  -v "$HERE:/scripts:ro" \
  --entrypoint bash \
  "$IMAGE" -s < "$HERE/migrate-from-neon-steps.sh" 2>&1 | tee "$LOG"

if [ "$DRY_RUN" = 1 ]; then
  grep -q '^DRY RUN OK' "$LOG" || die "the dry run did not finish"
  exit 0
fi
stats="$(grep '^STATS ' "$LOG" | tail -n 1 || true)"
[ -n "$stats" ] || die "the container did not report its statistics"
rows="$(echo "$stats" | sed -E 's/.*rows=([0-9]+).*/\1/')"
tables="$(echo "$stats" | sed -E 's/.*tables=([0-9]+).*/\1/')"
dump="$(echo "$stats" | sed -E 's/.*dump=(.*)$/\1/')"

# ---------------------------------------------------------------------------------
step "10/11 reconcile on the target"
tag_file="$ROOT/$ENV_NAME.current-tag"
[ -f "$tag_file" ] || die "missing $tag_file: deploy the $ENV_NAME stack first"
# Same variables as deploy.sh and docs/runbook.md ("Running compose by hand").
APP_TAG="$(cat "$tag_file")"
export APP_TAG STACK_NAME="$PROJECT" ENV_FILE
docker compose -p "$PROJECT" -f "$ROOT/deploy/compose.yml" --env-file "$ENV_FILE" \
  run --rm api node dist/reconcile/reconcile.cli.js 2>&1 | tee "$LOG"
grep -q 'Ledgers reconciled: no difference\.' "$LOG" || die "the reconcile did not say 'Ledgers reconciled: no difference.' (see above)"

step "11/11 done"
echo "MIGRATION OK: $rows rows in $tables tables, all sums equal, reconcile clean. Dump: $dump"
