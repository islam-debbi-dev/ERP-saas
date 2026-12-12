#!/bin/sh
# Starts the BUILT api for the SVP activity seed, on the local database only: the fake clock,
# raised rate limits and a 12 h access token. Build first: pnpm build
# Stop it (Ctrl-C) once the seed is done.
set -eu
cd "$(dirname "$0")/../.."
SVP_FAKE_CLOCK=1 \
RATE_LIMIT_PER_MINUTE=1000000 \
RATE_LIMIT_AUTH_PER_MINUTE=100000 \
ACCESS_TOKEN_TTL_SECONDS=43200 \
LOG_LEVEL="${LOG_LEVEL:-warn}" \
exec node -r ./prisma/seed-svp/fake-clock.cjs dist/main.js
