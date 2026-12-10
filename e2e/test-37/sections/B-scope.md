## Part B: scope, isolation and security

### What was tested

Tenant isolation, scope inside a tenant, the feature gate, hostile input and cache headers of the distribution statistics (phase 37), the KPI, objectives, members and home routes, the vehicle targets and the client segments. Real API (built, port 3371, connected as `erp_app`), real PostgreSQL (`t37-db`, `erp_test37`), 667 timed calls, 224 checks. Expected sets of ids and totals come from SQL written in the script, never from the service under test.

Tenants A, B, E and D were only read, except two refused writes aimed at B (a target on a truck of B, a PATCH and an archive on a segment of B); the script reads the database before and after and shows nothing changed. Every accepted write (hostile bodies, cache headers of writes) went to a company created by the script, named `T37B-...`.

Phase 42 classements is not on main: not tested.

### How to rerun

```bash
cd e2e && pnpm test:stats:scope            # all areas, about 2 minutes
T37B_ONLY=iso,scope,gate,hostile,headers pnpm test:stats:scope   # some areas only
pnpm exec tsx api/stats-scope-schema.ts    # proof of the date findings, no server needed
```

Needs the fixture of `pnpm test:stats:seed`. Each run creates two small `T37B-` companies.

### Results

| Area | Pass | Fail | Notes |
|---|---|---|---|
| 1 Isolation (tenant A with every id of B, in every filter of 10 routes, vehicle-day, months, targets, segments, kpi, objectives, members, home, no token) | 121 | 0 | No id or amount of B in any answer. A id plus B ids gives the same totals as the A id alone, for 8 filters on overview and by-vehicle. |
| 2 Scope inside A (owner, 2 managers, noFinance, supervisor, storekeeper, 3 sellers, 2 livreurs) | 54 | 4 | Rows, totals, client rows and refusals match SQL. The 4 failures are one finding (F2). |
| 3 Feature gate (E, D, menu, not applicable) | 6 | 0 | |
| 4 Hostile input | 16 | 12 | 12 failures are finding F1 (10 date cases, 2 vehicle-day cases). |
| 5 Headers | 6 | 4 | Finding F3. |
| 6 Timing | 1 | 0 | Slowest call 574 ms (`/stats/home` as supervisor). Nothing above 600 ms. |

Figures that match SQL (company A, November 2026): owner 15 BL / 23 403,33 DA; managerViewBatna 3 BL / 7 378,00 (trucks PRV-01, LIV-01 plus the sales of the dépôt itself); managerOperateMsila 9 BL / 13 288,33; supervisor 9 BL / 13 288,33; storekeeper 3 BL / 2 737,00. Row sets of by-vehicle are exactly the trucks in reach for the managers and the storekeeper, and contain every truck with activity for the supervisor.

Passing, in short:
- seller1..3 and livreur1..2: all nine office routes answer 403; `my-vehicle` shows only the truck the user drives, no other user id and no ranking key; another truck's day and months, the export and the targets answer 403 or 404; the member page and the KPI of an outside member answer 4xx.
- noFinance: `loadValueCost` is null and no cost-like key holds a value in overview, by-vehicle, by-dimension, timeline, vehicle-day and months. In the xlsx of by-vehicle and of timeline `loadValueCost`, the numbers only the owner's sheet has (6000, 14600, 9000, 2400, 32000 and 22400, 1200) are absent and there is no cost header.
- Essentiel (E) and revoked (D): every route, including targets and segments writes, is refused; `/auth/me` lists no `DISTRIBUTION_STATS`, so the menu entry (`apps/web/src/components/layout/navigation.ts:240-247`, feature `DISTRIBUTION_STATS`) is hidden. Tenant A's owner has it.
- `STATS_FILTER_NOT_APPLICABLE` (400): visits with `productIds` or `brandIds`, timeline `bcCount` split by product, `visitsDone` split by brand.
- Hostile input without a finding: reversed range, range over 366 days, text dates, repeated `from`, 101 and 1 000 ids in every filter (400; 1 000 ids is 37 KB of URL and Node answers 431 first, a 4xx), 100 ids accepted, 200 copies of one id count once, malformed ids, wilayas, enums, unknown dimension / measure / splitBy / view, SQL text, invalid UTF-8, NUL, a 5 000 character value, 23 hostile target bodies (1e13, negative, NaN, 4 decimals, duplicates, 1 001 rows, a lone surrogate, broken JSON), segment names with a lone surrogate, NUL or 81 characters (400).
- Target writes and segment writes send no `Cache-Control` (nothing to cache).

