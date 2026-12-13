Read AGENTS.md and docs/ui.md before doing anything; load the UI / design skills of the session (`design-upgrade` if present). Use the `/graphify` graph first to find the files a step touches (rebuild it if it is older than the last merge), then open only those. Then read:

- web menu: `apps/web/src/components/layout/{navigation.ts,navigation.test.ts,app-sidebar.tsx,use-visible-nav.ts,route-guard.tsx,site-header.tsx}`, `apps/web/src/components/ui/sidebar.tsx`, the `nav` keys of `apps/web/src/messages/{ar,fr,en}.json`;
- statistics API: `apps/api/src/distribution-stats/` — `distribution-stats.controller.ts`, `stats-query.service.ts` (the engine, `run()`, `statement_timeout`), `post-tops.service.ts` (the dashboard tops of phase 41b), `stats-scope.service.ts`, `stats-links.ts`, `stats-limiter.ts` (`StatsQueueInterceptor`), `stats-holders.ts`; and `packages/shared/src/distribution-stats.ts` (`STAT_MEASURES`, `STAT_DIMENSIONS`, `comparisonRange`, `trendPercent`);
- statistics web: `apps/web/src/app/(app)/statistiques/` (page + `kpi/[measure]`), `apps/web/src/components/{statistics,kpi,posts}/` (`PostLabel`).

Run the API tests on **Node 22** (CI's version), not the Mac's default Node.

## Task: Phase 42 — Menu en sections et page « Classements »

Branch `phase-42-menu-rankings`. **Two PRs**: `42a` menu (web only), then `42b` rankings (API + web) on a branch from main after 42a is merged. **No migration** in either (the open/closed state of the sections lives in the browser).

### Why
The owner (2026-12-04): the sidebar is too long. On main (2026-12-13) an owner with every module sees **28 items in 3 groups** (`groupMain` "Activité" alone has 13). He wants **sections with sub-titles**, and a **statistics area with the tops** (rankings) a responsable reads every morning.

### Owner's decisions (do not reopen)
1. Group the menu into short sections with a sub-title each.
2. Statistics get their own section with a **Classements (tops)** page.
3. No **top clients** for responsables (chef de zone, superviseur): they read their group's trucks, posts and products.
4. Phase 38 pages stay where they are: **Abonnement** is reached from Paramètres (`admin-links-card`) and from the subscription banner, no menu item of its own. The super-admin area (`/admin`, `admin-shell.tsx`: Tableau de bord, Sociétés, Tarifs, Taux de paie, Assistant) has 5 links and is **not changed** by this phase.

### 42a — Menu (`navigation.ts`)
- Replace the 3 groups (`groupMain`, `groupStock`, `groupManagement`) by these, in this order. `NavGroup.key` becomes the new union; labels in `nav.group*` in the 3 languages; remove the 3 old `nav.group*` keys once unused.

| Group key | fr title | Items (existing keys, in this order) |
|---|---|---|
| `groupHome` | Accueil | overview, dashboard |
| `groupSales` | Ventes et clients | sales, versements, clients, clientsMap, promotions |
| `groupField` | Terrain | today, tournees, orders, deliveries, zones, flagged |
| `groupStats` | Statistiques | statistics, *(42b: rankings)*, objectives, reports |
| `groupStock` | Stock et achats | products, purchases, importFiles, stock, vehicles |
| `groupFinance` | Finance | treasury, expenses, incentives |
| `groupTeam` | Équipe | hr, myAttendance, myPayslips |
| (footer) | — | `settings` leaves the groups and sits at the bottom, next to the user menu (`SidebarFooter`) |

- Keep every item's `feature`, `roles`, `access`, `permission` exactly as on main. Keep `today` **before** `tournees` and `importFiles` after `purchases` (the comments in the file explain why; `isActive` picks the most specific URL anyway). `OWN_RULE_PAGES` (`/objectifs/suivi`) is untouched.
- `NAV_ITEMS` must still contain `settings` (the route guard and `currentNavItem` use it): add it as a separate `NAV_FOOTER` item and build `NAV_ITEMS` from groups + footer.
- Each group is **collapsible**. There is no `collapsible.tsx` in `components/ui/` yet: add the shadcn `Collapsible` from the `radix-ui` package already in `apps/web/package.json` (no new dependency), inside `SidebarGroup`, chevron at the end side, logical CSS, the group title is the trigger (min 44 px tap target). Rules:
  - the group holding the current page is always open;
  - the others keep the user's last state in `localStorage` (key per user id, try/catch); default open on desktop, closed on phone (the sidebar's `isMobile`) except the current group;
  - a group with one visible item shows no title (the item alone); empty groups are hidden (existing `visibleNavGroups`).
- Collapsed icon mode (`collapsible="icon"`) keeps working: titles hidden, a thin separator between groups, tooltips on items, all items reachable.
- Quick search: a "Rechercher une page" field at the top of the sidebar, plus `Ctrl/⌘ K` to focus it, filtering the **visible** items by label in the current language; Arabic matched without diacritics/tatweel, French without accents. `cmdk` is not a dependency: a plain filtered list, Enter opens the first match, Esc clears. While a search is typed, groups show expanded with only matching items.
- `routeForbidden`, `isActive`, `currentNavItem` and the existing `navigation.test.ts` keep passing. Add tests: every NAV item belongs to exactly one group or the footer; group order; one-item group has no title; a search for "ventes" / "المبيعات" / "ventés" finds Ventes.
- Debvora (Flutter) uses a bottom tab bar per role, not this menu: **no Debvora change**.
- PR 42a: screenshots before/after for owner (all modules), superviseur, vendeur, at 360 px `ar` and 1280 px `fr`.

