# Test 37: rule checklist

Sources: `docs/prompts/phase-37-distribution-statistics.md` (spec), `docs/domain.md` section "Statistiques distribution" and the 40e, 40f, 41a, 41b, 41c sections (domain), `docs/prompts/phase-42-menu-sections-rankings.md`, `packages/shared/src/distribution-stats.ts` (shared), `apps/api/src/distribution-stats/registry.ts` (SQL). Where spec and domain differ, the line says so; the domain is the later text.

Ids: **D** definitions table, **R** spec rules, **F** 40e / 40f, **P** 41, **K** 42.

## Rounding and units (apply to every D line)

| Unit | Wire format | Printed |
|---|---|---|
| DA | string, 2 decimals | `1 234 567,89 DA` |
| COUNT | whole number | integer |
| TONNE | tonnes with 6 decimals (the gram) | `12,350 t` |
| QTY | 3 decimals | |
| PERCENT | 1 decimal, half up, from the exact numerator and base | `87,5 %` |
| RATIO | 2 decimals | |

Cell shape: `{ measure, unit, value: string | null, estimated: boolean }`. A ratio with a base of 0 or less is null. Period: Africa/Algiers days, both ends included.

"Counted sale" = `countedSale()` (`apps/api/src/reports/reports-sql.ts`): validated BL and direct facture, not cancelled, never a facture that groups BLs.

## D: definitions

| Id | Measure (key) | Exact definition | Source table.column (date column) | Unit | Null / edge rule |
|---|---|---|---|---|---|
| D1 | CA TTC (`caTtc`) | Σ totalTtc of counted sales of the period minus Σ avoirs **made in the period** on sales that still count. A cancelled sale leaves with its avoirs. | `sales.totalTtc` (`validatedAt`); `sale_returns.totalTtc` (`createdAt`) | DA | 0.00 when nothing; can be negative |
| D2 | Nb BL (`nbBl`) | Number of counted sales. Avoirs do not lower it. | `sales` (`validatedAt`) | COUNT | distinct: on brand / family / product a BL counts once in each |
| D3 | Drop size (`dropSize`) | D1 / D2 | derived | DA | null with 0 BL |
| D4 | SKU / BL (`skuPerBl`) | (lines minus lines repeating a product of the same BL) / D2 | `sale_lines` | RATIO | null with 0 BL |
| D5 | Poids vendu (`weightT`) | Σ line weight minus weight of the period's avoirs, / 1000. Frozen `weightKg`, else qtyBase x current product weight and `estimated: true`. | `sale_lines.weightKg`, `sale_return_lines.weightKg`, `products.weightKg` | TONNE | a line with neither is counted in `weightUnknownLines` (sale lines only), never silently 0 |
| D6 | Clients actifs (`activeClients`) | Distinct clients with 1 or more BL in the period | `sales.clientId` | COUNT | distinct: adds up only on client-side dimensions |
| D7 | Versements (`versements`) | Σ amount of VALID versements received in the period (cancelled and bounced excluded) | `payments.amount`, `status` (`receivedAt`) | DA | 0.00 |
| D8 | Recouvrement (`recouvrement`) | D7 / D1 | derived | PERCENT | may exceed 100 % (old debt), tooltip says so; null when D1 <= 0 |
| D9 | Bons de commande (`bcCount`, `bcTtc`) and J-1 | Orders confirmed in the period, status CONFIRMED or DELIVERED. J-1 = the day before the period's **end**. | `orders.totalTtc`, `status` (`confirmedAt`) | COUNT, DA | cancelled orders excluded |
| D10 | Taux de livraison (`deliveryRate`; `openOrders`) | Σ delivered / Σ ordered (base units) on lines of orders confirmed in the period that are DELIVERED or CANCELLED; each line capped at ordered; cancelled delivers 0 | `order_lines.qtyBase`, `qty`, `qtyDelivered`, `factorToBase` (`orders.confirmedAt`) | PERCENT | never above 100; open orders (CONFIRMED) shown apart; null with nothing ordered |
| D11 | Valeur de chargement (`loadValueCost`, `loadValueTtc`) | Σ validated LOAD transfers to the truck: at CUMP of validation, and TTC at price level 1 (base unit price, else default sale unit / factor; no level 1 price counts 0) | `stock_transfers` (`validatedAt`), `stock_movements.unitCost`, `product_prices` | DA | cost null without `REPORTS_FINANCE`; basis written in the column header |
| D12 | Taux de remplissage (`fillRate`) | Poids chargé / capacity, one capacity per load, over loads of trucks with a capacity | `stock_transfer_lines.weightKg`, `warehouses.capacityKg` | PERCENT | null without capacity |
| D13 | Avaries (`damagedQty`, `damagedTtc`) | Σ validated avoirs with disposition DAMAGED on counted sales of the truck | `sale_returns.disposition`, `totalTtc`, `sale_return_lines.qtyBase` (`createdAt`) | QTY, DA | 0 |
| D14 | Écart de caisse (`cashEcart`) | Σ écart of the truck's CLOSED sessions dated in the period; an ADJUST with a new count **replaces** that session's écart (latest wins). Spec text "plus their ADJUST rows" is superseded. | `seller_sessions.ecart`, `adjustsSessionId`, `date` | DA | signed; 0 |
| D15 | Visites planifiées (`visitsPlanned`) | Each day up to today x each active route of that weekday: clients of the route of that day (with date changes); client once per truck and day. Seller routes (no truck) once per seller, day, client, in "Sans camion". | `plannedStopsSql` (routes, stops, day changes) | COUNT | before the first vehicle route: "planification inconnue" (`planningKnownFrom`); routes / stops count from `createdAt`; archived client not planned |
| D16 | Visites effectuées / avec succès (`visitsDone`, `visitsSuccess`) | Distinct (truck, client, day) with a non corrected visit; success = SALE or ORDER. (Spec says (client, day).) | `visits.outcome`, `vehicleId`, `correctsVisitId` (`startedAt`) | COUNT | |
| D17 | Taux (`visitRate`, `successPlannedRate`, `successRate`) | planned visited / planned; planned with success / planned; success / done. Off-route visits count only in done. | derived (`plannedVisited`, `plannedSuccess`) | PERCENT | null when base 0; first two never above 100 |
| D18 | Causes de non-achat (`visitsNoSale` by reason) | NO_SALE visits, not corrected, by `reason`. Counted per visit, not per (truck, client, day). | `visits.reason` | COUNT | |
| D19 | Réalisation vs objectif | Figure of the **month** / the truck's target of that month for CA_TTC, POIDS_KG (kg), NB_BL, CLIENTS_ACTIFS | `vehicle_targets.targetValue` | PERCENT | null without a positive target |
| D20 | Véhicules actifs (`activeVehicles`, domain) | Trucks with 1 or more BL in the period | `sales.warehouseId` of VEHICLE | COUNT | |

