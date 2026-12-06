-- the child / infant of a trip get their own PRICE (replacing the hotel's room price); the old discount columns stay (unused, nothing is dropped)
ALTER TABLE "Trip" ADD COLUMN "childPrice" DECIMAL(14,2);
ALTER TABLE "Trip" ADD COLUMN "infantPrice" DECIMAL(14,2);
