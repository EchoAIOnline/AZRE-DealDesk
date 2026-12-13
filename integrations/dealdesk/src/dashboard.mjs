import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { project, scopeOrgQuery, fail } from './domain.mjs';
import { DASHBOARD_WIDGET_CATALOG, dedupeCustomDashboards, computeDispositionMetrics } from '../../../shared/dashboardWidgetCatalog.mjs';
import {
  REPORTING_TIMEZONE,
  computeAcquisitionDashboardMetrics,
  parseTimestampOrEasternDate,
  getEasternTimeframeRange,
} from '../../../shared/dashboardMetrics.mjs';
export { computeDispositionMetrics };

const timeframeEnum = z.enum(['today', 'week', 'month', 'year']);

export const getDashboardSchema = z.object({
  timeframe: timeframeEnum.default('week'),
  deals_added_timeframe: timeframeEnum.optional(),
  lois_timeframe: timeframeEnum.optional(),
  agent_texts_timeframe: timeframeEnum.optional(),
  owner_texts_timeframe: timeframeEnum.optional(),
  owner_conversations_timeframe: timeframeEnum.optional(),
  off_market_outreach_timeframe: timeframeEnum.optional(),
  recent_deals_limit: z.number().int().min(1).max(50).default(10),
  upcoming_tasks_limit: z.number().int().min(1).max(50).default(20),
  activity_limit: z.number().int().min(1).max(50).default(20),
  include_chart: z.boolean().default(true),
}).strict();

export const getActivityFeedSchema = z.object({
  limit: z.number().int().min(1).max(100).default(20),
  offset: z.number().int().min(0).max(100000).default(0),
  action_type: z.string().trim().min(1).max(100).optional(),
  entity_type: z.string().trim().min(1).max(100).optional(),
  entity_id: z.string().trim().min(1).max(200).optional(),
  user_id: z.string().trim().min(1).max(200).optional(),
  sent_text_to_agent_only: z.boolean().default(false),
  since: z.string().trim().min(1).max(100).optional(),
}).strict();

export const logActivitySchema = z.object({
  action_type: z.string().trim().min(1).max(100),
  entity_type: z.string().trim().min(1).max(100),
  entity_id: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(5000),
  user_id: z.string().trim().min(1).max(200).optional(),
  user_name: z.string().trim().min(1).max(200).optional(),
  entity_display: z.string().max(500).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  group_updates: z.boolean().default(true),
  request_id: z.uuid().optional(),
}).strict();

export const getCustomDashboardsSchema = z.object({
  id: z.union([z.string().min(1).max(128), z.number().int().positive()]).optional(),
  name: z.string().trim().min(1).max(200).optional(),
  is_default: z.boolean().optional(),
  include_data: z.boolean().default(true),
  limit: z.number().int().min(1).max(200).default(100),
  offset: z.number().int().min(0).max(100000).default(0),
}).strict();

export const getDashboardWidgetsSchema = z.object({
  group: z.enum(['general', 'acquisition', 'disposition']).optional(),
  widget_type: z.string().trim().min(1).max(120).optional(),
  widget_types: z.array(z.string().trim().min(1).max(120)).max(100).optional(),
  dashboard_id: z.union([z.string().min(1).max(128), z.number().int().positive()]).optional(),
  timeframe: timeframeEnum.default('week'),
  deals_added_timeframe: timeframeEnum.optional(),
  lois_timeframe: timeframeEnum.optional(),
  agent_texts_timeframe: timeframeEnum.optional(),
  owner_texts_timeframe: timeframeEnum.optional(),
  owner_conversations_timeframe: timeframeEnum.optional(),
  off_market_outreach_timeframe: timeframeEnum.optional(),
  recent_deals_limit: z.number().int().min(1).max(50).default(10),
  upcoming_tasks_limit: z.number().int().min(1).max(50).default(20),
  activity_limit: z.number().int().min(1).max(50).default(20),
  include_chart: z.boolean().default(true),
  include_custom_dashboards: z.boolean().default(true),
}).strict();

