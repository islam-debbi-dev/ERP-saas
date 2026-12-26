import { algiersDayBounds, type FiscalClosingContent } from '@erp/shared';
import { stableJson } from '../fiscal/fiscal-closing-content';
import { Prisma } from '../generated/prisma/client';
import { type Tx } from '../prisma/prisma.service';
import { type CsvRow } from './csv';
import {
  AUDIT_FILE,
  CANCELLATIONS_FILE,
  CLOSINGS_FILE,
  JOURNAL_FILE,
  LINKS_FILE,
  PAYMENTS_FILE,
  RETURN_LINES_FILE,
  RETURNS_FILE,
  SALE_LINES_FILE,
  SALES_FILE,
} from './fiscal-export-content';

/**
 * The rows of each file, in keyset batches. Every value comes from Postgres as text (amounts are
 * never numbers). Documents are chosen by their fiscal journal line, so every file follows the
 * date rule of the closings (`documentDate` within the period) and drafts never appear.
 * Columns named `_...` carry the keyset cursor and are not written.
 */

export const EXPORT_BATCH = 2000;
/** A batch read that takes longer is cut by Postgres. */
export const BATCH_TIMEOUT_MS = 5_000;
/** The min and max of the chains read more than one batch. */
const WIDE_TIMEOUT_MS = 30_000;

export interface Period {
  tenantId: string;
  from: string;
  to: string;
}

/** The statements of one export: its transaction, checked before each batch. */
export interface ExportReader {
  tx: Pick<Tx, '$queryRaw'>;
  period: Period;
  /** Throws once the export is cancelled or too long. */
  check: () => void;
  batchSize: number;
}

/** An instant as `toISOString` writes it. */
const iso = (column: string): Prisma.Sql =>
  Prisma.raw(`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`);
const flag = (column: string): Prisma.Sql =>
  Prisma.raw(`CASE WHEN ${column} THEN '1' ELSE '0' END`);

/** Reads batches until one comes back short; `after` is the last row of the previous one. */
async function* keyset(
  reader: ExportReader,
  query: (after: CsvRow | null) => Prisma.Sql,
): AsyncGenerator<CsvRow[]> {
  let after: CsvRow | null = null;
  for (;;) {
    reader.check();
    const rows: CsvRow[] = await reader.tx.$queryRaw<CsvRow[]>(query(after));
    if (rows.length > 0) yield rows;
    if (rows.length < reader.batchSize) return;
    after = rows[rows.length - 1] ?? null;
  }
}

/** The journal columns that order a chain: the unique index, so each batch is an index read. */
const CHAIN_KEYS = Prisma.raw(
  `j."docType"::text AS "_docType", j.year::text AS "_year", j.seq::text AS "_seq"`,
);

const chainPosition = (after: CsvRow): Prisma.Sql =>
  Prisma.sql`${after['_docType']}::"DocType", ${after['_year']}::smallint, ${after['_seq']}::int`;

/** `FROM fiscal_journal j ... WHERE` of the lines of one kind dated within the period. */
function journalWhere({ tenantId, from, to }: Period, kind: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`j."tenantId" = ${tenantId}::uuid AND ${kind}
    AND j."documentDate" >= ${from}::date AND j."documentDate" <= ${to}::date`;
}

const chainAfter = (after: CsvRow | null): Prisma.Sql =>
  after ? Prisma.sql`AND (j."docType", j.year, j.seq) > (${chainPosition(after)})` : Prisma.empty;

const ofKind = (kind: string): Prisma.Sql => Prisma.sql`j.kind = ${kind}::"FiscalJournalKind"`;

const authorColumns = Prisma.raw(
  `x."createdBy"::text AS cree_par_id, a."fullName" AS cree_par_nom`,
);

const authorJoin = Prisma.raw(
  `LEFT JOIN users a ON a."tenantId" = x."tenantId" AND a.id = x."createdBy"`,
);

/** The client as frozen on a sale (`alias`."clientSnapshot"). */
const snapshotColumns = (alias: string): Prisma.Sql =>
  Prisma.raw(
    `${alias}."clientSnapshot"->>'name' AS client_nom, ${alias}."clientSnapshot"->>'rc' AS client_rc,
     ${alias}."clientSnapshot"->>'nif' AS client_nif, ${alias}."clientSnapshot"->>'ai' AS client_ai`,
  );

