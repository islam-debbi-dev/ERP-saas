# Audit 02, part B: the environment every suite of part B runs in (source it from e2e/).
N22=$(npx -y node@22 -p process.execPath)
export PATH="$(dirname "$N22"):$PATH"
export API="${API:-http://localhost:3003}"
export WEB="${WEB:-http://localhost:3005}"
export DB="${DB:-postgresql://erp:erp@localhost:5432/erp_audit02}"
export AUDIT_RUN=audit-02
# One JWT secret for the audited API and for the tokens auth.ts signs itself: source this
# file before starting the API (map-stack.sh reads it).
export E2E_JWT_ACCESS_SECRET="${E2E_JWT_ACCESS_SECRET:-audit02-local-only-secret-0123456789abcdef}"
