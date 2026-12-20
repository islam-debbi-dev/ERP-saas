#!/usr/bin/env bash
# Rehearsal of the fiscal backfill step of deploy.sh with a stubbed `docker` (phase 45, F3).
# No container, no network: the stub records every call and plays one scenario per case.
#   bash infra/deploy/scripts/deploy-backfill.test.sh
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY="$HERE/deploy.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

mkdir -p "$WORK/bin" "$WORK/root"
echo "APP_ENV=staging" > "$WORK/root/staging.env"
# The stub: appends its arguments to $CALLS and answers by what was asked.
cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
echo "$*" >> "$CALLS"
case "$*" in
  *"fiscal-backfill node dist/fiscal/fiscal-backfill.cli.js --check"*)
    [ "${CHECK_FAILS:-0}" = "1" ] && { echo "boom" >&2; exit 1; }
    [ "${CHECK_NO_LINE:-0}" = "1" ] && { echo "no count here"; exit 0; }
    echo "tenant-1: 3 without a journal line"
    echo "FISCAL_BACKFILL_MISSING=${MISSING:-0}"
    ;;
  *"run --rm -T fiscal-backfill") [ "${BACKFILL_FAILS:-0}" = "1" ] && exit 1; echo "Fiscal backfill: done" ;;
esac
exit 0
STUB
chmod +x "$WORK/bin/docker"

fail=0
run_case() { # name, expected exit (0 or nonzero), env assignments...
  local name="$1" want="$2"; shift 2
  : > "$WORK/calls"
  env "$@" CALLS="$WORK/calls" ERP_ROOT="$WORK/root" SKIP_PULL=1 PATH="$WORK/bin:$PATH" \
    bash "$DEPLOY" staging abc1234 > "$WORK/out" 2>&1
  local code=$?
  if [ "$want" = "0" ] && [ "$code" != "0" ]; then echo "FAIL $name: exit $code"; cat "$WORK/out"; fail=1; return 1; fi
  if [ "$want" != "0" ] && [ "$code" = "0" ]; then echo "FAIL $name: expected a failure"; fail=1; return 1; fi
  return 0
}
called() { grep -q -- "$1" "$WORK/calls"; }
expect_called() { called "$1" || { echo "FAIL $2: expected a call matching: $1"; cat "$WORK/calls"; fail=1; }; }
expect_not_called() { called "$1" && { echo "FAIL $2: unexpected call matching: $1"; cat "$WORK/calls"; fail=1; }; return 0; }
line_of() { grep -n -- "$1" "$WORK/calls" | head -1 | cut -d: -f1; }

# 1. Nothing missing: the api is never stopped, the backfill never runs for real.
if run_case "nothing missing" 0 MISSING=0; then
  expect_called "--check" "nothing missing"
  expect_not_called " stop api" "nothing missing"
  expect_not_called "run --rm -T fiscal-backfill$" "nothing missing"
  expect_called "up -d --wait --remove-orphans" "nothing missing"
fi

# 2. Something missing: stop api, backfill, then up, in that order.
if run_case "missing" 0 MISSING=7; then
  expect_called " stop api" "missing"
  expect_called "run --rm -T fiscal-backfill$" "missing"
  s="$(line_of ' stop api')"; b="$(line_of 'run --rm -T fiscal-backfill$')"; u="$(line_of 'up -d --wait --remove-orphans')"
  { [ -n "$s" ] && [ -n "$b" ] && [ -n "$u" ] && [ "$s" -lt "$b" ] && [ "$b" -lt "$u" ]; } \
    || { echo "FAIL missing: order stop($s) < backfill($b) < up($u)"; fail=1; }
  expect_not_called " start api" "missing"
fi

# 3. The backfill fails: the old api is started again, the deploy fails, nothing is brought up.
if run_case "backfill fails" nonzero MISSING=7 BACKFILL_FAILS=1; then
  expect_called " stop api" "backfill fails"
  expect_called " start api" "backfill fails"
  expect_not_called "up -d --wait --remove-orphans" "backfill fails"
fi

# 4. The check itself fails, or prints no count: the deploy stops and the api is not touched.
if run_case "check fails" nonzero CHECK_FAILS=1; then
  expect_not_called " stop api" "check fails"
  expect_not_called "up -d --wait --remove-orphans" "check fails"
fi
if run_case "no count" nonzero CHECK_NO_LINE=1; then
  expect_not_called " stop api" "no count"
  expect_not_called "up -d --wait --remove-orphans" "no count"
fi

[ "$fail" = "0" ] && echo "deploy backfill step: all cases passed"
exit "$fail"
