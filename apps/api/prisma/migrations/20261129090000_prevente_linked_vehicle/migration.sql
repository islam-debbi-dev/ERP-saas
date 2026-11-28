-- Phase 40d (expand only): the delivery truck of a pré-vendeur. The running version
-- ignores the column. users already has its Row-Level Security policy.

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "linkedVehicleId" UUID;

-- CreateIndex
CREATE INDEX "users_tenantId_linkedVehicleId_idx" ON "users"("tenantId", "linkedVehicleId");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_linkedVehicleId_fkey" FOREIGN KEY ("linkedVehicleId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
