# Existing test coverage (T37-02)

## What was tested
Read only. The rules in [`../spec-rules.md`](../spec-rules.md) were matched against the existing test names, and the main phase 37 suite against its assertions. No test was run, no database or server used. "Covered" means a test asserts it, not that it passes today (see the baseline section). For suites other than `distribution-stats.int-spec.ts` the match is mostly by test name.

How to rerun the listing:

```bash
grep -rnE "^\s*(it|test)(\.each)?\(" apps/api/test/{distribution-stats,kpi,objectives,post,targets,wilaya}*.int-spec.ts packages/shared/src/{distribution-stats,targets-split,kpi-cards,svp-figures}*.test.ts e2e/web/*.spec.ts
```

## Read this first
1. **Phase 42 is not built.** There is no `/statistiques/classements` page, rankings route or nav item on main 384a345; only `docs/prompts/phase-42-menu-sections-rankings.md` exists. K1 to K6 are untestable. The mission text says phase 42 added it.
2. `e2e/web/stats-qa.spec.ts:4` says it is not in a Playwright project, but `e2e/web/playwright.config.ts:40-50` lists it in all three. The comment is stale.

## File aliases
`apps/api/test/`: **DS** distribution-stats, **KS** kpi-stats, **KQ** kpi-qa, **KR** kpi-qa-rights, **KU** kpi-qa-rules, **OF** objectives-figures, **OQ** objectives-qa, **PS** post-stats-41b, **PQ** post-stats-qa-41b, **PF** post-stats-41b-fix, **PH** post-stats-41b-fix-history, **PR** post-stats-41b-rank, **PT** post-targets, **TG** targets-grid, **TF** targets-fixes-41a, **TQ** targets-qa-41a, **W** wilaya-41c (`.int-spec.ts`).
**SH** `packages/shared/src/distribution-stats.test.ts`. Web: **mobile**, **web**, **kpi**, **posts-41b**, **posts-41c**, **stats-qa** = `e2e/web/<name>.spec.ts`.

## Results
**C** covered, **P** partly, **N** not covered.

### Definitions
| Id | | Covered by | Missing |
|---|---|---|---|
| D1 | P | DS "gives each tile its hand-computed value"; OQ "counts neither a cancelled sale nor its avoirs", "counts BLs grouped on one facture of one seller once" | avoir of a sale from an earlier month; grouped facture and cancelled sale not asserted on `/stats/distribution` itself |
| D2 | P | same | fully returned BL; direct facture |
| D3 | C | DS tiles, by-vehicle; SH "gives no drop size with 0 BL" | |
| D4 | P | DS tiles, by-vehicle; SH "averages distinct products per BL" | same product twice on one BL (free unit) through the API |
| D5 | P | DS tiles, "marks a weight estimated", "freezes the weight on the line" | net of an unknown-weight return; both flags at once; facture from BLs share |
| D6 | C | DS tiles, by-vehicle, contract | |
| D7 | P | DS tiles (bounced excluded), by-vehicle | cancelled versement; truck owner at `createdAt` across a driver change |
| D8 | P | DS tiles; SH "lets the recouvrement exceed 100 %" | above 100 % through the API; CA <= 0 |
| D9 | P | DS tiles | J-1 with a non zero value; export of J-1 |
| D10 | P | DS "never lets the taux de livraison exceed 100 %"; SH | sale units with factors; partial delivery plus open order per truck beyond one fixture |
| D11 | P | DS by-vehicle (cost, TTC, supervisor null) | product with no level 1 price; price only on a non base unit; non VAT tenant; cancelled load |
| D12 | P | DS by-vehicle (48 %, null without capacity) | two loads; above 100 %; mix of trucks with and without capacity in a total |
| D13 | P | DS by-vehicle, vehicle-day | avaries on a cancelled sale |
| D14 | N/P | DS by-vehicle (one close, -100) | ADJUST replacing the écart; two adjusts; session outside the period |
| D15 | P | DS visits (3 planned, `planningKnownFrom`); OF "a pré-vendeur with his own route" | route older / newer than the period; archived client; two routes one client; day changes through `/stats/distribution` |
| D16 | P | DS visits; OF "does not count a visit corrected by another" | two visits same day, same client |
| D17 | C | DS by-vehicle, visits; SH zero bases | |
| D18 | P | DS "counts visits and the causes of non-achat" | corrected NO_SALE; two NO_SALE same client same day (reasons vs `visitsNoSale`) |
| D19 | P | DS "shows the réalisation of the month against the target" | CLIENTS_ACTIFS; above 100 %; a period of several months or a past month |
| D20 | C | DS tiles, contract | |

