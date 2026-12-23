-- USD added to the price of a pilgrim marked «لا يستحق التصريف» (additive)
ALTER TABLE "Trip" ADD COLUMN "noSarfAmount" DECIMAL(14,2);
