-- Ensure Text Message Tracker, Phone Call Tracker, and Conversation Tracker jsonb columns
-- exist on public."Agents", idempotently backfill legacy Sent Text To Agent -> Text Message Tracker
-- and Spoke With Agent -> Conversation Tracker with deduplication protection, and expose all 3
-- columns + camelCase aliases in dealdesk_operational_mutation.

BEGIN;

ALTER TABLE public."Agents"
  ADD COLUMN IF NOT EXISTS "Text Message Tracker" jsonb DEFAULT '[]'::jsonb;

ALTER TABLE public."Agents"
  ADD COLUMN IF NOT EXISTS "Phone Call Tracker" jsonb DEFAULT '[]'::jsonb;

ALTER TABLE public."Agents"
  ADD COLUMN IF NOT EXISTS "Conversation Tracker" jsonb DEFAULT '[]'::jsonb;

CREATE OR REPLACE FUNCTION pg_temp.safe_to_timestamptz(val text)
RETURNS timestamptz
LANGUAGE plpgsql
AS $$
DECLARE
  trimmed text;
BEGIN
  trimmed := BTRIM(COALESCE(val, ''));
  IF trimmed = '' THEN
    RETURN NULL;
  END IF;
  RETURN trimmed::timestamptz;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.format_est_12h(ts timestamptz)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  et_local timestamp;
  tz_abbr text;
