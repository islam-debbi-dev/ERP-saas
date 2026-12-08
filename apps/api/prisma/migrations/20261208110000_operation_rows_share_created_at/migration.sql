-- audit-02 01-#1: the rows of one business operation share createdAt. now() is the start of
-- the transaction. Expand only: the API now running still sends its own value.
ALTER TABLE "sales" ALTER COLUMN "createdAt" SET DEFAULT now();
ALTER TABLE "sale_lines" ALTER COLUMN "createdAt" SET DEFAULT now();
ALTER TABLE "stock_movements" ALTER COLUMN "createdAt" SET DEFAULT now();
ALTER TABLE "client_ledger_entries" ALTER COLUMN "createdAt" SET DEFAULT now();
ALTER TABLE "audit_logs" ALTER COLUMN "createdAt" SET DEFAULT now();
ALTER TABLE "payments" ALTER COLUMN "createdAt" SET DEFAULT now();
ALTER TABLE "payment_allocations" ALTER COLUMN "createdAt" SET DEFAULT now();
ALTER TABLE "client_packaging_entries" ALTER COLUMN "createdAt" SET DEFAULT now();
ALTER TABLE "cash_movements" ALTER COLUMN "createdAt" SET DEFAULT now();
