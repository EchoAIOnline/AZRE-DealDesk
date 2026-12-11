import { createClient } from '@supabase/supabase-js';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  OTHER_TASK_DATA_COL,
  TASK_ENTITY_TYPES as ENTITY_TYPES,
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
} from '../shared/taskLifecycle.mjs';

const taskIdSchema = z.uuid();
const entityIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9_.:-]+$/, 'Invalid target record ID format');
const titleSchema = z.string().trim().min(1, 'Title is required').max(1000);
const descriptionSchema = z.string().max(5000).nullable();
const assigneeSchema = z.string().trim().max(1000).nullable();
const dueDateSchema = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);
const transitionNoteSchema = z.string().trim().max(1000).nullable();

const executionEventSchema = z.object({
  id: z.string().trim().min(1).max(128),
  at: z.iso.datetime({ offset: true }),
  group: z.enum(EXECUTION_GROUPS as [string, ...string[]]),
  decision: z.string().trim().min(1).max(120),
  acknowledgementStage: z.enum(ACKNOWLEDGEMENT_STAGES as [string, ...string[]]).optional(),
  executionStage: z.enum(EXECUTION_STAGES as [string, ...string[]]).nullable().optional(),
  reviewStage: z.enum(REVIEW_STAGES as [string, ...string[]]).nullable().optional(),
  resolutionStage: z.enum(RESOLUTION_STAGES as [string, ...string[]]).nullable().optional(),
  taskStatus: z.enum(TASK_STATUSES as [string, ...string[]]).optional(),
  note: transitionNoteSchema.optional(),
});

const createTaskSchema = z
  .object({
    title: titleSchema,
    description: z.string().max(5000).optional().nullable(),
    entityType: z.enum(ENTITY_TYPES as [string, ...string[]]),
    entityId: entityIdSchema,
    dueDate: dueDateSchema,
    assignee: z.string().trim().max(1000).optional().nullable(),
    status: z.enum(TASK_STATUSES as [string, ...string[]]).optional(),
    priority: z.enum(TASK_PRIORITIES as [string, ...string[]]).optional(),
    acknowledgementStage: z.enum(ACKNOWLEDGEMENT_STAGES as [string, ...string[]]).optional(),
    executionStage: z.enum(EXECUTION_STAGES as [string, ...string[]]).nullable().optional(),
    reviewStage: z.enum(REVIEW_STAGES as [string, ...string[]]).nullable().optional(),
    resolutionStage: z.enum(RESOLUTION_STAGES as [string, ...string[]]).nullable().optional(),
    executionEvents: z.array(executionEventSchema).max(50).optional(),
    transitionNote: transitionNoteSchema.optional(),
  })
  .strict();

const updateTaskSchema = z
  .object({
    id: taskIdSchema,
    expected_revision: z.number().int().min(0).optional(),
    title: titleSchema.optional(),
    description: descriptionSchema.optional(),
    entityType: z.enum(ENTITY_TYPES as [string, ...string[]]).optional(),
    entityId: entityIdSchema.optional(),
    dueDate: dueDateSchema.optional(),
    assignee: assigneeSchema.optional(),
    status: z.enum(TASK_STATUSES as [string, ...string[]]).optional(),
    priority: z.enum(TASK_PRIORITIES as [string, ...string[]]).optional(),
    acknowledgementStage: z.enum(ACKNOWLEDGEMENT_STAGES as [string, ...string[]]).optional(),
    executionStage: z.enum(EXECUTION_STAGES as [string, ...string[]]).nullable().optional(),
    reviewStage: z.enum(REVIEW_STAGES as [string, ...string[]]).nullable().optional(),
    resolutionStage: z.enum(RESOLUTION_STAGES as [string, ...string[]]).nullable().optional(),
    executionEvents: z.array(executionEventSchema).max(50).optional(),
    transitionNote: transitionNoteSchema.optional(),
  })
  .strict()
  .refine(
    (v) =>
      v.title !== undefined ||
      v.description !== undefined ||
      v.entityType !== undefined ||
      v.entityId !== undefined ||
      v.dueDate !== undefined ||
      v.assignee !== undefined ||
      v.status !== undefined ||
      v.priority !== undefined ||
      v.acknowledgementStage !== undefined ||
      v.executionStage !== undefined ||
      v.reviewStage !== undefined ||
      v.resolutionStage !== undefined ||
      (v.executionEvents && v.executionEvents.length > 0) ||
      Boolean(v.transitionNote),
    { message: 'At least one task field must be provided for update' }
  );

