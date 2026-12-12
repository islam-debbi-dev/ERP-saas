# SVP Octobre 2019: local test data against the file

**493 figures: 364 OK, 125 KO-explained, 4 KO-app-bug, 0 unexplained.**

Local database only, tenant "SVP Test - M'Sila". Written by `pnpm --filter @erp/api db:seed:svp:checks` (read only). Stock and ledgers are checked with `pnpm --filter @erp/api reconcile`.

## App bugs

1. **Planned visits are not attributed to the post.** Screens: Objectifs of the owner (`GET /stats/objectives?period=2019-10&scope=company`) and of the chef de zone, and the chef de zone home (`GET /stats/home`). Expected: one row per post, with its planned visits. Shown: the post rows have 0 planned visits (so no coverage), and every truck with a route is listed a second time beside them with 0 BL, 0 caisses, 0 visits done and only its planned visits. The superviseur screens are right. Suspected cause: `apps/api/src/distribution-stats/registry.ts`, measure source `planned` (about line 417) selects `NULL::uuid AS "fSupZone"` and `"fAreaZone"`, so in `carrierRowSpecs` (`objectives-stats.service.ts`) those rows have no post and become truck rows.

### Observations (the app follows its own definition)

* Univers clients of a team is the clients in the communes of its post's zones. In this seed the Horeca trucks (post M'Sila sud / Gros) sell in communes of M'Sila ville, so the sud superviseur shows more active clients than univers (activation above 100 %).
* `/me/objectives` ignores `period` and answers the current month only.

## Why figures differ

| Status | Rows | Reason |
|---|---|---|
| KO-explained | 16 | GROS prices have 4 decimals in the file, a price level holds 2: +2,03 DA on GROS. |
| KO-explained | 8 | The file has no BL count for GROS (13 active clients, 1 BL each); DG 01 has 2 more. |
| KO-explained | 6 | DG 01 has 2 days with caisses and 0 productive visits: 1 BL each (prompt rule). |
| KO-explained | 28 | The file's KPI cell is not the ratio of its own totals; the app shows that ratio. |
| KO-explained | 16 | The app plans every stop of the weekday route on every working day; the file sets a different visit objective per date. |
| KO-explained | 1 | DG has no secteur in the file, so no route in the seed: nothing is planned. |
| KO-explained | 1 | Each truck target is stored with 3 decimals; the total adds the rounded values. |
| KO-explained | 1 | The file has two totals: Consolidé (used by the trucks) and Actualisations. |
| KO-app-bug | 4 | App bug 1: planned stops carry no post, so the post row has 0 planned and each truck is listed again with planned visits only. |
| KO-explained | 19 | History is priced with October's lists: the file's earlier months had other prices. |
| KO-explained | 10 | Demi-gros history is unusable in the file (0 or wrong factures): not seeded. |
| KO-explained | 16 | The file gives the GROS CA only: caisses = CA / October average price. |
| KO-explained | 3 | The file gives no active clients for that month: 5 BL, as October. |

## Checks

