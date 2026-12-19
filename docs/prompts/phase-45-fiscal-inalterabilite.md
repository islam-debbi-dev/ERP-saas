Read AGENTS.md first, then docs/architecture.md (tenancy, RLS, audit, ledgers) and docs/domain.md (sales, avoirs, versements, numbering). Use the `/graphify` graph to find the files each step touches, then open only those. Background, law and gap list: `docs/fiscal/audit-inalterabilite-2027.md`.

# Phase 45 — Inaltérabilité fiscale 2027 (art. 51 bis CTCA)

From **01/01/2027**, a grossiste liable to TVA who records sales **without facture** (BL, vente comptoir) in software must show an **engagement de l'éditeur** (or a certificate) that the software guarantees **inaltérabilité, sécurisation, conservation et archivage** of the data. No engagement = **500 000 DA per software** for the client, again after 60 days (PLF 2027 art. 115 bis). The editor (us, Debvora) must also hand the DGI the data, processing and documentation on request (art. 51 sexies CPF), and data must stay readable until the end of the 6th year.

Debvora will sign the engagement only **after F1, F2 and F3 are in production** and a lawyer has read it. So this phase must make every sentence of the engagement draft (`docs/fiscal/engagement-editeur-debvora-BROUILLON.md`) true.

## Owner's decisions (islam, 2026-12-18)

1. **Date of a document**: the server's Algiers day at validation. Backdating allowed **only to yesterday**, with a **mandatory reason**, logged and printed on the document. Never a future date. Never across a year boundary.
2. **Cancellation** creates a **new numbered document `ANN-YYYY-000001`**, dated today, that names the cancelled document, its amounts in negative, the reason and who. The original stays exactly as it was (only its status flag shows "annulé").
3. **A validated sale can be cancelled only the same Algiers day it was validated.** After that day: an **avoir** (retour) dated today; the figures of past days never change.
4. **Keep data 10 years** (the law asks 6; Code de commerce 10), also after a company stops its subscription.
5. Engagement signed after F1–F3 are in production + lawyer review (not code).

## Defaults chosen by Claude (tell islam in the PR "Decisions"; he can change them)

- **Versements**: same rule as sales. Cancel the same day (current rules); after that day, only with `PAYMENT_CANCEL`, and the cancellation is also an `ANN-` document dated today (a versement typed on the wrong client must still be fixable). A bounced cheque stays as now (`BOUNCED`, dated today).
- **Facture made from BLs**: same day cancel only, like any sale; after that, avoir.
- Hash chain is per `(tenant, docType, year)`, the same key as `document_sequences`, so it reuses the row lock already taken by numbering (no new contention).

## Rules for the whole phase

- Expand-only migrations, backward compatible with the deployed API (AGENTS.md §7). No data deleted, no ledger row updated.
- One DB transaction per business operation: the journal line, the `ANN-` document, the audit log are written **in the same transaction** as the sale / cancel / avoir / versement.
- Money as `decimal.js` strings, never floats. Hash input uses canonical strings (see F3).
- Every new error code in `packages/shared/errors.ts`; every new UI string in `ar`, `fr`, `en`. Printed documents stay in French.
- Tests: integration against the real Postgres test DB (happy path, idempotent replay, concurrency, tenant isolation) for every path you touch. Never weaken an existing test; if one breaks because it backdates or cancels an old sale, change the test's data to follow the new rule and say so in the PR.
- Deploy: merge = CI + staging; production is a manual run (Actions > Deploy). `deploy.sh` runs migrations. Check each migration on staging first.

Four PRs, in order, each on its own branch from up-to-date `main`. Start each one in a fresh session with this prompt and the PR name.

---

## PR F1 — Lock validated documents in the database (`phase-45-f1-db-lock`)

Goal: even a bug, a backfill script or someone with SQL access through the app role cannot change or delete a validated sale, its lines, an avoir or a versement. Today only the ledgers and `audit_logs` have such triggers (see `…_init`, `…_clients`, `…_stock`, `…_treasury`, `20261208090000_payment_allocations_append_only` for the pattern).

