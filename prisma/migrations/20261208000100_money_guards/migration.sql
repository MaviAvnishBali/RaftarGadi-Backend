-- One earning and one commission entry per booking, whatever the code does.
CREATE UNIQUE INDEX "wallet_transactions_booking_once"
  ON "wallet_transactions" ("reference_id", "type")
  WHERE "reference_id" IS NOT NULL AND "type" IN ('TRIP_EARNING', 'PLATFORM_COMMISSION');

-- Customer wallets can never go negative. Driver wallets can (cash-trip commission).
ALTER TABLE "customer_wallets" ADD CONSTRAINT "customer_wallets_balance_not_negative" CHECK ("balance" >= 0);
