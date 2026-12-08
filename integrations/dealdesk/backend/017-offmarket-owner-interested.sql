-- Ensure "Owner Interested" boolean column and default exist on OffMarketProperties and reload PostgREST schema cache.
-- Non-destructive and repeatable.
BEGIN;

ALTER TABLE public."OffMarketProperties" ADD COLUMN IF NOT EXISTS "Owner Interested" BOOLEAN DEFAULT false;

DO $migration$
DECLARE
  fn regprocedure := 'public.dealdesk_operational_mutation(text,text,jsonb,bigint,text,text,uuid,text,text,uuid,text)'::regprocedure;
  original text;
  updated text;
  definition text;
BEGIN
  SELECT prosrc, pg_get_functiondef(oid) INTO original, definition FROM pg_proc WHERE oid = fn;
  updated := original;

  IF position('''Owner Interested''' IN updated) = 0 THEN
    updated := replace(
      updated,
      '''Interested'',false,''I''''m Not Interested'',false,''Owner Not Interested'',false',
      '''Interested'',false,''I''''m Not Interested'',false,''Owner Interested'',false,''Owner Not Interested'',false'
    );
  END IF;

  IF updated IS DISTINCT FROM original THEN
    EXECUTE replace(definition, original, updated);
  END IF;
END $migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
