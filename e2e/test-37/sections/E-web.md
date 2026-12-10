## Part E: web and phone

### What was tested

`/statistiques` (all ten views) and `/statistiques/kpi/[measure]` (five measures) in a real browser, against the production build of this worktree (`next start` on 3005, built API on 3003, database `t37-db` `erp_test37`, company A, November 2026). 17 tests per project (the English check runs once), five projects: 360 px and 393 px in `ar` (RTL) and `fr`, 1280 px in `fr`. Expected figures come from the API on 3003 for the same URL, and the format rules from `AGENTS.md` section 4. Map tiles are blocked.

Covered: every view reachable (select on a phone, tabs from md), sticky filter bar, period chips, compare and custom range in the URL, the filter sheet (apply, reload, shared link, clear), focus trap and Escape, the Tableau toggle against the API rows and total, xlsx export, tap on a bar and on a row to the drill-down, empty period, "poids estimé / inconnu", the target editor (save, read back through the API, remove), formats, bidi, time axis direction, motion with and without `prefers-reduced-motion`, raw i18n keys in ar, fr and en, seller and livreur, the supervisor drill-down (B-F2), a hostile segment name (B-F4), tap targets, no sideways scroll.

### How to rerun

```bash
e2e/test-37/stack.sh db     # container t37-db, already seeded
# API on 3003 as erp_app (same env as stack.sh api, PORT=3003, same JWT secret file), then:
(cd apps/web && ./node_modules/.bin/next start --port 3005)
cd e2e && WEB=http://localhost:3005 API=http://localhost:3003 pnpm test:stats:web
```

About 14 minutes for the five projects. It needs the fixture of `pnpm test:stats:seed`. Writes: one target of VAN-01 for December 2026 (set, read back, removed) and one `T37E...` client segment (archived at the end), both in company A of the scratch database. Screenshots, findings per project, formats, motion samples and the downloaded xlsx files are in `e2e/artifacts/test-37/web/` (`<project>-<state>.png`, `findings-<project>.json`).

### Results

Pass (P) or fail (F) per test and project. A fail is a finding unless noted.

| Test | m360-ar | m360-fr | m393-ar | m393-fr | d1280-fr |
|---|---|---|---|---|---|
| 1 Global: tiles equal the API, formats, sticky bar, no hover-only text | P | F (E-F3) | P | P | P |
| 2 Ten views load, select / tabs, no raw key, no overflow, no 5xx | P | P | P | P | P |
| 3 Filter sheet, URL, reload, shared link, clear, focus trap, Escape | P | P | P | P | P |
| 4 Period chips, compare, custom range in the URL | P | P | P | P | P |
| 5 Tableau equals API rows and total, definition on tap, xlsx | P | P | P | P | P |
| 6 Bar and row drill-down, owner: list count equals BL count | P | P | P | P | P |
| 7 Empty period | F (E-F4) | F | F | F | F |
| 8 Poids estimé and poids inconnu sentences | P | P | P | P | P |
| 9 Targets view, editor save and remove, no editor for supervisor | P | P | P | P | P |
| 10 Formats, bidi isolation, time axis direction | P | P | P | P | P |
| 11 Motion normal and reduced | P | P | P | P | P |
| 12 Five KPI pages equal `/stats/kpi/:measure` | P | P | P | P | P |
| 13 No raw key in en (all views and KPI) | - | - | - | - | P |
| 14 Seller and livreur: "Mon véhicule" card, no office figures | P | P | P | P | P |
| 15 Supervisor drill-down (B-F2) | F (E-F2) | F | F | F | F |
| 16 Segment name with U+202E, U+2066, BEL | P | P | P | P | P |
| 17 Escape closes the dialog, tap targets | P | P | P | P | F (E-F5) |

