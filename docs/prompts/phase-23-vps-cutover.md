Read AGENTS.md, docs/architecture.md and docs/runbook.md fully before doing anything. Then read `infra/deploy/` (compose, Caddy, scripts), `infra/postgres/`, `infra/scripts/`, `.github/workflows/deploy.yml`, `apps/api/src/config/app-config.ts`, `apps/api/Dockerfile`, `apps/web/Dockerfile`, `apps/web/vercel.json` and `apps/mobile/lib/core/config/app_env.dart`.

## Task: Phase 23 (v2, checked against main at 696dd7d) — Move production from Vercel + Neon to the VPS

Branch: `phase-23-vps-cutover`. Phases 1–41c are merged (52 migrations). No new business feature: this phase makes the phase 12 VPS stack current and moves the live data onto it without losing one row. From this phase on, the VPS is the only production target, and `deploy.sh` runs `prisma migrate deploy` itself (no more manual `db:deploy` on Neon).

Why now: Vercel Hobby is not for commercial use, PDFs on Vercel use a serverless Chromium, in-process jobs (`ReconcileService`, `ImportFilesJanitor`) need a long-running process, and phases 27–28 add scheduled WhatsApp jobs.

### The VPS (decided by islam 2026-12-06)
- **Contabo**, 4 vCPU / 8 GB RAM / 100 GB SSD, **Ubuntu 24.04**. Domain **debvora.com**, DNS on **Cloudflare**.
- Hosts: `app.debvora.com` (production) and `staging.debvora.com`. Both stacks (staging + production) run on this VPS, as the runbook says; web **and** API move off Vercel.
- **Cloudflare DNS records start "DNS only" (grey cloud)** so Caddy gets its Let's Encrypt certificates directly. Turning the orange cloud on later (SSL mode *Full (strict)*, Caddy then trusts Cloudflare's IP ranges for `X-Forwarded-For` and `TRUST_PROXY` becomes 2) is parked: write the steps in the runbook, don't do it now.
- **Backups go to Cloudflare R2** (another provider than Contabo): one private bucket `erp-backups`, an R2 API token limited to that bucket (object read + write), bucket lock / retention rule on if available. In `env.example` show the R2 values: `AWS_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`, `AWS_REGION=auto`, `AWS_S3_FORCE_PATH_STYLE=true`. Keep the Backblaze lines as a commented alternative.
- Contabo sends a root **password** by e-mail: the first step of the runbook is to add islam's SSH key and turn password login off (Part A 7). Contabo has no default firewall in front of the VPS: ufw is the only one, so check `docker` does not publish anything but Caddy's 80/443 (Docker bypasses ufw for published ports).
- Size Postgres for two stacks on 8 GB (each: `shared_buffers=1GB`, `effective_cache_size=3GB`, `work_mem=8MB`, `max_connections=100`; staging can be half). Write the numbers in the runbook.

### Part A — make the VPS stack current (code, one commit each)
1. **Env drift.** These are read by `app-config.ts` but missing from `infra/deploy/env.example` and from the `api` service in `infra/deploy/compose.yml`: `SECRETS_ENCRYPTION_KEY`, `DEPLOYMENT_MODE` (`saas`), `AI_MAX_OUTPUT_TOKENS`, `RATE_LIMIT_ASSISTANT_PER_MINUTE`, `ACCESS_TOKEN_TTL_SECONDS`, `REFRESH_TOKEN_TTL_DAYS`, `REFRESH_REUSE_GRACE_SECONDS`, `SENTRY_RELEASE` (= the git sha, set by deploy.sh). Add each with a one-line comment (optional ones with the code default). Do **not** pass `AI_PROVIDER/AI_MODEL/AI_API_KEY/AI_BASE_URL` in production (the platform config row is used). Re-run the diff yourself: every key of the config schema is either in compose or listed in the runbook as "dev only".
   - **`SECRETS_ENCRYPTION_KEY` must be the exact value that is on the Vercel API today**, or the AI key saved in the DB can't be decrypted. Runbook: copy it from Vercel → Settings → Environment Variables, never generate a new one.
