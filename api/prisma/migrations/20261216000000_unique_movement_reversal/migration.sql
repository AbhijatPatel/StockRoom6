-- Prevent concurrent or direct duplicate reversal movements per company (PR review fix)
CREATE UNIQUE INDEX IF NOT EXISTS "stock_movements_company_reverses_uidx"
  ON "stock_movements" ("company_id", "reverses_id")
  WHERE "reverses_id" IS NOT NULL;
