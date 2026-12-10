-- Ensure Text Message Tracker, Phone Call Tracker, and Conversation Tracker jsonb columns
-- on Buyers are exposed in dealdesk_operational_mutation. Non-destructive and repeatable.
BEGIN;

ALTER TABLE public."Buyers"
  ADD COLUMN IF NOT EXISTS "Text Message Tracker" jsonb DEFAULT '[]'::jsonb;

ALTER TABLE public."Buyers"
  ADD COLUMN IF NOT EXISTS "Phone Call Tracker" jsonb DEFAULT '[]'::jsonb;

ALTER TABLE public."Buyers"
  ADD COLUMN IF NOT EXISTS "Conversation Tracker" jsonb DEFAULT '[]'::jsonb;

DO $migration$
DECLARE
  fn regprocedure := 'public.dealdesk_operational_mutation(text,text,jsonb,bigint,text,text,uuid,text,text,uuid,text)'::regprocedure;
  original text;
  updated text;
  definition text;
BEGIN
  SELECT prosrc, pg_get_functiondef(oid) INTO original, definition FROM pg_proc WHERE oid = fn;
  updated := original;

  IF position('''Text Message Tracker'',''Phone Call Tracker'',''Conversation Tracker''' IN updated) = 0 THEN
    updated := replace(
      updated,
      '''nextFollowUpDate'',''lastContactDate'',''website'',''socialMediaLinks'',''photo'',''Project Tracker''',
      '''nextFollowUpDate'',''lastContactDate'',''website'',''socialMediaLinks'',''photo'',''Project Tracker'',''Text Message Tracker'',''Phone Call Tracker'',''Conversation Tracker'''
    );
  END IF;

  IF position('''Text Message Tracker'',''[]''::jsonb' IN updated) = 0 THEN
    updated := replace(
      updated,
      '''status'',''New Lead'',''subscriptionStatus'',''Subscribed'',''propertiesBought'',0,''notes'',''[]''::jsonb,''Project Tracker'',''[]''::jsonb',
      '''status'',''New Lead'',''subscriptionStatus'',''Subscribed'',''propertiesBought'',0,''notes'',''[]''::jsonb,''Project Tracker'',''[]''::jsonb,''Text Message Tracker'',''[]''::jsonb,''Phone Call Tracker'',''[]''::jsonb,''Conversation Tracker'',''[]''::jsonb'
    );
  END IF;

  IF position('patch ? ''textMessageTracker''' IN updated) = 0 THEN
    updated := replace(
      updated,
      '-- Buy box merge for Buyers',
      '-- Buyer communication tracker alias normalization
  IF tbl=''Buyers'' AND p_tool IN (''create_buyer'',''update_buyer'') THEN
    IF patch ? ''textMessageTracker'' AND NOT(patch ? ''Text Message Tracker'') THEN
      patch := (patch - ''textMessageTracker'') || jsonb_build_object(''Text Message Tracker'', patch->''textMessageTracker'');
    ELSE
      patch := patch - ''textMessageTracker'';
    END IF;
    IF patch ? ''phoneCallTracker'' AND NOT(patch ? ''Phone Call Tracker'') THEN
      patch := (patch - ''phoneCallTracker'') || jsonb_build_object(''Phone Call Tracker'', patch->''phoneCallTracker'');
    ELSE
      patch := patch - ''phoneCallTracker'';
    END IF;
    IF patch ? ''conversationTracker'' AND NOT(patch ? ''Conversation Tracker'') THEN
      patch := (patch - ''conversationTracker'') || jsonb_build_object(''Conversation Tracker'', patch->''conversationTracker'');
    ELSE
      patch := patch - ''conversationTracker'';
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
