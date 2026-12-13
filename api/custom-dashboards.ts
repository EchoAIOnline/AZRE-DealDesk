import { createClient } from '@supabase/supabase-js';
import { timingSafeEqual } from 'node:crypto';
import { executeGetDashboardWidgets, hydrateCustomDashboardWidgets } from '../integrations/dealdesk/src/dashboard.mjs';
import { dedupeCustomDashboards } from '../shared/dashboardWidgetCatalog.mjs';

function keysEqual(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

async function authorizeRequest(req: any) {
  const supabaseUrl = (process.env.VITE_SUPABASE_URL || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || '').trim();

  if (!supabaseUrl || (!serviceRoleKey && !anonKey)) {
    return { status: 500, error: 'Database configuration missing on server' } as const;
  }

  const authHeader = req.headers?.authorization;
  if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return { status: 401, error: 'Missing Authorization header' } as const;
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return { status: 401, error: 'Empty Bearer token' } as const;
  }

  const apiKeys = [
    process.env.DEALDESK_API_KEY,
    process.env.DEALDESK_PLUGIN_API_KEY,
    process.env.DEALDESK_PLUGIN_API_KEY2,
  ].filter((k): k is string => typeof k === 'string' && k.length > 0);

  if (apiKeys.some(k => keysEqual(token, k))) {
    const db = createClient(supabaseUrl, serviceRoleKey || anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    return { status: 200, db, userId: null, orgId: process.env.DEALDESK_PLUGIN_ORGANIZATION_ID || 'org_azre_00001' } as const;
  }

  const authClient = createClient(supabaseUrl, serviceRoleKey || anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authErr } = await authClient.auth.getUser(token);
  if (authErr || !authData?.user) {
    return { status: 401, error: 'Invalid or expired session' } as const;
  }

  const db = serviceRoleKey
    ? authClient
    : createClient(supabaseUrl, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { headers: { Authorization: `Bearer ${token}` } },
      });

  let orgId = 'org_azre_00001';
  const byId = await db.from('Users').select('organization_id').eq('id', authData.user.id).maybeSingle();
  if (byId.data?.organization_id) {
    orgId = byId.data.organization_id;
  } else if (authData.user.email) {
    const byEmail = await db.from('Users').select('organization_id').eq('email', authData.user.email).maybeSingle();
    if (byEmail.data?.organization_id) {
      orgId = byEmail.data.organization_id;
    }
  }

  return { status: 200, db, userId: authData.user.id, orgId } as const;
}