| Section | Figure | File | App | Result |
|---|---|---|---|---|
| Total wilaya | Caisses (Objectifs, company) | 29546 | 29546 | OK |
| Total wilaya | CA DA (Objectifs, company) | 13744955.57 | 13744957.60 | KO-explained |
| Total wilaya | CA DA (Statistiques, overview) | 13744955.57 | 13744957.60 | KO-explained |
| Total wilaya | CA DA (Statistiques, by commune, total) | 13744955.57 | 13744957.60 | KO-explained |
| Total wilaya | BL (Objectifs, company) | 2507 | 2522 | KO-explained |
| Total wilaya | BL (Statistiques, overview) | 2507 | 2522 | KO-explained |
| Total wilaya | Visites réalisées (Objectifs) | 6866 | 6866 | OK |
| Total wilaya | Visites réalisées (Statistiques, visites) | 6866 | 6866 | OK |
| Total détail | Jours | 134 | 134 | OK |
| Total détail | BL objectif | 2835 | 2835 | OK |
| Total détail | BL réalisé | 1969 | 1969 | OK |
| Total détail | BL % réalisé | 69.5 | 69.5 | OK |
| Total détail | Caisses | 12433 | 12433 | OK |
| Total détail | CA DA | 6061507.00 | 6061507.00 | OK |
| Total Horeca | Jours | 33 | 33 | OK |
| Total Horeca | BL objectif | 567 | 567 | OK |
| Total Horeca | BL réalisé | 328 | 328 | OK |
| Total Horeca | BL % réalisé | 57.8 | 57.8 | OK |
| Total Horeca | Caisses | 2414 | 2414 | OK |
| Total Horeca | CA DA | 1047695.00 | 1047695.00 | OK |
| Self-service | Jours | 27 | 27 | OK |
| Self-service | BL objectif | none | 0 | OK |
| Self-service | BL réalisé | 206 | 206 | OK |
| Self-service | Caisses | 2368 | 2368 | OK |
| Self-service | CA DA | 1138481.00 | 1138481.00 | OK |
| Demi-gros | Jours | 4 | 4 | OK |
| Demi-gros | BL objectif | 1620 | 1620 | OK |
| Demi-gros | BL réalisé | 4 | 6 | KO-explained |
| Demi-gros | BL % réalisé | 0.2 | 0.4 | KO-explained |
| Demi-gros | Caisses | 751 | 751 | OK |
| Demi-gros | CA DA | 340666.00 | 340666.00 | OK |
| Gros | Jours | 3 | 3 | OK |
| Gros | BL objectif | none | 0 | OK |
| Gros | BL réalisé | none | 13 | KO-explained |
| Gros | Caisses | 11580 | 11580 | OK |
| Gros | CA DA | 5156606.57 | 5156608.60 | KO-explained |
| D-M 01 | Jours | 27 | 27 | OK |
| D-M 01 | BL objectif | 567 | 567 | OK |
| D-M 01 | BL réalisé | 340 | 340 | OK |
| D-M 01 | BL % réalisé | 60.0 | 60.0 | OK |
| D-M 01 | BL par jour | 12.64 | 12.59 | KO-explained |
| D-M 01 | SODA objectif | 2296.023 | 2296.023 | OK |
| D-M 01 | SODA réalisé | 1836 | 1836 | OK |
| D-M 01 | SODA % | 80.0 | 80.0 | OK |
| D-M 01 | Caisses objectif | 2959.899 | 2959.899 | OK |
| D-M 01 | Caisses | 2031 | 2031 | OK |
| D-M 01 | CA DA | 1016810.00 | 1016810.00 | OK |
| D-M 01 | Visites programmées | 1136 | 1148 | KO-explained |
| D-M 01 | Visites réalisées | 1136 | 1136 | OK |
| D-M 01 | Couverture % | 100.0 | 99.0 | KO-explained |
| D-M 01 | Taux de succès % | 30.1 | 29.9 | KO-explained |
| D-M 01 | Drop size (caisses) | 5.97 | 5.97 | OK |
| D-M 01 | Facture en valeur DA | 2990.81 | 2990.62 | KO-explained |
| D-M 02 | Jours | 27 | 27 | OK |
| D-M 02 | BL objectif | 567 | 567 | OK |
| D-M 02 | BL réalisé | 420 | 420 | OK |
| D-M 02 | BL % réalisé | 74.1 | 74.1 | OK |
| D-M 02 | BL par jour | 15.40 | 15.56 | KO-explained |
| D-M 02 | SODA objectif | 2296.023 | 2296.023 | OK |
| D-M 02 | SODA réalisé | 2570 | 2570 | OK |
| D-M 02 | SODA % | 111.9 | 111.9 | OK |
| D-M 02 | Caisses objectif | 2959.899 | 2959.899 | OK |
| D-M 02 | Caisses | 2816 | 2816 | OK |
| D-M 02 | CA DA | 1393505.00 | 1393505.00 | OK |
| D-M 02 | Visites programmées | 1036 | 1063 | KO-explained |
| D-M 02 | Visites réalisées | 1036 | 1036 | OK |
| D-M 02 | Couverture % | 100.0 | 97.5 | KO-explained |
| D-M 02 | Taux de succès % | 40.2 | 40.5 | KO-explained |
| D-M 02 | Drop size (caisses) | 6.81 | 6.70 | KO-explained |
| D-M 02 | Facture en valeur DA | 3396.92 | 3317.87 | KO-explained |
| D-M 03 | Jours | 26 | 26 | OK |
| D-M 03 | BL objectif | 567 | 567 | OK |
| D-M 03 | BL réalisé | 463 | 463 | OK |
| D-M 03 | BL % réalisé | 81.7 | 81.7 | OK |
| D-M 03 | BL par jour | 17.78 | 17.81 | KO-explained |
| D-M 03 | SODA objectif | 2296.023 | 2296.023 | OK |
| D-M 03 | SODA réalisé | 2450 | 2450 | OK |
| D-M 03 | SODA % | 106.7 | 106.7 | OK |
| D-M 03 | Caisses objectif | 2959.899 | 2959.899 | OK |
| D-M 03 | Caisses | 2783 | 2783 | OK |
| D-M 03 | CA DA | 1378996.00 | 1378996.00 | OK |
| D-M 03 | Visites programmées | 1056 | 1149 | KO-explained |
| D-M 03 | Visites réalisées | 1042 | 1042 | OK |
| D-M 03 | Couverture % | 98.7 | 90.7 | KO-explained |
| D-M 03 | Taux de succès % | 44.5 | 44.4 | KO-explained |
| D-M 03 | Drop size (caisses) | 6.01 | 6.01 | OK |
| D-M 03 | Facture en valeur DA | 2990.31 | 2978.39 | KO-explained |
| D-M 04 | Jours | 27 | 27 | OK |
| D-M 04 | BL objectif | 567 | 567 | OK |
| D-M 04 | BL réalisé | 366 | 366 | OK |
| D-M 04 | BL % réalisé | 64.6 | 64.6 | OK |
| D-M 04 | BL par jour | 13.65 | 13.56 | KO-explained |
| D-M 04 | SODA objectif | 2296.023 | 2296.023 | OK |
| D-M 04 | SODA réalisé | 2199 | 2199 | OK |
| D-M 04 | SODA % | 95.8 | 95.8 | OK |
| D-M 04 | Caisses objectif | 2959.899 | 2959.899 | OK |
| D-M 04 | Caisses | 2617 | 2617 | OK |
| D-M 04 | CA DA | 1199572.00 | 1199572.00 | OK |
| D-M 04 | Visites programmées | 964 | 1034 | KO-explained |
| D-M 04 | Visites réalisées | 964 | 964 | OK |
| D-M 04 | Couverture % | 100.0 | 93.2 | KO-explained |
| D-M 04 | Taux de succès % | 38.1 | 38.0 | KO-explained |
| D-M 04 | Drop size (caisses) | 7.27 | 7.15 | KO-explained |
| D-M 04 | Facture en valeur DA | 3330.03 | 3277.52 | KO-explained |
| D-M 05 | Jours | 27 | 27 | OK |
| D-M 05 | BL objectif | 567 | 567 | OK |
| D-M 05 | BL réalisé | 380 | 380 | OK |
| D-M 05 | BL % réalisé | 67.0 | 67.0 | OK |
| D-M 05 | BL par jour | 13.85 | 14.07 | KO-explained |
| D-M 05 | SODA objectif | 2296.023 | 2296.023 | OK |
| D-M 05 | SODA réalisé | 1846 | 1846 | OK |
| D-M 05 | SODA % | 80.4 | 80.4 | OK |
| D-M 05 | Caisses objectif | 2959.899 | 2959.899 | OK |
| D-M 05 | Caisses | 2186 | 2186 | OK |
| D-M 05 | CA DA | 1072624.00 | 1072624.00 | OK |
| D-M 05 | Visites programmées | 971 | 1078 | KO-explained |
| D-M 05 | Visites réalisées | 971 | 971 | OK |
| D-M 05 | Couverture % | 100.0 | 90.1 | KO-explained |
| D-M 05 | Taux de succès % | 39.0 | 39.1 | KO-explained |
| D-M 05 | Drop size (caisses) | 5.90 | 5.75 | KO-explained |
| D-M 05 | Facture en valeur DA | 2884.69 | 2822.69 | KO-explained |
| HO 01 | Jours | 24 | 24 | OK |
| HO 01 | BL objectif | 567 | 567 | OK |
| HO 01 | BL réalisé | 251 | 251 | OK |
| HO 01 | BL % réalisé | 44.3 | 44.3 | OK |
| HO 01 | BL par jour | 10.46 | 10.46 | OK |
| HO 01 | SODA objectif | 1619.071 | 1619.071 | OK |
| HO 01 | SODA réalisé | 1412 | 1412 | OK |
| HO 01 | SODA % | 87.2 | 87.2 | OK |
| HO 01 | Caisses objectif | 2671.513 | 2671.513 | OK |
| HO 01 | Caisses | 1893 | 1893 | OK |
| HO 01 | CA DA | 819120.00 | 819120.00 | OK |
| HO 01 | Visites programmées | 944 | 1096 | KO-explained |
| HO 01 | Visites réalisées | 944 | 944 | OK |
| HO 01 | Couverture % | 100.0 | 86.1 | KO-explained |
| HO 01 | Taux de succès % | 26.6 | 26.6 | OK |
| HO 01 | Drop size (caisses) | 7.52 | 7.54 | KO-explained |
| HO 01 | Facture en valeur DA | 3248.88 | 3263.43 | KO-explained |
| HO 02 | Jours | 9 | 9 | OK |
| HO 02 | BL objectif | none | none | OK |
| HO 02 | BL réalisé | 77 | 77 | OK |
| HO 02 | BL par jour | 8.83 | 8.56 | KO-explained |
| HO 02 | SODA objectif | 1619.071 | 1619.071 | OK |
| HO 02 | SODA réalisé | 419 | 419 | OK |
| HO 02 | SODA % | 25.9 | 25.9 | OK |
| HO 02 | Caisses objectif | 2671.513 | 2671.513 | OK |
| HO 02 | Caisses | 521 | 521 | OK |
| HO 02 | CA DA | 228575.00 | 228575.00 | OK |
| HO 02 | Visites programmées | 333 | 999 | KO-explained |
| HO 02 | Visites réalisées | 333 | 333 | OK |
| HO 02 | Couverture % | 100.0 | 33.3 | KO-explained |
| HO 02 | Taux de succès % | 23.9 | 23.1 | KO-explained |
| HO 02 | Drop size (caisses) | 6.52 | 6.77 | KO-explained |
| HO 02 | Facture en valeur DA | 2891.53 | 2968.51 | KO-explained |
| SS 01 | Jours | 27 | 27 | OK |
| SS 01 | BL objectif | none | none | OK |
| SS 01 | BL réalisé | 206 | 206 | OK |
| SS 01 | BL par jour | 7.73 | 7.63 | KO-explained |
| SS 01 | SODA objectif | 2301.195 | 2301.195 | OK |
| SS 01 | SODA réalisé | 2252 | 2252 | OK |
| SS 01 | SODA % | 97.9 | 97.9 | OK |
| SS 01 | Caisses objectif | 2984.089 | 2984.089 | OK |
| SS 01 | Caisses | 2368 | 2368 | OK |
| SS 01 | CA DA | 1138481.00 | 1138481.00 | OK |
| SS 01 | Visites programmées | 432 | 512 | KO-explained |
| SS 01 | Visites réalisées | 427 | 427 | OK |
| SS 01 | Couverture % | 99.0 | 83.4 | KO-explained |
| SS 01 | Taux de succès % | 49.7 | 48.2 | KO-explained |
| SS 01 | Drop size (caisses) | 11.93 | 11.50 | KO-explained |
| SS 01 | Facture en valeur DA | 5727.66 | 5526.61 | KO-explained |
| DG 01 | Jours | 4 | 4 | OK |
| DG 01 | BL objectif | 810 | 810 | OK |
| DG 01 | BL réalisé | 4 | 6 | KO-explained |
| DG 01 | BL % réalisé | 0.5 | 0.7 | KO-explained |
| DG 01 | SODA objectif | 1758.609 | 1758.609 | OK |
| DG 01 | SODA réalisé | 579 | 579 | OK |
| DG 01 | SODA % | 32.9 | 32.9 | OK |
| DG 01 | Caisses objectif | 3105.386 | 3105.386 | OK |
| DG 01 | Caisses | 751 | 751 | OK |
| DG 01 | CA DA | 340666.00 | 340666.00 | OK |
| DG 01 | Visites programmées | 20 | 0 | KO-explained |
| DG 01 | Visites réalisées | 13 | 13 | OK |
| DG 02 | Jours | none | 0 | OK |
| DG 02 | BL objectif | 810 | 810 | OK |
| DG 02 | BL réalisé | none | 0 | OK |
| DG 02 | BL % réalisé | 0.0 | 0.0 | OK |
| DG 02 | Caisses objectif | none | none | OK |
| DG 02 | Caisses | none | 0 | OK |
| DG 02 | CA DA | none | 0.00 | OK |
| GROS 01 | Jours | 3 | 3 | OK |
| GROS 01 | BL objectif | none | none | OK |
| GROS 01 | BL réalisé | none | 13 | KO-explained |
| GROS 01 | SODA objectif | 16361.955 | 16361.955 | OK |
| GROS 01 | SODA réalisé | 9851 | 9851 | OK |
| GROS 01 | SODA % | 60.2 | 60.2 | OK |
| GROS 01 | Caisses objectif | 21969.288 | 21969.288 | OK |
| GROS 01 | Caisses | 11580 | 11580 | OK |
| GROS 01 | CA DA | 5156606.57 | 5156608.60 | KO-explained |
| Per format, all canals (caisses) | CANETTE 33CL | 1384 | 1384 | OK |
| Per format, all canals (caisses) | LIM ON 25CL | 571 | 571 | OK |
| Per format, all canals (caisses) | SODA PET 1L | 9862 | 9862 | OK |
| Per format, all canals (caisses) | SODA PET 2L | 9638 | 9638 | OK |
| Per format, all canals (caisses) | SODA PET 33CL | 5914 | 5914 | OK |
| Per format, all canals (caisses) | SODA VERRE 1L | 1080 | 1080 | OK |
| Per format, all canals (caisses) | SODA VERRE 25CL | 1097 | 1097 | OK |
| Per family (CA DA) | SODA | 11745313.95 | 11745313.95 | OK |
| Per family (CA DA) | VERRE | 1047685.66 | 1047686.86 | KO-explained |
| Per family (CA DA) | CANETTE | 951955.96 | 951956.79 | KO-explained |
| Per family (CA DA) | O'JU | 0.00 | 0.00 | OK |
| Per family (CA DA) | SIROP | 0.00 | 0.00 | OK |
| Per family (CA DA) | ALMA | 0.00 | 0.00 | OK |
| Per family (CA DA) | CA of all products (Statistiques, by product) | 13744955.57 | 13744957.60 | KO-explained |
| Company objective | CA TTC objectif | 21223363.16 | 21223363.16 | OK |
| Company objective | CA TTC % réalisé | 64.8 | 64.8 | OK |
| Company objective | Caisses objectif (Consolidé) | 48201.29 | 48201.28 | KO-explained |
| Company objective | Caisses objectif (Actualisations) | 48233.68 | 48201.28 | KO-explained |
| Company objective | Objectif caisses SODA | 35172.19 | 35172.19 | OK |
| Company objective | Objectif caisses O'JU | 2110.91 | 2110.91 | OK |
| Company objective | Objectif caisses VERRE | 5736.12 | 5736.12 | OK |
| Company objective | Objectif caisses CANETTE | 5214.24 | 5214.24 | OK |
| Company objective | Objectif caisses SIROP | 71.00 | 71.00 | OK |
| Truck and vendeur targets | D-M 01: BL objectif (/vehicle-targets) | 567 | 567 | OK |
| Truck and vendeur targets | D-M 01: objectif visites (/sales-targets) | 1136 | 1136 | OK |
| Truck and vendeur targets | D-M 02: BL objectif (/vehicle-targets) | 567 | 567 | OK |
| Truck and vendeur targets | D-M 02: objectif visites (/sales-targets) | 1036 | 1036 | OK |
| Truck and vendeur targets | D-M 03: BL objectif (/vehicle-targets) | 567 | 567 | OK |
| Truck and vendeur targets | D-M 03: objectif visites (/sales-targets) | 1056 | 1056 | OK |
| Truck and vendeur targets | D-M 04: BL objectif (/vehicle-targets) | 567 | 567 | OK |
| Truck and vendeur targets | D-M 04: objectif visites (/sales-targets) | 964 | 964 | OK |
| Truck and vendeur targets | D-M 05: BL objectif (/vehicle-targets) | 567 | 567 | OK |
| Truck and vendeur targets | D-M 05: objectif visites (/sales-targets) | 971 | 971 | OK |
| Truck and vendeur targets | HO 01: BL objectif (/vehicle-targets) | 567 | 567 | OK |
| Truck and vendeur targets | HO 01: objectif visites (/sales-targets) | 944 | 944 | OK |
| Truck and vendeur targets | HO 02: objectif visites (/sales-targets) | 333 | 333 | OK |
| Truck and vendeur targets | SS 01: objectif visites (/sales-targets) | 432 | 432 | OK |
| Truck and vendeur targets | DG 01: BL objectif (/vehicle-targets) | 810 | 810 | OK |
| Truck and vendeur targets | DG 01: objectif visites (/sales-targets) | 20 | 20 | OK |
| Truck and vendeur targets | DG 02: BL objectif (/vehicle-targets) | 810 | 810 | OK |
| Truck and vendeur targets | Post M'Sila ville: objectif caisses (/targets) | 17783.58 | 17783.58 | OK |
| Truck and vendeur targets | Post M'Sila ville: objectif BL (/targets) | 2835 | 2835 | OK |
| Truck and vendeur targets | Post M'Sila sud / Gros: objectif caisses (/targets) | 30417.70 | 30417.70 | OK |
| Truck and vendeur targets | Post M'Sila sud / Gros: objectif BL (/targets) | 2187 | 2187 | OK |
| Superviseur M'Sila ville: Objectifs and home | Caisses (Objectifs) | 14801 | 14801 | OK |
| Superviseur M'Sila ville: Objectifs and home | CA DA (Objectifs) | 7199988.00 | 7199988.00 | OK |
| Superviseur M'Sila ville: Objectifs and home | BL (Objectifs) | 2175 | 2175 | OK |
| Superviseur M'Sila ville: Objectifs and home | Caisses (home) | 14801 | 14801 | OK |
| Superviseur M'Sila ville: Objectifs and home | CA DA (home) | 7199988.00 | 7199988.00 | OK |
| Superviseur M'Sila ville: Objectifs and home | BL (home) | 2175 | 2175 | OK |
| Superviseur M'Sila ville: Objectifs and home | Visites réalisées (home) | 5576 | 5576 | OK |
| Superviseur M'Sila ville: Objectifs and home | D-M 01: caisses on the team card | 2031 | 2031 | OK |
| Superviseur M'Sila ville: Objectifs and home | D-M 01: BL on the team card | 340 | 340 | OK |
| Superviseur M'Sila ville: Objectifs and home | D-M 02: caisses on the team card | 2816 | 2816 | OK |
| Superviseur M'Sila ville: Objectifs and home | D-M 02: BL on the team card | 420 | 420 | OK |
| Superviseur M'Sila ville: Objectifs and home | D-M 03: caisses on the team card | 2783 | 2783 | OK |
| Superviseur M'Sila ville: Objectifs and home | D-M 03: BL on the team card | 463 | 463 | OK |
| Superviseur M'Sila ville: Objectifs and home | D-M 04: caisses on the team card | 2617 | 2617 | OK |
| Superviseur M'Sila ville: Objectifs and home | D-M 04: BL on the team card | 366 | 366 | OK |
| Superviseur M'Sila ville: Objectifs and home | D-M 05: caisses on the team card | 2186 | 2186 | OK |
| Superviseur M'Sila ville: Objectifs and home | D-M 05: BL on the team card | 380 | 380 | OK |
| Superviseur M'Sila ville: Objectifs and home | SS 01: caisses on the team card | 2368 | 2368 | OK |
| Superviseur M'Sila ville: Objectifs and home | SS 01: BL on the team card | 206 | 206 | OK |
| Superviseur M'Sila sud / Gros: Objectifs and home | Caisses (Objectifs) | 14745 | 14745 | OK |
| Superviseur M'Sila sud / Gros: Objectifs and home | CA DA (Objectifs) | 6544967.57 | 6544969.60 | KO-explained |
| Superviseur M'Sila sud / Gros: Objectifs and home | BL (Objectifs) | 332 | 347 | KO-explained |
| Superviseur M'Sila sud / Gros: Objectifs and home | Caisses (home) | 14745 | 14745 | OK |
| Superviseur M'Sila sud / Gros: Objectifs and home | CA DA (home) | 6544967.57 | 6544969.60 | KO-explained |
| Superviseur M'Sila sud / Gros: Objectifs and home | BL (home) | 332 | 347 | KO-explained |
| Superviseur M'Sila sud / Gros: Objectifs and home | Visites réalisées (home) | 1290 | 1290 | OK |
| Superviseur M'Sila sud / Gros: Objectifs and home | HO 01: caisses on the team card | 1893 | 1893 | OK |
| Superviseur M'Sila sud / Gros: Objectifs and home | HO 01: BL on the team card | 251 | 251 | OK |
| Superviseur M'Sila sud / Gros: Objectifs and home | HO 02: caisses on the team card | 521 | 521 | OK |
| Superviseur M'Sila sud / Gros: Objectifs and home | HO 02: BL on the team card | 77 | 77 | OK |
| Superviseur M'Sila sud / Gros: Objectifs and home | DG 01: caisses on the team card | 751 | 751 | OK |
| Superviseur M'Sila sud / Gros: Objectifs and home | DG 01: BL on the team card | 4 | 6 | KO-explained |
| Superviseur M'Sila sud / Gros: Objectifs and home | DG 02: caisses on the team card | none | 0 | OK |
| Superviseur M'Sila sud / Gros: Objectifs and home | DG 02: BL on the team card | none | 0 | OK |
| Superviseur M'Sila sud / Gros: Objectifs and home | GROS 01: caisses on the team card | 11580 | 11580 | OK |
| Superviseur M'Sila sud / Gros: Objectifs and home | GROS 01: BL on the team card | none | 13 | KO-explained |
| Posts and area | Two CITY posts, caisses = wilaya | 29546 | 29546 | OK |
| Posts and area | Two CITY posts, CA = wilaya | 13744955.57 | 13744957.60 | KO-explained |
| Posts and area | AREA (chef de zone, Objectifs), caisses = wilaya | 29546 | 29546 | OK |
| Posts and area | AREA (chef de zone, Objectifs), CA = wilaya | 13744955.57 | 13744957.60 | KO-explained |
| Posts and area | Chef de zone home, caisses | 29546 | 29546 | OK |
| Posts and area | Chef de zone home, CA | 13744955.57 | 13744957.60 | KO-explained |
| Posts and area | Chef de zone home, visites réalisées | 6866 | 6866 | OK |
| Posts and area | Chef de zone ranking, M'Sila ville: caisses | 14801 | 14801 | OK |
| Posts and area | Chef de zone ranking, M'Sila ville: visites programmées | 5595 | 0 | KO-app-bug |
| Posts and area | Chef de zone ranking, M'Sila sud / Gros: caisses | 14745 | 14745 | OK |
| Posts and area | Chef de zone ranking, M'Sila sud / Gros: visites programmées | 1297 | 0 | KO-app-bug |
| Posts and area | Chef de zone ranking: truck rows beside the superviseurs | 0 | 8 | KO-app-bug |
| Posts and area | Chef de zone home, CA over the communes | 13744955.57 | 13744957.60 | KO-explained |
| Posts and area | Owner Objectifs (company): truck rows beside the area post | 0 | 8 | KO-app-bug |
| Statistiques by truck and truck page | D-M 01: CA by truck | 1016810.00 | 1016810.00 | OK |
| Statistiques by truck and truck page | D-M 01: BL by truck | 340 | 340 | OK |
| Statistiques by truck and truck page | D-M 01: caisses on the truck page | 2031 | 2031 | OK |
| Statistiques by truck and truck page | D-M 02: CA by truck | 1393505.00 | 1393505.00 | OK |
| Statistiques by truck and truck page | D-M 02: BL by truck | 420 | 420 | OK |
| Statistiques by truck and truck page | D-M 02: caisses on the truck page | 2816 | 2816 | OK |
| Statistiques by truck and truck page | D-M 03: CA by truck | 1378996.00 | 1378996.00 | OK |
| Statistiques by truck and truck page | D-M 03: BL by truck | 463 | 463 | OK |
| Statistiques by truck and truck page | D-M 03: caisses on the truck page | 2783 | 2783 | OK |
| Statistiques by truck and truck page | D-M 04: CA by truck | 1199572.00 | 1199572.00 | OK |
| Statistiques by truck and truck page | D-M 04: BL by truck | 366 | 366 | OK |
| Statistiques by truck and truck page | D-M 04: caisses on the truck page | 2617 | 2617 | OK |
| Statistiques by truck and truck page | D-M 05: CA by truck | 1072624.00 | 1072624.00 | OK |
| Statistiques by truck and truck page | D-M 05: BL by truck | 380 | 380 | OK |
| Statistiques by truck and truck page | D-M 05: caisses on the truck page | 2186 | 2186 | OK |
| Statistiques by truck and truck page | EXC 01: CA by truck | none | 0.00 | OK |
| Statistiques by truck and truck page | EXC 01: BL by truck | none | 0 | OK |
| Statistiques by truck and truck page | EXC 01: caisses on the truck page | none | 0 | OK |
| Statistiques by truck and truck page | HO 01: CA by truck | 819120.00 | 819120.00 | OK |
| Statistiques by truck and truck page | HO 01: BL by truck | 251 | 251 | OK |
| Statistiques by truck and truck page | HO 01: caisses on the truck page | 1893 | 1893 | OK |
| Statistiques by truck and truck page | HO 02: CA by truck | 228575.00 | 228575.00 | OK |
| Statistiques by truck and truck page | HO 02: BL by truck | 77 | 77 | OK |
| Statistiques by truck and truck page | HO 02: caisses on the truck page | 521 | 521 | OK |
| Statistiques by truck and truck page | HO 03: CA by truck | none | 0.00 | OK |
| Statistiques by truck and truck page | HO 03: BL by truck | none | 0 | OK |
| Statistiques by truck and truck page | HO 03: caisses on the truck page | none | 0 | OK |
| Statistiques by truck and truck page | SS 01: CA by truck | 1138481.00 | 1138481.00 | OK |
| Statistiques by truck and truck page | SS 01: BL by truck | 206 | 206 | OK |
| Statistiques by truck and truck page | SS 01: caisses on the truck page | 2368 | 2368 | OK |
| Statistiques by truck and truck page | DG 01: CA by truck | 340666.00 | 340666.00 | OK |
| Statistiques by truck and truck page | DG 01: BL by truck | 4 | 6 | KO-explained |
| Statistiques by truck and truck page | DG 01: caisses on the truck page | 751 | 751 | OK |
| Statistiques by truck and truck page | DG 02: CA by truck | none | 0.00 | OK |
| Statistiques by truck and truck page | DG 02: BL by truck | none | 0 | OK |
| Statistiques by truck and truck page | DG 02: caisses on the truck page | none | 0 | OK |
| Statistiques by truck and truck page | GROS 01: CA by truck | 5156606.57 | 5156608.60 | KO-explained |
| Statistiques by truck and truck page | GROS 01: BL by truck | none | 13 | KO-explained |
| Statistiques by truck and truck page | GROS 01: caisses on the truck page | 11580 | 11580 | OK |
| Member page (/stats/members) | D-M 01: caisses | 2031 | 2031 | OK |
| Member page (/stats/members) | D-M 01: CA | 1016810.00 | 1016810.00 | OK |
| Member page (/stats/members) | D-M 02: caisses | 2816 | 2816 | OK |
| Member page (/stats/members) | D-M 02: CA | 1393505.00 | 1393505.00 | OK |
| Member page (/stats/members) | D-M 03: caisses | 2783 | 2783 | OK |
| Member page (/stats/members) | D-M 03: CA | 1378996.00 | 1378996.00 | OK |
| Member page (/stats/members) | D-M 04: caisses | 2617 | 2617 | OK |
| Member page (/stats/members) | D-M 04: CA | 1199572.00 | 1199572.00 | OK |
| Member page (/stats/members) | D-M 05: caisses | 2186 | 2186 | OK |
| Member page (/stats/members) | D-M 05: CA | 1072624.00 | 1072624.00 | OK |
| Member page (/stats/members) | HO 01: caisses | 1893 | 1893 | OK |
| Member page (/stats/members) | HO 01: CA | 819120.00 | 819120.00 | OK |
| Member page (/stats/members) | HO 02: caisses | 521 | 521 | OK |
| Member page (/stats/members) | HO 02: CA | 228575.00 | 228575.00 | OK |
| Member page (/stats/members) | SS 01: caisses | 2368 | 2368 | OK |
| Member page (/stats/members) | SS 01: CA | 1138481.00 | 1138481.00 | OK |
| Member page (/stats/members) | DG 01: caisses | 751 | 751 | OK |
| Member page (/stats/members) | DG 01: CA | 340666.00 | 340666.00 | OK |
| Member page (/stats/members) | DG 02: caisses | none | 0 | OK |
| Member page (/stats/members) | DG 02: CA | none | 0.00 | OK |
| Member page (/stats/members) | GROS 01: caisses | 11580 | 11580 | OK |
| Member page (/stats/members) | GROS 01: CA | 5156606.57 | 5156608.60 | KO-explained |
| Vendeur D-M 01 (Debvora) | Caisses | 2031 | 2031 | OK |
| Vendeur D-M 01 (Debvora) | CA DA | 1016810.00 | 1016810.00 | OK |
| Vendeur D-M 01 (Debvora) | BL | 340 | 340 | OK |
| Vendeur D-M 01 (Debvora) | /me/objectives as of 31/10: visites | 1136 | 1136 | OK |
| Vendeur D-M 01 (Debvora) | /me/objectives as of 31/10: objectif | 1136 | 1136 | OK |
| History, January to September (Objectifs, company, canals) | 2019-01 Détail: factures | 998 | 998 | OK |
| History, January to September (Objectifs, company, canals) | 2019-01 Détail: caisses | 7279 | 7279 | OK |
| History, January to September (Objectifs, company, canals) | 2019-01 Détail: CA DA | 2704388.00 | 2781174.65 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-01 Horeca: factures | 332 | 332 | OK |
| History, January to September (Objectifs, company, canals) | 2019-01 Horeca: caisses | 3184 | 3184 | OK |
| History, January to September (Objectifs, company, canals) | 2019-01 Horeca: CA DA | 1186021.00 | 1223437.13 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-01 Self-service: factures | 67 | 67 | OK |
| History, January to September (Objectifs, company, canals) | 2019-01 Self-service: caisses | 818 | 818 | OK |
| History, January to September (Objectifs, company, canals) | 2019-01 Self-service: CA DA | 376218.00 | 386789.58 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-01 Demi-gros: factures | 2 | none | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-01 Demi-gros: caisses | 681 | none | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-01 Demi-gros: CA DA | 306279.00 | none | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-01 Gros: factures | 2 | 2 | OK |
| History, January to September (Objectifs, company, canals) | 2019-01 Gros: caisses | none | 4437 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-01 Gros: CA DA | 1975731.11 | 1975533.63 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-02 Détail: factures | 1958 | 1958 | OK |
| History, January to September (Objectifs, company, canals) | 2019-02 Détail: caisses | 14359 | 14359 | OK |
| History, January to September (Objectifs, company, canals) | 2019-02 Détail: CA DA | 5483139.00 | 5641657.87 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-02 Horeca: factures | 677 | 677 | OK |
| History, January to September (Objectifs, company, canals) | 2019-02 Horeca: caisses | 6271 | 6271 | OK |
| History, January to September (Objectifs, company, canals) | 2019-02 Horeca: CA DA | 2343278.00 | 2416902.22 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-02 Self-service: factures | 177 | 177 | OK |
| History, January to September (Objectifs, company, canals) | 2019-02 Self-service: caisses | 1949 | 1949 | OK |
| History, January to September (Objectifs, company, canals) | 2019-02 Self-service: CA DA | 881874.00 | 907922.60 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-02 Demi-gros: factures | 4 | none | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-02 Demi-gros: caisses | 1361 | none | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-02 Demi-gros: CA DA | 610559.00 | none | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-02 Gros: factures | 6 | 6 | OK |
| History, January to September (Objectifs, company, canals) | 2019-02 Gros: caisses | none | 16422 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-02 Gros: CA DA | 7312985.66 | 7312774.63 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-03 Détail: factures | 1266 | 1266 | OK |
| History, January to September (Objectifs, company, canals) | 2019-03 Détail: caisses | 10243 | 10243 | OK |
| History, January to September (Objectifs, company, canals) | 2019-03 Détail: CA DA | 4868096.00 | 4991355.83 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-03 Horeca: factures | 411 | 411 | OK |
| History, January to September (Objectifs, company, canals) | 2019-03 Horeca: caisses | 4126 | 4126 | OK |
| History, January to September (Objectifs, company, canals) | 2019-03 Horeca: CA DA | 1551555.00 | 1607314.63 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-03 Self-service: factures | 128 | 128 | OK |
| History, January to September (Objectifs, company, canals) | 2019-03 Self-service: caisses | 1720 | 1720 | OK |
| History, January to September (Objectifs, company, canals) | 2019-03 Self-service: CA DA | 809505.00 | 828469.37 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-03 Demi-gros: factures | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-03 Demi-gros: caisses | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-03 Demi-gros: CA DA | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-03 Gros: factures | 3 | 3 | OK |
| History, January to September (Objectifs, company, canals) | 2019-03 Gros: caisses | none | 8432 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-03 Gros: CA DA | 3755008.10 | 3754656.44 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-04 Détail: factures | 2062 | 2062 | OK |
| History, January to September (Objectifs, company, canals) | 2019-04 Détail: caisses | 17062 | 17062 | OK |
| History, January to September (Objectifs, company, canals) | 2019-04 Détail: CA DA | 8193158.00 | 8406434.56 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-04 Horeca: factures | 545 | 545 | OK |
| History, January to September (Objectifs, company, canals) | 2019-04 Horeca: caisses | 5338 | 5338 | OK |
| History, January to September (Objectifs, company, canals) | 2019-04 Horeca: CA DA | 2058432.00 | 2130914.60 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-04 Self-service: factures | 192 | 192 | OK |
| History, January to September (Objectifs, company, canals) | 2019-04 Self-service: caisses | 3064 | 3064 | OK |
| History, January to September (Objectifs, company, canals) | 2019-04 Self-service: CA DA | 1482398.00 | 1517004.06 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-04 Demi-gros: factures | 0 | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-04 Demi-gros: caisses | 7721 | none | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-04 Demi-gros: CA DA | 2235635.00 | none | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-04 Gros: factures | 7 | 7 | OK |
| History, January to September (Objectifs, company, canals) | 2019-04 Gros: caisses | none | 19578 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-04 Gros: CA DA | 8718131.49 | 8718178.00 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-05 Détail: factures | 1494 | 1494 | OK |
| History, January to September (Objectifs, company, canals) | 2019-05 Détail: caisses | 10195 | 10195 | OK |
| History, January to September (Objectifs, company, canals) | 2019-05 Détail: CA DA | 5790916.00 | 5938990.07 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-05 Horeca: factures | 251 | 251 | OK |
| History, January to September (Objectifs, company, canals) | 2019-05 Horeca: caisses | 1674 | 1674 | OK |
| History, January to September (Objectifs, company, canals) | 2019-05 Horeca: CA DA | 897721.00 | 920314.01 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-05 Self-service: factures | 118 | 118 | OK |
| History, January to September (Objectifs, company, canals) | 2019-05 Self-service: caisses | 1974 | 1974 | OK |
| History, January to September (Objectifs, company, canals) | 2019-05 Self-service: CA DA | 1103428.00 | 1130982.26 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-05 Demi-gros: factures | 0 | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-05 Demi-gros: caisses | 1039 | none | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-05 Demi-gros: CA DA | 529189.00 | none | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-05 Gros: factures | none | 5 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-05 Gros: caisses | none | 25051 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-05 Gros: CA DA | 11155339.00 | 11154993.12 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-06 Détail: factures | 1633 | 1633 | OK |
| History, January to September (Objectifs, company, canals) | 2019-06 Détail: caisses | 14351 | 14351 | OK |
| History, January to September (Objectifs, company, canals) | 2019-06 Détail: CA DA | 7021377.00 | 7248160.51 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-06 Horeca: factures | 562 | 562 | OK |
| History, January to September (Objectifs, company, canals) | 2019-06 Horeca: caisses | 5058 | 5058 | OK |
| History, January to September (Objectifs, company, canals) | 2019-06 Horeca: CA DA | 2197595.00 | 2275735.48 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-06 Self-service: factures | 161 | 161 | OK |
| History, January to September (Objectifs, company, canals) | 2019-06 Self-service: caisses | 2533 | 2533 | OK |
| History, January to September (Objectifs, company, canals) | 2019-06 Self-service: CA DA | 1222319.00 | 1259743.53 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-06 Demi-gros: factures | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-06 Demi-gros: caisses | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-06 Demi-gros: CA DA | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-06 Gros: factures | none | 5 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-06 Gros: caisses | none | 23894 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-06 Gros: CA DA | 10640077.00 | 10639876.90 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-07 Détail: factures | 2011 | 2011 | OK |
| History, January to September (Objectifs, company, canals) | 2019-07 Détail: caisses | 16309 | 16309 | OK |
| History, January to September (Objectifs, company, canals) | 2019-07 Détail: CA DA | 8603949.74 | 8630046.45 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-07 Horeca: factures | 666 | 666 | OK |
| History, January to September (Objectifs, company, canals) | 2019-07 Horeca: caisses | 5658 | 5658 | OK |
| History, January to September (Objectifs, company, canals) | 2019-07 Horeca: CA DA | 2625778.87 | 2625778.87 | OK |
| History, January to September (Objectifs, company, canals) | 2019-07 Self-service: factures | 202 | 202 | OK |
| History, January to September (Objectifs, company, canals) | 2019-07 Self-service: caisses | 3153 | 3153 | OK |
| History, January to September (Objectifs, company, canals) | 2019-07 Self-service: CA DA | 1652176.45 | 1652176.45 | OK |
| History, January to September (Objectifs, company, canals) | 2019-07 Demi-gros: factures | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-07 Demi-gros: caisses | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-07 Demi-gros: CA DA | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-07 Gros: factures | none | 5 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-07 Gros: caisses | none | 20287 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-07 Gros: CA DA | 9033755.43 | 9033697.72 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-08 Détail: factures | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-08 Détail: caisses | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-08 Détail: CA DA | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-08 Horeca: factures | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-08 Horeca: caisses | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-08 Horeca: CA DA | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-08 Self-service: factures | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-08 Self-service: caisses | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-08 Self-service: CA DA | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-08 Demi-gros: factures | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-08 Demi-gros: caisses | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-08 Demi-gros: CA DA | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-08 Gros: factures | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-08 Gros: caisses | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-08 Gros: CA DA | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-09 Détail: factures | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-09 Détail: caisses | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-09 Détail: CA DA | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-09 Horeca: factures | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-09 Horeca: caisses | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-09 Horeca: CA DA | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-09 Self-service: factures | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-09 Self-service: caisses | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-09 Self-service: CA DA | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-09 Demi-gros: factures | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-09 Demi-gros: caisses | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-09 Demi-gros: CA DA | none | none | OK |
| History, January to September (Objectifs, company, canals) | 2019-09 Gros: factures | 8 | 8 | OK |
| History, January to September (Objectifs, company, canals) | 2019-09 Gros: caisses | none | 21887 | KO-explained |
| History, January to September (Objectifs, company, canals) | 2019-09 Gros: CA DA | 9746402.85 | 9746415.21 | KO-explained |

