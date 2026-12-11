import { supabase } from './api';
import type {
  PluginTask,
  PluginTaskAcknowledgementStage,
  PluginTaskEntityType,
  PluginTaskExecutionGroup,
  PluginTaskExecutionStage,
  PluginTaskExecutionTrackerEntry,
  PluginTaskPriority,
  PluginTaskResolutionStage,
  PluginTaskReviewStage,
  PluginTaskStatus,
} from '../types';

export interface TaskListFilters {
  status?: PluginTaskStatus;
  priority?: PluginTaskPriority;
  acknowledgementStage?: PluginTaskAcknowledgementStage;
  executionStage?: PluginTaskExecutionStage;
  reviewStage?: PluginTaskReviewStage;
  resolutionStage?: PluginTaskResolutionStage;
  entityType?: PluginTaskEntityType;
  entityId?: string;
  assignee?: string;
  include_archived?: boolean;
  include_users?: boolean;
}

export interface TaskExecutionEventInput {
  id: string;
  at: string;
  group: PluginTaskExecutionGroup;
  decision: string;
  acknowledgementStage?: PluginTaskAcknowledgementStage;
  executionStage?: PluginTaskExecutionStage | null;
  reviewStage?: PluginTaskReviewStage | null;
  resolutionStage?: PluginTaskResolutionStage | null;
  taskStatus?: PluginTaskStatus;
  note?: string | null;
}

export interface CreateTaskInput {
  title: string;
  description?: string | null;
  entityType: PluginTaskEntityType;
  entityId: string;
  dueDate: string;
  assignee?: string | null;
  priority?: PluginTaskPriority;
  acknowledgementStage?: PluginTaskAcknowledgementStage;
  executionStage?: PluginTaskExecutionStage | null;
  reviewStage?: PluginTaskReviewStage | null;
  resolutionStage?: PluginTaskResolutionStage | null;
  executionEvents?: TaskExecutionEventInput[];
  transitionNote?: string | null;
}

export interface UpdateTaskInput {
  id: string;
  expected_revision?: number;
  title?: string;
  description?: string | null;
  entityType?: PluginTaskEntityType;
  entityId?: string;
  dueDate?: string;
  assignee?: string | null;
  status?: PluginTaskStatus;
  priority?: PluginTaskPriority;
  acknowledgementStage?: PluginTaskAcknowledgementStage;
  executionStage?: PluginTaskExecutionStage | null;
  reviewStage?: PluginTaskReviewStage | null;
  resolutionStage?: PluginTaskResolutionStage | null;
  executionEvents?: TaskExecutionEventInput[];
  transitionNote?: string | null;
}

export interface TaskListResponse {
  tasks: PluginTask[];
  teamMembers: Array<{ id: string; name: string }>;
}

export interface TaskMutationResult {
  task: PluginTask;
  schemaMigrationRequired?: boolean;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) {
    throw new Error('Your session has expired. Please sign in again.');
  }
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

async function parseJsonResponse(res: Response) {
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`Unexpected server response (${res.status})`);
  }
  if (!res.ok || json?.status === 'error') {
    throw new Error(json?.message || `Request failed (${res.status})`);
  }
  return json;
}

export const tasksApi = {
  async list(filters: TaskListFilters = {}): Promise<TaskListResponse> {
    const headers = await getAuthHeaders();
    const params = new URLSearchParams();
    if (filters.status) params.set('status', filters.status);
    if (filters.priority) params.set('priority', filters.priority);
    if (filters.acknowledgementStage) params.set('acknowledgementStage', filters.acknowledgementStage);
    if (filters.executionStage) params.set('executionStage', filters.executionStage);
    if (filters.reviewStage) params.set('reviewStage', filters.reviewStage);
    if (filters.resolutionStage) params.set('resolutionStage', filters.resolutionStage);
    if (filters.entityType) params.set('entityType', filters.entityType);
    if (filters.entityId) params.set('entityId', filters.entityId);
    if (filters.assignee) params.set('assignee', filters.assignee);
    if (filters.include_archived) params.set('include_archived', 'true');
    if (filters.include_users !== false) params.set('include_users', 'true');

    const qs = params.toString();
    const res = await fetch(`/api/tasks${qs ? `?${qs}` : ''}`, {
      method: 'GET',
      headers,
    });
    const json = await parseJsonResponse(res);
    return {
      tasks: Array.isArray(json?.data) ? json.data : [],
      teamMembers: Array.isArray(json?.teamMembers) ? json.teamMembers : [],
    };
  },

  async create(input: CreateTaskInput): Promise<TaskMutationResult> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/tasks', {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
    });
    const json = await parseJsonResponse(res);
    return {
      task: json.data,
      schemaMigrationRequired: Boolean(json?.schemaMigrationRequired),
    };
  },

  async update(input: UpdateTaskInput): Promise<TaskMutationResult> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/tasks', {
      method: 'PATCH',
      headers,
      body: JSON.stringify(input),
    });
    const json = await parseJsonResponse(res);
    return {
      task: json.data,
      schemaMigrationRequired: Boolean(json?.schemaMigrationRequired),
    };
  },

  async delete(id: string): Promise<void> {
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/tasks?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers,
    });
    await parseJsonResponse(res);
  },
};

export type { PluginTaskExecutionTrackerEntry };
