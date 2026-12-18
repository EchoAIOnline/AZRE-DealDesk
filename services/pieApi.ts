import { supabase } from './api';
import type {
  DeedRecord,
  DeedRole,
  DeveloperLifecycleStatus,
  DeveloperReviewItem,
  JurisdictionConfigOverride,
  OwnershipChainSummary,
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
    options: { limitPerSource?: number; daysBack?: number; exhaustDateRange?: boolean; customArcgisUrl?: string } = {}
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
    options: { limitPerSource?: number; daysBack?: number; exhaustDateRange?: boolean } = {}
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

  async getDeeds(filters: {
    jurisdictionId?: string;
    parcelId?: string;
    address?: string;
    search?: string;
  } = {}): Promise<{ persistenceMode: 'supabase' | 'session_cache'; deeds: DeedRecord[] }> {
    const headers = await getAuthHeaders();
    const params = new URLSearchParams();
    if (filters.jurisdictionId && filters.jurisdictionId !== 'all') params.set('jurisdictionId', filters.jurisdictionId);
    if (filters.parcelId) params.set('parcelId', filters.parcelId);
    if (filters.address) params.set('address', filters.address);
    if (filters.search) params.set('search', filters.search);
    const qs = params.toString();
    const res = await fetch(`/api/pie/deeds${qs ? `?${qs}` : ''}`, { method: 'GET', headers });
    return parseJsonResponse(res);
  },

  async saveDeed(payload: {
    jurisdictionId: string;
    parcelId: string;
    address: string;
    instrumentNumber: string;
    deedType: string;
    grantor: string;
    grantee: string;
    recordingDate?: string | null;
    saleDate?: string | null;
    salePrice?: number | null;
    role?: DeedRole;
    sourceName?: string;
    sourceUrl?: string;
    verificationStatus?: 'verified' | 'imported' | 'unverified';
    notes?: string;
  }): Promise<{ persistenceMode: 'supabase' | 'session_cache'; deed: DeedRecord }> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/pie/deeds', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    return parseJsonResponse(res);
  },

  async importDeedFile(
    jurisdictionId: string,
    fileName: string,
    base64Content: string
  ): Promise<{ persistenceMode: 'supabase' | 'session_cache'; importedCount: number; deeds: DeedRecord[] }> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/pie/import-deeds', {
      method: 'POST',
      headers,
      body: JSON.stringify({ jurisdictionId, fileName, base64Content }),
    });
    return parseJsonResponse(res);
  },

  async getOwnershipChain(query: {
    jurisdictionId?: string;
    parcelId?: string;
    address?: string;
  }): Promise<OwnershipChainSummary> {
    const headers = await getAuthHeaders();
    const params = new URLSearchParams();
    if (query.jurisdictionId) params.set('jurisdictionId', query.jurisdictionId);
    if (query.parcelId) params.set('parcelId', query.parcelId);
    if (query.address) params.set('address', query.address);
    const res = await fetch(`/api/pie/ownership-chain?${params.toString()}`, { method: 'GET', headers });
    return parseJsonResponse(res);
  },

  async lookupCobbInspections(query: { address?: string; parcelId?: string }): Promise<{
    parcel: Record<string, any> | null;
    inspections: Array<{
      permitNo: string;
      subType: string;
      inspectionType: string;
      status: string;
      resultDate: string | null;
      address: string;
    }>;
    permitsSummary: Array<{
      permitNo: string;
      subType: string;
      inspectionCount: number;
      firstDate: string | null;
      lastDate: string | null;
      passedFinal: boolean;
      statuses: string[];
    }>;
    note: string;
  }> {
    const headers = await getAuthHeaders();
    const params = new URLSearchParams();
    if (query.address) params.set('address', query.address);
    if (query.parcelId) params.set('parcelId', query.parcelId);
    const res = await fetch(`/api/pie/cobb-inspections?${params.toString()}`, { method: 'GET', headers });
    return parseJsonResponse(res);
  },

  async getReviews(
    status: 'pending' | 'approved' | 'rejected' | 'all' = 'all'
  ): Promise<{ persistenceMode: 'supabase' | 'session_cache'; reviews: DeveloperReviewItem[] }> {
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/pie/reviews?status=${status}`, { method: 'GET', headers });
    return parseJsonResponse(res);
  },

  async submitReview(payload: {
    developerKey: string;
    developerName: string;
    lifecycleStatus?: DeveloperLifecycleStatus;
    associatedLlcs?: string[];
    principals?: string[];
    matchedBuyerId?: string | null;
    matchedBuyerName?: string | null;
    suggestedProjects?: DeveloperReviewItem['suggestedProjects'];
    missingContactFields?: string[];
    missingCriteriaFields?: string[];
    evidence?: string[];
    notes?: string;
  }): Promise<{ persistenceMode: 'supabase' | 'session_cache'; review: DeveloperReviewItem }> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/pie/reviews', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    return parseJsonResponse(res);
  },

  async decideReview(payload: {
    id: string;
    decision: 'approved' | 'rejected' | 'pending';
    lifecycleStatus?: DeveloperLifecycleStatus;
    associatedLlcs?: string[];
    principals?: string[];
    matchedBuyerId?: string | null;
    matchedBuyerName?: string | null;
    notes?: string;
  }): Promise<{ persistenceMode: 'supabase' | 'session_cache'; review: DeveloperReviewItem }> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/pie/reviews', {
      method: 'PATCH',
      headers,
      body: JSON.stringify(payload),
    });
    return parseJsonResponse(res);
  },
};