Holds up well (all five projects):
- Every tile of the global view, every CA of the Tableau table, the Tableau total, and the five KPI cards equal the API for the same URL. Formats on screen: `23 403,33 DA`, `0,101 t`, `38,0 %`, no decimal point in a money or a weight (`artifacts/test-37/web/formats-<project>.json`).
- Rates above 100 % on the global view (`883,3 %`, `912,5 %`, `640,8 %`) are the change against the comparison period, not a capped rate; the rates themselves are capped or not as the API sends them (VAN-03 recouvrement 205,0 % is the seeded old-debt case from part A).
- No sideways scroll or clipped content on any of the ten views, the five KPI pages, the sheet or the dialog, at 360 and 393 px in ar and fr. No page error and no HTTP 5xx.
- No raw i18n key on any view in ar, fr or en.
- Filters live in the URL: a filter chosen in the sheet is in the query string, survives a reload, gives the same totals in a second signed-in session, and clearing restores the first totals. The sheet and the custom-range dialog keep Tab inside, and Escape closes them.
- The xlsx export downloads (`statistiques-by-vehicle.xlsx`, a zip, 12 KB) in all projects and languages.
- Motion: the only finite animation is the 200 ms fade (`enter`); skeleton pulse and spinner loop while loading. With `prefers-reduced-motion: reduce` every animation is 0,01 ms (`motion-<project>.json`).
- Bidi: in Arabic every amount and truck code sits in a `bdi`, a `dir=ltr` box or an isolated element, and the time axis runs right to left (left to right in fr).
- A segment named with U+202E, U+2066 and BEL shows in the filter sheet without leaving the row or the screen, in an isolated element (B-F4, web side: no problem found).
- Seller and livreur: the home shows the "Mon véhicule" card; `/statistiques` shows no other truck and no company total.
- The target editor works end to end for the owner (the value is in `GET /vehicle-targets` after the save, gone after clearing); a supervisor sees the targets and no editor (R64).
- The "poids estimé" and "poids inconnu (N lignes)" sentences are on screen, in text (not a tooltip), with N equal to the API.
- Nothing is on hover only: no `title` attribute on content, the definition opens on a tap, the table is one tap away from every chart.

### Findings

#### E-F1 (medium): Lighthouse mobile performance 48, target 80

Command: Lighthouse 13.8.0, mobile preset, 3 runs, owner signed in, `/statistiques?period=custom&from=2026-11-01&to=2026-11-30` on the production build (`artifacts/test-37/web/lighthouse/summary.json`, full report of run 2 next to it).

| Run | Performance | Accessibility | Best practices | FCP | LCP | TBT | CLS | TTI |
|---|---|---|---|---|---|---|---|---|
| 1 | 47 | 100 | 100 | 1,5 s | 7,3 s | 1 350 ms | 0,094 | 9,0 s |
| 2 | 48 | 100 | 100 | 1,5 s | 7,1 s | 1 260 ms | 0,094 | 8,9 s |
| 3 | 51 | 100 | 100 | 1,5 s | 6,5 s | 1 160 ms | 0,094 | 8,1 s |
| Median | 48 | 100 | 100 | 1,5 s | 7,1 s | 1 256 ms | 0,094 | 8,9 s |

Expected (spec R62): performance 80 or more. Actual: 48. PR 76 reported 60 to 62, so the screen is also below its own last measure (different machine and Lighthouse version, so the gap is not proof of a regression). The cost is script work: total blocking time above 1,2 s, LCP above 6 s.

The 24 script requests weigh 687 KB transferred, 2,4 MB parsed. Largest, with what is inside (found by reading the chunk text, not a source map; chunk names are the build hashes):

| Chunk | Transfer / parsed | Main thread | Content |
|---|---|---|---|
| `2u1m520prva65.js` | 163 KB / 715 KB | 0,6 s | app code with `@erp/shared` (zod schemas, decimal.js); 99 KB unused on this page |
| `3vjyl9udtqx_0.js` | 150 KB / 470 KB | 2,0 s (1,7 s scripting) | react-dom, the Sentry client, react-hook-form |
| `04ga8ayisij5a.js` | 121 KB / 428 KB | 0,3 s | recharts and its d3 parts (the `next/dynamic` chunk of `stat-panel.tsx`) |
| `1phr2df4ma7yg.js` | 45 KB / 161 KB | 0,07 s | not identified from its text |
| `1dr400fyszmd1.js` | 31 KB / 107 KB | | zod |

R60 holds: recharts is in its own chunk and is not in the 17 chunks of the page's client manifest (`.next/server/app/(app)/statistiques/page_client-reference-manifest.js`, 580 KB parsed). It is still downloaded and run on the first screen because the first charts are above the fold. The dashboard bundle was not measured.

