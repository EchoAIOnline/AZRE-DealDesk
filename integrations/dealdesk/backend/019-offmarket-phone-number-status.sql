-- Ensure "Phone Number Status" jsonb column exists on OffMarketProperties and reload PostgREST schema cache.
-- Non-destructive and repeatable: preserves all existing property rows and never deletes data.
BEGIN;

ALTER TABLE public."OffMarketProperties"
  ADD COLUMN IF NOT EXISTS "Phone Number Status" jsonb;

NOTIFY pgrst, 'reload schema';
COMMIT;
