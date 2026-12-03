-- «أقساط»: a marker on the booking (the pilgrim pays by installments). New column with a default only.
ALTER TABLE "Booking" ADD COLUMN "installments" BOOLEAN NOT NULL DEFAULT false;
