-- AlterTable companies
ALTER TABLE "companies"
  ADD COLUMN "code" VARCHAR(64),
  ADD COLUMN "is_active" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX "companies_code_key" ON "companies"("code");

-- AlterTable sites
ALTER TABLE "sites"
  ADD COLUMN "code" VARCHAR(32),
  ADD COLUMN "is_active" BOOLEAN NOT NULL DEFAULT true;

CREATE UNIQUE INDEX "sites_company_id_code_key" ON "sites"("company_id", "code");

-- AlterTable locations
ALTER TABLE "locations"
  ADD COLUMN "is_active" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable users
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "username" VARCHAR(80) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "password_hash" VARCHAR(255) NOT NULL,
    "role" VARCHAR(40) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "users_company_id_id_key" ON "users"("company_id", "id");
CREATE UNIQUE INDEX "users_company_id_username_key" ON "users"("company_id", "username");
CREATE INDEX "users_company_id_role_idx" ON "users"("company_id", "role");

ALTER TABLE "users" ADD CONSTRAINT "users_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable user_site_access
CREATE TABLE "user_site_access" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_site_access_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "user_site_access_company_id_user_id_site_id_key" ON "user_site_access"("company_id", "user_id", "site_id");
CREATE INDEX "user_site_access_company_id_site_id_idx" ON "user_site_access"("company_id", "site_id");

ALTER TABLE "user_site_access" ADD CONSTRAINT "user_site_access_company_id_user_id_fkey"
  FOREIGN KEY ("company_id", "user_id") REFERENCES "users"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_site_access" ADD CONSTRAINT "user_site_access_company_id_site_id_fkey"
  FOREIGN KEY ("company_id", "site_id") REFERENCES "sites"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable styles
ALTER TABLE "styles"
  ADD COLUMN "code" VARCHAR(64),
  ADD COLUMN "category" VARCHAR(80),
  ADD COLUMN "fabric" VARCHAR(80),
  ADD COLUMN "supplier" VARCHAR(120),
  ADD COLUMN "season" VARCHAR(60),
  ADD COLUMN "default_mrp" INTEGER,
  ADD COLUMN "ageing_threshold_days" INTEGER NOT NULL DEFAULT 90,
  ADD COLUMN "is_discontinued" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "styles_company_id_code_key" ON "styles"("company_id", "code");

ALTER TABLE "styles" ADD CONSTRAINT "styles_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AlterTable item_variants
ALTER TABLE "item_variants"
  ADD COLUMN "mrp" INTEGER,
  ADD COLUMN "first_receipt_at" TIMESTAMPTZ(6),
  ADD COLUMN "is_active" BOOLEAN NOT NULL DEFAULT true;

CREATE UNIQUE INDEX "item_variants_company_style_colour_size_key" ON "item_variants"("company_id", "style_id", "colour", "size");

-- CreateTable purchase_orders
CREATE TABLE "purchase_orders" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "po_number" VARCHAR(64) NOT NULL,
    "supplier" VARCHAR(120) NOT NULL,
    "site_id" UUID NOT NULL,
    "season" VARCHAR(60) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'OPEN',
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "purchase_orders_company_id_id_key" ON "purchase_orders"("company_id", "id");
CREATE UNIQUE INDEX "purchase_orders_company_id_po_number_key" ON "purchase_orders"("company_id", "po_number");
CREATE INDEX "purchase_orders_company_id_site_id_status_idx" ON "purchase_orders"("company_id", "site_id", "status");

ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable purchase_order_lines
CREATE TABLE "purchase_order_lines" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "purchase_order_id" UUID NOT NULL,
    "sku_id" UUID,
    "set_definition_id" UUID,
    "colour_code" VARCHAR(60),
    "quantity_ordered" INTEGER NOT NULL,
    "quantity_received" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "purchase_order_lines_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "purchase_order_lines_company_id_id_key" ON "purchase_order_lines"("company_id", "id");