### Read first
`apps/api/prisma/schema.prisma` (`Sale`, `SaleLine`, `SaleReturn`, `SaleReturnLine`, `Payment`), `apps/api/src/sales/sales.service.ts` (`update`, `reassignSeller`), `apps/api/src/sales/sale-workflow.service.ts` (`validateInTx`, `cancel`, `createReturn`, `invoiceFromBls`), `apps/api/src/payments/payments.service.ts` (cancel, bounce, collector, `cancelForSaleInTx`), `apps/api/src/tournees/orders.service.ts` (BL from a commande), `apps/api/src/treasury/treasury-backfill.service.ts:161`, `apps/api/src/stock/unit-backfill.service.ts:111`, `apps/api/src/prisma/tenant-extension.ts` (`APPEND_ONLY_MODELS`).

### Build
One migration `…_fiscal_lock` with PL/pgSQL triggers (`BEFORE UPDATE OR DELETE`, `RAISE EXCEPTION` with a clear message, `ERRCODE` so the API maps it):

1. **`sales`**
   - `DELETE`: refused when `OLD.status <> 'DRAFT'`.
   - `UPDATE` when `OLD.status = 'VALIDATED'`: allowed **only** if every column other than this allow-list is unchanged (`IS NOT DISTINCT FROM`):
     - `status` `VALIDATED → CANCELLED` together with `cancelReason`, `cancelledAt`, `cancelledBy` going from null to not null;
     - `invoiceId` (grouping BLs in a facture and un-grouping on facture cancel);
     - `sellerId`, `supervisorId`, `areaManagerId`, `supervisorZoneId`, `areaZoneId`, `teamFrozenAt` (seller reassign, not fiscal);
     - `warehouseId` only from null to not null (old rows, backfill);
     - `version`, `updatedAt`.
   - `UPDATE` when `OLD.status = 'CANCELLED'`: refused (except `updatedAt`/`version` no-op).
   - Write the allow-list as a comparison of `to_jsonb(OLD) - allowed` vs `to_jsonb(NEW) - allowed` so a column added later is **locked by default**. Add a comment in `schema.prisma` above `Sale` saying so.
2. **`sale_lines`**: `UPDATE`/`DELETE` refused when the parent sale is not `DRAFT`. `INSERT` refused when the parent sale is not `DRAFT`. `invoiceFromBls` creates the facture `VALIDATED` then inserts its lines: change it to insert the sale as `DRAFT`, insert the lines, then set `VALIDATED` (same transaction, same numbering), so this rule holds. Check `orders.service.ts` and `quick` for the same order of writes.
3. **`sale_returns`, `sale_return_lines`**: append-only (no `UPDATE`, no `DELETE`), like `stock_movements`.
4. **`payments`**: `DELETE` refused. `UPDATE` allowed only on: `status` `VALID → CANCELLED` (+ `cancelReason/cancelledBy/cancelledAt` null → set), `VALID → BOUNCED` (+ `bounceReason/bouncedBy/bouncedAt`), `collectedBy`, `cashAccountId` and `warehouseId` only from null to not null (backfills), `version`, `updatedAt`. Same `to_jsonb` technique.
5. Add `SaleReturn`, `SaleReturnLine` to `APPEND_ONLY_MODELS` in the tenant extension.
6. Map the trigger's SQLSTATE to `AppException(DOCUMENT_LOCKED, …)` (new error code, 409) in the global Prisma error handling, so a bug shows a clean error, not a 500.
7. Start `docs/fiscal/dossier-technique.md` with a section "Verrouillage en base" listing each trigger and its allow-list (this file grows in F2–F4; it is what we hand the DGI).

