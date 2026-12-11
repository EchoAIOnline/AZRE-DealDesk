import { z } from 'zod';
import { validatePhotos, photoUrl } from './photos.mjs';
import { randomUUID } from 'node:crypto';
import {
  fields,
  id,
  numericId,
  recordId,
  workspaceTables,
  recordTypes,
  searchFields,
  searchQueryColumn,
  createSchema,
  patchSchema,
  project,
  normalizeBuyerProjectTracker,
  scopeOrgQuery,
  DomainError,
  fail,
} from './domain.mjs';
import { dedupeCustomDashboards } from '../../../shared/dashboardWidgetCatalog.mjs';
import {
  OTHER_TASK_DATA_COL,
  TASK_STATUSES,
  TASK_PRIORITIES,
  ACKNOWLEDGEMENT_STAGES,
  EXECUTION_STAGES,
  REVIEW_STAGES,
  RESOLUTION_STAGES,
  EXECUTION_GROUPS,
  projectPluginTaskRow,
  matchesPluginTaskFilters,
  buildCreateTaskPayload,
  buildUpdateTaskPatch,
} from '../../../shared/taskLifecycle.mjs';
import {
  buildLinkedBuyerProjectEntry,
  getBuyerProjectTrackerList,
} from '../../../shared/compProjectMatching.mjs';
import {
  offMarketPropertyCreateSchema,
  offMarketPropertyPatchSchema,
  offMarketTemplatesPatchSchema,
} from './offmarket.mjs';

const text = z.string().trim().min(1).max(1000);
const date = z.iso.date().nullable();

export const dealFields = {
  ...fields.Deals,
  queueStatus: z.enum(['In Queue', 'In Pipeline']).describe('Queue placement. In Queue routes to AZRE Queue; In Pipeline routes by listingType. Backend synchronizes pipelineType atomically.'),
  offerDecision: fields.Deals.offerDecision.describe('Pipeline Status. Use this field for the pipeline stage, not status.'),
  status: text.describe('Separate/general DealDesk status; NOT Pipeline Status.'),
  offerPrice: fields.Deals.offerPrice.describe("AZRE's current offer price."),
  originalAskingPrice: z.number().int().min(0).max(2147483647),
  reducedAskingPrice: z.number().int().min(0).max(2147483647),
  negotiatedAskingPrice: z.number().int().min(0).max(2147483647).describe('Seller counter/negotiated asking position.'),
  propertyType: z.enum(['Single Family Residential', 'Multi-Family Residential', 'Commercial', 'Land']),
  dealType: z.array(z.enum(['Renovation', 'Rental', 'New Construction', 'Multi-Family'])).max(4),
  interestLevel: z.enum(['High', 'Mild', 'Not Interested']),
  contactStatus: z.enum([
    'Agent Not Contacted Yet',
    'Sent LOI Email',
    'Sent Initial Text Message',
    'First Call, No Answer',
    'Spoke With Agent',
    'Waiting To Hear Back',
    'Offer Declined',
    'Offer Accepted',
  ]),
  sqft: z.number().int().min(0).max(1e9),
  lotSqft: z.number().int().min(0).max(1e10),
  zoning: text,
  listingType: z.enum(['Listed On MLS', 'Off-Market']),
  listingStatus: text,
  forSaleBy: text,
  dateListed: date,
  inspectionDate: date,
  emdDate: date,
  underContractDate: date,
  closedDate: date,
  declinedDate: date,
};

export const jvDealFields = {
  ...dealFields,
  offerDecision: fields.JVDeals.offerDecision,
  pipelineType: fields.JVDeals.pipelineType,
};

export const buyerFields = {
  ...fields.Buyers,
  subscriptionStatus: z.enum(['Subscribed', 'Unsubscribed']).describe('Email/SMS subscription preference. Defaults to Subscribed.'),
  website: text,
  socialMediaLinks: z.array(text).max(20),
};

export const agentFields = {
  ...fields.Agents,
};

export const wholesalerFields = {
  ...fields.Wholesalers,
};

const executionEventSchema = z.object({
  id: z.string().trim().min(1).max(128).optional(),
  at: z.iso.datetime({ offset: true }).optional(),
  group: z.enum(EXECUTION_GROUPS),
  decision: z.string().trim().min(1).max(120),
  acknowledgementStage: z.enum(ACKNOWLEDGEMENT_STAGES).optional(),
  executionStage: z.enum(EXECUTION_STAGES).nullable().optional(),
  reviewStage: z.enum(REVIEW_STAGES).nullable().optional(),
  resolutionStage: z.enum(RESOLUTION_STAGES).nullable().optional(),
  taskStatus: z.enum(TASK_STATUSES).optional(),
  note: z.string().trim().max(1000).nullable().optional(),
});

export const taskFields = {
  title: text,
  description: z.string().max(5000).nullable(),
  dueDate: z.union([z.iso.date(), z.iso.datetime({ offset: true })]),
  assignee: text.nullable(),
  status: z.enum(TASK_STATUSES),
  priority: z.enum(TASK_PRIORITIES),
  acknowledgementStage: z.enum(ACKNOWLEDGEMENT_STAGES),
  executionStage: z.enum(EXECUTION_STAGES).nullable(),
  reviewStage: z.enum(REVIEW_STAGES).nullable(),
  resolutionStage: z.enum(RESOLUTION_STAGES).nullable(),
  transitionNote: z.string().trim().max(1000).nullable(),
  executionEvents: z.array(executionEventSchema).max(50),
};

const optional = shape => Object.fromEntries(Object.entries(shape).map(([key, schema]) => [key, schema.optional()]));
export const dealCreate = z.object({ ...optional(dealFields), address: dealFields.address }).strict();
export const dealPatch = z.object(optional(dealFields)).strict().refine(v => Object.keys(v).length > 0, 'Supply at least one field.');
export const jvDealCreate = z.object({ ...optional(jvDealFields), address: jvDealFields.address }).strict();
export const jvDealPatch = z.object(optional(jvDealFields)).strict().refine(v => Object.keys(v).length > 0, 'Supply at least one field.');
export const buyerCreate = z.object({ ...optional(buyerFields), name: buyerFields.name }).strict();
export const buyerPatch = z.object(optional(buyerFields)).strict().refine(v => Object.keys(v).length > 0, 'Supply at least one field.');
export const agentCreate = z.object({ ...optional(agentFields), name: agentFields.name }).strict();
export const agentPatch = z.object(optional(agentFields)).strict().refine(v => Object.keys(v).length > 0, 'Supply at least one field.');
export const wholesalerCreate = z.object({ ...optional(wholesalerFields), name: wholesalerFields.name }).strict();
export const wholesalerPatch = z.object(optional(wholesalerFields)).strict().refine(v => Object.keys(v).length > 0, 'Supply at least one field.');

const revision = z.number().int().nonnegative().describe('Current _revision from the most recent read. Reread and reconcile on CONFLICT.');
const buyerRevision = z.number().int().nonnegative().describe('Current _revision from get_buyer. Reread and reconcile on CONFLICT.');

