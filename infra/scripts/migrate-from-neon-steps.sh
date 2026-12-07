#!/usr/bin/env bash
# Steps 1 to 9 of the move from Neon. Not run by hand: migrate-from-neon.sh feeds it to
# `bash -s` inside a throwaway container of the stack's own Postgres image, attached to
# the stack network, with the stack's env file loaded (POSTGRES_PASSWORD, WALG_*, AWS_*).
#
# Inputs (environment):
#   SOURCE_URL          Neon owner URL, set with `docker run -e SOURCE_URL` (never in an argument)
#   ENV_NAME            production | staging
#   FORCE_EMPTY         1 when --force-empty-target was given
#   FORCE_CONFIRMED     1 when the operator typed the environment name
#   DRY_RUN             1 for steps 1 to 5 only
#   STAMP               UTC date-time used in file names
#   DUMP_DIR            where the dump file goes (mounted from the host)
# The compare script is at /scripts/compare-dbs.sh.
set -euo pipefail

STEP="start"
WORK=""
on_exit() {
  local rc=$?
  [ -z "$WORK" ] || rm -rf "$WORK"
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

# shellcheck source=infra/scripts/lib-pg-url.sh
. /scripts/lib-pg-url.sh

: "${SOURCE_URL:?SOURCE_URL is not set}"
: "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is not in the env file}"
: "${ENV_NAME:?}" "${STAMP:?}" "${DUMP_DIR:?}"
FORCE_EMPTY="${FORCE_EMPTY:-0}"
FORCE_CONFIRMED="${FORCE_CONFIRMED:-0}"
DRY_RUN="${DRY_RUN:-0}"
DUMP="$DUMP_DIR/neon-final-$STAMP.dump"
WORK="$(mktemp -d)"

# The target is the stack db, as the owner (superuser of the stack's own cluster).
tgt() { PGHOST=db PGUSER=erp PGPASSWORD="$POSTGRES_PASSWORD" PGDATABASE=erp "$@" </dev/null; }
src() { pg_with_url "$SOURCE_URL" "$@" </dev/null; }
tgt_sql() { tgt psql -X -q -v ON_ERROR_STOP=1 -At "$@"; }
src_sql() { src psql -X -q -v ON_ERROR_STOP=1 -At "$@"; }

# ---------------------------------------------------------------------------------
step "1/9 preconditions"
tgt_sql -c 'SELECT 1' >/dev/null || die "the target database is not reachable from the throwaway container"
src_sql -c 'SELECT 1' >/dev/null || die "the source database is not reachable (check the URL, sslmode=require and the owner password)"
src_ver="$(src_sql -c 'SELECT version()')"
tgt_ver="$(tgt_sql -c 'SELECT version()')"
src_major=$(($(src_sql -c 'SHOW server_version_num') / 10000))
tgt_major=$(($(tgt_sql -c 'SHOW server_version_num') / 10000))
echo "source: $src_ver"
echo "target: $tgt_ver"
[ "$src_major" = "$tgt_major" ] || die "major versions differ (source $src_major, target $tgt_major); pg_dump and restore must match"

# ---------------------------------------------------------------------------------
step "2/9 the target must have no business rows"
tenants="$(tgt_sql -c 'SELECT count(*) FROM tenants')"
echo "target tenants: $tenants"
BACKUP_TARGET=0
if [ "$tenants" -gt 0 ]; then
  [ "$FORCE_EMPTY" = 1 ] || die "the target already has $tenants tenant(s). Use --force-empty-target only if you mean to empty it."
  if [ "$DRY_RUN" = 1 ]; then
    echo "dry run: the target would be emptied here (after a full dump of it)"
  else
    [ "$FORCE_CONFIRMED" = 1 ] || die "emptying a target that has data needs the typed confirmation"
    BACKUP_TARGET=1
  fi
fi

# ---------------------------------------------------------------------------------
step "3/9 _prisma_migrations must be the same on both sides"
q="SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name COLLATE \"C\""
src_sql -c "$q" > "$WORK/mig-source.txt"
tgt_sql -c "$q" > "$WORK/mig-target.txt"
if ! diff -u "$WORK/mig-source.txt" "$WORK/mig-target.txt" > "$WORK/mig.diff"; then
  echo "applied migrations differ (--- source, +++ target):"
  cat "$WORK/mig.diff"
  die "migrations differ: deploy the same version on the VPS (or fix Neon), then run again"
fi
echo "$(wc -l < "$WORK/mig-source.txt" | tr -d ' ') applied migrations, identical"

# ---------------------------------------------------------------------------------
step "4/9 dump the source (data only, public schema)"
umask 077
src pg_dump --format=custom --no-owner --no-acl --data-only --schema=public \
  --exclude-table=public._prisma_migrations --file="$DUMP"
chmod 600 "$DUMP"
echo "dump: $DUMP ($(du -h "$DUMP" | cut -f1), $(wc -c < "$DUMP" | tr -d ' ') bytes)"
entries="$(pg_restore --list "$DUMP" </dev/null | grep -c 'TABLE DATA' || true)"
[ "$entries" -gt 0 ] || die "the dump has no table data; stopping"
echo "table data entries in the dump: $entries"

# ---------------------------------------------------------------------------------
step "5/9 copy the dump to the backup bucket (neon-final/)"
# wal-g st put encrypts with WALG_LIBSODIUM_KEY like the backups. The path is relative to WALG_S3_PREFIX.
wal-g st put "$DUMP" "neon-final/$(basename "$DUMP")" </dev/null
echo "uploaded neon-final/$(basename "$DUMP")"

if [ "$DRY_RUN" = 1 ]; then
  step "dry run: counts that exist today (the target is not restored, so differences are expected)"
  TARGET_URL="postgresql://erp:${POSTGRES_PASSWORD}@db:5432/erp" bash /scripts/compare-dbs.sh | grep -E '^(check|rows|[0-9]+ checks)' | head -n 40 || true
  echo "DRY RUN OK: steps 1 to 5 done, nothing was changed on the target. Dump: $DUMP"
  exit 0
fi

# ---------------------------------------------------------------------------------
step "6/9 restore into the target"
if [ "$BACKUP_TARGET" = 1 ]; then
  before="$DUMP_DIR/target-before-$STAMP.dump"
  echo "full dump of the target before emptying it: $before"
  tgt pg_dump --format=custom --file="$before"
  chmod 600 "$before"
  [ "$(pg_restore --list "$before" </dev/null | wc -l)" -gt 10 ] || die "the target backup does not open; not emptying the target"
fi
# Reference rows may come from migrations: they are in the source too, so they are cleared first.
cat > "$WORK/truncate.sql" <<'SQL'
SELECT 'TRUNCATE TABLE ' || string_agg(format('%I.%I', schemaname, tablename), ', ') || ' RESTART IDENTITY CASCADE'
FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
\gexec
SQL
tgt_sql -f "$WORK/truncate.sql" >/dev/null
tgt pg_restore --data-only --disable-triggers --single-transaction --exit-on-error \
  --no-owner --dbname=erp "$DUMP"
echo "restored"

# ---------------------------------------------------------------------------------
step "7/9 sequences"
cat > "$WORK/seq-list.sql" <<'SQL'
SELECT n.nspname, t.relname, a.attname, format('%I.%I', sn.nspname, s.relname)
FROM pg_class s
JOIN pg_namespace sn ON sn.oid = s.relnamespace
JOIN pg_depend d ON d.objid = s.oid AND d.classid = 'pg_class'::regclass
                AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('a', 'i')
JOIN pg_class t ON t.oid = d.refobjid
JOIN pg_namespace n ON n.oid = t.relnamespace
JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = d.refobjsubid
WHERE s.relkind = 'S' AND n.nspname = 'public'
ORDER BY 1, 2, 3
SQL
seq_list="$(tgt_sql -f "$WORK/seq-list.sql")"
seq_count=0
while IFS='|' read -r nsp tbl col seqname; do
  [ -n "$nsp" ] || continue
  tgt_sql -c "SELECT setval('$seqname', COALESCE((SELECT max(\"$col\") FROM \"$nsp\".\"$tbl\"), 1), EXISTS (SELECT 1 FROM \"$nsp\".\"$tbl\"))" >/dev/null
  seq_count=$((seq_count + 1))
done <<< "$seq_list"
echo "sequences reset: $seq_count"

# ---------------------------------------------------------------------------------
step "8/9 row-level security and grants"
# Same query as apps/api/test/rls.int-spec.ts. platform_audit_logs is system-only.
cat > "$WORK/rls.sql" <<'SQL'
SELECT c.relname
FROM information_schema.columns col
JOIN pg_namespace n ON n.nspname = col.table_schema
JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = col.table_name
WHERE col.table_schema = 'public' AND col.column_name = 'tenantId' AND c.relkind IN ('r', 'p')
  AND (NOT c.relrowsecurity
       OR NOT EXISTS (SELECT 1 FROM pg_policies p
                      WHERE p.schemaname = n.nspname AND p.tablename = c.relname
                        AND p.policyname = CASE WHEN c.relname = 'platform_audit_logs'
                                                THEN 'system_only' ELSE 'tenant_isolation' END))
ORDER BY c.relname
SQL
missing_rls="$(tgt_sql -f "$WORK/rls.sql")"
[ -z "$missing_rls" ] || die "tables without row-level security or their policy: $(echo "$missing_rls" | tr '\n' ' ')"
echo "every table with a tenantId column has RLS and its policy"
[ "$(tgt_sql -c "SELECT count(*) FROM pg_roles WHERE rolname = 'erp_app'")" = 1 ] || die "the role erp_app does not exist on the target"
# The RLS migration grants SELECT, INSERT, UPDATE, DELETE on all tables and USAGE, SELECT on all
# sequences of public. The platform_* tables are included: their system_only policy is the guard.
cat > "$WORK/grants.sql" <<'SQL'
SELECT 'table ' || c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> '_prisma_migrations'
  AND NOT (has_table_privilege('erp_app', c.oid, 'SELECT') AND has_table_privilege('erp_app', c.oid, 'INSERT')
       AND has_table_privilege('erp_app', c.oid, 'UPDATE') AND has_table_privilege('erp_app', c.oid, 'DELETE'))
UNION ALL
SELECT 'sequence ' || c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'S'
  AND NOT (has_sequence_privilege('erp_app', c.oid, 'USAGE') AND has_sequence_privilege('erp_app', c.oid, 'SELECT'))
ORDER BY 1
SQL
missing_grants="$(tgt_sql -f "$WORK/grants.sql")"
[ -z "$missing_grants" ] || die "erp_app lacks privileges on: $(echo "$missing_grants" | tr '\n' ' ')"
echo "erp_app has its grants on every table and sequence"

# ---------------------------------------------------------------------------------
step "9/9 compare source and target (row counts, ledgers, balances)"
if ! TARGET_URL="postgresql://erp:${POSTGRES_PASSWORD}@db:5432/erp" bash /scripts/compare-dbs.sh; then
  echo "DIFFERENCES: do not switch DNS. Rollback: ALTER ROLE erp_app LOGIN on Neon." >&2
  exit 1
fi
cat > "$WORK/stats.sql" <<'SQL'
SELECT coalesce(sum((xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.%I', c.relname), false, true, '')))[1]::text::bigint), 0) || ' ' || count(*)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> '_prisma_migrations'
SQL
read -r rows tables < <(tgt_sql -f "$WORK/stats.sql")
echo "STATS rows=$rows tables=$tables dump=$DUMP"
