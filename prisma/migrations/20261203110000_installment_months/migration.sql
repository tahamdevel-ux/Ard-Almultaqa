-- The installment plan of a booking: 11 or 15 months. New nullable column only.
ALTER TABLE "Booking" ADD COLUMN "installmentMonths" INTEGER;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_installmentMonths_check" CHECK ("installmentMonths" IS NULL OR "installmentMonths" IN (11, 15));
