## Part D: upgrade and frozen weight

### What was tested

- Old code: `c3e36f6` (main just before PR #76), its own worktree and its own build.
- New code: this branch (`apps/` and `packages/` as `origin/main` `384a345`).
- One Distribution company with history written **through the old API**: 4 products (one without weight), 2 trucks (one without capacity), 4 clients, 11 sale documents (BL, direct facture, a facture grouping 2 BLs, a cancelled BL), 2 returns (restock and damaged), 4 transfers (3 validated, 1 draft), versements with a bounced cheque, 2 orders (one partly delivered, one open), 3 visits. Both sellers invited with `POST /users/invite`.
- The rows were then moved to October and November 2026 with SQL, in a scratch database, with the append-only triggers off for that session only (the API has no backdating).
- Upgrade with `prisma migrate deploy` (15 migrations, 37 to main), the runbook backfills run twice, then the new API.

### How to rerun

Build the checkout first (`pnpm build`), Node 22, ports 3391, 3392 and 5443 free:

```bash
bash e2e/test-37/part-d.sh
```

The script makes the old worktree when it is missing (and then removes it), drops and remakes `erp_test37_upg` in `t37-upg-db`, and exits 1 on any FAIL. Files: `e2e/test-37/part-d*.ts`, truth SQL `e2e/sql/stats-upgrade.sql`, output in `e2e/artifacts/test-37/part-d/`.

### Results

58 checks PASS, 0 FAIL (`checks.txt`). 4 findings.

| Check | Result |
|---|---|
| 15 migrations apply on the history | OK, exit 0, about 2 s in all, slowest about 150 ms (`migrate-upgrade.txt`). No probe waited more than 20 ms for a read or write lock. Small data only, see "Not tested" |
| Contract migrations 15 and 24 | Guards passed: the old code had written a dépôt on every row they count |
| Backfills warehouses, units (before), communes, posts (after), each twice | Second run changes 0 rows (hash of every row of the database equal). First run: communes 4 clients, units 1 access row, posts 0 (11 sales and 3 visits "left without a post": this history has no post) |
| Old figures before and after (dashboard, sales by day / product / client / seller, versements by mode, stock movements by type) | Identical |
| New stats on Oct and Nov against SQL truth (CA, Nb BL, active clients, versements, BC) and against the old dashboard (CA, Nb BL) | Equal (26 061,00 DA, 8 BL) |
| Rows written before the upgrade | `weightKg` null on all 18 sale lines, 2 return lines, 9 transfer lines |
| Old lines are "estimé", unknown weight counted | OK in overview, by-vehicle, by-dimension, timeline, xlsx: 94,250 kg estimated, 1 line "poids inconnu"; trucks plus "Sans véhicule" add up |
| Product weight changed before any new sale | Old months follow (94,25 to 156,25 kg), still "estimé", as the spec says |
| Documents validated after the upgrade (including a draft sale and a draft transfer written before it) | Weight frozen on BL, direct facture, order delivery, LOAD, UNLOAD, return, grouped facture |
| Product weights changed after those documents | No stored weight moves; new truck figures, loads and document weights do not move |
| Return of a line sold before the upgrade | Stored null, shown "estimé"; follows the current weight, like its sale line |
| Weight removed from a product | Old lines move to "poids inconnu" (4 lines), frozen lines keep their weight |

### Findings

No critical or high finding.

**D-1 (medium): a weight target is computed from estimated weights and does not say so.**
- Proof: after the upgrade, `PUT /vehicle-targets {period:"2026-11-01", targets:[{vehicleId:T1, metric:"POIDS_KG", targetValue:"100"}]}`, then `GET /stats/distribution/by-vehicle?from=2026-11-01&to=2026-11-30`. The T1 cell `weightT` has `estimated: true`; its objective is `{"achieved":"43.000","pct":"43.0"}` with no flag (`D-1-objective.json`).
- Expected (spec, "Frozen weight"): "Old rows: the statistics fall back to the current product weight and mark the figure "estimé" (one flag in the DTO)."
- Cause: `StatObjectiveDto` has no `estimated` field (`packages/shared/src/schemas/distribution-stats.ts:255`); `distribution-stats.service.ts:451` keeps only the cell's value. The Objectifs view (`apps/web/src/components/statistics/views-vehicles.tsx:493`) shows `achieved` with no note (read in the code, not run in a browser).

**D-2 (medium): a load line without weight is left out of "poids chargé" and "taux de remplissage" with no count.**
- Proof: `GET /stats/distribution/vehicle-day?vehicleId=T1&date=2026-10-05`. The load holds 20 pieces of a product without weight; `loadWeightT` is `0.200000`, `fillRate` `5.7`, `weightUnknownLines` `0` (`D-2-vehicle-day.json`; truth: `truth-2026-10-05-2026-10-05.txt`, `loadLinesWithoutWeight|T1|1`).
- Expected: the spec says of unknown weights "never as 0 silently". It writes this under "Poids vendu"; it does not name loads.
- Cause: `registry.ts:557` sums with `COALESCE(..., 0)` and `weightUnknownLines` reads sale lines only (`registry.ts:695`).

**D-3 (low): document weights in "Journée véhicule" carry no "estimé" and drop unknown lines.**
- Proof: `GET /stats/distribution/vehicle-day?vehicleId=T1&date=2026-10-06`, `sales[0].weightKg` is `"14.000"`: estimated from current weights, and the BL's 2 pieces without weight are not in it (`D-3-vehicle-day.json`). The day's own tiles do say estimated and 1 unknown line.
- Cause: `distribution-stats.service.ts:936` (the `kg` sub-query) and `:1025`; `views-other.tsx:517` prints the number alone.

**D-4 (low): the "Vue globale" xlsx drops "poids inconnu (N lignes)".**
- Proof: `GET /stats/distribution/export.xlsx?view=overview&from=2026-10-01&to=2026-11-30`. The header says "(estimé)", but no cell gives the 1 line without weight that the API returns as `weightUnknownLines`. The by-vehicle export has a "Lignes sans poids" column.
- Cause: `stats-xlsx.ts:117` (`overviewTable` writes the tiles only).

**Notes, as designed, worth telling the first distributor**
- A past month's tonnage made of pre-upgrade lines changes whenever a product weight is edited. It stays marked "estimé".
- A line sold after the upgrade while its product had no weight stores null. If the weight is typed later, that line is counted as an estimate (checked: today +2 kg, "estimé").

### Not tested, and why

- **Migration time and locks at volume.** I tried a 200 000 BL copy, then a 50 000 BL copy. Both filled the shared Docker disk before any migration ran on them, so the step was removed. From the SQL (not measured): `20261116045109_distribution_statistics` builds two indexes without `CONCURRENTLY` (`migration.sql:87` and `:90`), so writes on `sales` and `stock_transfers` wait while they build.
- Posts backfill with real posts: the pre-37 schema has no field zones, so there was nothing to give a post to.
- The old API against the upgraded schema, and the web screens (Part E covers the web).

### Incident during this part

The bulk attempts filled the Docker disk (PostgreSQL PANIC "No space left on device" in my container). I removed only my own container and volume, then recreated them. Worker 01's container `t37-db` stopped at 05:15:49 on 2026-12-09, in the same minutes; I did not touch it. The dev database containers kept accepting connections.
