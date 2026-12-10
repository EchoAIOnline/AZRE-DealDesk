-- Add Text Message Tracker & Phone Call Tracker JSONB columns to OffMarketProperties
-- and idempotently backfill historical Text Message 1-3 Sent and Called Owner Try 1-3 entries
-- with ISO UTC timestamps and EST/EDT 12-hour formatted timestamps (newest-first).

ALTER TABLE public."OffMarketProperties"
  ADD COLUMN IF NOT EXISTS "Text Message Tracker" jsonb;

ALTER TABLE public."OffMarketProperties"
  ADD COLUMN IF NOT EXISTS "Phone Call Tracker" jsonb;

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

-- 1. Backfill Text Message Tracker from Text Message 1/2/3 Sent + TMS 1/2/3 Date and Time
--    (falling back to matching OWNER_TEXT_SENT activity_logs for user attribution / missing timestamp)
WITH log_lookup AS (
  SELECT
    al.entity_id,
    NULLIF(al.metadata->>'textTry', '')::int AS try_num,
    al.user_name,
    COALESCE(
      pg_temp.safe_to_timestamptz(al.metadata->>'tmsDateTime'),
      al.created_at
    ) AS log_ts,
    ROW_NUMBER() OVER (
      PARTITION BY al.entity_id, NULLIF(al.metadata->>'textTry', '')::int
      ORDER BY al.created_at ASC NULLS LAST
    ) AS rn
  FROM public.activity_logs al
  WHERE al."pluginArchivedAt" IS NULL
    AND al.action_type = 'OWNER_TEXT_SENT'
    AND al.entity_type = 'OFF_MARKET_PROPERTY'
    AND NULLIF(al.metadata->>'textTry', '') ~ '^[123]$'
),
legacy_sms AS (
  SELECT
    p.id AS property_id,
    t.try_num,
    COALESCE(
      pg_temp.safe_to_timestamptz(t.raw_ts),
      ll.log_ts
    ) AS resolved_ts,
    NULLIF(BTRIM(COALESCE(t.raw_ts, '')), '') AS raw_ts_text,
    ll.user_name AS logged_by
  FROM public."OffMarketProperties" p
  CROSS JOIN LATERAL (
    VALUES
      (1, COALESCE(p."Text Message 1 Sent", false), p."TMS 1 Date and Time"::text),
      (2, COALESCE(p."Text Message 2 Sent", false), p."TMS 2 Date and Time"::text),
      (3, COALESCE(p."Text Message 3 Sent", false), p."TMS 3 Date and Time"::text)
  ) AS t(try_num, is_sent, raw_ts)
  LEFT JOIN log_lookup ll
    ON ll.entity_id = p.id::text
   AND ll.try_num = t.try_num
   AND ll.rn = 1
  WHERE t.is_sent = true
     OR NULLIF(BTRIM(COALESCE(t.raw_ts, '')), '') IS NOT NULL
),
legacy_sms_entries AS (
  SELECT
    ls.property_id,
    ls.try_num,
    ls.resolved_ts,
    jsonb_build_object(
      'id', 'legacy-sms-try-' || ls.try_num::text,
      'message', 'I sent a text message to the owner',
      'loggedAt', COALESCE(NULLIF(pg_temp.format_iso_utc(ls.resolved_ts), ''), ls.raw_ts_text, ''),
      'loggedAtEst', COALESCE(NULLIF(pg_temp.format_est_12h(ls.resolved_ts), ''), ls.raw_ts_text, ''),
      'loggedBy', ls.logged_by
    ) AS entry_obj
  FROM legacy_sms ls
),
existing_sms_entries AS (
  SELECT
    p.id AS property_id,
    e.ord,
    e.elem,
    pg_temp.safe_to_timestamptz(COALESCE(e.elem->>'loggedAt', e.elem->>'timestamp', e.elem->>'dateTime')) AS existing_ts
  FROM public."OffMarketProperties" p
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(p."Text Message Tracker") = 'array' THEN p."Text Message Tracker"
      ELSE '[]'::jsonb
    END
  ) WITH ORDINALITY AS e(elem, ord)
),
filtered_legacy_sms AS (
  SELECT
    lse.property_id,
    lse.try_num,
    lse.resolved_ts,
    lse.entry_obj
  FROM legacy_sms_entries lse
  WHERE NOT EXISTS (
    SELECT 1
    FROM existing_sms_entries ex
    WHERE ex.property_id = lse.property_id
      AND (
        ex.elem->>'id' = lse.entry_obj->>'id'
        OR ex.elem->>'id' = ('legacy-sms-try-' || lse.property_id::text || '-' || lse.try_num::text)
        OR (
          lse.resolved_ts IS NOT NULL
          AND ex.existing_ts IS NOT NULL
          AND ABS(EXTRACT(EPOCH FROM (ex.existing_ts - lse.resolved_ts))) <= 120
        )
      )
  )
),
combined_sms AS (
  SELECT
    property_id,
    elem,
    COALESCE(existing_ts, '-infinity'::timestamptz) AS sort_ts,
    0 AS is_legacy,
    ord AS sort_sub
  FROM existing_sms_entries
  UNION ALL
  SELECT
    property_id,
    entry_obj AS elem,
    COALESCE(resolved_ts, '-infinity'::timestamptz) AS sort_ts,
    1 AS is_legacy,
    -try_num AS sort_sub
  FROM filtered_legacy_sms
),
aggregated_sms AS (
  SELECT
    property_id,
    jsonb_agg(elem ORDER BY sort_ts DESC, is_legacy ASC, sort_sub ASC) AS next_tracker
  FROM combined_sms
  GROUP BY property_id
)
UPDATE public."OffMarketProperties" p
SET "Text Message Tracker" = a.next_tracker
FROM aggregated_sms a
WHERE p.id = a.property_id
  AND a.next_tracker IS DISTINCT FROM p."Text Message Tracker";

