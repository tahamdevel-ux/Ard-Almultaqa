-- air: a pilgrim under 18 may be marked «لا يستحق التصريف» (no exchange amount at all)
ALTER TABLE "Booking" ADD COLUMN "sarfNotEntitled" BOOLEAN NOT NULL DEFAULT false;
