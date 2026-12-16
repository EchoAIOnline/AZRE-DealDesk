import { supabase } from './api';
import type {
  JurisdictionConfigOverride,
  PermitEvent,
  PermitRecord,
  PieOverviewResponse,
  ScrapeRunRecord,
} from '../shared/pieTypes';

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

async function parseJsonResponse<T>(res: Response): Promise<T> {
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
  return json.data as T;
}

export const pieApi = {
  async getOverview(): Promise<PieOverviewResponse> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/pie/overview', { method: 'GET', headers });
    return parseJsonResponse<PieOverviewResponse>(res);
  },

  async queryPermits(filters: {
    jurisdictionId?: string;
    category?: string;
    search?: string;
    limit?: number;
  } = {}): Promise<{
    persistenceMode: 'supabase' | 'session_cache';
    permits: PermitRecord[];
    events: PermitEvent[];
    runs: ScrapeRunRecord[];
  }> {
    const headers = await getAuthHeaders();
    const params = new URLSearchParams();
    if (filters.jurisdictionId && filters.jurisdictionId !== 'all') {
      params.set('jurisdictionId', filters.jurisdictionId);
    }
    if (filters.category && filters.category !== 'all') {
      params.set('category', filters.category);
    }
    if (filters.search) {
      params.set('search', filters.search);
    }
    if (filters.limit) {
      params.set('limit', String(filters.limit));
    }
    const qs = params.toString();
    const res = await fetch(`/api/pie/permits${qs ? `?${qs}` : ''}`, {
      method: 'GET',
      headers,
    });
    return parseJsonResponse(res);
  },

  async collectSingle(
    jurisdictionId: string,
    options: { limitPerSource?: number; daysBack?: number; customArcgisUrl?: string } = {}
  ): Promise<{ run: ScrapeRunRecord; persistenceMode: 'supabase' | 'session_cache' }> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/pie/collect', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        mode: 'single',
        jurisdictionId,
        ...options,
      }),
    });
    return parseJsonResponse(res);
  },

  async collectBatch(
    jurisdictionIds?: string[],
    options: { limitPerSource?: number; daysBack?: number } = {}
  ): Promise<{ runs: ScrapeRunRecord[]; persistenceMode: 'supabase' | 'session_cache' }> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/pie/collect', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        mode: 'batch',
        ...(jurisdictionIds ? { jurisdictionIds } : {}),
        ...options,
      }),
    });
    return parseJsonResponse(res);
  },

  async importFile(
    jurisdictionId: string,
    fileName: string,
    base64Content: string
  ): Promise<{ run: ScrapeRunRecord; persistenceMode: 'supabase' | 'session_cache' }> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/pie/import', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jurisdictionId,
        fileName,
        base64Content,
      }),
    });
    return parseJsonResponse(res);
  },

  async saveConfig(
    config: JurisdictionConfigOverride
  ): Promise<{ persistenceMode: 'supabase' | 'session_cache'; config: JurisdictionConfigOverride }> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/pie/config', {
      method: 'POST',
      headers,
      body: JSON.stringify(config),
    });
    return parseJsonResponse(res);
  },
};
