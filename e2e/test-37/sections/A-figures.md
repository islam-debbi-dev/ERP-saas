## Part A: figures and additivity

### What was tested

`e2e/api/stats.ts` calls the API of the test 37 stack (`t37-db` on 5441, API on 3371, company A "T37 Stats A" and company B) and compares it with two SQL files that share no code with `apps/api`:

- `e2e/sql/stats-truth.sql` (worker 03, not edited), run live at the start of every run;
- `e2e/sql/stats-truth-extra.sql` (new): per-day CA, BL and versements for October to December 2026, whole ranges for the month ends (31/10, 30/11, 01/11, 01/12, October, December, Q4), and the dimensions the first file does not cover: client daïra, member, supervisor, chef de zone, supervisor post, area post, route, canal.

The xlsx exports are read with `e2e/lib/xlsx-read.ts` (about 90 lines, `zlib` only: an xlsx is a zip). No dependency was added to `e2e/package.json` except the script `test:stats:api`.

| Area | What | Checks |
|---|---|---|
| A1 figures | overview tiles, by-vehicle (A and B, NOV, OCT, NOV2025, LEAP), 13 by-dimension views x 4 periods, 8 extra dimensions x 8 periods, timeline of every measure x day / week / month, visits and reasons, dispersion (truck x day), vehicle-day (6 trucks x 30 days, cash, and the sum of the days = by-vehicle), compare previous / lastYear (previous value, change % half up, null when previous <= 0), lost clients | 148 |
| A2 additivity | for 22 dimensions + by-vehicle, NOV and OCT: Σ rows incl. "Sans ..." / "Autres" = totals = overview for every sum measure; nbBl adds up outside product dimensions, is >= on them; activeClients >= total; every ratio recomputed from its parts; no rate above 100 where capped; recouvrement above 100 only on VAN-03 (old debt); same figure in overview, timeline (month), dispersion, visits, by-vehicle, KPI cards (`/stats/kpi/:measure`), `/stats/objectives`; post views (41b) = supervisor view = overview filtered on the post's trucks; 12 months of a truck (41c) = by-vehicle | 51 |
| A3 export | xlsx of overview, by-vehicle, visits, 8 by-dimension views, 3 timelines, dispersion, vehicle-day: same rows, numbers as numbers; Cache-Control of every stats route | 9 |
| A4 edge and time | Algiers boundaries (31/10 23:30, 01/11 00:30, 30/11 23:30, 01/12 00:30), per-day versements and CA Oct to Dec, week buckets (Sunday start, clipped, empty days listed), compare rules (11 + 6 date cases incl. 29 Feb and whole February), leap day, 366 / 367 days, from > to on 7 routes, impossible dates (lead L2), hostile input, duplicates, null drop size / SKU / rate, fill rate without capacity, weight estimated and unknown lines, truck attribution (LIV-01 both drivers and full figures, payment without truck in "Sans véhicule"), J-1 | 24 |
| A4b | lead L1, load TTC value at price level 1 | 1 |
| A5 targets | upsert, GET, réalisation vs objectif against the truth (CA, kg, BL, clients), invalid values, other company's truck, `copy-previous` twice, audit rows, rights, P12 | 14 |
| A6 segments | create, duplicate code, rename, archive, code free again, archived segment kept on clients and refused for a new assignment, audit, rights, other company | 12 |
| A7 read only | before / after row count and md5 of all 114 tables (`e2e/sql/stats-no-write.sql`), around 68 stats requests for each of 2 companies; a control proves the snapshot sees a write | 2 |

### How to rerun

```bash
cd e2e && pnpm test:stats:api          # about 40 s, needs the stack and the seed
T37_ONLY=edges,targets pnpm test:stats:api   # one step: figures, additivity, exports, edges, l1, targets, segments, nowrite
docker exec -i t37-db psql -U erp -d erp_test37 -q --csv < sql/stats-truth-extra.sql   # the extra truth alone
```

Summary: `e2e/artifacts/test-37/part-a/stats-part-a.json` and `.md`; one proof file per finding in the same folder.

### Results

Last run: 261 checks, 242 PASS, 14 FAIL, 5 INFO. Every FAIL is one of the findings below; no figure differed from the SQL truth.

