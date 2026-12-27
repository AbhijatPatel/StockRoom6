-- Add ownership_type to customer_holds and tailor_allocations so SOR holds/tailor pieces stay isolated from owned StockBalance
ALTER TABLE "customer_holds"
  ADD COLUMN IF NOT EXISTS "ownership_type" VARCHAR(20) NOT NULL DEFAULT 'OWNED';

ALTER TABLE "tailor_allocations"
  ADD COLUMN IF NOT EXISTS "ownership_type" VARCHAR(20) NOT NULL DEFAULT 'OWNED';