### Spec rules
| Id | | Covered by | Missing |
|---|---|---|---|
| R1 | N | | no before / after check of table contents |
| R2 | N | | review of web code for maths |
| R3 | P | DS "adds up"; OF "is equal for CA TTC..."; KQ "is equal on the KPI page, the objectives, ..."; PQ "the same figure on the home ranking..." | dispersion, vehicle-day, my-vehicle, export values, truck months against each other; with filters; BC, delivery, loads, avaries, écart |
| R4 | P | DS "Σ of the grouped rows equals the ungrouped total" (engine, 2 days, no filter); OF "adds up to the total"; PS additivity | through the API with filters and a restricted reach |
| R5 | P | KR "53 members, products and communes: others is right" (KPI) | `/stats/distribution/by-dimension` beyond 50 rows, "Autres" ratios and null distinct |
| R6 | P | DS "groups by ... brand and family" | a document whose TVA rounding leaves centimes, and one with centimes on an avoir |
| R7, R8 | C | DS by-vehicle | |
| R9 | P | DS by-vehicle (V3 takes, V4 delivers) | order without a truck |
| R10 | P | DS by-vehicle (collector's truck, dépôt payment) | driver changed after `createdAt`; backdated `receivedAt` |
| R11 | C | DS by-vehicle, adds up | |
| R12 | C | DS "keeps a truck whole across a driver change" | |
| R13 | P | DS "groups by ... dépôt" | row with a null dépôt |
| R14 | P | DS freeze test (sale), vehicle-day (return weight); SH | transfer and return keep theirs after a product change; facture from BLs |
| R15 | P | DS estimated test | after a real migration on history (mission part D) |
| R16 | C | DS filters, groups | |
| R17 | P | DS "applies every filter inside the facts" | `sectorIds`, `productIds` on non sale figures, `memberIds` etc. on distribution views |
| R18 | P | DS "refuses them, never ignores them" | dispersion, by-vehicle, lost-clients, export |
| R19 | C | DS "nulls the figures that cannot follow" | |
| R20 | P | DS "validates the query"; SH schemas | impossible dates (`2026-02-31`), 101 / 1000 ids, unknown measure over HTTP, SQL strings, surrogates |
| R21 | P | SH comparison periods; DS day before | `lastYear` through `/stats/distribution` |
| R22 | P | SH buckets; DS timeline day / month | `groupBy=week` over HTTP |
| R23 | P | KQ "the dates of a sale at 23:30 and 00:30"; OQ month boundary | versement, order, visit, load, avoir at the boundary; distribution views |
| R24 | P | DS tiles and comparison | sparkline over several buckets; trend down / flat |
| R25 | P | DS by-vehicle, adds up | archived / deleted truck with history |
| R26 | P | DS timeline; SH 8 split | `splitBy` a dimension; series add up |
| R27 | C | DS visits | |
| R28 | P | DS "recaps the day of a truck" | unloads with content; open session; no session |
| R29 | C | DS dispersion | |
| R30 | P | DS "writes the rows of a view as one sheet", daïra / commune titles | cell values of overview, timeline, visits, dispersion, vehicle-day; non finance export; formula injection in names |
| R31 | N | | no test asserts the stats header (KR / KS assert `no-store` on home only) |
| R32 | N | | mission part C |
| R33 | P | DS "opens a sales list with the same total" (truck, dépôt), "lists the versements"; web bar tap; KS "opens a list only when..." | restricted user following a link; with brand / product / wilaya filters; segment row link; orders and loads totals |
| R34 | C | DS "lists the clients lost" | more than the first page |
| R35 | P | DS owner | `VIEW_ALL_WAREHOUSES` non owner |
| R36 | P | DS "dépôt viewer only his dépôt" | OPERATE level; export / timeline / dispersion / visits / lost-clients under that reach; no MULTI_UNIT |
| R37 | P | DS supervisor; PS, PF post reach | |
| R38 | P | DS "gives a seller only Mon véhicule" (SELLER, LIVREUR) | PREVENDEUR; `lost-clients`; `vehicles/:id/months`; `/client-segments` |
| R39 | P | DS dépôt viewer; PS "a lead only gets results inside his scope"; W 404 | filter options and labels, targets list, drivers' names |
| R40 | P | DS supervisor `loadValueCost` null | user with export but without finance: xlsx; vehicle-day, by-dimension, timeline `measure=loadValueCost` |
| R41 | P | DS supervisor 403 on PUT | `copy-previous` 403; segment PATCH / archive 403; user without `REPORTS_VIEW` |
| R42 | P | DS "is refused without the module" (Essentiel); SH editions | super-admin revoke of `DISTRIBUTION_STATS`; targets / segment writes; menu hidden |
| R43 | P | DS "keeps companies apart on every endpoint"; PS tenant | brand, category, product, type, sector, post, route, member ids; export, lost-clients; copy-previous; segment archive |
| R44 | C | DS "sets a month of targets, audited" | concurrent PUT; archived truck |
| R45 | C | DS "removes a target and copies last month" | |
| R46 | P | PT bonuses (41a rows) | `vehicle_targets` against the bonus engine |
| R47, R48 | C | DS client segments, import | hostile names (RTL override) |
| R49 | N | | |
| R50 | N | | nav and dashboard / vue d'ensemble links |
| R51 | C | mobile "the statistics views fit the phone"; kpi "/statistiques: cards, KPI links and every view" | |
| R52 | P | web "the period moves the tiles"; mobile filter sheet | reload / share of filters; apply a multi-select; compare |
| R53 | P | mobile Tableau toggle (vehicles); kpi opens toggles in all views | table numbers equal chart / API; export button; info popover |
| R54 | N | | |
| R55 | P | mobile 360 / 393 ar and fr; kpi 14 px text | focus trap; hover only content |
| R56 | N | screenshots only | |
| R57 | N | stats-qa reduced motion covers home, KPI, member page, not `/statistiques` | |
| R58 | P | `apps/web/src/messages/messages.test.ts` (key parity) | raw keys on screen in en |
| R59 | P | web CA text | weights and rates |
| R60, R61 | N | kpi dark mode is the KPI page only | |
| R62 | N | | PR 76 reported 60 to 62 |
| R63 | N | API only | |
| R64 | N | | target editor on screen |

### 40e / 40f
| Id | | Covered by | Missing |
|---|---|---|---|
| F1 | C | OF caisses; OQ November | |
| F2 | C | KQ, KS "gives the same figure on home, ...", OF, OQ | |
| F3 to F7 | C | KS card and days; KU state; SH / kpi-cards | |
| F8 | C | TG company target; OF; KU | |
| F9 | C | TG NB_BL; OF; KU | |
| F10 | C | KS "opens a list only when it shows the same documents" | |
| F11, F12 | C | OF, OQ, KU | |
| F13, F14 | C | KS scope; KR | |

### 41
| Id | | Covered by | Missing |
|---|---|---|---|
| P1, P2 | C | PS, PH | |
| P3 to P7 | C | PT, TF, TQ, TG | |
| P8 | C | PS handover; PF; PQ | |
| P9 | C | PS; PQ; wilaya-empty | export with `wilayaCodes` |
| P10 | C | PS "top.trucks ... same figures"; PQ | |
| P11 | C | W "12 months of one truck" | |
| P12 | N | | the two truck target stores compared for one truck and month |

### 42
K1 to K6: not built.

## Uncovered rules by mission part
- **A (figures):** R1, R2, R31, P12; the missing cases of D1, D4, D5, D7 to D16, D18, D19, R3 to R6, R10, R21 to R26, R28, R30, R33.
- **B (scope, security):** R20 hostile input, R31, R35, R36, R38 to R43.
- **C (speed):** R32.
- **D (upgrade):** R14, R15 on migrated history.
- **E (web):** R49, R50, R54, R56, R57, R60 to R64; gaps of R52, R53, R55, R58, R59.

## Leads from reading the code (suspected, not proven)
| # | Lead | Where | Check |
|---|---|---|---|
| L1 | Load TTC value takes the first price by level position, so a product with no level 1 price may use level 2 instead of counting 0 (D11) | `registry.ts:569-579` | product priced on level 2 only, then a LOAD |
| L2 | `from`, `to`, `date` are validated by regex only; an impossible date may reach SQL (R20) | `schemas/distribution-stats.ts:24,155` | `vehicle-day?date=2026-02-31` |
| L3 | `export.xlsx` has no `Cache-Control` header (R31) | `distribution-stats.controller.ts:174` | read response headers |
| L4 | `GET /stats/kpi`, `/stats/members`, `/stats/objectives` set no `Cache-Control` (R31) | `kpi-stats.controller.ts`, `objectives-stats.controller.ts` | read response headers |

## API routes
Feature = `@RequireFeature`. Paths are controller paths (add the app prefix, `/api` behind the proxy). All files are under `apps/api/src/`.

| Method and path | Feature | Permission / role | Further check | Cache-Control |
|---|---|---|---|---|
| GET `/stats/distribution/overview` | DISTRIBUTION_STATS | REPORTS_VIEW | road roles 403 (`stats-scope.service.ts` `assertOffice`) | private, max-age=60 |
| GET `.../by-vehicle`, `by-dimension`, `timeline`, `visits`, `vehicle-day`, `dispersion`, `lost-clients` | same | same | same | private, max-age=60 |
| GET `.../vehicles/:id/months` | same | same | truck outside reach 404; id UUID pipe | private, max-age=60 |
| GET `.../my-vehicle` | same | same | the truck driven now only | private, max-age=60 |
| GET `.../export.xlsx` | same | REPORTS_VIEW + EXPORT_DATA | as the view | none set |
| GET `/vehicle-targets?period=` | same | REPORTS_VIEW | | none set |
| PUT `/vehicle-targets` | same | SETTINGS_EDIT | | none set |
| POST `/vehicle-targets/copy-previous` | same | SETTINGS_EDIT | 200 | none set |
| GET `/client-segments?archived=true` | same | CLIENTS_VIEW | `archived` not validated | none set |
| POST `/client-segments`, PATCH `/:id`, POST `/:id/archive` | same | SETTINGS_EDIT | archive 204 | none set |
| GET `/stats/objectives` | same | none | `ScopeService.objectivesSubject` | none set |
| GET `/stats/kpi/:measure` | same | none | same | none set |
| GET `/stats/home` | same | roles SUPERVISOR, AREA_MANAGER | | private, no-store |
| GET `/stats/members/:userId` | same | none | `objectivesSubject` | none set |
| GET `/targets` | INCENTIVES | TARGETS_VIEW | scope in service | none set |
| PUT `/targets?period=`, POST `/targets/copy` | INCENTIVES | no decorator | `targetEditScope` in service | none set |
| POST `/targets/transfer` | INCENTIVES | OWNER / MANAGER + TARGETS_EDIT | | none set |

Controllers: `distribution-stats/distribution-stats.controller.ts`, `kpi-stats.controller.ts`, `objectives-stats.controller.ts`, `clients/client-segments.controller.ts`, `incentives/incentives.controllers.ts:98`.

## Query parameters
Schemas are in `packages/shared/src/schemas/`.

**Common filters** (`distribution-stats.ts:23-114`). Lists are comma separated or repeated keys, trimmed, deduplicated, at most 100 values (`STAT_FILTER_MAX`).

| Param | Validation |
|---|---|
| `from`, `to` | required, `YYYY-MM-DD` regex; `from <= to` (`invalid_range`), at most 366 days (`range_too_long`) (`:116-123`) |
| `compare` | `none` (default), `previous`, `lastYear` |
| `groupBy` | `day` (default), `week`, `month` |
| `warehouseIds`, `vehicleIds`, `vehicleTypeIds`, `brandIds`, `categoryIds`, `productIds`, `segmentIds`, `sectorIds`, `clientIds`, `memberIds`, `supervisorIds`, `areaManagerIds`, `routeIds`, `zoneIds`, `canalIds` | UUIDs |
| `activities` | enum `VEHICLE_ACTIVITIES` |
| `vehicleWilayas`, `wilayaCodes` | integers in `WILAYA_MIN..WILAYA_MAX` |
| `clientWilayas` | strings 1 to 60 (number or old name) |
| `clientDairas` | strings 1 to 100 |
| `clientCommunes` | integers 1 to 99999 |

| Route | Extra params | Schema (file:line) |
|---|---|---|
| overview, by-vehicle, visits, dispersion, lost-clients | none | `distributionStatsQuerySchema` `distribution-stats.ts:126` |
| by-dimension | `dimension` (required, `BY_DIMENSIONS`: all but `vehicle`) | `statsByDimensionQuerySchema` `:130` |
| timeline | `measure` (required), `splitBy` (optional, incl. `vehicle`, then at most 8 `vehicleIds`) | `statsTimelineQuerySchema` `:140` |
| vehicle-day | `vehicleId` UUID, `date` regex; no common filters | `statsVehicleDayQuerySchema` `:155` |
| export.xlsx | `view` of overview, by-vehicle, by-dimension, timeline, visits, dispersion, vehicle-day; then that view's params | `statsExportQuerySchema` `:170` |
| vehicles/:id/months | `to` optional `YYYY-MM-01` | `vehicleMonthsQuerySchema` `:453` |
| vehicle-targets GET, copy-previous body | `period` `YYYY-MM-01` | `:456`, `:479` |
| vehicle-targets PUT body | `period`, `targets[1..1000]` of `{vehicleId, metric, targetValue: string > 0, <= 3 decimals, < 1e13, or null}`, no duplicate truck and metric | `putVehicleTargetsSchema` `:460` |
| client-segments body | `code` 1 to 20, `name` 1 to 80 (PATCH partial, strict) | `:417-423` |
| objectives, kpi | `period` `YYYY-MM`, `scope` company / area / team / member, `id` UUID, `by` carrier / person, `wilayaCodes` | `objectives-stats.ts` `objectivesQuerySchema`; `kpi-stats.ts:36` |
| kpi `:measure` | caTtc, caisses, nbBl, visitsDone, activeClients | `kpi-stats.ts` `kpiMeasureSchema` |
| home, members | `period`, `by`, `wilayaCodes` | `kpi-stats.ts` `statsMonthQuerySchema` |
| targets | GET `period`, `teamOf`; PUT `cells[1..2000]` (strict); copy `from`, `to`, `teamOf` | `targets-grid.ts:35-97` |

## Findings
No product finding: this task ran nothing.

## Not tested, and why
- Whether the existing tests pass: the baseline task owns that.
- Assertions inside suites other than DS were not read line by line, so a "Missing" entry for a 40e, 40f or 41 case may already be asserted somewhere.