Classements: not on main (no endpoint and no page), nothing to compare.

On a phone, `/me/objectives` shows the current month (2026-12 on the day of this run), by design: October is reachable only with the fake clock.

## Routing secteurs to communes

| Label in the file | Sector | Commune | Wilaya | Confidence | Trucks |
|---|---|---|---|---|---|
| Sonitex | Sonitex | M'Sila (2801) | 28 | guessed | D-M 01, EXC 01, HO 01 |
| 1000 Logts | 1000 Logts | M'Sila (2801) | 28 | guessed | D-M 01, EXC 01 |
| 700 logts | 700 Logts | M'Sila (2801) | 28 | guessed | D-M 01, EXC 01 |
| Ichbilia | Ichbilia | M'Sila (2801) | 28 | guessed | D-M 01, EXC 01 |
| O. MADANI | O. Madani | Ouled Madhi (2810) | 28 | guessed | D-M 01, EXC 01 |
| BBA | BBA | Bordj Bou Arréridj (3401) | 34 | sure | D-M 01, EXC 01 |
| Sidi Sliman | Sidi Sliman | M'Sila (2801) | 28 | guessed | D-M 02 |
| Lhamel | El Hamel | El Hamel (2827) | 68 | guessed | D-M 02 |
| Ben daghmous | Ben daghmous | M'Sila (2801) | 28 | guessed | D-M 02 |
| RN boussaada | RN Boussaada | Bou Saada (2820) | 68 | guessed | D-M 02, HO 02 |
| Ain Lmelh | Aïn El Meleh | Aïn El Meleh (2841) | 68 | sure | D-M 02 |
| M'sila | M'Sila | M'Sila (2801) | 28 | sure | D-M 02 |
| M'djadel | Medjedel | Medjedel (2842) | 68 | sure | D-M 03 |
| Salman | Slim | Slim (2843) | 68 | guessed | D-M 03 |
| Lawayez | Lawayez | M'Sila (2801) | 28 | guessed | D-M 03, HO 02 |
| Barhoum | Berhoum | Berhoum (2812) | 28 | sure | D-M 03, HO 02 |
| Sidi Amer | Sidi Ameur | Sidi Ameur (2822) | 68 | sure | D-M 03 |
| Magra | Magra | Magra (2811) | 28 | sure | D-M 03, HO 02 |
| Hammam dalaa | Hammam Dhalaa | Hammam Dhalaa (2803) | 28 | sure | D-M 04 |
| sidi aissa 1 | Sidi Aïssa | Sidi Aïssa (2816) | 28 | sure | D-M 04 |
| AIN LAHDJEL | Aïn El Hadjel | Aïn El Hadjel (2817) | 28 | sure | D-M 04 |
| Cite 608 logts | Cité 608 Logts | M'Sila (2801) | 28 | guessed | D-M 05 |
| Ain khadra | Aïn Khadra | Aïn Khadra (2813) | 28 | sure | D-M 05 |
| Ouanougha | Ouanougha | Ouanougha (2819) | 28 | sure | D-M 05 |
| M'cif | M'Cif | M'Cif (2808) | 68 | sure | D-M 05 |
| Bensrour | Ben Srour | Ben Srour (2824) | 68 | sure | D-M 05 |
| Boukhemissa | Boukhemissa | M'Sila (2801) | 28 | guessed | D-M 05 |
| Cite 1000 logts | 1000 Logts | M'Sila (2801) | 28 | guessed | HO 01, SS 01 |
| Cite dubai | Cité Dubaï | M'Sila (2801) | 28 | guessed | HO 01 |
| Targui | Targui | M'Sila (2801) | 28 | guessed | HO 01 |
| Laroukad | Laroukad | M'Sila (2801) | 28 | guessed | HO 01 |
| Chelal | Chellal | Chellal (2809) | 28 | sure | HO 02 |
| Boussaada détail | Boussaada | Bou Saada (2820) | 68 | sure | HO 02 |
| Cite 5 juillet | Cité 5 Juillet | M'Sila (2801) | 28 | guessed | SS 01 |
| Boussaada | Boussaada | Bou Saada (2820) | 68 | sure | SS 01 |
| Sidi aissa | Sidi Aïssa | Sidi Aïssa (2816) | 28 | sure | SS 01 |
| cite 700 logts | 700 Logts | M'Sila (2801) | 28 | guessed | SS 01 |
| Belaiba | Belaïba | Belaïba (2815) | 28 | sure | SS 01 |