2. **Web image drift.** `apps/web/Dockerfile` has no build args for `NEXT_PUBLIC_MAP_TILE_URL` and `NEXT_PUBLIC_MAP_TILE_ATTRIBUTION` (client map, phase 35). Add them as `ARG`s fed from repository variables in `deploy.yml`, defaulting to what the code falls back to. Check every other `NEXT_PUBLIC_*` the web reads.
3. **noindex everywhere (islam decided 2026-12-05: no public site, nothing indexed).** If the noindex PR is not merged yet, do it here: `X-Robots-Tag "noindex, nofollow, noarchive"` on **both** Caddy hosts (today only staging has it), the same header from the API, `apps/web/src/app/robots.ts` returning `Disallow: /`, and `<meta name="robots" content="noindex,nofollow">` in the root layout. Test: the header is on `/`, `/login`, `/api/health` and a share-link page.
4. **compose still runs everything:** Chromium PDFs (`CHROMIUM_PATH` is baked in the api image: render one facture in the container), the share-link public route through Caddy, the super-admin CLI (`docker compose run --rm api node dist/... admin:create`: write the exact command in the runbook), the reconcile CLI. Imports are stored in the DB (`fileData Bytes`), so no upload volume is needed: confirm and say so.
5. **Jobs on one process only.** Add `runExclusive(name, fn)` (shared helper, `pg_try_advisory_lock(hashtext(name))` on the owner connection, released in `finally`, skips when held). Use it for `ImportFilesJanitor` (today a bare `setInterval`) and for the nightly reconcile (keep its existing xact lock inside). Future jobs (27, 28) must use it.
6. **Postgres image.** Enable `pg_stat_statements` + `log_min_duration_statement=500ms`; runbook section "Slow queries" (top 20 by total time, `EXPLAIN (ANALYZE, BUFFERS)`, every new index starts with `tenantId`). Set the memory numbers of the VPS section above per stack (compose `command:` from env vars, staging smaller).
   - **Postgres major version.** Check Neon's version first (`SELECT version();`). If Neon is 17, move the VPS image to `postgres:17-bookworm` (same WAL-G version) now, while the VPS DB is empty: restoring a 17 dump into 16 is not supported. Bump `POSTGRES_TAG` and the CI drill accordingly.
7. **Server hardening** in `bootstrap-server.sh`: SSH key only (`PasswordAuthentication no`, `PermitRootLogin prohibit-password`), `fail2ban` for sshd, unattended security upgrades on, a 2 GB swap file, Docker log rotation (already per service). Postgres port is never published (keep it that way; a comment in compose says why).
8. **Old clients keep working.**
   - Debvora (`app_env.dart`): `productionApiUrl` becomes `https://app.debvora.com/api`. Release a new APK after cut-over.
   - The **Vercel API project** is not deleted: after cut-over its `apps/api/vercel.json` becomes a pure rewrite `/(.*) → https://app.debvora.com/api/$1` (no DB, no code runs), so phones still on the old APK keep working. Remove it 60 days later (parked).
   - The **Vercel web project** gets a 308 redirect to `https://app.debvora.com`.
   - Write these two `vercel.json` versions in the runbook (applied on cut-over night, not merged before).
9. README + runbook say production is the VPS; the "Migrations on Neon" section becomes history. `pricing` / memory notes are not your job.

