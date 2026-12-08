-- Customers who signed up before profiles were created at signup.
INSERT INTO "customers" ("id", "user_id", "updated_at")
SELECT gen_random_uuid(), u."id", CURRENT_TIMESTAMP
FROM "users" u
WHERE u."role" = 'CUSTOMER'
  AND NOT EXISTS (SELECT 1 FROM "customers" c WHERE c."user_id" = u."id");
