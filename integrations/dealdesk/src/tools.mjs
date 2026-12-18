import { z } from 'zod';
import {
  createSchema,
  patchSchema,
  fields,
  searchFields,
  recordTypes,
  workspaceTables,
  id,
  numericId,
  recordId,
  fail,
  DomainError,
} from './domain.mjs';
import { evaluateBuyer } from './matching.mjs';
import { offMarketTools, offMarketPropertyCreateSchema, offMarketPropertyPatchSchema, offMarketTemplatesPatchSchema } from './offmarket.mjs';
import { workspaceReadTools, serviceTools } from './operational.mjs';
import { zillowTools } from './zillow.mjs';
import { dashboardReadTools, dashboardWriteTools } from './dashboard.mjs';
import { userWriteTools } from './users.mjs';

const revision = z.number().int().nonnegative().describe('The _revision returned by the most recent read; stale edits are rejected.');
const target = { record_type: z.enum(recordTypes), record_id: recordId };
const mutation = { expected_revision: revision };
const definitions = [];

function define(name, description, schema, write, run, destructive = false) {
  definitions.push({ name, description, schema, write, run, destructive });
}

const booleanFilterKeys = new Set([
  'doNotCall', 'investorFriendly', 'agreedToSend', 'unread', 'is_default',
  'Interested', "I'm Not Interested", 'Owner Interested', 'Owner Not Interested', 'Trash',
  'Text Message 1 Sent', 'Text Message 2 Sent', 'Text Message 3 Sent',
  'Called Owner Try 1', 'Called Owner Try 2', 'Called Owner Try 3',
  'DNC Status', 'Renovation ARV Toggle', 'New Construction ARV Toggle',
]);

for (const [singular, plural, table] of [
  ['deal', 'deals', 'Deals'],
  ['jv_deal', 'jv_deals', 'JVDeals'],
  ['buyer', 'buyers', 'Buyers'],
  ['agent', 'agents', 'Agents'],
  ['wholesaler', 'wholesalers', 'Wholesalers'],
  ['task', 'tasks', 'PluginTasks'],
]) {
  const filterShape = Object.fromEntries(
    searchFields[table].map(k => [k, (booleanFilterKeys.has(k) ? z.boolean() : z.string().max(1000)).optional()]),
  );
  define(
    `search_${plural}`,
    `Search ${plural} in the configured DealDesk organization. query searches ${table === 'Deals' || table === 'JVDeals' ? 'address' : table === 'PluginTasks' ? 'title' : table === 'Buyers' ? 'contact name or companyName' : 'name'}; filters are exact matches.${table === 'Buyers' ? ' project_tracker_query searches buyers by Project Tracker address, status, yearBuild, or soldDate.' : ''} Follow next_offset for more pages.`,
    z.object({
      query: z.string().max(200).optional(),
      filters: z.object(filterShape).strict().optional(),
      ...(table === 'Buyers'
        ? { project_tracker_query: z.string().trim().min(1).max(200).optional().describe('Filter buyers whose Project Tracker entries match an address, status, year, or sold date.') }
        : {}),
      offset: z.number().int().min(0).max(100000).default(0),
      limit: z.number().int().min(1).max(100).default(25),
      include_archived: z.boolean().default(false),
    }).strict(),
    false,
    (args, client) => client.operate({ action: 'read', table, ...args }),
  );
  if (singular === 'task') continue;
  const idKey = singular === 'jv_deal' ? 'deal_id' : `${singular}_id`;
  define(
    `get_${singular}`,
    `Read one ${singular}, including its _revision for a later update. Archived records can be read by ID.`,
    z.object({ [idKey]: id }).strict(),
    false,
    async (args, client) => {
      const r = await client.operate({ action: 'read', table, id: args[idKey], include_archived: true });
      if (r.records.length !== 1) fail('NOT_FOUND', 'Record not found.');
      return { record: r.records[0] };
    },
  );
}

