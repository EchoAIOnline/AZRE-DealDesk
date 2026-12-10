-- Ensure DNC Status / DNC Date and Time columns exist on OffMarketProperties
-- and align dealdesk_operational_mutation so OffMarketProperties notes prepend newest-first.
-- Non-destructive and repeatable.
BEGIN;

ALTER TABLE public."OffMarketProperties"
  ADD COLUMN IF NOT EXISTS "DNC Status" boolean DEFAULT false;

ALTER TABLE public."OffMarketProperties"
  ADD COLUMN IF NOT EXISTS "DNC Date and Time" text;

DO $migration$
DECLARE
  fn regprocedure := 'public.dealdesk_operational_mutation(text,text,jsonb,bigint,text,text,uuid,text,text,uuid,text)'::regprocedure;
  original text;
  updated text;
  definition text;
BEGIN
  SELECT prosrc, pg_get_functiondef(oid) INTO original, definition FROM pg_proc WHERE oid = fn;
  updated := original;

  IF position('''DNC Status''' IN updated) = 0 THEN
    updated := replace(
      updated,
      '''Called Owner Try 3'',false)',
      '''Called Owner Try 3'',false,''DNC Status'',false)'
    );
  END IF;

  IF position('jsonb_build_object(note_col,notes||jsonb_build_array(note))' IN updated) > 0 THEN
    updated := replace(
      updated,
      'patch := jsonb_build_object(note_col,notes||jsonb_build_array(note));',
      'patch := jsonb_build_object(note_col,CASE WHEN note_col=''Notes'' THEN jsonb_build_array(note)||notes ELSE notes||jsonb_build_array(note) END);'
    );
  END IF;

  IF updated IS DISTINCT FROM original THEN
    EXECUTE replace(definition, original, updated);
  END IF;
END $migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
