import { createClient } from '@supabase/supabase-js';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { JURISDICTION_DEFINITIONS } from '../shared/pieTypes.ts';
import {
  decidePieDeveloperReview,
  getPieDeeds,
  getPieDeveloperReviews,
  getPieOverview,
  getPieOwnershipChain,
  importDeedFileIntoPie,
  importPermitFileIntoPie,
  queryCobbInspectionsByAddressOrParcel,
  queryPiePermitsAndEvents,
  runJurisdictionCollection,
  savePieConfig,
  submitPieDeveloperReview,
  upsertPieDeedRecord,
} from '../backend/pieEngine.ts';

const VALID_JURISDICTION_IDS = new Set(JURISDICTION_DEFINITIONS.map((j) => j.id));

const collectSchema = z.object({
  mode: z.enum(['single', 'batch']).optional().default('single'),
  jurisdictionId: z.string().trim().optional(),
  jurisdictionIds: z.array(z.string().trim()).max(16).optional(),
  limitPerSource: z.number().int().min(10).max(5000).optional(),
  daysBack: z.number().int().min(1).max(730).optional(),
  exhaustDateRange: z.boolean().optional(),
  customArcgisUrl: z.string().trim().max(500).optional(),
});

const deedSchema = z.object({
  jurisdictionId: z.string().trim().min(1),
  parcelId: z.string().trim().max(80),
  address: z.string().trim().max(240),
  instrumentNumber: z.string().trim().min(1).max(120),
  deedType: z.string().trim().min(1).max(120),
  grantor: z.string().trim().max(200),
  grantee: z.string().trim().max(200),
  recordingDate: z.string().trim().nullable().optional(),
  saleDate: z.string().trim().nullable().optional(),
  salePrice: z.number().finite().nonnegative().nullable().optional(),
  role: z.enum(['acquisition', 'resale', 'transfer', 'unknown']).optional(),
  sourceName: z.string().trim().max(160).optional(),
  sourceUrl: z.string().trim().max(500).optional(),
  verificationStatus: z.enum(['verified', 'imported', 'unverified']).optional(),
  notes: z.string().trim().max(1000).optional(),
});

const deedImportSchema = z.object({
  jurisdictionId: z.string().trim().min(1),
  fileName: z.string().trim().min(1).max(260),
  base64Content: z.string().min(1),
});

const reviewSubmitSchema = z.object({
  developerKey: z.string().trim().min(1).max(200),
  developerName: z.string().trim().min(1).max(200),
  lifecycleStatus: z
    .enum(['identified_developer', 'verified_developer', 'prospective_buyer', 'eligible_buyer'])
    .optional(),
  associatedLlcs: z.array(z.string().trim().max(200)).max(50).optional(),
  principals: z.array(z.string().trim().max(200)).max(50).optional(),
  matchedBuyerId: z.string().trim().max(120).nullable().optional(),
  matchedBuyerName: z.string().trim().max(200).nullable().optional(),
  suggestedProjects: z
    .array(
      z.object({
        projectKey: z.string().trim().max(300),
        address: z.string().trim().max(240),
        parcelId: z.string().trim().max(80).optional(),
        jurisdictionId: z.string().trim().max(60),
        permitNumber: z.string().trim().max(80).optional(),
        role: z.string().trim().max(60).optional(),
      })
    )
    .max(50)
    .optional(),
  missingContactFields: z.array(z.string().trim().max(80)).max(20).optional(),
  missingCriteriaFields: z.array(z.string().trim().max(80)).max(20).optional(),
  evidence: z.array(z.string().trim().max(400)).max(30).optional(),
  notes: z.string().trim().max(1000).optional(),
});

const reviewDecisionSchema = z.object({
  id: z.string().trim().min(1).max(120),
  decision: z.enum(['approved', 'rejected', 'pending']),
  lifecycleStatus: z
    .enum(['identified_developer', 'verified_developer', 'prospective_buyer', 'eligible_buyer'])
    .optional(),
  associatedLlcs: z.array(z.string().trim().max(200)).max(50).optional(),
  principals: z.array(z.string().trim().max(200)).max(50).optional(),
  matchedBuyerId: z.string().trim().max(120).nullable().optional(),
  matchedBuyerName: z.string().trim().max(200).nullable().optional(),
  notes: z.string().trim().max(1000).optional(),
});

const importSchema = z.object({
  jurisdictionId: z.string().trim().min(1),
  fileName: z.string().trim().min(1).max(260),
  base64Content: z.string().min(1),
});

const configSchema = z.object({
  jurisdictionId: z.string().trim().min(1),
  customArcgisUrl: z.string().trim().max(500).optional(),
  enabled: z.boolean().optional(),
});