## R: spec rules

### Figures, engine, attribution
- **R1** Statistics write nothing: row counts and checksums of every business table are unchanged after calling every GET and the export. Only `PUT /vehicle-targets`, `copy-previous` and segment routes write.
- **R2** API computes, web draws: every sum, rate, average arrives as a string; the web never adds or divides money or weights.
- **R3** The same figure with the same filters is equal in every view (overview, by-vehicle, by-dimension, timeline, visits, dispersion, vehicle-day, export, my-vehicle, KPI, objectives, homes, truck months).
- **R4** For every measure x dimension: Σ rows (incl. "Sans véhicule" / "Non renseigné" / "Autres") = total (sum measures); distinct counts >= total outside their own subject; ratios are recomputed, never summed.
- **R5** Rows in by-dimension: top 50 + "Autres"; others' ratios recomputed, distinct counts null.
- **R6** CA by product / brand / family adds up to CA to the centime (document rounding goes to the last line's product).
- **R7** Truck of a sale, its avoirs and avaries = `Sale.warehouseId` when VEHICLE.
- **R8** Truck of a visit = `Visit.vehicleId`.
- **R9** Order taken = `Order.vehicleId`; order to deliver / delivery = `deliveryVehicleId`.
- **R10** Versement = its own truck, else the truck `collectedBy` drove at `createdAt`, else none.
- **R11** Everything without a truck is in "Sans véhicule / dépôt", never dropped.
- **R12** Driver change mid period: the truck keeps its full figures and lists both drivers.
- **R13** A dépôt = the business unit: its rows and its trucks'; a row without dépôt belongs to the main dépôt.
- **R14** Frozen weight set at validation on `sale_lines`, `sale_return_lines`, `stock_transfer_lines` (qtyBase x product weight, 3 decimals; null without weight). A later product weight change moves no past figure. A facture made from BLs and an avoir take the share of the line.
- **R15** Old lines are never backfilled; they read the current weight and carry `estimated`.
- **R16** Client place filters / dimensions read the client's codes today; missing = "Non renseigné".

### Filters, time, API
- **R17** One filter schema for all `/stats/distribution` reads: from, to, compare, groupBy and multi-selects (dépôts, trucks, types, activities, truck wilayas, client wilayas / dairas / communes, brands, families incl. sub-families, products, segments, sectors, clients; plus 40e / 41b keys).
- **R18** A filter no figure of a view can follow: 400 `STATS_FILTER_NOT_APPLICABLE`, never ignored.
- **R19** A figure that cannot follow a filter the view accepts is null and listed in `notApplicable`, never unfiltered.
- **R20** `from > to` and more than 366 days are 400. Max 100 values per filter; duplicates removed; bad ids, unknown dimension / measure are 400, never 500.
- **R21** `compare=previous`: same number of days just before; whole months compare with whole months. `lastYear`: same dates a year earlier, 29 Feb becomes 28, a whole February stays whole.
- **R22** `groupBy` day / week (starts Sunday) / month on Algiers days; first and last buckets clipped; empty buckets listed.
- **R23** A sale at 23:30 and one at 00:30 Algiers fall on their Algiers days, months included.
- **R24** Overview: tiles CA, Nb BL, drop size, SKU/BL, poids, clients actifs, versements, recouvrement, BC, BC J-1, taux de livraison, véhicules actifs, each with comparison value and trend (null change when previous <= 0); sparkline for sum measures only.
- **R25** by-vehicle: one row per truck (+ "Sans véhicule"): code, type, wilaya, dépôt, driver(s), every figure, target and %.
- **R26** timeline: series per bucket; split by up to 8 trucks or one dimension (more than 8 picked trucks: 400).
- **R27** visits: planned / done / success, ratios, reasons, by truck and total.
- **R28** vehicle-day: chargement, ventes, retours / avaries, déchargement, versements, cash attendu / remis / écart, visites, poids; each line links to its document.
- **R29** dispersion: truck x day matrix of CA and BL count.
- **R30** export.xlsx per view: same rows as the view, one sheet, French headers, numbers as numbers; needs `EXPORT_DATA`.
- **R31** `Cache-Control: private, max-age=60` on stats; targets / segments writes not cached. (Domain 40f: `/stats/home` is `private, no-store`.)
- **R32** Each endpoint under 600 ms for 1 year, 40 trucks, 200 000 BL.
- **R33** Drill-down: every row and tile carries the list behind it; that list shows the same total under the same scope (sales on validation day, net of avoirs).
- **R34** Lost clients: bought in the comparison period and not in this one, with active / previous counts and a link.

### Scope, permissions, feature
- **R35** Owner and `VIEW_ALL_WAREHOUSES` see everything.
- **R36** `VIEW_STATS` or `OPERATE` on a dépôt: that dépôt and its trucks only, totals included (everything without MULTI_UNIT).
- **R37** Supervisor: his team's trucks (superseded for posts by P8).
- **R38** SELLER / PREVENDEUR / LIVREUR: 403 on every statistics screen; only `my-vehicle` of the truck driven today (CA, BL, versements, visits done / planned, month vs target); no other truck, no names.
- **R39** A truck outside the scope never appears, not even inside a total, a filter option, an export or a link.
- **R40** Without `REPORTS_FINANCE` every cost / margin / CUMP value is null in API and xlsx; TTC load value stays, basis labelled.
- **R41** Read needs `REPORTS_VIEW`; targets and segments edit need `SETTINGS_EDIT`.
- **R42** `DISTRIBUTION_STATS` is in Distribution and Entreprise editions; without it (Essentiel or super-admin revoke) every route answers `FEATURE_NOT_IN_PLAN`, and the menu entry is hidden.
- **R43** Tenant isolation on every route and every filter id: never another tenant's row, name or amount, not even in a sum.

### Targets and segments
- **R44** `VehicleTarget`: metrics CA_TTC, POIDS_KG, NB_BL, CLIENTS_ACTIFS; positive, `Decimal(16,3)`; unique (tenant, truck, month, metric); PUT upserts, null deletes; audit on create / change; only live trucks.
- **R45** `copy-previous` copies last month into empty cells only; second run copies 0; audited.
- **R46** Vehicle targets are never read by the incentives engine.
- **R47** Segments: create / rename / archive; code unique among live ones; archived is never deleted, kept on clients, not assignable to new ones; audited.
- **R48** Client form and Excel import ("Type" column): known values mapped by code or name; unknown listed in the preview, created only on explicit confirm.
- **R49** `ClientType` is unchanged.

### Web
- **R50** "Statistiques" nav entry with the feature, plus a link from the dashboard and the vue d'ensemble.
- **R51** Ten views (global, vehicles, zones, products, clients, visits, orders, dispersion, targets, day): `Select` on phone, tabs on md+.
- **R52** Sticky filter bar: period chips (today, yesterday, 7 d, this month, last month, custom), compare, "Filtres (N)" sheet; filters in the URL (reload and share).
- **R53** Every chart: title, definition popover, "Tableau" toggle with the same numbers, xlsx export, tap bar / slice opens the drill-down.
- **R54** Empty states and "poids estimé / inconnu" states are explicit.
- **R55** 360 px `ar`: no sideways scroll, nothing on hover only; sheets trap focus, Escape closes.
- **R56** Arabic: time axis right to left, numbers LTR, truck codes and amounts keep their order.
- **R57** Motion: growth once on first load (<= 400 ms), short fade on filter change, skeletons; none under `prefers-reduced-motion`.
- **R58** Strings in ar, fr, en with identical keys; no raw key.
- **R59** Amounts `1 234 567,89 DA`, weights `12,350 t`, rates `87,5 %`.
- **R60** Charts load only on `/statistiques` (dynamic import, no SSR); dashboard bundle does not grow.
- **R61** Chart colours from the shadcn variables (light and dark); colour is never the only clue.
- **R62** Lighthouse mobile performance >= 80 on `/statistiques`.
- **R63** "Mon véhicule" card on the SELLER / LIVREUR dashboard.
- **R64** Target editor on the Objectifs view only for `SETTINGS_EDIT`.

## F: 40e / 40f figures on the same engine
- **F1** `caisses` = Σ frozen `sale_lines.caisses` (free units included) minus avoirs; old line falls back to current caisse unit with `estimated`; no unit: `caisseUnknownLines`.
- **F2** CA TTC, Nb BL, clients actifs, visits, caisses are equal on `/stats/objectives`, `/stats/kpi/:measure`, `/stats/home`, `/stats/members/:id` and `/stats/distribution` for the same period and scope.
- **F3** KPI card: CA, caisses, Nb BL carry objectif, prévision, state; visits show done / planned; clients actifs show % of univers.
- **F4** State on exact decimals of prévision / objectif: AHEAD >= 105 %, ON_TRACK >= 95 %, LATE below; none without objectif, objectif 0, or prévision.
- **F5** Trend vs same days of last month (capped); percent null when last month is 0.
- **F6** Day and cumulative values to today; cumulative clients actifs = distinct since the 1st.
- **F7** Breakdowns add up to the total (except Nb BL by product / family, and clients actifs, which say so); visits by product: "not available".
- **F8** Company target: its own row (no user, team, truck, post), OWNER / MANAGER only, never replaced by the sum; without it the company objectif is the sum of the top rows.
- **F9** `NB_BL` target: whole number, total only; realisation = D2.
- **F10** Drill-down is null when the list would not show the same documents.
- **F11** Frozen team on sale and visit; old rows read today's hierarchy and are `estimated`.
- **F12** Days rule: worked days, elapsed (before today), left (today included); atterrissage = max(R + R / elapsed x left, done so far).
- **F13** Scope = `objectivesSubject`: member reads himself, lead his tree, office all, others FORBIDDEN.
- **F14** `/stats/home` is for SUPERVISOR / AREA_MANAGER, `no-store`; no client id or name in map data.

## P: 41 posts, targets, tops
- **P1** `supervisorPost` / `areaPost` group by the zone frozen on sale / visit; null is "Sans poste"; rows add up.
- **P2** Post row: label (3 languages), holder now, holders over the period; truck row: code, driver now, drivers.
- **P3** Target carrier: seller on the truck he drives, pré-vendeur on linked truck else driven, lead's team on the post; precedence carrier first, else person (`lineTarget`).
- **P4** Truck / post achievement counts the truck's / post's sales whoever drove or held it.
- **P5** Lead writes a truck / post target only when everyone on it is in his team.
- **P6** Copy and "transfer" are idempotent, never overwrite, audited; approved month refused.
- **P7** Truck or post targets never change a bonus.
- **P8** Lead reach = rows of the posts held now; rows with no post of his kind stay through his team's trucks and dépôts. Old holder reads none of the post, new holder all.
- **P9** `wilayaCodes` (1 to 69, else 400; empty = none): truck wilaya or most specific frozen post; AND with other filters; never widens scope.
- **P10** Dashboard tops: no `top.clients` for supervisor / chef de zone; top trucks and posts (5, by % then CA then label), CA equal to `/statistiques` for that truck and month.
- **P11** Truck 12 months: CA, caisses, visits equal to the engine; % on `sales_targets.vehicleId` (CA, else caisses); `vehicle_targets` not read; truck outside reach 404.
- **P12** Two target stores exist: `vehicle_targets` (37: `/statistiques` Objectifs, by-vehicle, my-vehicle) and `sales_targets.vehicleId` (41a: grid, KPI, homes, tops, truck page). Check what the user sees for one truck and month in both places (domain 41c says the old ones are not read there).

## K: phase 42 rankings (`/statistiques/classements`)
**Not built on this branch** (main 384a345): no web route, no API route, no nav item; only the prompt exists. These lines cannot be tested.
- **K1** Rankings equal `/statistiques` for the same filters (same engine).
- **K2** A lead ranks only inside his group.
- **K3** Top clients only for OWNER / MANAGER, absent from the API for others.
- **K4** Nav: `DISTRIBUTION_STATS`, planners + storekeeper, `REPORTS_VIEW`.
- **K5** Rank, value, bar, change vs previous; ties by label; 10 rows then "Voir tout" (cursor).
- **K6** Tenant isolation.
