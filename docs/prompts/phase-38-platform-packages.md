Read AGENTS.md, docs/architecture.md (Tenancy, Super-admin) and docs/ui.md before doing anything. Then read `packages/shared/src/features.ts` (editions, `effectiveFeatures`), `packages/shared/src/subscription.ts`, `packages/shared/src/schemas/admin.ts`, `billing.ts` and `auth.ts` (`MOBILE_SEAT_ROLES`), `apps/api/src/billing/` (`plans.ts`, `billing.service.ts`: `createTrial`, `load`, `assertCanAdd`, `assertMobileSeat`, `usage`, `usageOfAll`), every caller of `assertCanAdd` / `assertMobileSeat`, the warehouses service (create / reactivate of MAIN, SECONDARY and VEHICLE), `apps/api/src/admin/` (TOTP login, `AdminTenantsService`, `PlatformAuditService`, subscription PATCH, payments), `apps/api/prisma/schema.prisma` (`Plan`, `EditionPrice`, `Subscription`, `SubscriptionPayment`, `Warehouse`, `Role`, `PlatformAuditLog`, `Tenant.featureGrants` / `featureRevokes`), the web admin under `apps/web/src/app/(admin)/admin/` and the tenant page `apps/web/src/app/(app)/parametres/abonnement/`. Use the `/graphify` graph first.

## Task: Phase 38 — Une seule offre, prix par camions, utilisateurs et dépôts

Branch: `phase-38-single-package`. Needs phase 36 (trucks = `Warehouse.type = VEHICLE`). Phases 19, 27, 28, 29 and 32 are not built: do not build any part of them. Production runs on the VPS: `deploy.sh` applies migrations; production deploys are manual after staging. There are no real paying clients yet (prod holds test companies only).

### Why
Today a company's offer = one **plan** (Starter / Pro / Business: monthly price + limits, in `plans.ts`) × one **edition** (Essentiel / Import / Distribution / Entreprise: modules + monthly supplement). Algerian distributors compare us with competitors who charge **per year**: one price for the magasin / administration (40–50 000 DA) plus one price **per van** (18–20 000 DA), and they count office accounts (manager, superviseur…) but never the vendeurs and livreurs. We replace the plans with **one package**, priced by what the company really uses:

| Item | Default price (DA / year) | Included in the base |
|---|---|---|
| Base (all modules of the edition) | 40 000 | 1 dépôt / magasin + 3 office users (owner and superviseur included) |
| Each truck (its vendeur / livreur included) | 18 000 | 0 trucks |
| Each extra office user | 5 000 | |
| Each extra dépôt / magasin | 20 000 | |

**Editions stay.** They decide the modules (Essentiel for grossistes, Import for importers, Distribution, Entreprise), because the platform owner will later sell to other kinds of clients such as importers. Each edition has its own price grid (same shape as the table above), editable by the super-admin. Only the plans go.

