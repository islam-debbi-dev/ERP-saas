import { PARTNER_RATES } from '@erp/shared';
import type { Tx } from '../prisma/prisma.service';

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
  const code = rawCode?.trim().toUpperCase();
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
