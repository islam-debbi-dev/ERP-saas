You are a senior QA engineer testing **phase 37 (distribution statistics: `/statistiques`, the measure / dimension engine, per-vehicle targets, client segments, frozen line weight)** of the ERP SaaS in this repo, as it is on `main` today (phases 40f, 40g and 41a to 41c built on top of it). Your job is to **find and prove** problems, not to fix them. Be skeptical: big distributors will run their day from this screen, and one figure that does not add up loses the client.

## Task: Test 37, distribution statistics

Branch: `test/phase-37-distribution-stats`, from fresh `main`.
Phase 37 is merged (PR #76, migration `20261116045109_distribution_statistics`, test fix PR #77). Since then 40f (KPI cards, company target, Nb BL), 40g (app homes), 41a (posts, truck and post targets) and 41b/41c (post stats, tops) changed the same module, and phase 42 added `/statistiques/classements` (rankings, same engine): test it with the same rules (figures equal `/statistiques` for the same filters, scope, top clients only for OWNER / MANAGER). The spec is `docs/prompts/phase-37-distribution-statistics.md`: every rule and every row of its "Definitions" table is something to check.

Production is now the VPS (`https://app.debvora.com`, staging `https://staging.debvora.com`), Postgres 18. Neon and Vercel are gone: ignore every "Neon" / "Vercel" line in the older prompts.

Use **Node 22** for every command. Use graphify before reading or grepping widely.

### Read first (do not skip)
- `AGENTS.md` (sections 3, 5), `docs/ui.md` (phone checks), `docs/domain.md` section "Statistiques distribution", the spec above, `e2e/README.md`, `e2e/REPORT-36.md` (layout to copy) and `docs/prompts/test-36-vehicle-first.md` (same kind of task), the PR #76 description (Decisions and Not done: speed budget missed, Lighthouse 60 to 62, Cloudflare audit not run).
- API: `apps/api/src/distribution-stats/*` (`registry.ts`, `stats-query.service.ts`, `stats-scope.service.ts`, `distribution-stats.service.ts`, `kpi-stats.service.ts`, `objectives-stats.service.ts`, `vehicle-targets.service.ts`, `post-tops.service.ts`, `stats-links.ts`, `stats-xlsx.ts`, `stats-holders.ts`), where `weightKg` is frozen on sale / return / transfer lines, the client segments service and the import mapping.
- Shared: `packages/shared/src/distribution-stats.ts`, `targets-split.ts`, their tests, `errors.ts`, `features.ts`.
- Web: `apps/web/src/app/(app)/statistiques/**`, `apps/web/src/components/statistics/*`, `components/objectives/*`, the "Mon véhicule" card.
- **Existing tests, so you do not repeat them**: `apps/api/test/distribution-stats.int-spec.ts`, `kpi-*.int-spec.ts`, `objectives-*.int-spec.ts`, `post-*.int-spec.ts`, `targets-*.int-spec.ts`, the stats steps in `e2e/web/*.spec.ts` and `mobile.spec.ts`. Write in the report which spec rules they already cover, then spend your time on the rest.

### Ground rules
- **Never touch production or staging.** Against `app.debvora.com` and `staging.debvora.com` you may only send anonymous `GET` requests (check that `/api/stats/distribution/overview`, `/api/vehicle-targets` and `/api/client-segments` answer 401 without a token, nothing more). Everything else runs locally, on scratch databases of your own (`erp_test37*`), never the dev database `erp`.
- **Do not edit `apps/` or `packages/`.** New scripts, specs and SQL go under `e2e/` (`e2e/api/stats.ts`, `e2e/sql/stats-*.sql`, `e2e/web/stats.spec.ts`, `e2e/perf/`). A dev dependency goes in `e2e/package.json` only, named in the commit with its reason.
- Never skip, disable or weaken a test. Block map tiles in browser tests as test-35 does.
- A finding counts only with a proof: exact request / command / click path, expected (with the spec or AGENTS.md rule), actual, the file and line you believe is the cause. Otherwise "Suspected, not proven".
- Severity: **critical** (a figure wrong against the ledger / documents, a total that does not add up, another tenant's figures or trucks visible, a stats call that writes anything), **high** (500 on valid or hostile input, scope bypass inside a tenant: a truck, dépôt, team or cost value visible to a user who must not see it, feature gate bypass, a rate above 100 % where the spec caps it, an endpoint over the speed budget by more than 2x, a view unusable at 360 px), **medium**, **low**. Each critical / high gets a short fix proposal (what to change, which test would lock it). Do not fix.

### Before you start
Record in the report: commit hash, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, the e2e Playwright projects (counts, time). Then seed test data with a script under `e2e/` (not the app seed), **inviting every user through `POST /users/invite`**:
- tenant A (edition Distribution, `DISTRIBUTION_STATS` on): owner, a manager with VIEW_STATS on one dépôt only, a manager who OPERATEs one dépôt, a supervisor with a team of two sellers, a seller outside the team, two livreurs, a storekeeper, a user without `REPORTS_FINANCE`; 3 dépôts, 6 trucks of 3 types in 2 wilayas, one truck without capacity; products with and without weight, a family with sub-families, 2 brands; client segments (one archived) and clients without segment;
- a hand-made month of activity whose every figure you compute by hand **in a SQL truth file** (`e2e/sql/stats-truth.sql`): BL and direct factures, a facture grouping BLs (must not count twice), avoirs, a cancelled BL, versements incl. a bounced cheque and one collected without a truck, orders with partial, over- and cancelled deliveries, loads (LOAD transfers), damaged returns, seller sessions with an écart, visits (SALE / ORDER / NO_SALE with reasons, a corrected visit), a driver change in the middle of the month, lines sold before the frozen-weight migration (estimated weight);
- tenant B with the **same** truck codes, segment codes and product codes;
- a tenant on Essentiel (no `DISTRIBUTION_STATS`).

### Part A: Figures and additivity (`e2e/api/stats.ts`)
- Every row of the spec's Definitions table: API value = SQL truth value, to the cent / gram, for the overview, by-vehicle, by-dimension (each dimension), timeline, visits, vehicle-day, dispersion and the xlsx export of the same view.
- **Additivity**: for each measure x dimension, sum of rows (incl. "Sans véhicule" / "Autres") = overview total; the same figure in two views is equal; 40f KPI cards and 41b post views give the same totals as the 37 views for the same filters.
- Edge rules: drop size with 0 BL = null; taux de livraison computed per line and **never above 100 %**, open orders apart; recouvrement can exceed 100 % only through old debt; weight: frozen vs estimated flag, "poids inconnu (N lignes)" never a silent 0; taux de remplissage null without capacity; visites planifiées before a route existed.
- **Time**: Africa/Algiers day boundaries (a BL validated at 23:30 and 00:30 local), month ends, a leap year, `compare=previous|lastYear`, `groupBy=day|week|month`, the 366-day limit, `from > to`.
- **Truck attribution**: sale / visit / order / payment rules of the spec; a driver change mid-month keeps the truck's full figures and shows both drivers; a payment without truck goes to "Sans véhicule".
- Targets: `PUT /vehicle-targets` upsert unique per month x metric, `copy-previous` (second run idempotent), audit rows; réalisation vs objectif; how 41a truck / post targets and 40f company target relate (same number shown in every place?).
- Segments: CRUD, archive, import mapping of a "Type" column (unknown values listed, never auto-created).
- **Read only**: run every stats endpoint and compare a full row count + checksum of all business tables before / after (`e2e/sql/stats-no-write.sql`): nothing written except targets / segments on their own routes.

### Part B: Scope, isolation and security
- **Tenant isolation** on every stats, targets and segments route: tenant A with B's ids in every filter (`warehouseIds`, `vehicleIds`, `vehicleTypeIds`, `brandIds`, `categoryIds`, `productIds`, `segmentIds`, `clientIds`, post / zone ids) and in `vehicle-day`: never a B row or a B total, not even inside a sum.
- **Scope inside a tenant**: owner and `VIEW_ALL_WAREHOUSES` see all; VIEW_STATS / OPERATE on one dépôt sees that dépôt and its trucks only, **in the totals too**; supervisor his team's trucks; SELLER / LIVREUR only "Mon véhicule" (no other truck, no ranking with names); without `REPORTS_FINANCE` every cost / margin / CUMP value is null in the API and in the xlsx; compare sets of ids with SQL truth, not counts. Check the drill-down links: the list they open shows the same total under the same scope.
- **Feature gate**: Essentiel tenant and a tenant with `DISTRIBUTION_STATS` revoked by the super-admin: refused; menu entry hidden; filter not applicable -> `STATS_FILTER_NOT_APPLICABLE`.
- **Hostile input** (audit-02 B-4 style): huge / negative / malformed dates, 1 000 ids in a filter, duplicated ids, unknown `dimension` / `measure`, SQL-looking strings, lone surrogates, RTL override in segment names: 400, never 500, never a slow query (time each).
- `Cache-Control: private, max-age=60` on stats; no cache on targets writes.

### Part C: Speed budget (the main thing PR #76 missed)
- Bulk a scratch DB (`erp_test37_perf`) to **1 year, 40 trucks, 200 000 BL** (+ lines, payments, visits, orders in proportion) with a script under `e2e/perf/`, on Postgres 18 with the VPS memory settings from `infra/` (Contabo 4 vCPU / 8 GB: say which settings you applied).
- Time every endpoint (overview, by-vehicle, each by-dimension, timeline, visits, vehicle-day, dispersion, export, KPI cards, objectives, post tops) for 1 month and 1 year, cold and warm, p50 / p95 of 10 runs. Budget: **600 ms**. Write `EXPLAIN (ANALYZE, BUFFERS)` of every query over budget in `e2e/artifacts/test-37/perf/`, and for each say which index or query change would fix it (do not apply it).
- Run 10 concurrent overview calls of the same tenant and 3 tenants at once: p95 and whether other API routes (e.g. `POST /sales`) slow down.

### Part D: Upgrade and data
- The frozen weight: lines created before the migration show "estimé"; a product's weight changed after a sale does not change the frozen figure; a return and a transfer keep theirs.
- The 37 + 40f + 41a migrations applied on a copy with history: stats before and after the upgrade agree where the spec says they must.

### Part E: Web and phone (`e2e/web/stats.spec.ts`)
Run at 360 and 393 px in `ar` (RTL) and `fr`, plus 1280 px in `fr`.
- Every view of `/statistiques` and `/statistiques/kpi/[measure]`: sticky filter bar reachable, filter sheet, filters kept in the URL (reload and share), "Tableau" toggle shows the same numbers as the chart, xlsx export, tap a bar / tile -> drill-down list with the same total, empty states, "poids estimé / inconnu" states, the target editor.
- Formats: `1 234 567,89 DA`, `12,350 t`, `87,5 %`, truck codes and amounts keep their order inside Arabic text (bidi).
- Motion only as the spec allows, off under `prefers-reduced-motion`.
- No horizontal scroll, nothing on hover only, focus trapped in sheets, Escape closes, no raw i18n key in ar / fr / en.
- **Lighthouse (mobile)** on `/statistiques` against a local production build: performance, accessibility, best practices; target performance >= 80. Write the scores, the largest JS chunks and what pulls them in.
- Run the Cloudflare audit skill named in `docs/ui.md` -> Skills on `/statistiques` if it is available in this session; if not, say so.
- Screenshots of every state in `e2e/artifacts/test-37/`.

### The report
`e2e/REPORT-37.md`, in English, same layout as `e2e/REPORT-36.md`: what was tested, how to rerun (one command per part), baseline, which spec rules the existing tests already covered, results table, findings (critical and high first, each with its proof in `e2e/artifacts/test-37/`), the speed table (endpoint x 1 month / 1 year x p50 / p95), what holds up well, what you could not test and why. End with **go / no-go for showing `/statistiques` to a first real distributor** and a **fix plan** (small PRs in order, each with the test that would lock it). Do not open the fix PRs.

### Definition of done
- Parts A to E are in the report, or a part is listed as not done with the reason.
- Every finding reruns with one command.
- `git diff --stat origin/main -- apps packages` is empty.
- The new suites pass or fail only on the findings they prove; `pnpm lint && pnpm typecheck && pnpm test` still pass on Node 22.
- No request other than an anonymous `GET` was sent to `app.debvora.com` or `staging.debvora.com`.
- Push the branch and open a PR `test/phase-37-distribution-stats` with: What was tested, How to rerun, Findings (count by severity), Speed table, Decisions, Not done. CI green. **Stop. Do not merge.**
