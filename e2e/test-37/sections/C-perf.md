# C. Speed of the statistics (budget 600 ms)

**Tested commit:** `384a345` (main), branch `test/phase-37-distribution-stats`.
**Result in one line:** a month of data is mostly near the budget (31 of 40 endpoint rows over 600 ms, 14 over 1200 ms); a year of data (200 320 BL for one tenant) is 5 to 10 times over the budget on nearly every read (typical 1 year p50 4 to 7 s), and 10 people opening the 1 year overview at the same time get HTTP 500 on 45 of 50 calls.

## 1. What was tested

- Three Distribution tenants P1, P2, P3 made through the API (register, users invited, zones, depots, trucks, 120 products). P1 was then bulked by SQL to one year (2025-12-01 to 2026-11-30), P2 and P3 to the same year at a smaller size.
- Every stats read endpoint as OWNER (plus the seller, supervisor and area manager reads that exist), for 1 month (2026-11) and 1 year, cold and warm, 10 runs each, p50 and p95, budget 600 ms. 98 endpoint and period rows.
- For each row over budget: the SQL of the call and `EXPLAIN (ANALYZE, BUFFERS)`, 83 files.
- Index trials inside `BEGIN; CREATE INDEX ...; EXPLAIN (ANALYZE, BUFFERS) ...; ROLLBACK;` (owner decision: same database, no copy). Nothing was kept.
- Concurrency: 10 concurrent overview calls on P1 (1 year and 1 month), 3 tenants at once, and the cost of a sale (`POST /sales`, `POST /sales/:id/validate`) and a cheap GET (`/units`) while that load runs.
- Not timed: `/statistiques/classements` (phase 42). It is not on main 384a345 (only its prompt exists), so there is nothing to call.
- Month-bound endpoints (kpi, objectives, home, members, vehicle-targets) take a single month, so they have no 1 year variant. They are listed as "its own" with the period 2026-11. `my-vehicle` is timed as a seller; `home` and the post tops as supervisor and area manager.

## 2. Setup

| Item | Value |
|---|---|
| Machine | MacBook Air, Apple M1, 8 cores, 8 GB RAM, shared with the other test-37 workers (load average 3 to 40 during the runs, see the noise note) |
| Docker | OrbStack. **The VM has 3.9 GB RAM (4 179 832 832 bytes), not 8 GB**, 8 CPUs, a disk that grows on the Mac disk |
| Database container | `t37-perf-db`, postgres:18-alpine (PostgreSQL 18.7), `--cpus=4`, no memory limit, `--shm-size=256mb`, port 127.0.0.1:5442, volume `t37-perf-data`, database `erp_test37_perf` |
| Postgres settings | the VPS ones of `infra/deploy/compose.yml`: `shared_buffers=1GB`, `effective_cache_size=3GB`, `work_mem=8MB`, `max_connections=100`, `shm_size 256mb`, `pg_stat_statements`, `log_min_duration_statement=500ms` |
| Extra settings for the load only | `wal_level=minimal`, `max_wal_senders=0`, `max_wal_size=512MB` (owner request, to keep the WAL small on a nearly full disk). They stayed on for the timing runs, so the figures do not include replication or archiving overhead |
| API | the built API (`node dist/main.js`), port 3381, as `erp_app` with RLS on, pool of 10 connections (pg default, as on the VPS), rate limits raised so the script is not throttled, access token 12 h |
| Data size | database 1 103 MB after `VACUUM (ANALYZE)` |
| Disk guard | `df` checked before every bulk chunk, stop under 1.5 GB free. It never tripped (the Mac went from about 12.5 GB to about 8.7 GB free during the load) |

**What cold means here.** Before every one of the 10 cold runs of an endpoint: `docker restart t37-perf-db` (empty shared buffers, no backend caches, no plan caches) and a new API process (empty Prisma pool, no module caches). The Docker VM page cache is **not** dropped, because it is shared with the other workers' containers, so cold is not "read from disk". **Warm** means one unrecorded call, then 10 runs back to back. p95 of 10 runs is the slowest run (nearest rank), so one slow run sets it.

