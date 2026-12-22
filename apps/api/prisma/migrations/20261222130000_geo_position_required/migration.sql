-- Expand only: the owner may refuse a field operation without a position. The default
-- (false) is today's behaviour and the running version ignores the column.
ALTER TABLE "tenants" ADD COLUMN "geoPositionRequired" BOOLEAN NOT NULL DEFAULT false;