Gros and demi-gros clients have no secteur in the file: commune M'Sila (guessed).

## Price list per canal

Each route-day and family: sum of caisses x list price against the CA of the file. "Off" is the number of route-day x family figures a list does not reproduce.

| Route | Lists with 0 off | Figures | Off per list |
|---|---|---|---|
| D-M 01 | DETAIL | 71 | DETAIL 0, SELF 47, DEMI_GROS 71, GROS 71 |
| D-M 02 | DETAIL | 75 | DETAIL 0, SELF 53, DEMI_GROS 75, GROS 75 |
| D-M 03 | DETAIL | 86 | DETAIL 0, SELF 52, DEMI_GROS 86, GROS 86 |
| D-M 04 | DETAIL | 78 | DETAIL 0, SELF 52, DEMI_GROS 78, GROS 78 |
| D-M 05 | DETAIL | 78 | DETAIL 0, SELF 52, DEMI_GROS 78, GROS 78 |
| HO 01 | DETAIL | 71 | DETAIL 0, SELF 45, DEMI_GROS 71, GROS 71 |
| HO 02 | DETAIL | 22 | DETAIL 0, SELF 14, DEMI_GROS 22, GROS 22 |
| SS 01 | SELF | 61 | DETAIL 44, SELF 0, DEMI_GROS 61, GROS 61 |
| DG 01 | DEMI_GROS | 9 | DETAIL 9, SELF 9, DEMI_GROS 0, GROS 9 |
| GROS 01 | GROS | 8 | DETAIL 8, SELF 8, DEMI_GROS 8, GROS 0 |