function keysEqual(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

async function authorizeTaskCaller(req: any) {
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

  if (apiKeys.some((k) => keysEqual(token, k))) {
    const admin = createClient(supabaseUrl, serviceRoleKey || anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    return {
      status: 200,
      admin,
      orgId: process.env.DEALDESK_PLUGIN_ORGANIZATION_ID || 'org_azre_00001',
      userName: 'API Automation',
      userEmail: null,
    } as const;
  }

  const authClient = createClient(supabaseUrl, serviceRoleKey || anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authErr } = await authClient.auth.getUser(token);
  if (authErr || !authData?.user) {
    return { status: 401, error: 'Invalid or expired session' } as const;
  }

  if (!serviceRoleKey) {
    return {
      status: 500,
      error: 'Server configuration error: SUPABASE_SERVICE_ROLE_KEY is required for task access',
    } as const;
  }

  let orgId = 'org_azre_00001';
  let userName: string | null = null;
  const userEmail: string | null = authData.user.email || null;

  const byId = await authClient
    .from('Users')
    .select('organization_id, name')
    .eq('id', authData.user.id)
    .maybeSingle();

  if (byId.data?.organization_id) {
    orgId = byId.data.organization_id;
    userName = byId.data.name || null;
  } else if (userEmail) {
    const byEmail = await authClient
      .from('Users')
      .select('organization_id, name')
      .eq('email', userEmail)
      .maybeSingle();
    if (byEmail.data?.organization_id) {
      orgId = byEmail.data.organization_id;
      userName = byEmail.data.name || null;
    }
  }

  return {
    status: 200,
    admin: authClient,
    orgId,
    userName: userName || userEmail || 'Team member',
    userEmail,
  } as const;
}

async function verifyTargetEntityExists(
  admin: any,
  orgId: string,
  entityType: string,
  entityId: string
): Promise<boolean> {
  const query = admin
    .from(entityType)
    .select('id')
    .eq('organization_id', orgId)
    .eq('id', entityId)
    .is('pluginArchivedAt', null)
    .limit(1);

  let { data, error } = await query;
  if (error && String(error.message || '').includes('pluginArchivedAt')) {
    const retry = await admin
      .from(entityType)
      .select('id')
      .eq('organization_id', orgId)
      .eq('id', entityId)
      .limit(1);
    data = retry.data;
    error = retry.error;
  }
  if (error) {
    throw new Error(error.message || 'Failed to verify linked CRM record');
  }
  return Array.isArray(data) && data.length === 1;
}

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  const method = String(req.method || 'GET').toUpperCase();
  if (!['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
    return res.status(405).json({ status: 'error', message: 'Method Not Allowed' });
  }

  try {
    const ctx = await authorizeTaskCaller(req);
    if (ctx.status !== 200) {
      return res.status(ctx.status).json({ status: 'error', message: ctx.error });
    }

    const { admin, orgId } = ctx;

    if (method === 'GET') {
      const q = req.query && typeof req.query === 'object' ? req.query : {};
      const includeArchived = q.include_archived === 'true';
      const includeUsers = q.include_users === 'true';

      let taskQuery = admin
        .from('PluginTasks')
        .select('*')
        .eq('organization_id', orgId)
        .order('dueDate', { ascending: true })
        .order('createdAt', { ascending: false })
        .limit(1000);

      if (!includeArchived) {
        taskQuery = taskQuery.is('pluginArchivedAt', null);
      }
      if (typeof q.priority === 'string' && TASK_PRIORITIES.includes(q.priority)) {
        taskQuery = taskQuery.eq('priority', q.priority);
      }
      if (typeof q.entityType === 'string' && ENTITY_TYPES.includes(q.entityType)) {
        taskQuery = taskQuery.eq('entityType', q.entityType);
      }
      if (typeof q.entityId === 'string' && q.entityId.trim()) {
        taskQuery = taskQuery.eq('entityId', q.entityId.trim());
      }
      if (typeof q.assignee === 'string' && q.assignee.trim()) {
        taskQuery = taskQuery.eq('assignee', q.assignee.trim());
      }

      const { data, error } = await taskQuery;
      if (error) {
        return res.status(500).json({ status: 'error', message: error.message || 'Failed to load tasks' });
      }

      let projected = (data || []).map(projectPluginTaskRow);
      projected = projected.filter((t) =>
        matchesPluginTaskFilters(t, {
          ...(typeof q.status === 'string' && TASK_STATUSES.includes(q.status === 'Cancelled' ? 'Canceled' : q.status)
            ? { status: q.status }
            : {}),
          ...(typeof q.acknowledgementStage === 'string'
            ? { acknowledgementStage: q.acknowledgementStage }
            : {}),
          ...(typeof q.executionStage === 'string' ? { executionStage: q.executionStage } : {}),
          ...(typeof q.reviewStage === 'string' ? { reviewStage: q.reviewStage } : {}),
          ...(typeof q.resolutionStage === 'string' ? { resolutionStage: q.resolutionStage } : {}),
        })
      );

      let teamMembers: Array<{ id: string; name: string }> | undefined;
      if (includeUsers) {
        const { data: userRows } = await admin
          .from('Users')
          .select('id, name')
          .eq('organization_id', orgId)
          .order('name', { ascending: true });
        teamMembers = (userRows || [])
          .filter((u: any) => typeof u?.name === 'string' && u.name.trim().length > 0)
          .map((u: any) => ({ id: String(u.id), name: String(u.name).trim() }));
      }

      return res.status(200).json({
        status: 'success',
        data: projected,
        ...(teamMembers !== undefined ? { teamMembers } : {}),
      });
    }

    if (method === 'POST') {
      const parsed = createTaskSchema.safeParse(req.body);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return res.status(400).json({
          status: 'error',
          message: issue?.message || 'Invalid task payload',
        });
      }

      const payload = parsed.data;
      const targetExists = await verifyTargetEntityExists(
        admin,
        orgId,
        payload.entityType,
        payload.entityId
      );
      if (!targetExists) {
        return res.status(404).json({
          status: 'error',
          message: `Linked ${payload.entityType} record was not found in this organization`,
        });
      }

      const rowToInsert = buildCreateTaskPayload({
        payload,
        orgId,
        actorName: ctx.userName || 'Team member',
        actorEmail: ctx.userEmail,
        taskId: randomUUID(),
      });

      let missingOtherTaskDataCol = false;
      let { data, error } = await admin.from('PluginTasks').insert(rowToInsert).select('*').single();

      if (
        error &&
        error.message &&
        error.message.includes(OTHER_TASK_DATA_COL) &&
        error.message.includes('column')
      ) {
        missingOtherTaskDataCol = true;
        const fallbackInsert = { ...rowToInsert };
        delete fallbackInsert[OTHER_TASK_DATA_COL];
        const retry = await admin.from('PluginTasks').insert(fallbackInsert).select('*').single();
        data = retry.data;
        error = retry.error;
      }

      if (error || !data) {
        return res.status(500).json({ status: 'error', message: error?.message || 'Failed to create task' });
      }

      return res.status(201).json({
        status: 'success',
        data: projectPluginTaskRow(data),
        ...(missingOtherTaskDataCol ? { schemaMigrationRequired: true } : {}),
      });
    }

    if (method === 'PATCH' || method === 'PUT') {
      const parsed = updateTaskSchema.safeParse(req.body);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return res.status(400).json({
          status: 'error',
          message: issue?.message || 'Invalid task update payload',
        });
      }

      const { id, expected_revision, transitionNote, executionEvents, ...patchFields } = parsed.data;

      const { data: current, error: loadErr } = await admin
        .from('PluginTasks')
        .select('*')
        .eq('organization_id', orgId)
        .eq('id', id)
        .maybeSingle();

      if (loadErr) {
        return res.status(500).json({ status: 'error', message: loadErr.message || 'Failed to load task' });
      }
      if (!current) {
        return res.status(404).json({ status: 'error', message: 'Task not found' });
      }

      if (expected_revision !== undefined && current.pluginRevision !== expected_revision) {
        return res.status(409).json({
          status: 'error',
          code: 'CONFLICT',
          message: 'This task was updated elsewhere. Refresh and try again.',
        });
      }

      const nextEntityType = patchFields.entityType ?? current.entityType;
      const nextEntityId = patchFields.entityId ?? current.entityId;
      if (patchFields.entityType !== undefined || patchFields.entityId !== undefined) {
        const targetExists = await verifyTargetEntityExists(admin, orgId, nextEntityType, nextEntityId);
        if (!targetExists) {
          return res.status(404).json({
            status: 'error',
            message: `Linked ${nextEntityType} record was not found in this organization`,
          });
        }
      }

      const { dbPatch } = buildUpdateTaskPatch({
        currentRow: current,
        patchFields,
        actorName: ctx.userName || 'Team member',
        actorEmail: ctx.userEmail,
        executionEvents,
        transitionNote: transitionNote ?? null,
      });

      const runUpdate = async (payloadToWrite: Record<string, any>) => {
        let updateQuery = admin
          .from('PluginTasks')
          .update(payloadToWrite)
          .eq('organization_id', orgId)
          .eq('id', id);
        if (expected_revision !== undefined) {
          updateQuery = updateQuery.eq('pluginRevision', expected_revision);
        }
        return updateQuery.select('*').maybeSingle();
      };

      let missingOtherTaskDataCol = false;
      let { data: updated, error: updateErr } = await runUpdate(dbPatch);

      if (
        updateErr &&
        updateErr.message &&
        updateErr.message.includes(OTHER_TASK_DATA_COL) &&
        updateErr.message.includes('column')
      ) {
        missingOtherTaskDataCol = true;
        const fallbackPatch = { ...dbPatch };
        delete fallbackPatch[OTHER_TASK_DATA_COL];
        const retry = await runUpdate(fallbackPatch);
        updated = retry.data;
        updateErr = retry.error;
      }

      if (updateErr) {
        return res.status(500).json({ status: 'error', message: updateErr.message || 'Failed to update task' });
      }
      if (!updated) {
        return res.status(409).json({
          status: 'error',
          code: 'CONFLICT',
          message: 'This task was updated elsewhere. Refresh and try again.',
        });
      }

      return res.status(200).json({
        status: 'success',
        data: projectPluginTaskRow(updated),
        ...(missingOtherTaskDataCol ? { schemaMigrationRequired: true } : {}),
      });
    }

    if (method === 'DELETE') {
      const rawId = req.query?.id ?? req.body?.id;
      const parsedId = taskIdSchema.safeParse(rawId);
      if (!parsedId.success) {
        return res.status(400).json({ status: 'error', message: 'Valid task id is required' });
      }

      const { data: deletedRows, error: delErr } = await admin
        .from('PluginTasks')
        .delete()
        .eq('organization_id', orgId)
        .eq('id', parsedId.data)
        .select('id');

      if (delErr) {
        return res.status(500).json({ status: 'error', message: delErr.message || 'Failed to delete task' });
      }
      if (!deletedRows || deletedRows.length === 0) {
        return res.status(404).json({ status: 'error', message: 'Task not found' });
      }

      return res.status(200).json({ status: 'success', deleted: true, id: parsedId.data });
    }
  } catch (err: any) {
    return res.status(500).json({
      status: 'error',
      message: err?.message || 'Internal server error',
    });
  }
}