const crmReadFilter = table =>
  Object.fromEntries(
    (searchFields[table] || []).map(k => [
      k,
      ['doNotCall', 'investorFriendly', 'agreedToSend', 'unread', 'is_default', 'Interested', "I'm Not Interested", 'Owner Interested', 'Owner Not Interested', 'Trash', 'Text Message 1 Sent', 'Text Message 2 Sent', 'Text Message 3 Sent', 'Called Owner Try 1', 'Called Owner Try 2', 'Called Owner Try 3', 'DNC Status', 'Renovation ARV Toggle', 'New Construction ARV Toggle'].includes(k)
        ? z.boolean().optional()
        : z.string().max(1000).optional(),
    ]),
  );

export const workspaceReadTools = [
  {
    name: 'search_jv_deals',
    description: 'Search JV/DFD deals in JVDeals. query searches address; filters are exact matches. Follow next_offset for complete results.',
    schema: z.object({
      query: z.string().max(200).optional(),
      filters: z.object(crmReadFilter('JVDeals')).strict().optional(),
      offset: z.number().int().min(0).max(100000).default(0),
      limit: z.number().int().min(1).max(100).default(25),
      include_archived: z.boolean().default(false),
    }).strict(),
    write: false,
  },
  {
    name: 'get_jv_deal',
    description: 'Read one JV/DFD deal from JVDeals by deal_id, including its _revision.',
    schema: z.object({ deal_id: id }).strict(),
    write: false,
  },
  {
    name: 'search_wholesalers',
    description: 'Search wholesalers in the configured DealDesk organization. query searches name; filters are exact matches.',
    schema: z.object({
      query: z.string().max(200).optional(),
      filters: z.object(crmReadFilter('Wholesalers')).strict().optional(),
      offset: z.number().int().min(0).max(100000).default(0),
      limit: z.number().int().min(1).max(100).default(25),
      include_archived: z.boolean().default(false),
    }).strict(),
    write: false,
  },
  {
    name: 'get_wholesaler',
    description: 'Read one wholesaler record by wholesaler_id, including its _revision.',
    schema: z.object({ wholesaler_id: id }).strict(),
    write: false,
  },
  {
    name: 'search_workspace_records',
    description: 'Search any DealDesk workspace table (Brokerages, Contacts, EmailLists, Campaigns, EmailTemplates, OfferTemplates, sender_emails, activity_logs, InboxMessages, MarketData, Integrations, JVDeals, Wholesalers, OffMarketOfferTextMessageGenerator, CustomDashboards). Sensitive credentials are omitted.',
    schema: z.object({
      table: z.enum(workspaceTables),
      query: z.string().max(200).optional(),
      filters: z.record(z.string(), z.union([z.string().max(1000), z.boolean(), z.number()])).optional(),
      offset: z.number().int().min(0).max(100000).default(0),
      limit: z.number().int().min(1).max(100).default(25),
      include_archived: z.boolean().default(false),
    }).strict(),
    write: false,
  },
  {
    name: 'get_workspace_record',
    description: 'Read one workspace record by table and record_id, including _revision.',
    schema: z.object({
      table: z.enum(workspaceTables),
      record_id: recordId,
    }).strict(),
    write: false,
  },
];

export const serviceTools = [
  {
    name: 'send_email',
    description: 'Send single or bulk HTML email via the configured AWS SES integration on behalf of DealDesk.',
    schema: z.object({
      recipients: z.array(z.object({ email: z.email(), name: z.string().max(300).optional() }).passthrough()).min(1).max(500),
      subject: z.string().trim().min(1).max(500),
      body: z.string().min(1).max(200000),
      fromAddress: z.email().optional(),
      request_id: z.uuid().optional(),
    }).strict(),
    write: true,
    destructive: true,
  },
  {
    name: 'generate_ai_comps',
    description: 'Run Gemini grounded comparable sales search for a property address (read-only; does not write to database).',
    schema: z.object({
      address: text,
      sqft: z.union([z.number().finite().min(0).max(1e9), z.string().max(50)]).optional(),
      beds: z.union([z.number().finite().min(0).max(100), z.string().max(50)]).optional(),
      baths: z.union([z.number().finite().min(0).max(100), z.string().max(50)]).optional(),
    }).strict(),
    write: false,
  },
  {
    name: 'ai_search_chat',
    description: 'Ask the Gemini web-grounded AI search assistant a question (read-only; does not modify database records).',
    schema: z.object({
      message: z.string().trim().min(1).max(20000),
    }).strict(),
    write: false,
  },
];