function sales(r: ExportReader) {
  return keyset(
    r,
    (after) => Prisma.sql`
      SELECT ${CHAIN_KEYS}, x.id::text AS vente_id, x.number AS numero,
             j."docType"::text AS type, x."documentDate"::text AS date_document,
             x."backdateReason" AS motif_antidatage, x."clientId"::text AS client_id,
             ${snapshotColumns('x')},
             x."sellerId"::text AS vendeur_id, v."fullName" AS vendeur_nom, x.status::text AS statut,
             x."totalHt"::text AS total_ht, x."totalTva"::text AS total_tva,
             x."totalTtc"::text AS total_ttc, x.timbre::text AS timbre,
             x."paymentMode"::text AS mode_paiement,
             ${flag('j."groupedFromBls"')} AS groupee_depuis_bl,
             x."softwareVersion" AS version_logiciel, x."fiscalHash" AS empreinte,
             ${authorColumns}, ${iso('x."createdAt"')} AS cree_le
      FROM fiscal_journal j
      JOIN sales x ON x."tenantId" = j."tenantId" AND x.id = j."refId"
      LEFT JOIN users v ON v."tenantId" = x."tenantId" AND v.id = x."sellerId"
      ${authorJoin}
      WHERE ${journalWhere(r.period, ofKind('SALE_VALIDATED'))} ${chainAfter(after)}
      ORDER BY j."docType", j.year, j.seq
      LIMIT ${r.batchSize}`,
  );
}

const lineFigures = (qty: string, line: string): Prisma.Sql =>
  Prisma.raw(
    `${qty}.qty::text AS quantite, ${qty}."qtyBase"::text AS quantite_base,
     ${line}."unitPriceHt"::text AS prix_unitaire_ht, ${line}."discountPct"::text AS remise_pct,
     ${line}."tvaRate"::text AS tva_pct, ${line}."lineHt"::text AS montant_ht`,
  );

function saleLines(r: ExportReader) {
  return keyset(
    r,
    (after) => Prisma.sql`
      SELECT ${CHAIN_KEYS}, l.id::text AS _line, x.number AS numero_vente,
             l.position::text AS position, l."productId"::text AS article_id, l.designation,
             l."unitCode" AS unite_code, l."unitName" AS unite_nom,
             l."factorToBase"::text AS contenance, ${lineFigures('l', 'l')},
             ${flag('l."isFree"')} AS gratuit
      FROM fiscal_journal j
      JOIN sales x ON x."tenantId" = j."tenantId" AND x.id = j."refId"
      JOIN sale_lines l ON l."tenantId" = x."tenantId" AND l."saleId" = x.id
      WHERE ${journalWhere(r.period, ofKind('SALE_VALIDATED'))}
      ${
        after
          ? Prisma.sql`AND (j."docType", j.year, j.seq) >= (${chainPosition(after)})
              AND (j."docType", j.year, j.seq, l.position, l.id)
                > (${chainPosition(after)}, ${after['position']}::smallint, ${after['_line']}::uuid)`
          : Prisma.empty
      }
      ORDER BY j."docType", j.year, j.seq, l.position, l.id
      LIMIT ${r.batchSize}`,
  );
}

function returns(r: ExportReader) {
  return keyset(
    r,
    (after) => Prisma.sql`
      SELECT ${CHAIN_KEYS}, x.id::text AS avoir_id, x.number AS numero,
             j."documentDate"::text AS date_document, s.number AS numero_vente_origine,
             x."clientId"::text AS client_id, ${snapshotColumns('s')},
             x.disposition::text AS disposition, x.reason AS motif,
             x."totalHt"::text AS total_ht, x."totalTva"::text AS total_tva,
             x."totalTtc"::text AS total_ttc,
             x."softwareVersion" AS version_logiciel, x."fiscalHash" AS empreinte,
             ${authorColumns}, ${iso('x."createdAt"')} AS cree_le
      FROM fiscal_journal j
      JOIN sale_returns x ON x."tenantId" = j."tenantId" AND x.id = j."refId"
      JOIN sales s ON s."tenantId" = x."tenantId" AND s.id = x."saleId"
      ${authorJoin}
      WHERE ${journalWhere(r.period, ofKind('RETURN'))} ${chainAfter(after)}
      ORDER BY j."docType", j.year, j.seq
      LIMIT ${r.batchSize}`,
  );
}

