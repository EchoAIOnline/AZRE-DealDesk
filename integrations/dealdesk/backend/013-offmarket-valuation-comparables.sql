-- Add Valuation & Comparables columns to OffMarketProperties and reload PostgREST schema cache.
-- Non-destructive and repeatable.
BEGIN;

ALTER TABLE public."OffMarketProperties" ADD COLUMN IF NOT EXISTS "Renovation ARV" NUMERIC;
ALTER TABLE public."OffMarketProperties" ADD COLUMN IF NOT EXISTS "Renovation ARV Toggle" BOOLEAN;
ALTER TABLE public."OffMarketProperties" ADD COLUMN IF NOT EXISTS "New Construction ARV" NUMERIC;
ALTER TABLE public."OffMarketProperties" ADD COLUMN IF NOT EXISTS "New Construction ARV Toggle" BOOLEAN;
ALTER TABLE public."OffMarketProperties" ADD COLUMN IF NOT EXISTS "Renovation Comparable 1" JSONB;
ALTER TABLE public."OffMarketProperties" ADD COLUMN IF NOT EXISTS "Renovation Comparable 2" JSONB;
ALTER TABLE public."OffMarketProperties" ADD COLUMN IF NOT EXISTS "Renovation Comparable 3" JSONB;
ALTER TABLE public."OffMarketProperties" ADD COLUMN IF NOT EXISTS "New Construction Comparable 1" JSONB;
ALTER TABLE public."OffMarketProperties" ADD COLUMN IF NOT EXISTS "New Construction Comparable 2" JSONB;
ALTER TABLE public."OffMarketProperties" ADD COLUMN IF NOT EXISTS "New Construction Comparable 3" JSONB;

NOTIFY pgrst, 'reload schema';
COMMIT;
