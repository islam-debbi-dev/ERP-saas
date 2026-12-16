Read AGENTS.md and docs/ui.md before doing anything; load the UI / design skills of the session (`design-upgrade` if present). Use the `/graphify` graph first to find the files this touches (rebuild it if it is older than the last merge), then open only those. Then read:

- `apps/web/src/components/layout/{app-sidebar.tsx,app-sidebar.test.tsx,navigation.ts,navigation.test.ts}`, `apps/web/src/components/ui/sidebar.tsx`, the sidebar tokens in `apps/web/src/app/globals.css`;
- the Playwright menu checks `e2e/web/menu-42a.spec.ts` and `e2e/web/menu-data.ts`;
- the target pictures: `docs/prompts/img/menu-look/{desktop-ar,desktop-fr,phone-ar,phone-fr}.png`. **Match them.**

## Task: Phase 42c — Professional look for the sidebar menu

Branch `phase-42c-menu-look`. **One PR, web only, no migration, no API change.** Ship it before 42a reaches production (production is still on 5fe96d7: deploy 42a + 42c together).

### Why
The owner (2026-12-16) finds the 42a menu unprofessional: section titles are smaller than the items under them, items start at the same edge as the titles, titles have no icon.

### Owner's decisions (do not reopen)
1. **Section titles bigger than the items**, each with **its own icon**.
2. **Items indented under their title, with a thin vertical line** on their start side (inline-start, so on the right in Arabic).
3. Sections **fold and unfold, several open at once**, remembered per user — the 42a behaviour is kept as is (`useStoredNavGroups`, `initialOpenGroups`, the current page's section stays open).
4. **Items keep their small icons.**
5. **Current page = soft brand background** (primary at ~10 %), text and icon in the primary colour, semibold.
6. **Menu background white** (the existing `--sidebar` token, white in light mode), separated from the page by its border. Do not tint it grey. The search box gets the light grey fill instead.

Same sections, items, order, roles, search, badges, footer and icon-rail behaviour as 42a. Only the look changes.

### What to build

**Section icons** — add `icon: LucideIcon` to `NavGroup` in `navigation.ts`:

| Group | Icon (lucide-react) |
|---|---|
| `groupHome` | `House` |
| `groupSales` | `ShoppingCart` |
| `groupField` | `Route` |
| `groupStats` | `ChartLine` |
| `groupStock` | `Boxes` |
| `groupFinance` | `Coins` |
| `groupTeam` | `UsersRound` |

**Section title (the `CollapsibleTrigger` in `NavSections`)**
- Height 40 px desktop, 44–46 px on phone (≥ 44 px touch target). Text 14.5 px desktop / 15.5 px phone, `font-semibold`, `text-sidebar-foreground` (not muted, not uppercase, no letter-spacing tricks — Arabic must stay readable).
- The icon sits in a 28 px rounded square (`rounded-lg`), background `primary/10`, icon 17 px in `text-primary`.
- Chevron at the end, muted, 16 px; points down when open, to the end side when closed (keep the existing RTL rotation).
- Hover: `bg-sidebar-accent`. 4 px between sections.
- `SidebarGroupLabel` forces `text-xs` / `h-8` / muted: override it here (or render the trigger outside the label) — that default is why titles look small today.

**Items under a section**
- The `SidebarMenu` under a title gets `ms-5 ps-2.5 border-s border-sidebar-border` (logical properties only) so the line starts under the centre of the title icon, as in the pictures.
- Item: height 34 px desktop / 44 px phone, text 13.5 px desktop / 15 px phone, `text-muted-foreground`, icon 16 px, 9 px gap, `rounded-lg`.
- Active (`data-[active=true]`): `bg-primary/10 text-primary font-semibold`, icon `text-primary`. Hover on others: `bg-sidebar-accent text-sidebar-foreground`.
- Badges (Tableau de bord "À faire", counts) stay at the end, primary pill, unchanged.
- A section with no title (`showGroupTitle` false: one item only) shows its item without the line and without indent.

**Search results** (`SearchResults`): titles use the same title style (icon + bigger text, no chevron), items the same indented style.

**Header / footer**: header 60 px with the logo square and name as today; search box `bg` = light grey (`oklch(0.975 0.004 200)` or the closest existing token such as `muted`), 1 px border, `rounded-lg`. Footer: Paramètres in the item style (foreground colour) and the user card unchanged.

**Icon rail** (desktop folded, `collapsible="icon"`): unchanged from 42a — item icons only, separators between sections, no line, no section icons. The active item keeps the `primary/10` background.

**Dark mode**: use tokens only (`primary`, `sidebar`, `sidebar-border`, `sidebar-accent`, `muted-foreground`), so dark mode follows without extra code. Check it once in the screenshots.

Change the styles in `app-sidebar.tsx` with `className` on the shadcn parts; touch `components/ui/sidebar.tsx` only if a default cannot be overridden from outside, and keep that change minimal (the `/admin` shell uses it too and must not change).

### Tests
- Unit (`navigation.test.ts`): every `NAV_GROUPS` entry has an icon; keys and item order unchanged.
- `app-sidebar.test.tsx`: the section trigger renders its icon; the current item has `aria-current="page"`.
- Playwright (`e2e/web/menu-42a.spec.ts`): keep every existing check green (fold, remember per user, search). Add: the title font size is larger than an item's font size (computed style); in `ar` the item list border is on the right (`border-right-width` > 0), in `fr` on the left; no horizontal scroll at 360 px.

### Not in this phase
- New sections, renamed items, per-user pinning or reordering.
- 42b Classements (its item comes later in `groupStats` with the same style).
- `/admin` menu and Debvora (Flutter) app.

### Definition of done
AGENTS.md §10. PR screenshots side by side with `docs/prompts/img/menu-look/*.png`: owner at 1280 px `ar` + `fr` (one section folded), phone 393 px `ar` + `fr` menu open, 360 px `ar`, and one dark-mode desktop shot. Cloudflare audit skill on `/ventes` and `/tableau-de-bord`. Then deploy to production together with 42a (Actions > Deploy > production).