for (const [name, table, idKey] of [
  ['deal', 'Deals', 'deal_id'],
  ['jv_deal', 'JVDeals', 'deal_id'],
  ['buyer', 'Buyers', 'buyer_id'],
  ['agent', 'Agents', 'agent_id'],
  ['wholesaler', 'Wholesalers', 'wholesaler_id'],
  ['task', 'PluginTasks', 'task_id'],
]) {
  define(
    `create_${name}`,
    `Create a ${name}. Use a fresh UUID request_id once per intended creation and reuse it if retrying.`,
    z.object({ request_id: z.uuid(), fields: createSchema(table) }).strict(),
    true,
    (args, client) => client.operate({ action: 'create', table, request_id: args.request_id, payload: args.fields }),
  );
  define(
    `update_${name}`,
    `Update allowed ${name} fields after reading the record using its current _revision.`,
    z.object({ [idKey]: name === 'task' ? z.uuid() : id, fields: patchSchema(table), ...mutation }).strict(),
    true,
    (args, client) => client.operate({ action: 'update', table, id: args[idKey], payload: args.fields, expected_revision: args.expected_revision }),
    true,
  );
  define(
    `delete_${name}`,
    `Permanently delete a ${name} record from ${table}.`,
    z.object({ [idKey]: name === 'task' ? z.uuid() : id, expected_revision: revision.optional() }).strict(),
    true,
    (args, client) => client.operate({ action: 'delete', table, id: args[idKey], ...(args.expected_revision !== undefined ? { expected_revision: args.expected_revision } : {}) }),
    true,
  );
}

define(
  'move_deal',
  'Move a deal between pipelines (mls, off-market, azre-queue, or dfd/JVDeals).',
  z.object({
    deal_id: id,
    target_pipeline: z.enum(['mls', 'off-market', 'azre-queue', 'dfd']),
    ...mutation,
  }).strict(),
  true,
  (args, client) => client.operate({ action: 'move_deal', id: args.deal_id, target_pipeline: args.target_pipeline, expected_revision: args.expected_revision }),
  true,
);

define(
  'move_contact',
  'Move a contact between Buyers, Agents, and Wholesalers, preserving contact details and notes.',
  z.object({
    contact_id: id,
    source_table: z.enum(['Buyers', 'Agents', 'Wholesalers']),
    target_table: z.enum(['Buyers', 'Agents', 'Wholesalers']),
    ...mutation,
  }).strict(),
  true,
  (args, client) => client.operate({ action: 'move_contact', id: args.contact_id, source_table: args.source_table, target_table: args.target_table, expected_revision: args.expected_revision }),
  true,
);

define(
  'update_offer',
  'Update a deal’s recorded offer and negotiation fields. Offers live on Deals.',
  z.object({
    deal_id: id,
    fields: z.object(Object.fromEntries(['offerPrice', 'offerDecision', 'negotiatedAskingPrice', 'desiredWholesaleProfit'].map(k => [k, fields.Deals[k].optional()]))).strict().refine(v => Object.keys(v).length > 0),
    ...mutation,
  }).strict(),
  true,
  (args, client) => client.operate({ action: 'update', table: 'Deals', id: args.deal_id, payload: args.fields, expected_revision: args.expected_revision }),
  true,
);

define(
  'create_note',
  'Append one internal note to Deals, JVDeals, Buyers, Agents, Wholesalers, or OffMarketProperties, preserving existing entries.',
  z.object({ ...target, text: z.string().trim().min(1).max(5000), ...mutation }).strict(),
  true,
  (args, client) => client.operate({ action: 'append_note', table: args.record_type, id: args.record_id, note: args.text, expected_revision: args.expected_revision }),
);

define(
  'archive_record',
  'Reversibly hide a record from default plugin searches and matching. Requires archive permission.',
  z.object({ ...target, reason: z.string().trim().min(1).max(1000), ...mutation }).strict(),
  true,
  (args, client) => client.operate({ action: 'archive', table: args.record_type, id: args.record_id, reason: args.reason, expected_revision: args.expected_revision }),
  true,
);

