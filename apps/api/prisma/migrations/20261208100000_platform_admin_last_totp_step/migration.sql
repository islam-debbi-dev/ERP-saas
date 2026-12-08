-- audit-02 B-10: a super-admin TOTP code is accepted once.
-- Expand only: nullable, ignored by the API now in production.
ALTER TABLE "platform_admins" ADD COLUMN "lastTotpStep" INTEGER;
