-- Sale-or-Return (SOR) Lehenga Consignment Stock & Supplier Return Tracking

ALTER TABLE "purchase_orders"
  ADD COLUMN "ownership_type" VARCHAR(20) NOT NULL DEFAULT 'OWNED',
  ADD COLUMN "return_due_date" DATE;

CREATE TABLE "sor_lots" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "purchase_order_id" UUID,
  "site_id" UUID NOT NULL,
  "sku_id" UUID NOT NULL,
  "supplier" VARCHAR(120) NOT NULL,
  "season" VARCHAR(60),
  "return_due_date" DATE NOT NULL,
  "quantity_received" INTEGER NOT NULL DEFAULT 0,
  "quantity_sold" INTEGER NOT NULL DEFAULT 0,
  "quantity_returned" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "sor_lots_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sor_lots_nonnegative_check" CHECK (
    "quantity_received" >= 0
    AND "quantity_sold" >= 0
    AND "quantity_returned" >= 0
    AND ("quantity_sold" + "quantity_returned") <= "quantity_received"
  ),
  CONSTRAINT "sor_lots_company_id_fkey"
    FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "sor_lots_company_id_id_key" ON "sor_lots"("company_id", "id");
CREATE INDEX "sor_lots_company_supplier_due_idx" ON "sor_lots"("company_id", "supplier", "return_due_date");
CREATE INDEX "sor_lots_company_site_sku_idx" ON "sor_lots"("company_id", "site_id", "sku_id");

CREATE TABLE "sor_movements" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "sor_lot_id" UUID NOT NULL,
  "site_id" UUID NOT NULL,
  "sku_id" UUID NOT NULL,
  "type" VARCHAR(30) NOT NULL,
  "quantity_delta" INTEGER NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "reference" VARCHAR(120),
  "user_id" UUID NOT NULL,
  "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "sor_movements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sor_movements_company_id_fkey"
    FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "sor_movements_company_lot_fkey"
    FOREIGN KEY ("company_id", "sor_lot_id") REFERENCES "sor_lots"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "sor_movements_company_lot_time_idx" ON "sor_movements"("company_id", "sor_lot_id", "occurred_at");

CREATE TRIGGER sor_movements_immutable
  BEFORE UPDATE OR DELETE ON "sor_movements"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_stock_movement_mutation();

CREATE TABLE "supplier_returns" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "supplier" VARCHAR(120) NOT NULL,
  "site_id" UUID NOT NULL,
  "reference_number" VARCHAR(80) NOT NULL,
  "note" VARCHAR(500),
  "returned_by_user_id" UUID NOT NULL,
  "returned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "supplier_returns_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "supplier_returns_company_id_fkey"
    FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "supplier_returns_company_id_id_key" ON "supplier_returns"("company_id", "id");
CREATE INDEX "supplier_returns_company_supplier_time_idx" ON "supplier_returns"("company_id", "supplier", "returned_at");

CREATE TABLE "supplier_return_lines" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "supplier_return_id" UUID NOT NULL,
  "sor_lot_id" UUID NOT NULL,
  "sku_id" UUID NOT NULL,
  "quantity_returned" INTEGER NOT NULL,

  CONSTRAINT "supplier_return_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "supplier_return_lines_qty_check" CHECK ("quantity_returned" > 0),
  CONSTRAINT "supplier_return_lines_return_fkey"
    FOREIGN KEY ("company_id", "supplier_return_id") REFERENCES "supplier_returns"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "supplier_return_lines_lot_fkey"
    FOREIGN KEY ("company_id", "sor_lot_id") REFERENCES "sor_lots"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "supplier_return_lines_company_return_idx" ON "supplier_return_lines"("company_id", "supplier_return_id");
