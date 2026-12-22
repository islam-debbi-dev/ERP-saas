-- One-time set-password link of a partner (expand only).
ALTER TABLE "partners" ADD COLUMN "setPasswordTokenHash" CHAR(64);
ALTER TABLE "partners" ADD COLUMN "setPasswordExpiresAt" TIMESTAMPTZ(3);
CREATE UNIQUE INDEX "partners_setPasswordTokenHash_key" ON "partners"("setPasswordTokenHash");
