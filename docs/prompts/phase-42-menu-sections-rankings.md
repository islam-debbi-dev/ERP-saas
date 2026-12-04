Read AGENTS.md and docs/ui.md before doing anything; load the UI / design skills of the session (`design-upgrade` if present). Use the `/graphify` graph first to find the files a step touches, then open only those. Then read `apps/web/src/components/layout/{navigation.ts,navigation.test.ts,app-sidebar.tsx,use-visible-nav.ts,route-guard.tsx,site-header.tsx}`, `apps/web/src/components/ui/sidebar.tsx`, the `nav` keys of `apps/web/src/messages/{ar,fr,en}.json`, the phase 41 prompt (post-first labels) and `apps/api/src/distribution-stats/` (registry, `kpi-stats.service.ts`), plus the Debvora tab bar / drawer in `apps/mobile/lib/core/router/`.

## Task: Phase 42 — Menu en sections et page « Classements »

Branch `phase-42-menu-rankings`, one PR (two if the rankings API is big: `42a` menu, `42b` rankings). **No migration** (the open/closed state of the sections lives in the browser). Phase 41b must be merged first (rankings use the post dimensions).

### Why
The owner (2026-12-04): the sidebar is too long. An owner with every module sees ~29 items in 3 groups ("Activité" alone has 13). He wants **sections with sub-titles**, and a **statistics area with the tops** (rankings) a responsable reads every morning.

### Owner's decisions (2026-12-04, do not reopen)
1. Group the menu into short sections with a sub-title each.
2. Statistics get their own section with a **Classements (tops)** page.
3. No **top clients** for responsables (chef de zone, superviseur): they read their group's trucks, posts and products.

### 42a — Menu
- New groups in `navigation.ts` (keys, order, items; labels in `nav.group*` in the 3 languages):

| Group key | fr title | Items (existing keys) |
|---|---|---|
| `groupHome` | Accueil | overview, dashboard |
| `groupSales` | Ventes et clients | sales, versements, clients, clientsMap, promotions |
| `groupField` | Terrain | today, tournees, orders, deliveries, zones, flagged |
| `groupStats` | Statistiques | statistics, **rankings (new)**, objectives, reports |
| `groupStock` | Stock et achats | products, purchases, importFiles, stock, vehicles |
| `groupFinance` | Finance | treasury, expenses, incentives |
| `groupTeam` | Équipe | hr, myAttendance, myPayslips |
| (footer) | — | settings stays at the bottom, next to the user menu |

- Each group is **collapsible** (shadcn `Collapsible` inside `SidebarGroup`, chevron at the end side, logical CSS). Rules: the group holding the current page is always open; others keep the user's last state (`localStorage`, try/catch, default open on desktop, default closed except the current group on phone); a group with one visible item shows no title (the item alone); empty groups are hidden (existing `visibleNavGroups`).
- Collapsed icon mode (`collapsible="icon"`) keeps working: titles hidden, a thin separator between groups, tooltips on items.
- Quick search: a "Rechercher une page" field at the top of the sidebar (and `Ctrl/⌘ K`) filtering visible items by label in the current language, plus Arabic without diacritics. Uses `cmdk` only if it is already a dependency (shadcn `command`); else a plain filtered list.
- `routeForbidden`, `isActive`, `currentNavItem` and `navigation.test.ts` keep passing; add tests: every NAV item belongs to exactly one group, group order, one-item group has no title.
- Debvora: no menu change unless its drawer lists more than 6 items for a role; then same sections.

### 42b — Page « Classements » (`/statistiques/classements`)
- New nav item `rankings` (icon `Trophy` or `Medal`), feature `DISTRIBUTION_STATS`, roles `PLANNERS + STOREKEEPER`, permission `REPORTS_VIEW` (same as statistics).
- API `GET /distribution-stats/rankings?period=&from=&to=&wilayaCodes[]=&board=` reusing the phase 37 engine (no second engine). Boards:
  - **Top camions** (by `vehicle`): CA, caisses, % objectif, visits productive %, drop size.
  - **Top postes superviseur** (`supervisorPost`) and **Top chefs de zone** (`areaPost`) — post label big, holder small (phase 41 `PostLabel`).
  - **Top produits** and **Top familles** (CA and caisses).
  - **Top communes / wilayas** (client location).
  - **À aider** (bottom 5 trucks / posts by % objectif, then CA).
  - **Top clients**: only for OWNER / MANAGER (the API does not return it to other roles; test it).
- Each board: rank, label, value, small bar, change vs previous period (▲▼ with %), tap → the existing KPI detail page filtered on that row. Default 10 rows, "Voir tout" → the full list (cursor paginated).
- Scope: a responsable only ranks inside his group (his post's trucks / his area's supervisor posts). Wilaya filter (phase 41) and period switcher on top.
- Phone first: boards stacked, each one a card with its own title; 360 px RTL no sideways scroll.

### Tests
- Unit: ranking order and ties (same value → label order), change vs previous period.
- Integration: rankings equal the `/statistiques` figures for the same filters; supervisor sees only his group; top clients absent for SUPERVISOR / AREA_MANAGER; tenant isolation.
- Playwright mobile: menu sections open/close, search, `/statistiques/classements` at 360 / 393 px `ar` + `fr`, and 1280 px.

### Not in this phase
- Per-user custom menu (pin / reorder items).
- Rankings sent by WhatsApp (phase 27, needs VPS).

### Definition of done
AGENTS.md §10; screenshots of the menu before/after (owner, superviseur, vendeur) in the PR.
