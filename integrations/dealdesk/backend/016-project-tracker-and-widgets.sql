-- Expose "Project Tracker" jsonb column on Buyers in dealdesk_operational_mutation.
-- Non-destructive and repeatable.
BEGIN;

ALTER TABLE public."Buyers" ADD COLUMN IF NOT EXISTS "Project Tracker" jsonb DEFAULT '[]'::jsonb;

DO $migration$
DECLARE
  fn regprocedure := 'public.dealdesk_operational_mutation(text,text,jsonb,bigint,text,text,uuid,text,text,uuid,text)'::regprocedure;
  original text;
  updated text;
  definition text;
BEGIN
  SELECT prosrc, pg_get_functiondef(oid) INTO original, definition FROM pg_proc WHERE oid = fn;
  updated := original;

  IF position('''Project Tracker''' IN updated) = 0 THEN
    updated := replace(
      updated,
      '''nextFollowUpDate'',''lastContactDate'',''website'',''socialMediaLinks'',''photo''',
      '''nextFollowUpDate'',''lastContactDate'',''website'',''socialMediaLinks'',''photo'',''Project Tracker'''
    );
  END IF;

  IF position('''Project Tracker'',''[]''::jsonb' IN updated) = 0 THEN
    updated := replace(
      updated,
      '''status'',''New Lead'',''subscriptionStatus'',''Subscribed'',''propertiesBought'',0,''notes'',''[]''::jsonb',
      '''status'',''New Lead'',''subscriptionStatus'',''Subscribed'',''propertiesBought'',0,''notes'',''[]''::jsonb,''Project Tracker'',''[]''::jsonb'
    );
  END IF;

  IF position('patch ? ''projectTracker''' IN updated) = 0 THEN
    updated := replace(
      updated,
      '-- Buy box merge for Buyers',
      '-- Project Tracker alias normalization and validation for Buyers
  IF tbl=''Buyers'' AND p_tool IN (''create_buyer'',''update_buyer'') THEN
    IF patch ? ''projectTracker'' AND NOT(patch ? ''Project Tracker'') THEN
      patch := (patch - ''projectTracker'') || jsonb_build_object(''Project Tracker'', patch->''projectTracker'');
    ELSE
      patch := patch - ''projectTracker'';
    END IF;
    IF patch ? ''Project Tracker'' AND jsonb_typeof(patch->''Project Tracker'') IS DISTINCT FROM ''array'' THEN
      RETURN jsonb_build_object(''error'',jsonb_build_object(''code'',''INVALID_REQUEST'',''message'',''Project Tracker must be an array.''));
    END IF;
  END IF;

  -- Buy box merge for Buyers'
    );
  END IF;

  IF updated IS DISTINCT FROM original THEN
    EXECUTE replace(definition, original, updated);
  END IF;
END $migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