define(
  'restore_record',
  'Restore a record archived through the plugin. Requires archive permission.',
  z.object({ ...target, ...mutation }).strict(),
  true,
  (args, client) => client.operate({ action: 'restore', table: args.record_type, id: args.record_id, expected_revision: args.expected_revision }),
);

define(
  'match_buyers',
  'Screen one buyer page against a deal’s recorded buy boxes. Returns fit, mismatches and missing data; follow next_offset to screen all buyers.',
  z.object({ deal_id: id, offset: z.number().int().min(0).max(100000).default(0), limit: z.number().int().min(1).max(100).default(25) }).strict(),
  false,
  async (args, client) => {
    const d = await client.operate({ action: 'read', table: 'Deals', id: args.deal_id });
    if (d.records.length !== 1) fail('NOT_FOUND', 'Active deal not found.');
    const buyers = await client.operate({ action: 'read', table: 'Buyers', offset: args.offset, limit: args.limit });
    const candidates = buyers.records
      .map(b => ({ buyer_id: b.id, name: b.name, status: b.status, subscriptionStatus: b.subscriptionStatus, ...evaluateBuyer(d.records[0], b) }))
      .sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.score - a.score);
    return { deal_id: args.deal_id, candidates, next_offset: buyers.next_offset, scope: 'This page only. Combine every page before claiming a complete ranking.' };
  },
);

define(
  'match_comp_investors',
  'Check whether a deal’s Renovation Comps and New Construction Comps (or a given comp property address) match any buyer’s Project Tracker, returning Buyer Match vs Add Investor status and matched buyers.',
  z.object({
    deal_id: id.optional(),
    address: z.string().trim().min(1).max(500).optional(),
  }).strict().refine(v => Boolean(v.deal_id || v.address), { message: 'Provide deal_id or address.' }),
  false,
  (args, client) => client.operate({
    action: 'match_comp_investors',
    ...(args.deal_id ? { deal_id: args.deal_id } : {}),
    ...(args.address ? { address: args.address } : {}),
  }),
);

define(
  'link_comp_to_buyer',
  'Link a deal comparable sale (or custom property) to an existing buyer by appending a Property Tracker entry to their Project Tracker without overwriting existing projects.',
  z.object({
    buyer_id: id,
    ...mutation,
    deal_id: id.optional(),
    comp_key: z.enum([
      'renovationComparable1',
      'renovationComparable2',
      'renovationComparable3',
      'newConstructionComparable1',
      'newConstructionComparable2',
      'newConstructionComparable3',
    ]).optional(),
    address: z.string().trim().min(1).max(500).optional(),
    status: z.enum(['Pre-Construction', 'Active Listing', 'Sold Property']).default('Sold Property'),
    boughtFor: z.number().finite().min(0).max(1e10).optional(),
    soldFor: z.number().finite().min(0).max(1e10).optional(),
    yearBuild: z.number().int().min(1600).max(2200).optional(),
    soldDate: z.string().trim().max(50).optional(),
    request_id: z.uuid().optional(),
  }).strict().refine(v => Boolean(v.address || (v.deal_id && v.comp_key)), { message: 'Provide address or both deal_id and comp_key.' }),
  true,
  (args, client) => client.operate({
    action: 'link_comp_to_buyer',
    buyer_id: args.buyer_id,
    expected_revision: args.expected_revision,
    ...(args.deal_id ? { deal_id: args.deal_id } : {}),
    ...(args.comp_key ? { comp_key: args.comp_key } : {}),
    ...(args.address ? { address: args.address } : {}),
    status: args.status,
    ...(args.boughtFor !== undefined ? { boughtFor: args.boughtFor } : {}),
    ...(args.soldFor !== undefined ? { soldFor: args.soldFor } : {}),
    ...(args.yearBuild !== undefined ? { yearBuild: args.yearBuild } : {}),
    ...(args.soldDate !== undefined ? { soldDate: args.soldDate } : {}),
    ...(args.request_id ? { request_id: args.request_id } : {}),
  }),
);

