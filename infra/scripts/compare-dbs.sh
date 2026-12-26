#!/usr/bin/env bash
# Compares two ERP databases, source and target, and prints one table:
#   check | source | target | OK/DIFF
# Used by migrate-from-neon.sh after the restore, and by the CI test of the compare.
#
#   SOURCE_URL=... TARGET_URL=... compare-dbs.sh
#
# The two URLs come from the environment only (never an argument, so they are not in
# a process list or in shell history) and are never printed. lib-pg-url.sh splits them
# into PG* variables, so psql is started without the URL in its argument list.
#
# What is compared (same SQL on both sides, every value as text, so decimals are exact):
#   1. the row count of every table of the public schema except _prisma_migrations
#      (a table that exists on one side only is a DIFF);
#   2. every ledger and every cached balance, globally and per tenant: row count, sum
#      and an md5 of every (row id, value) pair, so two errors cannot cancel out.
#      A per-tenant difference is reported with its tenant id.
#
# Exit code: 0 all equal, 1 at least one DIFF, 2 usage or connection error.
set -euo pipefail

if [ $# -gt 0 ]; then
  for a in "$@"; do
    case "$a" in
      *://*) echo "compare-dbs: pass SOURCE_URL and TARGET_URL in the environment, not as arguments" >&2; exit 2 ;;
    esac
  done
  echo "compare-dbs: takes no arguments; set SOURCE_URL and TARGET_URL in the environment" >&2
  exit 2
fi
: "${SOURCE_URL:?compare-dbs: SOURCE_URL is not set}"
: "${TARGET_URL:?compare-dbs: TARGET_URL is not set}"
command -v psql >/dev/null || { echo "compare-dbs: psql is not installed" >&2; exit 2; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=infra/scripts/lib-pg-url.sh
. "$HERE/lib-pg-url.sh"

# Runs psql against one side. $1 = source|target, the rest are psql arguments.
side_psql() {
  local side="$1"
  shift
  if [ "$side" = source ]; then
    pg_with_url "$SOURCE_URL" psql -X -q -v ON_ERROR_STOP=1 -At -F $'\t' "$@"
  else
    pg_with_url "$TARGET_URL" psql -X -q -v ON_ERROR_STOP=1 -At -F $'\t' "$@"
  fi
}

client_major="$(psql --version | grep -oE '[0-9]+' | head -n 1)"
for side in source target; do
  if ! major="$(side_psql "$side" -c 'SHOW server_version_num' 2>"$WORK/err")"; then
    echo "compare-dbs: cannot connect to the $side database (check the URL, the network and sslmode)" >&2
    head -n 2 "$WORK/err" >&2
    exit 2
  fi
  major=$((major / 10000))
  if [ "$client_major" -lt "$major" ]; then
    echo "compare-dbs: psql $client_major is older than the $side server ($major); use a newer client" >&2
    exit 2
  fi
done

cat > "$WORK/compare.sql" <<'SQL'
-- Row count of every table of the public schema (except _prisma_migrations).
SELECT 'count', c.relname, '-',
       (xpath('/row/c/text()',
              query_to_xml(format('SELECT count(*) AS c FROM public.%I', c.relname), false, true, '')))[1]::text,
       '-', '-'
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> '_prisma_migrations'
ORDER BY c.relname;

-- Ledgers and cached balances. Every family gives (name, tenant, row key, value).
-- Per (family, tenant) and per family overall: rows, sum, md5 of "key=value" pairs.
WITH f(name, tenant, k, v) AS (
  -- client account: ledger and cached balance
  SELECT 'client_ledger', "tenantId", id::text, amount FROM client_ledger_entries
  UNION ALL SELECT 'client_balance', "tenantId", "clientId"::text, balance FROM client_balances
  -- supplier account: ledger and cached balance, in DZD and in the supplier currency
  UNION ALL SELECT 'supplier_ledger', "tenantId", id::text, amount FROM supplier_ledger_entries
  UNION ALL SELECT 'supplier_ledger_currency', "tenantId", id::text, COALESCE("amountCurrency", 0) FROM supplier_ledger_entries
  UNION ALL SELECT 'supplier_balance', "tenantId", "supplierId"::text, balance FROM supplier_balances
  UNION ALL SELECT 'supplier_balance_currency', "tenantId", "supplierId"::text, "balanceCurrency" FROM supplier_balances
  -- stock: movements, cached stock per product, per dépôt and per vehicle (vehicles are warehouses)
  UNION ALL SELECT 'stock_ledger', "tenantId", id::text, "qtyBase" FROM stock_movements
  UNION ALL SELECT 'stock_product', "tenantId", "productId"::text, "qtyBase" FROM product_stocks
  UNION ALL SELECT 'stock_warehouse', "tenantId", "warehouseId"::text || ':' || "productId"::text, "qtyBase" FROM warehouse_stocks
  -- packaging (emballages): ledger and cached balance per client and packaging type
  UNION ALL SELECT 'packaging_ledger', "tenantId", id::text, qty FROM client_packaging_entries
  UNION ALL SELECT 'packaging_balance', "tenantId", "clientId"::text || ':' || "packagingTypeId"::text, balance FROM client_packaging_balances
  -- supplier packaging (phase 49): ledger and cached count per supplier and packaging type
  UNION ALL SELECT 'supplier_packaging_ledger', "tenantId", id::text, qty FROM supplier_packaging_entries
  UNION ALL SELECT 'supplier_packaging_balance', "tenantId", "supplierId"::text || ':' || "packagingTypeId"::text, balance FROM supplier_packaging_balances
  -- treasury (trésorerie): movements and cached balance per cash account
  UNION ALL SELECT 'cash_ledger', "tenantId", id::text, amount FROM cash_movements
  UNION ALL SELECT 'cash_balance', "tenantId", "cashAccountId"::text, balance FROM cash_account_balances
  -- HR: employee account (avances, salary owed) and leave days
  UNION ALL SELECT 'employee_ledger', "tenantId", id::text, amount FROM employee_ledger_entries
  UNION ALL SELECT 'employee_advance_balance', "tenantId", "employeeId"::text, "advanceBalance" FROM employee_balances
  UNION ALL SELECT 'employee_salary_due_balance', "tenantId", "employeeId"::text, "salaryDue" FROM employee_balances
  UNION ALL SELECT 'leave_ledger', "tenantId", id::text, days FROM leave_entries
  UNION ALL SELECT 'employee_leave_balance', "tenantId", "employeeId"::text, "leaveDays" FROM employee_balances
)
SELECT 'ledger', name, COALESCE(tenant::text, '*'), count(*)::text,
       COALESCE(sum(v), 0)::text,
       md5(COALESCE(string_agg(k || '=' || v::text, ',' ORDER BY k), ''))
FROM f
GROUP BY GROUPING SETS ((name, tenant), (name))
ORDER BY 2, 3;
SQL

for side in source target; do
  if ! side_psql "$side" -f "$WORK/compare.sql" > "$WORK/$side.raw" 2>"$WORK/err"; then
    echo "compare-dbs: the comparison query failed on the $side database:" >&2
    grep -E '^ERROR|^psql: error' "$WORK/err" | head -n 3 >&2 || true
    exit 2
  fi
  LC_ALL=C sort "$WORK/$side.raw" > "$WORK/$side.txt"
done

# Union of the keys (kind, name, tenant) of both sides, in a stable order.
cut -f1-3 "$WORK/source.txt" "$WORK/target.txt" | LC_ALL=C sort -u > "$WORK/keys.txt"

# Pass 1 loads the source, pass 2 the target, pass 3 walks the keys.
# Overall rows (tenant "*") are always printed; per-tenant rows only when they differ.
rc=0
awk -F'\t' '
  function shown(s,   p) {
    split(s, p, SUBSEP)
    return p[2] == "-" ? p[1] : "n=" p[1] " sum=" p[2] " md5=" substr(p[3], 1, 8)
  }
  FILENAME == ARGV[1] { src[$1 FS $2 FS $3] = $4 SUBSEP $5 SUBSEP $6; next }
  FILENAME == ARGV[2] { tgt[$1 FS $2 FS $3] = $4 SUBSEP $5 SUBSEP $6; next }
  BEGIN { printf "%-60s | %-48s | %-48s | %s\n", "check", "source", "target", "result" }
  {
    k = $1 FS $2 FS $3
    s = (k in src) ? src[k] : "missing"
    t = (k in tgt) ? tgt[k] : "missing"
    ok = (s == t)
    total++
    if (!ok) diffs++
    if ($1 == "ledger" && $3 != "*") tenantRows++
    name = $2
    if ($1 == "count") name = "rows " $2
    if ($1 == "ledger" && $3 == "*") name = "all tenants " $2
    if ($1 == "ledger" && $3 != "*") name = $2 " tenant " $3
    if (ok && $1 == "ledger" && $3 != "*") next
    printf "%-60s | %-48s | %-48s | %s\n", name, (s == "missing" ? s : shown(s)), (t == "missing" ? t : shown(t)), (ok ? "OK" : "DIFF")
  }
  END {
    printf "\n%d checks (%d per-tenant ledger rows among them), %d DIFF\n", total, tenantRows, diffs
    exit diffs > 0 ? 1 : 0
  }
' "$WORK/source.txt" "$WORK/target.txt" "$WORK/keys.txt" || rc=$?
exit "$rc"
