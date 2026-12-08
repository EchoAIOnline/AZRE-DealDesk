-- Repair missing historical createdAt & stage transition timestamps from authoritative logs/audit records,
-- enforce immutable non-null createdAt preservation on Deals & JVDeals, and update dealdesk_operational_mutation
-- so creation/move/edit mutations preserve createdAt and track stage transition timestamps accurately.
-- Non-destructive and repeatable: never deletes deals, never alters existing non-null createdAt, and never substitutes now() for unknown historical dates.
BEGIN;

-- 1. Ensure createdAt defaults and safe column definitions exist
ALTER TABLE public."Deals" ADD COLUMN IF NOT EXISTS "createdAt" timestamp with time zone DEFAULT now();
ALTER TABLE public."Deals" ALTER COLUMN "createdAt" SET DEFAULT now();
ALTER TABLE public."JVDeals" ADD COLUMN IF NOT EXISTS "createdAt" text DEFAULT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');

-- 2. Trigger functions guaranteeing createdAt is set on INSERT and immutable once present on UPDATE
CREATE OR REPLACE FUNCTION public.dealdesk_deals_created_at_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."createdAt" IS NULL THEN
      NEW."createdAt" := now();
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD."createdAt" IS NOT NULL THEN
      NEW."createdAt" := OLD."createdAt";
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.dealdesk_jv_deals_created_at_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF nullif(trim(coalesce(NEW."createdAt"::text, '')), '') IS NULL THEN
      NEW."createdAt" := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF nullif(trim(coalesce(OLD."createdAt"::text, '')), '') IS NOT NULL THEN
      NEW."createdAt" := OLD."createdAt";
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS dealdesk_deals_created_at_guard ON public."Deals";
CREATE TRIGGER dealdesk_deals_created_at_guard
  BEFORE INSERT OR UPDATE ON public."Deals"
  FOR EACH ROW EXECUTE FUNCTION public.dealdesk_deals_created_at_guard();

DROP TRIGGER IF EXISTS dealdesk_jv_deals_created_at_guard ON public."JVDeals";
CREATE TRIGGER dealdesk_jv_deals_created_at_guard
  BEFORE INSERT OR UPDATE ON public."JVDeals"
  FOR EACH ROW EXECUTE FUNCTION public.dealdesk_jv_deals_created_at_guard();

-- 3. Authoritative historical createdAt recovery for Deals with NULL createdAt
--    (never uses now(), UPDATE events, or MLS dateListed; unrecoverable records remain NULL)
WITH audit_create AS (
  SELECT
    entity_id,
    min(created_at) AS earliest_created_at
  FROM public."PluginMutationAudit"
  WHERE tool IN ('create_deal', 'create_jv_deal', 'import_from_zillow')
    AND entity_id IS NOT NULL
  GROUP BY entity_id
),
activity_create AS (
  SELECT
    entity_id,
    min(created_at) AS earliest_created_at
  FROM public.activity_logs
  WHERE action_type IN ('CREATE', 'DEAL_CREATED')
    AND entity_type = 'DEAL'
    AND "pluginArchivedAt" IS NULL
    AND entity_id IS NOT NULL
  GROUP BY entity_id
),
tracking_create AS (
  SELECT
    d.id::text AS entity_id,
    coalesce(
      min(CASE WHEN elem->>'user' = 'Initial' THEN (elem->>'date')::timestamptz END),
      min((elem->>'date')::timestamptz)
    ) AS earliest_created_at
  FROM public."Deals" d
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(d."offerDecisionTracking") = 'array' THEN d."offerDecisionTracking"
      ELSE '[]'::jsonb
    END
  ) elem
  WHERE d."createdAt" IS NULL
    AND nullif(trim(coalesce(elem->>'date', '')), '') IS NOT NULL
    AND (elem->>'date') ~ '^\d{4}-\d{2}-\d{2}'
  GROUP BY d.id
),
recovered_deals AS (
  SELECT
    d.id,
    coalesce(
      ac.earliest_created_at,
      al.earliest_created_at,
      tc.earliest_created_at
    ) AS recovered_ts
  FROM public."Deals" d
  LEFT JOIN audit_create ac ON ac.entity_id = d.id::text
  LEFT JOIN activity_create al ON al.entity_id = d.id::text
  LEFT JOIN tracking_create tc ON tc.entity_id = d.id::text
  WHERE d."createdAt" IS NULL
)
UPDATE public."Deals" d
SET "createdAt" = r.recovered_ts
FROM recovered_deals r
WHERE d.id = r.id
  AND d."createdAt" IS NULL
  AND r.recovered_ts IS NOT NULL;

-- Same authoritative recovery for JVDeals where createdAt is NULL or blank
WITH audit_create AS (
  SELECT
    entity_id,
    min(created_at) AS earliest_created_at
  FROM public."PluginMutationAudit"
  WHERE tool IN ('create_deal', 'create_jv_deal', 'import_from_zillow')
    AND entity_id IS NOT NULL
  GROUP BY entity_id
),
activity_create AS (
  SELECT
    entity_id,
    min(created_at) AS earliest_created_at
  FROM public.activity_logs
  WHERE action_type IN ('CREATE', 'DEAL_CREATED')
    AND entity_type = 'DEAL'
    AND "pluginArchivedAt" IS NULL
    AND entity_id IS NOT NULL
  GROUP BY entity_id
),
tracking_create AS (
  SELECT
    j.id::text AS entity_id,
    coalesce(
      min(CASE WHEN elem->>'user' = 'Initial' THEN (elem->>'date')::timestamptz END),
      min((elem->>'date')::timestamptz)
    ) AS earliest_created_at
  FROM public."JVDeals" j
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(j."offerDecisionTracking") = 'array' THEN j."offerDecisionTracking"
      ELSE '[]'::jsonb
    END
  ) elem
  WHERE nullif(trim(coalesce(j."createdAt"::text, '')), '') IS NULL
    AND nullif(trim(coalesce(elem->>'date', '')), '') IS NOT NULL
    AND (elem->>'date') ~ '^\d{4}-\d{2}-\d{2}'
  GROUP BY j.id
),
recovered_jv AS (
  SELECT
    j.id,
    coalesce(
      ac.earliest_created_at,
      al.earliest_created_at,
      tc.earliest_created_at
    ) AS recovered_ts
  FROM public."JVDeals" j
  LEFT JOIN audit_create ac ON ac.entity_id = j.id::text
  LEFT JOIN activity_create al ON al.entity_id = j.id::text
  LEFT JOIN tracking_create tc ON tc.entity_id = j.id::text
  WHERE nullif(trim(coalesce(j."createdAt"::text, '')), '') IS NULL
)
UPDATE public."JVDeals" j
SET "createdAt" = to_char(r.recovered_ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
FROM recovered_jv r
WHERE j.id = r.id
  AND nullif(trim(coalesce(j."createdAt"::text, '')), '') IS NULL
  AND r.recovered_ts IS NOT NULL;

-- 4. Non-destructive recovery of missing stage-transition dates on Deals from offerDecisionTracking (ET calendar date)
WITH uc_dates AS (
  SELECT
    d.id,
    (max((elem->>'date')::timestamptz) AT TIME ZONE 'America/New_York')::date AS et_date
  FROM public."Deals" d
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(d."offerDecisionTracking") = 'array' THEN d."offerDecisionTracking" ELSE '[]'::jsonb END
  ) elem
  WHERE d."underContractDate" IS NULL
    AND elem->>'status' IN ('Seller Accepted Offer', 'Agent Sending Contract', 'Deal Under Contract')
    AND (elem->>'date') ~ '^\d{4}-\d{2}-\d{2}'
  GROUP BY d.id
)
UPDATE public."Deals" d
SET "underContractDate" = u.et_date
FROM uc_dates u
WHERE d.id = u.id AND d."underContractDate" IS NULL;