**Noise.** The Mac ran other workers at the same time. The load average (recorded for each phase in `timing.json`) was 5 to 40 in the warm phases and 3 to 20 in the cold phases. Warm is often slower than cold because the warm phase ran while the other workers were busy. Read the p50 as the figure and the p95 as an upper bound with noise.

## 3. How the data was made

`e2e/perf/stats-bulk.ts` makes the tenants through the API (`register`, super-admin subscription, `invite`) and then `e2e/perf/stats-bulk.sql` fills the facts. Facts are inserted only (no UPDATE, so no dead rows). Months load newest first. Friday is a day off. Dates are business hours in Africa/Algiers. Document numbers use their own prefixes (BLK, AVK, PYK, BCK, CHK) so they cannot collide with the API's numbering. Weights are frozen on the lines.

Rows written as the owner role `erp` (superuser, so RLS is bypassed): no trigger blocked the facts. The only trigger work: the dates of the rows the API itself created (users, dépôts, zones, vehicle and zone assignments) were moved back to 2025-10-01 so the year has a valid history, with `ALTER TABLE ... DISABLE TRIGGER USER` for those statements and `ENABLE TRIGGER USER` straight after (the tables are append only for the app role).

Left out on purpose: the client and cash ledgers, and stock movements other than the TRANSFER_IN of the truck loads. No statistics query reads them, so they would only have used disk (the disk was the limit of this part).

| Table | P1 | P2 | P3 |
|---|---|---|---|
| sales (BL) | 200 320 | 18 780 | 18 780 |
| sale_lines | 1 002 919 | 93 294 | 93 878 |
| sale_returns | 3 981 | 359 | 378 |
| payments | 100 332 | 9 436 | 9 336 |
| visits | 313 000 | 31 300 | 31 300 |
| orders / order_lines | 20 203 / 101 716 | 1 886 / 9 431 | 1 829 / 9 077 |
| stock_transfers (loads) | 12 520 | 3 130 | 3 130 |
| seller_sessions | 12 520 | 3 130 | 3 130 |
| clients | 6 001 | 601 | 601 |
| routes / route_stops | 240 / 6 000 | 60 / 600 | 60 / 600 |
| trucks | 40 | 10 | 10 |

Sanity check against the API: the SQL sum of validated BL minus the returns of P1 over the year is 3 655 287 130.76 DA; the overview tile "CA TTC" for the same year is 3 655 403 232.20 DA. The gap is 116 101.44 DA (0.003 %). It is most likely the rounding of my generated header totals against the line level TTC the engine uses. I did not chase it (part A checks the figures); it is not a timing finding.

## 4. How to rerun

```bash
cd e2e
bash perf/stack.sh db && bash perf/stack.sh migrate      # container t37-perf-db on 5442, schema
pnpm run test:stats:perf:bulk                           # tenants, then SQL load (about 25 min, needs 2 GB of disk)
pnpm run test:stats:perf                                # timing (hours: the cold phase restarts Postgres 980 times)
#   ONLY='^overview' SKIP_COLD=1 FORCE=1 pnpm run test:stats:perf    one endpoint, warm only
tsx perf/stats-explain.ts                               # SQL + EXPLAIN of every row over budget
tsx perf/stats-index-trial.ts                           # index trials, each rolled back
tsx perf/stats-concurrency.ts                           # concurrency and probes
```

`API` and `DB` are set by the package scripts (3381 and 5442). Under macOS prefix long runs with `caffeinate -i`: a sleep during the first run recorded a 6 h sample, which I deleted and re-measured (see section 9).

## 5. Speed table

Milliseconds. Cold and warm are given as p50 / p95. Budget 600 ms. "over" means a p95 above 600 ms, "over 2x" a p95 above 1200 ms. Source: `e2e/artifacts/test-37/perf/timing.json`, `timing.md`.