Horeca has no list of its own: only Détail reproduces its CA. Exclusif had no sale and uses Détail. Levels: 1 Super-gros, 2 Demi-gros, 3 Détail, 4 Self-service.

## Cells with errors, gaps or swaps in the file

EMPTY is listed only where a figure is expected. SWAPPED rows had volume and factures in each other's column and are read the right way round.

| Sheet | Kind | Cells | List |
|---|---|---|---|
| Consolidé wilaya | #DIV/0! | 169 | BB7 BB8 BB9 BB10 BB11 AK12 AP12 AT12 AX12 BB12 BF12 AK13 BB13 BB14 BB15 AK16 AP16 AT16 AX16 BB16 BF16 AK17 BB17 AL18 AX18 BB18 AL19 AX19 BB19 AT20 BB20 AP21 AT21 AX21 BB21 BF21 AT22 BB22 AT23 BB23 BB24 AJ184:AN184 AJ185:AN185 AJ187:AK187 AR358 AR359 AR360 AR361 AR362 AR363 AL376 AL377 AL378 AL379 AL380 AL381 AK421 AO421 AK422 AO422 AK423 AO423 AK424 AO424 AK425 AO425 AJ461:AR461 AJ464:AN464 AJ467:AM467 BA519:BC519 BA520:BC520 AR615:AT615 AR616:AT616 AJ681 AJ682 AJ683 AJ684 AJ685 AJ686 AK807 AP807 AV807 AP808 AP809 AP810 AP811 AP812 AP813 AP814 AK815 AP815 AV815 AP816 AP817 AK818 AP818 AV818:AX818 AK819 AP819 AV819:AX819 AH868:AV868 AH869:AV869 AK892 AK903 AK904 |
| Consolidé wilaya | ERROR | 1 | FI23 |
| Consolidé wilaya | #REF! | 20 | AJ174:AN174 BP193:CD193 |
| Performances | #DIV/0! | 180 | W51:AK51 W56:AK56 W57:AK57 O201:S201 L202:S202 L203:S203 L204:S204 L205:S205 L206:S206 L207:S207 O318:S318 L319:S319 L320:S320 L321:S321 L322:S322 L323:S323 L324:S324 O397 O405 O408 O409 O436 O437 O438 O439 K440 O440 O441 K442 O442 K443 O443 K444 O444 O445 O446 K447 O447 O448 O475 K479 K481 K482 K483 O486 O487 |
| Ventes | #REF! | 3 | D215 D216 D252 |
| D-M 01 | #DIV/0! | 15 | AO91 AJ356:AR356 AJ414:AN414 |
| D-M 02 | #DIV/0! | 15 | AO91 AJ356:AR356 AJ414:AN414 |
| D-M 03 | #DIV/0! | 15 | AO91 AJ356:AR356 AJ414:AN414 |
| D-M 04 | #DIV/0! | 15 | AO91 AJ356:AR356 AJ414:AN414 |
| D-M 05 | #DIV/0! | 15 | AO91 AJ356:AR356 AJ414:AN414 |
| Exclusif O'ju | #DIV/0! | 241 | AL15 AL16 AL17 AL18 AL19 AL20 AL21 AK56:AZ56 AK57:AZ57 AK58:AZ58 AK59:AZ59 AK60:AZ60 AK61:AZ61 AL91:AP91 AS91 AL92:AS92 AL94:AS94 AU94 AL95:AS95 AU95 AL96:AS96 AU96 AL97:AS97 AU97 AL98:AS98 AU98 AL99:AS99 AU99 AL102 AL104:AP104 AL105:AP105 AL121 AL122 AL123 AL124 AL125 AL126 AL127 AK223:AR223 AJ262:AS262 AJ328:AM328 AJ356:AR356 AJ414:AN414 AI547:AX547 |
| H-1 | #DIV/0! | 15 | AO91 AJ356:AR356 AJ414:AN414 |
| H-2 | #DIV/0! | 15 | AO91 AJ356:AR356 AJ414:AN414 |
| H-3 | #DIV/0! | 241 | AL15 AL16 AL17 AL18 AL19 AL20 AL21 AK56:AZ56 AK57:AZ57 AK58:AZ58 AK59:AZ59 AK60:AZ60 AK61:AZ61 AL91:AP91 AS91 AL92:AS92 AL94:AS94 AU94 AL95:AS95 AU95 AL96:AS96 AU96 AL97:AS97 AU97 AL98:AS98 AU98 AL99:AS99 AU99 AL102 AL104:AP104 AL105:AP105 AL121 AL122 AL123 AL124 AL125 AL126 AL127 AK223:AR223 AJ262:AS262 AJ328:AM328 AJ356:AR356 AJ414:AN414 AI547:AX547 |
| S-S | #DIV/0! | 16 | AN91:AO91 AJ356:AR356 AJ414:AN414 |
| DG-1 | #DIV/0! | 22 | AM91 AO91 AL121 AL122 AL123 AL124 AL125 AL126 AJ225:AR225 AJ233:AN233 |
| DG-2 | #DIV/0! | 56 | AL91:AP91 AS91 AL92:AS92 AL121 AL122 AL123 AL124 AL125 AL126 AK178:AR178 AJ217:AS217 AJ221:AM221 AJ225:AR225 AJ233:AN233 |
| Gros | #DIV/0! | 16 | AM91 AO91 AJ180:AR180 AJ188:AN188 |
| Atte | #DIV/0! | 11 | D4 D5 D6 D7 D8 D9 D10 D11 D12 D13 D14 |
| Performances | SWAPPED | 14 | AM36 AM38 AM39 AM40 AM41 AM42 AM43 AM44 AM47 AM51 AM53 AM54 AM56 AM57 |
| Performances | EMPTY | 1 | AN51 |

