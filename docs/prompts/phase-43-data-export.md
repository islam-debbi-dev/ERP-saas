Read AGENTS.md, docs/architecture.md (tenancy, RLS, audit) and docs/ui.md before doing anything. Use the `/graphify` graph first to find the files a step touches, then open only those. Then read `packages/shared/src/permissions.ts` (`EXPORT_DATA`), `apps/api/src/reports/report-xlsx.ts` and one existing export (`reports.controller.ts` `overview/export.xlsx`), the Prisma tenant extension and RLS setup, `apps/api/src/audit/`, `apps/api/src/imports/` (the import column names, so an export can be re-imported), and `/parametres` on the web.

## Task: Phase 43 — Export des données de l'entreprise (tout ou une partie)

Branch `phase-43-data-export`, one PR. **Migration**: one table (`data_exports`); run `pnpm --filter @erp/api db:deploy` on Neon BEFORE merging. New runtime dependency allowed: `archiver` (streamed ZIP; exceljs already pulls it in, name it in the commit).

### Why
The owner (2026-12-04): any client company (its OWNER) must be able to **download its data, all of it or the part it wants**. It is their data; it builds trust ("I can leave whenever I want"), it is needed for the accountant, and it is a legal expectation (loi 18-07 on personal data: a right of access).

### Owner's decisions (2026-12-04)
1. The company's owner can download **everything** or **choose what** (by section and by period).
2. Only that company's data (tenant), never another's.

### Rules
- **Read only.** The export never writes business data. Read with the tenant Prisma client (RLS on) inside one `REPEATABLE READ READ ONLY` transaction so all files are one consistent snapshot.
- **Who**: full export = `OWNER` only. Partial export = users with `EXPORT_DATA`, limited to what their role may already read (a manager without `REPORTS_FINANCE` gets no treasury section, a dépôt-scoped user only his dépôts' rows). The API enforces it; the web hides what is not allowed.
- **Never exported**: password hashes, sessions, invitation tokens, idempotency keys, AI provider keys (`SECRETS_ENCRYPTION_KEY` data), share-link tokens, platform/admin tables, other tenants.
- **Money** as text with 2 decimals (`1234567.89`) in CSV, as numeric cells with format `# ##0,00` in Excel (from `decimal.js`, never `Number()` before formatting the cell string). Quantities 3 decimals. Dates in `Africa/Algiers`, ISO in CSV.
- **Ids**: keep the UUID columns (`id`, `clientId`…) so files can be joined, plus readable columns (client name, product code, document number).
- **Column names**: French headers, the same as the phase 22 import templates where the entity can be imported (products, clients, suppliers, stock initial), so a company can re-import its own export.

### Sections (each one a sheet / a CSV file)
| Section | Files |
|---|---|
| Catalogue | products, product_units, prices (per price level), categories, brands, packaging types |
| Clients | clients (with wilaya/daïra/commune names, segment, sector, seller), client ledger (relevé), client balances |
| Fournisseurs | suppliers, supplier ledger, supplier balances |
| Ventes | sales (BL, factures, avoirs: header), sale lines, sale returns + lines, payments (versements) + allocations |
| Achats | purchases + lines, purchase returns + lines, import files + costs |
| Stock | stock movements, current stock per dépôt/truck, inventories + lines, transfers + lines |
| Terrain | zones + holders history, vehicles + drivers history, routes + stops, visits, orders + lines, targets |
| Finance | cash accounts, cash movements, transfers, expenses, rent contracts |
| RH | employees, attendance days, payslips (only if `HR_VIEW` / payroll permission) |
| Journal | audit log (who, what, when) |

### API
- `POST /data-exports` (Idempotency-Key, audit) body: `{ sections: Section[] | 'ALL', format: 'XLSX' | 'CSV', from?, to? }` (period filters the documents and movements; master data always whole). Returns the export row (`id`, status `READY`).
- `GET /data-exports/:id/download` streams the file **in the same request** (no storage yet; Vercel + Neon, no background job): a ZIP (`archiver`, streamed) holding one `.xlsx` per section (exceljs `stream.xlsx.WorkbookWriter`, sheets split at 1 000 000 rows) or one `.csv` per file (UTF-8 with BOM, `;` separator so Excel FR opens it), plus `LISEZMOI.txt` (date, company, sections, row counts, column notes). Rows read with cursor batches of 2 000 ordered by `id`; never load a whole table in memory.
- Table `data_exports` (`id`, `tenantId`, `requestedBy`, `sections`, `format`, `from?`, `to?`, `status`, `rowCounts Json?`, `bytes?`, `startedAt`, `finishedAt?`, `error?`, RLS): history of who exported what (also in the audit log).
- Limits: one export running per tenant (`EXPORT_ALREADY_RUNNING`), full exports max 5 per day per tenant (`EXPORT_DAILY_LIMIT`). If a download goes over the function's max duration, the section-by-section mode (one request per section, the web downloads them one after the other) is the fallback: build it too, and the web uses it automatically when the estimated row count is above a threshold (`EXPORT_SINGLE_REQUEST_MAX_ROWS`, env, default 300 000).
- Error codes in `packages/shared/errors.ts`; zod schemas in `packages/shared`.

### Web
- `/parametres/export` ("Exporter mes données"): two big choices **Tout télécharger** / **Choisir**; Choisir = checklist of sections (only allowed ones) + period (this month, last month, this year, custom, everything) + format (Excel / CSV). Shows the estimated row count per section before downloading, a progress state per section, and the history (date, who, sections, size). Phone first (360 px RTL).
- On each big list page that already has data (ventes, clients, produits, stock, versements, achats), an "Exporter" action exports **that list with its current filters** through the same endpoint (one section, filtered). Do not duplicate the existing report exports; link to them.

### Tests
- Integration (real DB): tenant A's export contains no row of tenant B (seed both, scan every file); a role without permission gets 403 on a section; secrets columns absent (assert on headers); money columns equal the ledger sums (client balances file = reconcile); export of 50 000 sales stays under a memory budget (stream test); idempotent replay returns the same export row; one-running limit.
- Unit: CSV escaping (`;`, quotes, newlines, Arabic text), decimal formatting, period filter.
- Playwright mobile: `/parametres/export` at 360 / 393 px `ar` + `fr`.

### Not in this phase (Parked)
- Export stored and sent by email / link when ready (needs storage or the VPS, phase 23).
- Scheduled automatic exports / backups to the client's Google Drive.
- Full re-import of a whole export into a new company.

### Definition of done
AGENTS.md §10; README gets a "Data export" section; `.env.example` gets `EXPORT_SINGLE_REQUEST_MAX_ROWS`.