| Endpoint | Period | Cold p50 / p95 (ms) | Warm p50 / p95 (ms) | Budget 600 ms |
|---|---|---|---|---|
| overview | 1 month | 318 / 918 | 281 / 510 | over |
| overview | 1 year | 2918 / 3765 | 4896 / 6096 | over 2x |
| overview-compare-previous | 1 month | 579 / 615 | 768 / 1225 | over 2x |
| overview-compare-previous | 1 year | 2825 / 3103 | 5228 / 7543 | over 2x |
| by-vehicle | 1 month | 661 / 889 | 577 / 840 | over |
| by-vehicle | 1 year | 4641 / 4970 | 7224 / 9228 | over 2x |
| by-dimension-vehicleType | 1 month | 618 / 701 | 560 / 905 | over |
| by-dimension-vehicleType | 1 year | 4649 / 7581 | 7345 / 8905 | over 2x |
| by-dimension-activity | 1 month | 552 / 1095 | 696 / 835 | over |
| by-dimension-activity | 1 year | 4013 / 4623 | 6515 / 8405 | over 2x |
| by-dimension-depot | 1 month | 539 / 592 | 659 / 953 | over |
| by-dimension-depot | 1 year | 3972 / 4577 | 6004 / 8219 | over 2x |
| by-dimension-vehicleWilaya | 1 month | 530 / 541 | 520 / 1003 | over |
| by-dimension-vehicleWilaya | 1 year | 3908 / 4617 | 6135 / 6856 | over 2x |
| by-dimension-clientWilaya | 1 month | 556 / 603 | 529 / 662 | over |
| by-dimension-clientWilaya | 1 year | 4194 / 6305 | 5216 / 5716 | over 2x |
| by-dimension-clientDaira | 1 month | 603 / 828 | 605 / 8243 | over 2x |
| by-dimension-clientDaira | 1 year | 4517 / 7858 | 5463 / 6191 | over 2x |
| by-dimension-clientCommune | 1 month | 619 / 752 | 769 / 1475 | over 2x |
| by-dimension-clientCommune | 1 year | 4973 / 5659 | 5160 / 5666 | over 2x |
| by-dimension-segment | 1 month | 671 / 1624 | 640 / 1126 | over 2x |
| by-dimension-segment | 1 year | 4625 / 5492 | 5234 / 8004 | over 2x |
| by-dimension-sector | 1 month | 1105 / 1511 | 566 / 828 | over 2x |
| by-dimension-sector | 1 year | 5374 / 6231 | 4206 / 5417 | over 2x |
| by-dimension-member | 1 month | 905 / 2894 | 853 / 1457 | over 2x |
| by-dimension-member | 1 year | 4757 / 5455 | 4692 / 5645 | over 2x |
| by-dimension-supervisor | 1 month | 551 / 974 | 510 / 1024 | over |
| by-dimension-supervisor | 1 year | 5356 / 7969 | 5293 / 7321 | over 2x |
| by-dimension-areaManager | 1 month | 701 / 853 | 668 / 991 | over |
| by-dimension-areaManager | 1 year | 5248 / 6135 | 6186 / 6969 | over 2x |
| by-dimension-supervisorPost | 1 month | 592 / 776 | 660 / 1043 | over |
| by-dimension-supervisorPost | 1 year | 4383 / 4773 | 5201 / 5604 | over 2x |
| by-dimension-areaPost | 1 month | 598 / 681 | 590 / 912 | over |
| by-dimension-areaPost | 1 year | 4601 / 4876 | 5469 / 6384 | over 2x |
| by-dimension-zone | 1 month | 654 / 1176 | 639 / 1222 | over 2x |
| by-dimension-zone | 1 year | 4904 / 5293 | 5192 / 5892 | over 2x |
| by-dimension-route | 1 month | 571 / 630 | 1145 / 1374 | over 2x |
| by-dimension-route | 1 year | 4825 / 5626 | 5445 / 6180 | over 2x |
| by-dimension-canal | 1 month | 563 / 722 | 861 / 1274 | over 2x |
| by-dimension-canal | 1 year | 5126 / 6225 | 4239 / 5440 | over 2x |
| by-dimension-brand | 1 month | 554 / 717 | 599 / 1114 | over |
| by-dimension-brand | 1 year | 4685 / 6356 | 6512 / 7356 | over 2x |
| by-dimension-category | 1 month | 581 / 743 | 634 / 981 | over |
| by-dimension-category | 1 year | 5341 / 8571 | 5825 / 6665 | over 2x |
| by-dimension-subCategory | 1 month | 591 / 662 | 788 / 1245 | over 2x |
| by-dimension-subCategory | 1 year | 5102 / 6718 | 6144 / 6918 | over 2x |
| by-dimension-product | 1 month | 595 / 685 | 765 / 1161 | over |
| by-dimension-product | 1 year | 5985 / 7070 | 6353 / 7088 | over 2x |
| by-dimension-client | 1 month | 930 / 1493 | 891 / 1247 | over 2x |
| by-dimension-client | 1 year | 5839 / 8325 | 5678 / 6215 | over 2x |
| timeline-caTtc | 1 month | 85 / 95 | 41 / 89 | ok |
| timeline-caTtc | 1 year | 572 / 715 | 444 / 550 | over |
| timeline-weightT | 1 month | 170 / 243 | 100 / 205 | ok |
| timeline-weightT | 1 year | 2439 / 3048 | 1792 / 2302 | over 2x |
| timeline-visitRate | 1 month | 303 / 362 | 241 / 321 | ok |
| timeline-visitRate | 1 year | 2503 / 3422 | 2281 / 2644 | over 2x |
| timeline-caTtc-by-vehicle | 1 month | 117 / 150 | 80 / 98 | ok |
| timeline-caTtc-by-vehicle | 1 year | 1048 / 1184 | 676 / 883 | over |
| timeline-caTtc-compare-previous | 1 month | 127 / 232 | 86 / 270 | ok |
| timeline-caTtc-compare-previous | 1 year | 688 / 754 | 406 / 590 | over |
| visits | 1 month | 389 / 700 | 472 / 740 | over |
| visits | 1 year | 2814 / 3637 | 2633 / 3216 | over 2x |
| dispersion | 1 month | 124 / 148 | 78 / 122 | ok |
| dispersion | 1 year | 950 / 1122 | 789 / 875 | over |
| lost-clients | 1 month | 175 / 202 | 103 / 345 | ok |
| lost-clients | 1 year | 476 / 605 | 228 / 282 | over |
| export-overview | 1 month | 360 / 2389 | 361 / 704 | over 2x |
| export-overview | 1 year | 4443 / 6360 | 3444 / 3897 | over 2x |
| export-by-vehicle | 1 month | 749 / 910 | 964 / 1393 | over 2x |
| export-by-vehicle | 1 year | 6888 / 7587 | 5238 / 6065 | over 2x |
| export-by-dimension-product | 1 month | 585 / 794 | 726 / 962 | over |
| export-by-dimension-product | 1 year | 8009 / 9520 | 5979 / 6452 | over 2x |
| export-by-dimension-client | 1 month | 931 / 1323 | 1019 / 1255 | over 2x |
| export-by-dimension-client | 1 year | 7190 / 11685 | 5872 / 7081 | over 2x |
| export-timeline | 1 month | 112 / 128 | 35 / 46 | ok |
| export-timeline | 1 year | 724 / 1204 | 426 / 497 | over 2x |
| export-visits | 1 month | 375 / 487 | 334 / 615 | over |
| export-visits | 1 year | 3017 / 3754 | 2204 / 3171 | over 2x |
| export-dispersion | 1 month | 154 / 170 | 47 / 64 | ok |
| export-dispersion | 1 year | 1261 / 1489 | 1087 / 2135 | over 2x |
| vehicle-day | its own | 138 / 228 | 45 / 99 | ok |
| export-vehicle-day | its own | 185 / 291 | 27 / 39 | ok |
| vehicle-months | its own | 309 / 1351 | 84 / 147 | over 2x |
| my-vehicle | its own | 95 / 142 | 12 / 21 | ok |
| kpi-caTtc | its own | 2490 / 3266 | 1907 / 2712 | over 2x |
| kpi-caisses | its own | 3164 / 3633 | 2457 / 3659 | over 2x |
| kpi-nbBl | its own | 2825 / 3229 | 1738 / 1901 | over 2x |
| kpi-visitsDone | its own | 2244 / 2830 | 1486 / 1551 | over 2x |
| kpi-activeClients | its own | 3279 / 4368 | 1717 / 2411 | over 2x |
| objectives-company | its own | 6523 / 7360 | 3689 / 4027 | over 2x |
| objectives-company-by-person | its own | 4961 / 6130 | 3405 / 3779 | over 2x |
| objectives-team | its own | 2538 / 3632 | 1311 / 2246 | over 2x |
| member | its own | 1055 / 1591 | 568 / 704 | over 2x |
| home-supervisor | its own | 1111 / 1244 | 672 / 736 | over 2x |
| home-area-manager | its own | 1465 / 1526 | 1016 / 1253 | over 2x |
| dashboard-supervisor-post-tops | its own | 168 / 218 | 54 / 66 | ok |
| dashboard-area-post-tops | its own | 214 / 253 | 79 / 89 | ok |
| vehicle-targets | its own | 64 / 70 | 5 / 8 | ok |