## Prix: "retenu" per format (no model, kept here)

Retenu = canal price minus Super-gros price, DA per caisse.

| Format | Retenu prix détail | Retenu prix self-s | Retenu prix gros |
|---|---|---|---|
| SODA PET 2L | 28.16 | 23.16 | 8.16 |
| SODA PET 1L | 38.86 | 33.86 | 8.86 |
| SODA PET 33CL | 50.83 | 45.83 | 20.83 |
| SODA VERRE 1L | 110 | 110 | 30 |
| SODA VERRE 25CL | 181.8616 | 181.8616 | 81.8616 |
| CANETTE 33CL | 41.9328 | 35.9328 | 17.9328 |
| LIM ON 25CL | 276 |  |  |
| O'JU PET 2L | 840.95 |  |  |
| O'JU PET 1L | 495.71 |  |  |
| O'JU VERRE 25CL | 800 |  |  |
| O'JU VERRE 1L | 560 |  |  |
| ALMA PET 5L | 65 |  |  |
| ALMA PET 2L | 125 |  |  |
| ALMA PET 1,5L | 140 |  |  |
| ALMA PET 0,5L | 160 |  |  |
| SIROP VERRE 1L | 1500 |  |  |

## PA (plan d'action, no model)

```
Plan d'action du mois de janvier | Plan d'action du mois de | Octobre
canal | Constat | Objectif | Action | État d'avancement | Responsable / support | Date
Exclusif O'JU | Univers clients : 256 | *NBR des clients actifs O'JU : 170 --> 65% | 1- Une bouteille oufer par notre distributeur
*NBR des clients actifs O'JU : 147 --> 57,4% | *Activer 10 Clients inactif " route OUAOUA MADANI " | 2- Lancer l'operation de dégustation O'ju pour les clients inactifs
*Route Mercredi" OUAOUA Madani" : Actif : 22   / Inactif : 21 | *Activer 13 Clients inactif " route Ichbilia "
*Route Jeudi "Ichbilia" : Actif : 30   / Inactif : 13
Horeca | * Total horeca : MF 16 / VF 2394 DA | * Total horeca : MF 22 / VF 3000 DA | 1 - Horeca 01 --> augmenter la M/CA du 38 000 au 50 000 DA | * Total horeca : MF 19 / VF 2200 DA | 1- Vendeur | du 05/01/2018 au 31/01/2017
* HO-1 : MF 22 / VF 1749 DA | * HO-1 : MF 23 / VF 3000 DA | 2 - Horeca 02 --> Augmenter le CA de la route de Lundi (Ajouter deuxième route de Salman ) | * HO-1 : MF 22 / VF 2063 DA | 2- Aide vendeur
* HO-2 : MF 22 / VF 2254 DA | * HO-2 : MF 25 / VF 3000 DA | 3 - Horeca 02 --> Ajouter la route de SALMAN et remplacer avec la route de sidi aissa | * HO-2 : MF 23 / VF 2430 DA | 3- Superviseur
* HO-3 : MF 0 / VF 0 DA | * HO-3 : MF 18 / VF 3000 DA | 4- Horeca 03 --> Activer les cafétéria's de chef lieu ( éxercice en pièce jointe ) | * HO-3 : MF 12 / VF 2106 DA | 4- Distributeur
5- Lencer councours dans la gamme CANETTE pour augmenter la valeur en facture,
Self Service | * Nbr de client : 93 | * Nbr de client : 93 | 1- Actualiser le nombre du client | * Nbr de client : 93 | 1- Vendeur | du 05/01/2018 au 31/01/2017
* Client  actif : 80 % | * Client  actif : 100 % | 2- féltrer les clients actifs/inactifs a travers l'éxercice en attachement | * Client  actif : 85 | 2- Aide vendeur
* MF : 8 | * MF : 8 | 3- Visiter les clients inactifs par moi même avec le distr | * MF : 8 | 3- Superviseur
* VF : 5474 DA | * VF : 7500 DA | 4- Lencer councours dans la gamme CANETTE pour augmenter la valeur en facture, | * VF : 5717 DA | 4- Distributeur
Demi-gros | * Univers: 106 | * Univers: 106 | 1- Couverture 100 % ( assurer au minimum de deux visite par mois par client ) | * Univers: 101 | 1- Vendeur | du 05/01/2018 au 31/01/2017
* couverture: 80% | * couverture: 100 % | 2- Activer les clients de chef lieu avec le (100 frdx ) | * couverture: 62 % | 2- Aide vendeur
* Activation: 42 -> 38 % | * Activation: 56 -> 52% | 3- Lencer councours dans la gamme CANETTE pour augmenter la valeur en facture, | * Activation: 26 --> 26 % | 3- Superviseur
Gros | * Univers: 10 | * Univers: 10 | 1- Visité et invité les clients [nom], [nom],[nom], [nom] et [nom] au CDD | * Univers: 11 | 1- Superviseur | 13-15-16/01/2018
* Activation: 0 | * Activation: 4 | 2- injecté un crédit (500 000 DA pour activer [nom] ) | * Activation: 3 | 2- Distributeur
* Total CA : 0 | * Total CA : 3 000 000 DA | * Total CA : 3 464 422 DA | 3- RSM
```

