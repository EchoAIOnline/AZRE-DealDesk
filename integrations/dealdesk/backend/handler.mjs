import { randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  tables,
  recordTypes,
  mutableTables,
  bigintIdTables,
  recordId,
  fields,
  searchFields,
  searchQueryColumn,
  createSchema,
  patchSchema,
  project,
  legacyNullOrgTables,
  scopeOrgQuery,
  runFilteredQuery,
  normalizeBuyerProjectTracker,
  DomainError,
  fail,
} from '../src/domain.mjs';
import { validateZillowUrl, mapZillow, safeZillowData } from '../src/zillow.mjs';
import { executeGetDashboard, executeGetCustomDashboards, executeGetDashboardWidgets, executeGetActivityFeed, executeLogActivity } from '../src/dashboard.mjs';
import { createUserDirect } from '../src/users.mjs';
import { dedupeCustomDashboards } from '../../../shared/dashboardWidgetCatalog.mjs';
import {
  projectPluginTaskRow,
  matchesPluginTaskFilters,
  buildCreateTaskPayload,
  buildUpdateTaskPatch,
} from '../../../shared/taskLifecycle.mjs';
import {
  findBuyersMatchingAddress,
  findCompBuyerMatchesForDeal,
  doesBuyerProjectTrackerMatchQuery,
  doesBuyerNameOrCompanyMatchQuery,
  buildLinkedBuyerProjectEntry,
  getBuyerProjectTrackerList,
} from '../../../shared/compProjectMatching.mjs';

const contactMoveTables = ['Buyers', 'Agents', 'Wholesalers'];
const noteFieldFor = table => (table === 'Deals' || table === 'JVDeals' ? 'logs' : table === 'OffMarketProperties' ? 'Notes' : 'notes');

const sendEmailSchema = z.object({
  recipients: z.array(z.object({ email: z.email(), name: z.string().max(300).optional() }).passthrough()).min(1).max(500),
  subject: z.string().trim().min(1).max(500),
  body: z.string().min(1).max(200000),
  fromAddress: z.email().optional(),
});

const pieReadActions = [
  'pie_search_permits',
  'pie_search_developers',
  'pie_get_project_history',
  'pie_search_geo',
  'pie_get_deeds_and_sales',
  'pie_get_buyer_matches',
  'pie_get_collection_health',
];
const pieWriteActions = ['pie_submit_association_for_review'];
const pieActions = [...pieReadActions, ...pieWriteActions];

const requestSchema = z.object({
  action: z.enum([
    'read', 'create', 'update', 'delete', 'append_note', 'archive', 'restore',
    'move_deal', 'move_contact', 'send_email', 'zillow_scrape', 'gemini_comps', 'gemini_chat',
    'create_user', 'get_dashboard', 'get_custom_dashboards', 'get_dashboard_widgets', 'get_activity_feed', 'log_activity',
    'match_comp_investors', 'link_comp_to_buyer',
    ...pieActions,
  ]),
  table: z.enum(tables).optional(),
  id: recordId.optional(),
  deal_id: recordId.optional(),
  buyer_id: recordId.optional(),
  comp_key: z.enum([
    'renovationComparable1',
    'renovationComparable2',
    'renovationComparable3',
    'newConstructionComparable1',
    'newConstructionComparable2',
    'newConstructionComparable3',
  ]).optional(),
  status: z.enum(['Pre-Construction', 'Active Listing', 'Sold Property']).optional(),
  boughtFor: z.number().finite().min(0).max(1e10).optional(),
  soldFor: z.number().finite().min(0).max(1e10).optional(),
  yearBuild: z.number().int().min(1600).max(2200).optional(),
  soldDate: z.string().max(50).optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
  filters: z.record(z.string(), z.union([z.string().max(1000), z.boolean(), z.number()])).optional(),
  query: z.string().max(200).optional(),
  project_tracker_query: z.string().trim().min(1).max(200).optional(),
  offset: z.number().int().min(0).max(100000).default(0),
  limit: z.number().int().min(1).max(100).default(25),
  include_archived: z.boolean().default(false),
  expected_revision: z.number().int().nonnegative().optional(),
  request_id: z.uuid().optional(),
  note: z.string().trim().min(1).max(5000).optional(),
  reason: z.string().trim().min(1).max(1000).optional(),
  target_pipeline: z.enum(['mls', 'off-market', 'azre-queue', 'dfd']).optional(),
  source_table: z.enum(contactMoveTables).optional(),
  target_table: z.enum(contactMoveTables).optional(),
  url: z.string().max(2000).optional(),
  create_deal: z.boolean().optional(),
  address: z.string().max(1000).optional(),
  sqft: z.union([z.number(), z.string()]).optional(),
  beds: z.union([z.number(), z.string()]).optional(),
  baths: z.union([z.number(), z.string()]).optional(),
  message: z.string().min(1).max(20000).optional(),
  recipients: z.array(z.unknown()).optional(),
  subject: z.string().max(500).optional(),
  body: z.string().max(200000).optional(),
  fromAddress: z.string().max(320).optional(),
  // Dashboard options
  timeframe: z.enum(['today', 'week', 'month', 'year']).optional(),
  deals_added_timeframe: z.enum(['today', 'week', 'month', 'year']).optional(),
  lois_timeframe: z.enum(['today', 'week', 'month', 'year']).optional(),
  agent_texts_timeframe: z.enum(['today', 'week', 'month', 'year']).optional(),
  owner_texts_timeframe: z.enum(['today', 'week', 'month', 'year']).optional(),
  owner_conversations_timeframe: z.enum(['today', 'week', 'month', 'year']).optional(),
  off_market_outreach_timeframe: z.enum(['today', 'week', 'month', 'year']).optional(),
  recent_deals_limit: z.number().int().min(1).max(50).optional(),
  upcoming_tasks_limit: z.number().int().min(1).max(50).optional(),
  activity_limit: z.number().int().min(1).max(50).optional(),
  include_chart: z.boolean().optional(),
  include_data: z.boolean().optional(),
  include_custom_dashboards: z.boolean().optional(),
  group: z.enum(['general', 'acquisition', 'disposition']).optional(),
  widget_type: z.string().max(120).optional(),
  widget_types: z.array(z.string().max(120)).max(100).optional(),
  dashboard_id: recordId.optional(),
  name: z.string().max(200).optional(),
  is_default: z.boolean().optional(),
  // Activity Feed options
  action_type: z.string().max(100).optional(),
  entity_type: z.string().max(100).optional(),
  entity_id: z.string().max(200).optional(),
  user_id: z.string().max(200).optional(),
  user_name: z.string().max(200).optional(),
  entity_display: z.string().max(500).optional(),
  description: z.string().max(5000).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  group_updates: z.boolean().optional(),
  sent_text_to_agent_only: z.boolean().optional(),
  since: z.string().max(100).optional(),
  // User creation options
  email: z.string().max(320).optional(),
  password: z.string().max(128).optional(),
  position: z.string().max(100).optional(),
  organization: z.string().max(200).optional(),
  grant_mcp_access: z.boolean().optional(),
  mcp_client_id: z.string().max(128).optional(),
  mcp_operational_writes: z.boolean().optional(),
}).strict();