BEGIN
  IF ts IS NULL THEN
    RETURN '';
  END IF;
  et_local := ts AT TIME ZONE 'America/New_York';
  tz_abbr := CASE
    WHEN EXTRACT(EPOCH FROM (et_local - (ts AT TIME ZONE 'UTC'))) = -14400 THEN 'EDT'
    ELSE 'EST'
  END;
  RETURN to_char(et_local, 'MM/DD/YYYY, FMHH12:MI AM') || ' ' || tz_abbr;
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.format_iso_utc(ts timestamptz)
RETURNS text
LANGUAGE plpgsql
AS $$
BEGIN
  IF ts IS NULL THEN
    RETURN '';
  END IF;
  RETURN to_char(ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
END;
$$;

-- 1. Backfill "Text Message Tracker" from sentTextToAgent + agentRelationshipDates->>'sentTextToAgent'
--    (falling back to matching activity_logs for user attribution / missing timestamp)
WITH text_log_lookup AS (
  SELECT
    al.entity_id,
    al.user_name,
    al.created_at AS log_ts,
    ROW_NUMBER() OVER (
      PARTITION BY al.entity_id
      ORDER BY al.created_at ASC NULLS LAST
    ) AS rn
  FROM public.activity_logs al
  WHERE al."pluginArchivedAt" IS NULL
    AND al.entity_type = 'AGENT'
    AND al.action_type = 'UPDATE'
    AND (
      al.metadata->>'sentTextToAgent' = 'true'
      OR al.description ILIKE '%Sent Text To Agent%'
    )
),
legacy_agent_sms AS (
  SELECT
    a.id AS agent_id,
    COALESCE(
      pg_temp.safe_to_timestamptz(a."agentRelationshipDates"->>'sentTextToAgent'),
      tl.log_ts
    ) AS resolved_ts,
    NULLIF(BTRIM(COALESCE(a."agentRelationshipDates"->>'sentTextToAgent', '')), '') AS raw_ts_text,
    COALESCE(NULLIF(BTRIM(COALESCE(a."acquisitionManager", '')), ''), NULLIF(BTRIM(COALESCE(tl.user_name, '')), '')) AS logged_by,
    NULLIF(BTRIM(COALESCE(a.name, CONCAT_WS(' ', a."agentFirstName", a."agentLastName"))), '') AS agent_name,
    NULLIF(BTRIM(COALESCE(a.phone, a."brokeragePhone", '')), '') AS agent_phone
  FROM public."Agents" a
  LEFT JOIN text_log_lookup tl
    ON tl.entity_id = a.id::text
   AND tl.rn = 1
  WHERE COALESCE(a."sentTextToAgent", false) = true
     OR (
       a."sentTextToAgent" IS DISTINCT FROM false
       AND NULLIF(BTRIM(COALESCE(a."agentRelationshipDates"->>'sentTextToAgent', '')), '') IS NOT NULL
     )
),
legacy_agent_sms_entries AS (
  SELECT
    ls.agent_id,
    ls.resolved_ts,
    jsonb_strip_nulls(
      jsonb_build_object(
        'id', 'legacy-agent-sent-text-' || ls.agent_id::text,
        'message', 'I sent a text message to the agent',
        'loggedAt', COALESCE(NULLIF(pg_temp.format_iso_utc(ls.resolved_ts), ''), ls.raw_ts_text, ''),
        'loggedAtEst', COALESCE(NULLIF(pg_temp.format_est_12h(ls.resolved_ts), ''), ls.raw_ts_text, 'Legacy Record'),
        'loggedBy', ls.logged_by,
        'agentName', ls.agent_name,
        'agentPhoneNumber', ls.agent_phone
      )
    ) AS entry_obj
  FROM legacy_agent_sms ls
),
existing_agent_sms_entries AS (
  SELECT
    a.id AS agent_id,
    e.ord,
    e.elem,
    pg_temp.safe_to_timestamptz(COALESCE(e.elem->>'loggedAt', e.elem->>'timestamp', e.elem->>'dateTime')) AS existing_ts
  FROM public."Agents" a
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(a."Text Message Tracker") = 'array' THEN a."Text Message Tracker"
      ELSE '[]'::jsonb
    END
  ) WITH ORDINALITY AS e(elem, ord)
),
filtered_legacy_agent_sms AS (
  SELECT
    lse.agent_id,
    lse.resolved_ts,
    lse.entry_obj
  FROM legacy_agent_sms_entries lse
  WHERE NOT EXISTS (
    SELECT 1
    FROM existing_agent_sms_entries ex
    WHERE ex.agent_id = lse.agent_id
      AND (
        ex.elem->>'id' = lse.entry_obj->>'id'
        OR ex.elem->>'id' = 'legacy-agent-sent-text'
        OR COALESCE(ex.elem->>'id', '') LIKE 'legacy-agent-sent-text%'
        OR (
          lse.resolved_ts IS NOT NULL
          AND ex.existing_ts IS NOT NULL
          AND ABS(EXTRACT(EPOCH FROM (ex.existing_ts - lse.resolved_ts))) <= 120
        )
      )
  )
),
combined_agent_sms AS (
  SELECT
    agent_id,
    elem,
    COALESCE(existing_ts, '-infinity'::timestamptz) AS sort_ts,
    0 AS is_legacy,
    ord AS sort_sub
  FROM existing_agent_sms_entries
  UNION ALL
  SELECT
    agent_id,
    entry_obj AS elem,
    COALESCE(resolved_ts, '-infinity'::timestamptz) AS sort_ts,
    1 AS is_legacy,
    0 AS sort_sub
  FROM filtered_legacy_agent_sms
),
aggregated_agent_sms AS (
  SELECT
    agent_id,
    jsonb_agg(elem ORDER BY sort_ts DESC, is_legacy ASC, sort_sub ASC) AS next_tracker
  FROM combined_agent_sms
  GROUP BY agent_id
)
UPDATE public."Agents" a
SET "Text Message Tracker" = agg.next_tracker
FROM aggregated_agent_sms agg
WHERE a.id = agg.agent_id
  AND agg.next_tracker IS DISTINCT FROM a."Text Message Tracker";