## P-H (planning hebdomadaire, no model)

```
Semaine 1
Planning | Veuille concurrentielle
Jour | Programme | Lieu | Objectif | Statut
SAMEDI | Sortie gros | boussaada | visité le client [nom] pour l'activation
DIMANCHE
LUNDI
MARDI
Mercredi
Jeudi
Fait | Non Fait
Semaine 2
Planning | Veuille concurrentielle
Jour | Programme | Lieu | Objectif | Statut
SAMEDI
DIMANCHE
LUNDI
MARDI
Mercredi
Jeudi | Sortie d'accompagnement Self-service | M'sila | Lencer l'operation de codification
Coaching et former la FDV
Fait | Non Fait
Semaine 3
Planning | Veuille concurrentielle
Jour | Programme | Lieu | Objectif | Statut
SAMEDI
Coaching et former la FDV
DIMANCHE | Sortie gros | M'sila | RDV avec le nouveau client super gros [nom]
Visiter [nom] et [nom]
LUNDI | Sortie d'accompagnement horeca 01 | Cite dubai | Augmenter les performances
Coaching et former la FDV
MARDI | Sortie d'accompagnement horeca 01 | Targui | Augmenter les performances
Coaching et former la FDV
Mercredi | Sortie d'accompagnement horeca 01 | Laroukad | Augmenter les performances CA + de 55000
Coaching et former la FDV
Jeudi | Sortie gros | Boussaada | Visiter les clients super-gros [nom] , [nom], [nom] et [nom]
créer des commandes
Fait | Non Fait
Semaine 4
Planning | Veuille concurrentielle
Jour | Programme | Lieu | Objectifs | Statut
SAMEDI | Sortie gros | Ain lahdjel | Visiter les clients super-gros
créer des commandes
DIMANCHE | Sortie gros | Boussaada | Visiter les clients super-gros [nom] , [nom], [nom] et [nom]
créer des commandes
LUNDI | Sortie d'accompagnement self-service | Sidi aissa | Activer les clients inactifs ([nom], [nom], [nom] [nom], superette [nom] et superette [nom])
Coaching et former la FDV
MARDI | Sortie d'accompagnement horeca 01 | Laroukad | Augmenter les performances CA + de 60 000 et 22 facture
Coaching et former la FDV
Mercredi | Sortie d'accompagnement horeca 01 | Laroukad | Augmenter les performances CA + de 55 000 et 22 facture
Coaching et former la FDV
Jeudi | Sortie gros | BBA | Visiter les clients super-gros [nom] [nom] ET [nom]
créer des commandes
Fait | Non Fait
Semaine 5
Planning | Veuille concurrentielle
Jour | Programme | Lieu | Objectif | Statut
SAMEDI
DIMANCHE
LUNDI
MARDI
Mercredi
Jeudi
Fait | Non Fait
Sortie Terrain: Feedback écrit
Sortie d'Accompagnement: One to One Formalisé
```