export const operationalTools = [
  // Deals
  {
    name: 'add_deal_photos',
    description: 'Append verified Zillow CDN photo URLs to the existing gallery, preserving order and existing photos. Exact URLs are deduplicated. Requires the current deal revision; no deletion. Maximum 10 images, 8 MiB each.',
    schema: z.object({
      deal_id: id,
      photo_urls: z.array(z.string().max(2048).refine(v => { try { photoUrl(v); return true; } catch { return false; } }, 'Use a direct photos.zillowstatic.com image URL.')).min(1).max(10),
      expected_revision: revision,
      request_id: z.uuid().optional(),
    }).strict(),
  },
  {
    name: 'create_deal',
    description: 'Create an AZRE acquisition opportunity using only known facts. offerDecision is Pipeline Status and defaults to No Offer Made Yet. Address/MLS duplicates return DUPLICATE with existing records. Defaults queueStatus to In Queue (AZRE Queue); use In Pipeline for active pipelines.',
    schema: z.object({ fields: dealCreate, request_id: z.uuid().optional().describe('Optional idempotency UUID; reuse on retries.') }).strict(),
  },
  {
    name: 'update_deal',
    description: 'PATCH an existing deal after get_deal. Only supplied fields change; a stale expected_revision returns CONFLICT. offerDecision = Pipeline Status; status is separate/general status; offerPrice = AZRE offer; negotiatedAskingPrice = seller counter. queueStatus controls queue placement; pipelineType is derived automatically.',
    schema: z.object({ deal_id: id, expected_revision: revision, fields: dealPatch }).strict(),
  },
  {
    name: 'update_offer',
    description: 'Update a deal’s recorded offer and negotiation fields on Deals while maintaining offerDecisionTracking.',
    schema: z.object({
      deal_id: id,
      expected_revision: revision,
      fields: z.object(Object.fromEntries(['offerPrice', 'offerDecision', 'negotiatedAskingPrice', 'desiredWholesaleProfit'].map(k => [k, dealFields[k].optional()]))).strict().refine(v => Object.keys(v).length > 0),
    }).strict(),
  },
  {
    name: 'add_deal_note',
    description: 'Append a timestamped note to deal logs without replacing history. Concurrent appends are serialized.',
    schema: z.object({ deal_id: id, body: z.string().trim().min(1).max(5000), category: z.string().trim().min(1).max(80).optional(), request_id: z.uuid().optional() }).strict(),
  },
  {
    name: 'delete_deal',
    description: 'Permanently delete a deal from Deals or JVDeals within the organization.',
    schema: z.object({ deal_id: id, expected_revision: revision.optional(), request_id: z.uuid().optional() }).strict(),
    destructive: true,
  },
  {
    name: 'move_deal',
    description: 'Move a deal between pipelines (mls, off-market, azre-queue, or dfd/JVDeals).',
    schema: z.object({ deal_id: id, target_pipeline: z.enum(['mls', 'off-market', 'azre-queue', 'dfd']), expected_revision: revision, request_id: z.uuid().optional() }).strict(),
  },

  // JVDeals
  {
    name: 'create_jv_deal',
    description: 'Create a JV / Direct-From-Distributor deal in JVDeals.',
    schema: z.object({ fields: jvDealCreate, request_id: z.uuid().optional() }).strict(),
  },
  {
    name: 'update_jv_deal',
    description: 'PATCH an existing JV/DFD deal in JVDeals after get_jv_deal.',
    schema: z.object({ deal_id: id, expected_revision: revision, fields: jvDealPatch }).strict(),
  },
  {
    name: 'add_jv_deal_note',
    description: 'Append a timestamped note to a JVDeal record without replacing history.',
    schema: z.object({ deal_id: id, body: z.string().trim().min(1).max(5000), category: z.string().trim().min(1).max(80).optional(), request_id: z.uuid().optional() }).strict(),
  },
  {
    name: 'delete_jv_deal',
    description: 'Permanently delete a deal from JVDeals.',
    schema: z.object({ deal_id: id, expected_revision: revision.optional(), request_id: z.uuid().optional() }).strict(),
    destructive: true,
  },

  // Buyers
  {
    name: 'create_buyer',
    description: 'Create an AZRE buyer record and optional buy-box criteria. Duplicate email, phone, or un-emailed name returns DUPLICATE with existing records.',
    schema: z.object({ fields: buyerCreate, request_id: z.uuid().optional().describe('Optional idempotency UUID; reuse on retries.') }).strict(),
  },
  {
    name: 'update_buyer',
    description: 'PATCH an existing buyer after get_buyer. Only supplied fields change; supplied buyBox keys are merged with existing buy-box criteria without wiping unspecified bounds. A stale expected_revision returns CONFLICT.',
    schema: z.object({ buyer_id: id, expected_revision: buyerRevision, fields: buyerPatch }).strict(),
  },
  {
    name: 'add_buyer_note',
    description: 'Append a timestamped note to a buyer record without replacing existing note history.',
    schema: z.object({ buyer_id: id, body: z.string().trim().min(1).max(5000), category: z.string().trim().min(1).max(80).optional(), request_id: z.uuid().optional() }).strict(),
  },
  {
    name: 'delete_buyer',
    description: 'Permanently delete a buyer record.',
    schema: z.object({ buyer_id: id, expected_revision: buyerRevision.optional(), request_id: z.uuid().optional() }).strict(),
    destructive: true,
  },
  {
    name: 'link_comp_to_buyer',
    description: 'Link a deal comparable sale (or custom property) to an existing buyer by appending a Property Tracker entry to their Project Tracker without overwriting existing projects.',
    schema: z.object({
      buyer_id: id,
      expected_revision: buyerRevision,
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
    }).strict().refine(v => Boolean(v.address || (v.deal_id && v.comp_key)), 'Provide address or both deal_id and comp_key.'),
  },

  // Agents
  {
    name: 'create_agent',
    description: 'Create an AZRE agent record.',
    schema: z.object({ fields: agentCreate, request_id: z.uuid().optional() }).strict(),
  },
  {
    name: 'update_agent',
    description: 'PATCH an existing agent record after get_agent.',
    schema: z.object({ agent_id: id, expected_revision: revision, fields: agentPatch }).strict(),
  },
  {
    name: 'add_agent_note',
    description: 'Append a timestamped note to an agent record without replacing existing note history.',
    schema: z.object({ agent_id: id, body: z.string().trim().min(1).max(5000), category: z.string().trim().min(1).max(80).optional(), request_id: z.uuid().optional() }).strict(),
  },
  {
    name: 'delete_agent',
    description: 'Permanently delete an agent record.',
    schema: z.object({ agent_id: id, expected_revision: revision.optional(), request_id: z.uuid().optional() }).strict(),
    destructive: true,
  },

  // Wholesalers
  {
    name: 'create_wholesaler',
    description: 'Create an AZRE wholesaler record.',
    schema: z.object({ fields: wholesalerCreate, request_id: z.uuid().optional() }).strict(),
  },
  {
    name: 'update_wholesaler',
    description: 'PATCH an existing wholesaler record after get_wholesaler.',
    schema: z.object({ wholesaler_id: id, expected_revision: revision, fields: wholesalerPatch }).strict(),
  },
  {
    name: 'add_wholesaler_note',
    description: 'Append a timestamped note to a wholesaler record without replacing existing note history.',
    schema: z.object({ wholesaler_id: id, body: z.string().trim().min(1).max(5000), category: z.string().trim().min(1).max(80).optional(), request_id: z.uuid().optional() }).strict(),
  },
  {
    name: 'delete_wholesaler',
    description: 'Permanently delete a wholesaler record.',
    schema: z.object({ wholesaler_id: id, expected_revision: revision.optional(), request_id: z.uuid().optional() }).strict(),
    destructive: true,
  },

  // Move contact
  {
    name: 'move_contact',
    description: 'Move a contact between Buyers, Agents, and Wholesalers, preserving contact info and notes.',
    schema: z.object({
      contact_id: id,
      source_table: z.enum(['Buyers', 'Agents', 'Wholesalers']),
      target_table: z.enum(['Buyers', 'Agents', 'Wholesalers']),
      expected_revision: revision,
      request_id: z.uuid().optional(),
    }).strict(),
  },

  // Off-Market Scouter CRUD
  {
    name: 'create_off_market_property',
    description: 'Create a property record in OffMarketProperties.',
    schema: z.object({ fields: offMarketPropertyCreateSchema, request_id: z.uuid().optional() }).strict(),
  },
  {
    name: 'update_off_market_property',
    description: 'PATCH an Off-Market Scouter property in OffMarketProperties using its numeric property_id and _revision.',
    schema: z.object({ property_id: numericId, expected_revision: revision, fields: offMarketPropertyPatchSchema }).strict(),
  },
  {
    name: 'delete_off_market_property',
    description: 'Permanently delete a property from OffMarketProperties.',
    schema: z.object({ property_id: numericId, expected_revision: revision.optional(), request_id: z.uuid().optional() }).strict(),
    destructive: true,
  },
  {
    name: 'add_off_market_note',
    description: 'Append a timestamped note to an Off-Market Scouter property in OffMarketProperties ("Notes") without replacing existing notes.',
    schema: z.object({ property_id: numericId, body: z.string().trim().min(1).max(5000), category: z.string().trim().min(1).max(80).optional(), request_id: z.uuid().optional() }).strict(),
  },
  {
    name: 'update_off_market_templates',
    description: 'Update or create the saved Off-Market SMS offer text message templates.',
    schema: z.object({ fields: offMarketTemplatesPatchSchema, request_id: z.uuid().optional() }).strict(),
  },

  // Tasks
  {
    name: 'create_task',
    description: 'Create an operational task in PluginTasks (defaulting to Awaiting Acknowledgement in Acknowledgement Stage and logging to Task Execution Tracker in Other Task Data), associated with an existing AZRE deal, JVDeal, buyer, agent, or wholesaler. Retrieve via search_tasks.',
    schema: z.object({ fields: z.object({ ...optional(taskFields), title: taskFields.title, entityType: z.enum(['Deals', 'JVDeals', 'Buyers', 'Agents', 'Wholesalers']), entityId: id, dueDate: taskFields.dueDate }).strict(), request_id: z.uuid().optional() }).strict(),
  },
  {
    name: 'update_task',
    description: 'PATCH a task after search_tasks using its current _revision. Supports title, description, dueDate, assignee, priority, status (Open/Completed/Canceled), acknowledgementStage, executionStage, reviewStage, resolutionStage, transitionNote, and executionEvents, persisting stage state and Task Execution Tracker inside Other Task Data.',
    schema: z.object({ task_id: z.uuid(), expected_revision: revision, fields: z.object(optional(taskFields)).strict().refine(v => Object.keys(v).length > 0) }).strict(),
  },
  {
    name: 'delete_task',
    description: 'Permanently delete a task from PluginTasks.',
    schema: z.object({ task_id: z.uuid(), expected_revision: revision.optional(), request_id: z.uuid().optional() }).strict(),
    destructive: true,
  },

  // Generic Note + Archive / Restore
  {
    name: 'create_note',
    description: 'Append one internal note to Deals, JVDeals, Buyers, Agents, Wholesalers, or OffMarketProperties.',
    schema: z.object({
      record_type: z.enum(recordTypes),
      record_id: recordId,
      text: z.string().trim().min(1).max(5000),
      category: z.string().trim().min(1).max(80).optional(),
      request_id: z.uuid().optional(),
    }).strict(),
  },
  {
    name: 'archive_record',
    description: 'Reversibly archive a DealDesk record so it is hidden from default searches.',
    schema: z.object({ record_type: z.enum(recordTypes), record_id: recordId, reason: z.string().trim().min(1).max(1000), expected_revision: revision, request_id: z.uuid().optional() }).strict(),
    destructive: true,
  },
  {
    name: 'restore_record',
    description: 'Restore a previously archived DealDesk record.',
    schema: z.object({ record_type: z.enum(recordTypes), record_id: recordId, expected_revision: revision, request_id: z.uuid().optional() }).strict(),
  },

  // Workspace tables CRUD (Brokerages, Contacts, EmailLists, Campaigns, EmailTemplates, OfferTemplates, sender_emails, activity_logs, InboxMessages, MarketData, Integrations, CustomDashboards, etc.)
  {
    name: 'create_workspace_record',
    description: 'Create a record in any DealDesk CRM workspace table (Brokerages, Contacts, EmailLists, Campaigns, EmailTemplates, OfferTemplates, sender_emails, activity_logs, InboxMessages, MarketData, Integrations, JVDeals, Wholesalers, CustomDashboards).',
    schema: z.object({ table: z.enum(workspaceTables), fields: z.record(z.string(), z.unknown()), request_id: z.uuid().optional() }).strict(),
  },
  {
    name: 'update_workspace_record',
    description: 'PATCH a record in any DealDesk CRM workspace table using its current _revision.',
    schema: z.object({ table: z.enum(workspaceTables), record_id: recordId, expected_revision: revision, fields: z.record(z.string(), z.unknown()) }).strict(),
  },
  {
    name: 'delete_workspace_record',
    description: 'Permanently delete a record from any DealDesk CRM workspace table.',
    schema: z.object({ table: z.enum(workspaceTables), record_id: recordId, expected_revision: revision.optional(), request_id: z.uuid().optional() }).strict(),
    destructive: true,
  },
];

