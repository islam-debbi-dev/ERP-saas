-- Phase 40f (expand only): the team frozen on a visit, and the company's own target. The
-- new columns are nullable and nothing is backfilled; no existing row changes.

-- AlterTable
ALTER TABLE "visits" ADD COLUMN     "areaManagerId" UUID,
ADD COLUMN     "supervisorId" UUID,
ADD COLUMN     "teamFrozenAt" TIMESTAMPTZ(3);

-- CreateIndex
CREATE INDEX "visits_tenantId_supervisorId_idx" ON "visits"("tenantId", "supervisorId");

-- CreateIndex
CREATE INDEX "visits_tenantId_areaManagerId_idx" ON "visits"("tenantId", "areaManagerId");

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_supervisorId_fkey" FOREIGN KEY ("supervisorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_areaManagerId_fkey" FOREIGN KEY ("areaManagerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written: a target is for a seller, for a team, or (both null) for the company; never
-- for a seller and a team. Looser than before: every existing row passes.
ALTER TABLE "sales_targets" DROP CONSTRAINT "sales_targets_subject_check";
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_subject_check"
  CHECK ("userId" IS NULL OR "teamManagerId" IS NULL);

-- One company target per month, metric and scope (`sales_targets_subject_key` stays: its
-- subject is null on these rows, so it does not see them).
CREATE UNIQUE INDEX "sales_targets_company_key" ON "sales_targets"
  ("tenantId", "periodStart", "metric", "scopeKey")
  WHERE "userId" IS NULL AND "teamManagerId" IS NULL;