-- 2. Backfill Phone Call Tracker from Called Owner Try 1/2/3 + Called Try 1/2/3 Date and Time
WITH legacy_calls AS (
  SELECT
    p.id AS property_id,
    c.try_num,
    pg_temp.safe_to_timestamptz(c.raw_ts) AS resolved_ts,
    NULLIF(BTRIM(COALESCE(c.raw_ts, '')), '') AS raw_ts_text
  FROM public."OffMarketProperties" p
  CROSS JOIN LATERAL (
    VALUES
      (1, COALESCE(p."Called Owner Try 1", false), p."Called Try 1 Date and Time"::text),
      (2, COALESCE(p."Called Owner Try 2", false), p."Called Try 2 Date and Time"::text),
      (3, COALESCE(p."Called Owner Try 3", false), p."Called Try 3 Date and Time"::text)
  ) AS c(try_num, is_called, raw_ts)
  WHERE c.is_called = true
     OR NULLIF(BTRIM(COALESCE(c.raw_ts, '')), '') IS NOT NULL
),
legacy_call_entries AS (
  SELECT
    lc.property_id,
    lc.try_num,
    lc.resolved_ts,
    jsonb_build_object(
      'id', 'legacy-call-try-' || lc.try_num::text,
      'message', 'I called the owner',
      'loggedAt', COALESCE(NULLIF(pg_temp.format_iso_utc(lc.resolved_ts), ''), lc.raw_ts_text, ''),
      'loggedAtEst', COALESCE(NULLIF(pg_temp.format_est_12h(lc.resolved_ts), ''), lc.raw_ts_text, ''),
      'loggedBy', NULL
    ) AS entry_obj
  FROM legacy_calls lc
),
existing_call_entries AS (
  SELECT
    p.id AS property_id,
    e.ord,
    e.elem,
    pg_temp.safe_to_timestamptz(COALESCE(e.elem->>'loggedAt', e.elem->>'timestamp', e.elem->>'dateTime')) AS existing_ts
  FROM public."OffMarketProperties" p
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(p."Phone Call Tracker") = 'array' THEN p."Phone Call Tracker"
      ELSE '[]'::jsonb
    END
  ) WITH ORDINALITY AS e(elem, ord)
),
filtered_legacy_calls AS (
  SELECT
    lce.property_id,
    lce.try_num,
    lce.resolved_ts,
    lce.entry_obj
  FROM legacy_call_entries lce
  WHERE NOT EXISTS (
    SELECT 1
    FROM existing_call_entries ex
    WHERE ex.property_id = lce.property_id
      AND (
        ex.elem->>'id' = lce.entry_obj->>'id'
        OR ex.elem->>'id' = ('legacy-call-try-' || lce.property_id::text || '-' || lce.try_num::text)
        OR (
          lce.resolved_ts IS NOT NULL
          AND ex.existing_ts IS NOT NULL
          AND ABS(EXTRACT(EPOCH FROM (ex.existing_ts - lce.resolved_ts))) <= 120
        )
      )
  )
),
combined_calls AS (
  SELECT
    property_id,
    elem,
    COALESCE(existing_ts, '-infinity'::timestamptz) AS sort_ts,
    0 AS is_legacy,
    ord AS sort_sub
  FROM existing_call_entries
  UNION ALL
  SELECT
    property_id,
    entry_obj AS elem,
    COALESCE(resolved_ts, '-infinity'::timestamptz) AS sort_ts,
    1 AS is_legacy,
    -try_num AS sort_sub
  FROM filtered_legacy_calls
),
aggregated_calls AS (
  SELECT
    property_id,
    jsonb_agg(elem ORDER BY sort_ts DESC, is_legacy ASC, sort_sub ASC) AS next_tracker
  FROM combined_calls
  GROUP BY property_id
)
UPDATE public."OffMarketProperties" p
SET "Phone Call Tracker" = a.next_tracker
FROM aggregated_calls a
WHERE p.id = a.property_id
  AND a.next_tracker IS DISTINCT FROM p."Phone Call Tracker";

NOTIFY pgrst, 'reload schema';
