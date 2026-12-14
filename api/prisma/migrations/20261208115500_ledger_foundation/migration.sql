-- CreateTable
CREATE TABLE "stock_movements" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "sku_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "quantity_delta" INTEGER NOT NULL,
    "type" VARCHAR(40) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "user_id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reverses_id" UUID,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_balances" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "sku_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "on_hand" INTEGER NOT NULL DEFAULT 0,
    "on_hold" INTEGER NOT NULL DEFAULT 0,
    "at_tailor" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stock_balances_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_balances_on_hand_nonnegative_check" CHECK ("on_hand" >= 0)
);

-- CreateTable
CREATE TABLE "transfers" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "from_site_id" UUID NOT NULL,
    "to_site_id" UUID NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'DISPATCHED',
    "challan_number" VARCHAR(80),
    "vehicle" VARCHAR(120),
    "created_by_user_id" UUID NOT NULL,
    "received_by_user_id" UUID,
    "dispatched_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "received_at" TIMESTAMPTZ(6),

    CONSTRAINT "transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transfer_lines" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "transfer_id" UUID NOT NULL,
    "sku_id" UUID NOT NULL,
    "quantity_dispatched" INTEGER NOT NULL,
    "quantity_received" INTEGER,
    "shortfall_reason" VARCHAR(500),
    "shortfall_manager_note" VARCHAR(500),
    "shortfall_closed_at" TIMESTAMPTZ(6),
    "shortfall_closed_by_user_id" UUID,

    CONSTRAINT "transfer_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "set_definitions" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "style_id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "size_ratio" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "set_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stock_movements_company_sku_site_time_idx" ON "stock_movements"("company_id", "sku_id", "site_id", "occurred_at");

-- CreateIndex
CREATE INDEX "stock_movements_company_reverses_idx" ON "stock_movements"("company_id", "reverses_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movements_company_id_id_key" ON "stock_movements"("company_id", "id");

-- CreateIndex
CREATE INDEX "stock_balances_company_site_idx" ON "stock_balances"("company_id", "site_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_balances_company_sku_site_key" ON "stock_balances"("company_id", "sku_id", "site_id");

-- CreateIndex
CREATE INDEX "transfers_company_status_time_idx" ON "transfers"("company_id", "status", "dispatched_at");

-- CreateIndex
CREATE INDEX "transfers_company_from_time_idx" ON "transfers"("company_id", "from_site_id", "dispatched_at");

-- CreateIndex
CREATE INDEX "transfers_company_to_time_idx" ON "transfers"("company_id", "to_site_id", "dispatched_at");

-- CreateIndex
CREATE UNIQUE INDEX "transfers_company_id_id_key" ON "transfers"("company_id", "id");

-- CreateIndex
CREATE INDEX "transfer_lines_company_transfer_idx" ON "transfer_lines"("company_id", "transfer_id");

-- CreateIndex
CREATE INDEX "transfer_lines_company_sku_idx" ON "transfer_lines"("company_id", "sku_id");

-- CreateIndex
CREATE UNIQUE INDEX "transfer_lines_company_id_id_key" ON "transfer_lines"("company_id", "id");

-- CreateIndex
CREATE INDEX "set_definitions_company_style_idx" ON "set_definitions"("company_id", "style_id");

-- CreateIndex
CREATE UNIQUE INDEX "set_definitions_company_style_code_key" ON "set_definitions"("company_id", "style_id", "code");

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_company_id_reverses_id_fkey" FOREIGN KEY ("company_id", "reverses_id") REFERENCES "stock_movements"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "transfer_lines" ADD CONSTRAINT "transfer_lines_company_id_transfer_id_fkey" FOREIGN KEY ("company_id", "transfer_id") REFERENCES "transfers"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE FUNCTION prevent_stock_movement_mutation() RETURNS trigger
    LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'stock_movements are append-only; corrections must use a reversing movement'
        USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER stock_movements_immutable
    BEFORE UPDATE OR DELETE ON "stock_movements"
    FOR EACH ROW
    EXECUTE FUNCTION prevent_stock_movement_mutation();

CREATE TRIGGER stock_movements_no_truncate
    BEFORE TRUNCATE ON "stock_movements"
    FOR EACH STATEMENT
    EXECUTE FUNCTION prevent_stock_movement_mutation();