export const dashboardReadTools = [
  {
    name: 'get_dashboard',
    description: 'Read live AZRE DealDesk Dashboard KPIs (acquisition & disposition), 7-day trends, Eastern Time timeframe metrics, 14-day chart series, recent deals, upcoming follow-up tasks, recent activity feed, widget catalog, live widget datasets, shared custom dashboards, and reportingMetadata.',
    schema: getDashboardSchema,
    write: false,
  },
  {
    name: 'get_custom_dashboards',
    description: 'Read all customized dashboards shared across all DealDesk users, including layout widgets, widget metadata, live resolved widget data, and reportingMetadata.',
    schema: getCustomDashboardsSchema,
    write: false,
  },
  {
    name: 'get_dashboard_widgets',
    description: 'Read the full DealDesk widget catalog (general, acquisition, disposition, plus any custom dashboard widgets), live computed datasets, and reportingMetadata, optionally filtered by group, widget_type, widget_types, or dashboard_id.',
    schema: getDashboardWidgetsSchema,
    write: false,
  },
  {
    name: 'get_activity_feed',
    description: 'Read the organization Activity Feed (activity_logs) ordered newest-first, with optional filters for action_type (DEAL_CREATED matches both DEAL_CREATED and CREATE+DEAL), entity_type, entity_id, user_id, sent_text_to_agent_only, and since (ISO timestamp, Eastern calendar date, or today/week/month/year).',
    schema: getActivityFeedSchema,
    write: false,
  },
];

export const dashboardWriteTools = [
  {
    name: 'log_activity',
    description: 'Write an entry to the DealDesk Activity Feed (activity_logs), automatically grouping consecutive UPDATE events for the same user and entity within 5 minutes.',
    schema: logActivitySchema,
    write: true,
  },
];

function parseJson(val, fallback) {
  if (val == null) return fallback;
  if (typeof val === 'string') {
    try { return JSON.parse(val); } catch { return fallback; }
  }
  return val;
}

async function fetchAllOrgRows(db, table, org, { excludeArchived = true, orderCol = 'id', ascending = true, maxRows = Infinity, selectCols = '*', filters = {} } = {}) {
  const pageSize = 1000;
  const rows = [];
  let offset = 0;

  while (rows.length < maxRows) {
    let q = scopeOrgQuery(db.from(table).select(selectCols), table, org);
    if (excludeArchived) q = q.is('pluginArchivedAt', null);
    for (const [col, val] of Object.entries(filters)) {
      if (val !== undefined && val !== null) q = q.eq(col, val);
    }
    const { data, error } = await q.order(orderCol, { ascending }).range(offset, offset + pageSize - 1);
    if (error) fail('DATABASE_ERROR', `Failed reading ${table} for dashboard.`);
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
    offset += batch.length;
  }

  return Number.isFinite(maxRows) ? rows.slice(0, maxRows) : rows;
}