const equal = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));

function expose(table, row) {
  return { ...project(table, row), _revision: row.pluginRevision };
}

function checkDb(result) {
  if (result.error) {
    fail('DATABASE_ERROR', 'Database operation failed. Verify the migration and field schema; details are confined to the database.');
  }
  return result.data;
}

function scoped(db, table, org) {
  return scopeOrgQuery(db.from(table).select('*'), table, org);
}

function computeDealPipelineType(queueStatus, listingType) {
  if (queueStatus === 'In Queue') return 'azre-queue';
  return listingType === 'Off-Market' ? 'off-market' : 'mls';
}

function splitAgentName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return {
    agentFirstName: parts[0] || '',
    agentLastName: parts.slice(1).join(' '),
  };
}

function parseExistingNotes(raw, table) {
  if (raw == null || raw === '') return [];
  let parsed = raw;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      if (table === 'OffMarketProperties') {
        return parsed.trim() ? [parsed] : [];
      }
      fail('INVALID_RECORD', 'Existing notes need repair before appending.');
    }
  }
  if (typeof parsed === 'string' && table === 'OffMarketProperties') {
    return parsed.trim() ? [parsed] : [];
  }
  if (!Array.isArray(parsed)) {
    fail('INVALID_RECORD', 'Existing notes are not an array.');
  }
  return parsed;
}