function keysEqual(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

async function authorizePieCaller(req: any) {
  const supabaseUrl = (process.env.VITE_SUPABASE_URL || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || '').trim();

  if (!supabaseUrl || (!serviceRoleKey && !anonKey)) {
    return { status: 501, error: 'Database configuration missing on server' } as const;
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

  if (apiKeys.some((k) => keysEqual(token, k))) {
    const db = createClient(supabaseUrl, serviceRoleKey || anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    return {
      status: 200,
      db,
      orgId: process.env.DEALDESK_PLUGIN_ORGANIZATION_ID || 'org_azre_00001',
    } as const;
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

  return {
    status: 200,
    db,
    orgId,
    actorLabel: authData.user.email || authData.user.id,
  } as const;
}

export default async function pieHandler(req: any, res: any) {
  try {
    const ctx = await authorizePieCaller(req);
    if (ctx.status !== 200) {
      return res.status(ctx.status).json({ status: 'error', message: ctx.error });
    }

    const method = String(req.method || 'GET').toUpperCase();
    const rawOp = String(req.query?.op || req.params?.op || '').toLowerCase();
    const urlPath = String(req.path || req.url || '').toLowerCase();
    const op =
      rawOp ||
      (urlPath.includes('/collect')
        ? 'collect'
        : urlPath.includes('/import-deeds')
        ? 'import-deeds'
        : urlPath.includes('/import')
        ? 'import'
        : urlPath.includes('/config')
        ? 'config'
        : urlPath.includes('/ownership-chain')
        ? 'ownership-chain'
        : urlPath.includes('/deeds')
        ? 'deeds'
        : urlPath.includes('/cobb-inspections')
        ? 'cobb-inspections'
        : urlPath.includes('/reviews')
        ? 'reviews'
        : urlPath.includes('/permits')
        ? 'permits'
        : 'overview');

    if (op === 'overview' && method === 'GET') {
      const overview = await getPieOverview(ctx.db, ctx.orgId);
      return res.json({ status: 'success', data: overview });
    }

    if (op === 'permits' && method === 'GET') {
      const data = await queryPiePermitsAndEvents(ctx.db, ctx.orgId, {
        jurisdictionId: typeof req.query?.jurisdictionId === 'string' ? req.query.jurisdictionId : undefined,
        category: typeof req.query?.category === 'string' ? req.query.category : undefined,
        search: typeof req.query?.search === 'string' ? req.query.search : undefined,
        limit: req.query?.limit ? Number(req.query.limit) : 2000,
      });
      return res.json({ status: 'success', data });
    }

    if (op === 'deeds' && method === 'GET') {
      const data = await getPieDeeds(ctx.db, ctx.orgId, {
        jurisdictionId: typeof req.query?.jurisdictionId === 'string' ? req.query.jurisdictionId : undefined,
        parcelId: typeof req.query?.parcelId === 'string' ? req.query.parcelId : undefined,
        address: typeof req.query?.address === 'string' ? req.query.address : undefined,
        search: typeof req.query?.search === 'string' ? req.query.search : undefined,
        limit: req.query?.limit ? Number(req.query.limit) : 500,
      });
      return res.json({ status: 'success', data });
    }

    if (op === 'deeds' && method === 'POST') {
      const parsed = deedSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ status: 'error', message: parsed.error.issues[0]?.message || 'Invalid deed payload' });
      }
      if (!VALID_JURISDICTION_IDS.has(parsed.data.jurisdictionId)) {
        return res.status(400).json({ status: 'error', message: 'Unknown jurisdictionId.' });
      }
      const data = await upsertPieDeedRecord(ctx.db, ctx.orgId, parsed.data);
      return res.json({ status: 'success', data });
    }

    if (op === 'import-deeds' && method === 'POST') {
      const parsed = deedImportSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ status: 'error', message: parsed.error.issues[0]?.message || 'Invalid deed import payload' });
      }
      if (!VALID_JURISDICTION_IDS.has(parsed.data.jurisdictionId)) {
        return res.status(400).json({ status: 'error', message: 'Unknown jurisdictionId.' });
      }
      const data = await importDeedFileIntoPie(
        ctx.db,
        ctx.orgId,
        parsed.data.jurisdictionId,
        parsed.data.fileName,
        parsed.data.base64Content
      );
      return res.json({ status: 'success', data });
    }

    if (op === 'ownership-chain' && method === 'GET') {
      const data = await getPieOwnershipChain(ctx.db, ctx.orgId, {
        jurisdictionId: typeof req.query?.jurisdictionId === 'string' ? req.query.jurisdictionId : undefined,
        parcelId: typeof req.query?.parcelId === 'string' ? req.query.parcelId : undefined,
        address: typeof req.query?.address === 'string' ? req.query.address : undefined,
      });
      return res.json({ status: 'success', data });
    }

    if (op === 'cobb-inspections' && method === 'GET') {
      const address = typeof req.query?.address === 'string' ? req.query.address : undefined;
      const parcelId = typeof req.query?.parcelId === 'string' ? req.query.parcelId : undefined;
      if (!address && !parcelId) {
        return res.status(400).json({ status: 'error', message: 'address or parcelId is required.' });
      }
      const data = await queryCobbInspectionsByAddressOrParcel({ address, parcelId });
      return res.json({ status: 'success', data });
    }

    if (op === 'reviews' && method === 'GET') {
      const rawStatus = typeof req.query?.status === 'string' ? req.query.status : 'all';
      const status =
        rawStatus === 'pending' || rawStatus === 'approved' || rawStatus === 'rejected'
          ? rawStatus
          : 'all';
      const data = await getPieDeveloperReviews(ctx.db, ctx.orgId, status);
      return res.json({ status: 'success', data });
    }

    if (op === 'reviews' && method === 'POST') {
      const parsed = reviewSubmitSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ status: 'error', message: parsed.error.issues[0]?.message || 'Invalid review payload' });
      }
      const actor = 'actorLabel' in ctx && ctx.actorLabel ? ctx.actorLabel : 'PIE API';
      const data = await submitPieDeveloperReview(ctx.db, ctx.orgId, {
        ...parsed.data,
        submittedBy: actor,
      });
      return res.json({ status: 'success', data });
    }

    if (op === 'reviews' && (method === 'PATCH' || method === 'PUT')) {
      const parsed = reviewDecisionSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ status: 'error', message: parsed.error.issues[0]?.message || 'Invalid review decision payload' });
      }
      const actor = 'actorLabel' in ctx && ctx.actorLabel ? ctx.actorLabel : 'Dispositions Manager';
      const data = await decidePieDeveloperReview(ctx.db, ctx.orgId, {
        ...parsed.data,
        reviewedBy: actor,
      });
      if (!data.review) {
        return res.status(404).json({ status: 'error', message: 'Review item not found.' });
      }
      return res.json({ status: 'success', data });
    }

    if (op === 'collect' && method === 'POST') {
      const parsed = collectSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ status: 'error', message: parsed.error.issues[0]?.message || 'Invalid collect payload' });
      }
      const { mode, jurisdictionId, jurisdictionIds, limitPerSource, daysBack, exhaustDateRange, customArcgisUrl } = parsed.data;

      if (mode === 'batch') {
        const targetIds = (jurisdictionIds && jurisdictionIds.length > 0
          ? jurisdictionIds
          : JURISDICTION_DEFINITIONS.filter((j) =>
              ['live_arcgis', 'arcgis_plus_worker', 'live_pdf', 'pdf_plus_worker', 'live_html'].includes(j.supportMode)
            ).map((j) => j.id)
        ).filter((id) => VALID_JURISDICTION_IDS.has(id));

        const results = [];
        let persistenceMode: 'supabase' | 'session_cache' = 'session_cache';
        for (const id of targetIds) {
          const r = await runJurisdictionCollection(ctx.db, ctx.orgId, id, {
            limitPerSource: limitPerSource ?? 500,
            daysBack: daysBack ?? 183,
            exhaustDateRange,
          });
          persistenceMode = r.persistenceMode;
          results.push(r.run);
        }
        return res.json({ status: 'success', data: { runs: results, persistenceMode } });
      }

      if (!jurisdictionId || !VALID_JURISDICTION_IDS.has(jurisdictionId)) {
        return res.status(400).json({ status: 'error', message: 'Valid jurisdictionId is required.' });
      }
      const result = await runJurisdictionCollection(ctx.db, ctx.orgId, jurisdictionId, {
        limitPerSource,
        daysBack,
        exhaustDateRange,
        customArcgisUrl,
      });
      return res.json({ status: 'success', data: result });
    }

    if (op === 'import' && method === 'POST') {
      const parsed = importSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ status: 'error', message: parsed.error.issues[0]?.message || 'Invalid import payload' });
      }
      if (!VALID_JURISDICTION_IDS.has(parsed.data.jurisdictionId)) {
        return res.status(400).json({ status: 'error', message: 'Unknown jurisdictionId.' });
      }
      const result = await importPermitFileIntoPie(
        ctx.db,
        ctx.orgId,
        parsed.data.jurisdictionId,
        parsed.data.fileName,
        parsed.data.base64Content
      );
      return res.json({ status: 'success', data: result });
    }

    if (op === 'config' && method === 'POST') {
      const parsed = configSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ status: 'error', message: parsed.error.issues[0]?.message || 'Invalid config payload' });
      }
      if (!VALID_JURISDICTION_IDS.has(parsed.data.jurisdictionId)) {
        return res.status(400).json({ status: 'error', message: 'Unknown jurisdictionId.' });
      }
      const result = await savePieConfig(ctx.db, ctx.orgId, parsed.data);
      return res.json({ status: 'success', data: result });
    }

    return res.status(405).json({ status: 'error', message: 'Unsupported AZRE PIE operation or method.' });
  } catch (err: any) {
    return res.status(500).json({ status: 'error', message: err?.message || 'AZRE PIE server error' });
  }
}
