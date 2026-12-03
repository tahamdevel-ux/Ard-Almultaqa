-- Payments recorded together (a whole family, or a lump sum from an agent) share a batch. New nullable columns and an index only.
ALTER TABLE "Payment" ADD COLUMN "batchId" TEXT, ADD COLUMN "batchLabel" TEXT;
CREATE INDEX "Payment_batchId_idx" ON "Payment"("batchId");
