import type { CancellationTargetType, DocType } from '../enums';

/** An ANN document (phase 45, F3): every amount is negative. */
export interface CancellationDto {
  id: string;
  /** `ANN-YYYY-000001`. */
  number: string;
  targetType: CancellationTargetType;
  targetId: string;
  /** Number of the cancelled sale or versement. */
  targetNumber: string;
  targetDocType: DocType;
  documentDate: string;
  /** Sale: the cancelled totals, negated. null on a versement. */
  totalHt: string | null;
  totalTva: string | null;
  totalTtc: string | null;
  timbre: string | null;
  /** Versement: the cancelled amount, negated. null on a sale. */
  amount: string | null;
  reason: string;
  createdBy: { id: string; fullName: string } | null;
  createdAt: string;
  softwareVersion: string | null;
  /** Hash of its fiscal journal line (64 hex; the print shows the first 8). */
  fiscalHash: string | null;
}