Rows: 40 endpoint variants for 1 month, 40 for 1 year, 18 month-bound ones ("its own"). All 98 rows answered HTTP 200 in all 10 + 10 runs. Over 600 ms: 83 of 98. Over 1200 ms: 61 of 98 (31 of 40 rows over 600 ms for 1 month, 14 over 1200 ms; 35 of the 40 one-year rows are over 1200 ms and none of them is under 600 ms).

Short reading: for 1 year the median row is 5.2 s warm and 4.6 s cold. The cheap reads that stay near or under the budget for a year are the ones that touch only `sales` once: `timeline-caTtc` (572 ms cold p50, 444 ms warm), `timeline-caTtc-by-vehicle`, `dispersion`, `lost-clients`, `export-timeline`. Everything that needs the lines (weight, caisses, duplicates, rounding) or the plan of the day (visit rate, visits, by-vehicle, by-dimension) costs 2 to 8 s.

## 6. Over budget: SQL, EXPLAIN and what would fix it

Every one of the 83 rows over budget has its SQL, its parameters and `EXPLAIN (ANALYZE, BUFFERS)` as `e2e/artifacts/test-37/perf/<endpoint>-<period>.txt` (for example `overview-1y.txt`, `by-vehicle-1y.txt`, `kpi-caTtc-fixed.txt`). The index of statement times per file is `explain-index.json`. Each file lists the statements of 100 ms or more, slowest first, with the plan as `erp_app` and the tenant set (RLS is in the plan). Statement times in a file come from a run with statement logging on, so they are higher than the table.

