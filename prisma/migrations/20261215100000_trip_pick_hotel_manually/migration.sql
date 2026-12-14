-- additive: per trip, never pre-select / auto-assign the Makkah hotel
ALTER TABLE "Trip" ADD COLUMN "pickHotelManually" BOOLEAN NOT NULL DEFAULT false;
