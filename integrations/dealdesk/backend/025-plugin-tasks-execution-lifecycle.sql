-- Add Execution Stage, Execution Category, Cancelled status support,
-- automatic lifecycle timestamps, and immutable activity history to public."PluginTasks".

BEGIN;

ALTER TABLE public."PluginTasks"
  DROP CONSTRAINT IF EXISTS "PluginTasks_status_check";

ALTER TABLE public."PluginTasks"
  ADD CONSTRAINT "PluginTasks_status_check"
  CHECK (status IN ('Open', 'Completed', 'Cancelled'));

ALTER TABLE public."PluginTasks"
  ADD COLUMN IF NOT EXISTS "executionStage" text NOT NULL DEFAULT 'Awaiting acknowledgment';

ALTER TABLE public."PluginTasks"
  DROP CONSTRAINT IF EXISTS "PluginTasks_executionStage_check";

ALTER TABLE public."PluginTasks"
  ADD CONSTRAINT "PluginTasks_executionStage_check"
  CHECK ("executionStage" IN (
    'Awaiting acknowledgment',
    'Acknowledged',
    'In progress',
    'Blocked',
    'Ready for review',
    'Returned for correction',
    'Accepted and verified'
  ));

ALTER TABLE public."PluginTasks"
  ADD COLUMN IF NOT EXISTS "executionCategory" text NOT NULL DEFAULT 'Assignment Intake';

ALTER TABLE public."PluginTasks"
  DROP CONSTRAINT IF EXISTS "PluginTasks_executionCategory_check";

ALTER TABLE public."PluginTasks"
  ADD CONSTRAINT "PluginTasks_executionCategory_check"
  CHECK ("executionCategory" IN (
    'Assignment Intake',
    'Active Execution',
    'Executive Review',
    'Assignment Resolution'
  ));

ALTER TABLE public."PluginTasks"
  ADD COLUMN IF NOT EXISTS "acknowledgedAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "executionStartedAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "blockedAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "submittedAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "reviewStartedAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "returnedAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "completedAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "lastActivityAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "activityHistory" jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Backfill existing PluginTasks rows coherently
UPDATE public."PluginTasks"
SET
  "executionStage" = CASE
    WHEN status = 'Completed' THEN 'Accepted and verified'
    ELSE COALESCE(NULLIF("executionStage", ''), 'Awaiting acknowledgment')
  END,
  "executionCategory" = CASE
    WHEN status IN ('Completed', 'Cancelled') THEN 'Assignment Resolution'
    WHEN "executionStage" IN ('Acknowledged', 'Awaiting acknowledgment') THEN 'Assignment Intake'
    WHEN "executionStage" = 'Ready for review' THEN 'Executive Review'
    WHEN "executionStage" IN ('In progress', 'Blocked', 'Returned for correction') THEN 'Active Execution'
    WHEN "executionStage" = 'Accepted and verified' THEN 'Assignment Resolution'
    ELSE 'Assignment Intake'
  END,
  "completedAt" = CASE
    WHEN status = 'Completed' THEN COALESCE("completedAt", "createdAt", now())
    ELSE "completedAt"
  END,
  "lastActivityAt" = COALESCE("lastActivityAt", "completedAt", "createdAt", now()),
  "activityHistory" = COALESCE("activityHistory", '[]'::jsonb);

-- Expose task lifecycle fields in dealdesk_operational_mutation
DO $migration$
DECLARE
  fn regprocedure := 'public.dealdesk_operational_mutation(text,text,jsonb,bigint,text,text,uuid,text,text,uuid,text)'::regprocedure;
  original text;
  updated text;
  definition text;
BEGIN
  SELECT prosrc, pg_get_functiondef(oid) INTO original, definition FROM pg_proc WHERE oid = fn;
  updated := original;

  IF position('''executionStage''' IN updated) = 0 THEN
    updated := replace(
      updated,
      'WHEN p_tool=''create_task'' THEN ARRAY[''title'',''description'',''dueDate'',''assignee'',''status'',''priority'',''entityType'',''entityId'']
      ELSE ARRAY[''title'',''description'',''dueDate'',''assignee'',''status'',''priority'']',
      'WHEN p_tool=''create_task'' THEN ARRAY[''title'',''description'',''dueDate'',''assignee'',''status'',''priority'',''entityType'',''entityId'',''executionStage'',''executionCategory'']
      ELSE ARRAY[''title'',''description'',''dueDate'',''assignee'',''status'',''priority'',''executionStage'',''executionCategory'',''reviewStartedAt'']'
    );
  END IF;

  IF updated IS DISTINCT FROM original THEN
    EXECUTE replace(definition, original, updated);
  END IF;
END $migration$;

NOTIFY pgrst, 'reload schema';

COMMIT;
