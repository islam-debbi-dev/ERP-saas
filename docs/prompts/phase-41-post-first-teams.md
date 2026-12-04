Read AGENTS.md, docs/ui.md, docs/domain.md (Sales force, Tournées, Objectifs & primes, Statistiques distribution) and docs/architecture.md before doing anything. Use the `/graphify` graph first to find the files a step touches, then open only those. Then read the phase 36, 37 and 40 prompts in `docs/prompts/` and their merged code: `apps/api/prisma/schema.prisma` (`FieldZone`, `SellerZoneAssignment`, `VehicleAssignment`, `Warehouse` vehicle fields, `Sale` / `Visit` `supervisorId` / `areaManagerId` / `teamFrozenAt`, `SalesTarget`), `apps/api/src/sales-force/team-of.ts`, `apps/api/src/distribution-stats/` (`registry.ts`, `kpi-stats.service.ts`, `stats-labels.ts`, `zone-map.ts`), `apps/api/src/incentives/` (targets), the web `/statistiques`, `/objectifs`, `/zones`, `/stock/vehicules`, `/tableau-de-bord` (`components/dashboard/top-lists.tsx`) and the Flutter homes of phase 40g.

## Task: Phase 41 — Le poste avant la personne (superviseur de M'Sila, camion VAN-MIX-MSILA)

Branch: one branch per sub-phase, `phase-41a-posts`, `phase-41b-post-stats`, `phase-41c-post-screens`. Each sub-phase is one PR that builds, passes `pnpm lint && pnpm typecheck && pnpm test`, and can be merged alone. Production is Vercel + Neon: no VPS, no timers, no cron, no background jobs. **A sub-phase with a migration: run `pnpm --filter @erp/api db:deploy` on Neon BEFORE merging its PR** (write it at the top of the PR and of the summary).

### Why
The owner (2026-12-04): a responsable does not follow names, he follows **places and trucks**. Employees change every few months; "Superviseur M'Sila" and the truck "VAN-MIX-MSILA" stay. Today the statistics, objectives, rankings and homes are keyed on the **person** (`Sale.supervisorId`, `SalesTarget.userId`, `teamManagerId`, the `member` / `supervisor` / `areaManager` dimensions). When a superviseur leaves, his history leaves with his name, and the new one starts at zero. This phase makes the **post** (poste) the main key and the label everywhere, with the current person's name small under it.

### What exists (do not rebuild)
- **Zones** (40b): `FieldZone` AREA (chef de zone) / CITY (superviseur), wilaya + communes, `responsibleUserId` (mutable, no history).
- **Trucks** (36): `Warehouse` type VEHICLE with the company's `code` (e.g. `VAN-28 MXT 01`), `wilayaCode`, `VehicleType`, and `VehicleAssignment` append-only history (who drove it from when). Sales, visits and orders already freeze `vehicleId`. Stats already have `vehicle`, `vehicleType`, `vehicleWilaya` dimensions and `VehicleTarget`.
- **Team freeze** (40f): `Sale` / `Visit` store `supervisorId` / `areaManagerId` / `teamFrozenAt` from `team-of.ts` (seller → `managerId` → chef de zone).
- **Wilaya filter**: `components/statistics/location-filters.tsx` (client wilaya / daïra / commune) on `/statistiques` only.

### Owner's decisions (2026-12-04, do not reopen)
1. The **post is the main label**: "Superviseur · M'Sila", "Chef de zone · Hodna", "VAN-MIX-MSILA". The person's name is shown **small, under it** ("Ahmed B. depuis le 3 mars"). No screen for a responsable leads with a person's name.
2. A **seller is followed by his truck** (the track): the truck code is the big label, the driver is small under it. A pré-vendeur without a truck is followed by his **linked truck** (`User.linkedVehicleId`, 40d).
3. Statistics **follow the post over time**: changing the person never resets or splits the figures of the post. The person-based views stay available as a secondary "Par personne" choice (for primes and HR).
4. A **wilaya filter on every page a responsable reads** (list below), remembered per user.
5. A responsable sees **his group's** statistics. Top **clients** are not shown on a responsable's home or stats landing (still reachable in the Clients view for the owner/manager).