### Tests (`apps/api/test/…fiscal-lock…`)
- Raw SQL through the app's Prisma client (role `erp_app`): `UPDATE sales SET "totalTtc" = …` on a validated sale → error; same for `documentDate`, `number`, `clientId`, `clientSnapshot`; `DELETE` a validated sale → error; update/delete/insert a line of a validated sale → error; update/delete a `sale_returns` row → error; `UPDATE payments SET amount` → error.
- Every existing flow still passes: draft edit, validate, quick sale, BL from commande, facture from BLs (+ cancel of that facture un-grouping BLs), cancel, avoir, seller reassign, collector reassign, payment cancel, bounce, treasury and unit backfills on old rows.
- Locked by default: in a test, add a temporary column to `sales` inside a rolled-back transaction, set it on a validated sale → refused.

### Done when
`pnpm lint && pnpm typecheck && pnpm test && pnpm build` green, migration applied on staging, a manual `UPDATE` on staging DB refused (paste the error in the PR).

---

## PR F2 — Document date, same-day cancel, version (`phase-45-f2-date-rules`)

### Build
1. **Document date** (`packages/shared/src/schemas/sales.ts` `documentDate`, `sales.service.ts` create/update, `sale-workflow.service.ts` validate / quick / `invoiceFromBls`, `orders.service.ts`):
   - At **validation** the API checks `documentDate` against the Algiers day of the server clock (`ClockService`): equal = OK; yesterday = OK only with `backdateReason` (new optional field, 3–255 chars, required in that case, error `BACKDATE_REASON_REQUIRED`); anything else (older, future, or yesterday in another year) = `DOCUMENT_DATE_NOT_ALLOWED`. Drafts may hold any date, the check is at validation. Same check for purchases is **out of scope** (park it).
   - New columns `sales.backdateReason` (varchar 255, null) and `sales.backdatedBy`; audit log `SALE_BACKDATED`. Printed BL/facture shows "Date du document : … (saisie le …, motif : …)" when backdated.
   - Web and Debvora app: the date field defaults to today and offers only today / yesterday; yesterday opens the reason field. 360 px, ar/fr.
2. **Same-day cancel** (`sale-workflow.service.ts` `cancel`):
   - A `VALIDATED` sale (BL, facture, comptoir) can be cancelled only if `algiersDay(validatedAt) === algiersDay(now)`. Else `SALE_CANCEL_DAY_PASSED` with `details.hint = 'AVOIR'`. Drafts can still be abandoned any time (they have no number).
   - The web and the app hide "Annuler" after the day and show "Faire un avoir" instead.
   - **Avoir on a counter sale** (`clientId = null`) must give the cash back: check `createReturn`; if it does not create a cash movement out of the cash account the sale's payment went in, add it (reuse how `cancel` reverses cash, `payments.reverseCashInTx`). A full avoir of a sale must leave stock, client account, cash and packaging exactly as a cancel would.
   - Payments: keep today's rule; after the day only `PAYMENT_CANCEL` (already so). F3 adds the `ANN-` document.
3. **Software version**: the API already knows `SENTRY_RELEASE` (= `APP_TAG` in `infra/deploy/compose.yml`). Rename the meaning to `APP_VERSION` (keep reading `SENTRY_RELEASE` as fallback), store it as `softwareVersion` (varchar 40) on every validated `Sale`, `SaleReturn`, `Payment`, and show it in Paramètres > À propos and in the footer of printed documents ("Debvora vX").
4. `dossier-technique.md`: sections "Date des documents", "Annulation et avoir", "Version du logiciel".

### Tests
Validate today ✔; yesterday without reason ✖; yesterday with reason ✔ (printed, audited); 2 days back ✖; tomorrow ✖; Jan 1st with Dec 31 ✖ (fake clock). Cancel same day ✔; cancel next day ✖ (fake clock); full avoir next day restores stock / account / cash, counter sale included; idempotent replay of each; tenant isolation unchanged. Update every existing test that backdates or cancels an older sale (say which in the PR).

---

## PR F3 — `ANN-` documents, hash-chained fiscal journal, closures (`phase-45-f3-fiscal-journal`)