export function buildWidgetDataRegistry({ kpis, timeframeMetrics, chartData, recentDeals, upcomingTasks, recentActivity, dispositionMetrics }) {
  const dataByType = {
    'welcome-greeting': {
      totalDeals: kpis.totalDeals,
      underContract: kpis.underContract,
      closedDeals: kpis.closedDeals,
    },
    'total-deals': { count: kpis.totalDeals, trend: kpis.totalTrend },
    'under-contract': { count: kpis.underContract, trend: kpis.ucTrend },
    'potential-revenue': { amount: kpis.potentialRevenue, trend: kpis.revenueTrend },
    'closed-deals': { count: kpis.closedDeals, trend: kpis.closedTrend },
    'deals-overview': { series: chartData || [] },
    'upcoming-tasks': { tasks: upcomingTasks },
    'pipeline-deals-added': { count: timeframeMetrics.dealsAddedCount, timeframe: timeframeMetrics.timeframe },
    'total-lois-sent': { count: timeframeMetrics.totalLoisSent, timeframe: timeframeMetrics.timeframe },
    'loi-sent-by-user': { byUser: timeframeMetrics.loiSentByUser, timeframe: timeframeMetrics.timeframe },
    'total-agent-texts': { count: timeframeMetrics.totalAgentTextsSent, timeframe: timeframeMetrics.timeframe },
    'agent-texts-by-user': { byUser: timeframeMetrics.agentTextsSentByUser, timeframe: timeframeMetrics.timeframe },
    'agent-conversations': { count: timeframeMetrics.agentConversationsCount, timeframe: timeframeMetrics.timeframe },
    'total-owner-texts': { count: timeframeMetrics.totalOwnerTextsSent, timeframe: timeframeMetrics.timeframe },
    'owner-texts-by-user': { byUser: timeframeMetrics.ownerTextsSentByUser, timeframe: timeframeMetrics.timeframe },
    'owner-conversations': { count: timeframeMetrics.ownerConversationsCount, timeframe: timeframeMetrics.timeframe },
    'off-market-owner-outreach': timeframeMetrics.offMarketOutreach,
    'listings-removed': { count: timeframeMetrics.listingsRemovedCount, timeframe: timeframeMetrics.timeframe },
    'offers-declined': { count: timeframeMetrics.offersDeclinedCount, timeframe: timeframeMetrics.timeframe },
    'deal-canceled': { count: timeframeMetrics.dealCanceledCount, timeframe: timeframeMetrics.timeframe },
    'recent-deals': { deals: recentDeals },
    'activity-feed': { activities: recentActivity },
    'vetted-buyers-by-zip': dispositionMetrics.vettedBuyersByZip,
    'all-buyers': dispositionMetrics.allBuyers,
    'vetted-buyers': {
      all: dispositionMetrics.vettedBuyers,
      newBuild: dispositionMetrics.vettedBuyersNewBuild,
      reno: dispositionMetrics.vettedBuyersReno,
    },
    'new-build-buyers': {
      all: dispositionMetrics.newBuildBuyers,
      active: dispositionMetrics.newBuildBuyersActive,
    },
    'renovation-buyers': {
      all: dispositionMetrics.renovationBuyers,
      active: dispositionMetrics.renovationBuyersActive,
    },
    'repeat-buyers': dispositionMetrics.repeatBuyers,
    'buyer-investment-strategy': {
      total: dispositionMetrics.donutBreakdowns.total,
      segments: dispositionMetrics.donutBreakdowns.strategySegments,
    },
    'buyer-classification': {
      total: dispositionMetrics.donutBreakdowns.total,
      segments: dispositionMetrics.donutBreakdowns.classificationSegments,
    },
  };

  const registry = {};
  for (const meta of DASHBOARD_WIDGET_CATALOG) {
    registry[meta.type] = {
      ...meta,
      data: dataByType[meta.type] ?? null,
    };
  }
  return registry;
}

export function hydrateCustomDashboardWidgets(rawWidgets, widgetRegistry) {
  const list = Array.isArray(rawWidgets) ? rawWidgets : [];
  return list.map(w => {
    const widgetType = w?.widgetType || w?.type || null;
    const reg = widgetType ? widgetRegistry[widgetType] : undefined;
    const meta = reg
      ? {
          type: reg.type,
          title: reg.title,
          category: reg.category,
          groups: reg.groups,
          description: reg.description,
          accentColor: reg.accentColor,
          defaultWidth: reg.defaultWidth,
          defaultHeight: reg.defaultHeight,
          minWidth: reg.minWidth,
          minHeight: reg.minHeight,
        }
      : null;
    return {
      ...w,
      meta,
      data: reg ? reg.data : (w?.data ?? w?.config ?? null),
    };
  });
}

export async function executeGetCustomDashboards(db, input, org = 'org_azre_00001') {
  const args = getCustomDashboardsSchema.parse(input || {});
  let q = db.from('CustomDashboards').select('*');
  if (args.id !== undefined) q = q.eq('id', args.id);
  if (args.name) q = q.ilike('name', `%${args.name.replace(/[\\%_]/g, '\\$&')}%`);
  if (args.is_default !== undefined) q = q.eq('is_default', args.is_default);
  const { data, error } = args.id !== undefined
    ? await q.order('id', { ascending: true }).range(args.offset, args.offset + args.limit)
    : await q.order('id', { ascending: true }).limit(1000);
  if (error) fail('DATABASE_ERROR', 'Failed loading CustomDashboards.');
  const rawRows = data || [];
  const rows = args.id !== undefined ? rawRows : dedupeCustomDashboards(rawRows);
  const pageRows = args.id !== undefined
    ? rows.slice(0, args.limit)
    : rows.slice(args.offset, args.offset + args.limit);
  const hasMore = args.id !== undefined
    ? rows.length > args.limit
    : rows.length > args.offset + args.limit;

  let snapshot = null;
  if (args.include_data) {
    snapshot = await computeDashboardSnapshot(db, { timeframe: 'week', include_chart: true }, org);
  }

  return {
    customDashboards: pageRows.map(r => {
      const widgets = parseJson(r.widgets, []);
      return {
        ...project('CustomDashboards', r),
        widgets,
        ...(snapshot ? { resolvedWidgets: hydrateCustomDashboardWidgets(widgets, snapshot.widgets) } : {}),
      };
    }),
    ...(snapshot ? { widgetCatalog: snapshot.widgetCatalog, dispositionMetrics: snapshot.dispositionMetrics, offMarketTrackingSummary: snapshot.offMarketTrackingSummary, reportingMetadata: snapshot.reportingMetadata } : {}),
    next_offset: hasMore ? args.offset + args.limit : null,
  };
}