-- 2. Backfill "Conversation Tracker" from spokeWithAgent + agentRelationshipDates->>'spokeWithAgent'
--    (falling back to matching activity_logs for user attribution / missing timestamp)
WITH spoke_log_lookup AS (
  SELECT
    al.entity_id,
    al.user_name,
    al.created_at AS log_ts,
    ROW_NUMBER() OVER (
      PARTITION BY al.entity_id
      ORDER BY al.created_at ASC NULLS LAST
    ) AS rn
  FROM public.activity_logs al
  WHERE al."pluginArchivedAt" IS NULL
    AND al.entity_type = 'AGENT'
    AND al.action_type = 'UPDATE'
    AND (
      al.metadata->>'spokeWithAgent' = 'true'
      OR al.description ILIKE '%Spoke With Agent%'
    )
),
legacy_agent_conv AS (
  SELECT
    a.id AS agent_id,
    COALESCE(
      pg_temp.safe_to_timestamptz(a."agentRelationshipDates"->>'spokeWithAgent'),
      sl.log_ts
    ) AS resolved_ts,
    NULLIF(BTRIM(COALESCE(a."agentRelationshipDates"->>'spokeWithAgent', '')), '') AS raw_ts_text,
    COALESCE(NULLIF(BTRIM(COALESCE(a."acquisitionManager", '')), ''), NULLIF(BTRIM(COALESCE(sl.user_name, '')), '')) AS logged_by,
    NULLIF(BTRIM(COALESCE(a.name, CONCAT_WS(' ', a."agentFirstName", a."agentLastName"))), '') AS agent_name,
    NULLIF(BTRIM(COALESCE(a.phone, a."brokeragePhone", '')), '') AS agent_phone
  FROM public."Agents" a
  LEFT JOIN spoke_log_lookup sl
    ON sl.entity_id = a.id::text
   AND sl.rn = 1
  WHERE COALESCE(a."spokeWithAgent", false) = true
     OR (
       a."spokeWithAgent" IS DISTINCT FROM false
       AND NULLIF(BTRIM(COALESCE(a."agentRelationshipDates"->>'spokeWithAgent', '')), '') IS NOT NULL
     )
),
legacy_agent_conv_entries AS (
  SELECT
    lc.agent_id,
    lc.resolved_ts,
    jsonb_strip_nulls(
      jsonb_build_object(
        'id', 'legacy-agent-spoke-' || lc.agent_id::text,
        'message', 'I had a conversation live with the agent',
        'loggedAt', COALESCE(NULLIF(pg_temp.format_iso_utc(lc.resolved_ts), ''), lc.raw_ts_text, ''),
        'loggedAtEst', COALESCE(NULLIF(pg_temp.format_est_12h(lc.resolved_ts), ''), lc.raw_ts_text, 'Legacy Record'),
        'loggedBy', lc.logged_by,
        'agentName', lc.agent_name,
        'agentPhoneNumber', lc.agent_phone
      )
    ) AS entry_obj
  FROM legacy_agent_conv lc
),
existing_agent_conv_entries AS (
  SELECT
    a.id AS agent_id,
    e.ord,
    e.elem,
    pg_temp.safe_to_timestamptz(COALESCE(e.elem->>'loggedAt', e.elem->>'timestamp', e.elem->>'dateTime')) AS existing_ts
  FROM public."Agents" a
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(a."Conversation Tracker") = 'array' THEN a."Conversation Tracker"
      ELSE '[]'::jsonb
    END
  ) WITH ORDINALITY AS e(elem, ord)
),
filtered_legacy_agent_conv AS (
  SELECT
    lce.agent_id,
    lce.resolved_ts,
    lce.entry_obj
  FROM legacy_agent_conv_entries lce
  WHERE NOT EXISTS (
    SELECT 1
    FROM existing_agent_conv_entries ex
    WHERE ex.agent_id = lce.agent_id
      AND (
        ex.elem->>'id' = lce.entry_obj->>'id'
        OR ex.elem->>'id' = 'legacy-agent-spoke'
        OR COALESCE(ex.elem->>'id', '') LIKE 'legacy-agent-spoke%'
        OR (
          lce.resolved_ts IS NOT NULL
          AND ex.existing_ts IS NOT NULL
          AND ABS(EXTRACT(EPOCH FROM (ex.existing_ts - lce.resolved_ts))) <= 120
        )
      )
  )
),
combined_agent_conv AS (
  SELECT
    agent_id,
    elem,
    COALESCE(existing_ts, '-infinity'::timestamptz) AS sort_ts,
    0 AS is_legacy,
    ord AS sort_sub
  FROM existing_agent_conv_entries
  UNION ALL
  SELECT
    agent_id,
    entry_obj AS elem,
    COALESCE(resolved_ts, '-infinity'::timestamptz) AS sort_ts,
    1 AS is_legacy,
    0 AS sort_sub
  FROM filtered_legacy_agent_conv
),
aggregated_agent_conv AS (
  SELECT
    agent_id,
    jsonb_agg(elem ORDER BY sort_ts DESC, is_legacy ASC, sort_sub ASC) AS next_tracker
  FROM combined_agent_conv
  GROUP BY agent_id
)
UPDATE public."Agents" a
SET "Conversation Tracker" = agg.next_tracker
FROM aggregated_agent_conv agg
WHERE a.id = agg.agent_id
  AND agg.next_tracker IS DISTINCT FROM a."Conversation Tracker";

