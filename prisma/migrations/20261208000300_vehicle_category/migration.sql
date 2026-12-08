CREATE TYPE "VehicleCategory" AS ENUM ('TWO_WHEELER', 'THREE_WHEELER', 'FOUR_WHEELER');
ALTER TABLE "vehicle_types" ADD COLUMN "category" "VehicleCategory" NOT NULL DEFAULT 'FOUR_WHEELER';
-- Best guess for existing rows from their names; the admin can correct it.
UPDATE "vehicle_types" SET "category" = 'TWO_WHEELER' WHERE "name" ~* '(bike|scooter|2.?wheeler)';
UPDATE "vehicle_types" SET "category" = 'THREE_WHEELER' WHERE "name" ~* '(auto|rickshaw|3.?wheeler)';