### Rules
- **Platform data vs tenant data**: the price grid is a platform table (no `tenantId`, like `plans` and `edition_prices`), written only by the super-admin API behind TOTP login. A tenant never reads another tenant's offer.
- **Nothing silent**: every admin change (price grid, a company's quantities, price, edition, modules, note) writes `PlatformAuditLog` with before / after in the same transaction.
- **A company's price is frozen** (like a sale line): the yearly price is computed from the grid when the super-admin sets the company's quantities, and stored on the subscription. Editing the grid later never changes an existing company's price; the company page shows "tarif actuel : X DA" next to it and a "Recalculer avec le tarif actuel" action with a before / after preview.
- **Custom price**: the super-admin can type a negotiated yearly price instead (e.g. launch offer 99 000 DA the first year if paid upfront); it is flagged as custom and shown as such everywhere. The private admin note says why (contract, what was promised).
- **Limits block adding, never remove.** Bought quantities are limits. Reaching one refuses the next creation with `PLAN_LIMIT_REACHED` and a message "contactez-nous pour agrandir votre offre"; nothing is billed automatically. Lowering a quantity below current usage is allowed but keeps every row readable and usable; the admin sees the usage warning first.
- **Taking a module away never deletes data** (existing feature guard): the admin sees, before saving, what the company loses and how many rows it has there (e.g. "DRH : 14 employés, 3 bulletins") and confirms.
- **Money**: `Decimal(14,2)` through `packages/shared/money`; the yearly price is computed in one shared function and shown the same way everywhere. MRR = yearly / 12, computed with decimal.js, rounded once for display.

### What is counted (shared constants, one place)
- **Trucks**: warehouses with `type = VEHICLE`, active and not deleted.
- **Dépôts / magasins**: warehouses with `type IN (MAIN, SECONDARY)`, active and not deleted.
- **Office users** (`OFFICE_ROLES` in `packages/shared`): `OWNER, MANAGER, STOREKEEPER, SUPERVISOR, AREA_MANAGER`, not deleted.
- **Field users** (`FIELD_ROLES`): `SELLER, LIVREUR, PREVENDEUR`. Free up to `fieldUsersPerVehicle × trucks bought` (default 2 per truck: a vendeur and a livreur). **Beyond that free allowance, each extra field user takes an office seat** (paid like an office user). So a grossiste on Essentiel with 0 trucks and 2 counter vendeurs uses 2 office seats; a distributor with 4 trucks has 8 free field users, the 9th takes an office seat. One check on user create, role change and restore: `office users + max(0, field users − free field allowance) ≤ officeUsers bought`.
- Products and documents per month: **no limit** any more. AI assistant: `aiQuestionsPerMonth` from the grid (default 1 000).
- `assertMobileSeat` (phone seats of `maxMobileSellers`) is retired: phone access stays behind the `MOBILE_APP` module, and the number of field and office accounts is already limited at creation. Keep the error code in `errors.ts` (old clients), stop throwing it.

### Effective offer (shared, pure, unit-tested)
`packages/shared/src/offer.ts`:
- `PackageGrid` type: `baseYearlyPrice, includedWarehouses, includedOfficeUsers, includedVehicles, vehicleYearlyPrice, extraOfficeUserYearlyPrice, extraWarehouseYearlyPrice, fieldUsersPerVehicle, aiQuestionsPerMonth`.
- `PackageQuantities`: `{ warehouses, officeUsers, vehicles }` (what the company bought, each ≥ the included amount of the base).
- `computeYearlyPrice(grid, qty)` → `{ base, vehicles, officeUsers, warehouses, total }` (each line = extra count × unit price; the breakdown is shown to the admin and the tenant).
- `effectiveLimits(qty, grid)` → `{ warehouses, officeUsers, vehicles, freeFieldUsers: vehicles × fieldUsersPerVehicle, aiQuestionsPerMonth }`, and `seatsUsed(officeCount, fieldCount, limits)` = office + overflow of field users (the one rule above).
- `monthlyEquivalent(yearly)` for MRR.
- `effectiveFeatures` stays as it is (edition + grants − revokes).
- `PACKAGE_TRIAL` constant (code, not DB): a new company's 30-day trial = **1 dépôt + 1 magasin (2 warehouses), 1 office user (the owner), 0 trucks**, price 0. The super-admin can raise any of them on a trial company (e.g. add 2 trucks so a distributor can test the field app).

### Schema (one migration, expand only)
- New platform table `package_prices`: one row per `Edition` (primary key `edition`), the `PackageGrid` columns (`Decimal(14,2)` for prices, `Int` for counts), `updatedAt`. The migration inserts the four rows with the default table above for every edition; the seed upserts them (idempotent), like `edition_prices` today.
- `subscriptions` gains: `vehicles Int NOT NULL DEFAULT 0`, `officeUsers Int NOT NULL DEFAULT 3`, `warehouses Int NOT NULL DEFAULT 1`, `yearlyPrice Decimal(14,2) NOT NULL DEFAULT 0`, `priceIsCustom Boolean NOT NULL DEFAULT false`, `adminNote VarChar(1000)?` (private, never in a tenant DTO).
- Data step in the same migration: for every existing subscription set the quantities to **max(current usage, included)** (so no company is blocked the day of the deploy) and `yearlyPrice` from the grid of its edition; free companies keep `isFree` and are skipped by limits as today.
- **Plans are retired in code, kept in the DB** (expand / contract, AGENTS.md §7): `Subscription.planId` and `SubscriptionPayment.planId` stay NOT NULL. Insert one hidden plan `code = 'PACKAGE'` (all limits null, price 0, `active = false`); new trials and every subscription the admin edits point to it. No code reads `plan.monthlyPrice` or `plan.max*` any more. `edition_prices` is no longer read either. Write a contract SQL in `apps/api/prisma/contract/phase-38/` (drop `edition_prices`, the old plan rows' use, `Plan.max*` columns) that is **not** shipped in this phase.
- `SubscriptionPayment` is unchanged; the admin records a yearly payment as `months = 12` (default the form to 12 and the amount to the company's `yearlyPrice`).

### API
- Super-admin (`@AdminController`, existing guard + TOTP session):
  - `GET /admin/package-prices`, `PATCH /admin/package-prices/:edition` (audited). The response says how many companies are on an older price for that edition.
  - `PATCH /admin/tenants/:id/subscription` (existing) gains `vehicles`, `officeUsers`, `warehouses`, `customYearlyPrice` (a price, or `null` = computed from the grid), `adminNote`, and keeps `edition`, `status`, `isFree`, grants / revokes. `POST /admin/tenants/:id/subscription/preview` returns the diff before saving: price before / after with breakdown, quantities vs current usage (warn when below), modules gained / lost with row counts.
  - `POST /admin/tenants/:id/subscription/reprice` (recompute from the current grid, audited, with the same preview).
  - `GET /admin/tenants/:id/usage`: trucks, dépôts, office users, field users (each with its limit), products, documents this month, AI questions this month, last login, last validated document, and per module a row count (cheap `count`s in parallel, under 500 ms).
  - `GET /admin/overview`: companies by status and edition, **MRR and ARR** (Σ `yearlyPrice` of ACTIVE non-free companies), total trucks sold, trials ending in 7 days, companies at a limit, companies inactive for 14 days. Computed on the fly, no cache table.
  - `GET /admin/features`: the module catalogue with the editions that include each one and how many companies have it on.
- Tenant side:
  - `BillingService.assertCanAdd` gains resources `vehicles`, `warehouses`, `seats` (office users + field-user overflow) and reads `effectiveLimits` (never `plan.*`). Callers: warehouses create / reactivate (by type), users create / role change / restore. Same subscription row lock as today, so two concurrent creations cannot both take the last slot. The `products` limit check goes (no limit).
  - `createTrial` uses the `PACKAGE` plan and `PACKAGE_TRIAL`. Registration still maps activity → edition.
  - `GET /billing/subscription` (the tenant summary) returns edition, modules, quantities with usage, the yearly price with its breakdown (or "prix négocié" when custom), period end. Never the admin note.
- Error codes in `packages/shared/errors.ts` for any new refusal (e.g. `PACKAGE_QUANTITY_INVALID`); reuse `PLAN_LIMIT_REACHED` for limits with `details.resource` in `vehicles | warehouses | seats`.

### Web
Follow [`docs/ui.md`](../ui.md) (the admin is used from a phone too): 360 px, `ResponsiveDialog`, card lists below `md`. Load the UI skills before building, audit at the end. All strings in `ar`, `fr`, `en`.
- **Tableau de bord plateforme** (`/admin`): the overview figures as cards (MRR, ARR, trucks sold, trials ending, at limit, inactive), each a link to the filtered companies list.
- **Tarifs** (`/admin/tarifs`): one card per edition with its grid, edit in a dialog, a live example ("1 dépôt, 3 utilisateurs, 4 camions = 112 000 DA / an") from the shared function.
- **Fiche société** (`/admin/societes/[id]`), new or changed sections:
  - *Offre*: edition, quantities (trucks, office users, dépôts) with steppers, the price breakdown, "prix négocié" toggle with an amount, "tarif actuel différent" badge + "Recalculer", diff preview → confirm.
  - *Modules*: three states per module (*selon l'édition* / *activé* / *désactivé*), effective result shown, lost-data counts before saving.
  - *Utilisation*: usage bars against limits and last activity.
  - *Note interne* (private) and *Historique* (platform audit rows for this company, cursor pagination).
- The companies list replaces the plan column with "camions / utilisateurs / prix annuel".
- **Tenant "Abonnement"** (`/parametres/abonnement`): modules of the edition, the three quantities with usage bars, free field users (2 per truck) and seats used, the yearly price and breakdown, and "Pour ajouter un camion ou un utilisateur, contactez-nous". The limit-reached error in the truck / user / dépôt forms shows the same message.

### Tests
- Unit (shared): `computeYearlyPrice` (base only; 4 trucks → 40 000 + 72 000 = 112 000; extra users and dépôts; decimals in a grid price), `seatsUsed` (0 trucks: sellers take seats; 1 truck: 2 free, overflow takes seats), `monthlyEquivalent` rounding, quantity schema (below included refused, negative refused), role lists cover every `Role` exactly once (office or field).
- Integration (API, real DB):
  - migration data step: an existing company above the included amounts keeps working (quantities = usage);
  - limits: with 2 trucks bought the 3rd truck is refused, 2 concurrent creations cannot both take the last slot; a 4th office user refused at 3; with 0 trucks a SELLER takes an office seat; with 1 truck 2 field users are free and the 3rd takes a seat; checked on create, role change and restore; lowering a quantity below usage keeps every row readable and editable;
  - price: set quantities → frozen `yearlyPrice`; editing the grid does not change it; reprice changes it and is audited; custom price shows in the tenant summary and in MRR; free companies excluded from MRR;
  - trial: a new registration gets the `PACKAGE` plan, 2 warehouses, 1 office user, 0 trucks;
  - modules: revoking hides routes (feature guard) and keeps rows; re-granting brings them back;
  - only a TOTP super-admin reaches `/admin/*`; a tenant OWNER token is refused; the admin note never appears in a tenant DTO; the usage endpoint counts only the target company's rows.
- Playwright mobile: `/admin/tarifs`, fiche société *Offre* / *Modules*, tenant `/parametres/abonnement` at 360 and 393 px (`ar` and `fr`), no horizontal overflow.
- Playwright (`web.spec.ts`): admin sets 1 truck on the demo company → company creates a truck OK, a second one shows the "contactez-nous" message.

### Not in this phase
Announcements / maintenance banner, package templates, online payment (CIB / Edahabia / BaridiMob), automatic invoices to tenants, several super-admin roles, a public pricing page, per-tenant data export / deletion, status page. List them under "Parked ideas".

### Definition of done
AGENTS.md §10. Summary ends with What / How to test manually (staging first: check every test company still works after the data step, then manual production deploy) / Decisions / Next phase.
