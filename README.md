# ERP-saas

Gestion commerciale SaaS for Algerian grossistes: products & stock, purchases, sales (BL, facture, avoir), client credit and versements, dashboards.

- Rules for AI agents and contributors: [AGENTS.md](AGENTS.md)
- Plan: [docs/ROADMAP.md](docs/ROADMAP.md) · Phase prompts: [docs/prompts/](docs/prompts/)
- How to run the phases in Claude Code: [docs/HOW-TO-RUN-WITH-CLAUDE-CODE.md](docs/HOW-TO-RUN-WITH-CLAUDE-CODE.md)
- Business rules: [docs/domain.md](docs/domain.md) · Architecture: [docs/architecture.md](docs/architecture.md)

## Setup

Requirements: Node 22+ (24 or 26 also work), Docker (Docker Desktop or OrbStack).

1. Enable pnpm: `corepack enable` (or `corepack install -g pnpm@11`).
2. Install dependencies: `pnpm install`.
3. Copy the env files: `cp apps/api/.env.example apps/api/.env` and `cp apps/web/.env.example apps/web/.env.local`.
4. Start Postgres (dev on 5432, tests on 5433): `docker compose -f infra/docker-compose.yml up -d db db_test`.
5. Create the tables: `pnpm db:migrate`.
6. Create the demo company: `pnpm db:seed`.
7. Start the API (http://localhost:3001) and the web app (http://localhost:3000): `pnpm dev`.
8. Open http://localhost:3000 and log in with the demo account below.
9. Optional, with the API running: `pnpm db:seed:activity` gives the dashboard's "À faire aujourd'hui" something to show (a client over his plafond, a product sold out, a cheque due today). It goes through the API, so every amount is posted like a real operation; running it again adds nothing, except a new cheque on a day none is due. `API_URL` defaults to `http://localhost:3001`.

### Demo account

| Company | E-mail | Password | Role |
|---|---|---|---|
| Grossiste Demo | `demo@grossiste.dz` | `Demo1234!` | OWNER |

Change the password with `SEED_OWNER_PASSWORD` in `apps/api/.env` before seeding a shared environment. Running the seed again changes nothing.

### Database roles (row-level security)

Every business table has a Postgres row-level security policy on top of the Prisma tenant filter. The policies bind `erp_app`, the role the API connects as (`DATABASE_URL`). They don't bind the owner `erp`, which runs migrations and the seed (`DATABASE_URL_MIGRATE`). The dev database creates `erp_app` on its first start.

A dev database created before phase 12 doesn't have the role. Create it once, then re-apply the grants:

```bash
docker compose -f infra/docker-compose.yml exec db psql -U erp -d erp -c "CREATE ROLE erp_app LOGIN PASSWORD 'erp_app'"
docker compose -f infra/docker-compose.yml exec -T db psql -U erp -d erp < apps/api/prisma/app-role.sql
```

The integration tests create the role on their own and run the whole suite as `erp_app`.

## Production

Production and staging run on one VPS (Contabo) with Docker Compose: `app.debvora.com` is production and `staging.debvora.com` is staging. Caddy handles TLS, and Postgres is backed up by WAL-G to a Cloudflare R2 bucket. See [`docs/runbook.md`](docs/runbook.md) for first server setup, deploy, rollback, backups, restore, the monthly restore drill and incidents.

### Vercel (before 2026-12, history)

Vercel (two projects, `apps/api` and `apps/web`) on a Neon Postgres ran production until the phase 23 cut-over. The two `vercel.json` files ([`apps/web/vercel.json`](apps/web/vercel.json), [`apps/api/vercel.json`](apps/api/vercel.json)) stay in the repo until a later cleanup release. After the cut-over the two Vercel projects only forward old clients to the VPS (`docs/runbook.md`, "Old clients after the cut-over"). The `VERCEL=1` serverless Chromium path in the API is kept for the same reason.

**Upgrade notes below.** Since phase 23, `deploy.sh` runs `prisma migrate deploy` on the VPS, so no manual `db:deploy` is needed. The notes that say "run the migration on Neon" stay as history, from the time Neon was production.

## Subscriptions and super-admin (phase 13)

New companies get a **30-day trial** on the Pro plan. After the period end they are `PAST_DUE` for 7 days (banner, everything still works), then `SUSPENDED`: read-only, they can still view, print and export, but every write answers `SUBSCRIPTION_SUSPENDED`. The status is computed from the dates on each request; there is no scheduled job. Plans and prices (Starter 2 500 DA, Pro 4 500 DA, Business 8 000 DA per month) are rows of the `plans` table, inserted by the migration and the seed; change a price there. Companies that existed before phase 13 are **free (pilot)**.

### Editions and modules (phase 13b)

A subscription has two parts: the **plan** (Starter / Pro / Business) sets the price and the limits, the **edition** (Essentiel / Import / Distribution / Entreprise) sets the modules on top of the core (`packages/shared/src/features.ts`). Price = plan price + the edition's supplement, a row of the `edition_prices` table: Essentiel 0, Import 1 500, Distribution 2 500, Entreprise 4 000 DA per month. Change a supplement in that table. Signup asks the company's activity and starts the trial on the matching edition; pilots are on Entreprise.

From the super-admin tenant page you change the edition and switch single modules on or off for one company (stored as `featureGrants` / `featureRevokes` on the tenant, audited). A module's routes carry `@RequireFeature(Feature.X)` and answer `403 FEATURE_NOT_IN_PLAN` when the company does not have it; its reports and exports stay readable and its data is never deleted. The API reads the modules on each request through a 60-second cache, so a change applies without a new login: at once on the instance that handled it, within 60 s on the others.

Payments are recorded by hand by the super-admin at `/admin` (BaridiMob, virement, espèces), which extends the period. The super-admin is not a company user: create one, once, with the owner database connection (`DATABASE_URL_MIGRATE`, or `DATABASE_URL` locally):

```bash
pnpm --filter @erp/api admin:create --email you@example.com --name "Your name"
pnpm --filter @erp/api admin:create --email you@example.com --reset   # new password + code, closes its sessions
```

On the VPS the same command runs from the api image: see "One-off commands in the stack" in `docs/runbook.md`.

It prints a password (shown once) and a TOTP secret with an `otpauth://` link: add it to an authenticator app (Google Authenticator, Aegis…). Login at `/admin/login` asks for both. "View read-only" on a company opens it in a new tab for 30 minutes; every write is refused, each request is logged in `platform_audit_logs`, and the company sees the visit in its own journal.

Sidebar help links come from the web env (`NEXT_PUBLIC_SUPPORT_WHATSAPP`, `NEXT_PUBLIC_TUTORIAL_*_URL`, see `apps/web/.env.example`); a link stays hidden while its variable is empty.

## Crédit avancé (phase 21)

- Supplier accounts: a validated bon de réception goes on the supplier account (minus what was paid at reception); règlements fournisseur (`RGF-YYYY-000001`) pay it. Fiche fournisseur under Achats → Fournisseurs, with the relevé fournisseur PDF.
- **After deploying phase 21, run the supplier ledger backfill once** (`docs/runbook.md`, "Supplier ledger backfill"); locally: `pnpm --filter @erp/api build && pnpm --filter @erp/api db:backfill-supplier-ledger`.
- Rapports → Balance âgée (clients and suppliers, Excel export), Clients → À relancer (WhatsApp), the "Chèques à échéance" dashboard card, and "Partager le lien" on the relevé and the facture (`/s/<token>`, 7 days, revocable). The share URL is built from the first `WEB_ORIGIN`.

## Dépôts et équipes (phase 24)

- Module `MULTI_UNIT` (editions Distribution and Entreprise). Each user works in some dépôts ("Travailler") and may see the figures of others ("Voir les statistiques"): Paramètres → Utilisateurs → Dépôts. The owner and users with "Tous les dépôts" see everything.
- Stock → Dépôts → a dépôt: what it sells (brands, categories), its manager, team and trucks. The header switcher filters lists, reports and the dashboard.
- Permissions are now per module (view / create / edit / cancel); the role defaults give everyone exactly what they had before.
- **After deploying phase 24, run the units backfill once** (`docs/runbook.md`, "Units backfill"); locally: `pnpm --filter @erp/api build && pnpm --filter @erp/api db:backfill-units`.
- **Phase 36: run the migration on Neon before the API deploys, the vehicle backfill after** (`docs/runbook.md`, "Vehicle backfill"). The phase 36 API answers 500 on dépôts, tournées, orders and visits until the migration is there; the previous version works with it in place. Deploy the web with the API: the previous web crashes on a tournée planned on a truck. Every command names the database, or it runs on the local one of `apps/api/.env` and still prints a green result:

  ```bash
  NEON_OWNER='postgresql://<owner>:<password>@<neon-direct-host>/<db>?sslmode=require'   # owner role, direct host
  NEON_APP='postgresql://<erp_app>:<password>@<neon-host>/<db>?sslmode=require'          # the API's URL
  # before the merge reaches production
  DATABASE_URL_MIGRATE="$NEON_OWNER" DATABASE_URL="$NEON_APP" pnpm --filter @erp/api db:deploy
  # after the API and the web are live (the second backfill run changes 0 rows)
  pnpm --filter @erp/api build
  DATABASE_URL_MIGRATE="$NEON_OWNER" DATABASE_URL="$NEON_APP" pnpm --filter @erp/api db:backfill-vehicles
  DATABASE_URL_MIGRATE="$NEON_OWNER" DATABASE_URL="$NEON_APP" pnpm --filter @erp/api db:backfill-vehicles
  DATABASE_URL_MIGRATE="$NEON_OWNER" DATABASE_URL="$NEON_APP" pnpm --filter @erp/api reconcile
  ```
- **Phase 40a: run the migration on Neon before the API deploys; after it, back up the database, then run the commune backfill twice** (`docs/runbook.md`, "Commune backfill"); the second run changes 0 clients. It writes a CSV of the clients to check: keep the first one. Locally: back up the database, then `pnpm --filter @erp/shared build && pnpm --filter @erp/api build && pnpm --filter @erp/api db:backfill-communes [--out <file.csv>]`.
- **Phase 40f: back up, then run the migration on Neon before the merge, outside working hours; the API goes live before the web** (`docs/runbook.md`, "Visit teams and company target"). Without the migration the phase 40f API answers 500 on every visit and on the statistics that read visits or days worked. The previous version works with it in place. There is no backfill.

## Dépenses et loyers (phase 25)

- Module `EXPENSES`, in every edition. Menu Gestion → Dépenses (owner, gérant): fast entry (amount first, category chip, today by default), cancel with a reason, categories (Loyer is kept). The migration adds the six default categories to every existing company; nothing to run after deploying.
- Baux: Dépenses → Loyers, or the Loyer block of a dépôt (with `MULTI_UNIT`). "Payer le loyer" prefills the next unpaid periods. A paid bail is closed, never edited.
- Rapports → Charges et loyers (`/rapports/charges`): rent by day from the baux plus the other dépenses, by category and by dépôt, Excel export with "Exporter". Rules: `docs/domain.md`, "Charges et loyers".
- The demo seed adds a yearly lease (1 200 000 DA, not paid) on the dépôt principal.

## DRH (phase 31)

- Module `HR` (Distribution and Entreprise, grantable per company). Screens under `/rh`: pointage du jour, month grid, employees, congés, calendar. `/mon-pointage` for a user linked to an employee.
- Salaries, avances and the employee ledger are hidden without `SALARY_VIEW` (owner by default), including in dépenses and the journal.
- A nightly job (02:30 Algiers) posts the congé accrual of the previous month and seeds the fixed fêtes; it catches up by itself after downtime.
- Self check-in needs `GEO_CHECK`, the setting in `/rh/calendrier` and a GPS point on the dépôt (`/stock/depots/<id>`).

## Vue d'ensemble (phase 26)

- With `MULTI_UNIT`, a manager who sees more than one dépôt lands on **Vue d'ensemble** (`/vue-ensemble`, first item of the menu): one card per dépôt (CA, cash in / out, marge, charges, résultat net, créances, stock, top seller, daily CA) for Aujourd'hui / Cette semaine / Ce mois / Mois dernier / a custom period. Tapping a card opens the dashboard on that dépôt; "Comparer" shows the dépôts side by side, with an Excel export. Rules: `docs/domain.md`, "Vue d'ensemble".
- The dashboard gains a "Résultat net du mois" card (every edition). A règlement fournisseur now records its dépôt (the header's, else the user's only one). One expand-only migration; nothing to run after deploying.

## Carte des clients (phase 35)

- With `GEO_CHECK`, **Clients > Carte** (`/clients/carte`) shows the live clients that have a GPS point, within the user's scope, with "Près de moi" / "Près de ce client" (straight-line distances). The route editor gets "Choisir sur la carte" and "Ordonner par proximité"; the seller's day gets a map view. The browser position is never stored nor logged.
- Tiles: OpenStreetMap by default, light use only (OSM tile policy). To switch provider, set `NEXT_PUBLIC_MAP_TILE_URL` and `NEXT_PUBLIC_MAP_TILE_ATTRIBUTION` on the web project (`apps/web/.env.example`).
- Paramètres > "Clients visibles par un livreur" (owner only): every client (default) or only the clients of the commandes given to him. "Clients proches" sends the position in the body of `POST /clients/nearby`, so no request log keeps it.
- Three additive migrations: the partial index `clients_tenant_geo_idx`, `20261113130000_livreur_scope` (one setting), and `20261113120000_clients_geo_float_index` (generated columns `lat_f` / `lng_f` and the index the API really uses under row-level security). **Run the migration before deploying the API**: the map and "Clients proches" read `lat_f` / `lng_f`, and the previous version works with them in place. On Neon, name the database, or the command migrates the local one of `apps/api/.env` and still prints "successfully applied":

  ```bash
  DATABASE_URL_MIGRATE='postgresql://<owner>:<password>@<neon-direct-host>/<db>?sslmode=require' \
    pnpm --filter @erp/api db:deploy
  ```

  Use the **owner** role and the **direct** host (not the `-pooler` one). Check afterwards: `docs/runbook.md`, "Migrations on Neon".

## Assistant IA (phase 30)

An in-app help assistant: how-to answers from `apps/api/src/assistant/help/` and read-only questions on the user's own data. It never writes.

**Turn it on.** Set `SECRETS_ENCRYPTION_KEY` (`openssl rand -base64 32`), then the super-admin opens `/admin/assistant`, picks a provider, model and key, enters the prices, and clicks "Tester la connexion". Until a provider applies, the button is hidden. Changing `SECRETS_ENCRYPTION_KEY` makes saved keys unreadable: enter them again.

- **Providers**: Anthropic, Gemini, or anything OpenAI-compatible through a base URL. Switching is a settings change, not a deploy.
- **Which config answers**: the company's own if it is enabled and allowed, else the platform's, else the dev env vars `AI_PROVIDER`, `AI_MODEL`, `AI_API_KEY`. A platform row switched off means off.
- **Own key**: the super-admin allows it on the company's page; the OWNER then uses `/parametres/assistant`. In `DEPLOYMENT_MODE=single` it needs no permission and the plan quota does not apply.
- **Limits**: 10 questions a minute and 100 a day per user; `Plan.aiQuestionsPerMonth` per company on the platform key.
- **Retention**: conversations are deleted after 90 days, by a nightly job on the VPS and on each question (Vercel has no reliable timer).
- **Data**: questions and tool results go to the chosen provider.
- **Help articles**: after changing a `.md` file or adding a screen, run `pnpm --filter @erp/api assistant:help`. A test fails if the bundle is stale. Changing the text also moves a hash test: bump `ASSISTANT_PROMPT_VERSION`.
- **Choosing a model**: `docs/assistant-eval.md`.

## Local test data (SVP)

A second tenant, "SVP Test - M'Sila", loaded from a real distributor workbook (October 2019 and the January to September history), to compare each screen with the Excel totals. Every script refuses a database that is not local, except the one named staging target below. The workbook has real names and is never committed; people and clients are anonymised.

1. Copy `SVP Octobre 2019.xlsx` to `../data/`, next to the repo (or set `SVP_XLSX`).
2. `pnpm db:migrate && pnpm db:seed`
3. `pnpm --filter @erp/api db:seed:svp` (company, catalogue, trucks, people, clients, objectives).
4. `pnpm build`, then `apps/api/prisma/seed-svp/api-local.sh` in its own terminal. It is the built API with a clock the seed can set; stop `pnpm dev` first (same port).
5. `pnpm --filter @erp/api db:seed:svp:activity` (stock, loads, BL, visits; about 20 minutes). A second run creates nothing.
6. `pnpm --filter @erp/api db:seed:svp:checks` (read only; writes `e2e/REPORT-SVP.md`).
7. Stop `api-local.sh`. `pnpm --filter @erp/api reconcile` checks stock and ledgers.

The report's PA / P-H text is written only when `../seed-svp/out/redact.txt` (outside the repo, one name per line) exists; set `SVP_OUT` to use another folder.

To start over: `pnpm --filter @erp/api exec prisma migrate reset` on the **local** database only (it erases the demo tenant too). There is no delete script.

Logins (password `SEED_OWNER_PASSWORD`, default `Demo1234!`):

| User | Login |
|---|---|
| Owner | `svp@test.local` |
| Chef de zone | `svp.chef@test.local` |
| Superviseurs (M'Sila ville, sud / Gros) | `svp.superviseur1@test.local`, `svp.superviseur2@test.local` |
| Vendeurs, one per truck with a seller | `svp.vendeur.dm01@test.local` (`dm02`... `dm05`, `ho01`, `ho02`, `ss01`, `dg01`, `dg02`, `gros01`) |

### Staging

The scripts can also fill an existing company of staging, from your laptop, through an SSH tunnel and a private API process. Follow [`docs/runbook.md`](docs/runbook.md) "SVP test data on staging": it starts with a backup.

`SVP_TENANT_OWNER_EMAIL=<owner>` writes into that company instead of creating one, locally too: names start with `SVP`, SVP gets its own dépôt and caisse, the company's data is left as it is, and the owner's password is asked (or `SVP_OWNER_PASSWORD`). The SVP users then log in as `svp.chef@svp.test.local`, `svp.superviseur1@svp.test.local` and so on.

## Everyday commands

```bash
pnpm lint && pnpm typecheck && pnpm test   # before every commit
pnpm build
pnpm --filter @erp/api test:unit           # API unit tests only
pnpm --filter @erp/api test:int            # API integration tests (needs db_test)
pnpm --filter @erp/api db:studio           # browse the dev database
```

Integration tests reset the **test** database (`DATABASE_URL_TEST`, port 5433) at the start of each run. They never touch the dev database.

`docker compose -f infra/docker-compose.yml up --build` also builds and runs the API and web containers. The API container runs in production mode, so give it a secret of your own (`JWT_ACCESS_SECRET=$(openssl rand -base64 48) docker compose ...`) and use Chrome or Firefox: its refresh cookie is `Secure`. In production mode the API refuses to start with `COOKIE_SECURE` off or with a secret copied from an env example file.

### Moving local data from 16 to 18

Local Postgres is now 18 and uses the volume `erp-saas_db_data_pg18`. Your old Postgres 16 data stays in the volume `erp-saas_db_data`, which nothing here deletes. To carry it over:

1. Dump the old data with a temporary 16 container (the old `db` container must be stopped):
   ```bash
   docker run -d --name pg16-dump -v erp-saas_db_data:/var/lib/postgresql/data postgres:16-alpine
   sleep 5
   docker exec pg16-dump pg_dumpall -U erp > ~/erp-dev-pg16.sql
   docker rm -f pg16-dump
   ```
2. Start the new database: `docker compose -f infra/docker-compose.yml up -d --wait db`.
3. Restore into it: `docker compose -f infra/docker-compose.yml exec -T db psql -U erp -d postgres < ~/erp-dev-pg16.sql`. Errors saying the `erp` role or database already exists are expected.
4. Once the app works on 18, you may remove the old volume yourself with `docker volume rm erp-saas_db_data`.

## Printing (PDF)

Documents (BL, facture, avoir, bon de réception, relevé de compte, reçu de versement) are rendered **on the server** as A4 or A5 PDFs by headless Chromium (puppeteer), so a print looks the same on every machine.

- `pnpm install` downloads the headless browser into `~/.cache/puppeteer` (allowed in `pnpm-workspace.yaml`). To use another Chromium, set `CHROMIUM_PATH` in `apps/api/.env`.
- On Linux without Chromium's system libraries, install them once: `npx puppeteer browsers install chrome-headless-shell --install-deps` (from `apps/api`).
- The Docker image installs Alpine's `chromium` and fonts and sets `CHROMIUM_PATH`.
- Settings → Documents: default format, footer text, "Non assujetti à la TVA" mention, timbre rule.

### Timbre fiscal

The timbre is a **tenant rule**, off by default: threshold, tranches (rate in % per amount band; the whole TTC is taxed at the rate of its band), minimum and maximum. It applies only to a facture paid in cash (espèces), is added to what the client owes and printed on the facture.

The values put in the demo seed (300 DA threshold, 1 % / 1.5 % / 2 % tranches, 5 DA minimum, 10 000 DA maximum) are **examples only**. Before enabling the rule for a real grossiste, verify every value against the **current loi de finances** and enter them in Settings → Documents.

## Repo layout

```
apps/api         NestJS API (Prisma, auth, tenancy, numbering, idempotency, audit)
apps/web         Next.js web app (French UI)
packages/shared  zod schemas, enums, error codes, money helpers shared by api and web
infra/           docker-compose
```
