ALTER TABLE "coupons"
  ADD COLUMN "per_customer_limit" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "first_ride_only" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "budget" DOUBLE PRECISION,
  ADD COLUMN "vehicle_type_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];
CREATE INDEX "bookings_coupon_id_idx" ON "bookings" ("coupon_id");
