-- CreateTable
CREATE TABLE "styles" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "styles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "item_variants" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "style_id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "colour" VARCHAR(60) NOT NULL,
    "size" VARCHAR(30) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "item_variants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "styles_company_id_name_idx" ON "styles"("company_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "styles_company_id_id_key" ON "styles"("company_id", "id");

-- CreateIndex
CREATE INDEX "item_variants_company_id_style_id_idx" ON "item_variants"("company_id", "style_id");

-- CreateIndex
CREATE UNIQUE INDEX "item_variants_company_code_key" ON "item_variants"("company_id", "code");

-- AddForeignKey
ALTER TABLE "item_variants" ADD CONSTRAINT "item_variants_company_id_style_id_fkey" FOREIGN KEY ("company_id", "style_id") REFERENCES "styles"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