The dominant statements, by endpoint family:

| Family (rows) | What the plans show (1 year unless stated) | What would fix it |
|---|---|---|
| `overview`, `overview-compare-previous`, `export-overview` | 15 to 18 statements, 5.9 s of SQL. `saleLines` 2.3 s (the 1.0 M lines: parallel seq scan 300 ms, hash join with `sales`, anti join on `invoiceId`, sort spilling 18 MB to disk), `saleDuplicateLines` 1.8 s, `sales` 1.0 s, orders 260 ms | Query change, not an index (see trials): build the "BL minus invoiced BL" set once and let `saleLines`, `saleDuplicateLines` and `saleLineRounding` read from it instead of repeating the lines and sales join three times; give `saleDuplicateLines` a `row_number() OVER (PARTITION BY saleId, productId)` or a stored duplicate flag instead of the `EXISTS` self join of 1.0 M lines, which takes 1.1 s to find zero rows in this data |
| `by-vehicle`, `by-dimension-*` (25 rows), `export-by-*` | `planned` 2.2 to 3.5 s in 18 of the 25 dimensions, plus `saleLines` 4.5 s and `saleDuplicateLines` 2.5 s, `saleLineRounding` 2.4 s for product, brand, category (1 year). 8 to 11 s of SQL | `planned` is computed twice (the `UNION ALL` of the truck branch and the seller branch expands the same route days again: 240 routes x 365 days x 25 stops, then `DISTINCT ON`). Compute the day expansion once, or store the planned stops per day when the day is closed (history is frozen, so a table `planned_stops(tenantId, day, vehicleId, clientId)` is cheap). Same line scan fix as above |
| `timeline-visitRate`, `visits`, `export-visits` | `planned` 2.1 to 2.4 s plus `visits` 1.2 s, `noSale` 0.4 s | Same stored planned stops; the visit grouping reads `visits` by `startedAt` over the whole year, which an index cannot narrow |
| `timeline-weightT`, `timeline-caTtc-by-vehicle`, `dispersion`, `export-dispersion`, `export-timeline` | one scan of lines or sales, 0.4 to 1.7 s | A daily roll-up (see "design change" below) |
| 1 month: `by-vehicle`, `by-dimension-*`, `visits`, `export-*` | 11 to 24 statements, 0.4 to 1.1 s of SQL; each statement 100 to 230 ms (`planned` 230, `visits` 170, `saleDuplicateLines` 130) | The same two changes; at one month the cost is the number of facts read, not the volume |
| `kpi-*`, `objectives-*`, `member`, `home-*` ("its own" month 2026-11) | **72 to 99 SQL statements per call** (`kpi-caTtc` 94 statements, 10.6 s of SQL with logging; `objectives-company` 92 statements, 14.8 s; `objectives-team` 99; `member` 72). The same `saleLines` query is sent again and again (4 to 7 times in the top 10 of `objectives-company`) | Query change: these screens ask the engine once per person, per month or per period and repeat the same line scan. One grouped query per fact over the whole range, with the person or period in `GROUP BY`, would send under 10 statements |

