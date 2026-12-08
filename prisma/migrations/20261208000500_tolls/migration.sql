ALTER TABLE "vehicle_types" ADD COLUMN "toll_multiplier" DOUBLE PRECISION NOT NULL DEFAULT 0;
-- Goods four-wheelers pay more than the car toll Google estimates.
UPDATE "vehicle_types" SET "toll_multiplier" = 1.6 WHERE "category" = 'FOUR_WHEELER';
ALTER TABLE "bookings" ADD COLUMN "toll_amount" DOUBLE PRECISION NOT NULL DEFAULT 0;