### Data (migration `…_fiscal_journal`, all append-only by trigger + `APPEND_ONLY_MODELS`, RLS like the other tenant tables)
1. `DocType` gets `ANN`. Table **`cancellations`**: `id, tenantId, number (ANN-YYYY-000001), targetType (SALE|PAYMENT), targetId, targetNumber, targetDocType, documentDate (today), totalHt, totalTva, totalTtc, timbre, amount (payments) — all negative, reason, createdBy, createdAt, softwareVersion`. Sale cancel and payment cancel (`payments.service.ts`, both the direct cancel and `cancelForSaleInTx`) create it in the same transaction. A sale cancel that also cancels its payments creates one `ANN-` per document. Printable (French template "Annulation", references the original, "ANNULÉ" stamp on the original stays).
2. Table **`fiscal_journal`**: `id, tenantId, docType, year, seq (1..n per tenant+docType+year), kind (SALE_VALIDATED | RETURN | PAYMENT | CANCELLATION | CLOSING), refId, number, documentDate, businessDay (Algiers day of createdAt), clientId, totalHt, totalTva, totalTtc, timbre, amount, paymentMode, softwareVersion, createdAt, prevHash char(64), hash char(64)`, unique `(tenantId, docType, year, seq)`.
   - Written in the same transaction, **right after** `DocumentNumberingService.next` (the `document_sequences` row is already locked, so the chain head for that `(tenant, docType, year)` is safe). Put the code in a new `FiscalJournalService` in `apps/api/src/documents/`, called from validate, quick, BL from commande, invoiceFromBls, createReturn, payment create, cancellations.
   - `hash = sha256_hex(prevHash + '|' + canonical)` where `canonical` is the fields above joined by `|` in a fixed documented order: amounts as fixed-scale strings (`toFixed(2)`), dates `YYYY-MM-DD`, timestamps ISO UTC with ms, null as empty. First line of a chain: `prevHash = '0' * 64`. Document the exact format in `dossier-technique.md` so the DGI can recompute it with any tool.
   - Also store `hash` on the document row (`sales.fiscalHash`, `sale_returns.fiscalHash`, `payments.fiscalHash`, `cancellations.fiscalHash`) and print its first 8 characters on the document ("Empreinte : 3fa9c21b").
3. Table **`fiscal_closings`**: `id, tenantId, period (DAY|MONTH|YEAR), periodStart, periodEnd, totals per docType (count, HT, TVA, TTC, timbre), cancellations total, returns total, payments by mode, lastSeq per chain (json), cumulative grand total since start (perpetual), prevHash, hash, signature?, createdAt`, unique `(tenantId, period, periodStart)`. Its own chain per tenant.
   - **Day D is closed at 00:10 on D+2** (Algiers), because a document may still be backdated to D during D+1. Month M closed on day 2 of M+1 after the daily closures; year Y on Jan 2 of Y+1. A job in the API (same pattern as `imports/import-files.janitor.ts` `setInterval`, plus a CLI `pnpm --filter @erp/api fiscal:close` to catch up) closes every missing period for every tenant, idempotent (unique key), in order, one transaction per closing.
   - With env `FISCAL_SIGNING_KEY` (Ed25519 private key, base64; add to `.env.example`, `infra/deploy/env.example`, `make-env.sh`), the closing `hash` is signed; public key printed in `dossier-technique.md` and shown in Paramètres > Intégrité. Without the key: no signature (dev, CI).
   - Reports that are "fiscal" (journal des ventes, CA by period in `reports/`) read closed periods from `fiscal_closings`, the open days live. The existing dashboards and stats stay as they are (they are not fiscal; say so in the dossier).