### Findings

#### F1 (high): 500 on malformed dates, on every stats route

Request (owner of A, any date range key): `GET /stats/distribution/overview?from=2026-13-01&to=2026-13-02`
Expected (AGENTS.md section 4 "Every input validated"; mission: "400, never 500"): HTTP 400 `VALIDATION_FAILED`.
Actual: HTTP 500 `INTERNAL_ERROR`.

Cases and what the shared schema does (`artifacts/test-37/part-b/schema-dates.txt`, from `pnpm exec tsx api/stats-scope-schema.ts`):

| `from`, `to` | Schema | Result over HTTP |
|---|---|---|
| empty (`from=&to=`) | throws `invalid day` | 500 on 9 of 10 routes |
| `-2026-01-01` | throws | 500 on all 10 routes |
| `99999-01-01` | throws | 500 on all 10 routes |
| `2026-13-01`, `2026-11-00`, `0000-01-01` | accepted | 500 on all 10 routes |
| `2026-11-01T00:00:00Z`, `2026-11-01' OR '1'='1` | not in the schema proof file; the regex refuses them | 500 observed on all 10 routes |
| `2026-02-31` | accepted | 500 on by-vehicle, by-dimension (client, depot), visits; 200 with an answer for a day that does not exist on overview, by-dimension (product), timeline, dispersion, lost-clients and the export |
| `yesterday` | refused | 400 (the only path that works) |

The 10 routes of the script: overview, by-vehicle, by-dimension (client, depot, product), timeline, visits, dispersion, lost-clients, export.xlsx.

Also `vehicle-day?vehicleId=<truck>&date=2026-02-31` and `date=2026-13-40`: 500 (lead L2 confirmed).

Cause (believed): `packages/shared/src/schemas/distribution-stats.ts:24` validates `from`, `to` and `date` with a regex only, and `ranged()` (`:116-123`) calls `rangeLength()` on those strings, which calls `parse()` in `packages/shared/src/periods.ts:10` and throws on a string it cannot read. Strings that pass the regex but are not days reach SQL or `Date` and fail there. The exception is not a `ZodError`, so the global filter answers 500.

Not a data risk (nothing is written, no other tenant is touched) but it is an unhandled error on valid-looking hostile input on the main read paths, and the 200 answers for `2026-02-31` return figures for a day that does not exist.

Fix proposal: make `dateString` check the real calendar day (parse and compare back, years 2000 to 2100) and make `ranged()` skip its refinements when either date failed; use the same type for `vehicle-day`, the `to` of `vehicles/:id/months` (already correct), and the period schemas. Lock with a table test in `packages/shared/src/distribution-stats.test.ts` (the 12 strings above, each refused) and an integration test that calls each route with 3 of them and expects 400.

#### F2 (medium): the drill-down list is empty for a VIEW_STATS manager and for a supervisor

