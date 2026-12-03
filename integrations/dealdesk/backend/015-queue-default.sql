-- Default newly created Deals via create_deal to queueStatus = 'In Queue' (and pipelineType = 'azre-queue').
-- Non-destructive and repeatable.
BEGIN;

DO $migration$
DECLARE
  fn regprocedure := 'public.dealdesk_operational_mutation(text,text,jsonb,bigint,text,text,uuid,text,text,uuid,text)'::regprocedure;
  original text;
  replacement text;
  definition text;
BEGIN
  SELECT prosrc, pg_get_functiondef(oid) INTO original, definition FROM pg_proc WHERE oid = fn;

  IF position('''queueStatus'',''In Queue'',''listingType'',''Listed On MLS''' IN original) > 0 THEN
    -- Already updated.
    RETURN;
  END IF;

  replacement := replace(
    original,
    '''queueStatus'',''In Pipeline'',''listingType'',''Listed On MLS''',
    '''queueStatus'',''In Queue'',''listingType'',''Listed On MLS'''
  );

  IF replacement = original THEN
    RAISE EXCEPTION 'Could not locate create_deal queueStatus default in dealdesk_operational_mutation';
  END IF;

  EXECUTE replace(definition, original, replacement);
END $migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
