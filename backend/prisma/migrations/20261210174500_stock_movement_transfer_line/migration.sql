-- Add an optional link from a stock movement to its originating transfer line.
ALTER TABLE "stock_movements"
ADD COLUMN IF NOT EXISTS "transfer_line_id" UUID;

CREATE INDEX IF NOT EXISTS "stock_movements_company_transfer_line_idx"
ON "stock_movements"("company_id", "transfer_line_id");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'stock_movements_transfer_line_id_fkey'
          AND conrelid = 'stock_movements'::regclass
    ) THEN
        ALTER TABLE "stock_movements"
        ADD CONSTRAINT "stock_movements_transfer_line_id_fkey"
        FOREIGN KEY ("transfer_line_id") REFERENCES "transfer_lines"("id")
        ON DELETE RESTRICT ON UPDATE RESTRICT;
    END IF;
END;
$$;