export async function executeWorkspaceRead(db, name, input, organizationId) {
  const tool = workspaceReadTools.find(t => t.name === name);
  if (!tool) fail('UNKNOWN_TOOL', 'Unknown workspace tool.');
  const args = tool.schema.parse(input);
  const table =
    name === 'search_jv_deals' || name === 'get_jv_deal'
      ? 'JVDeals'
      : name === 'search_wholesalers' || name === 'get_wholesaler'
        ? 'Wholesalers'
        : args.table;

  const expose = row => {
    if (table === 'PluginTasks') {
      return { ...project(table, row), _revision: row.pluginRevision };
    }
    const { organization_id, pluginRevision, pluginArchiveReason, supabaseKey, twilioAuthToken, mlsApiKey, ...rest } = row;
    return { ...rest, ...project(table, row), _revision: pluginRevision };
  };

  const buildBaseQuery = (includeArchivedFilter = true) => {
    let q = table === 'CustomDashboards'
      ? db.from(table).select('*')
      : db.from(table).select('*').eq('organization_id', organizationId);
    if (includeArchivedFilter && !args.include_archived && table !== 'CustomDashboards') {
      q = q.is('pluginArchivedAt', null);
    }
    return q;
  };

  if (name.startsWith('get_')) {
    const lookupId = args.deal_id ?? args.wholesaler_id ?? args.record_id;
    const { data, error } = await buildBaseQuery(false).eq('id', lookupId);
    if (error) fail('DATABASE_ERROR', 'Database operation failed.');
    if (!data || data.length !== 1) fail('NOT_FOUND', 'Record not found.');
    return { record: expose(data[0]) };
  }

  const inMemoryTaskFilterKeys = new Set([
    'status',
    'acknowledgementStage',
    'executionStage',
    'reviewStage',
    'resolutionStage',
  ]);
  const hasInMemoryTaskFilters =
    table === 'PluginTasks' &&
    Object.entries(args.filters || {}).some(([k, v]) => inMemoryTaskFilterKeys.has(k) && v !== undefined);

  const applyListFilters = (q, withRange = true) => {
    let cur = q;
    for (const [key, value] of Object.entries(args.filters || {})) {
      if (!searchFields[table]?.includes(key)) fail('INVALID_FILTER', `Unsupported filter "${key}" for ${table}.`);
      if (value === undefined) continue;
      if (table === 'PluginTasks' && inMemoryTaskFilterKeys.has(key)) continue;
      cur = cur.eq(key, value);
    }
    if (args.query) {
      const column = searchQueryColumn[table] || 'name';
      cur = cur.ilike(column, `%${args.query.replace(/[\\%_]/g, '\\$&')}%`);
    }
    cur = cur.order(table === 'Buyers' ? 'name' : 'id', { ascending: true });
    return withRange ? cur.range(args.offset, args.offset + args.limit) : cur.limit(1000);
  };

  let { data, error } = await applyListFilters(
    buildBaseQuery(true),
    table !== 'CustomDashboards' && !hasInMemoryTaskFilters
  );
  if (error && !args.include_archived && String(error.message || '').includes('pluginArchivedAt')) {
    const retry = await applyListFilters(
      buildBaseQuery(false),
      table !== 'CustomDashboards' && !hasInMemoryTaskFilters
    );
    data = retry.data;
    error = retry.error;
  }
  if (error) fail('DATABASE_ERROR', 'Database operation failed.');
  const rawRows = data || [];
  if (table === 'CustomDashboards') {
    const deduped = dedupeCustomDashboards(rawRows);
    const pageRows = deduped.slice(args.offset, args.offset + args.limit);
    return {
      records: pageRows.map(expose),
      next_offset: deduped.length > args.offset + args.limit ? args.offset + args.limit : null,
    };
  }
  if (hasInMemoryTaskFilters) {
    const filtered = rawRows.map(expose).filter(r => matchesPluginTaskFilters(r, args.filters || {}));
    const pageRows = filtered.slice(args.offset, args.offset + args.limit);
    return {
      records: pageRows,
      next_offset: filtered.length > args.offset + args.limit ? args.offset + args.limit : null,
    };
  }
  return {
    records: rawRows.slice(0, args.limit).map(expose),
    next_offset: rawRows.length > args.limit ? args.offset + args.limit : null,
  };
}