export default async function handler(req: any, res: any) {
  try {
    const ctx = await authorizeRequest(req);
    if (ctx.status !== 200) {
      return res.status(ctx.status).json({ status: 'error', message: ctx.error });
    }

    const method = String(req.method || 'GET').toUpperCase();
    const op = String(req.query?.op || '').toLowerCase();

    if (op === 'widgets' && (method === 'GET' || method === 'POST')) {
      const rawInput = method === 'POST' && req.body && typeof req.body === 'object' ? req.body : (req.query || {});
      const widgetInput: Record<string, any> = {
        ...(rawInput.group ? { group: rawInput.group } : {}),
        ...(rawInput.widget_type ? { widget_type: rawInput.widget_type } : {}),
        ...(Array.isArray(rawInput.widget_types) ? { widget_types: rawInput.widget_types } : typeof rawInput.widget_types === 'string' && rawInput.widget_types ? { widget_types: rawInput.widget_types.split(',').map((s: string) => s.trim()).filter(Boolean) } : {}),
        ...(rawInput.dashboard_id !== undefined && rawInput.dashboard_id !== '' ? { dashboard_id: /^\d+$/.test(String(rawInput.dashboard_id)) ? Number(rawInput.dashboard_id) : String(rawInput.dashboard_id) } : {}),
        ...(rawInput.timeframe ? { timeframe: rawInput.timeframe } : {}),
        ...(rawInput.owner_conversations_timeframe ? { owner_conversations_timeframe: rawInput.owner_conversations_timeframe } : {}),
        ...(rawInput.off_market_outreach_timeframe ? { off_market_outreach_timeframe: rawInput.off_market_outreach_timeframe } : {}),
        ...(rawInput.include_chart !== undefined ? { include_chart: rawInput.include_chart === true || rawInput.include_chart === 'true' } : {}),
        ...(rawInput.include_custom_dashboards !== undefined ? { include_custom_dashboards: rawInput.include_custom_dashboards === true || rawInput.include_custom_dashboards === 'true' } : {}),
      };
      const widgetData = await executeGetDashboardWidgets(ctx.db, widgetInput, ctx.orgId);
      return res.status(200).json({ status: 'success', data: widgetData });
    }

    if (method === 'GET' || (method === 'POST' && op === 'load')) {
      const idParam = req.query?.id ?? req.body?.id;
      const includeData =
        req.query?.include_data === 'true' ||
        req.query?.include_widgets === 'true' ||
        req.body?.include_data === true ||
        req.body?.include_widgets === true;
      let query = ctx.db.from('CustomDashboards').select('*').order('id', { ascending: true });
      if (idParam !== undefined && idParam !== '') {
        const matchId: string | number = /^\d+$/.test(String(idParam)) ? Number(idParam) : String(idParam);
        query = query.eq('id', matchId);
      }
      const { data, error } = await query;
      if (error) {
        return res.status(400).json({ status: 'error', message: error.message, code: error.code });
      }
      const rawRows = data || [];
      const rows = (idParam !== undefined && idParam !== '') ? rawRows : dedupeCustomDashboards(rawRows);
      if (!includeData) {
        return res.status(200).json({ status: 'success', data: rows });
      }
      const snapshot = await executeGetDashboardWidgets(ctx.db, {
        ...(idParam !== undefined && idParam !== '' ? { dashboard_id: /^\d+$/.test(String(idParam)) ? Number(idParam) : String(idParam) } : {}),
        include_custom_dashboards: false,
      }, ctx.orgId);
      const hydrated = rows.map(r => ({
        ...r,
        resolvedWidgets: hydrateCustomDashboardWidgets(r.widgets, snapshot.widgets),
      }));
      return res.status(200).json({
        status: 'success',
        data: hydrated,
        widgetCatalog: snapshot.widgetCatalog,
        widgets: snapshot.widgets,
        dispositionMetrics: snapshot.dispositionMetrics,
        offMarketTrackingSummary: snapshot.offMarketTrackingSummary,
        reportingMetadata: snapshot.reportingMetadata,
      });
    }

    if (method === 'DELETE' || (method === 'POST' && op === 'delete')) {
      const rawId = req.query?.id ?? req.body?.id;
      if (rawId === undefined || rawId === null || rawId === '') {
        return res.status(400).json({ status: 'error', message: 'Missing dashboard id' });
      }
      const matchId: string | number = /^\d+$/.test(String(rawId)) ? Number(rawId) : String(rawId);
      const { error } = await ctx.db.from('CustomDashboards').delete().eq('id', matchId);
      if (error) {
        return res.status(400).json({ status: 'error', message: error.message, code: error.code });
      }
      return res.status(200).json({ status: 'success', deleted: true, id: matchId });
    }

    if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
      const raw = req.body?.record || req.body;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return res.status(400).json({ status: 'error', message: 'Missing dashboard payload' });
      }
      const now = new Date().toISOString();
      let activePayload: Record<string, any> = {
        ...raw,
        user_id: raw.user_id || ctx.userId || null,
        organization_id: raw.organization_id || ctx.orgId || 'org_azre_00001',
        widgets: Array.isArray(raw.widgets) ? raw.widgets : [],
        updatedAt: raw.updatedAt || now,
        ...(raw.createdAt ? {} : { createdAt: now }),
      };
      if (activePayload.id !== undefined && activePayload.id !== null && /^\d+$/.test(String(activePayload.id))) {
        activePayload.id = Number(activePayload.id);
      }
      if (activePayload.is_default === true) {
        let clearDefaultQuery = ctx.db.from('CustomDashboards').update({ is_default: false }).eq('is_default', true);
        if (activePayload.id !== undefined && activePayload.id !== null) {
          clearDefaultQuery = clearDefaultQuery.neq('id', activePayload.id);
        }
        await clearDefaultQuery;
      }

      let { data, error } = await ctx.db.from('CustomDashboards').upsert(activePayload).select().single();
      if (error && `${error.message || ''} ${error.details || ''}`.toLowerCase().match(/bigint|integer/)) {
        if (typeof activePayload.id === 'string' && !/^\d+$/.test(activePayload.id)) {
          delete activePayload.id;
        }
        const retryInt = await ctx.db.from('CustomDashboards').insert(activePayload).select().single();
        data = retryInt.data;
        error = retryInt.error;
      }

      let retryCount = 0;
      while (error && error.message && error.message.includes('Could not find the') && error.message.includes('column') && retryCount < 10) {
        const match = error.message.match(/Could not find the '([^']+)' column/);
        if (!match?.[1]) break;
        delete activePayload[match[1]];
        const retry = activePayload.id === undefined
          ? await ctx.db.from('CustomDashboards').insert(activePayload).select().single()
          : await ctx.db.from('CustomDashboards').upsert(activePayload).select().single();
        data = retry.data;
        error = retry.error;
        retryCount++;
      }

      if (error) {
        return res.status(400).json({ status: 'error', message: error.message, code: error.code });
      }
      return res.status(200).json({ status: 'success', data });
    }

    return res.status(405).json({ status: 'error', message: 'Method Not Allowed' });
  } catch (err: any) {
    return res.status(500).json({ status: 'error', message: err?.message || 'Internal server error' });
  }
}