CREATE INDEX "purchase_order_lines_company_id_purchase_order_id_idx" ON "purchase_order_lines"("company_id", "purchase_order_id");

ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_company_id_purchase_order_id_fkey"
  FOREIGN KEY ("company_id", "purchase_order_id") REFERENCES "purchase_orders"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable goods_receipts
CREATE TABLE "goods_receipts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "purchase_order_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "supplier_challan_number" VARCHAR(80) NOT NULL,
    "season" VARCHAR(60) NOT NULL,
    "received_by_user_id" UUID NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "goods_receipts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "goods_receipts_company_id_id_key" ON "goods_receipts"("company_id", "id");
CREATE INDEX "goods_receipts_company_id_purchase_order_id_received_at_idx" ON "goods_receipts"("company_id", "purchase_order_id", "received_at");

ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_company_id_purchase_order_id_fkey"
  FOREIGN KEY ("company_id", "purchase_order_id") REFERENCES "purchase_orders"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable goods_receipt_lines
CREATE TABLE "goods_receipt_lines" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "goods_receipt_id" UUID NOT NULL,
    "purchase_order_line_id" UUID NOT NULL,
    "sku_id" UUID,
    "set_definition_id" UUID,
    "colour_code" VARCHAR(60),
    "quantity_received" INTEGER NOT NULL,
    "pieces_added" INTEGER NOT NULL,

    CONSTRAINT "goods_receipt_lines_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "goods_receipt_lines_company_id_goods_receipt_id_idx" ON "goods_receipt_lines"("company_id", "goods_receipt_id");

ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_company_id_goods_receipt_id_fkey"
  FOREIGN KEY ("company_id", "goods_receipt_id") REFERENCES "goods_receipts"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_company_id_purchase_order_line_id_fkey"
  FOREIGN KEY ("company_id", "purchase_order_line_id") REFERENCES "purchase_order_lines"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable stock_requests
CREATE TABLE "stock_requests" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "from_site_id" UUID NOT NULL,
    "to_site_id" UUID NOT NULL,
    "sku_id" UUID NOT NULL,
    "quantity_requested" INTEGER NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "note" VARCHAR(500),
    "requested_by_user_id" UUID NOT NULL,
    "transfer_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_requests_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "stock_requests_company_id_id_key" ON "stock_requests"("company_id", "id");
CREATE INDEX "stock_requests_company_id_status_created_at_idx" ON "stock_requests"("company_id", "status", "created_at");

ALTER TABLE "stock_requests" ADD CONSTRAINT "stock_requests_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable count_sessions
CREATE TABLE "count_sessions" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "location_id" UUID,
    "rack_label" VARCHAR(120) NOT NULL,
    "status" VARCHAR(24) NOT NULL DEFAULT 'PENDING_APPROVAL',
    "counted_by_user_id" UUID NOT NULL,
    "counted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "approval_note" VARCHAR(500),

    CONSTRAINT "count_sessions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "count_sessions_company_id_id_key" ON "count_sessions"("company_id", "id");
CREATE INDEX "count_sessions_company_id_site_id_status_counted_at_idx" ON "count_sessions"("company_id", "site_id", "status", "counted_at");

ALTER TABLE "count_sessions" ADD CONSTRAINT "count_sessions_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable count_lines
CREATE TABLE "count_lines" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "count_session_id" UUID NOT NULL,
    "sku_id" UUID NOT NULL,
    "observed_quantity" INTEGER NOT NULL,
    "expected_quantity" INTEGER NOT NULL,
    "difference" INTEGER NOT NULL,
    "reason" VARCHAR(40) NOT NULL,
    "reason_note" VARCHAR(500),

    CONSTRAINT "count_lines_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "count_lines_company_id_id_key" ON "count_lines"("company_id", "id");
CREATE INDEX "count_lines_company_id_count_session_id_idx" ON "count_lines"("company_id", "count_session_id");

