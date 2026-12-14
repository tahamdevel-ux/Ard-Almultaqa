-- additive: a hotel of a trip can be exempt from the trip's no-food discount
ALTER TABLE "TripHotel" ADD COLUMN "noFoodExempt" BOOLEAN NOT NULL DEFAULT false;
