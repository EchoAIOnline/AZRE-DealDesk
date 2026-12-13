import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { database, attachTestAuthAdmin } from './database.mjs';
import { mutate } from '../src/operational.mjs';
import { createHostedServer, ORGANIZATION, RESOURCE } from '../backend/hosted.mjs';
import { executeGetDashboard, executeGetDashboardWidgets, executeGetCustomDashboards, executeGetActivityFeed } from '../src/dashboard.mjs';
import {
  REPORTING_TIMEZONE,
  getEasternDateParts,
  easternWallClockToUtcDate,
  getEasternTimeframeRange,
  getEasternLastNDaysBuckets,
  computeAcquisitionDashboardMetrics,
} from '../../../shared/dashboardMetrics.mjs';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';

let pg, db;
const identity = { sub: randomUUID(), client_id: randomUUID(), session_id: randomUUID() };

before(async () => {
  ({ pg, db } = await database());
  attachTestAuthAdmin(db);
  await pg.exec('CREATE ROLE supabase_auth_admin;');
  for (const f of [
    '002-oauth.sql',
    '003-operational.sql',
    '007-hosted-expansion.sql',
    '008-full-user-capabilities.sql',
    '009-users-activity-dashboard.sql',
    '012-offmarket-text-call-tries.sql',
    '013-offmarket-valuation-comparables.sql',
    '016-project-tracker-and-widgets.sql',
    '017-offmarket-owner-interested.sql',
    '018-repair-created-at-and-reporting-timestamps.sql',
  ]) {
    await pg.exec(await readFile(new URL(`../backend/${f}`, import.meta.url), 'utf8'));
  }
  await pg.exec(`
    CREATE TABLE IF NOT EXISTS public."CustomDashboards" (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL,
      user_id UUID,
      user_name TEXT,
      organization_id TEXT DEFAULT 'org_azre_00001',
      widgets JSONB NOT NULL DEFAULT '[]'::jsonb,
      is_default BOOLEAN DEFAULT false,
      "createdAt" TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
      "updatedAt" TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);
  await pg.query(
    'INSERT INTO "PluginOAuthGrants" (client_id,user_id,organization_id,resource,operational_writes) VALUES ($1,$2,$3,$4,true)',
    [identity.client_id, identity.sub, ORGANIZATION, RESOURCE],
  );
  await pg.query(
    'INSERT INTO "Users" (id,name,email,position,organization_id) VALUES ($1,$2,$3,$4,$5)',
    [identity.sub, 'Ashar Zakar', 'ashar@azre.test', 'Managing Partner', ORGANIZATION],
  );
});

after(async () => {
  await pg.close();
});

const run = (name, args) => mutate(db, name, args, identity);

test('Scenario 1-3 & 10: Historical repair migration (018) preserves data, recovers audit/log timestamps, leaves unrecoverable NULL, enforces immutable createdAt on edit/move', async () => {
  const historicalOctTs = '2026-10-15T15:30:00.000Z'; // Oct 15, 2026 EDT
  const historicalNovTs = '2026-11-12T16:00:00.000Z'; // Nov 12, 2026 EST
  const historicalTrackingTs = '2026-11-20T18:00:00.000Z';

  const auditRecoverDealId = randomUUID();
  const logRecoverDealId = randomUUID();
  const trackingRecoverDealId = randomUUID();
  const unrecoverableDealId = randomUUID();

  // Disable guard triggers temporarily to simulate pre-018 legacy rows with NULL createdAt
  await pg.exec('ALTER TABLE public."Deals" DISABLE TRIGGER dealdesk_deals_created_at_guard;');
  await pg.query(
    `INSERT INTO public."Deals" (id, address, "offerDecision", "pipelineType", "queueStatus", "createdAt", "offerDecisionTracking", organization_id)
     VALUES
       ($1, '101 Audit Recovered Way', 'No Offer Made Yet', 'mls', 'In Pipeline', NULL, '[]'::jsonb, $5),
       ($2, '102 Log Recovered St', 'Deal Under Contract', 'mls', 'In Pipeline', NULL, $6::jsonb, $5),
       ($3, '103 Tracking Recovered Ct', 'Deal Canceled', 'mls', 'In Pipeline', NULL, $7::jsonb, $5),
       ($4, '104 Unrecoverable Legacy Ave', 'No Offer Made Yet', 'mls', 'In Pipeline', NULL, '[]'::jsonb, $5)`,
    [
      auditRecoverDealId,
      logRecoverDealId,
      trackingRecoverDealId,
      unrecoverableDealId,
      ORGANIZATION,
      JSON.stringify([{ status: 'Seller Accepted Offer', date: '2026-11-15T14:00:00.000Z', user: 'Ashar Zakar' }]),
      JSON.stringify([
        { status: 'No Offer Made Yet', date: historicalTrackingTs, user: 'Initial' },
        { status: 'Deal Canceled', date: '2026-12-02T15:00:00.000Z', user: 'Ashar Zakar' },
      ]),
    ],
  );
  await pg.exec('ALTER TABLE public."Deals" ENABLE TRIGGER dealdesk_deals_created_at_guard;');

  // Authoritative creation evidence
  await pg.query(
    `INSERT INTO public."PluginMutationAudit" (organization_id, user_id, client_id, session_id, tool, entity_type, entity_id, changed_fields, previous_values, new_values, resulting_revision, supplied_fields, created_at)
     VALUES ($1, $2, $3, $4, 'create_deal', 'Deals', $5, ARRAY['address'], '{}'::jsonb, '{"address":"101 Audit Recovered Way"}'::jsonb, 0, '{"address":"101 Audit Recovered Way"}'::jsonb, $6)`,
    [ORGANIZATION, identity.sub, identity.client_id, identity.session_id, auditRecoverDealId, historicalOctTs],
  );
  await pg.query(
    `INSERT INTO public.activity_logs (id, organization_id, user_id, user_name, action_type, entity_type, entity_id, description, created_at)
     VALUES ($1, $2, $3, 'Ashar Zakar', 'CREATE', 'DEAL', $4, 'Added property: 102 Log Recovered St', $5)`,
    [randomUUID(), ORGANIZATION, identity.sub, logRecoverDealId, historicalNovTs],
  );

  // Re-run migration 018 idempotently
  await pg.exec(await readFile(new URL('../backend/018-repair-created-at-and-reporting-timestamps.sql', import.meta.url), 'utf8'));

  const recoveredRows = (await pg.query(
    `SELECT id::text, "createdAt", "underContractDate"::text AS "underContractDate", "declinedDate"::text AS "declinedDate" FROM public."Deals" WHERE id IN ($1,$2,$3,$4)`,
    [auditRecoverDealId, logRecoverDealId, trackingRecoverDealId, unrecoverableDealId],
  )).rows;
  const byId = Object.fromEntries(recoveredRows.map(r => [r.id, r]));

  assert.equal(new Date(byId[auditRecoverDealId].createdAt).toISOString(), historicalOctTs);
  assert.equal(new Date(byId[logRecoverDealId].createdAt).toISOString(), historicalNovTs);
  assert.equal(String(byId[logRecoverDealId].underContractDate).slice(0, 10), '2026-11-15');
  assert.equal(new Date(byId[trackingRecoverDealId].createdAt).toISOString(), historicalTrackingTs);
  assert.equal(String(byId[trackingRecoverDealId].declinedDate).slice(0, 10), '2026-12-02');
  // Unrecoverable deal MUST stay NULL (never substituted with now())
  assert.equal(byId[unrecoverableDealId].createdAt, null);

  // Evaluate at Dec 8, 2026 1:12 PM EST (18:12:24Z)
  const auditNow = new Date('2026-12-08T18:12:24.000Z');
  const beforeSnap = await executeGetDashboard(db, { timeframe: 'today' }, ORGANIZATION, { now: auditNow });
  assert.equal(beforeSnap.timeframeMetrics.dealsAddedCount, 0);
  assert.equal(beforeSnap.reportingMetadata.dataQuality.missingCreatedAtCount, 1);
  assert.deepEqual(beforeSnap.reportingMetadata.dataQuality.unrecoverableDealIds, [unrecoverableDealId]);
  assert.ok(beforeSnap.reportingMetadata.dataQuality.warnings[0].includes('excluded'));

  // Scenario 1: Creating 1 new deal increases today's Deals Added by 1
  const createReqId = randomUUID();
  const created = (await run('create_deal', {
    request_id: createReqId,
    fields: { address: '200 Fresh Deal St, Atlanta, GA 30306', queueStatus: 'In Queue', listPrice: 350000, desiredWholesaleProfit: 25000 },
  })).record;
  assert.ok(created.createdAt);

  // Scenario 4: Retrying the exact same create_deal request_id does not duplicate or inflate counts
  const replayed = await run('create_deal', {
    request_id: createReqId,
    fields: { address: '200 Fresh Deal St, Atlanta, GA 30306', queueStatus: 'In Queue', listPrice: 350000, desiredWholesaleProfit: 25000 },
  });
  assert.equal(replayed.replayed, true);

  // Scenario 2: Editing an existing historical deal does NOT change createdAt and does NOT increase today's Deals Added
  const recLogDealBefore = (await db.from('Deals').select('*').eq('id', auditRecoverDealId)).data[0];
  await run('update_deal', {
    deal_id: auditRecoverDealId,
    expected_revision: recLogDealBefore.pluginRevision,
    fields: { offerPrice: 280000 },
  });
  const recLogDealAfter = (await db.from('Deals').select('*').eq('id', auditRecoverDealId)).data[0];
  assert.equal(new Date(recLogDealAfter.createdAt).toISOString(), historicalOctTs);

  // Also test trigger directly on raw SQL UPDATE trying to change createdAt
  await pg.query('UPDATE public."Deals" SET "createdAt" = now() WHERE id = $1', [auditRecoverDealId]);
  const triggerCheck = (await pg.query('SELECT "createdAt", "pluginRevision" FROM public."Deals" WHERE id = $1', [auditRecoverDealId])).rows[0];
  assert.equal(new Date(triggerCheck.createdAt).toISOString(), historicalOctTs);

  // Scenario 3: Moving a deal between queues and pipelines (Deals <-> JVDeals) preserves createdAt & does not count as new deal
  const movedToMls = (await run('move_deal', {
    deal_id: auditRecoverDealId,
    expected_revision: Number(triggerCheck.pluginRevision),
    target_pipeline: 'off-market',
  })).record;
  assert.equal(movedToMls.pipelineType, 'off-market');
  assert.equal(new Date(movedToMls.createdAt).toISOString(), historicalOctTs);

  const movedToJv = (await run('move_deal', {
    deal_id: auditRecoverDealId,
    expected_revision: movedToMls._revision,
    target_pipeline: 'dfd',
  })).record;
  assert.equal(movedToJv.pipelineType, 'dfd');
  assert.equal(new Date(movedToJv.createdAt).toISOString(), historicalOctTs);

  // Move back to MLS Deals
  const movedBack = (await run('move_deal', {
    deal_id: auditRecoverDealId,
    expected_revision: movedToJv._revision,
    target_pipeline: 'mls',
  })).record;
  assert.equal(movedBack.pipelineType, 'mls');
  assert.equal(new Date(movedBack.createdAt).toISOString(), historicalOctTs);

  // Check dashboard after create + edit + move: only the newly created deal (now) falls in Dec 8?
  // Wait: newly created deal has real wall-clock createdAt (~now in 2026), so evaluate at real now:
  const liveSnap = await executeGetDashboard(db, { timeframe: 'today' }, ORGANIZATION);
  assert.equal(liveSnap.timeframeMetrics.dealsAddedCount, 1);
  // Historical deals were NOT moved into today
  const weekStartBeforeNew = getEasternTimeframeRange('week', auditNow);
  assert.equal(
    new Date(movedBack.createdAt).getTime() >= weekStartBeforeNew.start.getTime(),
    false,
  );
});

test('Scenario 1b: get_activity_feed matches DEAL_CREATED alias for CREATE+DEAL logs and handles Eastern Time since filters', async () => {
  const createdId = randomUUID();
  await pg.query(
    `INSERT INTO public.activity_logs (id, organization_id, user_id, user_name, action_type, entity_type, entity_id, entity_display, description, created_at)
     VALUES
       ($1, $2, $3, 'Ashar Zakar', 'CREATE', 'DEAL', $4, '300 Midnight ET Ave', 'Added property: 300 Midnight ET Ave', '2026-12-08T05:00:00.000Z'),
       ($5, $2, $3, 'Ashar Zakar', 'CREATE', 'DEAL', $6, '299 Late Night Prev Day Ave', 'Added property: 299 Late Night Prev Day Ave', '2026-12-08T04:59:59.999Z')`,
    [randomUUID(), ORGANIZATION, identity.sub, createdId, randomUUID(), randomUUID()],
  );

  const feedDec8Et = await executeGetActivityFeed(
    db,
    { action_type: 'DEAL_CREATED', since: '2026-12-08', limit: 20 },
    ORGANIZATION,
  );
  assert.equal(feedDec8Et.activities.length, 1);
  assert.equal(feedDec8Et.activities[0].entity_id, createdId);
  assert.equal(feedDec8Et.reportingMetadata.timezone, REPORTING_TIMEZONE);
  assert.equal(feedDec8Et.reportingMetadata.since, '2026-12-08T05:00:00.000Z');
});

test('Scenario 4-8: Calendar boundaries (today/week/month/year), DST, midnight ET, 14-day chart ending on Dec 8, and individual vs unique comm metrics', async () => {
  // Dec 8, 2026 at 1:12:24 PM EST (= 18:12:24Z)
  const dec8NoonEst = new Date('2026-12-08T18:12:24.000Z');
  // Late evening Dec 8, 2026 at 10:00 PM EST (= Dec 9 03:00:00Z in UTC!)
  const dec8LateNightEst = new Date('2026-12-09T03:00:00.000Z');

  // Verify calendar ranges in EST
  const todayRange = getEasternTimeframeRange('today', dec8NoonEst);
  const weekRange = getEasternTimeframeRange('week', dec8NoonEst); // Dec 8, 2026 is Tuesday -> Monday is Dec 7!
  const monthRange = getEasternTimeframeRange('month', dec8NoonEst);
  const yearRange = getEasternTimeframeRange('year', dec8NoonEst);

  assert.equal(todayRange.startIso, '2026-12-08T05:00:00.000Z');
  assert.equal(weekRange.startIso, '2026-12-07T05:00:00.000Z');
  assert.equal(monthRange.startIso, '2026-12-01T05:00:00.000Z');
  assert.equal(yearRange.startIso, '2026-01-01T05:00:00.000Z');

  // Scenario 7: DST spring forward (2026-03-08) and fall back (2026-11-01)
  const springDay = getEasternTimeframeRange('today', new Date('2026-03-08T18:00:00.000Z'));
  const postSpringDay = getEasternTimeframeRange('today', new Date('2026-03-09T18:00:00.000Z'));
  assert.equal(springDay.startIso, '2026-03-08T05:00:00.000Z'); // EST before 2 AM
  assert.equal(postSpringDay.startIso, '2026-03-09T04:00:00.000Z'); // EDT after spring forward
  assert.equal(postSpringDay.start.getTime() - springDay.start.getTime(), 23 * 60 * 60 * 1000);

  const fallDay = getEasternTimeframeRange('today', new Date('2026-11-01T18:00:00.000Z'));
  const postFallDay = getEasternTimeframeRange('today', new Date('2026-11-02T18:00:00.000Z'));
  assert.equal(fallDay.startIso, '2026-11-01T04:00:00.000Z'); // EDT before 2 AM
  assert.equal(postFallDay.startIso, '2026-11-02T05:00:00.000Z'); // EST after fall back
  assert.equal(postFallDay.start.getTime() - fallDay.start.getTime(), 25 * 60 * 60 * 1000);

  // Scenario 8: 14-day buckets must end on "Dec 8" even when UTC has already crossed into Dec 9
  const bucketsAtNoon = getEasternLastNDaysBuckets(14, dec8NoonEst);
  const bucketsAtLateNight = getEasternLastNDaysBuckets(14, dec8LateNightEst);
  assert.equal(bucketsAtNoon.length, 14);
  assert.equal(bucketsAtNoon[0].label, 'Nov 25');
  assert.equal(bucketsAtNoon[13].label, 'Dec 8');
  assert.equal(bucketsAtLateNight[13].label, 'Dec 8');

  // Synthetic dataset testing Scenarios 4, 5, 6, 7, 8, 10 cleanly
  const syntheticDeals = [
    // Right at midnight ET on Dec 8 (inclusive start)
    { id: 'd-dec8-start', address: 'Dec 8 Start', createdAt: '2026-12-08T05:00:00.000Z', offerDecision: 'No Offer Made Yet', desiredWholesaleProfit: 20000 },
    // 1ms before Dec 8 midnight ET (Dec 7 23:59:59.999 EST -> Monday in this week, NOT today)
    { id: 'd-dec7-end', address: 'Dec 7 End', createdAt: '2026-12-08T04:59:59.999Z', offerDecision: 'No Offer Made Yet', desiredWholesaleProfit: 15000 },
    // Sunday Dec 6 23:59:59 EST (previous week, NOT this week, YES this month)
    { id: 'd-dec6', address: 'Dec 6 Prev Week', createdAt: '2026-12-07T04:59:59.999Z', offerDecision: 'Offer Declined', offerDecisionTracking: [{ status: 'No Offer Made Yet', date: '2026-12-01T15:00:00.000Z', user: 'Initial' }, { status: 'Offer Declined', date: '2026-12-08T14:00:00.000Z', user: 'Ashar Zakar' }] },
    // Nov 2026 deal that canceled TODAY (Dec 8) -> Deals Added this year only, Deal Canceled today!
    { id: 'd-nov-canceled-today', address: 'Nov Canceled Today', createdAt: '2026-11-10T15:00:00.000Z', offerDecision: 'Deal Canceled', offerDecisionTracking: [{ status: 'No Offer Made Yet', date: '2026-11-10T15:00:00.000Z', user: 'Initial' }, { status: 'Deal Canceled', date: '2026-12-08T16:00:00.000Z', user: 'Ashar Zakar' }] },
    // Missing timestamp deal -> excluded from date filters, NOT counted in today
    { id: 'd-null', address: 'Missing TS', createdAt: null, offerDecision: 'No Offer Made Yet', desiredWholesaleProfit: 50000 },
    // Future createdAt after now -> excluded from [start, now)
    { id: 'd-future', address: 'Future Deal', createdAt: '2026-12-08T19:00:00.000Z', offerDecision: 'No Offer Made Yet' },
  ];

  // Duplicate ID row to test dedupe + Off-Market individual SMS tries vs unique properties
  syntheticDeals.push({ ...syntheticDeals[0] });

  const offMarketProps = [
    {
      id: 901,
      'Text Message 1 Sent': true,
      'TMS 1 Date and Time': '2026-12-08T13:00:00.000Z', // Dec 8
      'Text Message 2 Sent': true,
      'TMS 2 Date and Time': '2026-12-08T16:00:00.000Z', // Dec 8
      'Text Message 3 Sent': false,
      'Called Owner Try 1': true,
      'Called Try 1 Date and Time': '2026-12-08T17:00:00.000Z',
    },
  ];
  const ownerTextLogs = [
    { id: 'ot-1', action_type: 'OWNER_TEXT_SENT', entity_type: 'OFF_MARKET_PROPERTY', entity_id: '901', user_name: 'Ashar Zakar', created_at: '2026-12-08T13:00:05.000Z', metadata: { textTry: 1 } },
    { id: 'ot-2', action_type: 'OWNER_TEXT_SENT', entity_type: 'OFF_MARKET_PROPERTY', entity_id: '901', user_name: 'Ashar Zakar', created_at: '2026-12-08T16:00:05.000Z', metadata: { textTry: 2 } },
    // Retried duplicate log for try 2
    { id: 'ot-2-retry', action_type: 'OWNER_TEXT_SENT', entity_type: 'OFF_MARKET_PROPERTY', entity_id: '901', user_name: 'Ashar Zakar', created_at: '2026-12-08T16:00:10.000Z', metadata: { textTry: 2 } },
  ];
  const agents = [
    { id: 'ag-1', name: 'Agent Same Day', nextFollowUpDate: '2026-12-08' },
    { id: 'ag-past', name: 'Agent Past Due', nextFollowUpDate: '2026-12-07' },
  ];

  const todayMetrics = computeAcquisitionDashboardMetrics({
    deals: syntheticDeals,
    agents,
    offMarketProps,
    ownerTextLogs,
    users: [{ id: 'u1', name: 'Ashar Zakar' }],
    now: dec8NoonEst,
    timeframes: { default: 'today' },
  });

  // Today: only d-dec8-start
  assert.equal(todayMetrics.timeframeMetrics.dealsAddedCount, 1);
  // Offer declined & Deal Canceled happened Dec 8 -> counted Today even though deals were created Nov 10 / Dec 1!
  assert.equal(todayMetrics.timeframeMetrics.offersDeclinedCount, 1);
  assert.equal(todayMetrics.timeframeMetrics.dealCanceledCount, 1);
  // Owner texts: 2 individual tries on 1 unique property (retry deduplicated)
  assert.equal(todayMetrics.timeframeMetrics.totalOwnerTextsSent, 2);
  assert.equal(todayMetrics.timeframeMetrics.ownerTextsSentByUser['Ashar Zakar'], 2);
  assert.equal(todayMetrics.reportingMetadata.metricBreakdowns.ownerTextsSent.uniquePropertiesCount, 1);
  // 14-day chart ends on Dec 8 & includes d-dec8-start + d-dec6 Declined + d-nov-canceled-today Declined on Dec 8
  const dec8Bucket = todayMetrics.chartData[13];
  assert.equal(dec8Bucket.name, 'Dec 8');
  assert.equal(dec8Bucket.Potential, 1);
  assert.equal(dec8Bucket.Declined, 2);
  // Same-day YYYY-MM-DD follow-up is included (not dropped by UTC midnight comparison!)
  assert.equal(todayMetrics.upcomingTasks.length, 1);
  assert.equal(todayMetrics.upcomingTasks[0].id, 'ag-1');
  // Unrecoverable deal flagged cleanly
  assert.equal(todayMetrics.reportingMetadata.dataQuality.missingCreatedAtCount, 1);

  const weekMetrics = computeAcquisitionDashboardMetrics({ deals: syntheticDeals, now: dec8NoonEst, timeframes: { default: 'week' } });
  const monthMetrics = computeAcquisitionDashboardMetrics({ deals: syntheticDeals, now: dec8NoonEst, timeframes: { default: 'month' } });
  const yearMetrics = computeAcquisitionDashboardMetrics({ deals: syntheticDeals, now: dec8NoonEst, timeframes: { default: 'year' } });

  assert.equal(weekMetrics.timeframeMetrics.dealsAddedCount, 2); // Dec 8 + Dec 7
  assert.equal(monthMetrics.timeframeMetrics.dealsAddedCount, 3); // + Dec 6
  assert.equal(yearMetrics.timeframeMetrics.dealsAddedCount, 4); // + Nov 10
});

test('Scenario 9: Frontend engine and Hosted MCP endpoints (get_dashboard, get_dashboard_widgets, get_custom_dashboards) return identical values and reportingMetadata', async () => {
  await pg.query(
    `INSERT INTO public."CustomDashboards" (name, is_default, widgets, organization_id)
     VALUES ($1, true, $2::jsonb, $3)`,
    [
      'Audit Parity Dashboard',
      JSON.stringify([
        { id: 'w-1', widgetType: 'pipeline-deals-added', x: 0, y: 0, width: 240, height: 140 },
        { id: 'w-2', widgetType: 'deals-overview', x: 0, y: 160, width: 600, height: 300 },
      ]),
      ORGANIZATION,
    ],
  );

  const server = createHostedServer(db, { identity, writes: true });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 'audit-parity', version: '1' });
  await client.connect(b);

  const mcpDash = (await client.callTool({ name: 'get_dashboard', arguments: { timeframe: 'week' } })).structuredContent;
  const mcpWidgets = (await client.callTool({ name: 'get_dashboard_widgets', arguments: { timeframe: 'week' } })).structuredContent;
  const directCustom = await executeGetCustomDashboards(db, { include_data: true }, ORGANIZATION);

  // Pull exact same tables as computeAcquisitionDashboardMetrics (simulating frontend)
  const dealsRows = (await pg.query('SELECT * FROM public."Deals" WHERE "pluginArchivedAt" IS NULL')).rows;
  const jvRows = (await pg.query('SELECT * FROM public."JVDeals" WHERE "pluginArchivedAt" IS NULL')).rows.map(r => ({ ...r, pipelineType: r.pipelineType || 'dfd' }));
  const agentRows = (await pg.query('SELECT * FROM public."Agents" WHERE "pluginArchivedAt" IS NULL')).rows;
  const buyerRows = (await pg.query('SELECT * FROM public."Buyers" WHERE "pluginArchivedAt" IS NULL')).rows;
  const offMarketRows = (await pg.query('SELECT * FROM public."OffMarketProperties" WHERE "pluginArchivedAt" IS NULL')).rows;
  const logRows = (await pg.query('SELECT * FROM public.activity_logs WHERE "pluginArchivedAt" IS NULL')).rows;
  const taskRows = (await pg.query('SELECT * FROM public."PluginTasks" WHERE "pluginArchivedAt" IS NULL')).rows;
  const userRows = (await pg.query('SELECT id, name, position, "loginStatus" FROM public."Users" WHERE "pluginArchivedAt" IS NULL')).rows;

  const frontendCalc = computeAcquisitionDashboardMetrics({
    deals: [...dealsRows, ...jvRows],
    agents: agentRows,
    buyers: buyerRows,
    offMarketProps: offMarketRows,
    activityLogs: logRows,
    pluginTasks: taskRows,
    users: userRows,
    now: new Date(mcpDash.reportingMetadata.calculatedAt),
    timeframes: { default: 'week' },
  });

  assert.deepEqual(mcpDash.kpis, frontendCalc.kpis);
  assert.deepEqual(mcpDash.timeframeMetrics, frontendCalc.timeframeMetrics);
  assert.deepEqual(mcpDash.chartData, frontendCalc.chartData);
  assert.equal(mcpWidgets.widgets['pipeline-deals-added'].data.count, frontendCalc.timeframeMetrics.dealsAddedCount);
  assert.equal(mcpWidgets.widgets['deals-overview'].data.series.length, 14);
  assert.equal(directCustom.customDashboards[0].resolvedWidgets[0].data.count, frontendCalc.timeframeMetrics.dealsAddedCount);
  assert.equal(mcpDash.reportingMetadata.timezone, 'America/New_York');
  assert.equal(mcpWidgets.reportingMetadata.timezone, 'America/New_York');
  assert.equal(directCustom.reportingMetadata.timezone, 'America/New_York');

  const today = getEasternDateParts(new Date(mcpDash.reportingMetadata.calculatedAt));
  const expectedTodayLabel = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }).format(
    easternWallClockToUtcDate(today.year, today.month, today.day, 12, 0, 0, 0),
  );
  assert.equal(mcpDash.chartData[13].name, expectedTodayLabel);

  await client.close();
  await server.close();
});

test('Backfilled Text Message Tracker and Phone Call Tracker entries deduplicate cleanly against legacy Try 1-3 columns without suppressing distinct tracker events', () => {
  const dec8NoonEst = new Date('2026-12-08T17:00:00.000Z');
  const offMarketProps = [
    {
      id: 950,
      'Text Message 1 Sent': true,
      'TMS 1 Date and Time': '2026-12-08T13:00:00.000Z',
      'Text Message 2 Sent': true,
      'TMS 2 Date and Time': '2026-12-08T14:00:00.000Z',
      'Called Owner Try 1': true,
      'Called Try 1 Date and Time': '2026-12-08T15:00:00.000Z',
      'Text Message Tracker': [
        // Distinct new text message logged via Text Message Tracker
        { id: 'sms-new-1', message: 'I sent a text message to the owner', loggedAt: '2026-12-08T16:30:00.000Z', loggedAtEst: '12/08/2026, 11:30 AM EST', loggedBy: 'Ashar Zakar' },
        // Second new text message within 1 minute of sms-new-1 (must NOT be suppressed!)
        { id: 'sms-new-2', message: 'I sent a text message to the owner', loggedAt: '2026-12-08T16:30:30.000Z', loggedAtEst: '12/08/2026, 11:30 AM EST', loggedBy: 'Ashar Zakar' },
        // Backfilled legacy entries matching Try 1 and Try 2 (must be deduplicated!)
        { id: 'legacy-sms-try-2', message: 'I sent a text message to the owner', loggedAt: '2026-12-08T14:00:00.000Z', loggedAtEst: '12/08/2026, 9:00 AM EST', loggedBy: 'Ashar Zakar' },
        { id: 'legacy-sms-try-1', message: 'I sent a text message to the owner', loggedAt: '2026-12-08T13:00:00.000Z', loggedAtEst: '12/08/2026, 8:00 AM EST', loggedBy: 'Ashar Zakar' },
      ],
      'Phone Call Tracker': [
        // Distinct new phone call logged via Phone Call Tracker
        { id: 'call-new-1', message: 'I called the owner', loggedAt: '2026-12-08T16:45:00.000Z', loggedAtEst: '12/08/2026, 11:45 AM EST' },
        // Backfilled legacy call entry matching Called Try 1 (must be deduplicated!)
        { id: 'legacy-call-try-1', message: 'I called the owner', loggedAt: '2026-12-08T15:00:00.000Z', loggedAtEst: '12/08/2026, 10:00 AM EST' },
      ],
      'Conversation Tracker': [
        { id: 'conv-1', message: 'I had a conversation live with the owner', loggedAt: '2026-12-08T16:50:00.000Z', loggedAtEst: '12/08/2026, 11:50 AM EST', loggedBy: 'Ashar Zakar', ownerName: 'Alex Owner', ownerPhoneNumber: '(404) 555-0101' },
      ],
      'Phone Number Status': {
        'Owner 1 Phone Number 1': { status: 'Phone Number Does Not Work', phoneNumber: '(404) 555-0101' },
      },
      'DNC Status': true,
    },
    {
      // Property with ONLY tracker arrays (legacy flags false/null)
      id: 951,
      'Text Message 1 Sent': false,
      'Called Owner Try 1': false,
      'Text Message Tracker': [
        { id: 'sms-only-1', message: 'I sent a text message to the owner', loggedAt: '2026-12-08T16:50:00.000Z', loggedBy: 'Ashar Zakar' },
      ],
      'Phone Call Tracker': [
        { id: 'call-only-1', message: 'I called the owner', loggedAt: '2026-12-08T16:55:00.000Z' },
      ],
      'Phone Number Status': {
        'Owner 2 Phone Number 1': { status: 'Wrong Phone Number', phoneNumber: '(404) 555-0202' },
      },
    },
  ];

  const metrics = computeAcquisitionDashboardMetrics({
    offMarketProps,
    users: [{ id: 'u1', name: 'Ashar Zakar' }],
    now: dec8NoonEst,
    timeframes: { default: 'today' },
  });

  // 2 legacy SMS (950) + 2 new SMS (950) + 1 tracker-only SMS (951) = 5 total texts (NOT 7!)
  assert.equal(metrics.timeframeMetrics.totalOwnerTextsSent, 5);
  assert.equal(metrics.reportingMetadata.metricBreakdowns.ownerTextsSent.uniquePropertiesCount, 2);

  // "Owner Conversations" is linked to Conversation Tracker (1 live conversation)
  assert.equal(metrics.timeframeMetrics.ownerConversationsCount, 1);
  assert.equal(metrics.reportingMetadata.metricBreakdowns.ownerConversations.uniquePropertiesCount, 1);

  // 1 legacy call (950) + 1 new call (950) + 1 tracker-only call (951) = 3 total calls (NOT 4!)
  assert.equal(metrics.offMarketTrackingSummary.phoneCalls.eventCount, 3);
  assert.equal(metrics.reportingMetadata.metricBreakdowns.ownerPhoneCalls.uniquePropertiesCount, 2);

  // Live conversations & phone number status / DNC summary
  assert.equal(metrics.offMarketTrackingSummary.liveConversations.eventCount, 1);
  assert.equal(metrics.offMarketTrackingSummary.liveConversations.uniquePropertiesCount, 1);
  assert.deepEqual(metrics.offMarketTrackingSummary.phoneNumberStatus, {
    totalFlaggedNumbers: 2,
    doesNotWorkCount: 1,
    wrongNumberCount: 1,
    uniquePropertiesWithFlaggedNumbers: 2,
    dncPropertiesCount: 1,
    ownerInterestedCount: 0,
    ownerNotInterestedCount: 0,
  });

  // Off-Market Owner Outreach metrics with Phone Number Status move + DNC + Interest timestamps
  const outreachProps = [
    {
      id: 960,
      'Text Message Tracker': [
        { id: 'sms-1', message: 'Texted owner', loggedAt: '2026-12-08T13:15:00.000Z', loggedBy: 'Ashar Zakar' },
      ],
      'Phone Call Tracker': [
        { id: 'call-1', message: 'I called the owner — Phone Number Does Not Work', loggedAt: '2026-12-08T14:00:00.000Z', ownerPhoneNumber: '(404) 555-0303' },
      ],
      'Conversation Tracker': [
        { id: 'conv-1', message: 'Spoke live with owner', loggedAt: '2026-12-08T14:15:00.000Z', loggedBy: 'Ashar Zakar' },
      ],
      'Phone Number Status': {
        'Owner 1 Phone Number 1': { status: 'Phone Number Does Not Work', phoneNumber: '(404) 555-0303', updatedAt: '2026-12-08T14:00:00.000Z' },
        // Move without pre-populated Phone Call Tracker entry must still count as 1 Phone Call Attempt
        'Owner 1 Phone Number 2': { status: 'Wrong Phone Number', phoneNumber: '(404) 555-0404', updatedAt: '2026-12-08T14:30:00.000Z' },
      },
      'Owner Interested': true,
      'DNC Status': true,
      'DNC Date and Time': '2026-12-08T15:00:00.000Z',
    },
    {
      id: 961,
      'Owner Not Interested': true,
    },
  ];
  const outreachLogs = [
    { id: 'int-1', action_type: 'OWNER_INTEREST_STATUS', entity_type: 'OFF_MARKET_PROPERTY', entity_id: '960', created_at: '2026-12-08T15:05:00.000Z', metadata: { ownerInterested: true, decidedAt: '2026-12-08T15:05:00.000Z' } },
    { id: 'int-2', action_type: 'OWNER_INTEREST_STATUS', entity_type: 'OFF_MARKET_PROPERTY', entity_id: '961', created_at: '2026-12-08T15:10:00.000Z', metadata: { ownerNotInterested: true, decidedAt: '2026-12-08T15:10:00.000Z' } },
  ];
  const outreachMetrics = computeAcquisitionDashboardMetrics({
    offMarketProps: outreachProps,
    activityLogs: outreachLogs,
    users: [{ id: 'u1', name: 'Ashar Zakar' }],
    now: dec8NoonEst,
    timeframes: { default: 'today', offMarketOutreach: 'today' },
  });
  assert.deepEqual(outreachMetrics.timeframeMetrics.offMarketOutreach, {
    timeframe: 'today',
    textMessagesSent: 1,
    phoneCallsMade: 2,
    liveConversations: 1,
    wrongPhoneNumbers: 1,
    phoneNumberDoesNotWork: 1,
    ownerNotInterested: 1,
    ownerInterested: 1,
    dncCount: 1,
    uniquePropertiesTexted: 1,
    uniquePropertiesCalled: 1,
    uniquePropertiesConversed: 1,
    totals: {
      wrongPhoneNumbers: 1,
      phoneNumberDoesNotWork: 1,
      ownerNotInterested: 1,
      ownerInterested: 1,
      dncCount: 1,
    },
  });

  // Historical Owner Interested / Owner Not Interested without OWNER_INTEREST_STATUS logs,
  // plus Owner Not Interested flagged alongside Trash / "I'm Not Interested", and stamped Notes fallback
  const satDec12NoonEst = new Date('2026-12-12T17:00:00.000Z');
  const historicalOutreachProps = [
    {
      id: 970,
      'Owner Interested': true,
      'Conversation Tracker': [
        { id: 'c-hist-1', message: 'Spoke live', loggedAt: '2026-12-09T19:15:00.000Z', loggedBy: 'Ashar Zakar' },
      ],
    },
    {
      id: 971,
      'Owner Not Interested': true,
      Trash: true,
      Notes: ['Ashar Zakar • Dec 10, 2026, 2:30 PM EST - Owner declined offer'],
    },
    {
      id: 972,
      'Owner Not Interested': true,
      "I'm Not Interested": true,
      created_at: '2026-11-15T16:00:00.000Z',
    },
    {
      id: 973,
      'Owner Not Interested': true,
      // No timestamps anywhere -> should be in totals only, never fabricated into today/week
    },
  ];

  const weekHistorical = computeAcquisitionDashboardMetrics({
    offMarketProps: historicalOutreachProps,
    now: satDec12NoonEst,
    timeframes: { default: 'week', offMarketOutreach: 'week' },
  });
  assert.equal(weekHistorical.timeframeMetrics.offMarketOutreach.ownerInterested, 1);
  assert.equal(weekHistorical.timeframeMetrics.offMarketOutreach.ownerNotInterested, 1);
  assert.equal(weekHistorical.timeframeMetrics.offMarketOutreach.totals.ownerInterested, 1);
  assert.equal(weekHistorical.timeframeMetrics.offMarketOutreach.totals.ownerNotInterested, 3);

  const todayHistorical = computeAcquisitionDashboardMetrics({
    offMarketProps: historicalOutreachProps,
    now: satDec12NoonEst,
    timeframes: { default: 'today', offMarketOutreach: 'today' },
  });
  assert.equal(todayHistorical.timeframeMetrics.offMarketOutreach.ownerInterested, 0);
  assert.equal(todayHistorical.timeframeMetrics.offMarketOutreach.ownerNotInterested, 0);

  const yearHistorical = computeAcquisitionDashboardMetrics({
    offMarketProps: historicalOutreachProps,
    now: satDec12NoonEst,
    timeframes: { default: 'year', offMarketOutreach: 'year' },
  });
  assert.equal(yearHistorical.timeframeMetrics.offMarketOutreach.ownerInterested, 1);
  assert.equal(yearHistorical.timeframeMetrics.offMarketOutreach.ownerNotInterested, 2);
});