export async function executeOperation(db, input, config) {
  const req = requestSchema.parse(input);
  const org = config.organizationId;
  if (!org) fail('CONFIGURATION', 'Plugin organization is not configured.');
  const services = config.services || {};

  const readOnlyActions = ['read', 'gemini_comps', 'gemini_chat', 'get_dashboard', 'get_custom_dashboards', 'get_dashboard_widgets', 'get_activity_feed', 'match_comp_investors', ...pieReadActions];
  const isWrite =
    !readOnlyActions.includes(req.action) &&
    !(req.action === 'zillow_scrape' && !req.create_deal);

  if (isWrite && !config.writes) {
    fail('WRITES_DISABLED', 'Writes are disabled on the DealDesk backend.');
  }
  if (['archive', 'restore'].includes(req.action) && !config.archive) {
    fail('ARCHIVE_DISABLED', 'Archiving is disabled on the DealDesk backend.');
  }

  // --- AZRE Permit Intelligence Engine (PIE) Actions ---
  if (pieActions.includes(req.action)) {
    if (!services.pie) fail('SERVICE_UNAVAILABLE', 'AZRE PIE service is not configured.');
    const pieInput = req.payload && typeof req.payload === 'object' ? req.payload : {};
    return await services.pie(db, org, req.action, pieInput, {
      writes: Boolean(config.writes),
      actorLabel: 'DealDesk Plugin',
    });
  }

  // --- Service Actions ---
  if (req.action === 'send_email') {
    if (!services.sendEmail) fail('SERVICE_UNAVAILABLE', 'Email service is not configured.');
    const raw = req.payload && typeof req.payload === 'object'
      ? req.payload
      : { recipients: req.recipients, subject: req.subject, body: req.body, fromAddress: req.fromAddress };
    const emailInput = sendEmailSchema.parse(raw);
    return await services.sendEmail(emailInput);
  }

  if (req.action === 'zillow_scrape') {
    if (!services.zillow) fail('IMPORT_UNAVAILABLE', 'Zillow import is not configured.');
    const rawUrl = req.url || (req.payload && req.payload.url);
    if (!rawUrl || typeof rawUrl !== 'string') fail('INVALID_REQUEST', 'A Zillow property URL is required.');
    const url = validateZillowUrl(rawUrl);
    const items = await services.zillow(url);
    if (!Array.isArray(items) || !items.length || items.some(item => item.error || item.snapshot_id)) {
      fail('IMPORT_PENDING_OR_FAILED', 'The existing importer did not return completed property data. Try again later.');
    }
    const data = safeZillowData(items);
    if (req.create_deal) {
      if (items.length !== 1) fail('AMBIGUOUS_PROPERTY', 'Importer returned multiple properties. Inspect before creation.');
      const mapped = mapZillow(items[0]);
      const created = await executeOperation(db, {
        action: 'create',
        table: 'Deals',
        request_id: req.request_id || randomUUID(),
        payload: mapped,
      }, config);
      return { ...created, url, data, saved: true };
    }
    return { url, data, saved: false };
  }

  if (req.action === 'gemini_comps') {
    if (!services.geminiComps) fail('SERVICE_UNAVAILABLE', 'Gemini comps service is not configured.');
    const p = req.payload && typeof req.payload === 'object' ? req.payload : req;
    const address = String(p.address || '').trim();
    if (!address) fail('INVALID_REQUEST', 'Address is required for AI comps generation.');
    const comps = await services.geminiComps({ address, sqft: p.sqft, beds: p.beds, baths: p.baths });
    return { comps };
  }

  if (req.action === 'gemini_chat') {
    if (!services.geminiChat) fail('SERVICE_UNAVAILABLE', 'Gemini AI search chat is not configured.');
    const p = req.payload && typeof req.payload === 'object' ? req.payload : req;
    const message = String(p.message || '').trim();
    if (!message) fail('INVALID_REQUEST', 'Message is required for AI search chat.');
    const reply = await services.geminiChat({ message });
    return { reply };
  }

  if (req.action === 'get_dashboard') {
    const raw = req.payload && typeof req.payload === 'object'
      ? req.payload
      : {
          ...(req.timeframe !== undefined ? { timeframe: req.timeframe } : {}),
          ...(req.deals_added_timeframe !== undefined ? { deals_added_timeframe: req.deals_added_timeframe } : {}),
          ...(req.lois_timeframe !== undefined ? { lois_timeframe: req.lois_timeframe } : {}),
          ...(req.agent_texts_timeframe !== undefined ? { agent_texts_timeframe: req.agent_texts_timeframe } : {}),
          ...(req.owner_texts_timeframe !== undefined ? { owner_texts_timeframe: req.owner_texts_timeframe } : {}),
          ...(req.owner_conversations_timeframe !== undefined ? { owner_conversations_timeframe: req.owner_conversations_timeframe } : {}),
          ...(req.off_market_outreach_timeframe !== undefined ? { off_market_outreach_timeframe: req.off_market_outreach_timeframe } : {}),
          ...(req.recent_deals_limit !== undefined ? { recent_deals_limit: req.recent_deals_limit } : {}),
          ...(req.upcoming_tasks_limit !== undefined ? { upcoming_tasks_limit: req.upcoming_tasks_limit } : {}),
          ...(req.activity_limit !== undefined ? { activity_limit: req.activity_limit } : {}),
          ...(req.include_chart !== undefined ? { include_chart: req.include_chart } : {}),
        };
    return await executeGetDashboard(db, raw, org);
  }

  if (req.action === 'get_custom_dashboards') {
    const raw = req.payload && typeof req.payload === 'object'
      ? req.payload
      : {
          ...(req.id !== undefined ? { id: req.id } : {}),
          ...(req.name !== undefined ? { name: req.name } : {}),
          ...(req.is_default !== undefined ? { is_default: req.is_default } : {}),
          ...(req.include_data !== undefined ? { include_data: req.include_data } : {}),
          ...(input.limit !== undefined ? { limit: req.limit } : {}),
          ...(input.offset !== undefined ? { offset: req.offset } : {}),
        };
    return await executeGetCustomDashboards(db, raw, org);
  }

  if (req.action === 'get_dashboard_widgets') {
    const raw = req.payload && typeof req.payload === 'object'
      ? req.payload
      : {
          ...(req.group !== undefined ? { group: req.group } : {}),
          ...(req.widget_type !== undefined ? { widget_type: req.widget_type } : {}),
          ...(req.widget_types !== undefined ? { widget_types: req.widget_types } : {}),
          ...(req.dashboard_id !== undefined ? { dashboard_id: req.dashboard_id } : {}),
          ...(req.timeframe !== undefined ? { timeframe: req.timeframe } : {}),
          ...(req.deals_added_timeframe !== undefined ? { deals_added_timeframe: req.deals_added_timeframe } : {}),
          ...(req.lois_timeframe !== undefined ? { lois_timeframe: req.lois_timeframe } : {}),
          ...(req.agent_texts_timeframe !== undefined ? { agent_texts_timeframe: req.agent_texts_timeframe } : {}),
          ...(req.owner_texts_timeframe !== undefined ? { owner_texts_timeframe: req.owner_texts_timeframe } : {}),
          ...(req.owner_conversations_timeframe !== undefined ? { owner_conversations_timeframe: req.owner_conversations_timeframe } : {}),
          ...(req.off_market_outreach_timeframe !== undefined ? { off_market_outreach_timeframe: req.off_market_outreach_timeframe } : {}),
          ...(req.recent_deals_limit !== undefined ? { recent_deals_limit: req.recent_deals_limit } : {}),
          ...(req.upcoming_tasks_limit !== undefined ? { upcoming_tasks_limit: req.upcoming_tasks_limit } : {}),
          ...(req.activity_limit !== undefined ? { activity_limit: req.activity_limit } : {}),
          ...(req.include_chart !== undefined ? { include_chart: req.include_chart } : {}),
          ...(req.include_custom_dashboards !== undefined ? { include_custom_dashboards: req.include_custom_dashboards } : {}),
        };
    return await executeGetDashboardWidgets(db, raw, org);
  }

  if (req.action === 'get_activity_feed') {
    const raw = req.payload && typeof req.payload === 'object'
      ? req.payload
      : {
          ...(input.limit !== undefined ? { limit: req.limit } : {}),
          ...(input.offset !== undefined ? { offset: req.offset } : {}),
          ...(req.action_type !== undefined ? { action_type: req.action_type } : {}),
          ...(req.entity_type !== undefined ? { entity_type: req.entity_type } : {}),
          ...(req.entity_id !== undefined ? { entity_id: req.entity_id } : {}),
          ...(req.user_id !== undefined ? { user_id: req.user_id } : {}),
          ...(req.sent_text_to_agent_only !== undefined ? { sent_text_to_agent_only: req.sent_text_to_agent_only } : {}),
          ...(req.since !== undefined ? { since: req.since } : {}),
        };
    return await executeGetActivityFeed(db, raw, org);
  }

  if (req.action === 'log_activity') {
    const raw = req.payload && typeof req.payload === 'object'
      ? req.payload
      : {
          action_type: req.action_type,
          entity_type: req.entity_type,
          entity_id: req.entity_id,
          description: req.description,
          ...(req.user_id !== undefined ? { user_id: req.user_id } : {}),
          ...(req.user_name !== undefined ? { user_name: req.user_name } : {}),
          ...(req.entity_display !== undefined ? { entity_display: req.entity_display } : {}),
          ...(req.metadata !== undefined ? { metadata: req.metadata } : {}),
          ...(req.group_updates !== undefined ? { group_updates: req.group_updates } : {}),
          ...(req.request_id !== undefined ? { request_id: req.request_id } : {}),
        };
    return await executeLogActivity(db, raw, org, { userId: 'plugin-operator', userName: 'DealDesk Plugin' });
  }

  if (req.action === 'create_user') {
    const raw = req.payload && typeof req.payload === 'object'
      ? req.payload
      : {
          name: req.name,
          email: req.email,
          password: req.password,
          ...(req.position !== undefined ? { position: req.position } : {}),
          ...(req.organization !== undefined ? { organization: req.organization } : {}),
          ...(req.grant_mcp_access !== undefined ? { grant_mcp_access: req.grant_mcp_access } : {}),
          ...(req.mcp_client_id !== undefined ? { mcp_client_id: req.mcp_client_id } : {}),
          ...(req.mcp_operational_writes !== undefined ? { mcp_operational_writes: req.mcp_operational_writes } : {}),
          ...(req.request_id !== undefined ? { request_id: req.request_id } : {}),
        };
    return await createUserDirect(db, raw, org);
  }

  if (req.action === 'match_comp_investors') {
    const p = req.payload && typeof req.payload === 'object' ? req.payload : req;
    const targetDealId = req.deal_id ?? p.deal_id ?? req.id;
    const rawAddr = p.address ?? req.address;
    const targetAddress = typeof rawAddr === 'string' ? rawAddr.trim() : '';
    if (!targetDealId && !targetAddress) {
      fail('INVALID_REQUEST', 'deal_id or address is required for match_comp_investors.');
    }

    const buyers = [];
    const pageSize = 1000;
    for (let offset = 0; buyers.length < 10000; offset += pageSize) {
      const batch = checkDb(
        await scoped(db, 'Buyers', org)
          .is('pluginArchivedAt', null)
          .order('name', { ascending: true })
          .range(offset, offset + pageSize - 1),
      );
      for (const row of batch) buyers.push(project('Buyers', row));
      if (batch.length < pageSize) break;
    }

    if (targetDealId) {
      const dealRows = checkDb(await scoped(db, 'Deals', org).eq('id', targetDealId).is('pluginArchivedAt', null));
      if (dealRows.length !== 1) fail('NOT_FOUND', 'Active deal not found.');
      const dealRecord = project('Deals', dealRows[0]);
      const comps = findCompBuyerMatchesForDeal(dealRecord, buyers);
      const matchedCount = comps.filter(c => c.status === 'Buyer Match').length;
      const unmatchedCount = comps.filter(c => c.address && c.status === 'Add Investor').length;
      return {
        deal_id: dealRecord.id,
        address: dealRecord.address || '',
        matchedCount,
        unmatchedCount,
        comps,
      };
    }

    const matches = findBuyersMatchingAddress(targetAddress, buyers);
    return {
      address: targetAddress,
      status: matches.length > 0 ? 'Buyer Match' : 'Add Investor',
      matchedBuyers: matches.map(({ buyer, matchedProjects }) => ({
        buyerId: buyer.id,
        name: buyer.name || '',
        companyName: buyer.companyName || '',
        status: buyer.status || '',
        matchedProjects,
      })),
    };
  }

  if (req.action === 'link_comp_to_buyer') {
    const p = req.payload && typeof req.payload === 'object' ? req.payload : req;
    const targetBuyerId = req.buyer_id ?? p.buyer_id ?? req.id;
    if (!targetBuyerId || req.expected_revision === undefined) {
      fail('INVALID_REQUEST', 'buyer_id and expected_revision are required for link_comp_to_buyer.');
    }
    const buyerRows = checkDb(await scoped(db, 'Buyers', org).eq('id', targetBuyerId));
    if (buyerRows.length !== 1) fail('NOT_FOUND', 'Buyer not found in this organization.');
    const buyerRow = buyerRows[0];
    if (buyerRow.pluginArchivedAt) fail('ARCHIVED', 'Restore this buyer before editing.');
    if (buyerRow.pluginRevision !== undefined && buyerRow.pluginRevision !== req.expected_revision) {
      fail('CONFLICT', 'The buyer record changed. Read it again before retrying.');
    }

    const targetDealId = req.deal_id ?? p.deal_id;
    const compKey = req.comp_key ?? p.comp_key;
    let compSource = null;
    if (targetDealId && compKey) {
      const dealRows = checkDb(await scoped(db, 'Deals', org).eq('id', targetDealId).is('pluginArchivedAt', null));
      if (dealRows.length !== 1) fail('NOT_FOUND', 'Active deal not found in this organization.');
      const rawComp = dealRows[0][compKey];
      compSource = typeof rawComp === 'string'
        ? (() => { try { return JSON.parse(rawComp); } catch { return null; } })()
        : rawComp;
    }

    const newEntry = buildLinkedBuyerProjectEntry({
      comp: compSource,
      address: p.address ?? req.address,
      status: p.status ?? req.status,
      boughtFor: p.boughtFor ?? req.boughtFor,
      soldFor: p.soldFor ?? req.soldFor,
      yearBuild: p.yearBuild ?? req.yearBuild,
      soldDate: p.soldDate ?? req.soldDate,
      seed: req.request_id || String(targetBuyerId),
    });
    if (!newEntry) fail('INVALID_REQUEST', 'A valid property address (or deal_id + comp_key) is required.');

    const existingProjects = getBuyerProjectTrackerList(buyerRow);
    const updatedTracker = normalizeBuyerProjectTracker([newEntry, ...existingProjects], req.request_id || String(targetBuyerId));
    let updateQ = scopeOrgQuery(db.from('Buyers').update({ 'Project Tracker': updatedTracker }).eq('id', targetBuyerId), 'Buyers', org);
    if (buyerRow.pluginRevision !== undefined) {
      updateQ = updateQ.eq('pluginRevision', req.expected_revision);
    }
    const updatedRows = checkDb(await updateQ.select('*'));
    if (updatedRows.length !== 1) fail('CONFLICT', 'The buyer record changed during the update. Read it again before retrying.');
    return { record: expose('Buyers', updatedRows[0]), project: newEntry };
  }

  // --- Workflow Move Actions ---
  if (req.action === 'move_deal') {
    if (!req.id || req.expected_revision === undefined || !req.target_pipeline) {
      fail('INVALID_REQUEST', 'id, expected_revision, and target_pipeline are required for move_deal.');
    }
    let srcTable = 'Deals';
    let rows = checkDb(await scoped(db, 'Deals', org).eq('id', req.id));
    if (rows.length !== 1) {
      rows = checkDb(await scoped(db, 'JVDeals', org).eq('id', req.id));
      srcTable = 'JVDeals';
    }
    if (rows.length !== 1) fail('NOT_FOUND', 'Deal not found in this organization.');
    const row = rows[0];
    if (row.pluginArchivedAt) fail('ARCHIVED', 'Restore this record before moving it.');
    if (row.pluginRevision !== req.expected_revision) {
      fail('CONFLICT', 'The record changed. Read it again and reconcile before retrying.');
    }
    const dstTable = req.target_pipeline === 'dfd' ? 'JVDeals' : 'Deals';
    const pipelinePatch =
      req.target_pipeline === 'dfd'
        ? { pipelineType: 'dfd' }
        : req.target_pipeline === 'azre-queue'
          ? { queueStatus: 'In Queue', pipelineType: 'azre-queue' }
          : req.target_pipeline === 'off-market'
            ? { queueStatus: 'In Pipeline', listingType: 'Off-Market', pipelineType: 'off-market' }
            : { queueStatus: 'In Pipeline', listingType: 'Listed On MLS', pipelineType: 'mls' };

    if (srcTable === dstTable) {
      const updated = checkDb(
        await db.from(dstTable)
          .update(pipelinePatch)
          .eq('id', req.id)
          .eq('organization_id', org)
          .eq('pluginRevision', req.expected_revision)
          .select('*'),
      );
      if (updated.length !== 1) fail('CONFLICT', 'The record changed during the move. Read it again before retrying.');
      return { record: expose(dstTable, updated[0]), moved_from: srcTable, moved_to: dstTable };
    }
    const { organization_id: _org, pluginRevision: _rev, pluginArchivedAt: _arch, pluginArchiveReason: _reason, ...rest } = row;
    const inserted = checkDb(
      await db.from(dstTable).insert({ ...rest, ...pipelinePatch, organization_id: org }).select('*'),
    );
    if (inserted.length !== 1) fail('UNEXPECTED_RESULT', 'Move failed inserting target deal.');
    checkDb(await db.from(srcTable).delete().eq('id', req.id).eq('organization_id', org));
    return { record: expose(dstTable, inserted[0]), moved_from: srcTable, moved_to: dstTable };
  }

  if (req.action === 'move_contact') {
    const srcTable = req.source_table || req.table;
    const dstTable = req.target_table;
    if (!req.id || req.expected_revision === undefined || !srcTable || !dstTable || srcTable === dstTable || !contactMoveTables.includes(srcTable)) {
      fail('INVALID_REQUEST', 'id, expected_revision, source_table, and distinct target_table are required for move_contact.');
    }
    const current = checkDb(await scoped(db, srcTable, org).eq('id', req.id));
    if (current.length !== 1) fail('NOT_FOUND', 'Contact not found in this organization.');
    const row = current[0];
    if (row.pluginArchivedAt) fail('ARCHIVED', 'Restore this record before moving it.');
    if (row.pluginRevision !== req.expected_revision) {
      fail('CONFLICT', 'The record changed. Read it again and reconcile before retrying.');
    }
    const prevNotes = Array.isArray(row.notes) ? row.notes : [];
    const movedNote = `${new Date().toISOString()} | DealDesk plugin | Moved from ${srcTable}.`;
    const common = {
      id: randomUUID(),
      organization_id: org,
      name: row.name || 'Unknown',
      phone: row.phone || null,
      email: row.email || null,
      photo: row.photo || null,
      notes: [movedNote, ...prevNotes],
      subscriptionStatus: row.subscriptionStatus || 'Subscribed',
    };
    const targetPayload =
      dstTable === 'Buyers'
        ? {
            ...common,
            companyName: row.companyName || row.brokerage || '',
            status: 'New Lead',
            propertiesBought: 0,
            buyBox: { locations: '', minPrice: 0, maxPrice: 0, propertyTypes: [], minBedrooms: 0, minBathrooms: 0, notes: '' },
            'Project Tracker': [],
          }
        : dstTable === 'Agents'
          ? {
              ...common,
              ...splitAgentName(common.name),
              brokerage: row.companyName || row.brokerage || '',
            }
          : {
              ...common,
              companyName: row.companyName || row.brokerage || '',
              status: 'New',
              properties: [],
              closedDealIds: [],
            };

    const inserted = checkDb(await db.from(dstTable).insert(targetPayload).select('*'));
    if (inserted.length !== 1) fail('UNEXPECTED_RESULT', 'Failed moving contact.');
    checkDb(await db.from(srcTable).delete().eq('id', req.id).eq('organization_id', org));
    return { record: expose(dstTable, inserted[0]), moved_from: srcTable, moved_to: dstTable, deleted_source_id: req.id };
  }

  // --- Standard Table Actions ---
  const table = req.table;
  if (!table) fail('INVALID_REQUEST', 'table is required for this action.');
  const isBigintPk = bigintIdTables.includes(table);

  const isCustomDashboards = table === 'CustomDashboards';

  if (req.action === 'read') {
    for (const key of Object.keys(req.filters || {})) {
      if (!searchFields[table]?.includes(key)) fail('INVALID_FILTER', 'Unsupported filter.');
    }
    if (isCustomDashboards && req.id === undefined) {
      const { rows } = await runFilteredQuery({
        buildQuery: () => {
          let q = scoped(db, table, org);
          if (req.query) {
            const column = searchQueryColumn[table] || 'name';
            q = q.ilike(column, `%${req.query.replace(/[\\%_]/g, '\\$&')}%`);
          }
          return q.order('id', { ascending: true });
        },
        filters: req.filters || {},
        offset: 0,
        limit: 1000,
        onError: error => checkDb({ data: null, error }),
      });
      const deduped = dedupeCustomDashboards(rows);
      const pageRows = deduped.slice(req.offset, req.offset + req.limit);
      return {
        records: pageRows.map(r => expose(table, r)),
        next_offset: deduped.length > req.offset + req.limit ? req.offset + req.limit : null,
      };
    }
    const buyerSearchPredicate =
      table === 'Buyers' && (req.query || req.project_tracker_query)
        ? row =>
            (!req.query || doesBuyerNameOrCompanyMatchQuery(row, req.query)) &&
            (!req.project_tracker_query || doesBuyerProjectTrackerMatchQuery(row, req.project_tracker_query))
        : null;
    const taskStageFilterKeys = new Set([
      'status',
      'acknowledgementStage',
      'executionStage',
      'reviewStage',
      'resolutionStage',
    ]);
    const taskPredicate =
      table === 'PluginTasks' &&
      Object.entries(req.filters || {}).some(([k, v]) => taskStageFilterKeys.has(k) && v !== undefined)
        ? row => matchesPluginTaskFilters(projectPluginTaskRow(row), req.filters || {})
        : null;
    const effectiveFilters =
      table === 'PluginTasks'
        ? Object.fromEntries(
            Object.entries(req.filters || {}).filter(([k]) => !taskStageFilterKeys.has(k))
          )
        : req.filters || {};
    const { rows, hasMore } = await runFilteredQuery({
      buildQuery: () => {
        let q = scoped(db, table, org);
        if (req.id !== undefined) q = q.eq('id', req.id);
        if (!req.include_archived && !isCustomDashboards) q = q.is('pluginArchivedAt', null);
        if (req.query && table !== 'Buyers') {
          // Do not interpolate user text into PostgREST's OR/filter grammar.
          const column = searchQueryColumn[table] || 'name';
          q = q.ilike(column, `%${req.query.replace(/[\\%_]/g, '\\$&')}%`);
        }
        return q.order(table === 'Buyers' ? 'name' : 'id', { ascending: true });
      },
      filters: effectiveFilters,
      predicate: buyerSearchPredicate || taskPredicate,
      offset: req.offset,
      limit: req.limit,
      onError: error => checkDb({ data: null, error }),
    });
    return {
      records: rows.map(r => expose(table, r)),
      next_offset: hasMore ? req.offset + req.limit : null,
    };
  }

  if (req.action === 'create') {
    if (!mutableTables.includes(table)) fail('INVALID_REQUEST', 'Unsupported table for creation.');
    if (!isBigintPk && !isCustomDashboards && !req.request_id) {
      fail('INVALID_REQUEST', 'Creation requires an allowed record type and a UUID request_id.');
    }
    const payload = createSchema(table).parse(req.payload || {});
    if (table === 'Buyers' && (payload['Project Tracker'] !== undefined || payload.projectTracker !== undefined)) {
      const rawTracker = payload['Project Tracker'] !== undefined ? payload['Project Tracker'] : payload.projectTracker;
      payload['Project Tracker'] = normalizeBuyerProjectTracker(rawTracker, req.request_id || '');
      delete payload.projectTracker;
    }
    if (table === 'Buyers' || table === 'Agents') {
      for (const [dbKey, camelKey] of [
        ['Text Message Tracker', 'textMessageTracker'],
        ['Phone Call Tracker', 'phoneCallTracker'],
        ['Conversation Tracker', 'conversationTracker'],
      ]) {
        if (payload[dbKey] !== undefined || payload[camelKey] !== undefined) {
          const rawVal = payload[dbKey] !== undefined ? payload[dbKey] : payload[camelKey];
          payload[dbKey] = Array.isArray(rawVal) ? rawVal : [];
          delete payload[camelKey];
        }
      }
    }
    if (table === 'PluginTasks') {
      const target = checkDb(await scoped(db, payload.entityType, org).eq('id', payload.entityId).is('pluginArchivedAt', null));
      if (target.length !== 1) fail('NOT_FOUND', 'The task target was not found in this organization.');
    }
    if (!isBigintPk && !isCustomDashboards && req.request_id) {
      const existing = checkDb(await scoped(db, table, org).eq('id', req.request_id));
      if (existing.length) {
        if (Object.entries(payload).every(([k, v]) => JSON.stringify(project(table, existing[0])[k]) === JSON.stringify(v))) {
          return { record: expose(table, existing[0]), replayed: true };
        }
        fail('REQUEST_ID_REUSED', 'That request_id already belongs to a different or subsequently edited record.');
      }
    }

    let defaults = {};
    const nowIso = new Date().toISOString();
    const etDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(nowIso));
    const ucStageSet = new Set(['Seller Accepted Offer', 'Agent Sending Contract', 'Deal Under Contract']);
    const closedStageSet = new Set(['Deal Successfully Closed']);
    const declinedStageSet = new Set([
      'Listing Removed - Now Off Market', 'Offer Declined', 'Offer Declined and Sold',
      'Sold To Another Investor', 'Priced Too High To Buy', 'No Longer Interested In Buying',
      'Declined', 'Deal No Longer Available', 'Deal Canceled', 'Canceled',
    ]);

    if (table === 'Deals') {
      const effectiveQueueStatus = payload.queueStatus || 'In Queue';
      const initialOffer = payload.offerDecision || 'No Offer Made Yet';
      defaults = {
        status: 'Analyzing',
        offerDecision: initialOffer,
        logs: [],
        dealType: [],
        dispo: { photos: false, blast: false },
        queueStatus: effectiveQueueStatus,
        pipelineType: computeDealPipelineType(effectiveQueueStatus, payload.listingType || 'Listed On MLS'),
        createdAt: nowIso,
        ...(ucStageSet.has(initialOffer) ? { underContractDate: etDate } : {}),
        ...(closedStageSet.has(initialOffer) ? { closedDate: etDate } : {}),
        ...(declinedStageSet.has(initialOffer) ? { declinedDate: etDate } : {}),
      };
    } else if (table === 'JVDeals') {
      const initialOffer = payload.offerDecision || 'Available';
      defaults = {
        offerDecision: initialOffer,
        pipelineType: payload.pipelineType || 'dfd',
        logs: [],
        dealType: [],
        dispo: { photos: false, blast: false },
        createdAt: nowIso,
        ...(ucStageSet.has(initialOffer) ? { underContractDate: etDate } : {}),
        ...(closedStageSet.has(initialOffer) ? { closedDate: etDate } : {}),
        ...(declinedStageSet.has(initialOffer) ? { declinedDate: etDate } : {}),
      };
    } else if (table === 'Buyers') {
      defaults = {
        status: 'New Lead',
        subscriptionStatus: 'Subscribed',
        notes: [],
        propertiesBought: 0,
        'Project Tracker': [],
        'Text Message Tracker': [],
        'Phone Call Tracker': [],
        'Conversation Tracker': [],
      };
    } else if (table === 'Agents') {
      defaults = {
        ...(payload.name && !payload.agentFirstName ? splitAgentName(payload.name) : {}),
        subscriptionStatus: 'Subscribed',
        notes: [],
        closedDealIds: [],
        'Text Message Tracker': [],
        'Phone Call Tracker': [],
        'Conversation Tracker': [],
      };
    } else if (table === 'Wholesalers') {
      defaults = { status: 'New', subscriptionStatus: 'Subscribed', notes: [], properties: [], closedDealIds: [] };
    } else if (table === 'OffMarketProperties') {
      defaults = { Notes: [], 'Off Market List': [], Interested: false, "I'm Not Interested": false, 'Owner Interested': false, 'Owner Not Interested': false, Trash: false, 'Text Message 1 Sent': false, 'Text Message 2 Sent': false, 'Text Message 3 Sent': false, 'Called Owner Try 1': false, 'Called Owner Try 2': false, 'Called Owner Try 3': false };
      if (payload['Phone Number Status'] && typeof payload['Phone Number Status'] === 'object' && !Array.isArray(payload['Phone Number Status'])) {
        const stampedStatus = {};
        for (const [k, v] of Object.entries(payload['Phone Number Status'])) {
          if (v && typeof v === 'object') {
            stampedStatus[k] = { ...v, updatedAt: v.updatedAt || nowIso };
          } else {
            stampedStatus[k] = v;
          }
        }
        payload['Phone Number Status'] = stampedStatus;
      }
    } else if (table === 'CustomDashboards') {
      defaults = { widgets: [], is_default: false, createdAt: nowIso, updatedAt: nowIso };
    }

    const rowToInsert =
      table === 'PluginTasks'
        ? buildCreateTaskPayload({
            payload,
            orgId: org,
            actorName: 'DealDesk plugin',
            taskId: req.request_id || randomUUID(),
            nowIso,
          })
        : (isBigintPk || isCustomDashboards)
          ? { ...defaults, ...payload, organization_id: org }
          : { ...defaults, ...payload, id: req.request_id, organization_id: org };

    if (table === 'CustomDashboards' && rowToInsert.is_default === true) {
      await db.from('CustomDashboards').update({ is_default: false }).eq('is_default', true);
    }

    const rows = checkDb(await db.from(table).insert(rowToInsert).select('*'));
    if (rows.length !== 1) fail('UNEXPECTED_RESULT', 'The create did not return exactly one record. Verify by request_id before retrying.');
    return { record: expose(table, rows[0]) };
  }

  if (req.action === 'delete') {
    if (req.id === undefined) fail('INVALID_REQUEST', 'A record ID is required for deletion.');
    const current = checkDb(await scoped(db, table, org).eq('id', req.id));
    if (current.length !== 1) fail('NOT_FOUND', 'Record not found in this organization.');
    if (req.expected_revision !== undefined && current[0].pluginRevision !== undefined && current[0].pluginRevision !== req.expected_revision) {
      fail('CONFLICT', 'The record changed. Read it again and reconcile before retrying.');
    }
    let delQ = scopeOrgQuery(db.from(table).delete().eq('id', req.id), table, org);
    if (req.expected_revision !== undefined && current[0].pluginRevision !== undefined) delQ = delQ.eq('pluginRevision', req.expected_revision);
    checkDb(await delQ);
    return { deleted: true, id: current[0].id, table };
  }

  if (req.id === undefined || (!isCustomDashboards && req.expected_revision === undefined)) {
    fail('INVALID_REQUEST', 'A record ID and expected_revision from the latest read are required.');
  }
  const current = checkDb(await scoped(db, table, org).eq('id', req.id));
  if (current.length !== 1) fail('NOT_FOUND', 'Record not found in this organization.');
  const row = current[0];
  if (row.pluginRevision !== undefined && req.expected_revision !== undefined && row.pluginRevision !== req.expected_revision) {
    fail('CONFLICT', 'The record changed. Read it again and reconcile before retrying.');
  }

  let patch;
  if (req.action === 'update') {
    if (!mutableTables.includes(table)) fail('INVALID_REQUEST', 'This record type cannot be updated by the plugin.');
    patch = patchSchema(table).parse(req.payload);
    if (table === 'Deals') {
      if (['dfd', 'jv'].includes(row.pipelineType) && patch.queueStatus) {
        fail('INVALID_REQUEST', 'JV/DFD deals cannot be routed through AZRE Queue.');
      }
      if ((patch.queueStatus || patch.listingType) && !['dfd', 'jv'].includes(row.pipelineType)) {
        const qs = patch.queueStatus || row.queueStatus || (row.pipelineType === 'azre-queue' ? 'In Queue' : 'In Pipeline');
        const lt = patch.listingType || row.listingType || 'Listed On MLS';
        patch.pipelineType = computeDealPipelineType(qs, lt);
      }
    }
    if ((table === 'Deals' || table === 'JVDeals') && patch.offerDecision && patch.offerDecision !== row.offerDecision) {
      const history = row.offerDecisionTracking || [];
      if (!Array.isArray(history)) fail('INVALID_RECORD', 'Existing stage history needs repair.');
      const transitionIso = new Date().toISOString();
      const transitionEtDate = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/New_York',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date(transitionIso));
      patch.offerDecisionTracking = [...history, { status: patch.offerDecision, date: transitionIso, user: 'DealDesk plugin' }];
      if (['Seller Accepted Offer', 'Agent Sending Contract', 'Deal Under Contract'].includes(patch.offerDecision) && !patch.underContractDate) {
        patch.underContractDate = transitionEtDate;
      }
      if (patch.offerDecision === 'Deal Successfully Closed' && !patch.closedDate) {
        patch.closedDate = transitionEtDate;
      }
      if ([
        'Listing Removed - Now Off Market', 'Offer Declined', 'Offer Declined and Sold',
        'Sold To Another Investor', 'Priced Too High To Buy', 'No Longer Interested In Buying',
        'Declined', 'Deal No Longer Available', 'Deal Canceled', 'Canceled',
      ].includes(patch.offerDecision) && !patch.declinedDate) {
        patch.declinedDate = transitionEtDate;
      }
    }
    if (table === 'Agents' && patch.name && !patch.agentFirstName) {
      Object.assign(patch, splitAgentName(patch.name));
    }
    if (table === 'Buyers' && (patch['Project Tracker'] !== undefined || patch.projectTracker !== undefined)) {
      const rawTracker = patch['Project Tracker'] !== undefined ? patch['Project Tracker'] : patch.projectTracker;
      patch['Project Tracker'] = normalizeBuyerProjectTracker(rawTracker, String(req.id || ''));
      delete patch.projectTracker;
    }
    if (table === 'Buyers' || table === 'Agents') {
      for (const [dbKey, camelKey] of [
        ['Text Message Tracker', 'textMessageTracker'],
        ['Phone Call Tracker', 'phoneCallTracker'],
        ['Conversation Tracker', 'conversationTracker'],
      ]) {
        if (patch[dbKey] !== undefined || patch[camelKey] !== undefined) {
          const rawVal = patch[dbKey] !== undefined ? patch[dbKey] : patch[camelKey];
          patch[dbKey] = Array.isArray(rawVal) ? rawVal : [];
          delete patch[camelKey];
        }
      }
    }
    // A nested buy box is a partial edit, not replacement of unrelated criteria.
    if (patch.buyBox) {
      let previous = row.buyBox || {};
      if (typeof previous === 'string') {
        try { previous = JSON.parse(previous); } catch { fail('INVALID_RECORD', 'Existing buy box needs repair before editing.'); }
      }
      patch.buyBox = fields.Buyers.buyBox.parse({ ...previous, ...patch.buyBox });
    }
    if (table === 'OffMarketProperties') {
      const nowIso = new Date().toISOString();
      const formatEst = iso => new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
        timeZoneName: 'short',
      }).format(new Date(iso));

      if (patch['Phone Number Status'] && typeof patch['Phone Number Status'] === 'object' && !Array.isArray(patch['Phone Number Status'])) {
        let prevStatusMap = row['Phone Number Status'];
        if (typeof prevStatusMap === 'string') {
          try { prevStatusMap = JSON.parse(prevStatusMap); } catch { prevStatusMap = {}; }
        }
        if (!prevStatusMap || typeof prevStatusMap !== 'object' || Array.isArray(prevStatusMap)) {
          prevStatusMap = {};
        }

        const stampedStatusMap = {};
        const newlyFlaggedEntries = [];
        for (const [k, v] of Object.entries(patch['Phone Number Status'])) {
          if (!v || typeof v !== 'object') {
            stampedStatusMap[k] = v;
            continue;
          }
          const prevEntry = prevStatusMap[k] && typeof prevStatusMap[k] === 'object' ? prevStatusMap[k] : null;
          const isNewOrChanged = !prevEntry || prevEntry.status !== v.status || prevEntry.phoneNumber !== v.phoneNumber;
          const entryUpdatedAt = v.updatedAt || (isNewOrChanged ? nowIso : prevEntry?.updatedAt || nowIso);
          const stampedEntry = { ...v, updatedAt: entryUpdatedAt };
          stampedStatusMap[k] = stampedEntry;

          if (isNewOrChanged && (v.status === 'Phone Number Does Not Work' || v.status === 'Wrong Phone Number')) {
            newlyFlaggedEntries.push({
              entryKey: k,
              status: v.status,
              phoneNumber: v.phoneNumber || null,
              updatedAt: entryUpdatedAt,
            });
          }
        }
        patch['Phone Number Status'] = stampedStatusMap;

        if (newlyFlaggedEntries.length > 0) {
          let baseCalls = patch['Phone Call Tracker'] !== undefined ? patch['Phone Call Tracker'] : row['Phone Call Tracker'];
          if (typeof baseCalls === 'string') {
            try { baseCalls = JSON.parse(baseCalls); } catch { baseCalls = []; }
          }
          const nextCallLogs = Array.isArray(baseCalls) ? [...baseCalls] : [];
          for (const item of newlyFlaggedEntries) {
            const normDigits = String(item.phoneNumber || '').replace(/\D/g, '');
            const itemMs = new Date(item.updatedAt).getTime();
            const alreadyRepresented = nextCallLogs.some(c => {
              if (!c || typeof c !== 'object') return false;
              const cMs = c.loggedAt ? new Date(c.loggedAt).getTime() : NaN;
              if (!Number.isFinite(cMs) || Math.abs(cMs - itemMs) > 120000) return false;
              const cDigits = String(c.ownerPhoneNumber || c.phoneNumber || '').replace(/\D/g, '');
              if (normDigits && cDigits && normDigits === cDigits) return true;
              return String(c.message || '').includes(item.status);
            });
            if (!alreadyRepresented) {
              nextCallLogs.unshift({
                id: `call-status-${randomUUID().slice(0, 8)}`,
                message: `I called the owner — ${item.status}`,
                loggedAt: item.updatedAt,
                loggedAtEst: formatEst(item.updatedAt),
                loggedBy: 'DealDesk plugin',
                ...(item.phoneNumber ? { ownerPhoneNumber: item.phoneNumber } : {}),
              });
            }
          }
          patch['Phone Call Tracker'] = nextCallLogs;
        }
      }
    }
    if (table === 'PluginTasks') {
      patch = buildUpdateTaskPatch({
        currentRow: row,
        patchFields: patch,
        actorName: 'DealDesk plugin',
        transitionNote: patch.transitionNote ?? null,
      }).dbPatch;
    }
  } else if (req.action === 'append_note') {
    if (!recordTypes.includes(table) || !req.note) {
      fail('INVALID_REQUEST', 'Notes require a valid record type and nonempty text.');
    }
    const field = noteFieldFor(table);
    const previous = parseExistingNotes(row[field], table);
    patch = { [field]: [`${new Date().toISOString()} | DealDesk plugin | ${req.note}`, ...previous] };
  } else if (req.action === 'archive') {
    if (!req.reason) fail('INVALID_REQUEST', 'An archive reason is required.');
    patch = { pluginArchivedAt: new Date().toISOString(), pluginArchiveReason: req.reason };
  } else {
    patch = { pluginArchivedAt: null, pluginArchiveReason: null };
  }

  if (row.pluginArchivedAt && !['restore', 'archive'].includes(req.action)) {
    fail('ARCHIVED', 'Restore this record before editing it.');
  }
  if (table === 'CustomDashboards' && patch.is_default === true) {
    await db.from('CustomDashboards').update({ is_default: false }).eq('is_default', true).neq('id', req.id);
  }
  if (row.organization_id == null && org === 'org_azre_00001' && legacyNullOrgTables.has(table)) {
    patch = { ...patch, organization_id: org };
  }
  let updateQuery = scopeOrgQuery(db.from(table).update(patch).eq('id', req.id), table, org);
  if (row.pluginRevision !== undefined && req.expected_revision !== undefined) {
    updateQuery = updateQuery.eq('pluginRevision', req.expected_revision);
  }
  const rows = checkDb(await updateQuery.select('*'));
  if (rows.length !== 1) fail('CONFLICT', 'The record changed during the update. Read it again before retrying.');

  if (table === 'OffMarketProperties' && req.action === 'update') {
    const prevInterested = row['Owner Interested'] === true;
    const prevNotInterested = row['Owner Not Interested'] === true;
    const nextInterested = rows[0]['Owner Interested'] === true;
    const nextNotInterested = rows[0]['Owner Not Interested'] === true;
    if ((nextInterested && !prevInterested) || (nextNotInterested && !prevNotInterested) || (!nextInterested && prevInterested) || (!nextNotInterested && prevNotInterested)) {
      const statusLabel = nextInterested
        ? 'Owner Interested'
        : nextNotInterested
          ? 'Owner Not Interested'
          : 'Active Owner Prospect';
      const nowIso = new Date().toISOString();
      try {
        await db.from('activity_logs').insert({
          id: randomUUID(),
          organization_id: org,
          user_id: 'plugin-operator',
          user_name: 'DealDesk plugin',
          action_type: 'OWNER_INTEREST_STATUS',
          entity_type: 'OFF_MARKET_PROPERTY',
          entity_id: String(req.id),
          entity_display: rows[0].Address || `Property #${req.id}`,
          description: `Marked ${rows[0].Address || `Property #${req.id}`} as ${statusLabel}`,
          metadata: {
            propertyId: req.id,
            status: statusLabel,
            ownerInterested: nextInterested,
            ownerNotInterested: nextNotInterested,
            decidedAt: nowIso,
          },
          created_at: nowIso,
        });
      } catch {
        // Non-blocking activity log
      }
    }
  }

  return { record: expose(table, rows[0]) };
}