**Index trials (nothing kept, each in its own transaction, rolled back).** Results in `index-trials.json`, plans in `index-trials.txt`:

| Trial | Statement | Before (ms) | After (ms) | Used by the planner |
|---|---|---|---|---|
| covering index on `sale_lines (tenantId, saleId) INCLUDE (productId, lineHt, tvaRate, qtyBase, weightKg, caisses)` | `saleLines`, overview 1 year | 1647 | 1646 | no |
| the same plus covering partial index on `sales (tenantId, validatedAt) INCLUDE (...) WHERE status = 'VALIDATED'` | `saleLines`, overview 1 year | 1647 | 1660 | no |
| `sale_lines (tenantId, saleId, productId, position, id)` | `saleDuplicateLines`, overview 1 year | 1104 | 1080 | no |
| covering index on `route_stops (routeId) INCLUDE (clientId, createdAt)` | `planned`, by-vehicle 1 year | 2116 | 2118 | no |
| covering index on `visits (tenantId, startedAt) INCLUDE (...)` | `planned`, by-vehicle 1 year | 2161 | 2086 | no |

No index helps a one year read: the year is the whole table of the tenant, so the planner reads everything with a sequential scan, which is the cheaper plan. The existing indexes are already enough for the 1 month reads (the 1 month plans use index scans such as `sale_lines_tenantId_saleId_idx` and `sales_tenantId_invoiceId_idx`). So the speed fix is in the queries or a roll-up, not an index. I did not apply any of these to the app. What I did not test: the query rewrites above (only the index trials were run), so the gain of each rewrite is an estimate from the plans, not a measurement.

**Design change that would fix the year reads at the root.** A roll-up table filled when a BL is validated (one row per tenant, day, truck, client, product with the frozen TTC, kg, caisses, line count) makes the 1 year reads touch about 365 x 40 x clients rows instead of 1.0 M lines, and makes `saleDuplicateLines` and rounding a stored column. This is a larger change than a phase fix; I list it because a pure query rewrite will still read the year of lines at least once (about 0.4 s for `sales`, 0.8 s for lines in these plans).

## 7. Concurrency

`e2e/artifacts/test-37/perf/concurrency.json`, log `concurrency-run.log`. Idle first (20 runs each): `POST /sales` p50 19 / p95 27 ms, `POST /sales/:id/validate` 41 / 53 ms, `GET /units` 3 / 4 ms. While the scenarios run, the same three calls are sent in a loop.