// Off-Market Scouter tools
define(
  'search_off_market_properties',
  offMarketTools[0].description,
  offMarketTools[0].schema,
  false,
  (args, client) => client.operate({ action: 'read', table: 'OffMarketProperties', ...args }),
);
define(
  'get_off_market_property',
  offMarketTools[1].description,
  offMarketTools[1].schema,
  false,
  async (args, client) => {
    const r = await client.operate({ action: 'read', table: 'OffMarketProperties', id: args.property_id, include_archived: true });
    if (r.records.length !== 1) fail('NOT_FOUND', 'Record not found.');
    return { record: r.records[0] };
  },
);
define(
  'create_off_market_property',
  'Create a property record in OffMarketProperties.',
  z.object({ fields: offMarketPropertyCreateSchema }).strict(),
  true,
  (args, client) => client.operate({ action: 'create', table: 'OffMarketProperties', payload: args.fields }),
);
define(
  'update_off_market_property',
  'Update an OffMarketProperties record by numeric property_id and _revision.',
  z.object({ property_id: numericId, fields: offMarketPropertyPatchSchema, ...mutation }).strict(),
  true,
  (args, client) => client.operate({ action: 'update', table: 'OffMarketProperties', id: args.property_id, payload: args.fields, expected_revision: args.expected_revision }),
  true,
);
define(
  'delete_off_market_property',
  'Permanently delete a property from OffMarketProperties.',
  z.object({ property_id: numericId, expected_revision: revision.optional() }).strict(),
  true,
  (args, client) => client.operate({ action: 'delete', table: 'OffMarketProperties', id: args.property_id, ...(args.expected_revision !== undefined ? { expected_revision: args.expected_revision } : {}) }),
  true,
);
define(
  'add_off_market_note',
  'Append a timestamped note to an Off-Market Scouter property in OffMarketProperties ("Notes") without replacing existing entries.',
  z.object({
    property_id: numericId,
    body: z.string().trim().min(1).max(5000),
    category: z.string().trim().min(1).max(80).optional(),
    ...mutation,
  }).strict(),
  true,
  (args, client) => client.operate({
    action: 'append_note',
    table: 'OffMarketProperties',
    id: args.property_id,
    note: args.category ? `[${args.category}] ${args.body}` : args.body,
    expected_revision: args.expected_revision,
  }),
);
define(
  'get_off_market_templates',
  offMarketTools[2].description,
  offMarketTools[2].schema,
  false,
  async (_args, client) => {
    const r = await client.operate({ action: 'read', table: 'OffMarketOfferTextMessageGenerator', limit: 1 });
    return { templates: r.records[0] || null };
  },
);
define(
  'update_off_market_templates',
  'Update or create Off-Market SMS offer text message templates.',
  z.object({ template_id: numericId.optional(), fields: offMarketTemplatesPatchSchema, expected_revision: revision.optional(), request_id: z.uuid().optional() }).strict(),
  true,
  async (args, client) => {
    if (args.template_id !== undefined && args.expected_revision !== undefined) {
      return client.operate({ action: 'update', table: 'OffMarketOfferTextMessageGenerator', id: args.template_id, payload: args.fields, expected_revision: args.expected_revision });
    }
    const existing = await client.operate({ action: 'read', table: 'OffMarketOfferTextMessageGenerator', limit: 1 });
    if (existing.records.length) {
      const row = existing.records[0];
      return client.operate({ action: 'update', table: 'OffMarketOfferTextMessageGenerator', id: row.id, payload: args.fields, expected_revision: row._revision });
    }
    return client.operate({ action: 'create', table: 'OffMarketOfferTextMessageGenerator', payload: args.fields });
  },
);

