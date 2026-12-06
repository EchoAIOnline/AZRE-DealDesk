import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { project, scopeOrgQuery, fail } from './domain.mjs';
import { DASHBOARD_WIDGET_CATALOG, ZIP_AREA_LABELS, dedupeCustomDashboards } from '../../../shared/dashboardWidgetCatalog.mjs';

const POTENTIAL_STATUSES = new Set([
  'No Offer Made Yet',
  'Made Written Offer On Property',
  'Seller Counter-Offered',
  'Monitoring Pending Status Before Offer',
  'Requires A Buyers Agent',
  'Made Verbal Offer On Property',
  'Monitoring Pending Status After Offer',
  'Monitoring Offer After Seller Declined',
  'Research',
]);

const UNDER_CONTRACT_STATUSES = new Set([
  'Seller Accepted Offer',
  'Agent Sending Contract',
  'Deal Under Contract',
]);

const DECLINED_STATUSES = new Set([
  'Listing Removed - Now Off Market',
  'Offer Declined',
  'Offer Declined and Sold',
  'Sold To Another Investor',
  'Priced Too High To Buy',
  'No Longer Interested In Buying',
  'Declined',
  'Deal No Longer Available',
]);

const CLOSED_STATUSES = new Set(['Deal Successfully Closed']);

const ACTIVE_STATUSES = new Set([...POTENTIAL_STATUSES, ...UNDER_CONTRACT_STATUSES]);

const timeframeEnum = z.enum(['today', 'week', 'month', 'year']);

export const getDashboardSchema = z.object({
  timeframe: timeframeEnum.default('week'),
  deals_added_timeframe: timeframeEnum.optional(),
  lois_timeframe: timeframeEnum.optional(),
  agent_texts_timeframe: timeframeEnum.optional(),
  owner_texts_timeframe: timeframeEnum.optional(),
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
  recent_deals_limit: z.number().int().min(1).max(50).default(10),
  upcoming_tasks_limit: z.number().int().min(1).max(50).default(20),
  activity_limit: z.number().int().min(1).max(50).default(20),
  include_chart: z.boolean().default(true),
  include_custom_dashboards: z.boolean().default(true),
}).strict();