| Area | PASS | FAIL |
|---|---|---|
| A1 figures against SQL truth (11 281 figures compared) | 148 | 0 |
| A2 additivity, two views | 51 | 0 |
| A3 export | 5 | 4 (Cache-Control) |
| A4 edge and time | 16 | 8 (impossible dates) |
| A4b L1 | 0 | 1 |
| A5 targets | 12 | 0 |
| A6 segments | 8 | 1 |
| A7 read only | 2 | 0 |

Definitions D1 to D20: D1 to D18 and D20 through overview, by-vehicle, every dimension, timeline, dispersion, vehicle-day, visits and xlsx; D19 through the targets check; D11 and D12 (loads, fill rate, no capacity) in by-vehicle and vehicle-day; D14 (écart with the ADJUST that replaces it) in by-vehicle, vehicle-day and the cash figures. Time rules R21 to R23 and attribution rules R7 to R12 pass. Nothing was written by any stats call (R1): 114 tables, 0 differences. Excluded from the snapshot, with the reason: `sessions` and `idempotency_keys` (the only two of the listed auth / log tables that exist here; a login writes them and part B logs in at the same time). `audit_logs` is included.

### Findings

**F1, high: an impossible calendar date gives a 500 or a silent 200.** `from`, `to` and `date` are checked by the regex `^\d{4}-\d{2}-\d{2}$` only.
- Request: `GET /stats/distribution/by-vehicle?from=2026-04-01&to=2026-04-31` (also `overview?from=2026-13-01&to=2026-13-02`, `overview?from=2026-11-00&to=2026-11-10`, `vehicle-day?vehicleId=<VAN-01>&date=2026-02-31`, `vehicle-day?...&date=2026-13-40`).
- Expected (R20, spec: bad input is 400, never 500): HTTP 400 `VALIDATION_FAILED`.
- Actual: HTTP 500 `{"code":"INTERNAL_ERROR"}`. `overview?from=2026-02-31&to=2026-03-05`, `overview?from=2026-02-01&to=2026-02-29` (2026 is not a leap year) and the xlsx export with `from=2026-02-31` answer 200 with figures that echo the impossible date.
- Cause: `packages/shared/src/schemas/distribution-stats.ts:24` (`dateString`, used by `ranged` at `:116-123` and by `statsVehicleDayQuerySchema` at `:155`).
- Fix: make `dateString` refuse dates that do not exist (round trip through `Date.UTC`, or `z.iso.date()`), in the shared schema so every route gets it. Lock it with a case per route in `packages/shared/src/distribution-stats.test.ts` and an HTTP case in `apps/api/test/distribution-stats.int-spec.ts` ("validates the query").
- Proof: `e2e/artifacts/test-37/part-a/impossible-dates.txt`. Lead L2 confirmed.

