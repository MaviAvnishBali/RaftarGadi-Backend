-- AlterTable
ALTER TABLE "driver_wallets" ADD COLUMN     "bank_account" VARCHAR(100),
ADD COLUMN     "upi_id" VARCHAR(100);

-- AlterTable
ALTER TABLE "drivers" ADD COLUMN     "aadhaar_name" VARCHAR(255),
ADD COLUMN     "aadhaar_number" VARCHAR(20),
ADD COLUMN     "dob" TIMESTAMP(3),
ADD COLUMN     "go_home_mode_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "home_address" VARCHAR(500),
ADD COLUMN     "home_lat" DOUBLE PRECISION,
ADD COLUMN     "home_lng" DOUBLE PRECISION,
ADD COLUMN     "is_aadhaar_verified" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "is_license_verified" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "kyc_provider_reference" VARCHAR(100),
ADD COLUMN     "kyc_submitted_at" TIMESTAMP(3),
ADD COLUMN     "kyc_verified_at" TIMESTAMP(3),
ADD COLUMN     "license_expiry" TIMESTAMP(3),
ADD COLUMN     "masked_aadhaar" VARCHAR(20);

-- AlterTable
ALTER TABLE "pricing_rules" ADD COLUMN     "free_loading_minutes" INTEGER NOT NULL DEFAULT 15,
ADD COLUMN     "free_unloading_minutes" INTEGER NOT NULL DEFAULT 15,
ADD COLUMN     "waiting_charge_per_min" DOUBLE PRECISION NOT NULL DEFAULT 2.0;

-- AlterTable
ALTER TABLE "vehicles" ADD COLUMN     "body_type" VARCHAR(50),
ADD COLUMN     "fitness_expiry" TIMESTAMP(3),
ADD COLUMN     "insurance_expiry" TIMESTAMP(3),
ADD COLUMN     "is_commercial" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "rc_expiry" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "customer_wallets" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "balance" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "total_credited" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "total_spent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_wallets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_wallet_transactions" (
    "id" UUID NOT NULL,
    "wallet_id" UUID NOT NULL,
    "reference_id" UUID,
    "type" "WalletTransactionType" NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "balance_after" DOUBLE PRECISION NOT NULL,
    "description" VARCHAR(500),
    "status" "WalletTransactionStatus" NOT NULL DEFAULT 'COMPLETED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_wallet_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incentive_plans" (
    "id" UUID NOT NULL,
    "title" VARCHAR(150) NOT NULL,
    "description" VARCHAR(500),
    "period" VARCHAR(20) NOT NULL DEFAULT 'DAILY',
    "target_trips" INTEGER NOT NULL,
    "bonus_amount" DOUBLE PRECISION NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "incentive_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "driver_incentive_payouts" (
    "id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "driver_id" UUID NOT NULL,
    "period_key" VARCHAR(30) NOT NULL,
    "trips_completed" INTEGER NOT NULL,
    "bonus_amount" DOUBLE PRECISION NOT NULL,
    "awarded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "driver_incentive_payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_messages" (
    "id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "sender_id" UUID,
    "sender_role" VARCHAR(50) NOT NULL DEFAULT 'CUSTOMER',
    "message" TEXT NOT NULL,
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "serviceable_areas" (
    "id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "state" VARCHAR(100) NOT NULL,
    "center_lat" DOUBLE PRECISION NOT NULL,
    "center_lng" DOUBLE PRECISION NOT NULL,
    "radius_km" DOUBLE PRECISION NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "serviceable_areas_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "customer_wallets_customer_id_key" ON "customer_wallets"("customer_id");

-- CreateIndex
CREATE INDEX "customer_wallet_transactions_wallet_id_created_at_idx" ON "customer_wallet_transactions"("wallet_id", "created_at");

-- CreateIndex
CREATE INDEX "driver_incentive_payouts_driver_id_period_key_idx" ON "driver_incentive_payouts"("driver_id", "period_key");

-- CreateIndex
CREATE UNIQUE INDEX "driver_incentive_payouts_plan_id_driver_id_period_key_key" ON "driver_incentive_payouts"("plan_id", "driver_id", "period_key");

-- CreateIndex
CREATE INDEX "support_messages_ticket_id_idx" ON "support_messages"("ticket_id");

-- CreateIndex
CREATE INDEX "support_messages_sender_id_idx" ON "support_messages"("sender_id");

-- CreateIndex
CREATE INDEX "support_messages_created_at_idx" ON "support_messages"("created_at");

-- CreateIndex
CREATE INDEX "serviceable_areas_is_active_idx" ON "serviceable_areas"("is_active");

-- CreateIndex
CREATE INDEX "serviceable_areas_name_idx" ON "serviceable_areas"("name");

-- AddForeignKey
ALTER TABLE "customer_wallets" ADD CONSTRAINT "customer_wallets_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_wallet_transactions" ADD CONSTRAINT "customer_wallet_transactions_wallet_id_fkey" FOREIGN KEY ("wallet_id") REFERENCES "customer_wallets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_incentive_payouts" ADD CONSTRAINT "driver_incentive_payouts_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "incentive_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "support_tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