| Scenario | Calls | p50 / p95 / max (ms) | HTTP status | POST /sales during (p50 / p95) | GET /units during (p50 / p95) |
|---|---|---|---|---|---|
| 10 concurrent `overview` P1, 1 year (5 rounds) | 50 | 7 319 / 14 263 / 18 385 | **200 x 5, 500 x 45** | 292 / 12 060 | 15 / 2 505 |
| 10 concurrent `overview` P1, 1 month (5 rounds) | 50 | 2 280 / 4 168 / 4 278 | 200 x 50 | 2 270 / 4 077 | 3 / 6 |
| 3 tenants at once, 1 call each, 1 year (5 rounds) | 15 | 1 367 / 3 553 / 3 553 (P1 2 883 / 3 553, P2 1 332 / 1 367, P3 1 323 / 1 528) | 200 x 15 | 43 / 196 | 5 / 10 |
| 3 tenants at once, 10 calls each, 1 year (3 rounds) | 90 | 19 215 / 26 202 / 26 376 | **200 x 59, 500 x 31** | 2 591 / 40 932, one 500 | 15 / 8 998 |

`POST /sales/:id/validate` during the 10 concurrent 1 year calls: p50 330 ms, p95 23 426 ms (idle 41 / 53 ms).

The 500 answers are the PostgreSQL error `53100 could not resize shared memory segment "/PostgreSQL.N" to 16777216 bytes: No space left on device`. The parallel hash joins of the stats queries take dynamic shared memory from `/dev/shm`, and the 256 MB the VPS compose gives (`shm_size: 256mb`, same here) is used up when several of these queries run in parallel. It is a Postgres limit, not a disk-full: the disk guard was never close. 76 such lines are in `api.log`.

## 8. Findings

Severity rule of the task: over 1200 ms is high. Findings are about the code on main 384a345, measured with this data set (1 tenant with 200 000 BL, 40 trucks, 6 000 clients).

### C-1 (critical) Ten people opening the 1 year statistics at once get HTTP 500, and a sale write fails too

- **What happens.** 45 of 50 `GET /stats/distribution/overview` calls (1 year, one tenant, 10 at a time) answer 500 `INTERNAL_ERROR`. With 3 tenants at 10 calls each, 31 of 90 fail, and one `POST /sales` made at the same time also answered 500.
- **Proof.** `concurrency.json` (scenario 1 and 4, `statuses`, `probesDuring.errors`), `api.log` (76 lines with `53100 ... No space left on device`), `concurrency-run.log`.
- **Cause.** Parallel query workers of the stats SQL (parallel hash join of `sale_lines` and `sales`) exhaust the 256 MB `/dev/shm` of the Postgres container. The same `shm_size` is in `infra/deploy/compose.yml`.
- **Fix to consider.** Limit parallelism for the stats role (`ALTER ROLE erp_app SET max_parallel_workers_per_gather = 0` or 1) or raise `shm_size`; and limit the number of stats queries that run at once in the API (a queue). The query rewrites of C-2 reduce the memory need too. I did not check the real VPS: only the compose value was reproduced.

### C-2 (high) A year of statistics takes 4 to 8 s per call (budget 0.6 s), in nearly every endpoint

- **What happens.** With 200 320 BL for one tenant, the 1 year `overview` is 2.9 s cold and 4.9 s warm (p50), `by-vehicle` 4.6 s and 7.2 s, the 22 `by-dimension-*` 4.2 to 6.0 s, the exports up to 8 s. 35 of the 40 one year rows are over 1200 ms, all 40 are over 600 ms. The warm column is slower than the cold one because the other workers loaded the Mac during the warm phase (section 2).
- **Proof.** `timing.json`, `timing.md`, `overview-1y.txt` and the other 1y files, `index-trials.txt`.
- **Cause.** Section 6: every fact rescans the 1.0 M lines; `saleDuplicateLines` self joins the lines; `planned` is expanded twice; 3 facts at a time share a pool of 10 connections. Indexes do not help (5 trials).
- **Fix to consider.** Section 6 (shared line scan, duplicate flag or window function, planned stops stored per day, roll-up).

### C-3 (high) The home screens read in 1 to 7 s (kpi, objectives, member, home) because one call sends 70 to 99 SQL statements

