# Phase 47 — Debvora works without a connection

Read AGENTS.md first, then `docs/domain.md` (sales, versements, géolocalisation) and `docs/fiscal/dossier-technique.md`. Use `/graphify` to find the files each step touches, then open only those. Start from up-to-date `main` (this prompt was checked against `7199d78`). Replaces M5 of phase 39.

One Claude Code session per PR (`/clear` between them). Plan mode first, implement once the plan matches this prompt. **Never point a test at production.**

## Goal
In the morning, on the dépôt's Wi-Fi, the phone downloads the day. After that the vendeur or livreur works the whole day with no connection, or a weak one. Every operation is kept on the phone and sent by itself when the network is back: **saved once, never lost, never silently dropped**.

## Decisions of the owner (do not reopen)
1. Full offline day: catalogue, prices, clients, truck stock and tournée are downloaded in the morning.
2. Works offline: van sale (BL), versement, visit, delivery of a commande, pré-vente commande. **Needs a connection**: cancel, avoir, chargement / déchargement, new client, everything of the superviseur and magasinier.
3. The BL number is given by the **server** when the sale arrives. The document date is the real day of the sale: today, or yesterday with the automatic reason `Saisie hors ligne le JJ/MM/AAAA à HH:MM`. From the evening the app warns about unsent operations; an operation unsent for **20 h** blocks new sales until it is sent.
4. The client gets a **Bon provisoire** with a local reference (`HL-…`): not a facture, no BL number.
5. Stock, plafond or price changed meanwhile: the server **accepts** the operation (the goods are gone), keeps the phone's price, flags it and alerts the superviseur and the owner.
6. Weak connection: sending runs in the background; the vendeur never waits on a spinner. Three marks: ⏳ en attente, ✓ envoyée, ⚠ à vérifier (with the server's message).
7. The bon can be printed with no connection (PR 3 for the PDF, PR 4 for the Bluetooth printer).

The Bon provisoire was confirmed by the owner on 22 December 2026: no BL number per truck, the numbering does not change.

Printer chosen by the owner the same day: **Bluetooth, 80 mm** paper. Target model: **Xprinter XP-P810 / P810B** (ESC/POS, Bluetooth + USB, 576 dots per line, 203 dpi, battery; from seller pages, not tested). Test PR 4 on the real one. It blocks nothing in PR 1 to 3.

## What exists (check it, then build on it)
- `apps/mobile/lib/core/network/money_action.dart`: `MoneyRequest` freezes body + Idempotency-Key, `MoneyDoubt` says what is known. **In memory only.**
- `sale_basket_cubit.dart` prices every basket with `POST /pricing/preview`: offline needs a local pricing engine.
- API: `sale-workflow.service.ts` (`quick`, `deliverOrderInTx`, `validateSteps`, `checkDate`), `payments.service.ts`, `visits.service.ts`, `orders.service.ts`, `geo-check.service.ts` (`LATE_SYNC` after 2 h), `stock.service.ts` (`negativeStockMode`), `client-account.service.ts` (`checkCreditLimit`), `pricing.service.ts`, `packages/shared/src/promotions.ts`.
- `idempotency.service.ts` compares the whole body: a resend must be byte-for-byte the same data. A key can be released after a commit when the server fails late, so the key alone is not enough (see `offline_operations`).
- No local database in the app: only `shared_preferences` and secure storage.

---

## PR 1 — The day on the phone (`phase-47-o1-day-download`)

### API: `GET /sync/*` (module `sync`, read only, field roles)
Datasets: `catalog` (products, units, barcodes, brand, category, TVA, prices per level, packaging), `promotions` (live today and in the next 2 days), `clients` (the user's scope: code, name, phone, address, legal IDs, price level, sector, plafond, balance, GPS point), `day` (truck, truck stock, today's and tomorrow's tournée, deliveries assigned to him with their lines), `settings` (company name and legal IDs for the bon, `assujettiTva`, `creditLimitMode`, `negativeStockMode`, max discount, the geo settings, the user's permissions).
- **Whole dataset with an `ETag`** (304 when unchanged), paged by id. No `since` cursor: a balance, price or access change does not touch the row's `updatedAt`, so a delta would miss it.
- Every page carries the dataset's version; if it changed between two pages, the phone restarts that dataset.
- Same scope rules as the existing lists (reuse the services, no new SQL on another module's tables). **No cost, margin or CUMP, ever.**
- `day` also returns, for this device, the refs of the offline operations already recorded, so the phone does not subtract them from the stock twice.
- Budget: 1 000 products + 2 000 clients in under 2 s on the API and under 1.5 MB gzipped. Put the measured figures in the PR.

### App
- Add `drift` + `drift_flutter` (SQLite). One database **per tenant and user**, in the app's private folder. Turn off Android backup of app data. Versioned schema with a migration test: an app update must never lose an unsent operation.
- Download when the app opens with a connection, on "Préparer ma journée" and after each chargement. Write into staging tables, swap in one transaction: a cut download leaves yesterday's data whole.
- Today, clients, client page, catalogue, barcode scan, truck and deliveries read the local database. Show "Données de 07:42". Screens that need the network say so plainly.
- Selling offline needs a complete download less than 24 h old; else explain what to do.
- Balance shown offline = downloaded balance + this phone's unsent operations. Truck stock = downloaded stock − this phone's unsent sales and deliveries.
- **Local pricing engine in Dart** (level price, unit, remise, promotions, free units, TVA, totals), same rounding as `packages/shared`. Golden vectors: a script in `packages/shared` writes `pricing-vectors.json` from the real TypeScript functions (at least 200 baskets, each promotion type, discount limits, TVA on and off); the Dart test must match every centime, and a check fails when the file is stale.

**Accept**: airplane mode after a download: open every screen above, search a client, scan a product, price a basket with a promotion to the same centime as the API.

---

## PR 2 — The queue (`phase-47-o2-outbox`)

### API
**Table `offline_operations`** (append-only trigger like `stock_movements`, RLS): `tenantId`, `deviceId`, `seq`, `ref`, `kind` (SALE, PAYMENT, VISIT, ORDER, DELIVERY), `userId`, `capturedAt`, `receivedAt`, `refType`, `refId`, `flags[]`, `expectedTtc`. Unique `(tenantId, deviceId, seq)` and `(tenantId, ref)`. Written in the **same transaction** as the document.
- Same `ref` again → return the existing document, even if the idempotency key was lost. A `ref` that comes back with different contents → `OFFLINE_REF_REUSED`, never a second document.

**Optional field `offline`** on `POST /sales/quick`, `/payments`, `/visits`, `/orders`, `/orders/:id/deliver`: `{ deviceId, seq, ref, capturedAt, expectedTtc? }`. Accepted only from a NATIVE session with a field role. Without it, nothing changes for the web and for older apps.

**Header `X-Offline-Issued: 1`**: the bon was given to the client, the goods are gone. It is a header so that the body, and its idempotency hash, stay identical between the first try and the later ones. Without it, a refusal (plafond, stock, price) is a normal refusal: the vendeur is still in front of the client and corrects the basket. With it:

| Case | What the server does |
|---|---|
| Truck stock too low, mode BLOCK | Accepts, flag `STOCK` |
| Over the plafond, mode BLOCK | Accepts, flag `CREDIT`; does **not** set `creditOverride` (no manager decided it) |
| Price, promotion or TVA changed | Keeps the phone's, flag `PRICE`, stores today's list price |
| Vendeur's remise above his right | Accepts, flag `DISCOUNT` |
| Phone's total ≠ total recomputed from the phone's own lines | Refuses `OFFLINE_TOTAL_MISMATCH` (a bug: the paper and the document would differ) |
| Geo note missing, too far, position missing | Accepts with the GeoCheck, flag `GEO` (the phone already asked, see below) |
| Client or product archived since | Accepts, flag `ARCHIVED` |
| Commande already delivered, cancelled or given to someone else | Refuses: a person must decide |
| Unknown client, access removed, subscription read-only | Refuses, the phone keeps it |

**Date** (extend `checkDate`, only with `offline`): the Algiers day of `capturedAt` = today → today; yesterday in the same year → yesterday with the automatic reason; older, or across 31 December → dated **today**, flag `LATE`, with "Vente hors ligne du …" printed on the BL. Never refuse for the date: a sale that happened must be recorded. `capturedAt` more than 5 minutes in the future → use the server's time, flag `CLOCK`. The versement keeps the server's date as today, and prints "Encaissé hors ligne le …".

Numbering, the hash chain, ledgers, stock movements and audit are the **same code path** as an online sale. No second sale service.

**Alerts**: `GET /offline-operations` (scope: superviseur = his team, owner and manager = all) with a filter "à vérifier", an append-only "Vu" per operation, and one line in the dashboard's "À faire aujourd'hui". A hole in a device's `seq` shows as "HL-…-000015 non reçue".
**`POST /offline-operations/rejected`**: the phone reports an operation the server refused, with its contents, so the office sees it even if the phone is lost. It creates no document.

### App
- **One path for the five operations, online or not**: write the operation to the local queue (frozen body, key, ref, `seq`), then send it. This also fixes "the app was killed while saving". Migrate `MoneyRequest` users to it and keep their tests.
- With a connection, wait up to **6 s** for the answer: it arrives → the normal BL screen with its number; it does not → Bon provisoire, and sending goes on in the background with `X-Offline-Issued`. Write in the local database that the bon was issued **before** showing or printing it.
- `ref` = `HL-<4 characters of the device>-<seq on 6 digits>`; `seq` only grows, is per device and is given in the same local transaction as the operation.
- **Order**: oldest first. An operation that depends on another waits for it (a visit for its sale, a commande's confirm for its creation, using the id the server returned). An operation ⚠ stops only those that depend on it.
- **Sending**: when the network returns, when the app comes back to the front, every minute while something waits, and in the background with `workmanager` (Android decides the moment: do not promise it). Growing pauses, longer timeout. `connectivity_plus` is a hint only: the proof is an answer from the API.
- An issued operation **cannot be edited or deleted**. A mistake is corrected after sending, by the existing cancel or avoir. Say this on the screen.
- **Before issuing offline**, check on the phone what the server would check online: truck stock and plafond (per the company's mode, with unsent operations counted), remise limit, and position. GPS works without network: if the position is required and missing, refuse; if a note is needed, ask for it now. Comptoir sales stay fully paid.
- **Clock**: store the difference with the server's clock at each contact and use it for `capturedAt`; if the phone's clock went back, ask to fix the time first.
- **20 h rule** on sales, versements and deliveries: blocks new sales, never versements or visits. Reminder from 17:00.
- **Session**: a rejected refresh sends to login but keeps the queue; it resumes when the same user signs in. Logout with unsent operations is refused with "Envoyez d'abord". Another user on the same phone gets his own database. A forced app update first lets the queue go out.

### Tests (real Postgres)
Each of the five operations: happy path, replay with the same key, replay with the same `ref` and a new key, two sends at once, tenant isolation. Each row of the table above. Date: today, yesterday, two days ago, 31 December to 1 January, clock ahead. Numbers stay without gaps when 3 devices send 50 sales at once; `fiscal:verify` and `reconcile` stay clean. `offline` from the web → refused. Dart: app killed at each step (before send, during, after the answer), dependent operations, access refused, schema migration with a full queue.

---

## PR 3 — Screens, bon and the full day (`phase-47-o3-screens-print`)
- **Mes opérations**: today's list with ⏳ ✓ ⚠, amount, client and time; "Envoyer maintenant"; for ⚠ the message in plain words and who to call. A small counter on Today, visible on every tab root.
- **Bon provisoire** made **on the phone** with `pdf`, printed through `printing` (Android's print window: Wi-Fi or USB printers) and shared as a file. In French like every printed document; embed a font that draws Arabic names correctly. Contents: company and its legal IDs, `BON PROVISOIRE N° HL-…`, date and time, vendeur, truck, client, lines (designation, quantity, unit, price, remise, free units), HT / TVA / TTC, paid, rest, amount in words, and "Document provisoire. Le bon de livraison numéroté est établi à la synchronisation." The words *facture* and *BL-* never appear on it.
- Same for a versement: `REÇU PROVISOIRE N° HL-…`.
- When the operation is sent: the BL screen shows its real number and "Bon provisoire HL-…", and the API's BL and reçu PDF print `Réf. hors ligne : HL-…`. The office can search a sale by its HL reference.
- Web: page "Opérations hors ligne" (list, flags, "Vu", missing numbers). Séance / caisse close: warn when that vendeur's phone announced unsent operations or a number is missing, since the expected cash is then incomplete.
- Update `docs/domain.md`, `docs/architecture.md`, `docs/fiscal/dossier-technique.md` and the engagement draft: how a sale is kept before it has a number, that it cannot be edited or deleted, when it enters the journal. List this in the PR for the lawyer.
- ar / fr / en, 360 px, dark mode, big buttons, icon + word.

**Accept, on a real Android phone against staging**: download at the dépôt, airplane mode, 10 sales, 3 versements, 5 visits, 2 deliveries, 2 commandes, print two bons, kill the app twice, restart the phone, reconnect. Result: exactly those documents, no duplicate, correct balances, stock and expected cash, numbers without gaps, `reconcile` and `fiscal:verify` clean. Then a weak network (2G with loss): the vendeur never waits more than 6 s.

---

## PR 4 — Bluetooth ticket printer (`phase-47-o4-bluetooth-print`) — 80 mm; start once the owner has the printer
ESC/POS over Bluetooth, 80 mm paper (usually 576 dots wide: check it on the model). Pair once in Settings, then "Imprimer" on the bon, the reçu and a sent BL. Print the ticket as an **image** (Arabic names do not print reliably with the printer's own characters). Printer off or out of paper: a clear message and "Réimprimer"; a printing failure never touches the sale. A reprint says DUPLICATA. Test on the real printer.

---

## Order of release
API first (staging, then production), then the APK. Company setting `offlineModeEnabled`, default **off**: turn it on for the staging company, then for one client with one or two trucks, watch a week, then the others. Expand-only migrations.

## Limits to write in the PR and tell the client
- A phone lost, reset, or an app uninstalled before sending loses what was not sent. The client's paper and the missing `HL` number are then the only trace.
- Two phones on the same truck without network do not see each other's sales: the truck can go below zero (flag `STOCK`).
- A plafond is checked against the morning's balance.

## Not in this phase
Offline on the web, new client offline, offline cancel or avoir, chargement offline, iOS background sending.

End each PR with: What / How to test / Decisions / Next. Name every new dependency with its reason (22 December 2026 versions: `drift` 2.36, `drift_flutter` 0.3, `pdf` 3.14, `printing` 6.0, `workmanager` 0.10; check they build together with the project's Flutter).