**Parked (not in this phase, list under "Parked ideas"):** RLS per transaction + PgBouncer (needed only around 50 active companies; today `tenant-pool.ts` uses session `set_config(..., false)`, fine with no pooler), Redis cache and the job queue (islam's next step after the VPS: only when 27/28 need a queue or a real slowness is measured), second VPS / HA, CDN, Kubernetes.

### Part B — the data move (script + runbook, no app code)
Write `infra/scripts/migrate-from-neon.sh` and a runbook section "Move from Neon to the VPS". It runs **on the VPS**, inside a throwaway `postgres:<Neon major>` container attached to the production stack network, so `pg_dump` matches the source version. It must:
- read `SOURCE_URL` with `read -s` (Neon, **direct non-pooler host, owner role**, `sslmode=require`), never from an argument or shell history; refuse to run if the target `erp` DB already has business rows unless `--force-empty-target` (it then drops and recreates the schema);
- compare `_prisma_migrations` (applied, not rolled back) on both sides; abort on any difference. The target is created by the first `deploy.sh` (migrations applied, no data);
- `pg_dump --format=custom --no-owner --no-acl --exclude-schema=neon* ` the `public` schema **data only** (`--data-only --disable-triggers`, as owner `erp` on the target), so the schema, RLS policies, grants and triggers are the ones the migrations made on the VPS. Keep the dump file in `/srv/erp/neon-final-<date>.dump` (chmod 600) and copy it to the backup bucket;
- reset every sequence to `max(id)+1` where sequences exist (`document_sequences` are rows, they come with the data);
- check RLS is on for every `tenantId` table (reuse the query of the rls integration test) and that `erp_app` has its grants;
- compare row counts for **every** table and the sums of every ledger and cached balance (client, supplier, stock per product per dépôt and per vehicle, packaging, trésorerie accounts, HR advances) source vs target; print a table; exit non-zero on any difference;
- run `reconcile` on the target; it must say "no difference".
- If Neon has the pending contract migrations (15, 24, 40) not applied, that is expected: they are not in `prisma/migrations`. Do not apply them in this phase.

### Cut-over night (runbook, islam runs it, quiet evening, Algiers time)
- **D-2:** lower the TTL of `app.debvora.com` to 300 s. First deploy to the VPS done and green (empty DB). Restore drill once on the empty stack. Dry run of the script into staging (or into production with `--force-empty-target`), compare = equal, then empty it again.
- **D-0:**
  1. Tell the companies: 30 min window.
  2. Stop writes on Neon, instantly and reversibly: in the Neon SQL editor `ALTER ROLE erp_app NOLOGIN;` then `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename='erp_app';`. Check the Vercel app now fails to log in.
  3. Run the script. Everything must be equal and reconcile clean, otherwise rollback.
  4. Point DNS `app.debvora.com` to the VPS (already done if the domain is new), open `https://app.debvora.com`, smoke test: login, super-admin login with TOTP, a sale, a versement, a facture PDF, a share link, the assistant answers, Debvora login with a build pointing at the new URL.
  5. Apply the two Vercel redirect/rewrite `vercel.json` (Part A 8).
  6. `wal-g backup-push` now, then a restore drill.
  7. Keep Neon (role still NOLOGIN) 14 days, then delete the project.
- **Rollback before step 5:** `ALTER ROLE erp_app LOGIN;` on Neon, nothing else changes. After step 5, no going back to Neon: fix forward on the VPS.
- After cut-over: rotate the Neon owner password anyway (it was pasted in chat), and set Sentry DSN + uptime monitor before the first real client.

### Tests
- Unit: `runExclusive` (only one of two concurrent callers runs; the lock is released after an error).
- Integration: the compare part of the script runs in CI against two local DBs (`db_test` and a second one restored from a dump of it) and reports equal; corrupt one balance on purpose and it must exit non-zero.
- noindex header test (Part A 3), env diff test (every config key is in compose or in the runbook "dev only" list).
- CI deploy workflow green (lint, typecheck, test, build, migration check, restore drill).

### Definition of done
AGENTS.md §10. Summary: What / How to test manually / Decisions / Parked ideas / Next phase (27 WhatsApp notifications, then 28 auto reminders). In the summary, list the exact commands islam runs on cut-over night, with no placeholder inside a command (use `read -s` prompts instead).