export const dashboardReadTools = [
  {
    name: 'get_dashboard',
    description: 'Read live AZRE DealDesk Dashboard KPIs (acquisition & disposition), 7-day trends, timeframe metrics, 14-day chart series, recent deals, upcoming follow-up tasks, recent activity feed, widget catalog, live widget datasets, and shared custom dashboards.',
    schema: getDashboardSchema,
    write: false,
  },
  {
    name: 'get_custom_dashboards',
    description: 'Read all customized dashboards shared across all DealDesk users, including layout widgets, widget metadata, and live resolved widget data.',
    schema: getCustomDashboardsSchema,
    write: false,
  },
  {
    name: 'get_dashboard_widgets',
    description: 'Read the full DealDesk widget catalog (general, acquisition, disposition, plus any custom dashboard widgets) and their live computed datasets, optionally filtered by group, widget_type, widget_types, or dashboard_id.',
    schema: getDashboardWidgetsSchema,
    write: false,
  },
  {
    name: 'get_activity_feed',
    description: 'Read the organization Activity Feed (activity_logs) ordered newest-first, with optional filters for action_type, entity_type, entity_id, user_id, sent_text_to_agent_only, and since timestamp.',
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

function startDateForTimeframe(timeframe, now = new Date()) {
  const startDate = new Date(now);
  if (timeframe === 'today') {
    startDate.setHours(0, 0, 0, 0);
  } else if (timeframe === 'week') {
    const day = startDate.getDay();
    const diff = startDate.getDate() - day + (day === 0 ? -6 : 1);
    startDate.setDate(diff);
    startDate.setHours(0, 0, 0, 0);
  } else if (timeframe === 'month') {
    startDate.setDate(1);
    startDate.setHours(0, 0, 0, 0);
  } else if (timeframe === 'year') {
    startDate.setMonth(0, 1);
    startDate.setHours(0, 0, 0, 0);
  }
  return startDate;
}

function parseJson(val, fallback) {
  if (val == null) return fallback;
  if (typeof val === 'string') {
    try { return JSON.parse(val); } catch { return fallback; }
  }
  return val;
}

async function fetchAllOrgRows(db, table, org, { excludeArchived = true, orderCol = 'id', ascending = true, maxRows = 10000, selectCols = '*' } = {}) {
  const pageSize = 1000;
  const rows = [];
  let offset = 0;

  while (rows.length < maxRows) {
    let q = scopeOrgQuery(db.from(table).select(selectCols), table, org);
    if (excludeArchived) q = q.is('pluginArchivedAt', null);
    const { data, error } = await q.order(orderCol, { ascending }).range(offset, offset + pageSize - 1);
    if (error) fail('DATABASE_ERROR', `Failed reading ${table} for dashboard.`);
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
    offset += batch.length;
  }

  return rows;
}

function formatDateOnly(date) {
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' });
}

function getBuyerStrategies(buyer) {
  const buyBox = parseJson(buyer?.buyBox, {});
  const raw = buyBox?.propertyTypes;
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? String(raw).split(',')
      : [];
  return list.map(t => String(t).trim().toLowerCase()).filter(Boolean);
}

const isNewBuildStrategy = s =>
  s === 'new build' || s === 'new construction' || s.includes('new build') || s.includes('new construction');
const isRenovationStrategy = s =>
  s === 'renovation' || s === 'reno' || s === 'fix & flip' || s === 'flip' || s.includes('renovat');
const isBuyAndHoldStrategy = s =>
  s === 'rental' ||
  s === 'buy & hold' ||
  s === 'buy and hold' ||
  s.includes('rental') ||
  s.includes('buy & hold') ||
  s.includes('buy and hold') ||
  s.includes('multi-family') ||
  s.includes('multifamily');

export function computeDispositionMetrics(buyers = [], now = new Date()) {
  const cutoffMs = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  const summarize = list => {
    const count = list.length;
    const recentCount = list.filter(b => {
      const dateStr = b.dateAdded || b.createdAt;
      if (!dateStr) return false;
      const ms = new Date(dateStr).getTime();
      return !Number.isNaN(ms) && ms >= cutoffMs;
    }).length;
    const previousCount = count - recentCount;
    const growthPct =
      previousCount > 0
        ? Math.round((recentCount / previousCount) * 100)
        : count > 0 && recentCount > 0
          ? 100
          : 0;
    return { count, growthPct };
  };

  const activeBuyers = buyers.filter(b => !String(b.status || '').toLowerCase().includes('deactivated'));
  const vettedBuyers = activeBuyers.filter(b => String(b.status || '').toLowerCase().includes('vetted'));
  const isNewBuildBuyer = b => getBuyerStrategies(b).some(isNewBuildStrategy);
  const isRenoBuyer = b => getBuyerStrategies(b).some(isRenovationStrategy);
  const newBuildBuyers = buyers.filter(isNewBuildBuyer);
  const renovationBuyers = buyers.filter(isRenoBuyer);
  const repeatBuyers = activeBuyers.filter(b => String(b.status || '').toLowerCase().includes('repeat'));

  const computeVettedByZip = strategy => {
    const counts = new Map();
    let matchingBuyerCount = 0;

    for (const buyer of vettedBuyers) {
      const strategies = getBuyerStrategies(buyer);
      const matchesStrategy =
        strategy === 'new-build' ? strategies.some(isNewBuildStrategy) : strategies.some(isRenovationStrategy);
      if (!matchesStrategy) continue;
      matchingBuyerCount += 1;

      const buyBox = parseJson(buyer?.buyBox, {});
      const rawLocations = String(buyBox?.locations || '').trim();
      if (!rawLocations) continue;

      const seenZipsForBuyer = new Set();
      rawLocations
        .split(',')
        .map(part => part.trim())
        .filter(Boolean)
        .forEach(token => {
          const zipMatch = token.match(/\b(\d{5})\b/);
          if (!zipMatch) return;
          const zip = zipMatch[1];
          if (seenZipsForBuyer.has(zip)) return;
          seenZipsForBuyer.add(zip);

          const inlineArea = token
            .replace(/zip(\s*code)?\s*:/i, '')
            .replace(zip, '')
            .replace(/^[\s\-–—:/()]+|[\s\-–—:/()]+$/g, '')
            .trim();
          const area = ZIP_AREA_LABELS[zip] || inlineArea || undefined;

          const existing = counts.get(zip);
          if (existing) {
            existing.count += 1;
            if (!existing.area && area) existing.area = area;
          } else {
            counts.set(zip, { count: 1, area });
          }
        });
    }

    const rows = Array.from(counts.entries())
      .map(([zip, info]) => ({ zip, ...(info.area ? { area: info.area } : {}), count: info.count }))
      .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.zip.localeCompare(b.zip)));
    const maxCount = rows.length > 0 ? rows[0].count : 0;
    return { rows, maxCount, matchingBuyerCount };
  };

  let newBuildCount = 0;
  let renovationCount = 0;
  let buyAndHoldCount = 0;
  let otherCount = 0;
  let newLeadCount = 0;
  let vettedCount = 0;
  let repeatCount = 0;
  let vipCount = 0;
  let deactivatedCount = 0;

  for (const buyer of buyers) {
    const strategies = getBuyerStrategies(buyer);
    if (strategies.some(isNewBuildStrategy)) newBuildCount += 1;
    else if (strategies.some(isRenovationStrategy)) renovationCount += 1;
    else if (strategies.some(isBuyAndHoldStrategy)) buyAndHoldCount += 1;
    else otherCount += 1;

    const statusLower = String(buyer.status || '').toLowerCase();
    if (statusLower.includes('deactivated')) deactivatedCount += 1;
    else if (statusLower.includes('vip')) vipCount += 1;
    else if (statusLower.includes('repeat')) repeatCount += 1;
    else if (statusLower.includes('vetted')) vettedCount += 1;
    else newLeadCount += 1;
  }

  const total = buyers.length;
  const pctFor = count => (total > 0 ? Math.round((count / total) * 100) : 0);

  return {
    allBuyers: summarize(buyers),
    vettedBuyers: summarize(vettedBuyers),
    vettedBuyersNewBuild: summarize(vettedBuyers.filter(isNewBuildBuyer)),
    vettedBuyersReno: summarize(vettedBuyers.filter(isRenoBuyer)),
    newBuildBuyers: summarize(newBuildBuyers),
    newBuildBuyersActive: summarize(activeBuyers.filter(isNewBuildBuyer)),
    renovationBuyers: summarize(renovationBuyers),
    renovationBuyersActive: summarize(activeBuyers.filter(isRenoBuyer)),
    repeatBuyers: summarize(repeatBuyers),
    vettedBuyersByZip: {
      newBuild: computeVettedByZip('new-build'),
      renovation: computeVettedByZip('renovation'),
    },
    donutBreakdowns: {
      total,
      strategySegments: [
        { id: 'new-build', label: 'New Build', count: newBuildCount, pct: pctFor(newBuildCount), color: '#3B82F6' },
        { id: 'renovation', label: 'Renovation', count: renovationCount, pct: pctFor(renovationCount), color: '#10B981' },
        { id: 'buy-and-hold', label: 'Buy & Hold', count: buyAndHoldCount, pct: pctFor(buyAndHoldCount), color: '#F59E0B' },
        { id: 'other', label: 'Other / Unknown', count: otherCount, pct: pctFor(otherCount), color: '#64748B' },
      ],
      classificationSegments: [
        { id: 'new-lead', label: 'New Lead', count: newLeadCount, pct: pctFor(newLeadCount), color: '#94A3B8' },
        { id: 'vetted-buyer', label: 'Vetted Buyer', count: vettedCount, pct: pctFor(vettedCount), color: '#3B82F6' },
        { id: 'repeat-buyer', label: 'Repeat Buyer', count: repeatCount, pct: pctFor(repeatCount), color: '#10B981' },
        { id: 'vip-buyer', label: 'VIP Buyer', count: vipCount, pct: pctFor(vipCount), color: '#A855F7' },
        { id: 'deactivated', label: 'Deactivated', count: deactivatedCount, pct: pctFor(deactivatedCount), color: '#EF4444' },
      ],
    },
  };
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
    ...(snapshot ? { widgetCatalog: snapshot.widgetCatalog, dispositionMetrics: snapshot.dispositionMetrics } : {}),
    next_offset: hasMore ? args.offset + args.limit : null,
  };
}