### 42b — Page « Classements » (`/statistiques/classements`)
- New nav key `rankings` (icon `Medal`; `Trophy` is already Primes), in `groupStats` after `statistics`: feature `DISTRIBUTION_STATS`, roles `[...PLANNERS, Role.STOREKEEPER]`, permission `REPORTS_VIEW` (same rule as `statistics`). Label "Classements" / "الترتيب" / "Rankings".
- API on the existing controller `stats/distribution` (same `@RequireFeature(DISTRIBUTION_STATS)` + `@RequirePermission(REPORTS_VIEW)`, `@UseInterceptors(StatsQueueInterceptor)`, `Cache-Control` like the others):
  - `GET /stats/distribution/rankings?<the usual distributionStatsQuerySchema filters>` → the top 10 of every board the user may see, in **one** request;
  - `GET /stats/distribution/rankings/:board?…&cursor=&limit=` → the full list of one board ("Voir tout"), cursor paginated, `limit ≤ 100`.
  - Query schema in `packages/shared` (extend the stats query schema, zod), DTOs in shared.
- **No second engine.** Every figure comes from `StatsQueryService.run()` with the user's `reach` (`StatsScopeService`), exactly like `/statistiques`: one run with all the board dimensions as `sets` for the period, one run for `comparisonRange(range, 'previous')`. Extend `PostTopsService` (or extract its ranking/objective helpers: `byFigure`, `rank`, the CA objective of trucks and posts from `salesTarget`) rather than writing a parallel ranking: the dashboard tops and the Classements boards must give the same order for the same month. When the daily roll-up (test-37 R1/R2) lands, it plugs into `run()` and the rankings get it for free: do not read `sales` directly.
- Boards (key → dimension, figures):
  - `trucks` (`vehicle`): CA TTC, caisses, % objectif (CA target of the truck), visites productives % (`successRate`), drop size; label = truck code, holder = driver of the day (`VehiclesService.driversOf`).
  - `supervisorPosts` (`supervisorPost`) and `areaPosts` (`areaPost`): CA, % objectif, caisses; post label big, holder small (`postFacts` + web `PostLabel`). `areaPosts` only for OWNER / MANAGER (a chef de zone has one area).
  - `products` (`product`) and `families` (`category`): CA and caisses.
  - `communes` (`clientCommune`) and `wilayas` (`clientWilaya`): CA, active clients.
  - `toHelp` « À aider »: bottom 5 trucks and posts by % objectif, then CA (only those with an objective).
  - `clients` (`client`): **OWNER / MANAGER only**. The API does not compute nor return it for any other role, and `GET …/rankings/clients` returns 403 for them (test it).
- Order: by the board's main figure (% objectif when the board has objectives, else CA), then label, then id (same tie rule as `PostTopsService.rank`). Change vs previous period with `trendPercent` (▲▼ and %, `null` when previous ≤ 0).
- Each row carries the `href` of the existing detail it opens, built with `stats-links.ts` (`dimensionLink` / `kpiLink`): tap → `/statistiques/kpi/...` or `/statistiques` filtered on that row. No new detail page.
- Scope: a responsable ranks only inside his reach (his post's trucks / his area's supervisor posts and communes), as `/statistiques` does. Wilaya filter (phase 41) and period switcher on top, in the URL like `/statistiques`.
- Speed: one `rankings` call must not be slower than `GET /stats/distribution/overview` for the same filters (two engine runs, then labels for the kept rows only, as `PostTopsService` does). `statement_timeout` / `STATS_BUSY` errors show the existing statistics error state.
- Web: boards stacked, each one a card with its title, rank, label (+ holder), value, a small bar relative to the first row, change ▲▼; default 10 rows, "Voir tout" opens the full list. Phone first: 360 px RTL no sideways scroll; at 1280 px two columns of cards.

### Tests
- Unit (shared or service): ranking order and ties (same value → label order, then id), change vs previous period, `toHelp` picks the lowest % objectif.
- Integration (real Postgres): rankings equal the `/statistiques` figures for the same filters (truck CA, product caisses); the `trucks` and `supervisorPosts` boards give the same order as the dashboard tops (`PostTopsService`) for the same month; a supervisor sees only his group's trucks; `clients` board absent for SUPERVISOR / AREA_MANAGER and `…/rankings/clients` 403 for them; tenant A cannot see tenant B's rows; pagination of "Voir tout" returns every row once.
- Playwright mobile: menu sections open/close and remember, search, `/statistiques/classements` at 360 / 393 px `ar` + `fr`, and 1280 px.

### Not in this phase
- Per-user custom menu (pin / reorder items).
- Rankings sent by WhatsApp (phases 27/28, skipped for now).
- Any change to the super-admin menu or to Debvora.

### Definition of done
AGENTS.md §10 for each PR; menu screenshots (owner, superviseur, vendeur) in PR 42a, Classements screenshots (owner, chef de zone, superviseur) in PR 42b; Cloudflare audit skill on the changed pages.
