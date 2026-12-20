#!/usr/bin/env bash
# Deploys one image tag to one environment on the VPS:
#   pull → database up → migrate (as the owner) → fiscal backfill (only when something is
#   missing) → api + web up → wait healthy.
# Migrations are backward compatible (CI checks it), so the old api keeps working
# while they run and a rollback never needs a down-migration.
# The fiscal backfill (phase 45, F3) journals the documents made before the fiscal journal
# existed, in number order. The old api would write new documents while it runs, so when the
# check finds something missing the api is stopped (its container is kept) for the backfill
# and the new one starts after. If the backfill fails the old api is started again and the
# deploy fails. Once it has run, the check finds nothing and the api is never stopped.
#
#   /srv/erp/deploy/scripts/deploy.sh staging 3f2c1ab
set -euo pipefail
ENV_NAME="${1:?usage: deploy.sh <staging|production> <tag>}"
TAG="${2:?usage: deploy.sh <staging|production> <tag>}"
ROOT="${ERP_ROOT:-/srv/erp}"
ENV_FILE="$ROOT/$ENV_NAME.env"
[ -f "$ENV_FILE" ] || { echo "missing $ENV_FILE" >&2; exit 1; }

PROJECT="erp-$ENV_NAME"
# STACK_NAME names the network aliases Caddy routes to (erp-<env>-api, erp-<env>-web).
export APP_TAG="$TAG" ENV_FILE STACK_NAME="$PROJECT"
compose=(docker compose -p "$PROJECT" -f "$ROOT/deploy/compose.yml" --env-file "$ENV_FILE")
profiles=()
grep -qE '^LOGTAIL_TOKEN=.+' "$ENV_FILE" && profiles=(--profile logs)

docker network create erp-edge >/dev/null 2>&1 || true
current="$(cat "$ROOT/$ENV_NAME.current-tag" 2>/dev/null || true)"

echo "== $PROJECT: deploying $TAG (current: ${current:-none})"
# SKIP_PULL=1: images built on this machine (local rehearsal of a deploy).
[ "${SKIP_PULL:-}" = "1" ] || "${compose[@]}" pull api web migrate
"${compose[@]}" up -d --wait db
"${compose[@]}" --profile migrate run --rm migrate

# --check writes nothing; its last line is FISCAL_BACKFILL_MISSING=<n>. No parseable count
# means no decision: the deploy stops here, nothing was stopped yet.
if ! check_out="$("${compose[@]}" --profile migrate run --rm -T fiscal-backfill node dist/fiscal/fiscal-backfill.cli.js --check)"; then
  echo "$check_out" >&2
  echo "== fiscal backfill check failed: deploy stopped, the running api was not touched" >&2
  exit 1
fi
echo "$check_out"
missing="$(printf '%s\n' "$check_out" | sed -n 's/^FISCAL_BACKFILL_MISSING=\([0-9][0-9]*\)$/\1/p' | tail -n 1)"
if [ -z "$missing" ]; then
  echo "$check_out" >&2
  echo "== fiscal backfill check printed no FISCAL_BACKFILL_MISSING line: deploy stopped" >&2
  exit 1
fi
if [ "$missing" -gt 0 ]; then
  echo "== fiscal backfill: $missing document(s) without a journal line, stopping the api for it"
  "${compose[@]}" stop api
  if ! "${compose[@]}" --profile migrate run --rm -T fiscal-backfill; then
    echo "== fiscal backfill FAILED: starting the previous api again" >&2
    "${compose[@]}" start api || true
    exit 1
  fi
fi
"${compose[@]}" ${profiles[@]+"${profiles[@]}"} up -d --wait --remove-orphans

[ -n "$current" ] && [ "$current" != "$TAG" ] && echo "$current" > "$ROOT/$ENV_NAME.previous-tag"
echo "$TAG" > "$ROOT/$ENV_NAME.current-tag"
echo "== $PROJECT: $TAG is live"