function resolveActivitySinceDate(rawSince) {
  if (!rawSince) return null;
  const trimmed = String(rawSince).trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'today' || lower === 'week' || lower === 'month' || lower === 'year') {
    return getEasternTimeframeRange(lower).start;
  }
  const parsed = parseTimestampOrEasternDate(trimmed);
  if (!parsed) {
    fail('INVALID_REQUEST', 'since must be a valid ISO date, Eastern calendar date (YYYY-MM-DD), timestamp, or timeframe (today/week/month/year).');
  }
  return parsed;
}

export async function executeGetActivityFeed(db, input, org) {
  const args = getActivityFeedSchema.parse(input || {});
  let q = scopeOrgQuery(db.from('activity_logs').select('*'), 'activity_logs', org).is('pluginArchivedAt', null);

  const normalizedAction = args.action_type ? args.action_type.trim().toUpperCase() : null;
  const isDealCreatedAlias = !args.sent_text_to_agent_only && normalizedAction === 'DEAL_CREATED';

  if (args.sent_text_to_agent_only) {
    q = q.eq('action_type', 'UPDATE').eq('entity_type', 'AGENT');
  } else {
    if (args.action_type && !isDealCreatedAlias) {
      q = q.eq('action_type', args.action_type);
    } else if (isDealCreatedAlias) {
      q = q.or('action_type.eq.DEAL_CREATED,action_type.eq.CREATE');
    }
    if (args.entity_type) q = q.eq('entity_type', args.entity_type);
  }
  if (args.entity_id) q = q.eq('entity_id', args.entity_id);
  if (args.user_id) q = q.eq('user_id', args.user_id);

  const sinceDate = resolveActivitySinceDate(args.since);
  const sinceTime = sinceDate ? sinceDate.getTime() : null;
  const needsPostFilter = args.sent_text_to_agent_only || Boolean(args.since) || isDealCreatedAlias;

  if (!needsPostFilter) {
    const { data, error } = await q.order('created_at', { ascending: false }).range(args.offset, args.offset + args.limit);
    if (error) fail('DATABASE_ERROR', 'Failed loading activity feed.');
    const rows = data || [];
    return {
      activities: rows.slice(0, args.limit).map(r => project('activity_logs', r)),
      next_offset: rows.length > args.limit ? args.offset + args.limit : null,
      reportingMetadata: { timezone: REPORTING_TIMEZONE },
    };
  }

  const allMatching = [];
  let offset = 0;
  const batchSize = 500;
  while (true) {
    const { data, error } = await q.order('created_at', { ascending: false }).range(offset, offset + batchSize - 1);
    if (error) fail('DATABASE_ERROR', 'Failed loading activity feed.');
    const batch = data || [];
    for (const row of batch) {
      const meta = parseJson(row.metadata, {});
      if (args.sent_text_to_agent_only && meta?.sentTextToAgent !== true) continue;
      if (isDealCreatedAlias) {
        const isMatch =
          row.action_type === 'DEAL_CREATED' ||
          (row.action_type === 'CREATE' && row.entity_type === 'DEAL');
        if (!isMatch) continue;
      }
      if (sinceTime !== null) {
        const created = parseTimestampOrEasternDate(row.created_at);
        if (!created || created.getTime() < sinceTime) continue;
      }
      allMatching.push(row);
    }
    if (batch.length < batchSize || allMatching.length >= args.offset + args.limit + 1) break;
    offset += batch.length;
  }

  const page = allMatching.slice(args.offset, args.offset + args.limit);
  return {
    activities: page.map(r => project('activity_logs', r)),
    next_offset: allMatching.length > args.offset + args.limit ? args.offset + args.limit : null,
    reportingMetadata: {
      timezone: REPORTING_TIMEZONE,
      ...(sinceDate ? { since: sinceDate.toISOString() } : {}),
      ...(isDealCreatedAlias ? { matchedActionTypes: ['DEAL_CREATED', 'CREATE (entity_type=DEAL)'] } : {}),
    },
  };
}

