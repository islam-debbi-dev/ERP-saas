import { PARTNER_RATES } from '@erp/shared';
import type { Tx } from '../prisma/prisma.service';

/** The code as assignReferral reads it: trimmed, uppercase, empty when absent. */
const normalCode = (raw: string | undefined): string => raw?.trim().toUpperCase() ?? '';

/**
 * The name of the active partner behind a referral code, for the sign-up page. Same rule as
 * assignReferral (ACTIVE, not deleted). Null for anything else: callers must not tell
 * "unknown" from "suspended". Run in system context.
 */
export async function referralPartnerName(
  tx: Tx,
  rawCode: string | undefined,
): Promise<string | null> {
  const code = normalCode(rawCode);
  if (!code) return null;
  const partner = await tx.partner.findFirst({
    where: { code, status: 'ACTIVE', deletedAt: null },
    select: { fullName: true },
  });
  return partner?.fullName ?? null;
}

/**
 * Signup with a partner's referral code, inside the register transaction (system context).
 * An unknown, suspended or deleted code is ignored silently: signup never fails because of it.
 * A valid one gives the company to that partner as APPORT at the default rate.
 */
export async function assignReferral(
  tx: Tx,
  tenantId: string,
  rawCode: string | undefined,
): Promise<void> {
  const code = normalCode(rawCode);
  if (!code) return;
  const partner = await tx.partner.findFirst({
    where: { code, status: 'ACTIVE', deletedAt: null },
    select: { id: true, code: true },
  });
  if (!partner) return;
  await tx.partnerAssignment.create({
    data: {
      tenantId,
      partnerId: partner.id,
      role: 'APPORT',
      ratePercent: PARTNER_RATES.APPORT,
      createdByKind: 'SYSTEM',
      reason: 'Referral link',
    },
  });
  await tx.platformAuditLog.create({
    data: {
      tenantId,
      partnerId: partner.id,
      action: 'PARTNER_REFERRAL_ASSIGNED',
      detail: { code: partner.code, role: 'APPORT', ratePercent: PARTNER_RATES.APPORT },
    },
  });
}