function returnLines(r: ExportReader) {
  return keyset(
    r,
    (after) => Prisma.sql`
      SELECT ${CHAIN_KEYS}, l.id::text AS _line, x.number AS numero_avoir,
             s.number AS numero_vente_origine, sl.position::text AS position_vente,
             l."productId"::text AS article_id, sl.designation, sl."unitCode" AS unite_code,
             ${lineFigures('l', 'l')}
      FROM fiscal_journal j
      JOIN sale_returns x ON x."tenantId" = j."tenantId" AND x.id = j."refId"
      JOIN sales s ON s."tenantId" = x."tenantId" AND s.id = x."saleId"
      JOIN sale_return_lines l ON l."tenantId" = x."tenantId" AND l."returnId" = x.id
      JOIN sale_lines sl ON sl."tenantId" = l."tenantId" AND sl.id = l."saleLineId"
      WHERE ${journalWhere(r.period, ofKind('RETURN'))}
      ${
        after
          ? Prisma.sql`AND (j."docType", j.year, j.seq) >= (${chainPosition(after)})
              AND (j."docType", j.year, j.seq, sl.position, l.id)
                > (${chainPosition(after)}, ${after['position_vente']}::smallint, ${after['_line']}::uuid)`
          : Prisma.empty
      }
      ORDER BY j."docType", j.year, j.seq, sl.position, l.id
      LIMIT ${r.batchSize}`,
  );
}

function cancellations(r: ExportReader) {
  return keyset(
    r,
    (after) => Prisma.sql`
      SELECT ${CHAIN_KEYS}, x.id::text AS annulation_id, x.number AS numero,
             x."documentDate"::text AS date_document, x."targetType"::text AS cible_type,
             x."targetDocType"::text AS cible_document, x."targetNumber" AS cible_numero,
             x."targetId"::text AS cible_id, x."totalHt"::text AS total_ht,
             x."totalTva"::text AS total_tva, x."totalTtc"::text AS total_ttc,
             x.timbre::text AS timbre, x.amount::text AS montant, x.reason AS motif,
             ${flag('x.backfilled')} AS reprise,
             x."softwareVersion" AS version_logiciel, x."fiscalHash" AS empreinte,
             ${authorColumns}, ${iso('x."createdAt"')} AS cree_le
      FROM fiscal_journal j
      JOIN cancellations x ON x."tenantId" = j."tenantId" AND x.id = j."refId"
      ${authorJoin}
      WHERE ${journalWhere(r.period, ofKind('CANCELLATION'))} ${chainAfter(after)}
      ORDER BY j."docType", j.year, j.seq
      LIMIT ${r.batchSize}`,
  );
}

function payments(r: ExportReader) {
  return keyset(
    r,
    (after) => Prisma.sql`
      SELECT ${CHAIN_KEYS}, x.id::text AS versement_id, x.number AS numero,
             j."documentDate"::text AS date_document, x."clientId"::text AS client_id,
             c.name AS client_nom, s.number AS numero_vente, x.mode::text AS mode_paiement,
             x.amount::text AS montant, x.status::text AS statut, x.reference, x.bank AS banque,
             x."dueDate"::text AS echeance, x."cancelReason" AS motif_annulation,
             ${iso('x."cancelledAt"')} AS annule_le, x."bounceReason" AS motif_impaye,
             ${iso('x."bouncedAt"')} AS impaye_le, x.version::text AS version,
             x."softwareVersion" AS version_logiciel, x."fiscalHash" AS empreinte,
             x."receivedBy"::text AS cree_par_id, a."fullName" AS cree_par_nom,
             ${iso('x."createdAt"')} AS cree_le
      FROM fiscal_journal j
      JOIN payments x ON x."tenantId" = j."tenantId" AND x.id = j."refId"
      LEFT JOIN clients c ON c."tenantId" = x."tenantId" AND c.id = x."clientId"
      LEFT JOIN sales s ON s."tenantId" = x."tenantId" AND s.id = x."saleId"
      LEFT JOIN users a ON a."tenantId" = x."tenantId" AND a.id = x."receivedBy"
      WHERE ${journalWhere(r.period, ofKind('PAYMENT'))} ${chainAfter(after)}
      ORDER BY j."docType", j.year, j.seq
      LIMIT ${r.batchSize}`,
  );
}