Cause (believed): the page needs the shared schemas and Sentry in the first load, and mounts several charts at once (global view: timeline, depot bars, vehicle bars) that wait for the recharts chunk before they paint. Fix proposal: render the tiles first and mount a chart only when it nears the viewport (`IntersectionObserver`), load the Sentry client after `load` or only when a DSN is set, and import only the schemas the page uses instead of the whole `@erp/shared` barrel. Lock with a Lighthouse run in CI that fails under 70 on this URL, and a bundle-size check on the chunk list above.

#### E-F2 (medium): the drill-down of a supervisor opens an empty list (B-F2 confirmed in the browser)

Click path (all five projects): sign in as `supervisor`, open `/statistiques?period=custom&from=2026-11-01&to=2026-11-30&view=vehicles`; the VAN-01 row shows 5 BL and links to `/ventes?status=VALIDATED&validatedFrom=2026-11-01&validatedTo=2026-11-30&warehouseId=<VAN-01>`. The page shows "0 document compté".
Expected (spec R33, "the list a link opens shows the same total under the same scope"): 5 documents. Actual: 0. The owner gets 5 and the CA 8 290,33 DA on the same link (test 6, all projects). Proof: `artifacts/test-37/web/<project>-supervisor-vehicles.png`, `<project>-supervisor-drilldown.png`, `findings-<project>.json` key `B-F2`. Cause and fix: see B-F2 in `B-scope.md`.

#### E-F3 (low): the sticky filter bar takes 38 % of a 360 x 640 phone in French

At 360 px in `fr` the bar is 241 px high (two rows of period chips, compare, Filtres, date line) on a 640 px screen: 38 %, so under the bar a thumb scrolls a window of about 270 px. In `ar` it is 189 px (30 %), at 393 x 851 it is 22 to 28 %, at 1280 x 800 it is 18 % (`sticky-<project>.json`). The test fails above 30 %. Expected (R52, sticky filter bar reachable): reachable, which it is; the cost is room for the figures. Fix proposal: keep only the chips and the Filtres button sticky and let the date line and compare scroll away, or collapse the bar to one row after the first scroll. Lock with the same height check.

#### E-F4 (low): an empty period draws empty charts with no sentence

Click path: `/statistiques?period=custom&from=2026-01-05&to=2026-01-06&view=vehicles` (also `view=orders`, the global view, and `view=dispersion`). Tiles show `0` or "Pas de chiffre sur cette période", but 1 chart on the global view, 4 on Véhicules and 3 on Commandes show axes and truck names with no bar and no sentence; the Dispersion view shows six cards of `0,00 DA` with empty day cells. Expected (R54): "Empty states ... are explicit". The sentence `stats.empty` exists and is used only when there is no row at all, but every truck is a row, so it never shows. Proof: `<project>-empty-orders.png`, `<project>-empty-dispersion.png`, `findings-<project>.json` keys `empty-chart`. Fix proposal: in `StatPanel` callers, treat "every plotted value is 0 or null" like "no row" and show `Empty`. Lock with a render test of `VehicleBars` with zero rows of value.

#### E-F5 (low): three controls of the desktop header are under 40 px high

At 1280 px: the menu toggle (28 px), the depot select (32 px) and the language switch (32 px) are in the app header, not in `/statistiques`. docs/ui.md asks for 44 px touch targets; on a phone they pass (tests 17 pass at 360 and 393). Noted for the shell owner.

Observation, no finding: in the bar charts at 360 px the axis labels are cut (`LIV-01 · LIV-...`); the truck code comes first, so rows stay distinguishable, and the Tableau toggle shows the full names.

### Not tested, and why

- Cloudflare audit skill named in `docs/ui.md`: not available in this session (no skill of that name in the list), so it was not run. Lighthouse above covers performance, accessibility and best practices, not security headers.
- R61 (chart colours from the shadcn variables, dark mode, colour never the only clue): not tested; only light mode was opened.
- R50 (menu entry and the dashboard and overview links to `/statistiques`): the entry for the owner was not asserted; the revoked-feature hiding is in part B.
- R60 "the dashboard bundle does not grow": not measured, only the recharts chunk separation.
- `en` was checked on the desktop project only (all views and the five KPI pages, raw keys); phone layout in `en` was not run.
- Phase 42 classements: not on main.
- Hover tooltips of the charts (recharts) were not read; their numbers are the Tableau numbers, which are tested.
- The Lighthouse score depends on the machine: Lighthouse simulates a slow phone on this laptop; compare it with PR 76's 60 to 62 only as an order of magnitude.