// Workspace CRM table tools (Brokerages, Contacts, EmailLists, Campaigns, EmailTemplates, OfferTemplates, sender_emails, activity_logs, InboxMessages, MarketData, Integrations, etc.)
define(
  'search_workspace_records',
  workspaceReadTools.find(t => t.name === 'search_workspace_records').description,
  workspaceReadTools.find(t => t.name === 'search_workspace_records').schema,
  false,
  (args, client) => client.operate({ action: 'read', table: args.table, query: args.query, filters: args.filters, offset: args.offset, limit: args.limit, include_archived: args.include_archived }),
);
define(
  'get_workspace_record',
  workspaceReadTools.find(t => t.name === 'get_workspace_record').description,
  workspaceReadTools.find(t => t.name === 'get_workspace_record').schema,
  false,
  async (args, client) => {
    const r = await client.operate({ action: 'read', table: args.table, id: args.record_id, include_archived: true });
    if (r.records.length !== 1) fail('NOT_FOUND', 'Record not found.');
    return { record: r.records[0] };
  },
);
define(
  'create_workspace_record',
  'Create a record in any DealDesk workspace table.',
  z.object({ table: z.enum(workspaceTables), request_id: z.uuid().optional(), fields: z.record(z.string(), z.unknown()) }).strict(),
  true,
  (args, client) => client.operate({ action: 'create', table: args.table, ...(args.request_id ? { request_id: args.request_id } : {}), payload: args.fields }),
);
define(
  'update_workspace_record',
  'Update a record in any DealDesk workspace table using its current _revision.',
  z.object({ table: z.enum(workspaceTables), record_id: recordId, fields: z.record(z.string(), z.unknown()), ...mutation }).strict(),
  true,
  (args, client) => client.operate({ action: 'update', table: args.table, id: args.record_id, payload: args.fields, expected_revision: args.expected_revision }),
  true,
);
define(
  'delete_workspace_record',
  'Permanently delete a record from any DealDesk workspace table.',
  z.object({ table: z.enum(workspaceTables), record_id: recordId, expected_revision: revision.optional() }).strict(),
  true,
  (args, client) => client.operate({ action: 'delete', table: args.table, id: args.record_id, ...(args.expected_revision !== undefined ? { expected_revision: args.expected_revision } : {}) }),
  true,
);

// Zillow, Email, and Gemini AI services
define(
  'import_from_zillow',
  zillowTools[0].description,
  zillowTools[0].schema,
  true,
  (args, client) => client.operate({ action: 'zillow_scrape', url: args.url, create_deal: args.create_deal }),
);
define(
  'pull_zillow_comps',
  zillowTools[1].description,
  zillowTools[1].schema,
  false,
  async (args, client) => {
    const r = await client.operate({ action: 'zillow_scrape', url: args.url, create_deal: false });
    return { url: r.url, properties: (r.data || []).map(item => ({ address: item.address, comps: item.mappedComps || [] })), saved: false };
  },
);
define(
  'send_email',
  serviceTools[0].description,
  serviceTools[0].schema,
  true,
  (args, client) => client.operate({ action: 'send_email', recipients: args.recipients, subject: args.subject, body: args.body, ...(args.fromAddress ? { fromAddress: args.fromAddress } : {}) }),
  true,
);
define(
  'generate_ai_comps',
  serviceTools[1].description,
  serviceTools[1].schema,
  false,
  (args, client) => client.operate({ action: 'gemini_comps', ...args }),
);
define(
  'ai_search_chat',
  serviceTools[2].description,
  serviceTools[2].schema,
  false,
  (args, client) => client.operate({ action: 'gemini_chat', message: args.message }),
);