### 41a — Posts and their history (migration)
- A **post = a `FieldZone`** (CITY → superviseur post, AREA → chef de zone post) and a **truck = a vehicle**. Do not add a parallel "Post" table: the zone is already the place.
- New append-only table `zone_responsible_assignments` (`id`, `tenantId`, `zoneId`, `userId?`, `fromAt`, `setBy`, `reason?`, `createdAt`, RLS, DB trigger refusing UPDATE/DELETE) shaped like `vehicle_assignments`: "who held post X at T" = last row with `fromAt <= T`; null user = post vacant. `FieldZone.responsibleUserId` stays as the cached current holder, written in the same transaction (expand only; never drop it in this phase).
- Backfill (idempotent CLI `db:backfill-posts`, run twice, 2nd = 0 changes): one row per zone with a responsible, `fromAt` = zone `createdAt`.
- **Change the holder** (`POST /zones/:id/holder`, Idempotency-Key, audit): closes the old holding, writes the new row, updates `responsibleUserId`, and **moves the team**: every active member whose `managerId` was the old holder and who works in this zone gets the new holder as `managerId` (same transaction, audit per member). Option "post vacant" allowed. A user holds at most one post of each kind at a time (`POST_ALREADY_HELD` with the other post's name).
- **Freeze the post on business rows**: add nullable `supervisorZoneId` and `areaZoneId` to `sales` and `visits` (and `orders` if the 40f freeze covers them), written by `team-of.ts` at the same moment as `supervisorId` / `areaManagerId`. Rule: the CITY zone whose holder at T is the seller's supervisor (if several, the one containing the seller's open `SellerZoneAssignment`); the AREA = its parent, else the zone held by the chef de zone. Backfill old rows the same way using the history (`db:backfill-posts` does it in batches of 5 000 with a cursor; rows that cannot be resolved stay null = "Sans poste").
- Targets on the post: add nullable `vehicleId` and `zoneId` to `sales_targets` (CHECK: at most one of `userId`, `teamManagerId`, `vehicleId`, `zoneId`; new partial unique indexes). The `/objectifs` editor writes **truck targets** for a seller line and **zone targets** for a team line. Old person targets stay readable; achievement of a truck target = facts with that `vehicleId`, of a zone target = facts with that `supervisorZoneId` (or `areaZoneId`). A one-shot "Transférer les objectifs du mois vers les postes" button moves the current month's person targets to the person's current truck / post (idempotent, audit).

### 41b — Statistics by post (no migration)
- Registry: new dimensions `supervisorPost` (key `supervisorZoneId`) and `areaPost` (key `areaZoneId`); `vehicle` stays. Labels from `stats-labels.ts`: post / truck label + `holder` = current holder's name + `holders` = list of (name, from, to) over the selected period. The additivity contract test covers the new dimensions.
- Default dimensions change: everywhere a stats view, ranking or KPI page groups by `member` / `supervisor` / `areaManager`, the default becomes `vehicle` / `supervisorPost` / `areaPost`. The old person dimensions stay under "Par personne".
- Team of a responsable = **his post's rows** (`supervisorZoneId` = the zone he holds now), not "rows where `supervisorId` = me". A new holder sees the full history of his post; the old holder no longer sees it (he sees his new post, if any). Scope check in `scope.service.ts`; integration test for the handover.
- Wilaya filter: the post / truck lists and every ranking accept `wilayaCodes[]` (the post's / truck's wilaya, `FieldZone.wilayaCodes` / `Warehouse.wilayaCode`), in addition to the existing client-location filters.
- Remove `top.clients` from the dashboard payload for AREA_MANAGER and SUPERVISOR (the API does not compute it for them); owner / manager keep it. Replace it on their home with **Top camions** and (chef de zone) **Top postes superviseur**, ranked by % of objective, then CA.

### 41c — Screens (web + Debvora)
- One shared component `PostLabel` (web) / `PostLabel` widget (Flutter): big line = post or truck code, small muted line = holder name (+ "depuis …" in tooltips/details), "Poste vacant" in warning colour when empty. Use it in: `/statistiques` (all views), KPI detail pages, `/objectifs` and `/objectifs/suivi`, `/zones` (zone cards + holder history drawer with the "Changer le titulaire" action), `/stock/vehicules`, `/tournees` (route → truck), team pages of 40f, the supervisor / chef de zone homes (web and Debvora), the primes screen keeps the person first (it pays people).
- **Wilaya filter** (multi-select, from `packages/shared/wilayas`, only the wilayas the company works in, remembered per user in `localStorage` with try/catch) on: `/statistiques`, KPI detail pages, `/objectifs/suivi`, `/zones`, `/stock/vehicules`, `/tournees`, `/commandes`, `/livraisons` planner view, `/clients`, `/clients/carte`, the responsable homes. A chef de zone or superviseur only gets the wilayas of his zone in the list.
- Truck page `/stock/vehicules/:id` gets a "Statistiques" tab: CA, caisses, visits, % objective by month over 12 months, and the drivers timeline under the chart (who drove when). This replaces the missing per-vehicle report of phase 36.
- i18n: all strings in `ar` / `fr` / `en`. Phone first: post label must wrap on two lines at 360 px RTL without truncating the truck code.

### Tests
- Unit: holder at T from the history; post resolution in `team-of.ts` (one zone, two zones, vacant post, chef de zone without area).
- Integration (real DB): change holder moves the team and freezes new sales on the same post; stats for the post are continuous across the handover (sum before + after = total for the post); new holder sees old history, old holder does not; idempotent replay of the holder change; tenant isolation on `zone_responsible_assignments`; backfill twice = 0 changes; truck target achievement = sales of the truck whoever drove it; the same figure on home and `/statistiques` is equal.
- Playwright mobile: post label and wilaya filter at 360 / 393 px, `ar` and `fr`.

### Not in this phase (Parked ideas)
- Renaming a post or merging two zones' history.
- Plan d'action, weekly planning, veille (still parked from phase 40).

### Definition of done
AGENTS.md §10, plus: the PR lists every screen that now leads with the post, and the db:deploy + `db:backfill-posts` (x2) runbook lines.
