import { commissionOf, toMoneyString, money } from '@erp/shared';
import type { SubscriptionPayment } from '../generated/prisma/client';
import type { Tx } from '../prisma/prisma.service';

/** What recorded a payment: the super-admin, or the partner who collected the money. */
export type PaymentActor = { adminId: string } | { partnerId: string };

/**
 * Locks partner rows in id order. Always call this before locking a subscription
 * (partner, then subscription), so two payments can never wait on each other.
 */
export async function lockPartners(tx: Tx, ids: readonly string[]): Promise<void> {
  const unique = [...new Set(ids)].sort();
  if (unique.length === 0) return;
  await tx.$queryRaw`SELECT id FROM partners WHERE id = ANY(${unique}::uuid[]) ORDER BY id FOR UPDATE`;
}

/** The partner who has the tenant right now, if he still exists. */
export async function currentAssignment(tx: Tx, tenantId: string) {
  const row = await tx.partnerAssignment.findFirst({
    where: { tenantId, validTo: null },
    include: { partner: { select: { id: true, deletedAt: true } } },
  });
  if (!row || row.partner.deletedAt) return null;
  return row;
}

/**
 * Commission hook, steps 2 to 4 of the partner rules, inside the payment's transaction:
 * the collection (when a partner took the money), the commission of the assigned
 * partner at the rate frozen now, and the settling of an open quantity hold.
 * The partner rows are already locked by the caller.
 */
export async function recordPartnerEffects(
  tx: Tx,
  payment: SubscriptionPayment,
  actor: PaymentActor,
  assignment: Awaited<ReturnType<typeof currentAssignment>>,
): Promise<void> {
  const amount = toMoneyString(payment.amount.toString());
  if ('partnerId' in actor) {
    await tx.partnerLedgerEntry.create({
      data: {
        partnerId: actor.partnerId,
        tenantId: payment.tenantId,
        kind: 'COLLECTED',
        amount,
        baseAmount: amount,
        subscriptionPaymentId: payment.id,
        method: payment.method,
        reference: payment.reference,
        createdByKind: 'PARTNER',
        createdById: actor.partnerId,
      },
    });
  }
  if (assignment) {
    const rate = assignment.ratePercent.toFixed(2);
    const commission = commissionOf(amount, rate);
    await tx.partnerLedgerEntry.create({
      data: {
        partnerId: assignment.partnerId,
        tenantId: payment.tenantId,
        kind: 'COMMISSION',
        amount: money(commission).neg().toFixed(2),
        baseAmount: amount,
        ratePercent: rate,
        subscriptionPaymentId: payment.id,
        createdByKind: 'partnerId' in actor ? 'PARTNER' : 'ADMIN',
        createdById: 'partnerId' in actor ? actor.partnerId : actor.adminId,
      },
    });
  }
  if (payment.kind === 'PRORATA') {
    // A prorata that covers the open hold settles it: the raise stays.
    const holds = await tx.subscriptionQuantityHold.findMany({
      where: { tenantId: payment.tenantId, settledByPaymentId: null, revertedAt: null },
    });
    for (const hold of holds) {
      if (money(amount).gte(money(hold.prorataAmount.toString()))) {
        await tx.subscriptionQuantityHold.update({
          where: { id: hold.id },
          data: { settledByPaymentId: payment.id },
        });
      }
    }
  }
}