Request 1, `managerViewBatna` (VIEW_STATS on CDD Batna):
`GET /stats/distribution/by-vehicle?from=2026-11-01&to=2026-11-30` shows LIV-01 with 2 BL (7 378,00 DA, 3 BL in the total). The link of the row and of the BL tile, `/ventes?status=VALIDATED&validatedFrom=2026-11-01&validatedTo=2026-11-30[&warehouseId=<LIV-01>]`, opens `GET /sales?status=VALIDATED&validatedFrom=2026-11-01&validatedTo=2026-11-30&limit=100`: `{"items":[],"nextCursor":null}`. SQL: 3 counted sales in that reach.
Request 2, `supervisor`: `by-vehicle` shows VAN-01 with 5 BL and VAN-02 with 4 BL; the same link opens 0 documents. SQL: 9 counted sales, written by seller1 and seller2, the supervisor's team (`artifacts/test-37/part-b/supervisor-sales-authors.txt`), so it is not a seed artifact.
Expected (spec R33, spec-rules.md: "the list a link opens shows the same total under the same scope"): the same 3 and 9 documents.
Actual: empty lists. `managerOperateMsila` and the owner get the right lists.

Cause (suspected, not proven): the sales list is scoped by `ScopeService.saleWhere` (`apps/api/src/sales-force/scope.service.ts:690-698`) with the operate scope (`warehouseIds`, `documentUserIds`), while the statistics use the wider `statsWarehouseIds` and the lead reach of `StatsScopeService.reach` (`stats-scope.service.ts:55-80`). A figure the user may see opens a list he may not.

Fix proposal: either hide the link when the list scope is narrower than the stats reach (the API knows both), or open the statistics view that details the figure instead of a list. Lock with a test per scope (VIEW_STATS manager, supervisor) that follows each row link and compares the document ids with SQL.

#### F3 (low): no `Cache-Control` on `export.xlsx`, `/stats/kpi/:measure`, `/stats/objectives`, `/stats/members/:userId`

Leads L3 and L4, confirmed. Request: `GET /stats/kpi/caTtc?period=2026-11` as owner; response headers have no `Cache-Control`. The other eleven stats reads send `private, max-age=60`. Expected (spec R31 and mission: `Cache-Control: private, max-age=60` on stats). Actual: absent on the four routes above, so a browser may keep a personal figure under its own heuristics. No `public` header was seen anywhere. Cause: no `@Header('Cache-Control', ...)` on `kpi-stats.controller.ts`, `objectives-stats.controller.ts` and `distribution-stats.controller.ts:174` (`export`). Fix: add the same constant (for the xlsx `private, no-store` is the safer choice). Lock with a header test per route.

#### F4 (low, to decide): inputs accepted that a strict API would refuse

- A segment name may hold control characters (BEL, ESC), zero-width characters and an RTL override (U+202E, U+2066); they are stored as typed (`artifacts/test-37/part-b/proofs.json`, keys `segment-*`). They stay text in JSON, but the stats screen and the xlsx must show them safely (bidi isolation): part E should look at it. A lone surrogate, a NUL and 81 characters are refused with 400.
- Unknown query keys are ignored, so `vehicleIds[]=<id>` returns the unfiltered totals instead of an error, and a trailing comma in an id list is accepted.
- `vehicleWilayas=59` is accepted (59 to 69 are the newer wilayas in `communes.ts`), so this is correct and only noted.
- Extra keys in a `PUT /vehicle-targets` body (for example a `tenantId` of B) are dropped, not refused; the stored row belongs to the caller's tenant (checked in SQL), so no impact.

### Not tested, and why

- Phase 42 rankings: not on main.
- The web menu itself was not rendered: hidden entry is shown from `/auth/me` features and the rules in `navigation.ts`. Part E covers the screens.
- Feature revocation while a session is open (token issued before the revoke): tenant D's token was issued after the revoke by the seed.
- The xlsx of every view without finance was checked for by-vehicle and timeline `loadValueCost`; overview carries no cost tile, and by-dimension, visits, dispersion and vehicle-day exports were not compared cell by cell.
- Concurrency of target writes and the copy of targets from another tenant's period: Part A and the existing suites own them.
- Timing was taken while Part A ran on the same API; the figures are an upper bound for hostile calls, not the budget of part C.