function journal(r: ExportReader) {
  return keyset(
    r,
    (after) => Prisma.sql`
      SELECT ${CHAIN_KEYS}, j."tenantId"::text AS "tenantId", j."docType"::text AS "docType",
             j.year::text AS year, j.seq::text AS seq, j.kind::text AS kind,
             j."refId"::text AS "refId", j.number, j."documentDate"::text AS "documentDate",
             j."businessDay"::text AS "businessDay", j."clientId"::text AS "clientId",
             j."totalHt"::text AS "totalHt", j."totalTva"::text AS "totalTva",
             j."totalTtc"::text AS "totalTtc", j.timbre::text AS timbre, j.amount::text AS amount,
             j."paymentMode"::text AS "paymentMode",
             ${flag('j."groupedFromBls"')} AS "groupedFromBls",
             j."softwareVersion", ${iso('j."createdAt"')} AS "createdAt",
             j."prevHash", j.hash, ${flag('j.backfilled')} AS backfilled, j.id::text AS id
      FROM fiscal_journal j
      WHERE ${journalWhere(r.period, Prisma.sql`TRUE`)} ${chainAfter(after)}
      ORDER BY j."docType", j.year, j.seq
      LIMIT ${r.batchSize}`,
  );
}

/** The six content columns become one cell: the exact JSON the closing hash covers. */
function closingRow(row: CsvRow): CsvRow {
  const json = (key: string): unknown => JSON.parse(row[key] ?? 'null');
  const content = {
    totals: json('totals'),
    cancellationsTotal: json('cancellationsTotal'),
    returnsTotal: json('returnsTotal'),
    paymentsByMode: json('paymentsByMode'),
    lastSeq: json('lastSeq'),
    grandTotal: json('grandTotal'),
  } as FiscalClosingContent;
  return { ...row, contenu: stableJson(content) };
}

async function* closings(r: ExportReader): AsyncGenerator<CsvRow[]> {
  const { tenantId, from, to } = r.period;
  const batches = keyset(
    r,
    (after) => Prisma.sql`
      SELECT c."tenantId"::text AS "tenantId", c.seq::text AS seq, c.period::text AS period,
             c."periodStart"::text AS "periodStart", c."periodEnd"::text AS "periodEnd",
             ${iso('c."createdAt"')} AS "createdAt", c.totals::text AS totals,
             c."cancellationsTotal"::text AS "cancellationsTotal",
             c."returnsTotal"::text AS "returnsTotal", c."paymentsByMode"::text AS "paymentsByMode",
             c."lastSeq"::text AS "lastSeq", c."grandTotal"::text AS "grandTotal",
             c."prevHash", c.hash, c.signature, c."signingKeyId", c.id::text AS id
      FROM fiscal_closings c
      WHERE c."tenantId" = ${tenantId}::uuid
        AND c."periodStart" >= ${from}::date AND c."periodEnd" <= ${to}::date
        AND c.seq > ${after?.['seq'] ?? '0'}::int
      ORDER BY c.seq
      LIMIT ${r.batchSize}`,
  );
  for await (const rows of batches) yield rows.map(closingRow);
}

function audit(r: ExportReader) {
  const start = algiersDayBounds(r.period.from).start.toISOString();
  const end = algiersDayBounds(r.period.to).end.toISOString();
  return keyset(
    r,
    (after) => Prisma.sql`
      SELECT l.id::text AS _id, ${iso('l."createdAt"')} AS date_heure,
             l."userId"::text AS utilisateur_id, u."fullName" AS utilisateur_nom,
             l."deviceName" AS appareil, l.action, l.entity AS objet, l."entityId" AS objet_id,
             l.before::text AS avant, l.after::text AS apres
      FROM audit_logs l
      LEFT JOIN users u ON u."tenantId" = l."tenantId" AND u.id = l."userId"
      WHERE l."tenantId" = ${r.period.tenantId}::uuid
        AND l."createdAt" >= ${start}::timestamptz AND l."createdAt" < ${end}::timestamptz
      ${
        after
          ? Prisma.sql`AND (l."createdAt", l.id) > (${after['date_heure']}::timestamptz, ${after['_id']}::uuid)`
          : Prisma.empty
      }
      ORDER BY l."createdAt", l.id
      LIMIT ${r.batchSize}`,
  );
}

