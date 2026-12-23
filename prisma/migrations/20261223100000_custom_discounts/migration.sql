-- additive only: a discount for one pilgrim, and a discount for a whole family (its total on the group, each member's share on his booking)
ALTER TABLE "Booking" ADD COLUMN "discount" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN "discountReason" TEXT,
ADD COLUMN "familyDiscount" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "FamilyGroup" ADD COLUMN "discount" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN "discountReason" TEXT;