4. **Backfill** (`fiscal-backfill.cli.ts`, idempotent, run on staging then prod by islam): for each tenant, chain every existing validated sale / avoir / versement / cancelled sale in number order (cancelled sales from before F3 get an `ANN-` with `backfilled = true` and the old cancel date), then close all past periods. A column `backfilled boolean` on `fiscal_journal` and `cancellations`.
5. **Verification**: `FiscalVerifyService` recomputes every chain and closing for a tenant and reports the first break (chain, seq, expected vs stored). Exposed as `GET /fiscal/verify` (OWNER, `REPORTS_FINANCE`), CLI `pnpm --filter @erp/api fiscal:verify [--tenant]`, and a small page **Paramètres > Intégrité des données** (status green/red, last closing, chain counts, "Vérifier maintenant", public key). ar/fr/en, 360 px.
6. **Audit log chain** (G8): add `prevHash/hash` to `audit_logs` in the same way, one chain per tenant, with a per-tenant head row locked `FOR UPDATE` at insert (check the cost on the sale p95 with `e2e` perf script; budget: sale p95 stays under 400 ms). If the cost is too high, park it and say so.

### Tests
Chain continuity under 20 concurrent sales of one tenant (no fork, no gap); idempotent replay writes no second journal line; cancel writes `ANN-` + journal line + negative totals; tampering test: change a `totalTtc` with the trigger disabled (superuser in test only) → `fiscal:verify` reports that seq; closing totals = SQL truth; closing job twice = one row; backdated yesterday sale lands in D's closing because D closes at D+2; tenant A cannot verify/read tenant B.

---

## PR F4 — Export fiscal, 10-year archive, documentation (`phase-45-f4-archive`)

Depends on phase 43 (data export). If phase 43 is not built yet, build only what this PR needs (a fiscal export) and keep the code reusable by 43.

1. **Export fiscal** (OWNER, and `EXPORT_DATA` users with `REPORTS_FINANCE`): Paramètres > Intégrité > "Export pour contrôle fiscal": period from–to, ZIP streamed with CSV (UTF-8 BOM, `;`): `ventes.csv` (headers), `lignes_ventes.csv`, `avoirs.csv` + lines, `annulations.csv`, `versements.csv`, `journal_fiscal.csv`, `clotures.csv`, `journal_audit.csv`, plus `LISEZMOI.txt` (company, NIF, period, software version, field descriptions, hash format, how to verify, public key) and `empreintes.sha256` (sha256 of each file). Audit `FISCAL_EXPORT`.
2. **Yearly archive**: after the YEAR closing, the job builds the same ZIP for the whole year per tenant and uploads it to R2 bucket `erp-fiscal-archives` (new; **Object Lock / bucket lock rule 10 years**, set up by islam, steps in `docs/runbook.md`). Also a monthly archive after each MONTH closing. Store `fiscal_archives` rows (tenant, period, key, sha256, bytes, createdAt). Env: `FISCAL_ARCHIVE_BUCKET`, reuse R2 credentials of backups. Without the env: skip with a warning (dev/CI).
3. **Retention 10 years**: no code path may delete a tenant's business data; write it in `docs/fiscal/dossier-technique.md` and in `docs/runbook.md` (a company that stops paying keeps read + export access to its fiscal data, or at least the archives are kept and handed over on request). Check the suspended-subscription mode still lets the OWNER open Paramètres > Intégrité and export (phase 38 billing guard); if not, allow those two routes.
4. **Dossier technique** complete: architecture, data model of the fiscal tables, numbering, date rule, cancellation/avoir, locks (F1), chain + canonical format + example computed by hand, closings, verification, exports and archives, backups (WAL-G daily, 30 days — recovery, not archive), access control, support access read-only, versions and how a version is identified on each document. French. This is the document handed to the DGI (art. 51 sexies).

### Tests
Export of a period contains exactly the rows of SQL truth, files hash-match `empreintes.sha256`, `journal_fiscal.csv` recomputes to the same hashes with an independent script (`scripts/verify-export.py` or node, documented); archive job idempotent; suspended tenant can still export.

---

## Out of scope (park in the PR summary)
- Purchases / supplier documents date and lock rules (logiciel comptable side: later phase).
- Official certificate from an approved body (organisme habilité): wait for the arrêté.
- Engagement text (lawyer) and CGU clause.

## PR description (each PR)
What was built / How to test manually / Decisions / Next PR. Start with the project's attribution lines.