WITH closed_dates AS (
  SELECT
    d.id,
    (max((elem->>'date')::timestamptz) AT TIME ZONE 'America/New_York')::date AS et_date
  FROM public."Deals" d
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(d."offerDecisionTracking") = 'array' THEN d."offerDecisionTracking" ELSE '[]'::jsonb END
  ) elem
  WHERE d."closedDate" IS NULL
    AND elem->>'status' IN ('Deal Successfully Closed', 'Closed - Sold')
    AND (elem->>'date') ~ '^\d{4}-\d{2}-\d{2}'
  GROUP BY d.id
)
UPDATE public."Deals" d
SET "closedDate" = c.et_date
FROM closed_dates c
WHERE d.id = c.id AND d."closedDate" IS NULL;

WITH declined_dates AS (
  SELECT
    d.id,
    (max((elem->>'date')::timestamptz) AT TIME ZONE 'America/New_York')::date AS et_date
  FROM public."Deals" d
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(d."offerDecisionTracking") = 'array' THEN d."offerDecisionTracking" ELSE '[]'::jsonb END
  ) elem
  WHERE d."declinedDate" IS NULL
    AND elem->>'status' IN (
      'Listing Removed - Now Off Market', 'Listing Removed - Now Off-Market',
      'Offer Declined', 'Offer Declined and Sold', 'Sold To Another Investor',
      'Priced Too High To Buy', 'No Longer Interested In Buying', 'No Longer Interested In Property',
      'Declined', 'Deal No Longer Available', 'Deal Canceled', 'Canceled'
    )
    AND (elem->>'date') ~ '^\d{4}-\d{2}-\d{2}'
  GROUP BY d.id
)
UPDATE public."Deals" d
SET "declinedDate" = dec.et_date
FROM declined_dates dec
WHERE d.id = dec.id AND d."declinedDate" IS NULL;