export async function executeLogActivity(db, input, org, actor = {}) {
  const args = logActivitySchema.parse(input || {});
  const userId = args.user_id || actor.userId || 'api-operator';
  const userName = args.user_name || actor.userName || 'DealDesk API';
  const metadata = args.metadata && typeof args.metadata === 'object' ? args.metadata : {};
  const now = new Date();

  if (args.action_type === 'UPDATE' && args.group_updates !== false) {
    const fiveMinutesAgo = now.getTime() - 5 * 60 * 1000;
    const { data: recentLogs, error: fetchError } = await db
      .from('activity_logs')
      .select('*')
      .eq('organization_id', org)
      .eq('user_id', userId)
      .eq('action_type', 'UPDATE')
      .eq('entity_type', args.entity_type)
      .eq('entity_id', args.entity_id)
      .is('pluginArchivedAt', null)
      .order('created_at', { ascending: false })
      .limit(5);

    if (!fetchError && Array.isArray(recentLogs) && recentLogs.length > 0) {
      const candidate = recentLogs.find(log => new Date(log.created_at).getTime() >= fiveMinutesAgo);
      if (candidate) {
        const existingMeta = parseJson(candidate.metadata, {});
        const mergedMetadata = { ...existingMeta, ...metadata };
        const changedFields = Object.keys(mergedMetadata);
        const newDescription =
          changedFields.length > 0
            ? `Updated ${changedFields.join(', ')} on ${args.entity_display || candidate.entity_display || args.entity_type}`
            : args.description;

        const { data: updated, error: updateError } = await db
          .from('activity_logs')
          .update({
            description: newDescription,
            metadata: mergedMetadata,
            created_at: now.toISOString(),
            ...(args.entity_display !== undefined ? { entity_display: args.entity_display } : {}),
          })
          .eq('id', candidate.id)
          .eq('organization_id', org)
          .select('*');

        if (updateError) fail('DATABASE_ERROR', 'Failed grouping activity log update.');
        if (updated?.length === 1) {
          return { grouped: true, activity: project('activity_logs', updated[0]) };
        }
      }
    }
  }

  const row = {
    id: randomUUID(),
    organization_id: org,
    user_id: userId,
    user_name: userName,
    action_type: args.action_type,
    entity_type: args.entity_type,
    entity_id: args.entity_id,
    entity_display: args.entity_display || '',
    description: args.description,
    metadata,
    created_at: now.toISOString(),
  };

  const { data: inserted, error: insertError } = await db.from('activity_logs').insert(row).select('*');
  if (insertError || !inserted?.length) fail('DATABASE_ERROR', 'Failed recording activity log.');
  return { grouped: false, activity: project('activity_logs', inserted[0]) };
}