// Dashboard, Activity Feed, and User Account Creation
define(
  'get_dashboard',
  dashboardReadTools.find(t => t.name === 'get_dashboard').description,
  dashboardReadTools.find(t => t.name === 'get_dashboard').schema,
  false,
  (args, client) => client.operate({ action: 'get_dashboard', ...args }),
);
define(
  'get_custom_dashboards',
  dashboardReadTools.find(t => t.name === 'get_custom_dashboards').description,
  dashboardReadTools.find(t => t.name === 'get_custom_dashboards').schema,
  false,
  (args, client) => client.operate({ action: 'get_custom_dashboards', ...args }),
);
define(
  'get_dashboard_widgets',
  dashboardReadTools.find(t => t.name === 'get_dashboard_widgets').description,
  dashboardReadTools.find(t => t.name === 'get_dashboard_widgets').schema,
  false,
  (args, client) => client.operate({ action: 'get_dashboard_widgets', ...args }),
);
define(
  'get_activity_feed',
  dashboardReadTools.find(t => t.name === 'get_activity_feed').description,
  dashboardReadTools.find(t => t.name === 'get_activity_feed').schema,
  false,
  (args, client) => client.operate({ action: 'get_activity_feed', ...args }),
);
define(
  'log_activity',
  dashboardWriteTools[0].description,
  dashboardWriteTools[0].schema,
  true,
  (args, client) => client.operate({ action: 'log_activity', ...args }),
);
define(
  'create_user',
  userWriteTools[0].description,
  userWriteTools[0].schema,
  true,
  (args, client) => client.operate({ action: 'create_user', ...args }),
  true,
);