ALTER TABLE "count_lines" ADD CONSTRAINT "count_lines_company_id_count_session_id_fkey"
  FOREIGN KEY ("company_id", "count_session_id") REFERENCES "count_sessions"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable customer_holds
CREATE TABLE "customer_holds" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "sku_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "customer_name" VARCHAR(120) NOT NULL,
    "customer_phone" VARCHAR(30) NOT NULL,
    "placed_by_user_id" UUID NOT NULL,
    "placed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "extended_count" INTEGER NOT NULL DEFAULT 0,
    "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    "released_at" TIMESTAMPTZ(6),
    "released_by_user_id" UUID,

    CONSTRAINT "customer_holds_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "customer_holds_company_id_id_key" ON "customer_holds"("company_id", "id");
CREATE INDEX "customer_holds_company_id_site_id_status_expires_at_idx" ON "customer_holds"("company_id", "site_id", "status", "expires_at");

ALTER TABLE "customer_holds" ADD CONSTRAINT "customer_holds_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable tailor_allocations
CREATE TABLE "tailor_allocations" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "sku_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "tailor_name" VARCHAR(120) NOT NULL,
    "due_back_at" TIMESTAMPTZ(6) NOT NULL,
    "note" VARCHAR(500),
    "status" VARCHAR(20) NOT NULL DEFAULT 'AT_TAILOR',
    "allocated_by_user_id" UUID NOT NULL,
    "allocated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "returned_at" TIMESTAMPTZ(6),
    "returned_by_user_id" UUID,

    CONSTRAINT "tailor_allocations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "tailor_allocations_company_id_id_key" ON "tailor_allocations"("company_id", "id");
CREATE INDEX "tailor_allocations_company_id_site_id_status_due_back_at_idx" ON "tailor_allocations"("company_id", "site_id", "status", "due_back_at");

ALTER TABLE "tailor_allocations" ADD CONSTRAINT "tailor_allocations_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable import_jobs
CREATE TABLE "import_jobs" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "file_hash" VARCHAR(64) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'QUEUED',
    "total_rows" INTEGER NOT NULL DEFAULT 0,
    "loaded_as_is_count" INTEGER NOT NULL DEFAULT 0,
    "loaded_corrected_count" INTEGER NOT NULL DEFAULT 0,
    "skipped_count" INTEGER NOT NULL DEFAULT 0,
    "duplicate_of_job_id" UUID,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),
    "error_message" VARCHAR(500),

    CONSTRAINT "import_jobs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "import_jobs_company_id_id_key" ON "import_jobs"("company_id", "id");
CREATE INDEX "import_jobs_company_id_file_hash_idx" ON "import_jobs"("company_id", "file_hash");

ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable import_row_results
CREATE TABLE "import_row_results" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "import_job_id" UUID NOT NULL,
    "row_number" INTEGER NOT NULL,
    "raw_style_code" VARCHAR(120) NOT NULL,
    "normalized_style_code" VARCHAR(64),
    "raw_colour" VARCHAR(80),
    "normalized_colour" VARCHAR(60),
    "raw_size" VARCHAR(60),
    "normalized_size" VARCHAR(30),
    "outcome" VARCHAR(30) NOT NULL,
    "reason" VARCHAR(500),
    "corrections_applied" JSONB,

    CONSTRAINT "import_row_results_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "import_row_results_company_id_import_job_id_row_number_idx" ON "import_row_results"("company_id", "import_job_id", "row_number");

ALTER TABLE "import_row_results" ADD CONSTRAINT "import_row_results_company_id_import_job_id_fkey"
  FOREIGN KEY ("company_id", "import_job_id") REFERENCES "import_jobs"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable challan_artifacts
CREATE TABLE "challan_artifacts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "transfer_id" UUID NOT NULL,
    "challan_number" VARCHAR(80) NOT NULL,
    "pdf_bytes" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "challan_artifacts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "challan_artifacts_company_id_transfer_id_key" ON "challan_artifacts"("company_id", "transfer_id");