export async function computeDashboardSnapshot(db, input, org, options = {}) {
  const args = getDashboardSchema.parse(input || {});
  const now = options?.now ? new Date(options.now) : new Date();

  const [
    deals,
    jvDeals,
    agents,
    buyers,
    offMarketProps,
    activityRows,
    createLogs,
    dealCreatedLogs,
    loiLogs,
    ownerTextLogs,
    ownerInterestLogs,
    offMarketUpdateLogs,
    pluginTasks,
    usersRows,
  ] = await Promise.all([
    fetchAllOrgRows(db, 'Deals', org),
    fetchAllOrgRows(db, 'JVDeals', org).catch(() => []),
    fetchAllOrgRows(db, 'Agents', org),
    fetchAllOrgRows(db, 'Buyers', org),
    fetchAllOrgRows(db, 'OffMarketProperties', org),
    fetchAllOrgRows(db, 'activity_logs', org, { orderCol: 'created_at', ascending: false, maxRows: 1000 }),
    fetchAllOrgRows(db, 'activity_logs', org, { orderCol: 'created_at', ascending: false, filters: { action_type: 'CREATE', entity_type: 'DEAL' } }),
    fetchAllOrgRows(db, 'activity_logs', org, { orderCol: 'created_at', ascending: false, filters: { action_type: 'DEAL_CREATED' } }),
    fetchAllOrgRows(db, 'activity_logs', org, { orderCol: 'created_at', ascending: false, filters: { action_type: 'LOI_SENT' } }),
    fetchAllOrgRows(db, 'activity_logs', org, { orderCol: 'created_at', ascending: false, filters: { action_type: 'OWNER_TEXT_SENT' } }),
    fetchAllOrgRows(db, 'activity_logs', org, { orderCol: 'created_at', ascending: false, filters: { action_type: 'OWNER_INTEREST_STATUS' } }),
    fetchAllOrgRows(db, 'activity_logs', org, { orderCol: 'created_at', ascending: false, filters: { action_type: 'UPDATE', entity_type: 'OFF_MARKET_PROPERTY' } }),
    fetchAllOrgRows(db, 'PluginTasks', org),
    fetchAllOrgRows(db, 'Users', org, { selectCols: 'id,name,position,loginStatus' }),
  ]);

  const usersSummary = usersRows.map(u => ({
    id: u.id,
    name: u.name,
    position: u.position || null,
    loginStatus: u.loginStatus || null,
  }));

  const normalizedJvDeals = (Array.isArray(jvDeals) ? jvDeals : []).map(d => ({
    ...d,
    pipelineType: d.pipelineType === 'jv' ? 'dfd' : (d.pipelineType || 'dfd'),
  }));

  const metrics = computeAcquisitionDashboardMetrics({
    deals: [...deals, ...normalizedJvDeals],
    agents,
    buyers,
    offMarketProps,
    activityLogs: [...activityRows, ...createLogs, ...dealCreatedLogs, ...ownerInterestLogs, ...offMarketUpdateLogs],
    loiLogs,
    ownerTextLogs,
    pluginTasks,
    users: usersSummary,
    now,
    timeframes: {
      default: args.timeframe,
      dealsAdded: args.deals_added_timeframe,
      lois: args.lois_timeframe,
      agentTexts: args.agent_texts_timeframe,
      ownerTexts: args.owner_texts_timeframe,
      ownerConvos: args.owner_conversations_timeframe,
      offMarketOutreach: args.off_market_outreach_timeframe,
    },
    includeChart: args.include_chart,
    recentDealsLimit: args.recent_deals_limit,
    upcomingTasksLimit: args.upcoming_tasks_limit,
  });

  const recentDeals = metrics.recentDeals.map(d => ({
    ...project(d.pipelineType === 'dfd' ? 'JVDeals' : 'Deals', d),
    _revision: d.pluginRevision,
  }));

  const upcomingTasks = metrics.upcomingTasks.map(t => ({
    id: t.id,
    title: t.title,
    date: t.dateIso,
    type: t.type,
    ...(t.entityType ? { entityType: t.entityType } : {}),
    ...(t.entityId ? { entityId: t.entityId } : {}),
    ...(t.priority ? { priority: t.priority } : {}),
    ...(t.status ? { status: t.status } : {}),
    ...(t.acknowledgementStage ? { acknowledgementStage: t.acknowledgementStage } : {}),
    ...(t.executionStage !== undefined ? { executionStage: t.executionStage } : {}),
    ...(t.reviewStage !== undefined ? { reviewStage: t.reviewStage } : {}),
    ...(t.resolutionStage !== undefined ? { resolutionStage: t.resolutionStage } : {}),
  }));

  const recentActivity = activityRows
    .slice(0, args.activity_limit)
    .map(r => project('activity_logs', r));

  const dispositionMetrics = computeDispositionMetrics(buyers, now);
  const widgetsRegistry = buildWidgetDataRegistry({
    kpis: metrics.kpis,
    timeframeMetrics: metrics.timeframeMetrics,
    chartData: args.include_chart ? metrics.chartData : [],
    recentDeals,
    upcomingTasks,
    recentActivity,
    dispositionMetrics,
  });

  let customDashboards = [];
  const discoveredCustomWidgetTypes = new Set();
  try {
    const { data: cdRows, error: cdError } = await db
      .from('CustomDashboards')
      .select('*')
      .order('id', { ascending: true })
      .limit(200);
    if (!cdError && Array.isArray(cdRows)) {
      const dedupedRows = dedupeCustomDashboards(cdRows);
      customDashboards = dedupedRows.map(r => {
        const rawWidgets = parseJson(r.widgets, []);
        for (const w of Array.isArray(rawWidgets) ? rawWidgets : []) {
          const wt = w?.widgetType || w?.type;
          if (wt && !widgetsRegistry[wt]) discoveredCustomWidgetTypes.add(String(wt));
        }
        return {
          ...project('CustomDashboards', r),
          widgets: rawWidgets,
          resolvedWidgets: hydrateCustomDashboardWidgets(rawWidgets, widgetsRegistry),
        };
      });
    }
  } catch {
    // Gracefully skip if CustomDashboards is unavailable
  }

  for (const customType of discoveredCustomWidgetTypes) {
    widgetsRegistry[customType] = {
      type: customType,
      title: customType,
      category: 'Custom',
      groups: ['general'],
      description: 'Custom widget saved on a shared dashboard.',
      accentColor: '#3B82F6',
      defaultWidth: 360,
      defaultHeight: 240,
      minWidth: 200,
      minHeight: 120,
      data: null,
    };
  }

  const widgetCatalog = Object.values(widgetsRegistry).map(({ data: _data, ...meta }) => meta);

  return {
    kpis: metrics.kpis,
    timeframeMetrics: metrics.timeframeMetrics,
    ...(args.include_chart ? { chartData: metrics.chartData } : {}),
    recentDeals,
    upcomingTasks,
    recentActivity,
    dispositionMetrics,
    widgetCatalog,
    widgets: widgetsRegistry,
    customDashboards,
    usersSummary: {
      totalUsers: usersSummary.length,
      users: usersSummary,
    },
    offMarketTrackingSummary: metrics.offMarketTrackingSummary,
    reportingMetadata: metrics.reportingMetadata,
  };
}

