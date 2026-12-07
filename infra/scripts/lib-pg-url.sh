#!/usr/bin/env bash
# Sourced by compare-dbs.sh and migrate-from-neon.sh. Not run on its own.
#
# psql and pg_dump only expand a connection URL when it is an argument, and an
# argument shows up in the process list. pg_with_url takes the URL from a variable,
# splits it, and runs the command with PGHOST, PGUSER, PGPASSWORD... in its
# environment (a subshell export, so nothing lands in an argument list).
#
#   pg_with_url "$SOURCE_URL" psql -c 'SELECT 1'
#
# Accepted: postgresql://user:password@host[:port]/dbname[?sslmode=...&channel_binding=...]
# The user and the password may be percent-encoded.

pg_url_decode() {
  printf '%b' "${1//%/\\x}"
}

# Returns 0 when the URL has the shape above. Never prints the URL.
pg_url_valid() {
  local re='^postgres(ql)?://([^:@/]+)(:([^@]*))?@([^:/?]+)(:([0-9]+))?/([^?]+)(\?(.*))?$'
  [[ "$1" =~ $re ]]
}

pg_with_url() {
  local url="$1"
  shift
  local re='^postgres(ql)?://([^:@/]+)(:([^@]*))?@([^:/?]+)(:([0-9]+))?/([^?]+)(\?(.*))?$'
  [[ "$url" =~ $re ]] || {
    echo "not a valid postgresql:// URL (the value is not shown)" >&2
    return 97
  }
  local user pass host port db query
  user="$(pg_url_decode "${BASH_REMATCH[2]}")"
  pass="$(pg_url_decode "${BASH_REMATCH[4]}")"
  host="${BASH_REMATCH[5]}"
  port="${BASH_REMATCH[7]:-5432}"
  db="$(pg_url_decode "${BASH_REMATCH[8]}")"
  query="${BASH_REMATCH[10]:-}"
  (
    export PGUSER="$user" PGPASSWORD="$pass" PGHOST="$host" PGPORT="$port" PGDATABASE="$db"
    export PGCONNECT_TIMEOUT=15
    local pair
    local IFS='&'
    for pair in $query; do
      case "$pair" in
        sslmode=*) export PGSSLMODE="${pair#*=}" ;;
        channel_binding=*) export PGCHANNELBINDING="${pair#*=}" ;;
        '') ;;
        *) echo "unsupported URL parameter: ${pair%%=*}" >&2; exit 97 ;;
      esac
    done
    exec "$@"
  )
}
