import { type Tx } from '../prisma/prisma.service';
import { type ChainHead, type JournalGroup } from './fiscal-closing-content';

/** What the raw queries need; both the tenant client and a transaction fit. */
export type Db = Pick<Tx, '$queryRaw'>;

/** The journal of a tenant between two days (by `documentDate`), grouped for a closing. */
export async function journalGroups(
  db: Db,
  tenantId: string,
  from: string,
  to: string,
): Promise<JournalGroup[]> {
  const rows = await db.$queryRaw<
    Array<{
      day: string;
      docType: string;
      kind: string;
      groupedFromBls: boolean;
      paymentMode: string | null;
      n: number;
      ht: string | null;
      tva: string | null;
      ttc: string | null;
      timbre: string | null;
      amount: string | null;
    }>
  >`
    SELECT "documentDate"::text AS day, "docType"::text AS "docType", kind::text AS kind,
           "groupedFromBls", "paymentMode"::text AS "paymentMode", count(*)::int AS n,
           sum("totalHt")::text AS ht, sum("totalTva")::text AS tva,
           sum("totalTtc")::text AS ttc, sum(timbre)::text AS timbre, sum(amount)::text AS amount
    FROM fiscal_journal
    WHERE "tenantId" = ${tenantId}::uuid
      AND "documentDate" >= ${from}::date AND "documentDate" <= ${to}::date
    GROUP BY 1, 2, 3, 4, 5
    ORDER BY 1, 2, 3`;
  return rows;
}

/** Per chain, the last seq of the lines dated up to `to`. */
export async function chainHeadsUpTo(db: Db, tenantId: string, to: string): Promise<ChainHead[]> {
  const rows = await db.$queryRaw<Array<{ docType: string; year: number; lastSeq: number }>>`
    SELECT "docType"::text AS "docType", year::int AS year, max(seq)::int AS "lastSeq"
    FROM fiscal_journal
    WHERE "tenantId" = ${tenantId}::uuid AND "documentDate" <= ${to}::date
    GROUP BY 1, 2
    ORDER BY 1, 2`;
  return rows;
}

/** Every chain of the tenant with its line count and last seq (no recomputation). */
export async function chainSummary(
  db: Db,
  tenantId: string,
): Promise<Array<{ docType: string; year: number; count: number; lastSeq: number }>> {
  return db.$queryRaw`
    SELECT "docType"::text AS "docType", year::int AS year, count(*)::int AS count,
           max(seq)::int AS "lastSeq"
    FROM fiscal_journal
    WHERE "tenantId" = ${tenantId}::uuid
    GROUP BY 1, 2
    ORDER BY 1, 2`;
}

/** The oldest `documentDate` of the journal, or null when it is empty. */
export async function firstJournalDay(db: Db, tenantId: string): Promise<string | null> {
  const rows = await db.$queryRaw<Array<{ day: string | null }>>`
    SELECT min("documentDate")::text AS day FROM fiscal_journal
    WHERE "tenantId" = ${tenantId}::uuid`;
  return rows[0]?.day ?? null;
}

/** How many documents of each kind have no journal line (or no ANN) yet. */
export interface MissingCounts {
  sales: number;
  returns: number;
  payments: number;
  bounces: number;
  saleCancellations: number;
  paymentCancellations: number;
  total: number;
}

export async function missingCounts(db: Db, tenantId: string): Promise<MissingCounts> {
  const rows = await db.$queryRaw<
    Array<{
      sales: number;
      returns: number;
      payments: number;
      bounces: number;
      saleCancellations: number;
      paymentCancellations: number;
    }>
  >`
    SELECT
      (SELECT count(*)::int FROM sales s
        WHERE s."tenantId" = ${tenantId}::uuid AND s.status IN ('VALIDATED', 'CANCELLED')
          AND s.number IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM fiscal_journal j WHERE j."tenantId" = s."tenantId"
                          AND j."refId" = s.id AND j.kind = 'SALE_VALIDATED')) AS sales,
      (SELECT count(*)::int FROM sale_returns r
        WHERE r."tenantId" = ${tenantId}::uuid
          AND NOT EXISTS (SELECT 1 FROM fiscal_journal j WHERE j."tenantId" = r."tenantId"
                          AND j."refId" = r.id AND j.kind = 'RETURN')) AS returns,
      (SELECT count(*)::int FROM payments p
        WHERE p."tenantId" = ${tenantId}::uuid
          AND NOT EXISTS (SELECT 1 FROM fiscal_journal j WHERE j."tenantId" = p."tenantId"
                          AND j."refId" = p.id AND j.kind = 'PAYMENT')) AS payments,
      (SELECT count(*)::int FROM payments p
        WHERE p."tenantId" = ${tenantId}::uuid AND p.status = 'BOUNCED'
          AND NOT EXISTS (SELECT 1 FROM fiscal_journal j WHERE j."tenantId" = p."tenantId"
                          AND j."refId" = p.id AND j.kind = 'PAYMENT_BOUNCED')) AS bounces,
      (SELECT count(*)::int FROM sales s
        WHERE s."tenantId" = ${tenantId}::uuid AND s.status = 'CANCELLED' AND s.number IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM cancellations c WHERE c."tenantId" = s."tenantId"
                          AND c."targetType" = 'SALE' AND c."targetId" = s.id)) AS "saleCancellations",
      (SELECT count(*)::int FROM payments p
        WHERE p."tenantId" = ${tenantId}::uuid AND p.status = 'CANCELLED'
          AND NOT EXISTS (SELECT 1 FROM cancellations c WHERE c."tenantId" = p."tenantId"
                          AND c."targetType" = 'PAYMENT' AND c."targetId" = p.id)) AS "paymentCancellations"`;
  const r = rows[0] ?? {
    sales: 0,
    returns: 0,
    payments: 0,
    bounces: 0,
    saleCancellations: 0,
    paymentCancellations: 0,
  };
  return {
    ...r,
    total:
      r.sales + r.returns + r.payments + r.bounces + r.saleCancellations + r.paymentCancellations,
  };
}

/**
 * Per chain and day, the highest seq of the lines dated that day, as a running maximum over the
 * days (so the head up to any day is one binary search). The whole journal in one grouped read.
 */
export async function chainHeadsByDay(
  db: Db,
  tenantId: string,
): Promise<Map<string, { docType: string; year: number; days: Array<[string, number]> }>> {
  const rows = await db.$queryRaw<
    Array<{ docType: string; year: number; day: string; maxSeq: number }>
  >`
    SELECT "docType"::text AS "docType", year::int AS year, "documentDate"::text AS day,
           max(seq)::int AS "maxSeq"
    FROM fiscal_journal
    WHERE "tenantId" = ${tenantId}::uuid
    GROUP BY 1, 2, 3
    ORDER BY 1, 2, 3`;
  const out = new Map<string, { docType: string; year: number; days: Array<[string, number]> }>();
  for (const r of rows) {
    const key = `${r.docType}-${r.year}`;
    let chain = out.get(key);
    if (!chain) {
      chain = { docType: r.docType, year: r.year, days: [] };
      out.set(key, chain);
    }
    const prev = chain.days[chain.days.length - 1]?.[1] ?? 0;
    chain.days.push([r.day, Math.max(prev, r.maxSeq)]);
  }
  return out;
}