export async function executeGetDashboard(db, input, org, options = {}) {
  return computeDashboardSnapshot(db, input, org, options);
}

export async function executeGetDashboardWidgets(db, input, org, options = {}) {
  const args = getDashboardWidgetsSchema.parse(input || {});
  const snapshot = await computeDashboardSnapshot(db, {
    timeframe: args.timeframe,
    ...(args.deals_added_timeframe !== undefined ? { deals_added_timeframe: args.deals_added_timeframe } : {}),
    ...(args.lois_timeframe !== undefined ? { lois_timeframe: args.lois_timeframe } : {}),
    ...(args.agent_texts_timeframe !== undefined ? { agent_texts_timeframe: args.agent_texts_timeframe } : {}),
    ...(args.owner_texts_timeframe !== undefined ? { owner_texts_timeframe: args.owner_texts_timeframe } : {}),
    ...(args.owner_conversations_timeframe !== undefined ? { owner_conversations_timeframe: args.owner_conversations_timeframe } : {}),
    ...(args.off_market_outreach_timeframe !== undefined ? { off_market_outreach_timeframe: args.off_market_outreach_timeframe } : {}),
    recent_deals_limit: args.recent_deals_limit,
    upcoming_tasks_limit: args.upcoming_tasks_limit,
    activity_limit: args.activity_limit,
    include_chart: args.include_chart,
  }, org, options);

  const requestedTypes = new Set([
    ...(args.widget_type ? [args.widget_type] : []),
    ...(Array.isArray(args.widget_types) ? args.widget_types : []),
  ]);

  let dashboards = snapshot.customDashboards;
  if (args.dashboard_id !== undefined) {
    dashboards = dashboards.filter(d => String(d.id) === String(args.dashboard_id));
    for (const d of dashboards) {
      for (const w of Array.isArray(d.widgets) ? d.widgets : []) {
        if (w?.widgetType) requestedTypes.add(w.widgetType);
      }
    }
  }

  const filteredWidgets = {};
  const filteredCatalog = [];
  for (const meta of snapshot.widgetCatalog) {
    if (args.group && !(meta.groups || []).includes(args.group)) continue;
    if (requestedTypes.size > 0 && !requestedTypes.has(meta.type)) continue;
    filteredCatalog.push(meta);
    filteredWidgets[meta.type] = snapshot.widgets[meta.type];
  }

  const includesDisposition =
    !args.group ||
    args.group === 'disposition' ||
    filteredCatalog.some(m => (m.groups || []).includes('disposition'));

  return {
    timeframe: snapshot.timeframeMetrics.timeframe,
    widgetCatalog: filteredCatalog,
    widgets: filteredWidgets,
    ...(includesDisposition ? { dispositionMetrics: snapshot.dispositionMetrics } : {}),
    ...(args.include_custom_dashboards ? { customDashboards: dashboards } : {}),
    offMarketTrackingSummary: snapshot.offMarketTrackingSummary,
    reportingMetadata: snapshot.reportingMetadata,
  };
}
