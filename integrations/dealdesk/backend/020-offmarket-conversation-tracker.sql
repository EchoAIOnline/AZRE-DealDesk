-- Add Conversation Tracker JSONB column to OffMarketProperties (idempotent, non-destructive).
ALTER TABLE public."OffMarketProperties"
  ADD COLUMN IF NOT EXISTS "Conversation Tracker" jsonb;

NOTIFY pgrst, 'reload schema';