**F2, medium: the TTC load value uses a price level other than 1.** D11 and the comment of `loads` in `apps/api/src/distribution-stats/registry.ts:541-545` say "a product without a level-1 price counts 0". The SQL at `registry.ts:569-579` picks the first price by `pl.position` that exists (`DISTINCT ON ... ORDER BY ..., pl.position`), so a product with prices on levels 2 and 3 only is valued at level 2.
- Steps: product `A6-L2` with 100 HT on levels 2 and 3 and none on level 1, opening stock of 10, LOAD of 10 to VAN-03, `GET /stats/distribution/by-vehicle?from=2026-12-09&to=2026-12-09`.
- Expected: VAN-03 `loadValueTtc` 0.00. Actual: 1190.00 (10 x 100 x 1.19). The cost (CUMP) is right, 500.00.
- Fix: join `product_prices` on the level with position 1 (or the tenant's first level) instead of ordering by position. Test: an integration case in `distribution-stats.int-spec.ts` next to the by-vehicle load value, with one product priced on level 2 only.
- Proof: `e2e/artifacts/test-37/part-a/l1-load-ttc.json`. Lead L1 confirmed.

**F3, medium (design question): one truck and month, several targets.** For VAN-01 in November 2026 `/stats/distribution/by-vehicle` shows a CA target of 10 000.00 DA (`vehicle_targets`), the truck page (`vehicles/:id/months`) shows `objective: null` (it reads `sales_targets.vehicleId`, none seeded), the company KPI card shows 30 000.00 DA, and the CA targets of all trucks add up to 14 000.00 DA. Domain 41c says the old targets are not read on the truck page, so this is by design, but nothing links the stores and a user who sets a truck target in `/statistiques` does not see it on the truck page. Not a wrong figure; decide whether the two editors should be one. Proof: `p12-two-target-stores.json`. Not rated high because the code follows the domain text.

**F4, low: no `Cache-Control` on the export and on the KPI, objectives and member reads.** `export.xlsx`, `/stats/kpi/:measure`, `/stats/objectives` and `/stats/members/:id` send no header, while the other stats reads send `private, max-age=60` (R31; only `/stats/home` is documented as `no-store`). Causes: `distribution-stats.controller.ts:174`, `kpi-stats.controller.ts:29,49`, `objectives-stats.controller.ts:23`. Fix: add `@Header('Cache-Control', 'private, no-store')` (a download and per-user figures need no shared cache) and assert it in a test. Proof: `cache-control.txt`. Leads L3 and L4 confirmed. I could not tell from the spec whether the KPI routes were meant to be cached; the export was.

**F5, low: `POST /client-segments` silently drops unknown fields, `PATCH` refuses them.** `POST /client-segments {"code":"A6-XTRA","name":"A6 extra","tenantId":"<company B id>"}` answers 201 and creates the segment in the caller's company (nothing leaks: `tenantId` is ignored). `PATCH` uses a strict schema and answers 400 for the same extra field. Expected: the same strictness on both (AGENTS 5: `tenantId` never from the body). Cause: `createClientSegmentSchema` at `packages/shared/src/schemas/distribution-stats.ts:420` is a plain `z.object`, `updateClientSegmentSchema` at `:422` is `.strict()`.

**F6, low (naming): two "taux de succès".** `/stats/distribution/visits` `successRate` is visits with success / visits done (54.5 % in November). `/stats/objectives` `totals.successRate` is Nb BL / visits done (136.4 %, "it can pass 100 %", `docs/domain.md:339`, `:368`). Both follow their definition, but the same key means two things and the second goes above 100 %. Rename the second (`svpRate`) or keep the label explicit in both views.

**Observations that are not findings.**
- `by-vehicle` over two months (`2026-10-01..2026-11-30`) carries 0 objectives (D19: the month only), as designed.
- Targets: `PUT` upsert, `copy-previous` (3 cells then 0), rights (403 for supervisor and seller), another company's truck and a depot id are refused (4xx, nothing written); removals and changes are audited (`VEHICLE_TARGET_SET / CHANGED / REMOVED`); 4-decimal, zero, negative, 1e13 and duplicate values are 400.
- Segments: duplicate live code 409, same code in another case 409, code free again after archive, archiving twice answers 404, an archived segment stays on K4 and cannot be given to K1, other company gets 404.

### Data written (all in the scratch database `erp_test37`)

- Targets for 2027-11 and 2027-12: created and removed by the API (0 rows left; the audit rows stay, they are append-only).
- Segments `A6-ONE`, `A6-X`, `A6-PROBE`, `A6-CTL`, `A6-XTRA`: all archived, none live. No seeded segment was touched.
- For F2, in company A: product `A6-L2`, an opening stock of 10, and one validated LOAD of 10 to VAN-03 dated 2026-12-09. Ledger rows cannot be removed. They do not touch any seeded month, but a range that includes 9 December 2026 now shows one load (500.00 cost) on VAN-03.

### Not tested, and why

- Phase 42 `/statistiques/classements`: not on main (K1 to K6).
- Import mapping of a "Type" column: asserted by `apps/api/test/distribution-stats.int-spec.ts:1632-1690`; repeating it needs an uploaded workbook and creates clients.
- The "Autres" row (more than 50 rows) and its recomputed ratios: the seed has fewer than 50 rows in every dimension.
- Dimension `zone`: additivity only, no SQL truth (needs the zone-commune rule of `zone-map.ts`).
- Caisses (40e): the seed has no caisse unit, so every line is `caisseUnknownLines`; not compared with SQL.
- Planned visits when a route is older than the period, day changes of a single date and archived clients (D15): the seed has none.
- Concurrent `PUT /vehicle-targets`, formula injection in names in the xlsx, and R2 (the web never computes) are not covered here; R2 needs a code review of `apps/web`.
- KPI and objectives were compared with the 37 views for CA, BL, clients actifs and visits, for the company scope of the owner only; the lead scopes are part B.
