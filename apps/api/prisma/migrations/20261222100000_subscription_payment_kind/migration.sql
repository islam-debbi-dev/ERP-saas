-- Expand only: a payment is a RENEWAL (extends the period) or a PRORATA (quantities added
-- mid-period, same renewal date). The default keeps the deployed code working.
CREATE TYPE "SubscriptionPaymentKind" AS ENUM ('RENEWAL', 'PRORATA');

ALTER TABLE "subscription_payments"
  ADD COLUMN "kind" "SubscriptionPaymentKind" NOT NULL DEFAULT 'RENEWAL';