function inferTable(name, args) {
  if (name === 'move_deal' || name === 'delete_deal') return 'Deals';
  if (name === 'move_contact') return args.target_table;
  if (name.includes('jv_deal')) return 'JVDeals';
  if (name.includes('wholesaler')) return 'Wholesalers';
  if (name.includes('off_market_property') || name === 'add_off_market_note') return 'OffMarketProperties';
  if (name.includes('off_market_templates')) return 'OffMarketOfferTextMessageGenerator';
  if (name.includes('task')) return 'PluginTasks';
  if (name.includes('buyer')) return 'Buyers';
  if (name.includes('agent')) return 'Agents';
  if (name === 'create_note' || name === 'archive_record' || name === 'restore_record') return args.record_type;
  if (name.includes('workspace_record')) return args.table;
  return 'Deals';
}

const HOSTED_ORG = 'org_azre_00001';
const HOSTED_RESOURCE = 'https://dealdesk.asharizakargroup.com/api/mcp';

function canonicalJson(val) {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return '[' + val.map(canonicalJson).join(',') + ']';
  return '{' + Object.keys(val).sort().map(k => JSON.stringify(k) + ':' + canonicalJson(val[k])).join(',') + '}';
}

function parseOffMarketNotes(raw) {
  if (raw === null || raw === undefined || raw === '') return [];
  if (Array.isArray(raw)) return [...raw];
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed;
      if (typeof parsed === 'string') return parsed.trim() ? [parsed] : [];
      fail('INVALID_RECORD', 'Existing notes are not an array.');
    } catch (err) {
      if (err instanceof DomainError) throw err;
      return [raw];
    }
  }
  fail('INVALID_RECORD', 'Existing notes are not an array.');
}

async function appendOffMarketNoteFallback(db, { id: targetId, note, category, request_id, source, identity }) {
  if (!identity?.session_id || !identity?.sub || !identity?.client_id) {
    fail('WRITES_DISABLED', 'Operational editing is not approved for this identity.');
  }
  const { data: grantRows, error: grantError } = await db
    .from('PluginOAuthGrants')
    .select('client_id,operational_writes,enabled')
    .eq('user_id', identity.sub)
    .eq('client_id', identity.client_id)
    .eq('organization_id', HOSTED_ORG)
    .eq('resource', HOSTED_RESOURCE)
    .eq('enabled', true)
    .eq('operational_writes', true);
  if (grantError) fail('DATABASE_ERROR', 'Mutation failed; no partial changes were committed.');
  if (!grantRows || grantRows.length === 0) {
    fail('WRITES_DISABLED', 'Operational editing is not approved for this identity.');
  }

  const requestBody = {
    tool: source,
    patch: {},
    note,
    category: category ?? null,
    target: String(targetId),
  };

  if (request_id) {
    const { data: replayRows, error: replayError } = await db
      .from('PluginMutationAudit')
      .select('request_body,result')
      .eq('user_id', identity.sub)
      .eq('client_id', identity.client_id)
      .eq('request_id', request_id);
    if (replayError) fail('DATABASE_ERROR', 'Mutation failed; no partial changes were committed.');
    if (replayRows && replayRows.length > 0) {
      const existing = replayRows[0];
      if (canonicalJson(existing.request_body) === canonicalJson(requestBody)) {
        return { ...(existing.result || {}), replayed: true };
      }
      fail('REQUEST_ID_REUSED', 'This request_id was used for a different operation.');
    }
  }

  const numericTarget = Number(targetId);
  if (!Number.isInteger(numericTarget) || numericTarget <= 0) {
    fail('INVALID_REQUEST', 'A positive numeric OffMarketProperties id is required.');
  }

  const { data: rows, error: readError } = await scopeOrgQuery(
    db.from('OffMarketProperties').select('*'),
    'OffMarketProperties',
    HOSTED_ORG,
  ).eq('id', numericTarget);
  if (readError) fail('DATABASE_ERROR', 'Mutation failed; no partial changes were committed.');
  if (!rows || rows.length !== 1) fail('NOT_FOUND', 'Record not found.');
  const row = rows[0];
  if (row.pluginArchivedAt) fail('ARCHIVED', 'Restore this record before editing it.');

  const existingNotes = parseOffMarketNotes(row.Notes);
  const formattedNote = `${new Date().toISOString()} | ChatGPT / DealDesk Hosted | ${category ? `[${category}] ` : ''}${note}`;
  const nextNotes = [formattedNote, ...existingNotes];
  const updatePatch = {
    Notes: nextNotes,
    ...(row.organization_id == null ? { organization_id: HOSTED_ORG } : {}),
  };

  let updateQ = scopeOrgQuery(
    db.from('OffMarketProperties').update(updatePatch).eq('id', row.id),
    'OffMarketProperties',
    HOSTED_ORG,
  );
  if (row.pluginRevision !== null && row.pluginRevision !== undefined) {
    updateQ = updateQ.eq('pluginRevision', row.pluginRevision);
  }
  const { data: updatedRows, error: updateError } = await updateQ.select('*');
  if (updateError) fail('DATABASE_ERROR', 'Mutation failed; no partial changes were committed.');
  if (!updatedRows || updatedRows.length !== 1) {
    fail('CONFLICT', 'Record changed. Reread its current _revision and reconcile before retrying.');
  }

  const updatedRow = updatedRows[0];
  const resultPayload = { record: updatedRow, note: formattedNote };
  const { data: auditData, error: auditError } = await db.rpc('dealdesk_log_service_audit', {
    p_tool: source,
    p_entity_type: 'OffMarketProperties',
    p_entity_id: String(updatedRow.id),
    p_request_body: requestBody,
    p_result: resultPayload,
    p_user: identity.sub,
    p_client: identity.client_id,
    p_session: identity.session_id,
    p_request: request_id ?? null,
  });
  if (!auditError && auditData?.error) {
    const e = new DomainError(auditData.error.code, auditData.error.message);
    if (auditData.error.details) e.details = auditData.error.details;
    throw e;
  }
  return resultPayload;
}