export function makeHandler({ createClient, env = process.env, services = {} }) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST.' } });
    const keys = [env.DEALDESK_PLUGIN_API_KEY, env.DEALDESK_PLUGIN_API_KEY2].filter(
      key => typeof key === 'string' && key.length >= 32 && key !== env.DEALDESK_API_KEY,
    );
    if (!keys.length || !env.DEALDESK_PLUGIN_ORGANIZATION_ID || !env.SUPABASE_SERVICE_ROLE_KEY || !env.VITE_SUPABASE_URL) {
      return res.status(503).json({ error: { code: 'CONFIGURATION', message: 'Plugin backend is not configured.' } });
    }
    if (!keys.some(key => equal(req.headers.authorization, `Bearer ${key}`))) {
      return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } });
    }
    try {
      const db = createClient(env.VITE_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
      const result = await executeOperation(db, req.body, {
        organizationId: env.DEALDESK_PLUGIN_ORGANIZATION_ID,
        writes: env.DEALDESK_PLUGIN_WRITES !== 'false',
        archive: env.DEALDESK_PLUGIN_ARCHIVE !== 'false',
        services,
      });
      return res.json({ success: true, ...result });
    } catch (error) {
      const known = error instanceof DomainError;
      const code = known ? error.code : error instanceof z.ZodError ? 'INVALID_REQUEST' : 'INTERNAL_ERROR';
      const status =
        code === 'CONFLICT' || code === 'DUPLICATE' ? 409
          : code === 'NOT_FOUND' ? 404
            : code === 'WRITES_DISABLED' || code === 'ARCHIVE_DISABLED' ? 403
              : code === 'SERVICE_UNAVAILABLE' ? 503
                : code === 'INTERNAL_ERROR' || code === 'DATABASE_ERROR' ? 500
                  : 400;
      return res.status(status).json({ error: { code, message: known ? error.message : 'Request could not be processed.' } });
    }
  };
}
