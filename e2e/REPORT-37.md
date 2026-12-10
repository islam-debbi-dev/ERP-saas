# REPORT-37: phase 37 distribution statistics (`/statistiques`)

| | |
|---|---|
| Target commit | `384a345` (`origin/main`, merge of PR #110) |
| Branch | `test/phase-37-distribution-stats` |
| Date | 9 to 10 December 2026 |
| Prompt | Test 37 mission (phase 37 QA brief); same kind of task as [`docs/prompts/test-36-vehicle-first.md`](../docs/prompts/test-36-vehicle-first.md) |
| Spec | [`docs/prompts/phase-37-distribution-statistics.md`](../docs/prompts/phase-37-distribution-statistics.md); rules extracted in [`test-37/spec-rules.md`](test-37/spec-rules.md) |
| Rule of the pass | Find and prove, never fix. Nothing under `apps/` or `packages/` was edited. Only anonymous `GET` requests went to `app.debvora.com` and `staging.debvora.com` ([proof](artifacts/test-37/prod-get-check.txt): six calls, six 401). |

## Status

| Part | Subject | State | Section |
|---|---|---|---|
| Baseline | gates and Playwright on `384a345` | done | [`00-baseline.md`](test-37/sections/00-baseline.md) |
| Coverage | spec rules against existing tests | done | [`01-coverage.md`](test-37/sections/01-coverage.md) |
| Seed | four companies and SQL truth | done | [`02-seed.md`](test-37/sections/02-seed.md) |
| A | figures and additivity | done | [`A-figures.md`](test-37/sections/A-figures.md) |
| B | scope, isolation, security | done | [`B-scope.md`](test-37/sections/B-scope.md) |
| C | speed budget (200 000 BL) | **pending** | |
| D | upgrade and frozen weight | done | [`D-upgrade.md`](test-37/sections/D-upgrade.md) |
| E | web and phone | **pending** | |

**Part C: pending.** **Part E: pending.** This is the draft of step 1. The findings list, the go / no-go and the fix plan are updated when C and E are merged in.

## 1. What was tested

| Suite | What | Size |
|---|---|---|
| Seed (`api/stats-seed.ts`, `sql/stats-seed-history.sql`) | Company A (Distribution, 9 roles, 3 dépôts, 6 trucks, a month of activity computed by hand), B (same codes, leak detector), E (Essentiel), D (`DISTRIBUTION_STATS` revoked). Every user invited through `POST /users/invite` | 4 companies |
| A, `api/stats.ts` | Every Definitions row D1 to D20, additivity of 22 dimensions + by-vehicle, time rules, truck attribution, targets, segments, read-only proof | 261 checks, 11 281 figures compared with SQL |
| B, `api/stats-scope.ts` | Isolation with every id of B in every filter of 10 routes, scope of 13 users, feature gate, hostile input, cache headers | 224 checks, 667 timed calls |
| D, `test-37/part-d.sh` | Old code `c3e36f6` writes history, 15 migrations applied, backfills twice, stats before and after, frozen weight | 58 checks |
| C | speed budget, 200 000 BL | pending |
| E, `web/stats.spec.ts` | 360 / 393 / 1280 px, ar and fr, Lighthouse | pending |

The truth files (`sql/stats-truth.sql`, `sql/stats-truth-extra.sql`, `sql/stats-no-write.sql`, `sql/stats-upgrade.sql`) share no code with `apps/api`. Details of each seed: [`02-seed.md`](test-37/sections/02-seed.md).

## 2. How to rerun

Node 22 for everything. `pnpm build` first.

| Part | Command |
|---|---|
| Baseline | `bash e2e/test-37/baseline.sh` |
| Stack and seed | `e2e/test-37/stack.sh db && e2e/test-37/stack.sh migrate`, then `e2e/test-37/stack.sh api &`, then `cd e2e && pnpm test:stats:seed` |
| A | `cd e2e && pnpm test:stats:api` (about 40 s) |
| B | `cd e2e && pnpm test:stats:scope` (about 2 min) |
| D | `bash e2e/test-37/part-d.sh` |
| C | pending |
| E | pending (`cd e2e && pnpm test:stats:web`) |

Each finding below names its proof file under `e2e/artifacts/test-37/`. The two date findings also rerun without a server: `cd e2e && pnpm exec tsx api/stats-scope-schema.ts`.

## 3. Baseline (`384a345`)

Full detail: [`00-baseline.md`](test-37/sections/00-baseline.md).

| Command | Result |
|---|---|
| `pnpm lint` | pass |
| `pnpm typecheck` | pass |
| `pnpm test` | first run failed: 3 integration tests hit the 5 s Jest timeout on a loaded laptop; the whole integration project alone is green (95 suites, 1457 tests) |
| `pnpm --filter @erp/web test` | pass, 346 tests |
| shared tests | pass, 887 tests |
| `pnpm build` | pass |
| Playwright desktop | 204 pass, 0 fail |
| Playwright mobile (393) | 195 pass, 3 fail, 6 not run |
| Playwright mobile-360 | 59 + 136 pass over two runs, 3 fail, 6 not run |

The one reproducible Playwright failure is `mobile.spec.ts:803` at `/stock/vehicules/[id]` (no visible `h1` after 20 s, `ar` and `fr`, both phone projects), with a follow-on `PLAN_LIMIT_REACHED` in the assistant test. It exists on `main` and is not a phase 37 finding. The host slept during the first runs, which is why some counts come from reruns.

## 4. What the existing tests already covered

Full table: [`01-coverage.md`](test-37/sections/01-coverage.md). Read only, matched by test name; "covered" means asserted, not proven passing.

- Phase 42 `/statistiques/classements` does not exist on `384a345`: the mission's K1 to K6 are untestable.
- The main suite is `apps/api/test/distribution-stats.int-spec.ts`. It covers D3, D6, D17 and D20 fully and most other Definitions partly, on one fixture.
- Not asserted anywhere: R1 (no write on read) and R2 (the web never computes), `D14` ADJUST replacing the écart, additivity through the API with filters and a restricted reach, "Autres" beyond 50 rows through `/stats/distribution`, the days around Algiers midnight.
- `e2e/web/stats-qa.spec.ts:4` says it is not in a Playwright project, but `e2e/web/playwright.config.ts:40-50` lists it in all three: the comment is stale.

Parts A and B were written to fill exactly those gaps.

## 5. Results

| Part | Checks | Pass | Fail | Informational | Findings |
|---|---|---|---|---|---|
| A | 261 | 242 | 14 | 5 | 6 (all fails belong to a finding; no figure differed from SQL) |
| B | 224 | 204 | 20 | 0 | 4 (all fails belong to a finding) |
| D | 58 | 58 | 0 | 0 | 4 |
| C | pending | | | | |
| E | pending | | | | |

Part A, by area:

| Area | Pass | Fail |
|---|---|---|
| A1 figures against SQL truth (11 281 figures) | 148 | 0 |
| A2 additivity | 51 | 0 |
| A3 export and headers | 5 | 4 (Cache-Control) |
| A4 edge and time | 16 | 8 (impossible dates) |
| A4b load TTC | 0 | 1 |
| A5 targets | 12 | 0 |
| A6 segments | 8 | 1 |
| A7 read only (114 tables, count + md5) | 2 | 0 |

Part B, by area:

| Area | Pass | Fail |
|---|---|---|
| 1 Isolation (10 routes, every filter, plus targets, segments, kpi, objectives, members, home) | 121 | 0 |
| 2 Scope inside A | 54 | 4 (drill-down) |
| 3 Feature gate | 6 | 0 |
| 4 Hostile input | 16 | 12 (impossible dates) |
| 5 Headers | 6 | 4 (Cache-Control) |
| 6 Timing (slowest call 574 ms, a hostile-input upper bound, not the part C budget) | 1 | 0 |

Part D: 58 checks pass. Old figures are identical before and after the 15 migrations, the backfills change 0 rows on their second run, new stats equal SQL and the old dashboard (26 061,00 DA, 8 BL).

Speed table (endpoint x 1 month / 1 year x p50 / p95, cold and warm): **Part C: pending.**

## 6. Findings

No critical finding. One high, six medium, six low. Ids are final for Parts A, B and D; C and E findings will be added with the next free number in each severity.

### High

#### 37-H1: an impossible or malformed date gives a 500, or a 200 for a day that does not exist (found by A F1 and B F1)

- Request: `GET /stats/distribution/by-vehicle?from=2026-04-01&to=2026-04-31`. Also `overview?from=2026-13-01&to=2026-13-02`, `overview?from=2026-11-00&to=2026-11-10`, `vehicle-day?vehicleId=<truck>&date=2026-02-31`, `overview?from=&to=`, `from=-2026-01-01`, `from=99999-01-01`, `2026-11-01T00:00:00Z`.
- Expected (AGENTS.md section 4 "Every input validated"; mission: bad input is 400, never 500): 400 `VALIDATION_FAILED`.
- Actual: 500 `INTERNAL_ERROR` on all 10 stats routes for most strings. `2026-02-31` and `2026-02-29` (2026 is not a leap year) answer 200 on overview, by-dimension (product), timeline, dispersion, lost-clients and the xlsx, with figures that echo a day that does not exist. Only `yesterday` is refused correctly.
- Cause: `packages/shared/src/schemas/distribution-stats.ts:24` (`dateString` checks a regex only), used by `ranged` at `:116-123` and `statsVehicleDayQuerySchema` at `:155`. `rangeLength()` calls `parse()` in `packages/shared/src/periods.ts:10`, which throws a plain error, not a `ZodError`, so the global filter answers 500.
- Proof: `artifacts/test-37/part-a/impossible-dates.txt`, `artifacts/test-37/part-b/schema-dates.txt`, `artifacts/test-37/part-b/proofs.json`.
- Not a data risk: nothing is written, no other tenant is reached. It is an unhandled error on the main read paths, and a silent wrong answer for the 200 cases.
- Fix: make `dateString` accept only real calendar days (round trip through `Date.UTC`, or `z.iso.date()`), and let `ranged()` skip its refinements when a date already failed. One shared change fixes every route. Lock it with a table test of the dozen strings above in `packages/shared/src/distribution-stats.test.ts`, plus an HTTP case per route in `apps/api/test/distribution-stats.int-spec.ts` ("validates the query") expecting 400.

### Medium

#### 37-M1: the drill-down list is empty for a VIEW_STATS manager and for a supervisor (B F2)

- Request 1, `managerViewBatna` (VIEW_STATS on CDD Batna): `by-vehicle` for November shows LIV-01 with 2 BL (3 BL in the total, 7 378,00 DA). The row link `/ventes?status=VALIDATED&validatedFrom=2026-11-01&validatedTo=2026-11-30[&warehouseId=<LIV-01>]` opens `GET /sales?...&limit=100`, which returns `{"items":[],"nextCursor":null}`. SQL: 3 counted sales.
- Request 2, `supervisor`: `by-vehicle` shows VAN-01 (5 BL) and VAN-02 (4 BL), the same link opens 0 documents. SQL: 9 counted sales written by his own two sellers (`part-b/supervisor-sales-authors.txt`), so it is not a seed artifact.
- Expected (spec R33: the list a link opens shows the same total under the same scope): 3 and 9 documents. The owner and `managerOperateMsila` get the right lists.
- Cause (suspected, not proven): the sales list uses `ScopeService.saleWhere` (`apps/api/src/sales-force/scope.service.ts:690-698`, operate scope), while the statistics use the wider `statsWarehouseIds` and the lead reach of `StatsScopeService.reach` (`stats-scope.service.ts:55-80`).
- Fix proposal: hide the link when the list scope is narrower than the stats reach, or open the statistics view that details the figure. Lock with one test per scope (VIEW_STATS manager, supervisor) that follows each row link and compares document ids with SQL.
- Part E will confirm or refute this in the browser.

#### 37-M2: the TTC load value uses a price level other than 1 (A F2)

- Steps: product `A6-L2` priced 100 HT on levels 2 and 3 and none on level 1, opening stock 10, LOAD of 10 to VAN-03, `GET /stats/distribution/by-vehicle?from=2026-12-09&to=2026-12-09`.
- Expected (D11, `registry.ts:541-545` comment: "a product without a level-1 price counts 0"): `loadValueTtc` 0.00. Actual: 1190.00 (10 x 100 x 1.19). The CUMP cost is right (500.00).
- Cause: `registry.ts:569-579` uses `DISTINCT ON ... ORDER BY ..., pl.position`, so the first existing level wins.
- Fix: join the price on position 1 (or the tenant's first level). Test: an integration case next to the by-vehicle load value, with a product priced on level 2 only.
- Proof: `part-a/l1-load-ttc.json`.

#### 37-M3: a weight target is computed from estimated weights and does not say so (D-1)

- Proof: `PUT /vehicle-targets {period:"2026-11-01", targets:[{vehicleId:T1, metric:"POIDS_KG", targetValue:"100"}]}` then `GET /stats/distribution/by-vehicle?from=2026-11-01&to=2026-11-30`. The T1 `weightT` cell has `estimated: true`, but its objective is `{"achieved":"43.000","pct":"43.0"}` with no flag (`part-d/D-1-objective.json`).
- Expected (spec "Frozen weight"): old rows fall back to the current product weight and the figure is marked "estimé".
- Cause: `StatObjectiveDto` has no `estimated` field (`packages/shared/src/schemas/distribution-stats.ts:255`); `distribution-stats.service.ts:451` keeps only the value. The Objectifs view (`apps/web/src/components/statistics/views-vehicles.tsx:493`) shows `achieved` with no note (read in code, to confirm in Part E).
- Fix: add `estimated` to the objective DTO and show the note. Test: by-vehicle objective on an estimated cell.

#### 37-M4: a load line without weight is left out of "poids chargé" and "taux de remplissage" with no count (D-2)

- Proof: `GET /stats/distribution/vehicle-day?vehicleId=T1&date=2026-10-05`: 20 pieces of a product without weight are loaded, `loadWeightT` is `0.200000`, `fillRate` `5.7`, `weightUnknownLines` `0` (`part-d/D-2-vehicle-day.json`). Truth: `loadLinesWithoutWeight|T1|1`.
- Expected: spec says unknown weight is "never as 0 silently". It writes this under "Poids vendu" and does not name loads, so this is a spec gap as well as a code gap.
- Cause: `registry.ts:557` (`COALESCE(..., 0)`); `weightUnknownLines` reads sale lines only (`registry.ts:695`).
- Fix: count load lines without weight and show "poids inconnu (N lignes)" next to the fill rate. Test: a load with an unweighted product.

#### 37-M5: one truck and month can carry three different targets (A F3, design question)

- For VAN-01 in November 2026: by-vehicle shows a CA target of 10 000,00 DA (`vehicle_targets`), the truck page (`vehicles/:id/months`) shows `objective: null` (reads `sales_targets.vehicleId`), the company KPI card shows 30 000,00 DA, and the truck CA targets add up to 14 000,00 DA. Domain 41c says the old targets are not read on the truck page, so the code follows the text; a user who sets a truck target in `/statistiques` does not see it on the truck page.
- Not a wrong figure. Needs an owner decision: one editor or two. Proof: `part-a/p12-two-target-stores.json`.

#### 37-M6: migration locks on `sales` and `stock_transfers` at volume (suspected, not proven)

- `20261116045109_distribution_statistics` builds two indexes without `CONCURRENTLY` (`migration.sql:87`, `:90`), so writes on those tables wait while they build. On the small history of Part D nothing waited more than 20 ms; the time at 200 000 BL was not measured (disk, see section 8). Listed as medium because a distributor with a large `sales` table will feel it during the deploy. Part C may add a measure.

### Low

#### 37-L1: no `Cache-Control` on `export.xlsx`, `/stats/kpi/:measure`, `/stats/objectives`, `/stats/members/:userId` (A F4 and B F3)

Request: `GET /stats/kpi/caTtc?period=2026-11` as owner, no `Cache-Control` in the response. The other eleven stats reads send `private, max-age=60` (spec R31). No `public` header anywhere. Causes: `distribution-stats.controller.ts:174`, `kpi-stats.controller.ts:29,49`, `objectives-stats.controller.ts:23`. Fix: add the header (`private, no-store` for the xlsx), assert it per route. Proof: `part-a/cache-control.txt`. It is not clear from the spec whether the KPI routes were meant to be cached.

#### 37-L2: `POST /client-segments` drops unknown fields, `PATCH` refuses them (A F5)

`POST /client-segments {"code":"A6-XTRA","name":"A6 extra","tenantId":"<company B id>"}` answers 201 and creates the segment in the caller's company (nothing leaks). `PATCH` with the same extra key answers 400. Cause: `createClientSegmentSchema` at `packages/shared/src/schemas/distribution-stats.ts:420` is a plain `z.object`, the update schema at `:422` is `.strict()`. The same applies to `PUT /vehicle-targets` (extra keys dropped). Fix: `.strict()` on the create schema.

#### 37-L3: two "taux de succès" with different meanings (A F6)

`/stats/distribution/visits` `successRate` is visits with success / visits done (54,5 % in November). `/stats/objectives` `totals.successRate` is Nb BL / visits done (136,4 %, "it can pass 100 %", `docs/domain.md:339`, `:368`). Both follow their definition, but one key means two things. Rename the second or label both explicitly.

#### 37-L4: "Journée véhicule" document weights carry no "estimé" and drop unknown lines (D-3)

`vehicle-day?vehicleId=T1&date=2026-10-06`: `sales[0].weightKg` is `"14.000"`, estimated, and the BL's 2 pieces without weight are not in it (`part-d/D-3-vehicle-day.json`). Cause: `distribution-stats.service.ts:936`, `:1025`; `views-other.tsx:517` prints the number alone.

#### 37-L5: the "Vue globale" xlsx drops "poids inconnu (N lignes)" (D-4)

`GET /stats/distribution/export.xlsx?view=overview&from=2026-10-01&to=2026-11-30`: the header says "(estimé)", no cell gives the 1 unknown-weight line the API returns. The by-vehicle export has the column. Cause: `stats-xlsx.ts:117` (`overviewTable` writes the tiles only).

#### 37-L6: accepted inputs that a strict API would refuse (B F4, to decide)

- A segment name may hold control characters (BEL, ESC), zero-width characters and an RTL override (U+202E, U+2066); stored as typed (`part-b/proofs.json`, keys `segment-*`). A lone surrogate, NUL and 81 characters are refused. Part E must check the stats screen and the xlsx show them safely.
- Unknown query keys are ignored: `vehicleIds[]=<id>` returns the unfiltered totals, and a trailing comma in an id list is accepted.

## 7. What holds up well

- **Every figure equals the SQL truth.** 11 281 figures compared (every Definitions row D1 to D20, overview, by-vehicle, 21 dimensions, timeline, visits, dispersion, vehicle-day, xlsx) with 0 differences, to the cent and the gram.
- **Additivity holds** on 22 dimensions and by-vehicle, including "Sans véhicule" and "Autres": rows add up to the overview, the same figure is equal in overview, timeline, dispersion, visits, by-vehicle, KPI cards, objectives, posts (41b) and truck months (41c). No rate above 100 % where capped; recouvrement passes 100 % only on VAN-03, through old debt.
- **Read only.** About 68 stats requests for each of two companies changed nothing in 114 tables (count and md5); a control proves the snapshot sees a write.
- **Time.** Algiers day boundaries (23:30 and 00:30), month ends, leap day, week buckets, `compare` rules, 366 / 367 days, `from > to` all pass.
- **Truck attribution.** A driver change keeps the truck whole and shows both drivers; a payment without truck goes to "Sans véhicule".
- **Tenant isolation.** 121 checks, tenant A with every id of B in every filter of 10 routes, vehicle-day, months, targets, segments, kpi, objectives, members, home: no id or amount of B anywhere, not inside a sum.
- **Scope.** Owner, VIEW_STATS and OPERATE managers, `noFinance`, supervisor, storekeeper, sellers and livreurs all match SQL in rows and totals. Sellers and livreurs get 403 on all nine office routes. Without `REPORTS_FINANCE` every cost value is null, in the API and in the xlsx.
- **Feature gate.** Essentiel and revoked tenants are refused on every route including target and segment writes, and `/auth/me` hides the menu feature.
- **Hostile input** other than dates: 101 and 1 000 ids, duplicates, SQL text, invalid UTF-8, NUL, 23 hostile target bodies, segment names with surrogates: 4xx every time, slowest call 574 ms.
- **Upgrade.** 15 migrations apply on history in about 2 s, backfills are idempotent, old dashboard figures are identical before and after, and frozen weights do not move when a product weight changes.

## 8. Not tested, and why

- **Phase 42 `/statistiques/classements`.** Not on main at `384a345`; only the prompt exists. K1 to K6 untestable.
- **Import mapping of a "Type" column.** Already asserted by `apps/api/test/distribution-stats.int-spec.ts:1632-1690`; repeating it needs an uploaded workbook and creates clients.
- **Migration time and locks at volume.** Two attempts (200 000 and 50 000 BL) filled the shared Docker disk before a migration ran, so the step was dropped. From the SQL only: two non-concurrent indexes (see 37-M6).
- **The baseline failure `mobile.spec.ts:803`** is on main and is not a phase 37 finding.
- Part A: the "Autres" row (fewer than 50 rows per dimension in the seed), dimension `zone` (additivity only, no SQL truth), caisses (no caisse unit in the seed), planned visits when a route is older than the period, archived clients (D15), concurrent `PUT /vehicle-targets`, formula injection in xlsx names, R2 (the web never computes; needs a code review of `apps/web`).
- Part B: the rendered menu (checked from `/auth/me` and `navigation.ts:240-247`), feature revocation while a session is open, xlsx without finance for by-dimension, visits, dispersion and vehicle-day (only by-vehicle and timeline compared cell by cell).
- Part D: the posts backfill with real posts (the pre-37 schema has no field zones), the old API against the upgraded schema.
- Parts C and E: pending.

## 9. Go / no-go (draft)

**Draft: no-go until the date bug is fixed, then conditional go.** Final after Parts C and E.

1. The figures are right. Nothing in 11 281 comparisons differs from the ledger, tenants are isolated, no stats call writes. This is the part that loses a client if wrong, and it holds.
2. 37-H1 must be fixed first: a typo in a date URL returns a 500, and some impossible dates return figures for a day that does not exist. A distributor who shares or edits a link will hit it. The fix is one line in the shared schema.
3. 37-M1 (empty drill-down for a supervisor and a branch manager) will be seen in the first demo if the demo user is a supervisor. Check it in Part E before deciding, or demo as the owner.
4. The speed budget (600 ms) that PR #76 missed is not yet measured at 200 000 BL (Part C pending). Do not show it to a distributor with a large history before that number exists.
5. The weight notes (37-M3, M4, L4, L5) are honest gaps in "estimé" labelling, not wrong numbers. Tell the first distributor that old months' tonnage is an estimate.

## 10. Fix plan (small PRs, in order)

| # | PR | Finding | Test that locks it |
|---|---|---|---|
| 1 | `fix(stats): refuse impossible dates` (shared schema only) | 37-H1 | table test of 12 strings in `packages/shared/src/distribution-stats.test.ts`, one HTTP 400 case per route in `distribution-stats.int-spec.ts` |
| 2 | `fix(stats): drill-down links match the user's scope` | 37-M1 | per scope (VIEW_STATS manager, supervisor): follow each row link, compare document ids with SQL |
| 3 | `fix(stats): load value at price level 1` | 37-M2 | integration: product priced on level 2 only, `loadValueTtc` 0 |
| 4 | `fix(stats): mark estimated and unknown weights everywhere` | 37-M3, M4, L4, L5 | objective on an estimated cell, load without weight, vehicle-day and overview xlsx show the flag and the count |
| 5 | `fix(stats): Cache-Control on kpi, objectives, members, export` and strict create schema | 37-L1, L2 | header assertion per route, POST with extra key is 400 |
| 6 | `chore(stats): rename the second successRate` | 37-L3 | contract test on both DTOs |
| 7 | Decision, then PR: one target editor or a visible link between the two stores | 37-M5 | by-vehicle and truck months show the same target |
| 8 | Migration indexes `CONCURRENTLY` (new migration for a future change, never an edit of an applied one) | 37-M6 | migration lint, lock probe at volume |
| 9 | Strip control and bidi override characters from segment names, or isolate them on display | 37-L6 | segment with U+202E renders isolated in web and xlsx |

Items from Parts C and E will be slotted in by severity when those parts are merged.
