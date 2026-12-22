# Runbook

How to run the platform in production. Production (app.debvora.com) and staging (staging.debvora.com) both run on one VPS (Contabo) with Docker Compose, with Caddy for TLS, Postgres backed up by WAL-G to a Cloudflare R2 bucket, Sentry, an uptime monitor and Better Stack Logs. Vercel and Neon ran production until the phase 23 cut-over; what remains of them is described in [Old clients after the cut-over](#old-clients-after-the-cut-over) and in the Neon sections kept as history.

The infrastructure files are in `infra/deploy/` (stacks and scripts), `infra/postgres/` (the database image) and `infra/scripts/` (the restore drill).

The rule behind everything here: **losing a client's credit book is not acceptable.** When in doubt, stop writing (put the app in maintenance by stopping `api`) and restore rather than guess.

## Contents
1. [Layout](#layout)
2. [First server setup](#first-server-setup)
   - [Accounts to create](#accounts-to-create)
   - [Environment variables](#environment-variables)
   - [Steps](#steps)
   - [Cloudflare proxy (orange cloud), parked](#cloudflare-proxy-orange-cloud-parked)
3. [Deploy](#deploy)
   - [Running compose by hand](#running-compose-by-hand)
   - [Check noindex](#check-noindex)
   - [Old clients after the cut-over](#old-clients-after-the-cut-over)
4. [Release a new APK](#release-a-new-apk)
5. [Rollback](#rollback)
6. [Backups](#backups)
7. [Restore](#restore)
8. [Monthly restore drill](#monthly-restore-drill)
9. [Phase 38 deploy](#phase-38-deploy-one-offer)
10. [Ledger reconcile](#ledger-reconcile)
   - [One-off commands in the stack](#one-off-commands-in-the-stack)
   - [Backfills](#supplier-ledger-backfill-once-after-the-phase-21-deploy): supplier ledger, treasury, warehouse, units, contract migrations 15 and 24, vehicle, commune, visit teams, posts
11. [SVP test data on staging](#svp-test-data-on-staging)
12. [Database roles](#database-roles)
   - [Migrations on Neon (history, before phase 23)](#migrations-on-neon-history-before-phase-23)
   - [When to add PgBouncer](#when-to-add-pgbouncer)
   - [Reading a query plan](#reading-a-query-plan)
13. [Postgres shared memory and the stats queue](#postgres-shared-memory-and-the-stats-queue)
14. [Slow queries](#slow-queries)
    - [Memory per stack](#memory-per-stack)
15. [Fiscal closings, signing keys and the backfill](#fiscal-closings-signing-keys-and-the-backfill)
    - [Signing keys](#signing-keys), [the deploy step](#the-deploy-step), [CLIs by hand](#clis-by-hand)
16. [Partenaires](#partenaires)
17. [Rotate secrets](#rotate-secrets)
18. [Move from Neon to the VPS](#move-from-neon-to-the-vps)
    - [What the script does](#what-the-script-does)
    - [Two days before (D-2)](#two-days-before-d-2)
    - [The night (D-0)](#the-night-d-0)
    - [Rollback of the night](#rollback-of-the-night)
    - [After the cut-over](#after-the-cut-over)
    - [Cut-over night, commands only](#cut-over-night-commands-only)
19. [Incidents](#incidents)

## Layout

```
VPS (Ubuntu 24.04, 4 vCPU / 8 GB recommended: two stacks + Chromium for PDFs)
├── erp-caddy        Caddy :80/:443, TLS for both hosts
│     staging.<domain>  → erp-staging-web,    /api/* → erp-staging-api
│     app.<domain>      → erp-production-web, /api/* → erp-production-api
├── erp-staging      db (Postgres+WAL-G) · backup · api · web · vector (optional)
└── erp-production   db (Postgres+WAL-G) · backup · api · web · vector (optional)

/srv/erp/
├── deploy/                  infra/deploy, copied by CI on every deploy
│   └── caddy/.env           host names + ACME e-mail (not in git)
├── scripts/                 infra/scripts (restore drill), copied by CI
├── downloads/               Android APKs, served at /downloads/ on both hosts
├── staging.env              secrets of staging (chmod 600, not in git)
├── production.env           secrets of production
└── <env>.current-tag / <env>.previous-tag   written by deploy.sh
```

- The browser talks to one origin per environment. Caddy serves the API under `/api` and strips that prefix. The same web image therefore works on both hosts, there's no CORS, and the refresh cookie (`/api/auth`) stays first-party.
- Postgres is never exposed outside Docker.
- Images live on GHCR: `ghcr.io/islam-debbi-dev/erp-saas/{api,web}:<git sha>` and `…/postgres:18-walg-v3.0.10`.

## First server setup

### Accounts to create
| What | Suggested | Used for | Cost |
|---|---|---|---|
| VPS | Contabo, 4 vCPU / 8 GB / 100 GB, Ubuntu 24.04 | everything | see the Contabo plan |
| Domain | `debvora.com` on Cloudflare DNS (records set to "DNS only") | `app.` and `staging.` subdomains | ~€10/year |
| S3 bucket | Cloudflare R2 (another provider than the VPS) | WAL-G backups | ~€1/month |
| Sentry | free plan; projects `erp-api` and `erp-web` | errors, ledger alerts | free |
| Uptime | UptimeRobot or Better Stack | `/api/health` checks, e-mail/SMS alerts | free |
| Logs (optional) | Better Stack Logs, one source per environment | searchable logs | free tier |

TODO(owner): the R2 account id, from Cloudflare R2 > Overview. It goes in `AWS_ENDPOINT` (`https://<account-id>.r2.cloudflarestorage.com`) in both env files. It is not a secret, but it is not in git either.

### Environment variables
The API refuses to start with a bad config. `apps/api/src/config/app-config.ts` is the list of variables, and a test (`env-drift.spec.ts`) fails when one is neither passed to the api in `infra/deploy/compose.yml` nor listed below.

- `SECRETS_ENCRYPTION_KEY` must be the exact value set today on the Vercel API project (Vercel, Settings, Environment Variables). Never generate a new one: the AI key saved in the database could not be decrypted.
- Staging uses the same `SECRETS_ENCRYPTION_KEY` as production, because the D-2 dry run copies the Neon data (and its encrypted AI key) into staging.
- The AI provider, model and key come from the platform config row in the database, so they are not in the env file.

Not passed to the production api (dev only, or already set by the image):

<!-- dev-only-env:start -->
- `AI_PROVIDER`: local dev and the eval script only, stands in for a missing platform config row.
- `AI_MODEL`: same as `AI_PROVIDER`.
- `AI_API_KEY`: same as `AI_PROVIDER`.
- `AI_BASE_URL`: same as `AI_PROVIDER`.
- `VERCEL`: set by Vercel in its functions; it switches PDFs to the serverless Chromium.
- `CHROMIUM_PATH`: the api image sets it to its own Chromium, so compose does not.
- `APP_VERSION`: the api image sets it (build arg of the deploy workflow), so compose does not.
<!-- dev-only-env:end -->

### Steps
1. **DNS**: create `A` records for `app.<domain>` and `staging.<domain>` pointing to the VPS IP.
2. **Server** (Contabo e-mails a root password and has no network firewall, so the server must protect itself):
   1. From your machine, store the IP (`read -r VPS_IP`) and install your key once: `ssh-copy-id "root@$VPS_IP"`. ssh asks for the e-mailed password; never type it in a command.
   2. Copy the script over and run it: `scp infra/deploy/scripts/bootstrap-server.sh "root@$VPS_IP:"` then `ssh "root@$VPS_IP" bash bootstrap-server.sh`. It stops without changing anything if no key is installed. Otherwise it turns password login off, installs fail2ban and security updates (no automatic reboot: reboot in a quiet window), adds 2 GB swap, sets Docker log rotation, opens only SSH, 80 and 443 in ufw, creates the `deploy` user, `/srv/erp` and the `erp-edge` network. It is safe to run twice.
   3. Check that password login is refused: `ssh -o PubkeyAuthentication=no "root@$VPS_IP"` must fail with `Permission denied`.
   4. Check the open ports. On the server, `ss -tlnp` and `docker ps --format '{{.Names}} {{.Ports}}'` must show only Caddy published on 80/443, plus sshd on 22 (listeners on 127.0.0.x, such as systemd-resolved, are local only and fine). Postgres and 5432 must never appear.
3. **SSH for CI**: generate a key pair (`ssh-keygen -t ed25519 -f erp-deploy`) and put the public key in `/home/deploy/.ssh/authorized_keys`.
4. **Bucket** (Cloudflare R2):
   - Create one private bucket named `erp-backups`. R2 encrypts objects at rest.
   - Create an R2 API token limited to that bucket, with the permission "Object Read & Write" (WAL-G needs delete for its retention). Copy the access key id and secret into the two env files (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`).
   - Set `AWS_ENDPOINT` to `https://<account-id>.r2.cloudflarestorage.com` (TODO(owner): the account id, from Cloudflare R2 > Overview), with `AWS_REGION=auto` and `AWS_S3_FORCE_PATH_STYLE=true`.
   - Turn on a bucket lock or retention rule if R2 offers it for your plan, so a stolen key can't erase the history.
   - Backblaze B2 works too: `infra/deploy/env.example` keeps its lines as a commented alternative.
5. **Env files**:
   - Copy `infra/deploy/env.example` to `/srv/erp/staging.env` and `/srv/erp/production.env`, and fill both (`chmod 600`).
   - Every secret must be different between the two files, except `SECRETS_ENCRYPTION_KEY`: staging uses the production value, because the dry run copies the Neon data, and its encrypted keys, into staging (see [Move from Neon to the VPS](#move-from-neon-to-the-vps)).
   - `WALG_S3_PREFIX` must be different too: `s3://erp-backups/staging` and `s3://erp-backups/production`.
   - **Copy the `WALG_LIBSODIUM_KEY` of production into a password manager.** Without it, the backups can't be decrypted.
6. **Caddy**: copy `infra/deploy/caddy/.env.example` to `/srv/erp/deploy/caddy/.env` and set the host names. The first deploy copies the deploy files, then start Caddy once: `cd /srv/erp/deploy && docker compose -f caddy/compose.yml --env-file caddy/.env up -d`.
7. **GitHub** (repository settings):
   - Variables:
     - `DEPLOY_ENABLED=true`
     - `DEPLOY_SSH_HOST=<VPS IP>`
     - `STAGING_HOST=staging.<domain>`
     - `PRODUCTION_HOST=app.<domain>`
     - optional `WEB_SENTRY_DSN`
   - Secrets:
     - `DEPLOY_SSH_KEY`: the private key
     - `DEPLOY_KNOWN_HOSTS`: the output of `ssh-keyscan <VPS IP>`
   - Environments: create `staging` and `production`. Required reviewers are not available for a private repository on this GitHub plan, so `deploy.yml` never deploys production from a push: production is a manual run (see [Deploy](#deploy)).
8. **First deploy**: merge to main, which deploys staging, then run *Deploy* by hand with target `production`.
   - On the first start, the database creates `erp_app` with `APP_DB_PASSWORD`, then the migrations run.
   - There's no seed in production images. Create the first company through the web app's registration page, on staging and on production.
9. **Uptime monitor**: HTTP(S) checks on `https://app.<domain>/api/health` and `https://staging.<domain>/api/health`.
   - Every minute
   - Expect status 200 and the keyword `"db":"up"`
   - E-mail + SMS alerts to you
10. **Sentry alerts**: in each project, an alert rule for *every new issue* by e-mail. The nightly ledger reconcile and failed backups also report there, as errors.
11. **Restore drill**: run one right away (see [Monthly restore drill](#monthly-restore-drill)) and record it.

### Cloudflare proxy (orange cloud), parked

Not done now. The DNS records `app` and `staging` start as "DNS only" (grey cloud), so Caddy gets its Let's Encrypt certificates directly from the VPS. Turn the proxy on later, in this order, one record at a time (staging first):

1. In Cloudflare, SSL/TLS, set the mode to **Full (strict)**. Caddy already holds a valid certificate, so strict works. Do this before the orange cloud, or the site loops in redirects.
2. In `infra/deploy/caddy`, make Caddy trust Cloudflare's addresses: add `trusted_proxies` with the ranges published at https://www.cloudflare.com/ips/ (the IPv4 and IPv6 lists), and `client_ip_headers CF-Connecting-IP X-Forwarded-For`. Without this, Caddy ignores the forwarded address and the API sees a Cloudflare IP.
3. Set `TRUST_PROXY=2` on the api (Cloudflare, then Caddy), in both env files, and redeploy. Today it is 1 (`infra/deploy/compose.yml`).
4. Switch the record to the orange cloud.
5. Check the client IP: log in from your own connection, then open Paramètres, Journal d'audit, and read the IP of that login. It must be your public address. A Cloudflare address, or a `172.x` Docker address, means steps 2 or 3 are wrong: switch the record back to grey and fix it. Login rate limits depend on this address.

## Deploy

Staging is automatic, production is a manual run. Both go through `.github/workflows/deploy.yml`.

A merge to `main` (a push) deploys **staging only**:

1. **CI** runs lint, typecheck, tests (as `erp_app`, under RLS), the build, `pnpm audit`, the destructive-migration check and the backup/restore drill test.
2. **images** builds api, web and postgres and pushes them to GHCR, tagged with the git sha.
3. **staging** copies `infra/deploy` to the server and runs `deploy.sh staging <sha>`, which does:
   - pull
   - database up
   - **`prisma migrate deploy` as the owner**
   - **fiscal backfill check** (phase 45): journals old documents when some are missing, see [Fiscal closings, signing keys and the backfill](#fiscal-closings-signing-keys-and-the-backfill)
   - api + web up
   - wait until healthy

   Then a smoke test checks that `https://staging.<domain>/api/health` reports `"version": "<sha>"`.
4. Production is not touched.

**Production** deploys only when you run it by hand, and only a commit that staging already deployed green:

1. Wait until the `main` run of the commit is green on staging (Actions, *Deploy*, the run of your merge, job `staging / deploy` green).
2. On GitHub, open **Actions**, then **Deploy** in the list on the left.
3. Click **Run workflow** (top right of the runs list).
4. Leave **Use workflow from** on `main`.
5. Set **target** to `production`.
6. Leave **sha** empty to deploy the head of `main`, or paste the sha of an older `main` commit to deploy that one.
7. Click the green **Run workflow** button.

The run has two jobs:

1. **production-check** resolves the commit and refuses it when it is not on `main` or when staging has no successful deploy of it. The record it reads is the GitHub deployment that each `staging / deploy` job leaves for its commit. Nothing is built: production gets the images staging ran, tagged with that sha.
2. **production / deploy** copies `infra/deploy` of that commit to the server, runs `deploy.sh production <sha>` and checks health (`version` must be the sha), `/login` and the refresh origin (WEB_ORIGIN), the same checks as staging.

A manual run with target `staging` (the default) does what a push does, for the head of the branch chosen. The `sha` input is for production only; with target `staging` the run fails.

Staging and production deploy jobs never run at the same time (one lock, `deploy-server`): a production run started while staging deploys waits a minute or two.

By hand, on the server as `deploy`:

```bash
/srv/erp/deploy/scripts/deploy.sh production <sha>
```

The migrations run while the old version is still serving. They must stay backward compatible (expand → migrate → contract, AGENTS.md §7), and `pnpm --filter @erp/api db:check-migrations` enforces that in CI.

A migration that drops or renames something must ship in a later release than the code that stopped using it, with `-- destructive-ok: <reason>` on the line above the statement.

### Running compose by hand

`compose.yml` needs `APP_TAG`, `STACK_NAME` and `ENV_FILE`. `deploy.sh` exports them, so a bare `docker compose -p ... -f ...` typed on the server fails with "required variable APP_TAG is missing a value". Set them once per shell with this function, as `deploy`, then use `dc` for every compose command in this runbook. No secret goes on the command line: the env file holds them.

```bash
erp_env() {   # usage: erp_env production   or   erp_env staging
  export ERP_ENV="$1"
  export APP_TAG="$(cat "/srv/erp/$1.current-tag")" STACK_NAME="erp-$1" ENV_FILE="/srv/erp/$1.env"
  dc() { docker compose -p "erp-$ERP_ENV" -f /srv/erp/deploy/compose.yml --env-file "/srv/erp/$ERP_ENV.env" "$@"; }
}
erp_env production
```

Paste it again in a new shell. Run `erp_env staging` to switch the same shell to staging. Check which stack you are on before a write: `echo "$ERP_ENV"`.

### Check noindex

No host is indexed. After a deploy, every `curl -sI` line must print `x-robots-tag: noindex, nofollow, noarchive`, and `robots.txt` must contain `Disallow: /`. The share link uses a made-up token: the header is checked on the 307 of the web and on the 410 of the API.

```bash
for host in app.debvora.com staging.debvora.com; do
  echo "== $host"
  curl -sI "https://$host/" | grep -i x-robots-tag
  curl -sI "https://$host/login" | grep -i x-robots-tag
  curl -sI "https://$host/api/health" | grep -i x-robots-tag
  curl -sI "https://$host/s/check-noindex" | grep -i x-robots-tag
  curl -sI "https://$host/api/s/check-noindex" | grep -i x-robots-tag
  curl -s "https://$host/robots.txt"
done
```

### Old clients after the cut-over

Phones on the old APK call the Vercel API URL, and old bookmarks point at the Vercel web URL. After the cut-over, both Vercel projects only forward to the new domain. These two files are applied on the cut-over night. They are **not merged into main before**: main keeps today's files until a later cleanup release.

`apps/api/vercel.json` (the Vercel API project). It has no functions and no real build. A project with only rewrites still needs an output directory to deploy, so the build step creates an empty `public` folder. `"framework": null` stops Vercel from detecting NestJS and building the API again, and `"installCommand": ""` skips the install.

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "framework": null,
  "installCommand": "",
  "buildCommand": "mkdir -p public",
  "outputDirectory": "public",
  "rewrites": [{ "source": "/(.*)", "destination": "https://app.debvora.com/api/$1" }]
}
```

A rewrite (not a redirect) is used here so that the phone keeps calling the old URL and gets the answer of the new API, with no redirect to follow on POST requests. The `regions` key is dropped on purpose: nothing runs on Vercel any more.

One side effect: forwarded requests reach Caddy from Vercel's addresses, so the API sees a Vercel IP, not the phone's. All phones still on the old APK then share the per-IP limits (login attempts, for example). That is one more reason to ship the new APK on the night and ask users to update.

`apps/web/vercel.json` (the Vercel web project):

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "redirects": [{ "source": "/(.*)", "destination": "https://app.debvora.com/$1", "permanent": true }]
}
```

This sends a 308 for every path, so bookmarks and links keep their path.

Apply on the night:

1. Create a short-lived branch from main, for example `old-clients-forwarding`.
2. Replace the content of the two files with the JSON above and commit.
3. Deploy that branch to the two Vercel projects only (a production deploy of the branch from the Vercel dashboard, or paste the settings in the dashboard). Do not merge the branch into main.
4. Check from a terminal: `curl -sI https://erp-saas-pi.vercel.app/s/check-noindex` should answer from the new API, and the web project URL should answer `308` with a `location` header on `app.debvora.com`.
5. Ship a new APK whose default API URL is `https://app.debvora.com/api` (the mobile build already has it). Phones on the old APK keep working through the rewrite until they update.

Remove the forwarding 60 days after the cut-over (parked: it needs a date from the owner). Delete the branch and the two Vercel projects then.

## Release a new APK

The Android app is installed from our own APK and updates itself: it asks `GET /api/mobile/app-version` at start and on return (at most every 6 hours). The API route and the app code must be deployed before the steps below.

1. **Once: the upload keystore.** Create it and `android/key.properties` as in [play-store-release.md, section 1](../apps/mobile/docs/play-store-release.md), and back the keystore and its password up (password manager plus an offline copy). **Always the same upload keystore, never a new one:** with another key Android refuses the update and users must uninstall the app first. An APK signed with the debug key cannot be updated by a properly signed one either, so the first client APK must already be signed with the upload key.
2. **Once, on the server:** create the downloads folder and recreate Caddy. This cuts both sites for a few seconds. A deploy copies the new Caddy files but does not apply them.

   ```bash
   # as root
   mkdir -p /srv/erp/downloads && chown deploy:deploy /srv/erp/downloads
   # as deploy, after a deploy that brought the new caddy/ files
   cd /srv/erp/deploy && docker compose -f caddy/compose.yml --env-file caddy/.env up -d
   ```

3. **Bump the version**, both files (a test checks they match):
   - `apps/mobile/pubspec.yaml`: `version: x.y.z+N`. N is the Android versionCode: add 1 at every release.
   - `apps/mobile/lib/core/config/app_version.dart`: `x.y.z`.
4. **Build** on the Mac. `API_BASE_URL` is production:

   ```bash
   cd apps/mobile
   flutter build apk --release --dart-define=API_BASE_URL=https://app.debvora.com/api --dart-define=DASHBOARD_URL=https://app.debvora.com
   ```

5. **Check the signature.** It must say `CN=Debvora`. If it says `CN=Android Debug`, stop: do not publish it.

   ```bash
   "$(ls -d ~/Library/Android/sdk/build-tools/* | sort -V | tail -1)/apksigner" verify --print-certs build/app/outputs/flutter-apk/app-release.apk
   ```

6. **Upload.** Copy under a temporary name, then `mv`, so no phone downloads half a file. Set `VER` and the server IP:

   ```bash
   VER=1.2.0; read -r VPS_IP
   scp build/app/outputs/flutter-apk/app-release.apk "root@$VPS_IP:/srv/erp/downloads/debvora-$VER.apk.part"
   ssh "root@$VPS_IP" "cd /srv/erp/downloads && mv debvora-$VER.apk.part debvora-$VER.apk && cp debvora-$VER.apk latest.part && mv latest.part debvora-latest.apk"
   curl -sI https://app.debvora.com/downloads/debvora-latest.apk   # 200, application/vnd.android.package-archive
   ```

7. **Announce it** to the phones. In `/srv/erp/production.env`:

   ```bash
   MOBILE_LATEST_VERSION=1.2.0
   MOBILE_APK_URL=https://app.debvora.com/downloads/debvora-latest.apk
   MOBILE_RELEASE_NOTES='What changed, one or two sentences, 500 characters at most'
   # Only for a breaking change: older phones are locked until they update.
   MOBILE_MIN_VERSION=
   ```

   Keep the single quotes around notes with spaces or `$`. Check the file in a one-off container **before** touching the running api, then recreate it. `docker restart` does **not** re-read the env file.

   ```bash
   erp_env production                # see "Running compose by hand"
   dc run --rm --no-deps api node -e "require('./dist/config/app-config').loadConfig(); console.log('config ok')"
   dc up -d --wait api               # only after "config ok"
   curl -s https://app.debvora.com/api/mobile/app-version
   ```

8. **First install on a phone:** open `https://app.debvora.com/downloads/debvora-latest.apk` in the browser, then open the file.
   - Android 8 and later asks to allow this browser to install apps: **Settings** on that message (or Settings, Apps, Special app access, Install unknown apps, the browser), turn **Allow from this source** on, go back.
   - If Play Protect warns about an unknown developer, choose **More details**, then **Install anyway**.
9. **Undo:** empty the four `MOBILE_*` variables, then run the three `dc` lines of step 7. Phones stop asking within 6 hours; a phone on the required screen is released at its next check, at most 6 hours later. Android does not install an older versionCode over a newer one: fix a bad release by publishing a higher version.

Always upload the APK (step 6) before setting the version (step 7).

## Rollback

```bash
/srv/erp/deploy/scripts/rollback.sh production          # back to the previous tag
/srv/erp/deploy/scripts/rollback.sh production 3f2c1ab  # or a given one
```

- It only swaps the api and web images. The database stays as it is: the older code runs against the newer schema because migrations are expand-only.
- If the images are no longer on the server, log in to GHCR first: `docker login ghcr.io` with a personal token that has `read:packages`.
- A bad migration is fixed with a new migration (forward fix), not by rolling the database back. If data was damaged, see [Restore](#restore).

## Backups

What runs, in each environment's `db` and `backup` containers:

- **Continuous WAL archiving**: Postgres's `archive_command` → `wal-g wal-push`, at least every 60 s (`archive_timeout`). At most about a minute of writes is at risk.
- **Daily base backup** at `BACKUP_AT` (02:00 Algiers) by the `backup` sidecar: `wal-g backup-push`. Then `wal-g delete retain FULL 30` keeps 30 daily backups plus all the WAL in between, which allows **point-in-time recovery to any second of the last 30 days**.
- **Encryption**: WAL-G encrypts every file on the server before upload with libsodium (`WALG_LIBSODIUM_KEY`), and the bucket adds its own server-side encryption.
- **Off the host**: the bucket is Cloudflare R2, another provider than the VPS. Each environment has its own prefix (`s3://erp-backups/production`, `s3://erp-backups/staging`), never shared. The R2 account id in `AWS_ENDPOINT` is a TODO(owner) until the owner reads it from Cloudflare R2 > Overview.
- **Alerts**: a failed backup or retention run posts to `ALERT_WEBHOOK_URL`. A failing `archive_command` shows in the db logs, and WAL piles up on disk (see [Disk full](#disk-full)).

Check them (`dc` is defined in [Running compose by hand](#running-compose-by-hand)):

```bash
dc exec backup wal-g backup-list
dc exec db \
  psql -U erp -d erp -c 'SELECT archived_count, last_archived_wal, last_archived_time, failed_count, last_failed_time FROM pg_stat_archiver'
# Take a base backup now (before a risky operation):
dc exec backup backup-loop.sh --now
```

## Restore

Always restore into a **new** volume first, check it with the drill script, and only then switch over. Never restore over the live data directory.

1. **Find the target.** For "the state at 14:05 before the bad import", the target is `2026-11-03 14:05:00+01`. For "the latest", leave the target out.
2. **Rehearse on a scratch copy** (CI copies `infra/scripts` to `/srv/erp/scripts`):
   ```bash
   /srv/erp/scripts/restore-drill.sh --env-file /srv/erp/production.env \
     --image ghcr.io/islam-debbi-dev/erp-saas/postgres:18-walg-v3.0.10 \
     --target-time '2026-11-03 14:05:00+01'
   ```
   It prints row counts and the ledger check of the restored copy.
3. **Switch over** (production downtime starts here):
   ```bash
   erp_env production                # see "Running compose by hand"
   dc stop api web backup            # nothing writes any more
   dc exec backup backup-loop.sh --now || true   # last backup of the current state, if the db still runs
   dc stop db
   docker volume create erp-production_db_restore
   # fetch the backup into it and set up recovery (same commands as the drill script):
   docker run --rm --env-file /srv/erp/production.env -e TARGET_TIME='2026-11-03 14:05:00+01' \
     -v erp-production_db_restore:/var/lib/postgresql --entrypoint bash \
     ghcr.io/islam-debbi-dev/erp-saas/postgres:18-walg-v3.0.10 -euo pipefail -c '
       D="$PGDATA"; install -d -m 0700 -o postgres -g postgres "$D"; wal-g backup-fetch "$D" LATEST
       { echo "restore_command = '\''wal-g wal-fetch %f %p'\''"; echo "recovery_target_action = '\''promote'\''"
         [ -n "$TARGET_TIME" ] && echo "recovery_target_time = '\''$TARGET_TIME'\''"; } >> "$D/postgresql.auto.conf"
       touch "$D/recovery.signal"; chown -R postgres:postgres "$D"; chmod 700 "$D"'
   ```
   - Point the `db_data` volume at the restored one. In `compose.yml`, set `volumes: db_data: { external: true, name: erp-production_db_restore }`, or copy the files into the original volume.
   - Then `dc up -d db`, wait until `psql … -c 'SELECT pg_is_in_recovery()'` says `f`, and run the reconcile (below).
   - Then `dc up -d`.
   - The restored server starts a new timeline, and WAL-G keeps archiving it next to the old one.
4. **Keep the old volume** until a week after the restore.
5. **Write down** what happened, the target time and the data lost between the target and the incident. Tell the affected grossistes what to re-enter.

## Monthly restore drill

**The first Monday of every month, for production.** It takes about 10 minutes.

```bash
mkdir -p /srv/erp/drills
/srv/erp/scripts/restore-drill.sh --env-file /srv/erp/production.env \
  --image ghcr.io/islam-debbi-dev/erp-saas/postgres:18-walg-v3.0.10 \
  --report /srv/erp/drills/$(date +%F).txt
```

- It restores the latest base backup plus all archived WAL into a throwaway container, with no network port and no archiving, so the live database and the bucket are untouched.
- It prints the row counts and `latest_audit_at`. That should be within a minute or two of now.
- It checks that cached stock and client balances equal their ledgers.
- It exits non-zero if anything fails.
- Once a quarter, also run it with `--target-time` set to some time yesterday, to prove point-in-time recovery.

Record each drill in the log below: the date, who ran it, the result, the duration and `latest_audit_at`. A drill that fails is an incident: fix it before the next deploy.

CI runs the same script on every pull request, against a scratch S3 bucket (`infra/ci/backup-drill-test.sh`). That proves the scripts work, but not that the production bucket and keys do; only the monthly drill proves that.

| Date | Environment | By | Result | Duration | latest_audit_at |
|---|---|---|---|---|---|
| 2026-10-22 | local rehearsal of staging (`infra/deploy` on Docker, local S3) | Claude Code | OK: 1 tenant, 2 products, 1 sale, 1 payment, 0 ledger mismatches. The versement written 9 s after the last base backup came back from the WAL archive | 7 s | 2026-10-21 23:09:40 UTC |

## Phase 38 deploy (one offer)

The migration `20261213090000_single_package` is expand only. It adds `package_prices` and six columns on `subscriptions`, then sets every existing company's quantities to its usage (never below what the base includes) and its yearly price. Staging first, then production by hand.

1. Merge, wait for the staging deploy to be green.
2. Run the check below on staging (`erp_env staging`). Every row must have `ok = t`.

   ```bash
   dc exec -T db psql -U erp -d erp <<'SQL'
   WITH u AS (
     SELECT s."tenantId" t,
       (SELECT count(*) FROM warehouses w WHERE w."tenantId" = s."tenantId" AND active AND "deletedAt" IS NULL AND type = 'VEHICLE') vehicles,
       (SELECT count(*) FROM warehouses w WHERE w."tenantId" = s."tenantId" AND active AND "deletedAt" IS NULL AND type IN ('MAIN', 'SECONDARY')) depots,
       (SELECT count(*) FROM users x WHERE x."tenantId" = s."tenantId" AND "deletedAt" IS NULL AND role IN ('OWNER', 'MANAGER', 'STOREKEEPER', 'SUPERVISOR', 'AREA_MANAGER')) office,
       (SELECT count(*) FROM users x WHERE x."tenantId" = s."tenantId" AND "deletedAt" IS NULL AND role IN ('SELLER', 'LIVREUR', 'PREVENDEUR')) field
     FROM subscriptions s)
   SELECT n.name, s.status, s."isFree", s.edition,
     u.vehicles AS trucks_used, s.vehicles AS trucks, u.depots AS depots_used, s.warehouses AS depots,
     u.office + greatest(0, u.field - s.vehicles * g."fieldUsersPerVehicle") AS seats_used, s."officeUsers" AS seats,
     s."yearlyPrice",
     s.vehicles >= u.vehicles AND s.warehouses >= u.depots
       AND s."officeUsers" >= u.office + greatest(0, u.field - s.vehicles * g."fieldUsersPerVehicle")
       AND s."yearlyPrice" = g."baseYearlyPrice"
         + greatest(0, s.vehicles - g."includedVehicles") * g."vehicleYearlyPrice"
         + greatest(0, s."officeUsers" - g."includedOfficeUsers") * g."extraOfficeUserYearlyPrice"
         + greatest(0, s.warehouses - g."includedWarehouses") * g."extraWarehouseYearlyPrice" AS ok
   FROM subscriptions s
   JOIN u ON u.t = s."tenantId"
   JOIN tenants n ON n.id = s."tenantId"
   JOIN package_prices g ON g.edition = s.edition
   ORDER BY ok, n.name;
   SQL
   ```

   The price part of `ok` holds only right after the migration, before anyone edits a grid or a company.
3. Check the companies registered while the old version was still serving: they kept the column defaults. For each one, open the company in `/admin` and set its offer.

   ```bash
   dc exec -T db psql -U erp -d erp -c 'SELECT n.name, s."tenantId", s."currentPeriodEnd" FROM subscriptions s JOIN tenants n ON n.id = s."tenantId" WHERE s.status = $$TRIAL$$ AND s."yearlyPrice" = 0 AND NOT s."isFree"'
   ```

   Trials created after the deploy are in this list too (price 0 is normal for them); the ones to fix have `warehouses = 1` and `officeUsers = 3`.
4. Click through one company per edition: Abonnement, a new truck or user, one sale.
5. Deploy production by hand (see [Deploy](#deploy)), then run steps 2 to 4 on production.

**Contract step, a later release.** `apps/api/prisma/contract/phase-38/contract.sql` drops `edition_prices` and the plan limit columns. Ship it only when this release runs in staging and production, no running or rollback target reads those columns, and a fresh backup exists. Its header says how. After it, a rollback to a version before phase 38 is no longer possible.

## Ledger reconcile

Every night at 03:00 Algiers, the API checks every tenant:
- the cached stock (`product_stocks`) equals the sum of `stock_movements`
- each movement's `balanceAfter` chain is consistent
- each client balance (`client_balances`) equals the sum of `client_ledger_entries`
- each employee's avance and congé balances (`employee_balances`) equal `employee_ledger_entries` and `leave_entries`
- each cached day (`attendance_days`) equals what its events, leaves and calendar give, outside locked months
- each supplier balance (`supplier_balances`) equals the sum of `supplier_ledger_entries` (phase 21)
- no cache row is missing

A difference **is never fixed automatically**. It is:
- logged at error level
- sent to Sentry as "Ledger reconcile: N difference(s)", with the list
- written to the tenant's audit log as `LEDGER_MISMATCH` (cached value vs ledger value)

Run it by hand (exit code 1 when something differs):

```bash
dc exec api node dist/reconcile/reconcile.cli.js
```

When it reports something:
1. Don't touch the ledger. Ledger rows are the truth and are append-only.
2. Find when it diverged: the audit log of that product or client (Paramètres → Journal d'audit, filtered by object), and the movements around it.
3. A wrong **cache** (the ledger is right, the cached value isn't) comes from a bug. Fix the bug first. Then recompute the cache from the ledger in one transaction, as the owner, with a note in the audit log.
4. A wrong **ledger** (a movement that shouldn't exist, or a missing one) is fixed by a reversing or correcting entry through the app (adjustment, avoir, annulation), never by an UPDATE.

### One-off commands in the stack

Run these on the VPS as `deploy`, with `dc` set up as in [Running compose by hand](#running-compose-by-hand) (`erp_env production`, or `erp_env staging`).

**Super-admin** (once, and with `--reset` to issue a new password and code). It needs the owner connection, so it runs in the `migrate` service: same image, and it already has the owner URL as `DATABASE_URL_MIGRATE`. The `api` service does not get the database owner password.

```bash
read -r -p "Admin email: " ADMIN_EMAIL
read -r -p "Admin name: " ADMIN_NAME
dc --profile migrate run --rm migrate node dist/admin/admin-create.cli.js --email "$ADMIN_EMAIL" --name "$ADMIN_NAME"
```

It prints the password and the TOTP secret once. Put the password in a password manager and the secret in an authenticator app. To reset an existing admin, replace `--name "$ADMIN_NAME"` with `--reset`.

**Ledger reconcile.** It runs as `erp_app` and reads every tenant through `runAsSystem` (a context the row-level security policies allow), so the owner is not needed. Use `run --rm` so it works while the stack is stopped or being deployed:

```bash
dc run --rm api node dist/reconcile/reconcile.cli.js
```

Exit code 0: no difference. 1: a ledger disagrees (see Ledger reconcile above). 2: another reconcile is running.

**PDF check.** There is no CLI that renders a facture. After each deploy, print one facture from the app, then confirm Chromium is in the image:

```bash
dc exec api ls /usr/bin/chromium-browser
```

**Share link.** The web app answers `/s/<token>` with a 307 to `/api/s/<token>`. Caddy strips `/api` and the API returns the PDF. Create a link from a facture in the app, then check both steps (the host is app.debvora.com for production, staging.debvora.com for staging):

```bash
read -r -p "Share link token: " TOKEN
curl -sI "https://app.debvora.com/s/$TOKEN" | grep -i '^\(HTTP\|location\)'
curl -sI "https://app.debvora.com/api/s/$TOKEN" | grep -i '^\(HTTP\|content-type\)'
```

Expect `307` with a `location` that ends in `/api/s/<token>`, then `200` with `content-type: application/pdf`.

**Imports need no volume.** The uploaded file is stored in the database (`ImportJob.fileData`, a `Bytes` column in `apps/api/prisma/schema.prisma`) and dropped after its retention period. A search of `apps/api/src` for `writeFile`, `createWriteStream`, `diskStorage` and `appendFile` finds no upload write. The only filesystem write is the PDF renderer copying fonts into `/tmp/fonts` in the container, which is recreated on each start. So the stack needs no upload volume, and `db_data` is the only one.

### Supplier ledger backfill (once, after the phase 21 deploy)

Bons de réception validated before phase 21 have no supplier ledger entries. After deploying phase 21 on an environment, run the backfill once (it is safe with the app running and safe to run again: a BR or retour that already has an entry is skipped):

```bash
dc exec api node dist/purchases/supplier-backfill.cli.js
```

It posts, dated at the original validation, the BR's TTC, minus what was paid at reception, minus its retours. Cancelled BRs post nothing. Then run the reconcile above: it must report no supplier difference.

### Treasury backfill (once, after the phase 34 deploy, **staging first**)

After `db:deploy`, run it **twice**, then the reconcile. It is safe with the app running: the second run must report `0 rows linked, 0 movements written`, unless the version being replaced wrote rows in between.

```bash
dc exec api node dist/treasury/treasury-backfill.cli.js
```

It links every versement, règlement and dépense without an account to the default account, and writes the movements of the valid ones, dated at the row's date. A row already cancelled or bounced gets its account and no movement. It prints the BRs paid at reception it cannot turn into règlements (count, total): tell the owner, whose opening balance has to be the real figure of that day. Balances mean nothing until each account has its solde initial.

`cashAccountId` stays nullable until a later contract release.

### Warehouse backfill (once, after the phase 15 deploy, **staging first**)

Rows written before phase 15 have no dépôt. The app already treats them as the main dépôt (the first stock write of a product creates its main-dépôt row from `ProductStock`), so nothing is wrong in the meantime; the backfill makes it explicit before the contract release turns the columns `NOT NULL`.

Per tenant, in one transaction, it locks the tenant's stock rows, creates the main dépôt, sets it on every movement, validated or cancelled sale and BR, retour and inventaire that has none (drafts keep none: their dépôt is chosen at validation), creates the main dépôt's stock rows from `ProductStock`, then checks: the split sums to `ProductStock`, each dépôt equals its ledger, no movement is left without a dépôt, and the company stock total did not move. **Any mismatch rolls that tenant back and stops the run** (exit code 1, the tenant and product ids in the log). Safe with the app running, safe to run twice.

1. On **staging** (restore last night's production backup there first, see Restore):
   ```bash
   erp_env staging
   dc exec api node dist/reconcile/reconcile.cli.js            # must be clean before
   dc exec api node dist/stock/warehouse-backfill.cli.js       # "Company stock before X, after X"
   dc exec api node dist/stock/warehouse-backfill.cli.js       # second run: 0 rows filled, 0 created
   dc exec api node dist/reconcile/reconcile.cli.js            # must still be clean
   ```
   Also compare the stock value on the dashboard of two pilot tenants before and after: it must not change.
2. Only then the same three commands on **production** (`erp_env production`).
3. A mismatch means the tenant's `ProductStock` already disagreed with its ledger (the reconcile would have said so): fix that first (see "A grossiste says a balance is wrong"), then run the backfill again.

**Contract release:** shipped as the migration `20261209090000_warehouses_contract`, see [Contract migrations 15 and 24](#contract-migrations-15-and-24-run-the-backfills-twice-before-the-merge-staging-first).

### Units backfill (once, after the phase 24 deploy, **staging first**)

Phase 24 records the dépôt of every versement and client ledger entry. Rows written before it have none. The deploy migration already gives every user "Travailler" on every existing dépôt and puts every truck under the dépôt principal, so nobody loses access in the meantime, and the app counts a row without a dépôt as the dépôt principal's. The backfill makes it explicit before the contract release turns the columns `NOT NULL`.

Per tenant, in one transaction, with the client balances locked in client order (safe with the app running), it:
- gives each versement the dépôt of the sale it was taken with, else of the oldest sale it pays, else the dépôt principal;
- gives each ledger entry the dépôt of its document (sale, avoir, versement), else the dépôt principal;
- gives any user still without it "Travailler" on every dépôt, and a parent to any truck without one.

It then checks that no row is left without a dépôt, that every client balance still equals its ledger, and that the sum of the balances did not move. **Any mismatch rolls that tenant back and stops the run** (exit code 1, the tenant and client ids in the log). Safe to run twice: the second run fills and creates nothing.

1. On **staging** (restore last night's production backup there first, see Restore):
   ```bash
   erp_env staging
   dc exec api node dist/reconcile/reconcile.cli.js            # must be clean before
   dc exec api node dist/stock/unit-backfill.cli.js            # "Client balances before X, after X"
   dc exec api node dist/stock/unit-backfill.cli.js            # second run: all counts 0
   dc exec api node dist/reconcile/reconcile.cli.js            # must still be clean
   ```
2. Only then the same commands on **production** (`erp_env production`).
3. A mismatch means a client's cached balance already disagreed with its ledger (the reconcile would have said so): fix that first, then run the backfill again.

**Contract release:** shipped as the migration `20261209090100_units_contract`, see [Contract migrations 15 and 24](#contract-migrations-15-and-24-run-the-backfills-twice-before-the-merge-staging-first).


### Contract migrations 15 and 24 (run the backfills twice **before the merge**, staging first)

Two migrations make the dépôt required. `20261209090000_warehouses_contract` (phase 15): `NOT NULL` on `stock_movements`, `sale_returns`, `purchase_returns` and `inventories`, a `CHECK` on `sales` and `purchases` (a draft may still have no dépôt), and the strict append-only trigger on `stock_movements` again. `20261209090100_units_contract` (phase 24): `NOT NULL` on `payments` and `client_ledger_entries`, a `CHECK` that a live truck has a parent dépôt, and the strict append-only trigger on `client_ledger_entries` again.

Each one starts with a guard that counts the rows the backfill missed and stops with `Run db:backfill-warehouses first: N rows have no warehouse` or `Run db:backfill-units first: N rows have no dépôt`. Nothing is changed then, `deploy.sh` stops before the new API starts, and the old version keeps serving. The deploy migrates staging first, so a missed row on staging stops the release before production.

The backfills (`db:backfill-warehouses`, `db:backfill-units` in `apps/api/package.json`) already ship in the image that runs today, as `dist/stock/warehouse-backfill.cli.js` and `dist/stock/unit-backfill.cli.js`. They run in the `api` service: they need the API's configuration, and the `migrate` service only has the database URLs. Both are safe with the app running and safe to run twice.

**1. Staging.** From your computer, first a local backup (no backup, no backfill):

```bash
STAMP=$(date +%Y%m%d-%H%M%S); mkdir -p ~/backups/erp-staging/$STAMP
ssh root@77.216.203.175 'APP_TAG=$(cat /srv/erp/staging.current-tag) STACK_NAME=erp-staging ENV_FILE=/srv/erp/staging.env docker compose -p erp-staging -f /srv/erp/deploy/compose.yml --env-file /srv/erp/staging.env exec -T db pg_dump -U erp -d erp --format=custom' > ~/backups/erp-staging/$STAMP/erp.dump
ls -lh ~/backups/erp-staging/$STAMP/erp.dump
pg_restore --list ~/backups/erp-staging/$STAMP/erp.dump | grep -c 'TABLE DATA'
```

The dump must not be empty and the count must be above 0. Then on the server:

```bash
ssh root@77.216.203.175
```

```bash
erp_env() {
  export ERP_ENV="$1"
  export APP_TAG="$(cat "/srv/erp/$1.current-tag")" STACK_NAME="erp-$1" ENV_FILE="/srv/erp/$1.env"
  dc() { docker compose -p "erp-$ERP_ENV" -f /srv/erp/deploy/compose.yml --env-file "/srv/erp/$ERP_ENV.env" "$@"; }
}
erp_env staging
echo "$ERP_ENV"                                             # staging
dc exec api node dist/reconcile/reconcile.cli.js            # must be clean before (exit code 0)
dc exec api node dist/stock/warehouse-backfill.cli.js       # "Company stock before X, after X": same X
dc exec api node dist/stock/warehouse-backfill.cli.js       # second run: every count 0, "Main dépôt stock rows created: 0"
dc exec api node dist/stock/unit-backfill.cli.js            # "Client balances before X, after X": same X
dc exec api node dist/stock/unit-backfill.cli.js            # second run: "Given a dépôt" all 0, "Dépôt access rows created: 0"
dc exec api node dist/reconcile/reconcile.cli.js            # must still be clean (exit code 0)
```

Then the read-only count of the rows the two guards would refuse. Every column must be `0`:

```bash
dc exec -T db psql -U erp -d erp -v ON_ERROR_STOP=1 <<'SQL'
BEGIN READ ONLY;
SELECT
  (SELECT count(*) FROM stock_movements WHERE "warehouseId" IS NULL) AS stock_movements,
  (SELECT count(*) FROM sale_returns WHERE "warehouseId" IS NULL) AS sale_returns,
  (SELECT count(*) FROM purchase_returns WHERE "warehouseId" IS NULL) AS purchase_returns,
  (SELECT count(*) FROM inventories WHERE "warehouseId" IS NULL) AS inventories,
  (SELECT count(*) FROM sales WHERE "warehouseId" IS NULL AND status <> 'DRAFT') AS sales,
  (SELECT count(*) FROM purchases WHERE "warehouseId" IS NULL AND status <> 'DRAFT') AS purchases,
  (SELECT count(*) FROM payments WHERE "warehouseId" IS NULL) AS payments,
  (SELECT count(*) FROM client_ledger_entries WHERE "warehouseId" IS NULL) AS ledger_entries,
  (SELECT count(*) FROM warehouses
    WHERE type = 'VEHICLE' AND "parentWarehouseId" IS NULL AND "deletedAt" IS NULL) AS trucks_without_depot;
ROLLBACK;
SQL
```

**2. Production.** The same, with `production` in place of `staging`. From your computer:

```bash
STAMP=$(date +%Y%m%d-%H%M%S); mkdir -p ~/backups/erp-production/$STAMP
ssh root@77.216.203.175 'APP_TAG=$(cat /srv/erp/production.current-tag) STACK_NAME=erp-production ENV_FILE=/srv/erp/production.env docker compose -p erp-production -f /srv/erp/deploy/compose.yml --env-file /srv/erp/production.env exec -T db pg_dump -U erp -d erp --format=custom' > ~/backups/erp-production/$STAMP/erp.dump
ls -lh ~/backups/erp-production/$STAMP/erp.dump
pg_restore --list ~/backups/erp-production/$STAMP/erp.dump | grep -c 'TABLE DATA'
```

On the server (in the same shell as above, or paste the `erp_env` function again first):

```bash
erp_env production
echo "$ERP_ENV"                                             # production
dc exec api node dist/reconcile/reconcile.cli.js
dc exec api node dist/stock/warehouse-backfill.cli.js
dc exec api node dist/stock/warehouse-backfill.cli.js       # second run: every count 0
dc exec api node dist/stock/unit-backfill.cli.js
dc exec api node dist/stock/unit-backfill.cli.js            # second run: every count 0
dc exec api node dist/reconcile/reconcile.cli.js
```

Then the same `psql` count as on staging, still in the production shell. Every column must be `0`.

**3. Merge** soon after, and let the deploy run. Between the backfill and the merge, the version running today already writes a dépôt on every row the guards count: the full test suite passes on this release with the columns required, and this release changes no write path, so the count should stay at 0. If the merge waits days, run the count again first.

Exit codes: a backfill that finds a mismatch rolls that tenant back and exits 1 with the tenant in the log (see Warehouse backfill and Units backfill above: fix the cache first, then run again). The reconcile exits 1 on a difference and 2 when another reconcile is running (the nightly one at 03:00): wait and run it again.

**If a guard still stops the deploy:** the old API keeps serving, nothing was changed. Prisma records the failed migration, and the next `migrate deploy` refuses to run until it is marked as rolled back. On the stack that failed (`erp_env staging` or `erp_env production`), run the two backfills again, check the count is 0, then mark it (use the name the deploy log printed, one of the two):

```bash
dc --profile migrate run --rm migrate npx prisma migrate resolve --rolled-back 20261209090000_warehouses_contract
dc --profile migrate run --rm migrate npx prisma migrate resolve --rolled-back 20261209090100_units_contract
```

and re-run the failed job in GitHub Actions (Deploy run, *Re-run failed jobs*).

**Rollback** of the release: put the previous API back (Rollback above) and leave the migrations in place. The previous version writes a dépôt on every one of these rows, so it works with the columns required.

### Vehicle backfill (phase 36: migrate before the API deploys, backfill after)

Phase 36 records the truck on every visit and order. Rows written before it have none. The migration is additive (nothing renamed or removed, `routes."sellerId"` only loses its `NOT NULL`) and already starts the driver history with one row per truck that has a driver. A row without a truck shows as "Véhicule inconnu".

**Order (the same as "Migrations on Neon" below): migrate first, deploy the API and the web together after, backfill last.**

1. **Before the merge reaches production**, run `db:deploy` on Neon. The previous API works with the migration in place. The phase 36 API does **not** work without it: Vercel builds the API on the merge with no migration step, and until the columns exist `GET /warehouses`, `/routes`, `/me/today`, `/orders` and `/visits` answer 500 (`e2e/test-36/part-d.sh`, step 2b, proves it).
2. Merge, and let the **API and the web deploy together**. A web still on the previous version (or an old tab) crashes on the tournée list and on a route page as soon as one vehicle route exists, because `route.seller` is null there. Do not use "Convertir" on seller routes, and do not plan a tournée on a truck, until both are live and the users have reloaded.
3. Run the backfill twice, then reconcile.

Per tenant, in one transaction, the backfill:
- gives each visit the dépôt of its linked sale when that dépôt is a truck, else the truck frozen on its linked order;
- gives each delivered order the dépôt of its BL when that dépôt is a truck.

What cannot be known stays empty: it never looks at today's driver. Only empty columns are written, so it is safe with the app running and safe to run twice.

Production is Vercel + Neon (no VPS, no timers): run the commands from a machine that holds the production URLs. **Every command names the database.** `db:deploy` reads `DATABASE_URL_MIGRATE`, the backfill and reconcile read `DATABASE_URL`; a variable missing from the command line is read from `apps/api/.env`, which is the **local** database, and the command still prints a green result. So each line sets both:

```bash
# owner role, direct host (no -pooler in the name)
NEON_OWNER='postgresql://<owner>:<password>@<neon-direct-host>/<db>?sslmode=require'
# the URL the API uses on Vercel (erp_app)
NEON_APP='postgresql://<erp_app>:<password>@<neon-host>/<db>?sslmode=require'

# step 1, before the merge: the additive migration
DATABASE_URL_MIGRATE="$NEON_OWNER" DATABASE_URL="$NEON_APP" pnpm --filter @erp/api db:deploy

# step 3, after the API and the web are live
pnpm --filter @erp/api build    # local build of the CLIs, reaches no database
DATABASE_URL_MIGRATE="$NEON_OWNER" DATABASE_URL="$NEON_APP" pnpm --filter @erp/api db:backfill-vehicles   # "Visits given their truck: N. Delivered orders …: M."
DATABASE_URL_MIGRATE="$NEON_OWNER" DATABASE_URL="$NEON_APP" pnpm --filter @erp/api db:backfill-vehicles   # second run: 0 and 0
DATABASE_URL_MIGRATE="$NEON_OWNER" DATABASE_URL="$NEON_APP" pnpm --filter @erp/api reconcile              # still clean
```

Check in the Neon SQL editor, after step 1 and after step 3:

```sql
SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY finished_at DESC LIMIT 3;
-- 20261114232622_vehicle_first_distribution is there, with a finished_at
SELECT count(*) FROM visits v JOIN sales s ON s.id = v."saleId" JOIN warehouses w ON w.id = s."warehouseId"
 WHERE w.type = 'VEHICLE' AND v."vehicleId" IS NULL;
-- 0 once the backfill has run
```

**Contract release (later, not with phase 36):** making `Route.vehicleId` required waits until every company has converted its seller routes.

### Commune backfill (phase 40a: migrate before the API deploys, backfill after, **back up first**)

Phase 40a stores the official wilaya and commune codes next to the old text. The migration only adds columns. Clients written before it have text and no code until this backfill, and until then the statistics by wilaya, daïra and commune count them under "Non renseigné".

**Order:** back up, migrate (`db:deploy`, "Migrations on Neon" below) **before** the merge reaches production, let the API and the web deploy, then back up again and run the backfill twice.

For each client whose two codes are empty (archived ones included, they are in the past figures), the backfill reads the text with the one matcher (`resolveLocation`):
- one exact commune, also through a former wilaya, or a wilaya with no commune: the codes are set and their French names replace the text; the client's version goes up and one audit row (`CLIENT_LOCATION_BACKFILLED`) keeps the old text;
- anything else (not found, several communes, a commune of wilayas 59 to 69 still under review): nothing changes.

A code already there is never replaced. Sectors are not touched: choose their communes on screen.

It writes a CSV (`communes-backfill-<time>.csv` in `apps/api`, or the path given with `--out`; an existing file is never overwritten; git ignores the default name). It lists **every client with a text that was not matched** and **every client matched through a former wilaya**, to be checked by hand. It holds client names: keep it private. The second run changes 0 clients and lists only what is still not matched, so **keep the first file**: the former-wilaya rows are only in it.

```bash
NEON_OWNER='postgresql://<owner>:<password>@<neon-direct-host>/<db>?sslmode=require'
NEON_APP='postgresql://<erp_app>:<password>@<neon-host>/<db>?sslmode=require'

# 1. back up, and check that the dump opens (no backup, no backfill)
STAMP=$(date +%Y%m%d-%H%M%S); mkdir -p ~/backups/erp-neon/$STAMP
pg_dump "$NEON_OWNER" -Fc -f ~/backups/erp-neon/$STAMP/erp.dump
ls -lh ~/backups/erp-neon/$STAMP/erp.dump
pg_restore --list ~/backups/erp-neon/$STAMP/erp.dump | grep -c 'TABLE DATA'

# 2. run it twice
pnpm --filter @erp/shared build && pnpm --filter @erp/api build   # reaches no database
DATABASE_URL_MIGRATE="$NEON_OWNER" DATABASE_URL="$NEON_APP" pnpm --filter @erp/api db:backfill-communes   # "Clients changed: N."
DATABASE_URL_MIGRATE="$NEON_OWNER" DATABASE_URL="$NEON_APP" pnpm --filter @erp/api db:backfill-communes   # "Clients changed: 0."
```

When the owner approves `docs/review/communes-59-69.md` and the release that opens the gate is live, run it again: it then codes the clients of those communes.

**Contract release (later):** `apps/api/prisma/contract/phase-40-locations-contract.sql` drops the old text columns. It refuses to run while a text has no code.

### Visit teams and company target (phase 40f: migrate before the merge, **back up first**, no backfill)

Phase 40f freezes the supervisor and the chef de zone on each visit, and lets OWNER and MANAGER type a target for the whole company. The migration (`20261203090000_visit_team_company_target`) adds three empty columns and two indexes to `visits`, replaces a check on `sales_targets` by a looser one, and adds a unique index for the company rows. No existing row changes.

**Order:** back up, `db:deploy` on Neon, merge, the API live, then the web.

1. **Outside working hours.** Creating the indexes blocks writes to `visits`, the foreign keys also lock `users` against writes for a moment, and the check locks `sales_targets`. There is no `lock_timeout`. The time it takes on the production data was not measured.
2. Back up, check that the dump opens, then migrate:

   ```bash
   NEON_OWNER='postgresql://<owner>:<password>@<neon-direct-host>/<db>?sslmode=require'
   NEON_APP='postgresql://<erp_app>:<password>@<neon-host>/<db>?sslmode=require'

   # no backup, no migration
   STAMP=$(date +%Y%m%d-%H%M%S); mkdir -p ~/backups/erp-neon/$STAMP
   pg_dump "$NEON_OWNER" -Fc -f ~/backups/erp-neon/$STAMP/erp.dump
   ls -lh ~/backups/erp-neon/$STAMP/erp.dump
   pg_restore --list ~/backups/erp-neon/$STAMP/erp.dump | grep -c 'TABLE DATA'

   DATABASE_URL_MIGRATE="$NEON_OWNER" DATABASE_URL="$NEON_APP" pnpm --filter @erp/api db:deploy
   ```

3. Check in the Neon SQL editor:

   ```sql
   SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY finished_at DESC LIMIT 3;
   -- 20261203090000_visit_team_company_target is there, with a finished_at
   ```

4. Merge soon after. The visits recorded by the previous API in between have no frozen team: they are read with today's hierarchy and stay marked "estimé". They are not repaired later.
5. **API before web.** If the web is live first, a lead keeps the old home and /objectifs/suivi leaves out the factures card; the KPI pages and the new parts of the member page show an error until the API is live.

**Without the migration** the phase 40f API fails on every visit (create, read, correct) and on every statistic that reads visits or days worked (`/stats/home`, `/stats/kpi`, `/stats/members`, `/stats/objectives`, the visits view of /statistiques). Saving a company target is refused by the old check. Sales do not use the new columns.

**Rollback.** Put the previous API and web back and leave the migration in place: it is additive. This was read in the code, not run:
- new visits again have no frozen team (same as step 4);
- a company target stays in `sales_targets` but the previous version does not show it: the company figure is again the sum of the teams;
- the company copy of a month that has a company target ("Copier le mois dernier" for the whole company) most likely answers 500. A team copy works. Do not delete the row by hand: it is the user's target, and it comes back with phase 40f. Until then, copy team by team.

### Posts and their history (phase 41a: **back up first**, migrate before the merge, backfill after)

Phase 41a makes the post (a field zone) the key before the person. The migration (`20261204090000_posts_history`) adds the table `zone_responsible_assignments` (append-only, RLS), two empty columns and two indexes on `sales`, two empty columns and four indexes on `visits`, two empty columns on `sales_targets` with a new check and three partial unique indexes (the 40f company index is replaced by one that leaves truck and post rows out; the new one is built before the old one goes). No existing row changes. `orders` get no column: 40f froze no team on them.

**Order:** back up, `db:deploy` on Neon, merge (API and web deploy), then back up again and run `db:backfill-posts` twice. The second run must print 0.

1. **Outside working hours.** Creating the indexes blocks writes to `sales` and `visits`, the foreign keys lock `field_zones`, `warehouses`, `users` and `tenants` against writes for a few ms each, and the check locks `sales_targets`. There is no `lock_timeout`. Measured on a local copy of 1.3 M visits and 355 k sales (audit 04p): the whole file 2.9 s, the longest index 0.8 s on `visits` and 0.3 s on `sales`, each foreign key 5 to 23 ms; at 3.6 M visits and 1 M sales that is about 12 s of blocked visit writes in 4 steps and about 1 s on sales locally, more on Neon (not measured there).
2. Back up, check that the dump opens, then migrate:

   ```bash
   NEON_OWNER='postgresql://<owner>:<password>@<neon-direct-host>/<db>?sslmode=require'
   NEON_APP='postgresql://<erp_app>:<password>@<neon-host>/<db>?sslmode=require'

   # no backup, no migration
   STAMP=$(date +%Y%m%d-%H%M%S); mkdir -p ~/backups/erp-neon/$STAMP
   pg_dump "$NEON_OWNER" -Fc -f ~/backups/erp-neon/$STAMP/erp.dump
   ls -lh ~/backups/erp-neon/$STAMP/erp.dump
   pg_restore --list ~/backups/erp-neon/$STAMP/erp.dump | grep -c 'TABLE DATA'

   DATABASE_URL_MIGRATE="$NEON_OWNER" DATABASE_URL="$NEON_APP" pnpm --filter @erp/api db:deploy
   ```

3. Check in the Neon SQL editor:

   ```sql
   SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY finished_at DESC LIMIT 3;
   -- 20261204090000_posts_history is there, with a finished_at
   ```

4. Merge. The previous API keeps working on the migrated database (every new column is nullable and nothing reads them). The phase 41a API does **not** work without the migration: Prisma reads the new columns of `sales` and `visits`, so sales, visits and the statistics answer 500.
5. When the API is live, back up again (step 2 without `db:deploy`), then run the backfill twice:

   ```bash
   pnpm --filter @erp/shared build && pnpm --filter @erp/api build   # reaches no database
   DATABASE_URL_MIGRATE="$NEON_OWNER" DATABASE_URL="$NEON_APP" pnpm --filter @erp/api db:backfill-posts   # first run, see the four lines below
   DATABASE_URL_MIGRATE="$NEON_OWNER" DATABASE_URL="$NEON_APP" pnpm --filter @erp/api db:backfill-posts   # second run: 0 zones, 0 sales, 0 visits given
   ```

   One command runs two parts, part 2 after part 1, and prints:

   ```text
   Posts backfill over T tenants.
   Zones given the first row of their holder history: N.
   Sales given their posts: N; left without a post: M.
   Visits given their posts: N; left without a post: M.
   ```

   **Part 1** writes one row per zone that has a responsible and no history yet (deleted zones too): that responsible, from the zone's creation. A zone with any history row is never touched. A zone whose holder was changed through the 41a API before the backfill already has its rows (the change writes the same first row itself).

   **Part 2** then reads every sale and visit that has no post yet, by batches of 5 000 (one transaction per batch), and gives it the posts of its frozen team at the moment it was frozen, from the history part 1 completed. "Left without a post" counts the rows it could not resolve: from before the team freeze (40e / 40f), or whose team held no post then. They stay "Sans poste" and are read again by every run, so the second run prints the same "left without a post" and **0 given**. Sales made between the deploy and the backfill by supervisors whose zone had no history yet are among those given a post by the first run.

```sql
-- after step 5: every zone with a responsible has a history
SELECT count(*) FROM field_zones z WHERE z."responsibleUserId" IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM zone_responsible_assignments a WHERE a."zoneId" = z.id);
-- 0
```

**Rollback.** Put the previous API and web back and leave the migration in place: it is additive. Holder changes made through the previous version (zone edit) write no history row; the next backfill run gives such a zone a row only when it has none at all, so run the backfill again after the 41a API is back and check the history of the zones edited in between by hand. This part was read in the code, not run.

**Rollback after 41a has served: the targets.** Once the 41a API has saved a target on a truck or a post, or the transfer has run, `sales_targets` has rows with no person, no team and a `vehicleId` or a `zoneId`. The previous API does not know these columns: it reads every such row as **the company's target** (the company line and "reste à répartir" are wrong, and saving the company cell can overwrite a truck's target), and the people whose targets were moved show none. A rollback is clean only while this count is 0:

```sql
SELECT count(*) FROM sales_targets WHERE "vehicleId" IS NOT NULL OR "zoneId" IS NOT NULL;
```

Otherwise choose one:

- **Keep 41a** (preferred): fix forward, the targets stay right.
- **Move the rows back to the people**, after a backup (step 2 without `db:deploy`), with the owner connection, before the previous API serves. A truck row goes back to the truck's driver of today (else to its one linked pré-vendeur), a post row to the post's holder as his team target. A row that has no such person, or whose person already has that cell, is copied to `sales_targets_41a_rollback` with every other carrier row and removed from `sales_targets`, so the previous API never reads it; put it back by hand with the 41a API later if needed. Written and run on a test database (task 05), not on production:

  ```sql
  BEGIN;
  CREATE TABLE sales_targets_41a_rollback AS
    SELECT * FROM sales_targets WHERE "vehicleId" IS NOT NULL OR "zoneId" IS NOT NULL;
  WITH person AS (
    SELECT t.id, t."tenantId", t."periodStart", t.metric, t."scopeKey", t."createdAt",
      CASE WHEN t."vehicleId" IS NOT NULL THEN COALESCE(
        (SELECT u.id FROM warehouses w JOIN users u ON u.id = w."assignedUserId"
          WHERE w.id = t."vehicleId" AND u."deletedAt" IS NULL),
        (SELECT min(u.id::text)::uuid FROM users u WHERE u."linkedVehicleId" = t."vehicleId"
          AND u."deletedAt" IS NULL HAVING count(*) = 1)) END AS "userId",
      CASE WHEN t."zoneId" IS NOT NULL THEN
        (SELECT z."responsibleUserId" FROM field_zones z JOIN users u ON u.id = z."responsibleUserId"
          WHERE z.id = t."zoneId" AND u."deletedAt" IS NULL) END AS "teamManagerId"
    FROM sales_targets t WHERE t."vehicleId" IS NOT NULL OR t."zoneId" IS NOT NULL
  ), free AS (
    SELECT DISTINCT ON (p."tenantId", p."periodStart", p.metric, p."scopeKey", p."userId", p."teamManagerId")
      p.id, p."userId", p."teamManagerId"
    FROM person p
    WHERE (p."userId" IS NOT NULL OR p."teamManagerId" IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM sales_targets o WHERE o."tenantId" = p."tenantId"
        AND o."periodStart" = p."periodStart" AND o.metric = p.metric AND o."scopeKey" = p."scopeKey"
        AND (o."userId" = p."userId" OR o."teamManagerId" = p."teamManagerId"))
    ORDER BY p."tenantId", p."periodStart", p.metric, p."scopeKey", p."userId", p."teamManagerId", p."createdAt"
  )
  UPDATE sales_targets t SET "userId" = f."userId", "teamManagerId" = f."teamManagerId",
    "vehicleId" = NULL, "zoneId" = NULL
  FROM free f WHERE t.id = f.id;
  DELETE FROM sales_targets WHERE "vehicleId" IS NOT NULL OR "zoneId" IS NOT NULL;
  SELECT count(*) FROM sales_targets WHERE "vehicleId" IS NOT NULL OR "zoneId" IS NOT NULL; -- 0
  COMMIT;
  ```

  Two carrier rows of one cell that land on the same person: the oldest is moved, the other is only in `sales_targets_41a_rollback`. Compare that table with what was moved before you drop it.

## SVP test data on staging

Loads the SVP test figures (README "Local test data (SVP)") into an existing company of **staging**, from your laptop. Never run it against production: the scripts refuse it.

What it does to that company: it adds products, clients, trucks, posts and users whose names start with `SVP`, a dépôt and a caisse of their own, and the 2019 activity. It switches on the modules SVP needs, raises the number of price levels to 4 if lower, and prints each setting it changed. Its own products, stock, clients, caisses and users are not touched, and the run checks that at the end.

Before you start:

- The repo checkout on the laptop is the commit staging runs (`/health` shows it), with `pnpm install` and `pnpm build` done, Node 22, and the workbook at `../data/SVP Octobre 2019.xlsx`.
- The company's offer has room for 15 more users (seats and trucks, phase 38). The seed stops and writes nothing otherwise: raise the quantities on the company's page first.
- The company has no sale dated 2019 and has used Trésorerie at least once.
- Plan an hour in a quiet moment: the API of the private process uses the server's memory too.

### 1. Back up the staging database

On the server, as `deploy`:

```bash
STAMP=$(date +%Y%m%d-%H%M%S); mkdir -p ~/backups/$STAMP
docker exec erp-staging-db-1 pg_dump -U erp -d erp -Fc > ~/backups/$STAMP/erp.dump
ls -lh ~/backups/$STAMP/erp.dump
docker exec -i erp-staging-db-1 pg_restore -l < ~/backups/$STAMP/erp.dump | grep -c 'TABLE DATA'
echo "$STAMP"
```

On the laptop, copy it off the server and check the copy (the local `db` container reads it):

```bash
STAMP=...   # the value printed above
mkdir -p ~/backups/erp-staging/$STAMP
scp deploy@<server>:backups/$STAMP/erp.dump ~/backups/erp-staging/$STAMP/
ls -lh ~/backups/erp-staging/$STAMP/erp.dump
docker exec -i erp-saas-db-1 pg_restore -l < ~/backups/erp-staging/$STAMP/erp.dump | grep -c 'TABLE DATA'
```

No dump that opens, no seed.

### 2. Start the private API (fake clock)

The statistics date a sale by its validation, so the seed needs an API whose clock it can set. That is a **second** API process, started for the seed only and removed after. The staging API that is running is never restarted and never gets the clock. The seed folder is not in the image, so the one file the process needs is copied and mounted.

On the laptop, in the repo:

```bash
ssh deploy@<server> 'mkdir -p -m 700 /srv/erp/svp-seed'
scp apps/api/prisma/seed-svp/fake-clock.cjs deploy@<server>:/srv/erp/svp-seed/
```

On the server:

```bash
cd /srv/erp/svp-seed
# The same image and settings as the running API. The file holds secrets: removed in step 6.
(umask 077; docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' erp-staging-api-1 | grep . > api.env)
grep '^APP_ENV=' api.env      # must print APP_ENV=staging; stop otherwise
docker run -d --name erp-staging-svp-seed \
  --network erp-staging_default \
  -p 127.0.0.1:3901:3001 \
  --env-file api.env \
  -e SVP_FAKE_CLOCK=1 \
  -e RATE_LIMIT_PER_MINUTE=1000000 -e RATE_LIMIT_AUTH_PER_MINUTE=100000 \
  -e ACCESS_TOKEN_TTL_SECONDS=43200 -e LOG_LEVEL=warn -e SENTRY_DSN= \
  -v /srv/erp/svp-seed/fake-clock.cjs:/svp/fake-clock.cjs:ro \
  "$(docker inspect -f '{{.Config.Image}}' erp-staging-api-1)" \
  node -r /svp/fake-clock.cjs dist/main.js
curl -s http://127.0.0.1:3901/health        # status ok, same version as staging
docker logs erp-staging-svp-seed | grep 'fake clock'
docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' erp-staging-db-1
```

Keep the address the last line prints. The port is bound to `127.0.0.1` of the server only, and the container is on the stack's private network, not on `erp-edge`: Caddy cannot route to it.

### 3. Open the tunnel and set the variables

On the laptop, in its own terminal, left open (`<db address>` from step 2):

```bash
ssh -N -L 15432:<db address>:5432 -L 3901:127.0.0.1:3901 deploy@<server>
```

In the terminal that runs the seed. The database password is read from the server into the shell, never pasted or saved:

```bash
PGPW=$(ssh deploy@<server> "grep '^POSTGRES_PASSWORD=' /srv/erp/staging.env | cut -d= -f2-")
export DATABASE_URL="postgresql://erp:$(node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$PGPW")@127.0.0.1:15432/erp?schema=public"
export DATABASE_URL_MIGRATE="$DATABASE_URL"; unset PGPW
export SVP_TARGET=staging
export API_URL=http://127.0.0.1:3901
export SVP_TENANT_OWNER_EMAIL=<the company owner's email>
read -rs 'SEED_OWNER_PASSWORD?Password for the new SVP users: '; export SEED_OWNER_PASSWORD; echo
read -rs "SVP_OWNER_PASSWORD?The owner's own password: "; export SVP_OWNER_PASSWORD; echo
```

(`read -rs 'NAME?prompt'` is zsh; in bash use `read -rsp 'prompt' NAME`.) `SEED_OWNER_PASSWORD` must not be the demo password. The owner's password is only used to log in: the seed never changes it.

### 4. Run

Each command prints `Target: STAGING ...` and the number of companies in the database, then waits for you to type `staging`.

```bash
pnpm --filter @erp/api db:seed:svp            # master data: prints the company and its counts
pnpm --filter @erp/api db:seed:svp:activity   # stock, loads, BL, visits: longer than 20 minutes
API_URL=https://staging.debvora.com/api pnpm --filter @erp/api db:seed:svp:checks
```

- Check the company name the first command prints before going on.
- Every command can be run again after a dropped connection: nothing is created twice.
- The first two print `Old data unchanged`. If they report a change, stop and compare with the backup.
- The checks read through the public API and write `../seed-svp/out/REPORT-SVP-existing.md`. The two `/me/objectives` figures of October need the clock: run the checks with `API_URL=http://127.0.0.1:3901` to include them.

### 5. Reconcile

On the server, with `dc` of [Running compose by hand](#running-compose-by-hand) (`erp_env staging`):

```bash
dc exec api node dist/reconcile/reconcile.cli.js
```

It must end with no difference. See [Ledger reconcile](#ledger-reconcile).

### 6. Stop the private API

On the server, **even if a step failed**:

```bash
docker rm -f erp-staging-svp-seed
rm /srv/erp/svp-seed/api.env /srv/erp/svp-seed/fake-clock.cjs && rmdir /srv/erp/svp-seed
docker ps --filter name=svp-seed     # empty
```

On the laptop: close the tunnel, then `unset DATABASE_URL DATABASE_URL_MIGRATE SEED_OWNER_PASSWORD SVP_OWNER_PASSWORD`.

### Undo

The ledgers are append-only, so there is no delete script: restore the dump of step 1. **Everything written to staging after that dump is lost**, in every company. The dump is restored next to the database, then the two are swapped by name, so the seeded one is kept until you drop it.

On the server, with `erp_env staging`:

```bash
STAMP=...   # the dump of step 1
dc stop api web backup
docker exec erp-staging-db-1 createdb -U erp erp_restore
docker exec -i erp-staging-db-1 pg_restore -U erp -d erp_restore --exit-on-error < ~/backups/$STAMP/erp.dump
docker exec erp-staging-db-1 psql -U erp -d postgres -v ON_ERROR_STOP=1 \
  -c 'ALTER DATABASE erp RENAME TO erp_with_svp' -c 'ALTER DATABASE erp_restore RENAME TO erp'
dc up -d
dc exec api node dist/reconcile/reconcile.cli.js
dc exec backup backup-loop.sh --now
```

Check the app, then drop `erp_with_svp` when you no longer need it.

## Database roles

| Role | Used by | RLS |
|---|---|---|
| `erp` (owner) | migrations, seed, backups, restore drill, manual SQL | bypasses it, because it owns the tables |
| `erp_app` | the API (`DATABASE_URL`) | **bound by it** |

- Every tenant table has a row-level security policy. A row is visible only when its `tenantId` equals `app.tenant_id`, which the API's pool sets on every connection from the request's tenant. The system context (login, register, the nightly reconcile) sets `app.rls_bypass=on`.
- A connection as `erp_app` without these settings sees nothing and can't write.
- The role is created on the database's first start (`infra/postgres/init/10-app-role.sh`), and migrations grant it access to the tables.
- For a database that existed before (dev, or a restored old backup):
  ```bash
  psql "$OWNER_URL" -c "CREATE ROLE erp_app LOGIN PASSWORD '<APP_DB_PASSWORD>'"
  psql "$OWNER_URL" -f apps/api/prisma/app-role.sql
  ```

### Migrations on Neon (history, before phase 23)

Kept because the phase upgrade notes and the backfill sections below still name it, and for reading an old Neon database. Since phase 23, `deploy.sh` runs `prisma migrate deploy` on the VPS and no manual `db:deploy` is needed.

The Vercel deployment had no deploy script: migrations are run by hand, **before** the API version that needs them goes live (they are written so the running version works with them in place).

```bash
DATABASE_URL_MIGRATE='postgresql://<owner>:<password>@<neon-direct-host>/<db>?sslmode=require' \
  pnpm --filter @erp/api db:deploy
```

- `apps/api/prisma.config.ts` reads `DATABASE_URL_MIGRATE`, then `DATABASE_URL`, from the environment and then from `apps/api/.env`. Without the variable on the command line it migrates the **local** database and prints "All migrations have been successfully applied".
- The owner role, on the direct host (no `-pooler` in the name): a pooled connection can't take the migration lock.
- Check in the Neon SQL editor that the last migration is there:
  ```sql
  SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY finished_at DESC LIMIT 3;
  ```

### When to add PgBouncer

Parked. Not needed now. The RLS settings (`app.tenant_id`, `app.rls_bypass`) are session-level today: `set_config(..., false)` in `apps/api/src/prisma/tenant-pool.ts`. PgBouncer in transaction mode hands a different server connection to each transaction, so those settings would leak or vanish. It is not possible as is: the API first needs per-transaction settings (`set_config(..., true)` inside each transaction).

Think about it around 50 active companies, or when connections get close to `max_connections`. Check on each stack:

```bash
dc exec db psql -U erp -d erp -c "SELECT count(*) FROM pg_stat_activity"
dc exec db psql -U erp -d erp -c "SHOW max_connections"
```

### Reading a query plan

Run `EXPLAIN` **as `erp_app`**, with the tenant set, or it shows a plan the API never gets. The owner bypasses row-level security; under it, PostgreSQL only uses a condition as an index condition when its operator is leakproof (`float8` and `uuid` comparisons are, `numeric` ones are not). An index that looks used from the console can be dead for the API.

```sql
BEGIN;
SET LOCAL ROLE erp_app;
SELECT set_config('app.tenant_id', '<tenant uuid>', true);
EXPLAIN (ANALYZE, BUFFERS) SELECT ...;
ROLLBACK;
```

## Postgres shared memory and the stats queue

Large statistics queries use parallel hash joins, which take shared memory from `/dev/shm` in the db container. With 256 MB, ten one-year overviews at once filled it: the API answered 500 and a sale sent at the same time failed (test 37, 37-C1). Three limits prevent it.

| Setting | Variable (env file of the stack) | Production | Staging |
|---|---|---|---|
| `/dev/shm` of the db container (`shm_size`) | `PG_SHM_SIZE` | 1gb | 512mb |
| `max_parallel_workers_per_gather` | `PG_MAX_PARALLEL_WORKERS_PER_GATHER` | 1 | 1 |
| `max_parallel_workers` | `PG_MAX_PARALLEL_WORKERS` | 4 | 2 |
| Heavy statistics requests at once, per API process | `STATS_MAX_CONCURRENT` | 2 | 2 |
| Longest wait in that queue, ms | `STATS_QUEUE_TIMEOUT_MS` | 20000 | 20000 |
| Longest one statistics statement in Postgres, ms | `STATS_STATEMENT_TIMEOUT_MS` | 15000 | 15000 |

- `/dev/shm` takes RAM only while it is used, and only up to `shm_size`.
- A request that waits longer than the timeout answers 503 `STATS_BUSY` with `Retry-After: 5`; the web retries it twice. The API logs `statistics request queued` (with `waitMs`) when a wait passes 2 s, and `STATS_BUSY` as a warning when it gives up.
- A statistics fact statement that runs longer than `STATS_STATEMENT_TIMEOUT_MS` is cancelled by Postgres (`SET LOCAL statement_timeout`, per statement, gone at commit) and answers 503 `STATS_BUSY` like a full queue; the API logs `statistics statement timed out`. The setting never reaches sales.
- The queue covers the heavy statistics routes only. `my-vehicle`, `vehicle-day`, truck targets and client segments never wait.
- Changing `shm_size` or a `PG_*` value recreates the db container on the next deploy (a few seconds of downtime). The first deploy of these settings does that: run the production deploy at a quiet hour.
- Check after a deploy: `dc exec db df -h /dev/shm` and `dc exec db psql -U erp -d erp -c 'SHOW max_parallel_workers_per_gather'`.

### The error `53100`

```
ERROR: could not resize shared memory segment "/PostgreSQL.123456" to 8388608 bytes: No space left on device
```

It is SQLSTATE `53100`: `/dev/shm` is full, not the disk. Find it with `dc logs --since 24h db | grep -E "shared memory segment|53100"`. If it happens, check the two values above, lower `STATS_MAX_CONCURRENT` to 1, or raise `PG_SHM_SIZE`.

## Slow queries

The db container loads `pg_stat_statements` and logs every statement slower than 500 ms.

### Memory per stack

The VPS has 4 vCPU and 8 GB, shared by two stacks. Without these lines the production values apply. In `/srv/erp/staging.env`, uncomment the four `PG_*` lines that `infra/deploy/env.example` carries.

| Setting | Variable | Production | Staging |
|---|---|---|---|
| `shared_buffers` | `PG_SHARED_BUFFERS` | 1GB | 512MB |
| `effective_cache_size` | `PG_EFFECTIVE_CACHE_SIZE` | 3GB | 1536MB |
| `work_mem` | `PG_WORK_MEM` | 8MB | 4MB |
| `max_connections` | `PG_MAX_CONNECTIONS` | 100 | 50 |

`work_mem` is per sort or hash step, per connection, so the worst case is well above `work_mem` times `max_connections`. Do not raise it without checking free memory (`free -m`). A change needs `dc up -d db`, which restarts the db.

### Top 20 by total time

```bash
dc exec db psql -U erp -d erp -c "SELECT calls, round(total_exec_time) AS total_ms, round(mean_exec_time::numeric, 1) AS mean_ms, rows, left(regexp_replace(query, '\s+', ' ', 'g'), 100) AS query FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 20"
```

- `dc` and the exports it needs come from [One-off commands in the stack](#one-off-commands-in-the-stack). For staging, set them up with `staging`.
- A high `total_ms` with a low `mean_ms` is a cheap query called too often. A high `mean_ms` is a slow query.
- Reset the counters before a measurement (for example before a load test):
  ```bash
  dc exec db psql -U erp -d erp -c "SELECT pg_stat_statements_reset()"
  ```

### The slow log

Every statement over 500 ms is written to the db log as `duration: ... ms  statement: ...`.

```bash
dc logs --since 1h db | grep duration
```

The same lines go to Better Stack Logs with the rest of the db output.

### Reading a plan

Use the steps in [Reading a query plan](#reading-a-query-plan): run `EXPLAIN (ANALYZE, BUFFERS)` as `erp_app`, inside a transaction, with the tenant set:

```sql
BEGIN;
SET LOCAL ROLE erp_app;
SELECT set_config('app.tenant_id', '<tenant uuid>', true);
EXPLAIN (ANALYZE, BUFFERS) SELECT ...;
ROLLBACK;
```

`ANALYZE` runs the statement. Use it only on reads, or keep the `ROLLBACK`.

### Rule for new indexes

Every new index starts with `tenantId` (AGENTS.md, rule 5). Every query is filtered by the tenant, so an index that does not start with it is not used for the API's queries.

### Existing database

The extension is created on a database's first start (`infra/postgres/init/20-pg-stat-statements.sh`). For a database that existed before, run this once as the owner:

```bash
dc exec db psql -U erp -d erp -c "CREATE EXTENSION IF NOT EXISTS pg_stat_statements"
```

## Fiscal closings, signing keys and the backfill

Phase 45 (F3). The API closes every day, month and year of the fiscal journal (day D at 00:10 Algiers on D+2, month on day 2 of the next month, year on January 2), signs each closing, and can check every chain. The rules are in `docs/fiscal/dossier-technique.md` (sections "Clôtures", "Vérification", "Reprise des données existantes").

### Signing keys

One Ed25519 key per environment, made **on your own machine** (never on the server, never pasted in a chat). Staging and production never share a key. Run each step once for staging and once for production, and write the results in the table "Clés de signature" of the dossier (identifier, public key, date in service).

1. Make the key and keep it in the shell variable `K` (nothing is printed):

   ```bash
   K="$(node -e "const k=require('crypto').generateKeyPairSync('ed25519');console.log(k.privateKey.export({type:'pkcs8',format:'der'}).toString('base64'))")"; export K
   ```

2. Put it in the password manager, then in the environment file on the server, line `FISCAL_SIGNING_KEY=` of `/srv/erp/staging.env` or `/srv/erp/production.env` (`chmod 600`). `printf '%s' "$K"` shows it when you need to copy it.
3. Compute the public key and the key identifier (what `signingKeyId` shows on every closing):

   ```bash
   PUB="$(node -e "const c=require('crypto');const k=c.createPrivateKey({key:Buffer.from(process.env.K,'base64'),format:'der',type:'pkcs8'});console.log(c.createPublicKey(k).export({type:'spki',format:'der'}).toString('base64'))")"
   echo "$PUB"
   printf '%s' "$PUB" | openssl base64 -d -A | shasum -a 256 | cut -c1-16
   unset K
   ```

4. Deploy. The API refuses to start when the key is not valid (it names `FISCAL_SIGNING_KEY`); without a key closings are written unsigned and the log says so at boot. After the first closing, **Paramètres > Intégrité des données** shows the key identifier and the public key: they must equal step 3.

**Rotation.** Make a new key (step 1), then append the **public key of the old one** (`$PUB` of the old key) to `FISCAL_PUBLIC_KEYS` in the same env file (comma separated), set the new `FISCAL_SIGNING_KEY`, deploy. Old closings keep their old `signingKeyId` and still verify. Never delete a retired public key from `FISCAL_PUBLIC_KEYS` or from the dossier table: fill its "Retrait" date instead. A lost private key cannot be recovered: the closings it signed stay verifiable with its public key, new ones need a new key.

### The deploy step

`deploy.sh` runs, after the migrations and before the new API starts, `fiscal-backfill --check` (a one-shot compose service, same image and `erp_app` role as the API; it writes nothing) and reads its last line `FISCAL_BACKFILL_MISSING=<n>`:

- **0**: nothing else. The API is not stopped. This is every deploy after the first F3 one.
- **above 0** (the first F3 deploy on an environment, with the 2026 documents): it stops the `api` service (the container is kept), runs the backfill so the old documents enter the journal **in number order**, then starts the new version. About a minute for thousands of documents. The old API would otherwise keep writing live lines in the same chains.
- **the backfill fails**: the old `api` container is started again, the deploy fails, and the error is in the deploy log. Fix the cause, deploy again (the backfill is idempotent: it skips what is already journaled).
- **the check fails or prints no count**: the deploy stops before touching the API.

Before the first F3 deploy on **production**, take a base backup (`dc exec backup backup-loop.sh --now`, see [Backups](#backups)): the backfill only adds rows, but no write to production without a backup. Run the first F3 deploy on staging first, then check it with `fiscal:verify` below.

`infra/deploy/scripts/deploy-backfill.test.sh` rehearses this step with a stubbed `docker` (nothing missing, something missing, backfill failure, check failure). Run it with `bash infra/deploy/scripts/deploy-backfill.test.sh`.

### CLIs by hand

On the VPS as `deploy`, with `dc` set up as in [Running compose by hand](#running-compose-by-hand). They run as `erp_app` in the one-shot service, so they work while the stack is stopped:

```bash
# Close what is due now (the job does this every 10 minutes; use it to catch up):
dc --profile migrate run --rm -T fiscal-backfill node dist/fiscal/fiscal-close.cli.js
# How many documents have no journal line (writes nothing; last line FISCAL_BACKFILL_MISSING=<n>):
dc --profile migrate run --rm -T fiscal-backfill node dist/fiscal/fiscal-backfill.cli.js --check
# Check every chain and closing; exit code 1 and the first break of each chain when something differs:
dc --profile migrate run --rm -T fiscal-backfill node dist/fiscal/fiscal-verify.cli.js
```

Add `--tenant <id>` to any of them for one company. The backfill without `--check` also closes the past due periods at its end (`--no-close` skips that).

When `fiscal:verify` reports a break: do not change a row. The break names the chain, the `seq`, the expected and the stored value. Take a base backup, then restore the database to a copy (see [Restore](#restore)) to find when the row changed, and report it to the owner.

## Partenaires

A partner brings companies to the platform and earns a commission on every payment recorded for them. Phase 46 P1 gives the super-admin the screens; the partner's own login and portal come with P2. All of this is in `/admin/partenaires` (admin menu, "Partenaires").

### Create a partner and give him his links
1. Open `/admin/partenaires`, press "Nouveau partenaire", fill name, e-mail, phone. The balance limit (default 300 000 DA) and the settlement delay (default 30 days) can stay as they are.
2. After saving, the dialog shows two links: the referral link `<site>/inscription?ref=CODE` and the password link. Copy both and send them to the partner yourself.
3. The password link is shown once and is valid 7 days. If it is lost or expired, open the partner page and press "Nouveau lien de mot de passe" (this also closes his open sessions). The page where he uses it is built in P2.
4. A company signing up from the referral link is linked to him at 10 % (apport) while public signup is open. For any other company, open the company page, card "Partenaire", and choose the partner, the role (apport 10 %, apport et support 20 %) and, if needed, another rate. A change applies only to payments recorded after it.

### Record a remittance (the partner gave you money)
1. Open the partner page. The balance card says who owes whom ("Le partenaire doit à Debvora" or "Debvora doit au partenaire").
2. Press "Enregistrer un versement reçu", enter amount, method and reference. The balance goes down.
3. When Debvora pays him his commissions, press "Enregistrer un paiement au partenaire" instead.
4. A wrong remittance or payout is undone with "Annuler l'écriture" on its row (a reason is required). The row stays visible and an opposite row is added. Collections and commissions are never reversed by hand: cancel the payment (below).

### Cancel a payment
1. Open the company page, section "Paiements", press "Annuler le paiement" on the row and give a reason.
2. The payment stays in the list, struck through and marked "Annulé" (the company sees it the same way on its billing page). The subscription goes back to its earlier end date, and the collected and commission entries of the partner are reversed. Nothing is deleted.
3. If the API refuses (already cancelled, not allowed), the screen shows its message and changes nothing.

### The quantity hold job
The automatic undo of a quantity raise that is not paid within 15 days is not built yet. It comes with P2. Until then no hold is created and nothing runs.
## Close company sign-up (SIGNUP_CODE)

With `SIGNUP_CODE` empty, anyone who opens `/inscription` can create a company. Set it to close
sign-up to the public: the API then refuses `POST /auth/register` (`SIGNUP_CODE_INVALID`) unless
the form's "Code d'accès" matches. The login page has no sign-up link any more.

1. Make a code (12 characters or more) and keep it in your password manager:
   `openssl rand -hex 12`
2. On the server, add `SIGNUP_CODE=<the code>` to `/srv/erp/production.env` (and `staging.env` if
   wanted), then run the Deploy workflow (or restart the api container) so the API reads it.
3. To create a client company: open `https://app.debvora.com/inscription?code=<the code>` (the code
   is filled in) or type the code in the form. Never send that link to a client.
4. To change the code, edit the env line and restart the api. Empty line = sign-up open again.

## Rotate secrets

Rotate a secret right away if it may have leaked (a laptop was lost, a key was pasted into a chat, someone left), and otherwise once a year.

| Secret | How | Effect |
|---|---|---|
| `JWT_ACCESS_SECRET` | new value in `<env>.env`, then `deploy.sh <env> $(cat /srv/erp/<env>.current-tag)` | access tokens die. Clients refresh silently: refresh tokens are in the database, not signed with it |
| Sessions of a user | Paramètres → Sessions, or deactivate the user | immediate |
| All sessions (suspected breach) | `UPDATE sessions SET "revokedAt" = now(), "revokedReason" = 'REVOKED' WHERE "revokedAt" IS NULL;` as the owner | everyone logs in again (the API checks the session on every request) |
| `APP_DB_PASSWORD` | `ALTER ROLE erp_app PASSWORD '<new>'` as the owner, update `<env>.env`, redeploy | API reconnects |
| `POSTGRES_PASSWORD` | `ALTER ROLE erp PASSWORD '<new>'`, update `<env>.env`, `up -d backup` and redeploy | migrate and backup use the new one |
| Bucket keys | create a new key, update `<env>.env`, `up -d db backup` (db restarts: ~10 s), then delete the old key | archiving continues |
| `WALG_LIBSODIUM_KEY` | **don't rotate in place**: old backups need the old key. Set the new key, take a base backup at once (`backup-loop.sh --now`), keep the old key in the password manager for 30 days (the retention), then drop it | |
| Deploy SSH key | new key pair, replace `authorized_keys` and the `DEPLOY_SSH_KEY` secret | |
| Sentry DSN | rotate in Sentry, update `SENTRY_DSN` / `WEB_SENTRY_DSN`, redeploy | |

## Move from Neon to the VPS

Written for the owner, alone, on a quiet evening (Algiers time). Every command can be pasted as is. Secrets and the VPS IP are typed at a prompt, never inside a command. The compose helpers `erp_env` and `dc` are defined in [Running compose by hand](#running-compose-by-hand).

### What the script does

`/srv/erp/scripts/migrate-from-neon.sh` ([source](../infra/scripts/migrate-from-neon.sh)) runs on the VPS as `deploy`, from `/srv/erp`. CI copies it there on every deploy.

- It asks for the Neon owner URL with a hidden prompt: the **direct host** (no `-pooler` in the name), with `sslmode=require`. You read it in the Neon console on the night. It is never an argument and never printed.
- It compares `_prisma_migrations` on both sides and stops on any difference.
- It dumps the Neon `public` schema, **data only**, to `/srv/erp/neon-final-<stamp>.dump` (chmod 600) and copies that file to the backup bucket (`neon-final/`). Keep both copies.
- It restores into the stack database, resets the sequences, checks RLS and the `erp_app` grants, compares the row count of every table and the sums of every ledger and cached balance, then runs the ledger reconcile on the target.
- On success the last line starts with `MIGRATION OK`. On a difference it prints `DIFFERENCES: do not switch DNS. Rollback: ALTER ROLE erp_app LOGIN on Neon.`

Why data only: the schema, the RLS policies, the grants and the triggers come from the migrations that `deploy.sh` ran on the VPS. A schema copied from Neon could carry Neon roles and extensions. The data is the only thing that must move.

What it does not do: it never writes to Neon, it does not touch DNS, Vercel or the app containers, and it does not run the smoke tests.

Flags:
- `--env production` (default) or `--env staging`.
- `--dry-run`: steps 1 to 5 (checks, dump, copy to the bucket). The target is not changed.
- `--force-empty-target`: for a target that already holds companies. It first dumps the whole target to `/srv/erp/target-before-<stamp>.dump`, asks you to type the environment name, then empties it. Not needed on the night: production is empty.

Before a real restore the script always truncates every public table except `_prisma_migrations` (`RESTART IDENTITY CASCADE`), because migrations leave a few reference rows that the dump also contains.

Postgres version: Neon runs 18 (the owner checked `SELECT version()` on 2026-12-06: 18.7) and the VPS image is 18. The script refuses to run when the majors differ.

### Two days before (D-2)

1. **DNS TTL.** In Cloudflare, DNS, open the record `app.debvora.com` and set the TTL to 300 seconds (5 minutes). The record stays "DNS only" (grey cloud). While the site still points at Vercel, do not change the target yet.
2. **First deploy green.** Run the *Deploy* workflow for staging, then again with target `production` (see [Deploy](#deploy)). Check `https://staging.debvora.com/api/health` in a browser. `app.debvora.com` still points at Vercel, so check the production stack from the VPS, through Caddy's network:
   ```bash
   docker compose -f /srv/erp/deploy/caddy/compose.yml --env-file /srv/erp/deploy/caddy/.env exec caddy wget -qO- http://erp-production-api:3001/health
   ```
   It must answer with `"status"` ok and the deployed version. The production database is empty: only the migration reference rows exist. Caddy cannot get the `app.debvora.com` certificate yet (DNS still points at Vercel): errors about it in the Caddy log are expected until the night.
3. **Restore drill on the empty stack.** On the VPS, as `deploy` (the command is the one of [Monthly restore drill](#monthly-restore-drill)):
   ```bash
   mkdir -p /srv/erp/drills
   /srv/erp/scripts/restore-drill.sh --env-file /srv/erp/production.env \
     --image ghcr.io/islam-debbi-dev/erp-saas/postgres:18-walg-v3.0.10 \
     --report /srv/erp/drills/$(date +%F).txt
   ```
4. **Dry run into staging.** It is a real run with `--env staging`, so the restore, the comparison and the reconcile are all exercised. Staging uses the same `SECRETS_ENCRYPTION_KEY` as production, so the encrypted AI key copied from Neon can be read there. The script asks for the Neon URL:
   ```bash
   cd /srv/erp
   /srv/erp/scripts/migrate-from-neon.sh --env staging
   ```
   If staging already holds a test company, the script refuses. Add `--force-empty-target`: it dumps staging first, then asks you to type `staging`. Every check must be equal and the last line must start with `MIGRATION OK`. Note that this run reads Neon only: Neon is still live and nobody is locked out.
5. **Empty staging again.** It now holds a copy of real customer data. There is no flag for this: run the same `TRUNCATE` the script uses, after a dump of staging (no backup, no write):
   ```bash
   erp_env staging
   echo "$ERP_ENV"
   F="/srv/erp/staging-before-empty-$(date -u +%Y%m%dT%H%M%SZ).dump"
   dc exec -T db pg_dump -U erp -d erp --format=custom > "$F"
   chmod 600 "$F"
   ls -l "$F"
   pg_restore --list "$F" | head -5
   ```
   `echo` must print `staging`. The file must be more than a few KB and `pg_restore --list` must print table of contents lines. Only then empty it:
   ```bash
   dc exec -T db psql -U erp -d erp -v ON_ERROR_STOP=1 <<'SQL'
   SELECT 'TRUNCATE TABLE ' || string_agg(format('%I.%I', schemaname, tablename), ', ') || ' RESTART IDENTITY CASCADE'
   FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
   \gexec
   SQL
   dc exec -T db psql -U erp -d erp -t -c 'SELECT count(*) FROM tenants'
   ```
   The count must be `0`. If `pg_restore` is not installed on the host, run the check inside the container instead: `dc exec -T db pg_restore --list < "$F" | head -5`. Delete the staging dump once the cut-over is done: it holds customer data (`mv` it to your backup folder, do not use a wildcard).

### The night (D-0)

Allow 30 minutes of downtime for the companies, and more for yourself. Do the steps in order and stop at the first red check.

1. **Tell the companies.** Send the 30 minute window by your usual channel.
2. **Stop writes on Neon.** In the Neon SQL editor, as the owner. This is instant and reversible:
   ```sql
   ALTER ROLE erp_app NOLOGIN;
   ```
   ```sql
   SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'erp_app';
   ```
   Then open the Vercel app and try to log in. It must fail. If it still works, stop and repeat the second statement.
3. **Run the script.** From your machine:
   ```bash
   read -r -p 'VPS IP: ' VPS_IP
   ssh "deploy@$VPS_IP"
   ```
   On the VPS:
   ```bash
   cd /srv/erp
   /srv/erp/scripts/migrate-from-neon.sh
   ```
   Paste the Neon owner URL at the hidden prompt. Every comparison must be equal, the reconcile must be clean, and the last line must start with `MIGRATION OK`. Anything else: do the [Rollback](#rollback-of-the-night) below and do not touch DNS.
4. **Point DNS to the VPS.** In Cloudflare, set the `A` record `app.debvora.com` to the VPS IP, "DNS only". From your machine wait until the VPS IP shows (TTL is 300 s, so up to 5 minutes):
   ```bash
   read -r -p 'VPS IP: ' VPS_IP
   dig +short app.debvora.com
   echo "expected: $VPS_IP"
   ```
   Then open `https://app.debvora.com` and run the smoke test, all of it:
   - company login
   - super-admin login with the TOTP code
   - a sale
   - a versement
   - a facture PDF
   - a share link (see [One-off commands in the stack](#one-off-commands-in-the-stack) and open the link)
   - the assistant answers
   - Debvora login with a build that points at the new URL
   - the noindex header: run the loop of [Check noindex](#check-noindex)
   - on the VPS, `docker ps --format '{{.Names}} {{.Ports}}'` must publish only Caddy on 80 and 443, and never 5432

   Caddy could not get the `app.debvora.com` certificate while DNS pointed at Vercel, and it waits longer after each failed try. So as soon as `dig` shows the VPS IP, restart it on the VPS to make it ask at once:
   ```bash
   docker compose -f /srv/erp/deploy/caddy/compose.yml --env-file /srv/erp/deploy/caddy/.env restart caddy
   ```
   Then wait one minute before the first browser visit. A certificate error after two minutes: read `docker compose -f /srv/erp/deploy/caddy/compose.yml --env-file /srv/erp/deploy/caddy/.env logs --tail 50 caddy`.
5. **Apply the two `vercel.json`** from [Old clients after the cut-over](#old-clients-after-the-cut-over). From this step there is no way back to Neon.
6. **Backup now, then a restore drill.** On the VPS:
   ```bash
   erp_env production
   echo "$ERP_ENV"
   dc exec backup backup-loop.sh --now
   dc exec backup wal-g backup-list
   ```
   `echo` must print `production`, and the new backup must be in the list. Then run the drill command of [Monthly restore drill](#monthly-restore-drill) (same as in D-2, step 3) and record it in that table.
7. **Keep Neon for 14 days.** The role `erp_app` stays `NOLOGIN`. Write the delete date (the night date plus 14 days) in your calendar. On that date, delete the Neon project. Keep `/srv/erp/neon-final-*.dump` and its bucket copy for at least 90 days.

### Rollback of the night

- **Before step 5**: in the Neon SQL editor run
  ```sql
  ALTER ROLE erp_app LOGIN;
  ```
  Nothing else changes: Vercel still points at Neon, DNS still points at Vercel (or has not been switched yet). If DNS was already switched in step 4, put the old record back. Tell the companies the move is postponed, fix the cause, and run the whole night again. The script can run again: add `--force-empty-target`, because production now holds a partial copy.
- **After step 5**: there is no going back. Writes have gone to the VPS, so Neon is stale. Fix forward on the VPS (see [Rollback](#rollback), [Restore](#restore) and [Incidents](#incidents)).

### After the cut-over

1. **Rotate the Neon owner password** anyway: it was pasted in a chat. See [Rotate secrets](#rotate-secrets). It protects the project until it is deleted.
2. **Sentry DSN and uptime monitor** before the first real client: set `SENTRY_DSN` and `WEB_SENTRY_DSN` in `/srv/erp/production.env` and redeploy, then create the monitor on `https://app.debvora.com/api/health` (see [First server setup](#steps), steps 9 and 10).
3. **New APK release** with the default API URL `https://app.debvora.com/api`, and ask users to update.
4. **Remove the Vercel API rewrite 60 days after the cut-over** (parked: the date comes from the owner).
5. **Delete Neon** on the date written in step 7.

### Cut-over night, commands only

Paste the blocks in this order. The text between them says where to run them.

On your machine, step 2 (Neon SQL editor, two statements, one at a time):

```sql
ALTER ROLE erp_app NOLOGIN;
```

```sql
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'erp_app';
```

Check that the Vercel app no longer logs in. Then, step 3, on your machine:

```bash
read -r -p 'VPS IP: ' VPS_IP
ssh "deploy@$VPS_IP"
```

On the VPS:

```bash
cd /srv/erp
/srv/erp/scripts/migrate-from-neon.sh
```

The script asks for the Neon owner URL (hidden). Continue only if the last line starts with `MIGRATION OK`. Otherwise, in the Neon SQL editor:

```sql
ALTER ROLE erp_app LOGIN;
```

Step 4, DNS in Cloudflare, then on your machine:

```bash
read -r -p 'VPS IP: ' VPS_IP
dig +short app.debvora.com
echo "expected: $VPS_IP"
```

Repeat `dig` until it prints the VPS IP. As soon as it does, on the VPS (Caddy asks for the certificate at once), then the ports check:

```bash
docker compose -f /srv/erp/deploy/caddy/compose.yml --env-file /srv/erp/deploy/caddy/.env restart caddy
docker ps --format '{{.Names}} {{.Ports}}'
```

Wait one minute, then on your machine:

```bash
for host in app.debvora.com; do
  echo "== $host"
  curl -sI "https://$host/" | grep -i x-robots-tag
  curl -sI "https://$host/login" | grep -i x-robots-tag
  curl -sI "https://$host/api/health" | grep -i x-robots-tag
  curl -sI "https://$host/s/check-noindex" | grep -i x-robots-tag
  curl -sI "https://$host/api/s/check-noindex" | grep -i x-robots-tag
  curl -s "https://$host/robots.txt"
done
curl -s https://app.debvora.com/api/health
```

Do the rest of the smoke test in the browser (list in step 4), then step 5 (the two `vercel.json`, see the section above). Step 6, on the VPS:

```bash
erp_env() {
  export ERP_ENV="$1"
  export APP_TAG="$(cat "/srv/erp/$1.current-tag")" STACK_NAME="erp-$1" ENV_FILE="/srv/erp/$1.env"
  dc() { docker compose -p "erp-$ERP_ENV" -f /srv/erp/deploy/compose.yml --env-file "/srv/erp/$ERP_ENV.env" "$@"; }
}
erp_env production
echo "$ERP_ENV"
dc exec backup backup-loop.sh --now
dc exec backup wal-g backup-list
mkdir -p /srv/erp/drills
/srv/erp/scripts/restore-drill.sh --env-file /srv/erp/production.env \
  --image ghcr.io/islam-debbi-dev/erp-saas/postgres:18-walg-v3.0.10 \
  --report /srv/erp/drills/$(date +%F).txt
```

Step 7 has no command: write the Neon delete date (night date plus 14 days) in your calendar.

## Incidents

### The site is down (uptime alert)
1. `curl -s https://app.<domain>/api/health`:
   - `502` from Caddy means the api is down
   - `{"code":"DB_UNAVAILABLE"}` means the database is down
2. `erp_env production`, then `dc ps` and `dc logs --tail 200 api` (see [Running compose by hand](#running-compose-by-hand)).
3. If the api is crash-looping after a deploy, [roll back](#rollback).

### The database is down
1. `… ps db` and `… logs --tail 200 db`.
2. If it stopped, run `… up -d db`. Postgres replays its own WAL on start; wait for "ready to accept connections".
3. If it won't start (corrupt files, disk lost), don't delete anything. [Restore](#restore) into a new volume to the latest point, then switch over.
4. The api answers 503 `DB_UNAVAILABLE` while the database is down and recovers on its own when it's back.

### Disk full
1. `df -h` and `docker system df`.
2. A failing `archive_command` (bucket down, or a wrong key) makes `pg_wal` grow:
   - check `pg_stat_archiver.failed_count` and the db logs
   - fix the bucket or keys; Postgres catches up on its own
   - never delete files in `pg_wal` by hand
3. Clean up old images: `docker image prune -a --filter until=720h`. The current and previous tags are still in use, so they stay.
4. Logs rotate on their own (20 MB × 5 per container).

### A grossiste says a balance is wrong
1. Run the reconcile by hand for evidence.
2. Look at the client's statement (relevé) and the audit log.
3. A balance is never edited. A correction goes through an adjustment or avoir entry, with a reason that names the ticket.