async function updateBuyerProjectTrackerFallback(db, { id: targetId, expectedRevision, projectTracker, request_id, source, identity }) {
  if (!identity?.session_id || !identity?.sub || !identity?.client_id) {
    fail('WRITES_DISABLED', 'Operational editing is not approved for this identity.');
  }
  const { data: grantRows, error: grantError } = await db
    .from('PluginOAuthGrants')
    .select('client_id,operational_writes,enabled')
    .eq('user_id', identity.sub)
    .eq('client_id', identity.client_id)
    .eq('organization_id', HOSTED_ORG)
    .eq('resource', HOSTED_RESOURCE)
    .eq('enabled', true)
    .eq('operational_writes', true);
  if (grantError) fail('DATABASE_ERROR', 'Mutation failed; no partial changes were committed.');
  if (!grantRows || grantRows.length === 0) {
    fail('WRITES_DISABLED', 'Operational editing is not approved for this identity.');
  }

  const requestBody = {
    tool: source,
    patch: { 'Project Tracker': projectTracker },
    note: null,
    category: null,
    target: null,
  };

  if (request_id) {
    const { data: replayRows, error: replayError } = await db
      .from('PluginMutationAudit')
      .select('request_body,result')
      .eq('user_id', identity.sub)
      .eq('client_id', identity.client_id)
      .eq('request_id', request_id);
    if (replayError) fail('DATABASE_ERROR', 'Mutation failed; no partial changes were committed.');
    if (replayRows && replayRows.length > 0) {
      const existing = replayRows[0];
      if (canonicalJson(existing.request_body) === canonicalJson(requestBody)) {
        return { ...(existing.result || {}), replayed: true };
      }
      fail('REQUEST_ID_REUSED', 'This request_id was used for a different operation.');
    }
  }

  const { data: rows, error: readError } = await scopeOrgQuery(
    db.from('Buyers').select('*'),
    'Buyers',
    HOSTED_ORG,
  ).eq('id', targetId);
  if (readError) fail('DATABASE_ERROR', 'Mutation failed; no partial changes were committed.');
  if (!rows || rows.length !== 1) fail('NOT_FOUND', 'Buyer not found.');
  const row = rows[0];
  if (row.pluginArchivedAt) fail('ARCHIVED', 'Restore this buyer before editing.');
  if (row.pluginRevision !== expectedRevision) {
    fail('CONFLICT', 'The buyer record changed. Read it again with get_buyer before retrying.');
  }

  const updatePatch = {
    'Project Tracker': projectTracker,
    ...(row.organization_id == null ? { organization_id: HOSTED_ORG } : {}),
  };

  let updateQ = scopeOrgQuery(
    db.from('Buyers').update(updatePatch).eq('id', row.id),
    'Buyers',
    HOSTED_ORG,
  );
  if (row.pluginRevision !== null && row.pluginRevision !== undefined) {
    updateQ = updateQ.eq('pluginRevision', expectedRevision);
  }
  const { data: updatedRows, error: updateError } = await updateQ.select('*');
  if (updateError) fail('DATABASE_ERROR', 'Mutation failed; no partial changes were committed.');
  if (!updatedRows || updatedRows.length !== 1) {
    fail('CONFLICT', 'The buyer record changed. Read it again with get_buyer before retrying.');
  }

  const updatedRow = updatedRows[0];
  const resultPayload = { record: updatedRow };
  const { data: auditData, error: auditError } = await db.rpc('dealdesk_log_service_audit', {
    p_tool: source,
    p_entity_type: 'Buyers',
    p_entity_id: String(updatedRow.id),
    p_request_body: requestBody,
    p_result: resultPayload,
    p_user: identity.sub,
    p_client: identity.client_id,
    p_session: identity.session_id,
    p_request: request_id ?? null,
  });
  if (!auditError && auditData?.error) {
    const e = new DomainError(auditData.error.code, auditData.error.message);
    if (auditData.error.details) e.details = auditData.error.details;
    throw e;
  }
  return resultPayload;
}

async function handleHostedTaskMutation(db, name, args, identity) {
  if (!identity?.session_id || !identity?.sub || !identity?.client_id) {
    fail('WRITES_DISABLED', 'Operational editing is not approved for this identity.');
  }
  const { data: grantRows, error: grantError } = await db
    .from('PluginOAuthGrants')
    .select('client_id,operational_writes,enabled')
    .eq('user_id', identity.sub)
    .eq('client_id', identity.client_id)
    .eq('organization_id', HOSTED_ORG)
    .eq('resource', HOSTED_RESOURCE)
    .eq('enabled', true)
    .eq('operational_writes', true);
  if (grantError || !grantRows?.length) {
    fail('WRITES_DISABLED', 'Operational editing is not approved for this identity.');
  }

  let actorName = identity?.email || 'DealDesk Hosted User';
  const actorEmail = identity?.email || null;
  const { data: userRow } = await db
    .from('Users')
    .select('name')
    .eq('id', identity.sub)
    .maybeSingle();
  if (userRow?.name?.trim()) {
    actorName = userRow.name.trim();
  }

  if (name === 'create_task') {
    const reqBody = { tool: 'create_task', fields: args.fields };
    if (args.request_id) {
      const { data: replayRow } = await db
        .from('PluginMutationAudit')
        .select('request_body,result')
        .eq('user_id', identity.sub)
        .eq('client_id', identity.client_id)
        .eq('request_id', args.request_id)
        .maybeSingle();
      if (replayRow) {
        if (canonicalJson(replayRow.request_body) === canonicalJson(reqBody)) {
          return { ...(replayRow.result || {}), replayed: true };
        }
        fail('REQUEST_ID_REUSED', 'This request_id was used for a different operation.');
      }
    }

    const { data: targetRows, error: targetErr } = await db
      .from(args.fields.entityType)
      .select('id')
      .eq('organization_id', HOSTED_ORG)
      .eq('id', args.fields.entityId)
      .is('pluginArchivedAt', null)
      .limit(1);
    if (targetErr) fail('DATABASE_ERROR', 'Failed to verify linked CRM record.');
    if (!targetRows?.length) fail('NOT_FOUND', 'The task target was not found in this organization.');

    const insertRow = buildCreateTaskPayload({
      payload: args.fields,
      orgId: HOSTED_ORG,
      actorName,
      actorEmail,
      taskId: args.request_id || randomUUID(),
    });

    let { data: createdRows, error: insErr } = await db
      .from('PluginTasks')
      .insert(insertRow)
      .select('*');
    if (insErr && String(insErr.message || '').includes(OTHER_TASK_DATA_COL) && String(insErr.message || '').includes('column')) {
      const fallbackInsert = { ...insertRow };
      delete fallbackInsert[OTHER_TASK_DATA_COL];
      const retry = await db.from('PluginTasks').insert(fallbackInsert).select('*');
      createdRows = retry.data;
      insErr = retry.error;
    }
    if (insErr || !createdRows?.length) {
      fail('DATABASE_ERROR', 'Failed to create task.');
    }

    const created = createdRows[0];
    const exposedRecord = { ...project('PluginTasks', created), _revision: created.pluginRevision };
    const resultPayload = { record: exposedRecord };

    const { data: auditData, error: auditError } = await db.rpc('dealdesk_log_service_audit', {
      p_tool: 'create_task',
      p_entity_type: 'PluginTasks',
      p_entity_id: String(created.id),
      p_request_body: reqBody,
      p_result: resultPayload,
      p_user: identity.sub,
      p_client: identity.client_id,
      p_session: identity.session_id,
      p_request: args.request_id ?? null,
    });
    if (!auditError && auditData?.error) {
      const e = new DomainError(auditData.error.code, auditData.error.message);
      if (auditData.error.details) e.details = auditData.error.details;
      throw e;
    }
    return resultPayload;
  }

  // update_task
  const { data: existingRows, error: readErr } = await db
    .from('PluginTasks')
    .select('*')
    .eq('organization_id', HOSTED_ORG)
    .eq('id', args.task_id)
    .limit(1);
  if (readErr) fail('DATABASE_ERROR', 'Mutation failed; no partial changes were committed.');
  if (!existingRows?.length) fail('NOT_FOUND', 'Task not found.');
  const currentRow = existingRows[0];
  if (currentRow.pluginArchivedAt) fail('ARCHIVED', 'Restore this task before editing.');
  if (currentRow.pluginRevision !== args.expected_revision) {
    fail('CONFLICT', 'The task changed. Read it again with search_tasks before retrying.');
  }

  const { dbPatch } = buildUpdateTaskPatch({
    currentRow,
    patchFields: args.fields,
    actorName,
    actorEmail,
    executionEvents: args.fields.executionEvents,
    transitionNote: args.fields.transitionNote ?? null,
  });

  let { data: updatedRows, error: updErr } = await db
    .from('PluginTasks')
    .update(dbPatch)
    .eq('organization_id', HOSTED_ORG)
    .eq('id', currentRow.id)
    .eq('pluginRevision', args.expected_revision)
    .select('*');
  if (updErr && String(updErr.message || '').includes(OTHER_TASK_DATA_COL) && String(updErr.message || '').includes('column')) {
    const fallbackPatch = { ...dbPatch };
    delete fallbackPatch[OTHER_TASK_DATA_COL];
    const retry = await db
      .from('PluginTasks')
      .update(fallbackPatch)
      .eq('organization_id', HOSTED_ORG)
      .eq('id', currentRow.id)
      .eq('pluginRevision', args.expected_revision)
      .select('*');
    updatedRows = retry.data;
    updErr = retry.error;
  }
  if (updErr) fail('DATABASE_ERROR', 'Mutation failed; no partial changes were committed.');
  if (!updatedRows?.length) {
    fail('CONFLICT', 'The task changed. Read it again with search_tasks before retrying.');
  }

  const updated = updatedRows[0];
  const exposedRecord = { ...project('PluginTasks', updated), _revision: updated.pluginRevision };
  const resultPayload = { record: exposedRecord };

  const { data: auditData, error: auditError } = await db.rpc('dealdesk_log_service_audit', {
    p_tool: 'update_task',
    p_entity_type: 'PluginTasks',
    p_entity_id: String(updated.id),
    p_request_body: { tool: 'update_task', task_id: args.task_id, fields: args.fields },
    p_result: resultPayload,
    p_user: identity.sub,
    p_client: identity.client_id,
    p_session: identity.session_id,
    p_request: null,
  });
  if (!auditError && auditData?.error) {
    const e = new DomainError(auditData.error.code, auditData.error.message);
    if (auditData.error.details) e.details = auditData.error.details;
    throw e;
  }
  return resultPayload;
}

