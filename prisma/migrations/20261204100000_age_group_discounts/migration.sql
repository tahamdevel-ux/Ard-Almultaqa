-- Age group of a booking (adult / child / infant) and the trip's optional discounts for children and infants. Additive only.
CREATE TYPE "AgeGroup" AS ENUM ('ADULT', 'CHILD', 'INFANT');
ALTER TABLE "Booking" ADD COLUMN "ageGroup" "AgeGroup" NOT NULL DEFAULT 'ADULT';
ALTER TABLE "Trip" ADD COLUMN "childDiscount" DECIMAL(14,2), ADD COLUMN "infantDiscount" DECIMAL(14,2);