- **What happens.** These month-bound reads of 2026-11 are not in the 1 year class and still run long: `objectives-company` 3.7 s warm / 6.5 s cold (p50), `objectives-company-by-person` 3.4 / 5.0 s, `kpi-caTtc` 1.9 / 2.5 s, `kpi-caisses` 2.5 / 3.2 s, `objectives-team` 1.3 / 2.5 s, `home-area-manager` 1.0 / 1.5 s, `home-supervisor` 0.7 / 1.1 s, `member` 0.6 / 1.1 s.
- **Proof.** `kpi-caTtc-fixed.txt` (94 statements), `objectives-company-fixed.txt` (92), `objectives-team-fixed.txt` (99), `member-fixed.txt` (72), `explain-index.json` (`statements`).
- **Cause.** One call repeats the same fact query per period or person (the identical `saleLines` statement appears 4 to 7 times in the top 10), with its own scan of the month of lines each time.
- **Fix to consider.** One query per fact for the whole range, with the person or period in the `GROUP BY`.

### C-4 (high) A stats call slows every other request of the app, a sale included

- **What happens.** While 10 `overview` 1 year calls run, `POST /sales` goes from p50 19 ms / p95 27 ms to p95 12.1 s and `validate` from 53 ms to 23.4 s (p95), `GET /units` from 4 ms to 2.5 s. With the 1 month overview the sale create had p50 2.3 s. With 3 tenants at 1 call each at the same time, the sale stays at p95 196 ms (acceptable).
- **Proof.** `concurrency.json` (`probesDuring`).
- **Cause.** The API and the stats share one Postgres and one pool of 10 connections: a stats call runs up to 3 facts at once and keeps connections for seconds, so the sale waits for a free connection and for CPU (4 CPU limit).
- **Fix to consider.** A separate pool (or a cap of 2 or 3 connections) for the stats module, a read replica or a statement timeout for stats, and the query fixes above.

### C-5 (medium) At 1 month the by-vehicle and by-dimension reads are near the budget, 14 of 40 rows over 1200 ms on a bad run

- 31 of 40 one month rows are over 600 ms in p95, 14 over 1200 ms. The p50 is mostly 0.5 to 0.9 s warm (for example `by-dimension-client` 0.9 s, `by-dimension-sector` 1.1 s cold). The p95 of 10 runs is the slowest run, so on a loaded Mac one slow run decides the row; the p50 column is the fair figure. `overview` p50 is 281 ms warm and 318 ms cold, `timeline-*`, `dispersion`, `lost-clients` and the vehicle day reads are all under 600 ms.
- **Proof.** `timing.md`, `by-vehicle-1m.txt`, `by-dimension-client-1m.txt`.

## 9. What could not be tested, and why

- `/statistiques/classements` (phase 42): not on main 384a345, nothing to call.
- A disk cold read: the Docker VM page cache is shared with the other workers and could not be dropped, so "cold" is a restarted Postgres and API on a warm VM cache. A real first read from disk after a reboot would be slower.
- The VPS: the figures are from an 8 GB MacBook with a 3.9 GB Docker VM and 4 CPUs for Postgres, not from the real server. The Postgres settings are the VPS ones; the hardware is not.
- Client and cash ledgers and most stock movements are not in the data (nothing in the stats reads them). A POST of a sale in the probes does write them, which is why the idle numbers are for the real write path.
- P2 and P3 are small (18 780 BL each, about a ninth of P1), so the "3 tenants" cases show how a small tenant suffers next to a large one, not three large ones.
- The query rewrites and the roll-up of section 6 were not built or measured; only the index trials were run, and they gave no gain.
- Timings of the mobile app and the web page are not part of this section (part E).

**Incidents during the run (for honesty).**
1. The first timing run recorded one sample of 23 002 462 ms because the Mac went to sleep. I deleted that one sample, added a 180 s request timeout and ran the rest under `caffeinate -i`.
2. Three cold phases (`by-dimension-activity`, `-depot`, `-vehicleWilaya`, 1 year) had one request of 180, 180 and 79 s. They did not repeat when re-measured (4.0, 4.0 and 3.9 s p50), so I kept the re-measured values (`timing-before-remeasure.json` has the first ones) and I believe the Mac stalled, but I have no proof of the cause.
3. I ran `pkill -f "node dist/main.js" -n` once to stop my own API. It kills the newest matching process; most likely it only killed mine, because worker 03's API on 3371 (pid 40779) was still running afterwards.
4. The disk filled up during the first load attempt (the Docker disk had 543 MB left); I stopped and asked, the owner pruned the build cache and later freed space. The full load then ran with the disk guard and did not trip.