export async function mutate(db, name, input, identity, source = name) {
  const tool = operationalTools.find(t => t.name === name);
  if (!tool) fail('TOOL_UNAVAILABLE', 'This mutation is unavailable.');
  const args = tool.schema.parse(input);
  if (name === 'create_task' || name === 'update_task') {
    return handleHostedTaskMutation(db, name, args, identity);
  }

  let rpcTool = name;
  let rpcSource = source;
  let rpcId =
    args.deal_id ??
    args.buyer_id ??
    args.agent_id ??
    args.wholesaler_id ??
    args.contact_id ??
    args.property_id ??
    args.task_id ??
    args.record_id ??
    args.request_id ??
    randomUUID();
  let patch = { ...(args.fields || {}) };
  let rpcNote = args.body ?? null;
  let linkedProject = null;

  if (name === 'update_offer') {
    rpcTool = 'update_deal';
    rpcSource = source || 'update_offer';
  } else if (name === 'create_note') {
    rpcTool =
      args.record_type === 'JVDeals'
        ? 'add_jv_deal_note'
        : args.record_type === 'Buyers'
          ? 'add_buyer_note'
          : args.record_type === 'Agents'
            ? 'add_agent_note'
            : args.record_type === 'Wholesalers'
              ? 'add_wholesaler_note'
              : args.record_type === 'OffMarketProperties'
                ? 'add_off_market_note'
                : 'add_deal_note';
    rpcSource = source || 'create_note';
    rpcNote = args.text;
  } else if (name === 'update_off_market_templates') {
    rpcTool = 'upsert_off_market_templates';
    rpcSource = rpcTool;
  } else if (name === 'archive_record') {
    patch = { _table: args.record_type, reason: args.reason };
  } else if (name === 'restore_record') {
    patch = { _table: args.record_type };
  } else if (name === 'move_deal') {
    patch = { target_pipeline: args.target_pipeline };
  } else if (name === 'move_contact') {
    if (args.source_table === args.target_table) fail('INVALID_REQUEST', 'source_table and target_table must differ.');
    patch = { source_table: args.source_table, target_table: args.target_table };
  } else if (name === 'create_workspace_record') {
    const validated = createSchema(args.table).parse(args.fields);
    patch = { _table: args.table, _fields: validated };
  } else if (name === 'update_workspace_record') {
    const validated = patchSchema(args.table).parse(args.fields);
    patch = { _table: args.table, _fields: validated };
  } else if (name === 'delete_workspace_record') {
    patch = { _table: args.table };
  } else if (name === 'link_comp_to_buyer') {
    const { data: buyerRows, error: buyerReadErr } = await scopeOrgQuery(
      db.from('Buyers').select('*'),
      'Buyers',
      HOSTED_ORG,
    ).eq('id', args.buyer_id);
    if (buyerReadErr) fail('DATABASE_ERROR', 'Failed reading buyer record.');
    if (!buyerRows || buyerRows.length !== 1) fail('NOT_FOUND', 'Buyer not found.');
    const buyerRow = buyerRows[0];
    if (buyerRow.pluginArchivedAt) fail('ARCHIVED', 'Restore this buyer before editing.');
    if (buyerRow.pluginRevision !== args.expected_revision) {
      fail('CONFLICT', 'The buyer record changed. Read it again with get_buyer before retrying.');
    }

    let compSource = null;
    if (args.deal_id && args.comp_key) {
      const { data: dealRows, error: dealErr } = await scopeOrgQuery(
        db.from('Deals').select('*'),
        'Deals',
        HOSTED_ORG,
      ).eq('id', args.deal_id).is('pluginArchivedAt', null);
      if (dealErr) fail('DATABASE_ERROR', 'Failed reading deal comparable.');
      if (!dealRows || dealRows.length !== 1) fail('NOT_FOUND', 'Deal not found.');
      const rawComp = dealRows[0][args.comp_key];
      compSource = typeof rawComp === 'string'
        ? (() => { try { return JSON.parse(rawComp); } catch { return null; } })()
        : rawComp;
    }

    const newEntry = buildLinkedBuyerProjectEntry({
      comp: compSource,
      address: args.address,
      status: args.status,
      boughtFor: args.boughtFor,
      soldFor: args.soldFor,
      yearBuild: args.yearBuild,
      soldDate: args.soldDate,
      seed: args.request_id || args.buyer_id,
    });
    if (!newEntry) fail('INVALID_REQUEST', 'A valid property address is required to add to Project Tracker.');

    const existingProjects = getBuyerProjectTrackerList(buyerRow);
    const updatedTracker = normalizeBuyerProjectTracker([newEntry, ...existingProjects], args.request_id || args.buyer_id);
    linkedProject = newEntry;
    rpcTool = 'update_buyer';
    rpcSource = rpcTool;
    rpcId = args.buyer_id;
    patch = { 'Project Tracker': updatedTracker };
  }

  if (patch.address && typeof patch.address === 'string') {
    patch.address = patch.address.replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').trim();
  }
  if (patch.mls && typeof patch.mls === 'string') patch.mls = patch.mls.trim();
  if (patch.email && typeof patch.email === 'string') patch.email = patch.email.trim();
  if ((name === 'create_buyer' || name === 'update_buyer') && (patch['Project Tracker'] !== undefined || patch.projectTracker !== undefined)) {
    const rawTracker = patch['Project Tracker'] !== undefined ? patch['Project Tracker'] : patch.projectTracker;
    patch['Project Tracker'] = normalizeBuyerProjectTracker(rawTracker, args.request_id || rpcId);
    delete patch.projectTracker;
  }
  if (name === 'create_buyer' || name === 'update_buyer' || name === 'create_agent' || name === 'update_agent') {
    for (const [dbKey, camelKey] of [
      ['Text Message Tracker', 'textMessageTracker'],
      ['Phone Call Tracker', 'phoneCallTracker'],
      ['Conversation Tracker', 'conversationTracker'],
    ]) {
      if (patch[dbKey] !== undefined || patch[camelKey] !== undefined) {
        const rawVal = patch[dbKey] !== undefined ? patch[dbKey] : patch[camelKey];
        patch[dbKey] = rawVal === null ? [] : rawVal;
        delete patch[camelKey];
      }
    }
  }

  const { data, error } =
    name === 'add_deal_photos'
      ? await db.rpc('dealdesk_add_photos', {
          p_id: args.deal_id,
          p_urls: await validatePhotos(args.photo_urls),
          p_revision: args.expected_revision,
          p_user: identity.sub,
          p_client: identity.client_id,
          p_session: identity.session_id,
          p_request: args.request_id ?? null,
        })
      : await db.rpc('dealdesk_operational_mutation', {
          p_tool: rpcTool,
          p_source: rpcSource,
          p_id: String(rpcId),
          p_patch: patch,
          p_revision: args.expected_revision ?? null,
          p_note: rpcNote,
          p_category: args.category ?? null,
          p_user: identity.sub,
          p_client: identity.client_id,
          p_session: identity.session_id,
          p_request: args.request_id ?? null,
        });

  if (error) fail('DATABASE_ERROR', 'Mutation failed; no partial changes were committed.');
  let mutationResult = data;
  if (mutationResult?.error) {
    if (rpcTool === 'add_off_market_note' && mutationResult.error.code === 'TOOL_UNAVAILABLE') {
      mutationResult = await appendOffMarketNoteFallback(db, {
        id: rpcId,
        note: rpcNote,
        category: args.category ?? null,
        request_id: args.request_id ?? null,
        source: rpcSource,
        identity,
      });
    } else if (
      rpcTool === 'update_buyer' &&
      mutationResult.error.code === 'INVALID_REQUEST' &&
      Object.keys(patch).length === 1 &&
      Array.isArray(patch['Project Tracker'])
    ) {
      mutationResult = await updateBuyerProjectTrackerFallback(db, {
        id: rpcId,
        expectedRevision: args.expected_revision,
        projectTracker: patch['Project Tracker'],
        request_id: args.request_id ?? null,
        source: rpcSource,
        identity,
      });
    } else if (
      args.table === 'CustomDashboards' &&
      ['create_workspace_record', 'update_workspace_record', 'delete_workspace_record'].includes(name) &&
      ['INVALID_REQUEST', 'TOOL_UNAVAILABLE'].includes(mutationResult.error.code)
    ) {
      if (!identity?.session_id || !identity?.sub || !identity?.client_id) {
        fail('WRITES_DISABLED', 'Operational editing is not approved for this identity.');
      }
      const { data: grantRows, error: grantError } = await db
        .from('PluginOAuthGrants')
        .select('client_id,operational_writes,enabled')
        .eq('user_id', identity.sub)
        .eq('client_id', identity.client_id)
        .eq('organization_id', HOSTED_ORG)
        .eq('resource', HOSTED_RESOURCE)
        .eq('enabled', true)
        .eq('operational_writes', true);
      if (grantError || !grantRows?.length) {
        fail('WRITES_DISABLED', 'Operational editing is not approved for this identity.');
      }
      if (name === 'create_workspace_record') {
        const validated = createSchema('CustomDashboards').parse(args.fields);
        const now = new Date().toISOString();
        const insertRow = {
          organization_id: HOSTED_ORG,
          user_id: identity.sub,
          is_default: false,
          createdAt: now,
          updatedAt: now,
          ...validated,
        };
        const { data: created, error: insErr } = await db.from('CustomDashboards').insert(insertRow).select('*');
        if (insErr || !created?.length) fail('DATABASE_ERROR', 'Failed creating CustomDashboards record.');
        mutationResult = { record: created[0] };
      } else if (name === 'update_workspace_record') {
        const validated = patchSchema('CustomDashboards').parse(args.fields);
        const updateRow = { ...validated, updatedAt: new Date().toISOString() };
        const { data: updated, error: updErr } = await db.from('CustomDashboards').update(updateRow).eq('id', args.record_id).select('*');
        if (updErr) fail('DATABASE_ERROR', 'Failed updating CustomDashboards record.');
        if (!updated?.length) fail('NOT_FOUND', 'CustomDashboards record not found.');
        mutationResult = { record: updated[0] };
      } else {
        const { data: existing, error: findErr } = await db.from('CustomDashboards').select('id').eq('id', args.record_id);
        if (findErr) fail('DATABASE_ERROR', 'Failed looking up CustomDashboards record.');
        if (!existing?.length) fail('NOT_FOUND', 'CustomDashboards record not found.');
        const { error: delErr } = await db.from('CustomDashboards').delete().eq('id', args.record_id);
        if (delErr) fail('DATABASE_ERROR', 'Failed deleting CustomDashboards record.');
        mutationResult = { deleted: true, id: args.record_id, table: 'CustomDashboards' };
      }
    } else {
      const e = new DomainError(mutationResult.error.code, mutationResult.error.message);
      e.details = mutationResult.error.details;
      throw e;
    }
  }
  if (!mutationResult.record) return mutationResult;

  const table = mutationResult.moved_to || inferTable(name, args);
  // Preserve every business field in the complete mutation result, but omit tenancy/internal controls.
  const { organization_id, pluginRevision, pluginArchiveReason, supabaseKey, twilioAuthToken, mlsApiKey, ...record } = mutationResult.record;
  return { ...mutationResult, ...(linkedProject ? { project: linkedProject } : {}), record: { ...record, ...project(table, mutationResult.record), _revision: pluginRevision } };
}