## Not imported, and why

* History August: not in the file for any canal. September: only GROS is in it.
* Demi-gros history: unusable in the file (months with 0 factures, or 2 for 4 invoices).
* `Detail mixte 6`: no sales, #REF! cells.
* Q4 Y-1: an average of last year, not a month: not seeded.
* GROS per client: `Suivi Gros` covers 7 850 of the 11 580 caisses of `Ventes`. `Ventes` wins; the gap is spread over the 13 active clients.
* EXC 01 and HO 03: no vendeur in the file, so no user and no driver (EXC 01 has routes, no client).
* `Atte`, `Consolidé wilaya` and the per-route copy sheets: used for checks only.
* Visits of January to September: not seeded.
* Stock cards and ledger rows show the day of the run: their `createdAt` is set by the database. Documents, payments and statistics are dated 2019 (fake clock, local only).

## Decisions

* Two CITY posts inside the AREA M'Sila: "M'Sila ville" (D-M, Exclusif, Self-service) and "M'Sila sud / Gros" (Horeca, Demi-gros, Gros). A test choice.
* Every BL is paid cash in full: client balances stay 0.
* Cost price is not in the file: the opening CUMP is 85 % of the Super-gros price.
* Posts, truck drivers and seller zones start on 2019-01-01, so history shows per post.
* Communes use the official codes: Bou Saâda and its neighbours are wilaya 68, so by-commune statistics show them there while the file counts them in M'Sila.
* Price level positions: 1 Super-gros, 2 Demi-gros, 3 Détail, 4 Self-service (Horeca and Exclusif sell at Détail).
* The fake clock is a preload of the local API only; it is not in the app or the image.

## Note on the name search

The task's search for two words of the file still finds one official commune of Souk Ahras in the two `communes.data.json` files. It was there before and is not from the workbook.

## Existing company run (local)

Written by hand: `db:seed:svp:checks` rewrites this file and drops this section.

The demo-volume company was built in the local database (400 products, 150 clients, 1 795 sales, plan "Pro", 5 users).

* **demo-volume: stopped, nothing written.** `db:seed:svp` answered: `plan "Pro" allows 5 users: 1 exist and SVP needs 14 more`. No SVP product was in the database afterwards.
* **demo-volume: the full run was not done.** Raising the plan needs the owner; the plan was not changed. The owner raises it himself before the staging run.

The existing company mode was run in full on another company instead: the standard demo company with its demo activity, in a throwaway local database (dropped afterwards). Its plan is free, so no plan was changed.

| Step | Result |
|---|---|
| Before its first cash account | refused: no cash account yet |
| `db:seed:svp` | 4 530 created; settings: price levels shown 3 to 4, 1 level added |
| `db:seed:svp` again | 0 created, no setting changed |
| `db:seed:svp:activity` | 27 062 created, 1 202 s |
| `db:seed:svp:activity` again | 0 created, 27 062 existing |
| `db:seed:svp:checks` | 493 figures: 364 OK, 125 KO-explained, 4 KO-app-bug, 0 unexplained (as the SVP test tenant) |
| `reconcile` | no difference |

The company's own figures, the same before and after each step:

| Figure | Value |
|---|---|
| Products, clients, BL, users | 1, 3, 1, 4 |
| Sales total TTC | 10 948 |
| Client ledger | 3 rows, 157 448 |
| Stock movements | 2 rows, sum 0 |
| Cash balances | 38 500 |

Not run on a real database: switching modules on and adding a calendar version (this company had every module and a Friday off), covered by `scripts/existing-settings.spec.ts`.

What differs from the new test tenant:

* SVP has its own dépôt (`SVP Dépôt`) and caisse (`SVP Caisse`). Its stock and its cash sales never touch the company's own, but the company's totals of stock value and cash now include them.
* Names start with `SVP`, logins end in `@svp.test.local`, employees are numbered `SVP-EMP-001`.
* MULTI_UNIT is not switched on: it would change what the company's own users see.
* The seed logs in as a web client, so it takes none of the plan's phone seats. The plan's phone limit still applies to real phones.