// AZRE Permit Intelligence Engine (PIE) tools
define(
  'pie_search_permits',
  'Search AZRE Permit Intelligence Engine (PIE) permits by keyword, jurisdiction, ZIP, subdivision, parcel, or category. By default returns qualified records only (excludes flagged/multifamily/commercial/lot-combination records unless includeFlagged is true).',
  z.object({
    search: z.string().trim().max(200).optional(),
    jurisdictionId: z.string().trim().max(60).optional(),
    zip: z.string().trim().max(15).optional(),
    subdivision: z.string().trim().max(120).optional(),
    parcelId: z.string().trim().max(80).optional(),
    category: z.string().trim().max(100).optional(),
    luxuryOnly: z.boolean().optional(),
    includeFlagged: z.boolean().optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }).strict(),
  false,
  (args, client) => client.operate({ action: 'pie_search_permits', payload: args }),
);
define(
  'pie_search_developers',
  'Search PIE developer dossiers with separated roles (economic developer, owner, contractor, applicant, architect), associated LLCs, principals, project/permit counts, and buyer match evidence.',
  z.object({
    search: z.string().trim().max(200).optional(),
    matchedOnly: z.boolean().optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }).strict(),
  false,
  (args, client) => client.operate({ action: 'pie_search_developers', payload: args }),
);
define(
  'pie_get_project_history',
  'Retrieve full development project history, permit milestones, and historical ownership/deed chain for a parcel or street address. Optionally includes live Cobb ResCom_Inspections lookup when jurisdictionId is "cobb".',
  z.object({
    parcelId: z.string().trim().max(80).optional(),
    address: z.string().trim().max(240).optional(),
    jurisdictionId: z.string().trim().max(60).optional(),
    includeCobbInspections: z.boolean().optional(),
  }).strict(),
  false,
  (args, client) => client.operate({ action: 'pie_get_project_history', payload: args }),
);
define(
  'pie_search_geo',
  'Search PIE permits geographically by ZIP code, subdivision, jurisdiction, parcel ID, or lat/lng radius in miles (Haversine distance).',
  z.object({
    zip: z.string().trim().max(15).optional(),
    subdivision: z.string().trim().max(120).optional(),
    jurisdictionId: z.string().trim().max(60).optional(),
    parcelId: z.string().trim().max(80).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    radiusMiles: z.number().positive().max(100).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }).strict(),
  false,
  (args, client) => client.operate({ action: 'pie_search_geo', payload: args }),
);
define(
  'pie_get_deeds_and_sales',
  'Retrieve historical deed transfers, arm\'s-length land acquisitions, and completed-home resales stored in PIE. Distinguishes arm\'s-length warranty deeds from quitclaim, corrective, tax, and related-party transfers.',
  z.object({
    jurisdictionId: z.string().trim().max(60).optional(),
    parcelId: z.string().trim().max(80).optional(),
    address: z.string().trim().max(240).optional(),
    search: z.string().trim().max(200).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }).strict(),
  false,
  (args, client) => client.operate({ action: 'pie_get_deeds_and_sales', payload: args }),
);
define(
  'pie_get_buyer_matches',
  'Retrieve suggested DealDesk buyer matches for PIE developers, including confidence level (Exact, Strong, Review), matched party role, requiresReview flag, and supporting token/email/phone evidence. Read-only; never associates buyers automatically.',
  z.object({
    search: z.string().trim().max(200).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }).strict(),
  false,
  (args, client) => client.operate({ action: 'pie_get_buyer_matches', payload: args }),
);
define(
  'pie_get_collection_health',
  'Retrieve PIE jurisdiction collection health and data-quality metrics: source-specific freshness status (live/lagging/stale), last collection date vs newest source record date, pagination exhaustion status, field completeness, and flagged record counts.',
  z.object({
    jurisdictionId: z.string().trim().max(60).optional(),
  }).strict(),
  false,
  (args, client) => client.operate({ action: 'pie_get_collection_health', payload: args }),
);
define(
  'pie_submit_association_for_review',
  'Submit a proposed developer identity, LLC association, or DealDesk buyer/project link into the PIE Dispositions Manager Review Queue. Always saves as status "pending" — NEVER auto-creates buyers, modifies criteria, or edits Deals/Project Tracker records.',
  z.object({
    developerKey: z.string().trim().min(1).max(200),
    developerName: z.string().trim().min(1).max(200),
    associatedLlcs: z.array(z.string().trim().max(200)).max(50).optional(),
    principals: z.array(z.string().trim().max(200)).max(50).optional(),
    matchedBuyerId: z.string().trim().max(120).nullable().optional(),
    matchedBuyerName: z.string().trim().max(200).nullable().optional(),
    suggestedProjects: z.array(z.object({
      projectKey: z.string().trim().max(300),
      address: z.string().trim().max(240),
      parcelId: z.string().trim().max(80).optional(),
      jurisdictionId: z.string().trim().max(60),
      permitNumber: z.string().trim().max(80).optional(),
      role: z.string().trim().max(60).optional(),
    }).strict()).max(50).optional(),
    missingContactFields: z.array(z.string().trim().max(80)).max(20).optional(),
    missingCriteriaFields: z.array(z.string().trim().max(80)).max(20).optional(),
    evidence: z.array(z.string().trim().max(400)).max(30).optional(),
    notes: z.string().trim().max(1000).optional(),
  }).strict(),
  true,
  (args, client) => client.operate({ action: 'pie_submit_association_for_review', payload: args }),
);

export const coreReadToolNames = new Set([
  'search_deals', 'get_deal',
  'search_buyers', 'get_buyer',
  'search_agents', 'get_agent',
  'search_tasks',
  'match_buyers',
  'match_comp_investors',
]);

export const tools = definitions;

export async function invoke(name, input, { client, writes = false, archive = false, audit = () => {} }) {
  const tool = tools.find(t => t.name === name);
  if (!tool) fail('UNKNOWN_TOOL', 'Unknown tool.');
  try {
    const args = tool.schema.parse(input);
    const requiresWrite = tool.write && !(name === 'import_from_zillow' && !args.create_deal);
    if (requiresWrite && !writes) fail('WRITES_DISABLED', 'Writes are disabled on the MCP server.');
    if (['archive_record', 'restore_record'].includes(name) && !archive) fail('ARCHIVE_DISABLED', 'Archiving is disabled on the MCP server.');
    const result = await tool.run(args, client);
    audit({ tool: name, status: 'success', write: tool.write });
    return result;
  } catch (error) {
    audit({ tool: name, status: 'error', code: error instanceof DomainError ? error.code : 'INVALID_REQUEST', write: tool.write });
    throw error;
  }
}