/** First and last exported `seq` of a chain. */
interface Extent {
  docType: string;
  year: number;
  first: number;
  last: number;
}

async function withWideTimeout<T>(r: ExportReader, read: () => Promise<T>): Promise<T> {
  r.check();
  await r.tx.$queryRaw`SELECT set_config('statement_timeout', ${String(WIDE_TIMEOUT_MS)}, true)`;
  const result = await read();
  await r.tx.$queryRaw`SELECT set_config('statement_timeout', ${String(BATCH_TIMEOUT_MS)}, true)`;
  return result;
}

/**
 * The lines of a chain that sit between the first and the last exported one without being
 * exported (a document dated in another period): their hashes let a reader follow the chain.
 */
async function* links(r: ExportReader): AsyncGenerator<CsvRow[]> {
  const { tenantId, from, to } = r.period;
  const chains = await withWideTimeout(
    r,
    () => r.tx.$queryRaw<Extent[]>`
      SELECT j."docType"::text AS "docType", j.year::int AS year,
             min(j.seq)::int AS first, max(j.seq)::int AS last
      FROM fiscal_journal j
      WHERE ${journalWhere(r.period, Prisma.sql`TRUE`)}
      GROUP BY j."docType", j.year
      ORDER BY j."docType", j.year`,
  );
  for (const chain of chains) {
    yield* keyset(
      r,
      (after) => Prisma.sql`
        SELECT ${`${chain.docType}-${chain.year}`}::text AS chaine, j.seq::text AS seq,
               j."documentDate"::text AS date, j."prevHash", j.hash
        FROM fiscal_journal j
        WHERE j."tenantId" = ${tenantId}::uuid
          AND j."docType" = ${chain.docType}::"DocType" AND j.year = ${chain.year}::smallint
          AND j.seq > ${after?.['seq'] ?? String(chain.first)}::int AND j.seq < ${chain.last}::int
          AND NOT (j."documentDate" >= ${from}::date AND j."documentDate" <= ${to}::date)
        ORDER BY j.seq
        LIMIT ${r.batchSize}`,
    );
  }

  const [closingChain] = await withWideTimeout(
    r,
    () => r.tx.$queryRaw<Array<{ first: number | null; last: number | null }>>`
      SELECT min(seq)::int AS first, max(seq)::int AS last FROM fiscal_closings
      WHERE "tenantId" = ${tenantId}::uuid
        AND "periodStart" >= ${from}::date AND "periodEnd" <= ${to}::date`,
  );
  const { first, last } = closingChain ?? { first: null, last: null };
  if (first === null || last === null) return;
  yield* keyset(
    r,
    (after) => Prisma.sql`
      SELECT 'CLOTURES' AS chaine, c.seq::text AS seq, c."periodEnd"::text AS date,
             c."prevHash", c.hash
      FROM fiscal_closings c
      WHERE c."tenantId" = ${tenantId}::uuid
        AND c.seq > ${after?.['seq'] ?? String(first)}::int AND c.seq < ${last}::int
        AND NOT (c."periodStart" >= ${from}::date AND c."periodEnd" <= ${to}::date)
      ORDER BY c.seq
      LIMIT ${r.batchSize}`,
  );
}

export const EXPORT_READS: Record<string, (r: ExportReader) => AsyncGenerator<CsvRow[]>> = {
  [SALES_FILE.name]: sales,
  [SALE_LINES_FILE.name]: saleLines,
  [RETURNS_FILE.name]: returns,
  [RETURN_LINES_FILE.name]: returnLines,
  [CANCELLATIONS_FILE.name]: cancellations,
  [PAYMENTS_FILE.name]: payments,
  [JOURNAL_FILE.name]: journal,
  [CLOSINGS_FILE.name]: closings,
  [AUDIT_FILE.name]: audit,
  [LINKS_FILE.name]: links,
};