-- 5. Update dealdesk_operational_mutation to always record createdAt explicitly on create_deal / create_jv_deal,
--    preserve createdAt on move_deal / update, and automatically stamp stage transition dates in America/New_York.
CREATE OR REPLACE FUNCTION public.dealdesk_operational_mutation(
  p_tool text,
  p_id text,
  p_patch jsonb,
  p_revision bigint,
  p_note text,
  p_category text,
  p_user uuid,
  p_client text,
  p_session text,
  p_request uuid DEFAULT NULL,
  p_source text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  org constant text := 'org_azre_00001';
  tbl text;
  target_tbl text;
  allowed text[];
  old_row jsonb := '{}';
  new_row jsonb;
  patch jsonb := coalesce(p_patch, '{}'::jsonb);
  cols text;
  expr text;
  changed text[];
  duplicates jsonb;
  notes jsonb;
  note text;
  note_col text;
  raw_note text;
  existing_box jsonb;
  merged_box jsonb;
  body jsonb;
  replay public."PluginMutationAudit"%ROWTYPE;
  result jsonb;
  has_queue boolean;
  is_bigint_pk boolean := false;
  is_create boolean := false;
  is_delete boolean := false;
  is_note boolean := false;
  move_target text;
  src_tbl text;
  dst_tbl text;
  moved_id text;
  clean_patch jsonb;
  supported_cols text[];
  ts_note text;
  new_decision text;
  et_today_text text := to_char((now() AT TIME ZONE 'America/New_York')::date, 'YYYY-MM-DD');
  ws_tables constant text[] := ARRAY['JVDeals','Wholesalers','Brokerages','Contacts','EmailLists','Campaigns','EmailTemplates','OfferTemplates','sender_emails','activity_logs','InboxMessages','MarketData','Integrations','OffMarketOfferTextMessageGenerator'];
  all_tables constant text[] := ARRAY['Deals','JVDeals','Buyers','Agents','Wholesalers','OffMarketProperties','OffMarketOfferTextMessageGenerator','PluginTasks','Brokerages','Contacts','EmailLists','Campaigns','EmailTemplates','OfferTemplates','sender_emails','activity_logs','InboxMessages','MarketData','Integrations'];
  deal_cols constant text[] := ARRAY[
    'queueStatus',
    'comparable1','comparable2','comparable3',
    'newConstructionComparable1','newConstructionComparable2','newConstructionComparable3',
    'renovationComparable1','renovationComparable2','renovationComparable3',
    'address','mls','listPrice','offerPrice','maximumOffer','sellerCounterOffer','dispositionPrice',
    'agentName','agentPhone','agentEmail','agentBrokerage','agentBrokerPhone','secondAgentId','thirdAgentId',
    'acquisitionManager','offerDecision','subMarket','neighborhood','county','dealType','propertyType',
    'listingDescription','originalAskingPrice','reducedAskingPrice','negotiatedAskingPrice','desiredWholesaleProfit',
    'renovationEstimate','newConstructionEstimate','renovationARV','newConstructionARV',
    'renovationARVToggle','newConstructionARVToggle','arvCalculationType',
    'bedrooms','bathrooms','sqft','lotSqft','yearBuilt',
    'nextFollowUpDate','lastContactDate','interestLevel','contactStatus','agentContacted','priceReductionAlert',
    'status','zoning','listingType','listingStatus','forSaleBy','dateListed','inspectionDate','emdDate',
    'underContractDate','closedDate','declinedDate','lockBoxCode','dispo','documents','motivationSignals',
    'renovationWorkflow','feasibilityStudy','photos','picturesFolderId','excludeStreetView',
    'loiSent','loiSentDate','loiSentBy','ownerLLCName','ownerPersonalName','ownerAddress','ownerPhones',
    'interestedBuyers','buyersWhoPassed'
  ];
  jv_cols constant text[] := deal_cols || ARRAY['pipelineType','queueStatus'];
  buyer_cols constant text[] := ARRAY['name','companyName','email','phone','status','subscriptionStatus','propertiesBought','buyBox','about','nextFollowUpDate','lastContactDate','website','socialMediaLinks','photo'];
  agent_cols constant text[] := ARRAY['name','agentFirstName','agentLastName','phone','email','brokerage','brokeragePhone','brokerageEmail','brokerageAddress','photo','spokeWithAgent','investorFriendly','agreedToSend','loiSent','loiSentDate','hasClosedDeals','sentTextToAgent','agentRespondedToText','agentSentDeal','agentRelationshipDates','closedDealIds','subscriptionStatus','acquisitionManager','doNotCall','nextFollowUpDate','lastContactDate'];
  wholesaler_cols constant text[] := ARRAY['name','companyName','phone','email','status','wholesalerType','properties','lastContactDate','nextFollowUpDate','photo','closedDealIds','subscriptionStatus'];
BEGIN
  IF p_session IS NULL OR length(p_session)=0 OR NOT EXISTS(
    SELECT 1 FROM public."PluginOAuthGrants"
    WHERE user_id=p_user AND client_id=p_client AND organization_id=org
      AND resource='https://dealdesk.asharizakargroup.com/api/mcp' AND enabled AND operational_writes
  ) THEN
    RETURN jsonb_build_object('error',jsonb_build_object('code','WRITES_DISABLED','message','Operational editing is not approved for this identity.'));
  END IF;

  IF p_tool NOT IN (
    'create_deal','update_deal','add_deal_note','delete_deal','move_deal',
    'create_jv_deal','update_jv_deal','add_jv_deal_note','delete_jv_deal',
    'create_buyer','update_buyer','add_buyer_note','delete_buyer',
    'create_agent','update_agent','add_agent_note','delete_agent',
    'create_wholesaler','update_wholesaler','add_wholesaler_note','delete_wholesaler',
    'move_contact',
    'create_off_market_property','update_off_market_property','add_off_market_note','delete_off_market_property','upsert_off_market_templates',
    'create_task','update_task','delete_task',
    'archive_record','restore_record',
    'create_workspace_record','update_workspace_record','delete_workspace_record'
  ) THEN
    RETURN jsonb_build_object('error',jsonb_build_object('code','TOOL_UNAVAILABLE','message','This operation is unavailable.'));
  END IF;

  IF p_source IS NOT NULL AND p_source<>p_tool
     AND NOT(p_source='import_from_zillow' AND p_tool='create_deal')
     AND NOT(p_source='update_offer' AND p_tool='update_deal')
     AND NOT(p_source='create_note' AND p_tool IN ('add_deal_note','add_jv_deal_note','add_buyer_note','add_agent_note','add_wholesaler_note','add_off_market_note')) THEN
    RAISE EXCEPTION 'Invalid source';
  END IF;

  IF jsonb_typeof(patch) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid patch'; END IF;

  is_create := p_tool IN ('create_deal','create_jv_deal','create_buyer','create_agent','create_wholesaler','create_off_market_property','create_task','create_workspace_record');
  is_delete := p_tool IN ('delete_deal','delete_jv_deal','delete_buyer','delete_agent','delete_wholesaler','delete_off_market_property','delete_task','delete_workspace_record');
  is_note := p_tool IN ('add_deal_note','add_jv_deal_note','add_buyer_note','add_agent_note','add_wholesaler_note','add_off_market_note');

  tbl := CASE
    WHEN p_tool IN ('create_task','update_task','delete_task') THEN 'PluginTasks'
    WHEN p_tool IN ('create_jv_deal','update_jv_deal','add_jv_deal_note','delete_jv_deal') THEN 'JVDeals'
    WHEN p_tool IN ('create_buyer','update_buyer','add_buyer_note','delete_buyer') THEN 'Buyers'
    WHEN p_tool IN ('create_agent','update_agent','add_agent_note','delete_agent') THEN 'Agents'
    WHEN p_tool IN ('create_wholesaler','update_wholesaler','add_wholesaler_note','delete_wholesaler') THEN 'Wholesalers'
    WHEN p_tool IN ('create_off_market_property','update_off_market_property','add_off_market_note','delete_off_market_property') THEN 'OffMarketProperties'
    WHEN p_tool='upsert_off_market_templates' THEN 'OffMarketOfferTextMessageGenerator'
    WHEN p_tool IN ('archive_record','restore_record','create_workspace_record','update_workspace_record','delete_workspace_record') THEN patch->>'_table'
    WHEN p_tool='move_contact' THEN patch->>'source_table'
    ELSE 'Deals'
  END;

  IF tbl IS NULL OR NOT(tbl = ANY(all_tables)) THEN
    RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_REQUEST','message','Unsupported record table.'));
  END IF;
  IF p_tool IN ('create_workspace_record','update_workspace_record','delete_workspace_record') AND NOT(tbl = ANY(ws_tables)) THEN
    RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_REQUEST','message','Use the dedicated tool for this entity type or a supported workspace table.'));
  END IF;

  is_bigint_pk := tbl IN ('OffMarketProperties','OffMarketOfferTextMessageGenerator');

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(org||':operational',0));
  IF tbl='Deals' AND (p_tool='create_deal' OR patch ? 'address' OR patch ? 'mls') THEN
    LOCK TABLE public."Deals" IN SHARE ROW EXCLUSIVE MODE;
  END IF;
  IF tbl='Buyers' AND (p_tool='create_buyer' OR patch ? 'email' OR patch ? 'phone' OR patch ? 'name') THEN
    LOCK TABLE public."Buyers" IN SHARE ROW EXCLUSIVE MODE;
  END IF;

  body := jsonb_build_object(
    'tool',coalesce(p_source,p_tool),
    'patch',p_patch,
    'note',p_note,
    'category',p_category,
    'target',CASE WHEN is_note OR is_delete OR p_tool IN ('archive_record','restore_record','move_deal','move_contact') THEN p_id ELSE NULL END
  );

  IF p_request IS NOT NULL THEN
    SELECT * INTO replay FROM public."PluginMutationAudit" WHERE user_id=p_user AND client_id=p_client AND request_id=p_request;
    IF FOUND THEN
      IF replay.request_body=body THEN RETURN replay.result||jsonb_build_object('replayed',true); END IF;
      RETURN jsonb_build_object('error',jsonb_build_object('code','REQUEST_ID_REUSED','message','This request_id was used for a different operation.'));
    END IF;
  END IF;

  IF p_tool IN ('create_workspace_record','update_workspace_record') THEN
    patch := coalesce(patch->'_fields','{}'::jsonb);
    IF jsonb_typeof(patch) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(patch))=0 THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_REQUEST','message','fields object must not be empty.'));
    END IF;
    IF patch ? 'organization_id' OR patch ? 'pluginRevision' OR patch ? 'pluginArchivedAt' OR patch ? 'pluginArchiveReason' THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_REQUEST','message','Internal fields cannot be assigned directly.'));
    END IF;
    SELECT array_agg(column_name::text) INTO supported_cols FROM information_schema.columns WHERE table_schema='public' AND table_name=tbl;
    IF EXISTS(SELECT 1 FROM jsonb_object_keys(patch) k WHERE NOT(k=ANY(supported_cols))) THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_REQUEST','message','Unsupported field for '||tbl||'.'));
    END IF;
  ELSIF tbl='OffMarketProperties' AND p_tool IN ('create_off_market_property','update_off_market_property') THEN
    IF patch ? 'organization_id' OR patch ? 'pluginRevision' OR patch ? 'pluginArchivedAt' OR patch ? 'pluginArchiveReason' OR patch ? 'id' THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_REQUEST','message','Internal fields cannot be assigned directly.'));
    END IF;
    SELECT array_agg(column_name::text) INTO supported_cols FROM information_schema.columns WHERE table_schema='public' AND table_name='OffMarketProperties';
    IF EXISTS(SELECT 1 FROM jsonb_object_keys(patch) k WHERE NOT(k=ANY(supported_cols))) THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_REQUEST','message','Unsupported OffMarketProperties field.'));
    END IF;
  ELSIF p_tool='upsert_off_market_templates' THEN
    allowed := ARRAY['Text Message Template 1','Text Message Template 2','Text Message Template 3','Text Message Template 4'];
    IF EXISTS(SELECT 1 FROM jsonb_object_keys(patch) k WHERE NOT(k=ANY(allowed))) THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_REQUEST','message','Unsupported template field.'));
    END IF;
  ELSIF p_tool IN ('archive_record','restore_record','delete_workspace_record') OR is_delete THEN
    patch := '{}'::jsonb;
  ELSIF p_tool='move_deal' THEN
    move_target := patch->>'target_pipeline';
    IF move_target NOT IN ('mls','off-market','azre-queue','dfd') THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_REQUEST','message','target_pipeline must be mls, off-market, azre-queue, or dfd.'));
    END IF;
  ELSIF p_tool='move_contact' THEN
    src_tbl := patch->>'source_table';
    dst_tbl := patch->>'target_table';
    IF src_tbl NOT IN ('Buyers','Agents','Wholesalers') OR dst_tbl NOT IN ('Buyers','Agents','Wholesalers') OR src_tbl=dst_tbl THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_REQUEST','message','Provide distinct source_table and target_table among Buyers, Agents, Wholesalers.'));
    END IF;
  ELSE
    allowed := CASE
      WHEN is_note THEN ARRAY[]::text[]
      WHEN tbl='Deals' THEN deal_cols
      WHEN tbl='JVDeals' THEN jv_cols
      WHEN tbl='Buyers' THEN buyer_cols
      WHEN tbl='Agents' THEN agent_cols
      WHEN tbl='Wholesalers' THEN wholesaler_cols
      WHEN p_tool='create_task' THEN ARRAY['title','description','dueDate','assignee','status','priority','entityType','entityId']
      ELSE ARRAY['title','description','dueDate','assignee','status','priority']
    END;
    IF EXISTS(SELECT 1 FROM jsonb_object_keys(patch) k WHERE NOT(k=ANY(allowed))) THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_REQUEST','message','Unsupported field.'));
    END IF;
  END IF;

  IF p_tool='move_deal' THEN
    EXECUTE 'SELECT to_jsonb(t) FROM public."Deals" t WHERE id::text=$1 AND organization_id=$2 FOR UPDATE' INTO old_row USING p_id,org;
    src_tbl := 'Deals';
    IF old_row IS NULL THEN
      EXECUTE 'SELECT to_jsonb(t) FROM public."JVDeals" t WHERE id::text=$1 AND organization_id=$2 FOR UPDATE' INTO old_row USING p_id,org;
      src_tbl := 'JVDeals';
    END IF;
    IF old_row IS NULL THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','NOT_FOUND','message','Deal not found in this organization.'));
    END IF;
    IF old_row->>'pluginArchivedAt' IS NOT NULL THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','ARCHIVED','message','Archived records cannot be moved.'));
    END IF;
    IF p_revision IS NULL OR (old_row->>'pluginRevision')::bigint<>p_revision THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','CONFLICT','message','Record changed. Reread its current _revision and reconcile before retrying.'));
    END IF;
    tbl := src_tbl;
  ELSIF p_tool='delete_deal' THEN
    EXECUTE 'SELECT to_jsonb(t) FROM public."Deals" t WHERE id::text=$1 AND organization_id=$2 FOR UPDATE' INTO old_row USING p_id,org;
    tbl := 'Deals';
    IF old_row IS NULL THEN
      EXECUTE 'SELECT to_jsonb(t) FROM public."JVDeals" t WHERE id::text=$1 AND organization_id=$2 FOR UPDATE' INTO old_row USING p_id,org;
      tbl := 'JVDeals';
    END IF;
    IF old_row IS NULL THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','NOT_FOUND','message','Deal not found in this organization.'));
    END IF;
    IF p_revision IS NOT NULL AND (old_row->>'pluginRevision')::bigint<>p_revision THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','CONFLICT','message','Record changed. Reread its current _revision and reconcile before retrying.'));
    END IF;
  ELSIF p_tool='upsert_off_market_templates' THEN
    SELECT to_jsonb(t) INTO old_row FROM public."OffMarketOfferTextMessageGenerator" t WHERE organization_id=org ORDER BY id ASC LIMIT 1 FOR UPDATE;
    IF old_row IS NULL THEN
      old_row := '{}'::jsonb;
      is_create := true;
    END IF;
  ELSIF NOT is_create THEN
    EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE id::text=$1 AND organization_id=$2 FOR UPDATE',tbl) INTO old_row USING p_id,org;
    IF old_row IS NULL THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','NOT_FOUND','message','Record not found in this organization.'));
    END IF;
    IF old_row->>'pluginArchivedAt' IS NOT NULL AND NOT is_delete AND p_tool NOT IN ('archive_record','restore_record') THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','ARCHIVED','message','Archived records cannot be edited.'));
    END IF;
    IF NOT is_note AND (
      (NOT is_delete AND p_revision IS NULL)
      OR (p_revision IS NOT NULL AND (old_row->>'pluginRevision')::bigint<>p_revision)
    ) THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','CONFLICT','message','Record changed. Reread its current _revision and reconcile before retrying.'));
    END IF;
  END IF;

  IF is_delete THEN
    EXECUTE format('DELETE FROM public.%I WHERE id::text=$1 AND organization_id=$2',tbl) USING p_id,org;
    result := jsonb_build_object('deleted',true,'id',old_row->>'id','table',tbl);
    INSERT INTO public."PluginMutationAudit"(organization_id,user_id,client_id,session_id,tool,entity_type,entity_id,changed_fields,previous_values,new_values,resulting_revision,supplied_fields,request_id,request_body,result)
    VALUES(org,p_user,p_client,p_session,coalesce(p_source,p_tool),tbl,p_id,ARRAY['*deleted*'],old_row,'{}'::jsonb,coalesce((old_row->>'pluginRevision')::bigint,0),coalesce(p_patch,'{}'::jsonb),p_request,body,result);
    RETURN result;
  END IF;

  IF p_tool='move_deal' THEN
    dst_tbl := CASE WHEN move_target='dfd' THEN 'JVDeals' ELSE 'Deals' END;
    clean_patch := old_row - 'organization_id' - 'pluginRevision' - 'pluginArchivedAt' - 'pluginArchiveReason';
    IF move_target='dfd' THEN
      clean_patch := clean_patch || jsonb_build_object('pipelineType','dfd');
    ELSIF move_target='azre-queue' THEN
      clean_patch := clean_patch || jsonb_build_object('queueStatus','In Queue','pipelineType','azre-queue');
    ELSIF move_target='off-market' THEN
      clean_patch := clean_patch || jsonb_build_object('queueStatus','In Pipeline','listingType','Off-Market','pipelineType','off-market');
    ELSE
      clean_patch := clean_patch || jsonb_build_object('queueStatus','In Pipeline','listingType','Listed On MLS','pipelineType','mls');
    END IF;
    IF src_tbl=dst_tbl THEN
      patch := clean_patch - 'id' - 'createdAt';
      SELECT string_agg(format('%I=r.%I',key,key),',') INTO expr FROM jsonb_object_keys(patch) key;
      EXECUTE format('UPDATE public.%I t SET %s FROM jsonb_populate_record(NULL::public.%I,$1) r WHERE t.id::text=$2 AND t.organization_id=$3 RETURNING to_jsonb(t.*)',dst_tbl,expr,dst_tbl) INTO new_row USING patch,p_id,org;
    ELSE
      clean_patch := clean_patch || jsonb_build_object('organization_id',org);
      IF nullif(trim(coalesce(old_row->>'createdAt','')),'') IS NOT NULL THEN
        clean_patch := clean_patch || jsonb_build_object('createdAt', old_row->>'createdAt');
      END IF;
      SELECT array_agg(column_name::text) INTO supported_cols FROM information_schema.columns WHERE table_schema='public' AND table_name=dst_tbl;
      SELECT string_agg(format('%I',key),','),string_agg(format('r.%I',key),',') INTO cols,expr FROM jsonb_object_keys(clean_patch) key WHERE key=ANY(supported_cols);
      EXECUTE format('INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::public.%I,$1) r RETURNING to_jsonb(%I.*)',dst_tbl,cols,expr,dst_tbl,dst_tbl) INTO new_row USING clean_patch;
      EXECUTE format('DELETE FROM public.%I WHERE id::text=$1 AND organization_id=$2',src_tbl) USING p_id,org;
    END IF;
    result := jsonb_build_object('record',new_row,'moved_from',src_tbl,'moved_to',dst_tbl);
    INSERT INTO public."PluginMutationAudit"(organization_id,user_id,client_id,session_id,tool,entity_type,entity_id,changed_fields,previous_values,new_values,resulting_revision,supplied_fields,request_id,request_body,result)
    VALUES(org,p_user,p_client,p_session,coalesce(p_source,p_tool),dst_tbl,p_id,ARRAY['pipelineType'],old_row,new_row,(new_row->>'pluginRevision')::bigint,p_patch,p_request,body,result);
    RETURN result;
  END IF;

  IF p_tool='move_contact' THEN
    moved_id := gen_random_uuid()::text;
    ts_note := to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')||' | ChatGPT / DealDesk Hosted | Moved from '||src_tbl||'.';
    notes := coalesce(nullif(old_row->'notes','null'::jsonb),'[]'::jsonb);
    IF jsonb_typeof(notes)<>'array' THEN notes := '[]'::jsonb; END IF;
    clean_patch := jsonb_build_object(
      'id', moved_id,
      'organization_id', org,
      'name', coalesce(nullif(old_row->>'name',''),'Unknown'),
      'phone', old_row->>'phone',
      'email', old_row->>'email',
      'photo', old_row->>'photo',
      'notes', jsonb_build_array(ts_note) || notes
    );
    IF dst_tbl='Buyers' THEN
      clean_patch := clean_patch || jsonb_build_object(
        'companyName', coalesce(old_row->>'companyName',old_row->>'brokerage',''),
        'status', 'New Lead',
        'subscriptionStatus', coalesce(old_row->>'subscriptionStatus','Subscribed'),
        'propertiesBought', 0,
        'buyBox', '{"locations":"","minPrice":0,"maxPrice":0,"propertyTypes":[],"minBedrooms":0,"minBathrooms":0,"notes":""}'::jsonb
      );
    ELSIF dst_tbl='Agents' THEN
      clean_patch := clean_patch || jsonb_build_object(
        'agentFirstName', coalesce(nullif(old_row->>'agentFirstName',''),split_part(coalesce(old_row->>'name','Unknown'),' ',1)),
        'agentLastName', coalesce(nullif(old_row->>'agentLastName',''),nullif(trim(substr(coalesce(old_row->>'name',''),length(split_part(coalesce(old_row->>'name',''),' ',1))+2)),'')),
        'brokerage', coalesce(old_row->>'companyName',old_row->>'brokerage',''),
        'subscriptionStatus', coalesce(old_row->>'subscriptionStatus','Subscribed')
      );
    ELSE
      clean_patch := clean_patch || jsonb_build_object(
        'companyName', coalesce(old_row->>'companyName',old_row->>'brokerage',''),
        'status', 'New',
        'subscriptionStatus', coalesce(old_row->>'subscriptionStatus','Subscribed')
      );
    END IF;
    SELECT string_agg(format('%I',key),','),string_agg(format('r.%I',key),',') INTO cols,expr FROM jsonb_object_keys(clean_patch) key;
    EXECUTE format('INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::public.%I,$1) r RETURNING to_jsonb(%I.*)',dst_tbl,cols,expr,dst_tbl,dst_tbl) INTO new_row USING clean_patch;
    EXECUTE format('DELETE FROM public.%I WHERE id::text=$1 AND organization_id=$2',src_tbl) USING p_id,org;
    result := jsonb_build_object('record',new_row,'moved_from',src_tbl,'moved_to',dst_tbl,'deleted_source_id',p_id);
    INSERT INTO public."PluginMutationAudit"(organization_id,user_id,client_id,session_id,tool,entity_type,entity_id,changed_fields,previous_values,new_values,resulting_revision,supplied_fields,request_id,request_body,result)
    VALUES(org,p_user,p_client,p_session,coalesce(p_source,p_tool),dst_tbl,moved_id,ARRAY['moved'],old_row,new_row,(new_row->>'pluginRevision')::bigint,p_patch,p_request,body,result);
    RETURN result;
  END IF;

  IF p_tool='create_task' THEN
    IF patch->>'entityType' NOT IN ('Deals','JVDeals','Buyers','Agents','Wholesalers') THEN RAISE EXCEPTION 'Invalid entity'; END IF;
    EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE id::text=$1 AND organization_id=$2 AND "pluginArchivedAt" IS NULL FOR SHARE',patch->>'entityType') INTO new_row USING patch->>'entityId',org;
    IF new_row IS NULL THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','NOT_FOUND','message','Task target not found in this organization.'));
    END IF;
    patch := jsonb_build_object('status','Open','priority','Normal')||patch;
  END IF;

  IF tbl='Deals' AND (p_tool='create_deal' OR patch ? 'address' OR patch ? 'mls') THEN
    SELECT jsonb_agg(jsonb_build_object('deal_id',id,'address',address,'mls',mls,'offerDecision',"offerDecision",'_revision',"pluginRevision"))
    INTO duplicates
    FROM public."Deals"
    WHERE organization_id=org AND id::text<>p_id AND (
      public.dealdesk_address_key(address)=public.dealdesk_address_key(coalesce(patch->>'address',old_row->>'address'))
      OR (nullif(trim(coalesce(patch->>'mls',old_row->>'mls')),'') IS NOT NULL AND lower(trim(mls))=lower(trim(coalesce(patch->>'mls',old_row->>'mls'))))
    );
    IF duplicates IS NOT NULL THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','DUPLICATE','message','Likely duplicate exists; inspect it before proceeding.','details',jsonb_build_object('existing_deals',duplicates)));
    END IF;
  END IF;

  IF tbl='Buyers' AND p_tool IN ('create_buyer','update_buyer') AND (p_tool='create_buyer' OR patch ? 'email' OR patch ? 'phone') THEN
    SELECT jsonb_agg(jsonb_build_object('buyer_id',id,'name',name,'companyName',"companyName",'email',email,'phone',phone,'status',status,'_revision',"pluginRevision"))
    INTO duplicates
    FROM public."Buyers"
    WHERE organization_id=org AND id::text<>p_id AND (
      ((p_tool='create_buyer' OR patch ? 'email')
        AND nullif(trim(coalesce(patch->>'email','')),'') IS NOT NULL
        AND lower(trim(email))=lower(trim(patch->>'email')))
      OR ((p_tool='create_buyer' OR patch ? 'phone')
        AND length(regexp_replace(coalesce(patch->>'phone',''),'[^0-9]','','g'))>=7
        AND regexp_replace(coalesce(phone,''),'[^0-9]','','g')=regexp_replace(coalesce(patch->>'phone',''),'[^0-9]','','g'))
      OR (p_tool='create_buyer'
        AND nullif(trim(coalesce(patch->>'email','')),'') IS NULL
        AND nullif(trim(coalesce(email,'')),'') IS NULL
        AND length(regexp_replace(coalesce(patch->>'phone',''),'[^0-9]','','g'))<7
        AND length(regexp_replace(coalesce(phone,''),'[^0-9]','','g'))<7
        AND lower(trim(name))=lower(trim(patch->>'name')))
    );
    IF duplicates IS NOT NULL THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','DUPLICATE','message','Likely duplicate buyer exists; inspect it before proceeding.','details',jsonb_build_object('existing_buyers',duplicates)));
    END IF;
  END IF;

  -- Defaults on creation (always stamp createdAt explicitly)
  IF p_tool='create_deal' THEN
    patch := jsonb_build_object(
      'offerDecision','No Offer Made Yet',
      'status','Analyzing',
      'createdAt',to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'logs','[]'::jsonb,
      'dealType','[]'::jsonb,
      'dispo','{"photos":false,"blast":false}'::jsonb
    ) || patch;
    new_decision := patch->>'offerDecision';
    IF new_decision IN ('Seller Accepted Offer','Agent Sending Contract','Deal Under Contract') AND NOT (patch ? 'underContractDate') THEN
      patch := patch || jsonb_build_object('underContractDate', et_today_text);
    ELSIF new_decision='Deal Successfully Closed' AND NOT (patch ? 'closedDate') THEN
      patch := patch || jsonb_build_object('closedDate', et_today_text);
    ELSIF new_decision IN ('Listing Removed - Now Off Market','Offer Declined','Offer Declined and Sold','Sold To Another Investor','Priced Too High To Buy','No Longer Interested In Buying','Declined','Deal No Longer Available','Deal Canceled') AND NOT (patch ? 'declinedDate') THEN
      patch := patch || jsonb_build_object('declinedDate', et_today_text);
    END IF;
  ELSIF p_tool='create_jv_deal' THEN
    patch := jsonb_build_object(
      'offerDecision','Available',
      'pipelineType','dfd',
      'createdAt',to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'logs','[]'::jsonb,
      'dealType','[]'::jsonb,
      'dispo','{"photos":false,"blast":false}'::jsonb
    ) || patch;
    new_decision := patch->>'offerDecision';
    IF new_decision IN ('Seller Accepted Offer','Agent Sending Contract','Deal Under Contract') AND NOT (patch ? 'underContractDate') THEN
      patch := patch || jsonb_build_object('underContractDate', et_today_text);
    ELSIF new_decision='Deal Successfully Closed' AND NOT (patch ? 'closedDate') THEN
      patch := patch || jsonb_build_object('closedDate', et_today_text);
    ELSIF new_decision IN ('Listing Removed - Now Off Market','Offer Declined','Offer Declined and Sold','Sold To Another Investor','Priced Too High To Buy','No Longer Interested In Buying','Declined','Deal No Longer Available','Deal Canceled') AND NOT (patch ? 'declinedDate') THEN
      patch := patch || jsonb_build_object('declinedDate', et_today_text);
    END IF;
  ELSIF p_tool='create_buyer' THEN
    patch := jsonb_build_object('status','New Lead','subscriptionStatus','Subscribed','propertiesBought',0,'notes','[]'::jsonb)||patch;
  ELSIF p_tool='create_agent' THEN
    IF patch ? 'name' AND NOT(patch ? 'agentFirstName') THEN
      patch := jsonb_build_object('agentFirstName',split_part(patch->>'name',' ',1),'agentLastName',nullif(trim(substr(patch->>'name',length(split_part(patch->>'name',' ',1))+2)),''))||patch;
    END IF;
    patch := jsonb_build_object('subscriptionStatus','Subscribed','notes','[]'::jsonb,'closedDealIds','[]'::jsonb)||patch;
  ELSIF p_tool='create_wholesaler' THEN
    patch := jsonb_build_object('status','New','subscriptionStatus','Subscribed','notes','[]'::jsonb,'properties','[]'::jsonb,'closedDealIds','[]'::jsonb)||patch;
  ELSIF p_tool='create_off_market_property' THEN
    patch := jsonb_build_object('Notes','[]'::jsonb,'Off Market List','[]'::jsonb,'Interested',false,'I''m Not Interested',false,'Owner Interested',false,'Owner Not Interested',false,'Trash',false,'Text Message 1 Sent',false,'Text Message 2 Sent',false,'Text Message 3 Sent',false,'Called Owner Try 1',false,'Called Owner Try 2',false,'Called Owner Try 3',false)||patch;
  END IF;

  IF tbl='Deals' AND p_tool IN ('create_deal','update_deal') THEN
    SELECT (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='Deals' AND column_name IN ('queueStatus','pipelineType'))=2 INTO has_queue;
    IF patch ? 'queueStatus' AND (jsonb_typeof(patch->'queueStatus') IS DISTINCT FROM 'string' OR patch->>'queueStatus' NOT IN ('In Queue','In Pipeline')) THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_REQUEST','message','Invalid queueStatus.'));
    END IF;
    IF old_row->>'pipelineType' IN ('dfd','jv') AND patch ? 'queueStatus' THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_REQUEST','message','JV/DFD deals cannot be routed through AZRE Queue.'));
    END IF;
    IF has_queue THEN
      IF p_tool='create_deal' THEN
        patch := jsonb_build_object('queueStatus','In Pipeline','listingType','Listed On MLS')||patch;
      END IF;
      IF (p_tool='create_deal' OR patch ? 'queueStatus' OR patch ? 'listingType') AND coalesce(old_row->>'pipelineType','') NOT IN ('dfd','jv') THEN
        CASE coalesce(patch->>'queueStatus',nullif(old_row->>'queueStatus',''),nullif(old_row->>'queueStatue',''),CASE WHEN old_row->>'pipelineType'='azre-queue' THEN 'In Queue' ELSE 'In Pipeline' END)
          WHEN 'In Queue' THEN patch := patch||jsonb_build_object('pipelineType','azre-queue');
          WHEN 'In Pipeline' THEN patch := patch||jsonb_build_object('pipelineType',CASE WHEN coalesce(patch->>'listingType',old_row->>'listingType')='Off-Market' THEN 'off-market' ELSE 'mls' END);
          ELSE NULL;
        END CASE;
      END IF;
    END IF;
  END IF;

  -- Stage tracking and transition dates for Deals & JVDeals
  IF p_tool IN ('update_deal','update_jv_deal') AND patch ? 'offerDecision' AND patch->>'offerDecision' IS DISTINCT FROM old_row->>'offerDecision' THEN
    new_decision := patch->>'offerDecision';
    patch := patch||jsonb_build_object('offerDecisionTracking',coalesce(nullif(old_row->'offerDecisionTracking','null'::jsonb),'[]'::jsonb)||jsonb_build_array(jsonb_build_object('status',new_decision,'date',now(),'user','ChatGPT / DealDesk Hosted')));
    IF new_decision IN ('Seller Accepted Offer','Agent Sending Contract','Deal Under Contract') AND NOT (patch ? 'underContractDate') THEN
      patch := patch || jsonb_build_object('underContractDate', et_today_text);
    ELSIF new_decision='Deal Successfully Closed' AND NOT (patch ? 'closedDate') THEN
      patch := patch || jsonb_build_object('closedDate', et_today_text);
    ELSIF new_decision IN ('Listing Removed - Now Off Market','Offer Declined','Offer Declined and Sold','Sold To Another Investor','Priced Too High To Buy','No Longer Interested In Buying','Declined','Deal No Longer Available','Deal Canceled') AND NOT (patch ? 'declinedDate') THEN
      patch := patch || jsonb_build_object('declinedDate', et_today_text);
    END IF;
  END IF;

  IF p_tool='update_buyer' AND patch ? 'buyBox' THEN
    IF jsonb_typeof(patch->'buyBox') IS DISTINCT FROM 'object' THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_REQUEST','message','buyBox must be an object.'));
    END IF;
    existing_box := coalesce(nullif(old_row->'buyBox','null'::jsonb),'{}'::jsonb);
    IF jsonb_typeof(existing_box)='string' THEN
      BEGIN
        existing_box := (existing_box#>>'{}')::jsonb;
      EXCEPTION WHEN OTHERS THEN
        RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_RECORD','message','Existing buy box needs repair before editing.'));
      END;
    END IF;
    IF jsonb_typeof(existing_box) IS DISTINCT FROM 'object' THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_RECORD','message','Existing buy box needs repair before editing.'));
    END IF;
    merged_box := existing_box||(patch->'buyBox');
    IF (coalesce(nullif(merged_box->>'maxPrice',''),'0') ~ '^[0-9]+(\.[0-9]+)?$' AND coalesce(nullif(merged_box->>'minPrice',''),'0') ~ '^[0-9]+(\.[0-9]+)?$' AND coalesce(nullif(merged_box->>'maxPrice',''),'0')::numeric > 0 AND coalesce(nullif(merged_box->>'minPrice',''),'0')::numeric > coalesce(nullif(merged_box->>'maxPrice',''),'0')::numeric)
       OR (coalesce(nullif(merged_box->>'maxArv',''),'0') ~ '^[0-9]+(\.[0-9]+)?$' AND coalesce(nullif(merged_box->>'minArv',''),'0') ~ '^[0-9]+(\.[0-9]+)?$' AND coalesce(nullif(merged_box->>'maxArv',''),'0')::numeric > 0 AND coalesce(nullif(merged_box->>'minArv',''),'0')::numeric > coalesce(nullif(merged_box->>'maxArv',''),'0')::numeric)
       OR (coalesce(nullif(merged_box->>'maxSqft',''),'0') ~ '^[0-9]+(\.[0-9]+)?$' AND coalesce(nullif(merged_box->>'minSqft',''),'0') ~ '^[0-9]+(\.[0-9]+)?$' AND coalesce(nullif(merged_box->>'maxSqft',''),'0')::numeric > 0 AND coalesce(nullif(merged_box->>'minSqft',''),'0')::numeric > coalesce(nullif(merged_box->>'maxSqft',''),'0')::numeric)
       OR (coalesce(nullif(merged_box->>'latestYearBuilt',''),'0') ~ '^[0-9]+$' AND coalesce(nullif(merged_box->>'earliestYearBuilt',''),'0') ~ '^[0-9]+$' AND coalesce(nullif(merged_box->>'latestYearBuilt',''),'0')::numeric > 0 AND coalesce(nullif(merged_box->>'earliestYearBuilt',''),'0')::numeric > coalesce(nullif(merged_box->>'latestYearBuilt',''),'0')::numeric) THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_REQUEST','message','Merged buyBox minimum bound exceeds maximum bound.'));
    END IF;
    patch := patch||jsonb_build_object('buyBox',merged_box);
  END IF;

  IF p_tool='update_agent' AND patch ? 'name' THEN
    patch := jsonb_build_object('agentFirstName',split_part(patch->>'name',' ',1),'agentLastName',nullif(trim(substr(patch->>'name',length(split_part(patch->>'name',' ',1))+2)),''))||patch;
  END IF;

  IF is_note THEN
    IF p_note IS NULL OR length(trim(p_note))=0 OR length(p_note)>5000 THEN RAISE EXCEPTION 'Invalid note'; END IF;
    note_col := CASE
      WHEN p_tool IN ('add_deal_note','add_jv_deal_note') THEN 'logs'
      WHEN p_tool='add_off_market_note' THEN 'Notes'
      ELSE 'notes'
    END;
    notes := coalesce(nullif(old_row->note_col,'null'::jsonb),'[]'::jsonb);
    IF jsonb_typeof(notes)='string' THEN
      raw_note := notes#>>'{}';
      IF length(trim(raw_note))=0 THEN
        notes := '[]'::jsonb;
      ELSE
        BEGIN
          notes := raw_note::jsonb;
          IF jsonb_typeof(notes)='string' AND tbl='OffMarketProperties' THEN
            notes := CASE WHEN length(trim(notes#>>'{}'))>0 THEN jsonb_build_array(notes#>>'{}') ELSE '[]'::jsonb END;
          END IF;
        EXCEPTION WHEN OTHERS THEN
          IF tbl='OffMarketProperties' THEN
            notes := jsonb_build_array(raw_note);
          ELSE
            RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_RECORD','message','Existing notes need repair before appending.'));
          END IF;
        END;
      END IF;
    END IF;
    IF jsonb_typeof(notes)<>'array' THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_RECORD','message','Existing notes are not an array.'));
    END IF;
    note := to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')||' | ChatGPT / DealDesk Hosted | '||CASE WHEN p_category IS NULL THEN '' ELSE '['||p_category||'] ' END||p_note;
    patch := jsonb_build_object(note_col,notes||jsonb_build_array(note));
  END IF;

  IF p_tool='archive_record' THEN
    IF nullif(trim(coalesce(p_patch->>'reason',p_note,'')),'') IS NULL THEN
      RETURN jsonb_build_object('error',jsonb_build_object('code','INVALID_REQUEST','message','An archive reason is required.'));
    END IF;
    patch := jsonb_build_object('pluginArchivedAt',now(),'pluginArchiveReason',trim(coalesce(p_patch->>'reason',p_note)));
  ELSIF p_tool='restore_record' THEN
    patch := jsonb_build_object('pluginArchivedAt',NULL,'pluginArchiveReason',NULL);
  END IF;

  IF is_create THEN
    IF is_bigint_pk THEN
      patch := patch||jsonb_build_object('organization_id',org);
    ELSE
      patch := patch||jsonb_build_object('id',p_id,'organization_id',org);
    END IF;
    SELECT string_agg(format('%I',key),','),string_agg(format('r.%I',key),',') INTO cols,expr FROM jsonb_object_keys(patch) key;
    EXECUTE format('INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::public.%I,$1) r RETURNING to_jsonb(%I.*)',tbl,cols,expr,tbl,tbl) INTO new_row USING patch;
  ELSE
    SELECT string_agg(format('%I=r.%I',key,key),',') INTO expr FROM jsonb_object_keys(patch) key;
    IF p_tool='upsert_off_market_templates' THEN
      EXECUTE format('UPDATE public.%I t SET %s FROM jsonb_populate_record(NULL::public.%I,$1) r WHERE t.id=$2 AND t.organization_id=$3 RETURNING to_jsonb(t.*)',tbl,expr,tbl) INTO new_row USING patch,(old_row->>'id')::bigint,org;
    ELSE
      EXECUTE format('UPDATE public.%I t SET %s FROM jsonb_populate_record(NULL::public.%I,$1) r WHERE t.id::text=$2 AND t.organization_id=$3 RETURNING to_jsonb(t.*)',tbl,expr,tbl) INTO new_row USING patch,p_id,org;
    END IF;
  END IF;

  SELECT coalesce(array_agg(key ORDER BY key),'{}') INTO changed FROM jsonb_each(new_row) WHERE value IS DISTINCT FROM old_row->key AND key<>'pluginRevision';
  result := jsonb_build_object('record',new_row);
  IF note IS NOT NULL THEN result := result||jsonb_build_object('note',note); END IF;

  INSERT INTO public."PluginMutationAudit"(organization_id,user_id,client_id,session_id,tool,entity_type,entity_id,changed_fields,previous_values,new_values,resulting_revision,supplied_fields,request_id,request_body,result)
  VALUES(org,p_user,p_client,p_session,coalesce(p_source,p_tool),tbl,coalesce(new_row->>'id',p_id),changed,old_row,new_row,coalesce((new_row->>'pluginRevision')::bigint,0),coalesce(p_patch,'{}'::jsonb),p_request,body,result);

  RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.dealdesk_operational_mutation(text,text,jsonb,bigint,text,text,uuid,text,text,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.dealdesk_operational_mutation(text,text,jsonb,bigint,text,text,uuid,text,text,uuid,text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