-- 3. Ensure all Agents tracker columns default cleanly to [] rather than NULL
UPDATE public."Agents"
SET
  "Text Message Tracker" = COALESCE("Text Message Tracker", '[]'::jsonb),
  "Phone Call Tracker" = COALESCE("Phone Call Tracker", '[]'::jsonb),
  "Conversation Tracker" = COALESCE("Conversation Tracker", '[]'::jsonb)
WHERE "Text Message Tracker" IS NULL
   OR "Phone Call Tracker" IS NULL
   OR "Conversation Tracker" IS NULL;

-- 4. Expose Agent communication tracker columns and camelCase aliases in dealdesk_operational_mutation
DO $migration$
DECLARE
  fn regprocedure := 'public.dealdesk_operational_mutation(text,text,jsonb,bigint,text,text,uuid,text,text,uuid,text)'::regprocedure;
  original text;
  updated text;
  definition text;
BEGIN
  SELECT prosrc, pg_get_functiondef(oid) INTO original, definition FROM pg_proc WHERE oid = fn;
  updated := original;

  IF position('''acquisitionManager'',''doNotCall'',''nextFollowUpDate'',''lastContactDate'',''Text Message Tracker'',''Phone Call Tracker'',''Conversation Tracker''' IN updated) = 0 THEN
    updated := replace(
      updated,
      '''acquisitionManager'',''doNotCall'',''nextFollowUpDate'',''lastContactDate''',
      '''acquisitionManager'',''doNotCall'',''nextFollowUpDate'',''lastContactDate'',''Text Message Tracker'',''Phone Call Tracker'',''Conversation Tracker'''
    );
  END IF;

  IF position('''subscriptionStatus'',''Subscribed'',''notes'',''[]''::jsonb,''closedDealIds'',''[]''::jsonb,''Text Message Tracker'',''[]''::jsonb' IN updated) = 0 THEN
    updated := replace(
      updated,
      '''subscriptionStatus'',''Subscribed'',''notes'',''[]''::jsonb,''closedDealIds'',''[]''::jsonb',
      '''subscriptionStatus'',''Subscribed'',''notes'',''[]''::jsonb,''closedDealIds'',''[]''::jsonb,''Text Message Tracker'',''[]''::jsonb,''Phone Call Tracker'',''[]''::jsonb,''Conversation Tracker'',''[]''::jsonb'
    );
  END IF;

  IF position('tbl=''Agents'' AND p_tool IN (''create_agent'',''update_agent'')' IN updated) = 0 THEN
    updated := replace(
      updated,
      '-- Buy box merge for Buyers',
      '-- Agent communication tracker alias normalization
  IF tbl=''Agents'' AND p_tool IN (''create_agent'',''update_agent'') THEN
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
