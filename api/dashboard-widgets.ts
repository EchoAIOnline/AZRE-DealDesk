import { createClient } from '@supabase/supabase-js';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { DomainError } from '../integrations/dealdesk/src/domain.mjs';
import { executeGetDashboardWidgets } from '../integrations/dealdesk/src/dashboard.mjs';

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
    return { status: 200, db, orgId: process.env.DEALDESK_PLUGIN_ORGANIZATION_ID || 'org_azre_00001' } as const;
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

  return { status: 200, db, orgId } as const;
}

function parseBool(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (v === 'true') return true;
  if (v === 'false') return false;
  return undefined;
}

function parseNum(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  const method = String(req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'POST') {
    return res.status(405).json({ status: 'error', message: 'Method Not Allowed' });
  }

  try {
    const ctx = await authorizeRequest(req);
    if (ctx.status !== 200) {
      return res.status(ctx.status).json({ status: 'error', message: ctx.error });
    }

    const q = req.query && typeof req.query === 'object' ? req.query : {};
    const b = method === 'POST' && req.body && typeof req.body === 'object' ? req.body : {};
    const merged = { ...q, ...b };

    const input: Record<string, any> = {
      ...(merged.group !== undefined ? { group: merged.group } : {}),
      ...(merged.widget_type !== undefined ? { widget_type: merged.widget_type } : {}),
      ...(Array.isArray(merged.widget_types)
        ? { widget_types: merged.widget_types }
        : typeof merged.widget_types === 'string' && merged.widget_types
          ? { widget_types: merged.widget_types.split(',').map((s: string) => s.trim()).filter(Boolean) }
          : {}),
      ...(merged.dashboard_id !== undefined && merged.dashboard_id !== ''
        ? { dashboard_id: /^\d+$/.test(String(merged.dashboard_id)) ? Number(merged.dashboard_id) : String(merged.dashboard_id) }
        : {}),
      ...(merged.timeframe !== undefined ? { timeframe: merged.timeframe } : {}),
      ...(merged.deals_added_timeframe !== undefined ? { deals_added_timeframe: merged.deals_added_timeframe } : {}),
      ...(merged.lois_timeframe !== undefined ? { lois_timeframe: merged.lois_timeframe } : {}),
      ...(merged.agent_texts_timeframe !== undefined ? { agent_texts_timeframe: merged.agent_texts_timeframe } : {}),
      ...(merged.owner_texts_timeframe !== undefined ? { owner_texts_timeframe: merged.owner_texts_timeframe } : {}),
      ...(merged.owner_conversations_timeframe !== undefined ? { owner_conversations_timeframe: merged.owner_conversations_timeframe } : {}),
      ...(merged.off_market_outreach_timeframe !== undefined ? { off_market_outreach_timeframe: merged.off_market_outreach_timeframe } : {}),
      ...(parseNum(merged.recent_deals_limit) !== undefined ? { recent_deals_limit: parseNum(merged.recent_deals_limit) } : {}),
      ...(parseNum(merged.upcoming_tasks_limit) !== undefined ? { upcoming_tasks_limit: parseNum(merged.upcoming_tasks_limit) } : {}),
      ...(parseNum(merged.activity_limit) !== undefined ? { activity_limit: parseNum(merged.activity_limit) } : {}),
      ...(parseBool(merged.include_chart) !== undefined ? { include_chart: parseBool(merged.include_chart) } : {}),
      ...(parseBool(merged.include_custom_dashboards) !== undefined ? { include_custom_dashboards: parseBool(merged.include_custom_dashboards) } : {}),
    };

    const data = await executeGetDashboardWidgets(ctx.db, input, ctx.orgId);
    return res.status(200).json({ status: 'success', data });
  } catch (err: any) {
    if (err instanceof DomainError) {
      return res.status(err.code === 'DATABASE_ERROR' ? 500 : 400).json({ status: 'error', message: err.message, code: err.code });
    }
    if (err instanceof z.ZodError) {
      return res.status(400).json({ status: 'error', message: 'Invalid widget query parameters', code: 'INVALID_REQUEST' });
    }
    return res.status(500).json({ status: 'error', message: err?.message || 'Internal server error' });
  }
}