export async function executeGetActivityFeed(db, input, org) {
  const args = getActivityFeedSchema.parse(input || {});
  let q = db.from('activity_logs').select('*').eq('organization_id', org).is('pluginArchivedAt', null);

  if (args.sent_text_to_agent_only) {
    q = q.eq('action_type', 'UPDATE').eq('entity_type', 'AGENT');
  } else {
    if (args.action_type) q = q.eq('action_type', args.action_type);
    if (args.entity_type) q = q.eq('entity_type', args.entity_type);
  }
  if (args.entity_id) q = q.eq('entity_id', args.entity_id);
  if (args.user_id) q = q.eq('user_id', args.user_id);

  const needsPostFilter = args.sent_text_to_agent_only || Boolean(args.since);
  const sinceTime = args.since ? new Date(args.since).getTime() : null;
  if (args.since && !Number.isFinite(sinceTime)) {
    fail('INVALID_REQUEST', 'since must be a valid ISO date or timestamp.');
  }

  if (!needsPostFilter) {
    const { data, error } = await q.order('created_at', { ascending: false }).range(args.offset, args.offset + args.limit);
    if (error) fail('DATABASE_ERROR', 'Failed loading activity feed.');
    const rows = data || [];
    return {
      activities: rows.slice(0, args.limit).map(r => project('activity_logs', r)),
      next_offset: rows.length > args.limit ? args.offset + args.limit : null,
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
      if (sinceTime !== null && new Date(row.created_at).getTime() < sinceTime) continue;
      allMatching.push(row);
    }
    if (batch.length < batchSize || allMatching.length >= args.offset + args.limit + 1) break;
    offset += batch.length;
  }

  const page = allMatching.slice(args.offset, args.offset + args.limit);
  return {
    activities: page.map(r => project('activity_logs', r)),
    next_offset: allMatching.length > args.offset + args.limit ? args.offset + args.limit : null,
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

async function computeDashboardSnapshot(db, input, org) {
  const args = getDashboardSchema.parse(input || {});
  const now = new Date();

  const [deals, agents, buyers, offMarketProps, activityRows, pluginTasks, usersRows] = await Promise.all([
    fetchAllOrgRows(db, 'Deals', org),
    fetchAllOrgRows(db, 'Agents', org),
    fetchAllOrgRows(db, 'Buyers', org),
    fetchAllOrgRows(db, 'OffMarketProperties', org, { maxRows: 10000 }),
    fetchAllOrgRows(db, 'activity_logs', org, { orderCol: 'created_at', ascending: false, maxRows: 1000 }),
    fetchAllOrgRows(db, 'PluginTasks', org),
    fetchAllOrgRows(db, 'Users', org, { selectCols: 'id,name,position,loginStatus' }),
  ]);

  // Users summary (never expose password or signature)
  const usersSummary = usersRows.map(u => ({
    id: u.id,
    name: u.name,
    position: u.position || null,
    loginStatus: u.loginStatus || null,
  }));

  // 1. KPIs + 7-day trends (matching Dashboard.tsx)
  const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const twoWeeksAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
  const getDealsInPeriod = (start, end) =>
    deals.filter(d => {
      const date = new Date(d.createdAt || now);
      return date >= start && date < end;
    });
  const currentPeriodDeals = getDealsInPeriod(oneWeekAgo, now);
  const previousPeriodDeals = getDealsInPeriod(twoWeeksAgo, oneWeekAgo);

  const totalDeals = deals.filter(d => ACTIVE_STATUSES.has(d.offerDecision)).length;
  const totalTrend =
    currentPeriodDeals.filter(d => ACTIVE_STATUSES.has(d.offerDecision)).length -
    previousPeriodDeals.filter(d => ACTIVE_STATUSES.has(d.offerDecision)).length;

  const underContract = deals.filter(d => UNDER_CONTRACT_STATUSES.has(d.offerDecision)).length;
  const ucTrend =
    currentPeriodDeals.filter(d => UNDER_CONTRACT_STATUSES.has(d.offerDecision)).length -
    previousPeriodDeals.filter(d => UNDER_CONTRACT_STATUSES.has(d.offerDecision)).length;

  const closedDeals = deals.filter(d => CLOSED_STATUSES.has(d.offerDecision)).length;
  const closedTrend =
    currentPeriodDeals.filter(d => CLOSED_STATUSES.has(d.offerDecision)).length -
    previousPeriodDeals.filter(d => CLOSED_STATUSES.has(d.offerDecision)).length;

  const sumRevenue = list =>
    list
      .filter(d => ACTIVE_STATUSES.has(d.offerDecision))
      .reduce((sum, d) => sum + (Number(d.desiredWholesaleProfit) || 0), 0);

  const potentialRevenue = sumRevenue(deals);
  const revenueTrend = sumRevenue(currentPeriodDeals) - sumRevenue(previousPeriodDeals);

  // 2. Timeframe Metrics
  const dealsTf = args.deals_added_timeframe || args.timeframe;
  const loisTf = args.lois_timeframe || args.timeframe;
  const agentTextsTf = args.agent_texts_timeframe || args.timeframe;
  const ownerTextsTf = args.owner_texts_timeframe || args.timeframe;

  const dealsStart = startDateForTimeframe(dealsTf, now);
  const dealsAddedCount = deals.filter(d => new Date(d.createdAt || now) >= dealsStart).length;
  const listingsRemovedCount = deals.filter(
    d => d.offerDecision === 'Listing Removed - Now Off Market' && new Date(d.createdAt || now) >= dealsStart,
  ).length;
  const offersDeclinedCount = deals.filter(
    d => (d.offerDecision === 'Offer Declined' || d.offerDecision === 'Offer Declined and Sold') && new Date(d.createdAt || now) >= dealsStart,
  ).length;
  const dealCanceledCount = deals.filter(
    d => (d.offerDecision === 'Deal Canceled' || d.offerDecision === 'Canceled') && new Date(d.createdAt || now) >= dealsStart,
  ).length;

  const loisStart = startDateForTimeframe(loisTf, now);
  const loiSentByUser = Object.fromEntries(usersSummary.map(u => [u.name, 0]));
  let totalLoisSent = 0;

  for (const d of deals) {
    const hasLoi = d.loiSent || d.offerDecision === 'Made Written Offer On Property';
    if (!hasLoi) continue;
    let dateToUseStr = d.loiSentDate || d.createdAt;
    let sentBy = d.loiSentBy || d.acquisitionManager || 'Unknown User';
    const tracking = parseJson(d.offerDecisionTracking, []);
    if (Array.isArray(tracking) && tracking.length > 0) {
      const match = tracking.find(t => t.status === 'Made Written Offer On Property');
      if (match) {
        dateToUseStr = match.date || dateToUseStr;
        sentBy = match.user || sentBy;
      }
    }
    const dateToUse = dateToUseStr ? new Date(dateToUseStr) : now;
    if (dateToUse >= loisStart) {
      const dispo = parseJson(d.dispo, {});
      const weight = Math.max(1, Array.isArray(dispo?.loiSentAgents) ? dispo.loiSentAgents.length : 1);
      totalLoisSent += weight;
      loiSentByUser[sentBy] = (loiSentByUser[sentBy] || 0) + weight;
    }
  }

  const agentTextsStart = startDateForTimeframe(agentTextsTf, now);
  const agentTextsSentByUser = Object.fromEntries(usersSummary.map(u => [u.name, 0]));
  let totalAgentTextsSent = 0;
  let agentConversationsCount = 0;

  for (const a of agents) {
    const relDates = parseJson(a.agentRelationshipDates, {});
    const textDateStr = relDates?.sentTextToAgent || a.sentTextToAgentDate;
    if (textDateStr && new Date(textDateStr) >= agentTextsStart) {
      totalAgentTextsSent += 1;
      const sentBy = a.acquisitionManager || 'Unknown User';
      agentTextsSentByUser[sentBy] = (agentTextsSentByUser[sentBy] || 0) + 1;
    }
    const spokeDateStr = relDates?.spokeWithAgent || a.spokeWithAgentDate;
    if (spokeDateStr && new Date(spokeDateStr) >= agentTextsStart) {
      agentConversationsCount += 1;
    }
  }

  const ownerTextsStart = startDateForTimeframe(ownerTextsTf, now);
  const ownerTextsSentByUser = Object.fromEntries(usersSummary.map(u => [u.name, 0]));
  const propMap = new Map(offMarketProps.map(p => [String(p.id), p]));
  let totalOwnerTextsSent = 0;
  let ownerConversationsCount = 0;

  const latestActiveTimestamp = pairs => {
    let latestStr = null;
    let latestMs = -Infinity;
    for (const [flag, ts] of pairs) {
      if (flag === true && ts) {
        const ms = new Date(ts).getTime();
        if (!Number.isNaN(ms) && ms > latestMs) {
          latestMs = ms;
          latestStr = ts;
        }
      }
    }
    return latestStr;
  };
  const ownerTextTimestamp = p =>
    latestActiveTimestamp([
      [p['Text Message 1 Sent'], p['TMS 1 Date and Time']],
      [p['Text Message 2 Sent'], p['TMS 2 Date and Time']],
      [p['Text Message 3 Sent'], p['TMS 3 Date and Time']],
    ]);
  const ownerCalledTimestamp = p =>
    latestActiveTimestamp([
      [p['Called Owner Try 1'], p['Called Try 1 Date and Time']],
      [p['Called Owner Try 2'], p['Called Try 2 Date and Time']],
      [p['Called Owner Try 3'], p['Called Try 3 Date and Time']],
    ]);

  const hasAnyTextSent = p =>
    p['Text Message 1 Sent'] === true || p['Text Message 2 Sent'] === true || p['Text Message 3 Sent'] === true;

  for (const p of offMarketProps) {
    const textDate = ownerTextTimestamp(p);
    if (textDate && new Date(textDate) >= ownerTextsStart) {
      totalOwnerTextsSent += 1;
    }
    const callDate = ownerCalledTimestamp(p);
    if (callDate && new Date(callDate) >= ownerTextsStart) {
      ownerConversationsCount += 1;
    }
  }

  const seenPropertyIds = new Set();
  for (const log of activityRows) {
    if (log.action_type !== 'OWNER_TEXT_SENT') continue;
    const entityId = String(log.entity_id || '');
    const matchedProp = entityId ? propMap.get(entityId) : undefined;
    if (entityId) {
      if (seenPropertyIds.has(entityId)) continue;
      if (matchedProp && !hasAnyTextSent(matchedProp)) continue;
      seenPropertyIds.add(entityId);
    }
    const meta = parseJson(log.metadata, {});
    const dateStr = (matchedProp ? ownerTextTimestamp(matchedProp) : null) || meta?.tmsDateTime || log.created_at;
    if (!dateStr) continue;
    if (new Date(dateStr) >= ownerTextsStart) {
      const sentBy = log.user_name || 'Unknown User';
      ownerTextsSentByUser[sentBy] = (ownerTextsSentByUser[sentBy] || 0) + 1;
    }
  }

  // 3. Chart Data (14 days)
  const chartData = [];
  if (args.include_chart) {
    for (let i = 13; i >= 0; i--) {
      const date = new Date(now);
      date.setDate(now.getDate() - i);
      date.setHours(0, 0, 0, 0);
      const nextDate = new Date(date);
      nextDate.setDate(date.getDate() + 1);
      const dealsInDay = deals.filter(d => {
        const dDate = new Date(d.createdAt || now);
        return dDate >= date && dDate < nextDate;
      });
      chartData.push({
        name: formatDateOnly(date),
        Potential: dealsInDay.filter(d => POTENTIAL_STATUSES.has(d.offerDecision)).length,
        UnderContract: dealsInDay.filter(d => UNDER_CONTRACT_STATUSES.has(d.offerDecision)).length,
        Closed: dealsInDay.filter(d => CLOSED_STATUSES.has(d.offerDecision)).length,
        Declined: dealsInDay.filter(d => DECLINED_STATUSES.has(d.offerDecision)).length,
      });
    }
  }

  // 4. Recent Deals
  const recentDeals = [...deals]
    .filter(d => !d.pipelineType || ['mls', 'off-market', 'dfd', 'azre-queue'].includes(d.pipelineType))
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
    .slice(0, args.recent_deals_limit)
    .map(d => ({ ...project('Deals', d), _revision: d.pluginRevision }));

  // 5. Upcoming Tasks (Agent follow-ups + Buyer follow-ups + open PluginTasks)
  const todayMidnight = new Date(now);
  todayMidnight.setHours(0, 0, 0, 0);
  const upcomingTasks = [];

  for (const agent of agents) {
    if (!agent.nextFollowUpDate) continue;
    const d = new Date(agent.nextFollowUpDate);
    if (Number.isFinite(d.getTime()) && d >= todayMidnight) {
      upcomingTasks.push({
        id: agent.id,
        title: `Follow up with ${agent.name}`,
        date: d.toISOString(),
        type: 'agent',
      });
    }
  }
  for (const buyer of buyers) {
    if (!buyer.nextFollowUpDate) continue;
    const d = new Date(buyer.nextFollowUpDate);
    if (Number.isFinite(d.getTime()) && d >= todayMidnight) {
      upcomingTasks.push({
        id: buyer.id,
        title: `Follow up with buyer ${buyer.name}`,
        date: d.toISOString(),
        type: 'buyer',
      });
    }
  }
  for (const task of pluginTasks) {
    if (task.status !== 'Open' || !task.dueDate) continue;
    const d = new Date(task.dueDate);
    if (Number.isFinite(d.getTime()) && d >= todayMidnight) {
      upcomingTasks.push({
        id: task.id,
        title: task.title,
        date: d.toISOString(),
        type: 'task',
        entityType: task.entityType,
        entityId: task.entityId,
        priority: task.priority || 'Normal',
      });
    }
  }
  upcomingTasks.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  // 6. Recent Activity
  const recentActivity = activityRows
    .slice(0, args.activity_limit)
    .map(r => project('activity_logs', r));

  // 7. Disposition Widgets & Full Widget Catalog
  const dispositionMetrics = computeDispositionMetrics(buyers, now);
  const kpis = {
    totalDeals,
    totalTrend,
    underContract,
    ucTrend,
    closedDeals,
    closedTrend,
    potentialRevenue,
    revenueTrend,
  };
  const timeframeMetrics = {
    timeframe: args.timeframe,
    dealsAddedCount,
    listingsRemovedCount,
    offersDeclinedCount,
    dealCanceledCount,
    totalLoisSent,
    loiSentByUser,
    totalAgentTextsSent,
    agentTextsSentByUser,
    agentConversationsCount,
    totalOwnerTextsSent,
    ownerTextsSentByUser,
    ownerConversationsCount,
  };
  const slicedUpcomingTasks = upcomingTasks.slice(0, args.upcoming_tasks_limit);
  const widgetsRegistry = buildWidgetDataRegistry({
    kpis,
    timeframeMetrics,
    chartData: args.include_chart ? chartData : [],
    recentDeals,
    upcomingTasks: slicedUpcomingTasks,
    recentActivity,
    dispositionMetrics,
  });

  // 8. Shared Customized Dashboards (visible to all users)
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
    kpis,
    timeframeMetrics,
    ...(args.include_chart ? { chartData } : {}),
    recentDeals,
    upcomingTasks: slicedUpcomingTasks,
    recentActivity,
    dispositionMetrics,
    widgetCatalog,
    widgets: widgetsRegistry,
    customDashboards,
    usersSummary: {
      totalUsers: usersSummary.length,
      users: usersSummary,
    },
  };
}

export async function executeGetDashboard(db, input, org) {
  return computeDashboardSnapshot(db, input, org);
}

export async function executeGetDashboardWidgets(db, input, org) {
  const args = getDashboardWidgetsSchema.parse(input || {});
  const snapshot = await computeDashboardSnapshot(db, {
    timeframe: args.timeframe,
    ...(args.deals_added_timeframe !== undefined ? { deals_added_timeframe: args.deals_added_timeframe } : {}),
    ...(args.lois_timeframe !== undefined ? { lois_timeframe: args.lois_timeframe } : {}),
    ...(args.agent_texts_timeframe !== undefined ? { agent_texts_timeframe: args.agent_texts_timeframe } : {}),
    ...(args.owner_texts_timeframe !== undefined ? { owner_texts_timeframe: args.owner_texts_timeframe } : {}),
    recent_deals_limit: args.recent_deals_limit,
    upcoming_tasks_limit: args.upcoming_tasks_limit,
    activity_limit: args.activity_limit,
    include_chart: args.include_chart,
  }, org);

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
  };
}
