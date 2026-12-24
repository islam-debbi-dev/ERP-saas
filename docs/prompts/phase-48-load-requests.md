# Phase 48: Loading requests (demande de chargement / طلب شحن)

Read AGENTS.md first, then `docs/domain.md` (transfers, trucks, dépôt access) and `docs/ui.md`. Use `/graphify` to find the files, then open only those. Start from up-to-date `main` (this prompt was checked against `8576187` and corrected with the owner's answers of 2026-12-24). If the code differs from what is written here, say so before you build.

Two PRs, one Claude Code session each (`/clear` between them). Plan mode first; implement once the plan matches this prompt. **Never point a test at production.** This is the repo's copy.

## Goal
From the Debvora app, a vendeur or livreur asks for goods for the truck they drive. The magasinier sees the request, corrects the quantities if needed, then accepts or refuses. **Stock moves only when the magasinier accepts.**

## Decisions of the owner (do not reopen)
1. Vendeur **and** livreur can request.
2. The goods always come from the truck's own dépôt (`parentWarehouseId`). The requester does not choose it.
3. One open request per truck. To add something, they edit that request.
4. The requester can edit or cancel it until the magasinier has accepted or refused it.
5. While requesting, they see the quantity available in the dépôt beside each product. They may ask for more than that; the magasinier decides.
6. Requests are made in the Debvora app only. The magasinier handles them in the app **and** on the web.
7. Seen by the magasiniers who work in that dépôt. Owner and manager see all of them, within their existing dépôt access.
8. The magasinier can change quantities. The requester then sees asked and loaded quantities side by side, changed lines in another colour.
9. The reason for a refusal is optional.
10. New requests are announced by a red number on "Chargements" (app and web). No push notification in this phase.

## What exists (check it, then build on it)
- `apps/api/src/stock/stock-transfers.service.ts`: `StockTransfer` DRAFT → VALIDATED → CANCELLED; type LOAD = dépôt → truck. `validate` does lock, `checkHeader`, `numbering.next(TR)`, `move`, `freezeLineWeights` and audit in one transaction.
- `StockTransfersController` (in `apps/api/src/stock/warehouses.controllers.ts`) needs `STOCK_TRANSFER` for everything, validation included. **Never give `STOCK_TRANSFER` to a vendeur or livreur for this feature**: they could load without approval.
- `VehiclesService.currentVehicleOf(userId)`: the active truck a user drives now (one driver per truck).
- `ScopeService.warehouses(user)`: with MULTI_UNIT on, a vendeur may reach only their truck, so `GET /stock?warehouseId=<dépôt>` can come back empty. Do not widen their scope; see the products endpoint below.
- App: `features/truck/ui/truck_screen.dart` ("Mon camion", vendeur and livreur) and `features/stock_transfers` (magasinier, tab `/storekeeper/loads`). `ProductPickerScreen`, `QtyStepper` and `TransferForm` are reusable.
- Web: `/stock/transferts`, `components/stock/transfers-list.tsx`, `transfer-entry.tsx`; menu badge pattern: `TodoBadge` in `components/layout/app-sidebar.tsx`. The side menu had no Chargements item before this phase: PR 1 adds it.

---

## PR 1: API and web (`phase-48-p1-load-requests`)

### Data (one expand-only migration)
Use a **separate document**, not a draft `StockTransfer`: the original request stays readable after changes, and existing drafts and older apps are untouched.

`LoadRequest`: `tenantId`, `vehicleId`, `fromWarehouseId` (frozen when the request is sent), `status` (PENDING, ACCEPTED, REFUSED, CANCELLED), `version` (starts at 1, +1 on each edit), `note?`, `requestedBy`, `createdAt`, `updatedAt`, `decidedBy?`, `decidedAt?`, `refuseReason?`, `cancelledBy?`, `cancelledAt?`, `transferId?` (unique).
`LoadRequestLine`: `tenantId`, `requestId`, `productId`, `unitId`, `qty`, `qtyBase` (`Decimal(14,3)`), unique `(requestId, productId)`.

- Partial unique index: one PENDING request per `(tenantId, vehicleId)`.
- Indexes start with `tenantId`. RLS and tenant policy as in migration `20261223090000_offline_operations`; register both models wherever the tenant extension or the RLS tests list tables.
- Lines can be replaced only while the request is PENDING. No request is ever deleted.
- A request has no TR number. Only the chargement created by acceptance gets one.

### Permission
`LOAD_REQUEST` in `packages/shared/src/permissions.ts`, `stock` group. On by default for SELLER, LIVREUR and MANAGER; the owner can remove it per user, so the permission dialog shows it whenever WAREHOUSES is on, even without MULTI_UNIT. Forbidden for PREVENDEUR. Keep it off for STOREKEEPER, SUPERVISOR and AREA_MANAGER by default. Update the grid labels (ar, fr, en) and the permission tests. Everything stays behind `Feature.WAREHOUSES`.

### Endpoints (`/load-requests`, zod schemas in `packages/shared`)

**Requester** (`LOAD_REQUEST`, always for the truck they drive now, resolved on the server; never accept a `vehicleId`, dépôt or type from the body):
- `GET /load-requests/mine`: the truck, its dépôt, the PENDING request if any, and the last 10 handled ones. Without a truck this is not an error: 200 with `vehicle: null` and empty lists, as `MeDayDto` does.
- `GET /load-requests/products?q=&barcode=&cursor=&limit=`: active products with their units and the quantity available in the truck's dépôt. Respect the brand / category limits the truck inherits from its dépôt, by reusing the existing rule. **No cost, CUMP, margin or value.**
- `POST /load-requests` (`Idempotency-Key`): at least one line, quantities > 0, units belonging to the product, no duplicate product, at most 300 lines. If the truck already has a PENDING request, also when two creates arrive at once: `LOAD_REQUEST_ALREADY_OPEN` (409) with the open request's id, never a 500. A product the dépôt does not sell: `PRODUCT_NOT_IN_WAREHOUSE`, on create and edit only, not on accept.
- `PUT /load-requests/:id`: replaces the note and lines; body carries `version`.
- `POST /load-requests/:id/cancel` (`Idempotency-Key`).

The request belongs to the **truck**: if its driver changes while it is pending, the new driver sees it and can edit it; the old driver no longer can. Creating a request without a truck → `LOAD_REQUEST_NO_TRUCK` (409), a new code with its own message. `SELLER_HAS_NO_VEHICLE` stays unchanged: `routes.service.ts` uses it to tell a manager about someone else. A truck with no parent dépôt → use the tenant's default dépôt.

**Magasinier** (`STOCK_TRANSFER`, with `fromWarehouseId` in their OPERATE scope; anything else answers NOT_FOUND):
- `GET /load-requests?status=&cursor=&limit=`: `status` is `PENDING` (default, oldest first) or `HANDLED` (accepted, refused and cancelled, newest first). Never two sort orders behind one cursor: the web makes one call per list.
- `GET /load-requests/count`: number of PENDING in scope. It is polled, so one indexed query.
- `GET /load-requests/:id`: lines with asked quantity and what the dépôt has now; once handled, also the loaded quantity.
- `POST /load-requests/:id/accept` (`Idempotency-Key`): `{ version, lines: [{ productId, qty }] }`, every requested product exactly once, quantity in the requested unit, `0` = not loaded. The magasinier cannot add a product here (they make a normal chargement for that). All at 0 → `LOAD_REQUEST_EMPTY`: refuse instead.
- `POST /load-requests/:id/refuse` (`Idempotency-Key`): `{ version, reason? }`. An empty reason is valid.

### Accept = one transaction
1. Lock the request row `FOR UPDATE`; it must be PENDING, else `LOAD_REQUEST_NOT_PENDING`.
2. `version` must match, else `LOAD_REQUEST_CHANGED`: the magasinier never approves lines they have not seen.
3. Create the LOAD transfer with the accepted lines and validate it: same TR number, stock movements, `freezeLineWeights`, audit and negative-stock rule as today. Extract the inside of `create` and `validate` into methods that take the `tx`; **do not copy that logic**. Existing transfer behaviour must not change.
4. Set ACCEPTED, `transferId`, `decidedBy`, `decidedAt`; write the audit entry with asked and accepted quantities.

If stock is short and the company setting is BLOCK, everything rolls back and the request stays PENDING. Edit, cancel and refuse take the same row lock.

If the resulting chargement is cancelled later, the request stays ACCEPTED and shows "chargement annulé". Do not reopen it.

Audit actions: `LOAD_REQUEST_CREATED`, `_UPDATED`, `_CANCELLED`, `_ACCEPTED`, `_REFUSED`, each with a readable label in the web audit log. Labels for these 5 only: the other actions keep showing their code. New error codes go in `packages/shared/src/errors.ts` with messages in the three languages, on web and in the app.

### Web (magasinier, manager, owner)
- `/stock/transferts`: a **Demandes** tab beside the existing list. Each row: truck, requester, time ("il y a 20 min"), number of lines, status. A request sent on an earlier day shows its date clearly.
- Request page: one row per product with *Demandé*, *Disponible*, *À charger* (prefilled with the asked quantity). A line above the available stock is marked, with a "Mettre le disponible" action. Two buttons: **Accepter et charger** (confirmation with truck and line count) and **Refuser** (optional reason).
- After acceptance: link to the chargement and its existing bon.
- On `LOAD_REQUEST_CHANGED`: say the request was modified, reload it, and highlight what changed.
- A new Chargements item in the Stock group of the side menu (`STOCK_TRANSFER` and WAREHOUSES), with the red number, only for users with `STOCK_TRANSFER`. Refresh every 60 s while the page is visible, on focus, and after each action. No call without the permission or the module.
- Arabic, French, English; 360 px, 393 px and 1280 px.

### Tests (real Postgres)
- Create, edit, cancel, refuse: **no** stock movement and no TR number.
- Accept with changed quantities and one line at 0: dépôt and truck levels, movements, one TR number, `transferId`; asked quantities unchanged.
- Replay of create and accept with the same key: one request, one chargement.
- Two magasiniers accept at once: one chargement, the other gets `LOAD_REQUEST_NOT_PENDING`.
- Requester edits while the magasinier accepts: either the edit wins and accept gets `LOAD_REQUEST_CHANGED`, or accept wins and the edit is refused.
- Two POSTs at once for the same truck: one PENDING request, the other gets `LOAD_REQUEST_ALREADY_OPEN`.
- No truck: `mine` answers 200 with `vehicle: null`, create answers `LOAD_REQUEST_NO_TRUCK`.
- BLOCK with short stock: nothing written, still PENDING. WARN and ALLOW behave as for a normal chargement.
- A vendeur with only `LOAD_REQUEST` gets 403 on every `/stock-transfers` route and on accept / refuse.
- MULTI_UNIT: a magasinier of dépôt A cannot see or handle dépôt B's request; a vendeur whose only reach is their truck still gets the dépôt quantities; no cost field in any answer.
- Driver change while pending. Tenant A cannot reach tenant B.
- All existing transfer tests pass unchanged.

---

## PR 2: Debvora app (`phase-48-p2-load-requests-app`)
Start after PR 1 is merged and on staging. Load the `design-upgrade` skill: the users are not good with technology, so big buttons, icon + word, few words.

### Vendeur and livreur: "Mon camion"
- Main button **طلب شحن / Demander un chargement**, shown with `LOAD_REQUEST`, the module and a truck. No truck: a short sentence telling them to ask their superviseur.
- Request screen: product picker with search and barcode scan, "Au dépôt : 40 cartons" beside each product, carton / pièce, note. Asking for more than available is allowed, with a small warning.
- A pending request replaces the button with a card: **⏳ En attente**, line count, time, *Modifier*, *Annuler*.
- Once handled: **✓ Chargé** or **✗ Refusé** (with the reason if there is one). Detail: asked → loaded on each line, changed lines in the warning colour **and** with an icon, lines at 0 marked "Non chargé".
- Refresh on opening the tab, on return to the app, on pull-to-refresh, and every 60 s while a request is pending and the screen is visible.
- When a request becomes accepted, reload the truck stock and refresh the downloaded day (phase 47), so the new goods can also be sold offline.
- Users who also hold `STOCK_TRANSFER` keep their current chargement buttons.

### Magasinier: "Chargements" tab
- A **Demandes** section on top, oldest first, and a red number on the tab icon.
- Request screen: *Demandé*, *Disponible*, quantity to load with `QtyStepper`, "Mettre le disponible", then **Accepter et charger** or **Refuser**. Same rules and messages as the web.

### Connection
Requests need a connection, like chargements (phase 47, decision 2). They do **not** go into the offline queue. Offline: a plain message, and what was typed stays on the screen. Reuse the existing resend pattern: a retry sends the same body with the same `Idempotency-Key`.

### Tests
Cubit and widget tests for each state (none, pending, accepted unchanged, accepted with changes, refused with and without reason), permission off, no truck, offline, retry with the same key, version conflict, badge at 0 / 3 / 12. Arabic and French at 360 px. Then try the whole flow on a real phone against staging.

Do not raise the version, build the APK or publish it in this PR: list those steps under "Next".

---

## Not in this phase (list under "Parked ideas" if they come up)
Push notifications, requests for a déchargement, requests made from the web, choosing another dépôt, adding products during acceptance, suggested quantities, offline requests, recurring requests.

## Release order
PR 1 on staging → manual test → backup → production → PR 2 → staging phone test → new APK. Older apps keep working: they simply do not show the feature.

## Manual test
1. Vendeur asks for 10 cartons of A and 5 of B. The dépôt and truck quantities do not move.
2. Magasinier sees the red number, sets A to 8 and B to 0, accepts.
3. Dépôt −8 cartons of A, truck +8, one TR number. The vendeur sees "10 → 8" and "B: Non chargé".
4. Livreur sends a request; the magasinier refuses it with no reason; the livreur can send a new one.
5. `pnpm lint && pnpm typecheck && pnpm test && pnpm build` green, and the stock reconcile clean.

Finish each PR with: What was built, How to test, Decisions, Next.
