import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Award,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Filter,
  HardHat,
  History,
  Home,
  Layers,
  Loader2,
  MapPin,
  Phone,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Buyer, BuyerProject, Deal } from '../../types';
import {
  BuyerMatchCandidate,
  DeveloperBuyerMatch,
  DeveloperProfile,
  JURISDICTION_DEFINITIONS,
  PERMIT_CATEGORIES,
  PermitEvent,
  PermitRecord,
  PieOverviewResponse,
  ScrapeRunRecord,
  computeDeveloperProfiles,
  getPermitDisplayDeveloper,
  normalizeAddressForMatch,
  normalizeEntityKey,
} from '../../shared/pieTypes';
import { pieApi } from '../../services/pieApi';
import { PieMetroMap } from './PieMetroMap';
import { AddToProjectTrackerModal } from './AddToProjectTrackerModal';

interface AzrePieEngineProps {
  deals?: Deal[];
  buyers?: Buyer[];
  onViewDeal?: (deal: Deal) => void;
  onUpdateBuyer?: (id: string | number, updates: Partial<Buyer>) => void | Promise<void>;
  onViewBuyer?: (buyer: Buyer) => void;
}

type PieTab = 'overview' | 'feed' | 'developers' | 'collectors' | 'events' | 'setup';
type TimeframeOption = '30d' | '6m' | '12m' | 'all';
type QuickFilter = 'all' | 'luxury' | 'new_construction' | 'demolition' | 'land_disturbance' | 'co';
type InspectorTab = 'details' | 'timeline' | 'developer' | 'property';
type DeveloperFilterMode = 'all' | 'luxury' | 'matched' | 'repeat';

const PIE_SQL_SNIPPET = `-- Run in Supabase SQL Editor (isolated from Deals & Google Sheets)
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS public.pie_permits (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    organization_id TEXT NOT NULL DEFAULT 'org_azre_00001',
    jurisdiction_id TEXT NOT NULL,
    jurisdiction_name TEXT NOT NULL,
    permit_number TEXT NOT NULL,
    address TEXT NOT NULL,
    normalized_address TEXT NOT NULL DEFAULT '',
    city TEXT,
    state TEXT DEFAULT 'GA',
    zip TEXT,
    parcel_id TEXT,
    subdivision TEXT,
    lot TEXT,
    raw_type TEXT NOT NULL DEFAULT '',
    raw_subtype TEXT,
    work_description TEXT,
    occupancy_type TEXT,
    categories JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL DEFAULT 'Unknown',
    inspection_status TEXT,
    applied_date DATE,
    issued_date DATE,
    final_inspection_date DATE,
    co_date DATE,
    status_date DATE,
    valuation NUMERIC,
    sqft INTEGER,
    applicant_name TEXT,
    owner_name TEXT,
    developer_company TEXT,
    contractor_name TEXT,
    contractor_phone TEXT,
    contractor_email TEXT,
    is_luxury_candidate BOOLEAN NOT NULL DEFAULT false,
    luxury_reason TEXT,
    source_type TEXT NOT NULL DEFAULT 'arcgis',
    source_url TEXT,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    raw_attributes JSONB DEFAULT '{}'::jsonb,
    last_seen_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT pie_permits_org_jur_num_unique UNIQUE (organization_id, jurisdiction_id, permit_number)
);

ALTER TABLE public.pie_permits ADD COLUMN IF NOT EXISTS owner_name TEXT;
ALTER TABLE public.pie_permits ADD COLUMN IF NOT EXISTS developer_company TEXT;
ALTER TABLE public.pie_permits ADD COLUMN IF NOT EXISTS contractor_email TEXT;
ALTER TABLE public.pie_permits ADD COLUMN IF NOT EXISTS is_luxury_candidate BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.pie_permits ADD COLUMN IF NOT EXISTS luxury_reason TEXT;

CREATE TABLE IF NOT EXISTS public.pie_permit_events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    organization_id TEXT NOT NULL DEFAULT 'org_azre_00001',
    permit_id UUID REFERENCES public.pie_permits(id) ON DELETE CASCADE,
    jurisdiction_id TEXT NOT NULL,
    jurisdiction_name TEXT NOT NULL,
    permit_number TEXT NOT NULL,
    address TEXT NOT NULL,
    event_type TEXT NOT NULL,
    previous_value TEXT,
    new_value TEXT NOT NULL,
    details TEXT,
    occurred_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.pie_scrape_runs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    organization_id TEXT NOT NULL DEFAULT 'org_azre_00001',
    jurisdiction_id TEXT NOT NULL,
    jurisdiction_name TEXT NOT NULL,
    source_type TEXT NOT NULL,
    status TEXT NOT NULL,
    records_fetched INTEGER NOT NULL DEFAULT 0,
    records_upserted INTEGER NOT NULL DEFAULT 0,
    events_detected INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    message TEXT,
    started_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    finished_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.pie_jurisdiction_configs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    organization_id TEXT NOT NULL DEFAULT 'org_azre_00001',
    jurisdiction_id TEXT NOT NULL,
    custom_arcgis_url TEXT,
    enabled BOOLEAN NOT NULL DEFAULT true,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT pie_configs_org_jur_unique UNIQUE (organization_id, jurisdiction_id)
);`;

function isSafeHttpsUrl(url: string | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function formatCurrency(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(val);
}

function formatDateShort(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  return dateStr.slice(0, 10);
}

function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return 'Never run';
  const diffMs = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diffMs)) return '—';
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function csvEscape(val: unknown): string {
  if (val === null || val === undefined) return '';
  const s = String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function getPermitEffectiveDate(p: PermitRecord): string {
  return p.issuedDate || p.appliedDate || p.coDate || p.statusDate || p.updatedAt || '';
}

function getMilestoneStage(p: PermitRecord): {
  issued: boolean;
  inspections: boolean;
  co: boolean;
  complete: boolean;
} {
  const st = `${p.status || ''} ${p.inspectionStatus || ''}`.toLowerCase();
  const co = Boolean(p.coDate || p.categories.includes('Certificates of occupancy') || /\b(c\/o|certificate of occupancy|coo)\b/.test(st));
  const complete = Boolean(
    co ||
      p.finalInspectionDate ||
      /\b(complete|completed|closed|finaled)\b/.test(st)
  );
  const inspections = Boolean(
    complete ||
      p.inspectionStatus ||
      p.categories.includes('Construction inspection records') ||
      p.categories.includes('Final building inspections') ||
      /\b(inspect|framing|rough|slab|foundation)\b/.test(st)
  );
  const issued = Boolean(
    inspections ||
      p.issuedDate ||
      p.categories.includes('Issued building permits') ||
      /\b(issued|active|approved|open|in progress)\b/.test(st)
  );
  return { issued, inspections, co, complete };
}

function MilestoneDots({ permit }: { permit: PermitRecord }) {
  const m = getMilestoneStage(permit);
  const steps = [
    { done: m.issued, label: 'Issued' },
    { done: m.inspections, label: 'Inspections' },
    { done: m.co, label: 'CO' },
    { done: m.complete, label: 'Complete' },
  ];
  return (
    <div className="inline-flex items-center gap-1" title="Issued · Inspections · CO · Complete">
      {steps.map((s) => (
        <span
          key={s.label}
          title={`${s.label}: ${s.done ? 'Reached' : 'Pending'}`}
          className={`w-3.5 h-3.5 rounded-full flex items-center justify-center border text-[9px] ${
            s.done
              ? 'bg-emerald-500 border-emerald-500 text-white'
              : 'border-gray-300 dark:border-gray-600 text-transparent'
          }`}
        >
          {s.done ? <Check size={9} strokeWidth={3} /> : null}
        </span>
      ))}
    </div>
  );
}

export const AzrePieEngine: React.FC<AzrePieEngineProps> = ({
  deals = [],
  buyers = [],
  onViewDeal,
  onUpdateBuyer,
  onViewBuyer,
}) => {
  const [activeTab, setActiveTab] = useState<PieTab>('overview');
  const [timeframe, setTimeframe] = useState<TimeframeOption>('6m');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');

  const [overview, setOverview] = useState<PieOverviewResponse | null>(null);
  const [permits, setPermits] = useState<PermitRecord[]>([]);
  const [events, setEvents] = useState<PermitEvent[]>([]);
  const [runs, setRuns] = useState<ScrapeRunRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedJurisdiction, setSelectedJurisdiction] = useState<string>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [minValuation, setMinValuation] = useState<string>('0');
  const [onlyMatchedBuyers, setOnlyMatchedBuyers] = useState(false);
  const [onlyMatchedProperties, setOnlyMatchedProperties] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 25;

  // Developer tab state
  const [devSearch, setDevSearch] = useState('');
  const [devFilterMode, setDevFilterMode] = useState<DeveloperFilterMode>('all');
  const [devJurisdictionFilter, setDevJurisdictionFilter] = useState('all');
  const [selectedDeveloperKey, setSelectedDeveloperKey] = useState<string | null>(null);

  // Selected permit & inspector drawer
  const [selectedPermit, setSelectedPermit] = useState<PermitRecord | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('details');
  const [trackerModalPermit, setTrackerModalPermit] = useState<PermitRecord | null>(null);

  // Collection & Import state
  const [isBatchCollecting, setIsBatchCollecting] = useState(false);
  const [collectingJurisdictionId, setCollectingJurisdictionId] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<{
    tone: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  // Brookhaven / Custom ArcGIS URL input
  const [brookhavenUrlInput, setBrookhavenUrlInput] = useState('');
  const [savingConfigId, setSavingConfigId] = useState<string | null>(null);

  // Manual file import state
  const [importJurisdictionId, setImportJurisdictionId] = useState<string>('sandy-springs');
  const [isImporting, setIsImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [copiedSql, setCopiedSql] = useState(false);

  // Buyer lookup map
  const buyerById = useMemo(() => {
    const map = new Map<string, Buyer>();
    for (const b of buyers) {
      map.set(String(b.id), b);
    }
    return map;
  }, [buyers]);

  const buyerMatchCandidates = useMemo<BuyerMatchCandidate[]>(
    () =>
      buyers.map((b) => ({
        id: String(b.id),
        name: b.name || '',
        companyName: b.companyName || '',
        phone: b.phone || '',
        email: b.email || '',
      })),
    [buyers]
  );

  // Read-only lookup map of existing property addresses in DealDesk (never mutates Deals or Sheets)
  const existingDealByAddress = useMemo(() => {
    const map = new Map<string, Deal>();
    for (const d of deals) {
      const norm = normalizeAddressForMatch(d.address);
      if (norm && !map.has(norm)) {
        map.set(norm, d);
      }
      const streetOnly = normalizeAddressForMatch(String(d.address || '').split(',')[0]);
      if (streetOnly && !map.has(streetOnly)) {
        map.set(streetOnly, d);
      }
    }
    return map;
  }, [deals]);

  const findMatchedDeal = useCallback(
    (permit: PermitRecord): Deal | undefined => {
      const full = existingDealByAddress.get(permit.normalizedAddress);
      if (full) return full;
      const streetOnly = normalizeAddressForMatch(permit.address.split(',')[0]);
      return streetOnly ? existingDealByAddress.get(streetOnly) : undefined;
    },
    [existingDealByAddress]
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, data] = await Promise.all([
        pieApi.getOverview(),
        pieApi.queryPermits({ limit: 1000 }),
      ]);
      setOverview(ov);
      setPermits(data.permits);
      setEvents(data.events);
      setRuns(data.runs);

      const bh = ov.jurisdictions.find((j) => j.id === 'brookhaven');
      if (bh?.customArcgisUrl) {
        setBrookhavenUrlInput(bh.customArcgisUrl);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load AZRE PIE data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Timeframe-scoped permits
  const timeframePermits = useMemo(() => {
    if (timeframe === 'all') return permits;
    const days = timeframe === '30d' ? 30 : timeframe === '6m' ? 183 : 365;
    const cutoff = Date.now() - days * 86400000;
    return permits.filter((p) => {
      const ds = getPermitEffectiveDate(p);
      if (!ds) return true;
      const t = new Date(ds).getTime();
      return Number.isNaN(t) || t >= cutoff;
    });
  }, [permits, timeframe]);

  // Compute Developer Intelligence profiles & Buyer DB matching deterministically
  const developerProfiles = useMemo(
    () => computeDeveloperProfiles(timeframePermits, buyerMatchCandidates),
    [timeframePermits, buyerMatchCandidates]
  );

  const developerByKey = useMemo(() => {
    const map = new Map<string, DeveloperProfile>();
    for (const dp of developerProfiles) {
      map.set(dp.developerKey, dp);
    }
    return map;
  }, [developerProfiles]);

  const getMatchedBuyersForPermit = useCallback(
    (permit: PermitRecord): DeveloperBuyerMatch[] => {
      const key = normalizeEntityKey(getPermitDisplayDeveloper(permit));
      if (!key) return [];
      return developerByKey.get(key)?.matchedBuyers || [];
    },
    [developerByKey]
  );

  // Set default selected permit for Overview inspector when data loads
  useEffect(() => {
    if (permits.length > 0 && !selectedPermit) {
      const luxuryOrNew =
        permits.find((p) => p.isLuxuryCandidate) ||
        permits.find((p) => p.categories.includes('New residential single-family construction')) ||
        permits[0];
      setSelectedPermit(luxuryOrNew);
    }
  }, [permits, selectedPermit]);

  // Set default selected developer when Developers tab opens
  useEffect(() => {
    if (developerProfiles.length > 0 && !selectedDeveloperKey) {
      setSelectedDeveloperKey(developerProfiles[0].developerKey);
    }
  }, [developerProfiles, selectedDeveloperKey]);

  // Distinct status options from loaded permits
  const statusOptions = useMemo(() => {
    const set = new Set<string>();
    for (const p of permits) {
      if (p.status) set.add(p.status);
    }
    return Array.from(set).sort();
  }, [permits]);

  // Filtered permits across Overview & Permit Feed
  const filteredPermits = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const minValNum = Number(minValuation) || 0;

    return timeframePermits.filter((p) => {
      if (quickFilter === 'luxury' && !p.isLuxuryCandidate) return false;
      if (
        quickFilter === 'new_construction' &&
        !p.categories.includes('New residential single-family construction')
      ) {
        return false;
      }
      if (quickFilter === 'demolition' && !p.categories.includes('Residential demolition')) {
        return false;
      }
      if (
        quickFilter === 'land_disturbance' &&
        !p.categories.includes('Residential land disturbance')
      ) {
        return false;
      }
      if (
        quickFilter === 'co' &&
        !p.categories.includes('Certificates of occupancy') &&
        !p.coDate
      ) {
        return false;
      }

      if (selectedJurisdiction !== 'all' && p.jurisdictionId !== selectedJurisdiction) return false;
      if (selectedCategory !== 'all' && !p.categories.includes(selectedCategory as any)) return false;
      if (selectedStatus !== 'all' && p.status !== selectedStatus) return false;
      if (minValNum > 0 && (p.valuation ?? 0) < minValNum) return false;
      if (onlyMatchedBuyers && getMatchedBuyersForPermit(p).length === 0) return false;
      if (onlyMatchedProperties && !findMatchedDeal(p)) return false;

      if (q) {
        const hay = [
          p.permitNumber,
          p.address,
          p.jurisdictionName,
          p.rawType,
          p.rawSubtype,
          p.status,
          p.parcelId,
          p.developerCompany,
          p.contractorName,
          p.applicantName,
          p.ownerName,
          p.workDescription,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    timeframePermits,
    quickFilter,
    selectedJurisdiction,
    selectedCategory,
    selectedStatus,
    minValuation,
    onlyMatchedBuyers,
    onlyMatchedProperties,
    searchQuery,
    findMatchedDeal,
    getMatchedBuyersForPermit,
  ]);

  useEffect(() => {
    setCurrentPage(1);
  }, [
    timeframe,
    quickFilter,
    selectedJurisdiction,
    selectedCategory,
    selectedStatus,
    minValuation,
    onlyMatchedBuyers,
    onlyMatchedProperties,
    searchQuery,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredPermits.length / pageSize));
  const pagedPermits = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredPermits.slice(start, start + pageSize);
  }, [filteredPermits, currentPage]);

  // Overview KPI Summary & Quick Tab Counts
  const kpiStats = useMemo(() => {
    let newConstruction = 0;
    let luxuryCandidates = 0;
    let demolition = 0;
    let landDisturbance = 0;
    let coCount = 0;
    const activeJurisdictions = new Set<string>();

    for (const p of timeframePermits) {
      activeJurisdictions.add(p.jurisdictionId);
      if (p.categories.includes('New residential single-family construction')) newConstruction++;
      if (p.isLuxuryCandidate) luxuryCandidates++;
      if (p.categories.includes('Residential demolition')) demolition++;
      if (p.categories.includes('Residential land disturbance')) landDisturbance++;
      if (p.categories.includes('Certificates of occupancy') || p.coDate) coCount++;
    }

    return {
      totalPermits: timeframePermits.length,
      newConstruction,
      luxuryCandidates,
      demolition,
      landDisturbance,
      coCount,
      uniqueDevelopers: developerProfiles.length,
      matchedDevelopers: developerProfiles.filter((d) => d.matchedBuyers.length > 0).length,
      activeJurisdictionCount: activeJurisdictions.size,
    };
  }, [timeframePermits, developerProfiles]);

  // Jurisdiction horizontal breakdown
  const jurisdictionBreakdown = useMemo(() => {
    const counts = new Map<string, { id: string; name: string; count: number }>();
    for (const p of timeframePermits) {
      const existing = counts.get(p.jurisdictionId);
      if (existing) {
        existing.count++;
      } else {
        counts.set(p.jurisdictionId, {
          id: p.jurisdictionId,
          name: p.jurisdictionName.replace(/^City of\s+/i, ''),
          count: 1,
        });
      }
    }
    const sorted = Array.from(counts.values()).sort((a, b) => b.count - a.count);
    const top8 = sorted.slice(0, 8);
    const othersCount = sorted.slice(8).reduce((s, x) => s + x.count, 0);
    const maxCount = Math.max(1, top8[0]?.count || 1, othersCount);
    return { top8, othersCount, othersJurCount: Math.max(0, sorted.length - 8), maxCount };
  }, [timeframePermits]);

  // Monthly Construction Trends for Recharts AreaChart
  const trendSeries = useMemo(() => {
    const buckets = new Map<
      string,
      { monthKey: string; label: string; newConstruction: number; luxury: number; total: number }
    >();
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    for (const p of timeframePermits) {
      const d = getPermitEffectiveDate(p).slice(0, 7); // YYYY-MM
      if (!/^\d{4}-\d{2}$/.test(d)) continue;
      const monthIdx = parseInt(d.slice(5, 7), 10) - 1;
      const label = `${monthNames[monthIdx] || d.slice(5, 7)} '${d.slice(2, 4)}`;
      let entry = buckets.get(d);
      if (!entry) {
        entry = { monthKey: d, label, newConstruction: 0, luxury: 0, total: 0 };
        buckets.set(d, entry);
      }
      entry.total++;
      if (p.categories.includes('New residential single-family construction')) {
        entry.newConstruction++;
      }
      if (p.isLuxuryCandidate) {
        entry.luxury++;
      }
    }

    return Array.from(buckets.values())
      .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
      .slice(-12);
  }, [timeframePermits]);

  // Filtered Developers for Developers Tab
  const filteredDevelopers = useMemo(() => {
    const q = devSearch.trim().toLowerCase();
    return developerProfiles.filter((d) => {
      if (devFilterMode === 'luxury' && d.luxuryCount === 0) return false;
      if (devFilterMode === 'matched' && d.matchedBuyers.length === 0) return false;
      if (devFilterMode === 'repeat' && d.totalProjects < 2) return false;
      if (
        devJurisdictionFilter !== 'all' &&
        !d.permits.some((p) => p.jurisdictionId === devJurisdictionFilter)
      ) {
        return false;
      }
      if (q) {
        const hay = [
          d.displayName,
          d.companyName,
          ...d.contractors,
          ...d.applicants,
          ...d.owners,
          ...d.phones,
          ...d.emails,
          ...d.matchedBuyers.map((m) => `${m.buyerName} ${m.companyName}`),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [developerProfiles, devFilterMode, devJurisdictionFilter, devSearch]);

  const activeDeveloper = useMemo(
    () =>
      filteredDevelopers.find((d) => d.developerKey === selectedDeveloperKey) ||
      filteredDevelopers[0] ||
      null,
    [filteredDevelopers, selectedDeveloperKey]
  );

  const filteredEvents = useMemo(() => {
    return events.filter((e) => {
      if (selectedJurisdiction !== 'all' && e.jurisdictionId !== selectedJurisdiction) return false;
      if (selectedCategory !== 'all' && e.eventType !== selectedCategory) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        return `${e.permitNumber} ${e.address} ${e.jurisdictionName} ${e.details || ''}`
          .toLowerCase()
          .includes(q);
      }
      return true;
    });
  }, [events, selectedJurisdiction, selectedCategory, searchQuery]);

  const handleCollectAllLive = async () => {
    setIsBatchCollecting(true);
    setBannerMessage(null);
    try {
      const res = await pieApi.collectBatch(undefined, { limitPerSource: 75, daysBack: 30 });
      const totalUpserted = res.runs.reduce((sum, r) => sum + r.recordsUpserted, 0);
      const totalEvents = res.runs.reduce((sum, r) => sum + r.eventsDetected, 0);
      const successCount = res.runs.filter(
        (r) => r.status === 'success' || r.status === 'partial'
      ).length;
      setBannerMessage({
        tone: totalUpserted > 0 ? 'success' : 'warning',
        text: `Collected ${totalUpserted.toLocaleString()} permits across ${successCount} of ${res.runs.length} automated sources (${totalEvents} new status/milestone events).`,
      });
      await loadAll();
    } catch (err: any) {
      setBannerMessage({
        tone: 'error',
        text: err?.message || 'Batch collection failed.',
      });
    } finally {
      setIsBatchCollecting(false);
    }
  };

  const handleCollectSingle = async (jurisdictionId: string) => {
    setCollectingJurisdictionId(jurisdictionId);
    setBannerMessage(null);
    try {
      const res = await pieApi.collectSingle(jurisdictionId, {
        limitPerSource: 100,
        daysBack: 30,
        ...(jurisdictionId === 'brookhaven' && brookhavenUrlInput.trim()
          ? { customArcgisUrl: brookhavenUrlInput.trim() }
          : {}),
      });
      const r = res.run;
      setBannerMessage({
        tone: r.status === 'error' ? 'error' : r.status === 'worker_required' ? 'warning' : 'success',
        text: `${r.jurisdictionName}: ${r.recordsUpserted} upserted, ${r.eventsDetected} events (${r.message || r.status}).`,
      });
      await loadAll();
    } catch (err: any) {
      setBannerMessage({
        tone: 'error',
        text: err?.message || 'Collection failed.',
      });
    } finally {
      setCollectingJurisdictionId(null);
    }
  };

  const handleSaveBrookhavenUrl = async () => {
    setSavingConfigId('brookhaven');
    setBannerMessage(null);
    try {
      await pieApi.saveConfig({
        jurisdictionId: 'brookhaven',
        customArcgisUrl: brookhavenUrlInput.trim(),
        enabled: true,
      });
      setBannerMessage({
        tone: 'success',
        text: 'Brookhaven FeatureServer query URL saved.',
      });
      await loadAll();
    } catch (err: any) {
      setBannerMessage({
        tone: 'error',
        text: err?.message || 'Could not save Brookhaven URL.',
      });
    } finally {
      setSavingConfigId(null);
    }
  };

  const handleFileUpload = async (file: File) => {
    setIsImporting(true);
    setBannerMessage(null);
    try {
      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = '';
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      const base64 = btoa(binary);
      const res = await pieApi.importFile(importJurisdictionId, file.name, base64);
      setBannerMessage({
        tone: res.run.recordsUpserted > 0 ? 'success' : 'warning',
        text: `${res.run.jurisdictionName}: ${res.run.message || `Imported ${res.run.recordsUpserted} permits.`}`,
      });
      await loadAll();
      setActiveTab('overview');
    } catch (err: any) {
      setBannerMessage({
        tone: 'error',
        text: err?.message || 'File import failed.',
      });
    } finally {
      setIsImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'Jurisdiction',
      'Permit Number',
      'Address',
      'City',
      'Zip',
      'Parcel ID',
      'Categories',
      'Raw Type',
      'Status',
      'Luxury Candidate',
      'Luxury Reason',
      'Applied Date',
      'Issued Date',
      'Final Inspection Date',
      'CO Date',
      'Valuation',
      'SqFt',
      'Developer Company',
      'Contractor',
      'Applicant',
      'Owner',
      'Phone',
      'Email',
      'Matched Buyers',
      'Source Type',
      'Source URL',
    ];
    const lines = [
      headers.join(','),
      ...filteredPermits.map((p) => {
        const matchedB = getMatchedBuyersForPermit(p)
          .map((m) => (m.companyName ? `${m.companyName} (${m.buyerName})` : m.buyerName))
          .join(' | ');
        return [
          p.jurisdictionName,
          p.permitNumber,
          p.address,
          p.city || '',
          p.zip || '',
          p.parcelId || '',
          p.categories.join(' | '),
          p.rawType,
          p.status,
          p.isLuxuryCandidate ? 'Yes' : 'No',
          p.luxuryReason || '',
          p.appliedDate || '',
          p.issuedDate || '',
          p.finalInspectionDate || '',
          p.coDate || '',
          p.valuation ?? '',
          p.sqft ?? '',
          p.developerCompany || '',
          p.contractorName || '',
          p.applicantName || '',
          p.ownerName || '',
          p.contractorPhone || '',
          p.contractorEmail || '',
          matchedB,
          p.sourceType,
          p.sourceUrl || '',
        ]
          .map(csvEscape)
          .join(',');
      }),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `azre-pie-permits-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(PIE_SQL_SNIPPET);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 2000);
    } catch {
      // Clipboard fallback not critical
    }
  };

  const handleAddProjectToBuyer = async (buyer: Buyer, project: BuyerProject) => {
    if (!onUpdateBuyer) {
      throw new Error('Buyer Database update handler is unavailable.');
    }
    const updatedTracker = [project, ...(buyer.projectTracker || [])];
    await onUpdateBuyer(buyer.id, { projectTracker: updatedTracker });
    setBannerMessage({
      tone: 'success',
      text: `Added ${project.address} (${project.status}) to ${buyer.companyName || buyer.name}'s Project Tracker.`,
    });
  };

  const jurisdictions =
    overview?.jurisdictions ||
    JURISDICTION_DEFINITIONS.map((j) => ({
      ...j,
      permitCount: 0,
      lastRun: null,
      enabled: true,
    }));

  const matchedDealsCount = useMemo(
    () => timeframePermits.filter((p) => Boolean(findMatchedDeal(p))).length,
    [timeframePermits, findMatchedDeal]
  );

  const openDeveloperDossier = (permit: PermitRecord) => {
    const key = normalizeEntityKey(getPermitDisplayDeveloper(permit));
    if (key) {
      setSelectedDeveloperKey(key);
      setActiveTab('developers');
    }
  };

  const selectedPermitDevProfile = useMemo(() => {
    if (!selectedPermit) return null;
    const key = normalizeEntityKey(getPermitDisplayDeveloper(selectedPermit));
    return key ? developerByKey.get(key) || null : null;
  }, [selectedPermit, developerByKey]);

  const selectedPermitMatchedBuyers = useMemo(
    () => (selectedPermit ? getMatchedBuyersForPermit(selectedPermit) : []),
    [selectedPermit, getMatchedBuyersForPermit]
  );

  const selectedPermitMilestones = useMemo(
    () => (selectedPermit ? getMilestoneStage(selectedPermit) : null),
    [selectedPermit]
  );

  return (
    <div className="w-full h-full flex flex-col bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-gray-100">
      {/* Top Bar */}
      <div className="px-6 py-3.5 bg-white dark:bg-[#172235] border-b border-gray-200 dark:border-gray-700 flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <h1 className="text-base sm:text-lg font-bold tracking-tight text-gray-900 dark:text-white whitespace-nowrap">
              AZRE Permit Intelligence Engine (PIE)
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums">
            <span>Luxury Residential Infill & Developer Intelligence across 16 Metro Atlanta Jurisdictions</span>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setActiveTab('setup')}
              className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
            >
              {overview?.persistenceMode === 'supabase'
                ? 'Storage: Supabase Active'
                : 'Storage: Session Cache (Setup SQL)'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredPermits.length === 0}
            className="px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-300 dark:border-gray-600 bg-white dark:bg-[#0B1220] text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-40 transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download size={13} />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleCollectAllLive}
            disabled={isBatchCollecting}
            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60 transition-colors flex items-center gap-1.5 whitespace-nowrap shadow-sm"
          >
            {isBatchCollecting ? (
              <>
                <Loader2 size={13} className="animate-spin" />
                Collecting Live...
              </>
            ) : (
              <>
                <RefreshCw size={13} />
                Collect Live Permits
              </>
            )}
          </button>
        </div>
      </div>

      {/* Navigation Tabs + Timeframe Selector */}
      <div className="px-6 py-2.5 bg-white dark:bg-[#111a2b] border-b border-gray-200 dark:border-gray-700 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto">
          {(
            [
              { id: 'overview', label: 'Overview' },
              { id: 'feed', label: `Permit Feed (${permits.length.toLocaleString()})` },
              { id: 'developers', label: `Developers (${developerProfiles.length.toLocaleString()})` },
              { id: 'collectors', label: 'Jurisdictions (16)' },
              { id: 'events', label: `Status & Milestones (${events.length.toLocaleString()})` },
              { id: 'setup', label: 'Import & Setup' },
            ] as Array<{ id: PieTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === tab.id
                  ? 'border-amber-500 text-gray-900 dark:text-white bg-gray-100 dark:bg-[#172235]'
                  : 'border-transparent text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs shrink-0">
          <Calendar size={13} className="text-gray-400" />
          <select
            value={timeframe}
            onChange={(e) => setTimeframe(e.target.value as TimeframeOption)}
            aria-label="Timeframe filter"
            className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white text-xs focus:outline-none"
          >
            <option value="30d">Last 30 Days</option>
            <option value="6m">Last 6 Months</option>
            <option value="12m">Last 12 Months</option>
            <option value="all">All Time</option>
          </select>
        </div>
      </div>

      {/* Feedback Banner */}
      {(bannerMessage || error) && (
        <div
          className={`mx-6 mt-3 px-4 py-2 rounded-lg border text-xs flex items-center justify-between gap-3 shrink-0 ${
            error || bannerMessage?.tone === 'error'
              ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
              : bannerMessage?.tone === 'warning'
              ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
              : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle size={14} className="shrink-0" />
            <span className="truncate">{error || bannerMessage?.text}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setBannerMessage(null);
              setError(null);
            }}
            className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10 shrink-0"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 space-y-5">
        {/* TAB: OVERVIEW */}
        {activeTab === 'overview' && (
          <div className="space-y-5">
            {/* 6-Card KPI Strip */}
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3.5 tabular-nums">
              <div className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-3.5 flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-blue-500/15 text-blue-500 flex items-center justify-center shrink-0">
                  <Layers size={18} />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate">Total Permits</div>
                  <div className="text-xl font-bold font-mono text-gray-900 dark:text-white leading-tight">
                    {kpiStats.totalPermits.toLocaleString()}
                  </div>
                </div>
              </div>

              <div className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-3.5 flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
                  <Home size={18} />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate">New Construction</div>
                  <div className="text-xl font-bold font-mono text-gray-900 dark:text-white leading-tight">
                    {kpiStats.newConstruction.toLocaleString()}
                  </div>
                </div>
              </div>

              <div className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-3.5 flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
                  <Award size={18} />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate">Luxury Candidates</div>
                  <div className="text-xl font-bold font-mono text-amber-600 dark:text-amber-400 leading-tight">
                    {kpiStats.luxuryCandidates.toLocaleString()}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setActiveTab('developers')}
                className="text-left bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 hover:border-violet-500/60 rounded-xl p-3.5 flex items-center gap-3 transition-colors"
              >
                <div className="w-9 h-9 rounded-lg bg-violet-500/15 text-violet-500 flex items-center justify-center shrink-0">
                  <Users size={18} />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate">Unique Developers</div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-xl font-bold font-mono text-gray-900 dark:text-white leading-tight">
                      {kpiStats.uniqueDevelopers.toLocaleString()}
                    </span>
                    {kpiStats.matchedDevelopers > 0 && (
                      <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                        {kpiStats.matchedDevelopers} matched
                      </span>
                    )}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('collectors')}
                className="text-left bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 hover:border-teal-500/60 rounded-xl p-3.5 flex items-center gap-3 transition-colors"
              >
                <div className="w-9 h-9 rounded-lg bg-teal-500/15 text-teal-500 flex items-center justify-center shrink-0">
                  <MapPin size={18} />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate">Jurisdictions</div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-xl font-bold font-mono text-gray-900 dark:text-white leading-tight">
                      16
                    </span>
                    <span className="text-[11px] text-gray-500 dark:text-gray-400">
                      {kpiStats.activeJurisdictionCount} populated
                    </span>
                  </div>
                </div>
              </button>

              <div className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-3.5 flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-sky-500/15 text-sky-500 flex items-center justify-center shrink-0">
                  <CheckCircle2 size={18} />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate">Completions (COs)</div>
                  <div className="text-xl font-bold font-mono text-gray-900 dark:text-white leading-tight">
                    {kpiStats.coCount.toLocaleString()}
                  </div>
                </div>
              </div>
            </div>

            {/* 3-Panel Row: Map + Permits by Jurisdiction + Construction Trends */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Left: Metro Atlanta Map */}
              <div className="lg:col-span-5 bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-3.5 flex flex-col">
                <div className="flex items-center justify-between mb-2.5">
                  <h2 className="text-xs font-bold text-gray-900 dark:text-white">
                    Permit Activity — Metro Atlanta
                  </h2>
                  <span className="text-[11px] text-gray-500 dark:text-gray-400 tabular-nums">
                    Click marker to inspect
                  </span>
                </div>
                <PieMetroMap
                  permits={filteredPermits}
                  selectedPermitId={selectedPermit?.id}
                  onSelectPermit={(p) => {
                    setSelectedPermit(p);
                    setInspectorTab('details');
                  }}
                />
              </div>

              {/* Middle: Permits by Jurisdiction */}
              <div className="lg:col-span-3 bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-3.5 flex flex-col">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-xs font-bold text-gray-900 dark:text-white">
                    Permits by Jurisdiction
                  </h2>
                  {selectedJurisdiction !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setSelectedJurisdiction('all')}
                      className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Clear
                    </button>
                  )}
                </div>
                {jurisdictionBreakdown.top8.length === 0 ? (
                  <div className="flex-1 flex items-center justify-center text-xs text-gray-500 dark:text-gray-400 text-center px-3">
                    Run "Collect Live Permits" to populate jurisdiction counts.
                  </div>
                ) : (
                  <div className="space-y-2.5 flex-1 justify-center flex flex-col tabular-nums">
                    {jurisdictionBreakdown.top8.map((item) => {
                      const pct = Math.max(4, Math.round((item.count / jurisdictionBreakdown.maxCount) * 100));
                      const active = selectedJurisdiction === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() =>
                            setSelectedJurisdiction(active ? 'all' : item.id)
                          }
                          className={`w-full flex items-center gap-2 text-left text-[11px] group ${
                            active ? 'font-bold' : ''
                          }`}
                        >
                          <span
                            className={`w-28 truncate shrink-0 ${
                              active
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-gray-700 dark:text-gray-300 group-hover:text-gray-900 dark:group-hover:text-white'
                            }`}
                          >
                            {item.name}
                          </span>
                          <div className="flex-1 h-3 bg-gray-100 dark:bg-[#0B1220] rounded-sm overflow-hidden">
                            <div
                              className={`h-full rounded-sm transition-all ${
                                active ? 'bg-amber-500' : 'bg-amber-500/80 group-hover:bg-amber-500'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="w-10 text-right font-mono text-gray-700 dark:text-gray-300 shrink-0">
                            {item.count.toLocaleString()}
                          </span>
                        </button>
                      );
                    })}
                    {jurisdictionBreakdown.othersCount > 0 && (
                      <div className="w-full flex items-center gap-2 text-[11px] pt-0.5">
                        <span className="w-28 truncate text-gray-500 dark:text-gray-400 shrink-0">
                          Others ({jurisdictionBreakdown.othersJurCount})
                        </span>
                        <div className="flex-1 h-3 bg-gray-100 dark:bg-[#0B1220] rounded-sm overflow-hidden">
                          <div
                            className="h-full bg-amber-600/50 rounded-sm"
                            style={{
                              width: `${Math.max(
                                4,
                                Math.round(
                                  (jurisdictionBreakdown.othersCount / jurisdictionBreakdown.maxCount) * 100
                                )
                              )}%`,
                            }}
                          />
                        </div>
                        <span className="w-10 text-right font-mono text-gray-500 dark:text-gray-400 shrink-0">
                          {jurisdictionBreakdown.othersCount.toLocaleString()}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Right: Construction Trends Chart */}
              <div className="lg:col-span-4 bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-3.5 flex flex-col">
                <div className="flex items-center justify-between mb-2">
                  <h2 className="text-xs font-bold text-gray-900 dark:text-white">
                    Construction Trends
                  </h2>
                  <div className="flex items-center gap-3 text-[11px] text-gray-500 dark:text-gray-400">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-amber-400" />
                      New Construction
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-purple-400" />
                      Luxury Candidates
                    </span>
                  </div>
                </div>
                <div className="flex-1 min-h-[225px]">
                  {trendSeries.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-xs text-gray-500 dark:text-gray-400 text-center px-4">
                      Monthly chart populates as dated permits are collected.
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height={235}>
                      <AreaChart data={trendSeries} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                        <defs>
                          <linearGradient id="pieNewConstGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.35} />
                            <stop offset="95%" stopColor="#f59e0b" stopOpacity={0.02} />
                          </linearGradient>
                          <linearGradient id="pieLuxuryGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#a855f7" stopOpacity={0.35} />
                            <stop offset="95%" stopColor="#a855f7" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.35} />
                        <XAxis
                          dataKey="label"
                          tick={{ fontSize: 10, fill: '#94a3b8' }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{ fontSize: 10, fill: '#94a3b8' }}
                          axisLine={false}
                          tickLine={false}
                          allowDecimals={false}
                        />
                        <RechartsTooltip
                          contentStyle={{
                            backgroundColor: '#0f172a',
                            border: '1px solid #334155',
                            borderRadius: '8px',
                            fontSize: '11px',
                            color: '#f8fafc',
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey="newConstruction"
                          name="New Construction"
                          stroke="#f59e0b"
                          strokeWidth={2}
                          fill="url(#pieNewConstGrad)"
                        />
                        <Area
                          type="monotone"
                          dataKey="luxury"
                          name="Luxury Candidates"
                          stroke="#a855f7"
                          strokeWidth={2}
                          fill="url(#pieLuxuryGrad)"
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </div>
            </div>

            {/* Bottom Split Workspace: Filtered Permit Table + Persistent Right Inspector */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
              {/* Left Table Region */}
              <div
                className={`${
                  selectedPermit ? 'xl:col-span-8' : 'xl:col-span-12'
                } bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden flex flex-col`}
              >
                {/* Quick Filter Bar */}
                <div className="px-4 pt-3 border-b border-gray-200 dark:border-gray-700 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-4 overflow-x-auto text-xs tabular-nums">
                    {(
                      [
                        { id: 'all', label: `All Permits (${kpiStats.totalPermits.toLocaleString()})` },
                        { id: 'luxury', label: `Luxury (${kpiStats.luxuryCandidates.toLocaleString()})` },
                        { id: 'new_construction', label: `New Construction (${kpiStats.newConstruction.toLocaleString()})` },
                        { id: 'demolition', label: `Demolition (${kpiStats.demolition.toLocaleString()})` },
                        { id: 'land_disturbance', label: `Land Disturb. (${kpiStats.landDisturbance.toLocaleString()})` },
                        { id: 'co', label: `COs (${kpiStats.coCount.toLocaleString()})` },
                      ] as Array<{ id: QuickFilter; label: string }>
                    ).map((qf) => (
                      <button
                        key={qf.id}
                        type="button"
                        onClick={() => setQuickFilter(qf.id)}
                        className={`pb-2.5 border-b-2 font-medium whitespace-nowrap transition-colors ${
                          quickFilter === qf.id
                            ? 'border-amber-500 text-gray-900 dark:text-white'
                            : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                        }`}
                      >
                        {qf.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Search & Select Filters */}
                <div className="p-3 border-b border-gray-200 dark:border-gray-700 flex flex-wrap items-center gap-2 text-xs">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search address, permit #, developer, owner, or parcel..."
                      className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white"
                    />
                  </div>
                  <select
                    value={selectedJurisdiction}
                    onChange={(e) => setSelectedJurisdiction(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white"
                  >
                    <option value="all">All Jurisdictions</option>
                    {JURISDICTION_DEFINITIONS.map((j) => (
                      <option key={j.id} value={j.id}>
                        {j.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={selectedStatus}
                    onChange={(e) => setSelectedStatus(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white max-w-[140px]"
                  >
                    <option value="all">All Statuses</option>
                    {statusOptions.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                  <select
                    value={minValuation}
                    onChange={(e) => setMinValuation(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white"
                  >
                    <option value="0">Min. Valuation</option>
                    <option value="250000">$250k+</option>
                    <option value="500000">$500k+</option>
                    <option value="1000000">$1M+</option>
                    <option value="2000000">$2M+</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => setOnlyMatchedBuyers((v) => !v)}
                    className={`px-2.5 py-1.5 rounded-lg border font-medium whitespace-nowrap transition-colors ${
                      onlyMatchedBuyers
                        ? 'bg-emerald-600 border-emerald-500 text-white'
                        : 'bg-gray-50 dark:bg-[#0B1220] border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300'
                    }`}
                  >
                    Matched Buyers
                  </button>
                </div>

                {/* Dense Table */}
                {loading ? (
                  <div className="divide-y divide-gray-200 dark:divide-gray-700">
                    {Array.from({ length: 6 }).map((_, idx) => (
                      <div key={idx} className="px-4 py-3 flex items-center gap-4 animate-pulse">
                        <div className="h-4 w-24 bg-gray-200 dark:bg-gray-700 rounded" />
                        <div className="h-4 w-48 bg-gray-200 dark:bg-gray-700 rounded flex-1" />
                        <div className="h-4 w-28 bg-gray-200 dark:bg-gray-700 rounded" />
                        <div className="h-4 w-20 bg-gray-200 dark:bg-gray-700 rounded" />
                      </div>
                    ))}
                  </div>
                ) : filteredPermits.length === 0 ? (
                  <div className="py-12 px-6 text-center max-w-md mx-auto">
                    <Layers size={28} className="mx-auto text-gray-400 mb-2.5" />
                    <div className="text-sm font-semibold text-gray-900 dark:text-white">
                      {permits.length === 0 ? 'No permits collected yet' : 'No permits match current filters'}
                    </div>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                      {permits.length === 0
                        ? 'Click "Collect Live Permits" above to pull residential construction permits, demolitions, land disturbance, and COs across Metro Atlanta.'
                        : 'Adjust or clear filters above to view more records.'}
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#111a2b] text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                          <th className="py-2.5 px-3 whitespace-nowrap">Permit #</th>
                          <th className="py-2.5 px-3">Address</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">Jurisdiction</th>
                          <th className="py-2.5 px-3">Permit Type</th>
                          <th className="py-2.5 px-3">Developer / Contractor</th>
                          <th className="py-2.5 px-3 whitespace-nowrap text-right">Valuation</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">Issued</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">Milestones</th>
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">Tracker</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200 dark:divide-gray-700/70 text-xs">
                        {pagedPermits.map((permit) => {
                          const isSelected = selectedPermit?.id === permit.id;
                          const devName = getPermitDisplayDeveloper(permit);
                          const matchedBuyers = getMatchedBuyersForPermit(permit);
                          const primaryCat = permit.categories[0] || permit.rawType || 'Permit';
                          return (
                            <tr
                              key={permit.id}
                              onClick={() => {
                                setSelectedPermit(permit);
                                setInspectorTab('details');
                              }}
                              className={`cursor-pointer transition-colors ${
                                isSelected
                                  ? 'bg-amber-50/70 dark:bg-amber-500/10'
                                  : 'hover:bg-gray-50 dark:hover:bg-[#1d2b42]/60'
                              }`}
                            >
                              <td className="py-2.5 px-3 font-mono font-medium text-blue-600 dark:text-blue-400 whitespace-nowrap tabular-nums">
                                <div className="flex items-center gap-1.5">
                                  <span>{permit.permitNumber}</span>
                                  {permit.isLuxuryCandidate && (
                                    <span
                                      title={permit.luxuryReason || 'Luxury Infill Candidate'}
                                      className="inline-flex items-center shrink-0"
                                    >
                                      <Award size={12} className="text-amber-500" />
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 min-w-[170px] max-w-[220px]">
                                <div className="font-medium text-gray-900 dark:text-white truncate">
                                  {permit.address}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap text-gray-700 dark:text-gray-300">
                                {permit.jurisdictionName.replace(/^City of\s+/i, '')}
                              </td>
                              <td className="py-2.5 px-3 min-w-[160px] max-w-[200px]">
                                <div className="text-gray-900 dark:text-gray-100 truncate">
                                  {primaryCat}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 min-w-[150px] max-w-[200px]">
                                {devName ? (
                                  <div>
                                    <div className="text-gray-900 dark:text-gray-100 truncate font-medium">
                                      {devName}
                                    </div>
                                    {matchedBuyers.length > 0 && (
                                      <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium truncate">
                                        Matched Buyer: {matchedBuyers[0].companyName || matchedBuyers[0].buyerName}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-gray-400">—</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono text-gray-900 dark:text-gray-100 whitespace-nowrap tabular-nums">
                                {formatCurrency(permit.valuation)}
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <span
                                  className={`font-medium ${
                                    /issued|active|approved|complete|final|closed/i.test(permit.status)
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : /pending|review|applied|submitted|open/i.test(permit.status)
                                      ? 'text-blue-600 dark:text-blue-400'
                                      : 'text-gray-600 dark:text-gray-300'
                                  }`}
                                >
                                  {permit.status}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 font-mono text-gray-600 dark:text-gray-300 whitespace-nowrap tabular-nums">
                                {formatDateShort(permit.issuedDate || permit.appliedDate || permit.statusDate)}
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <MilestoneDots permit={permit} />
                              </td>
                              <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setTrackerModalPermit(permit);
                                  }}
                                  className="px-2 py-1 rounded border border-gray-300 dark:border-gray-600 hover:border-blue-500 text-[11px] font-medium text-gray-700 dark:text-gray-200 hover:text-blue-600 dark:hover:text-blue-400 inline-flex items-center gap-1"
                                  title="Add to Buyer Project Tracker"
                                >
                                  <Plus size={11} />
                                  Tracker
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Pagination Bar */}
                {filteredPermits.length > 0 && (
                  <div className="px-4 py-2.5 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400 tabular-nums">
                    <span>
                      Showing {((currentPage - 1) * pageSize + 1).toLocaleString()}–
                      {Math.min(currentPage * pageSize, filteredPermits.length).toLocaleString()} of{' '}
                      {filteredPermits.length.toLocaleString()} permits
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={currentPage <= 1}
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                        className="p-1.5 rounded border border-gray-200 dark:border-gray-700 disabled:opacity-40 hover:bg-gray-100 dark:hover:bg-gray-800"
                      >
                        <ChevronLeft size={13} />
                      </button>
                      <span className="px-2 font-mono text-gray-900 dark:text-white">
                        {currentPage} / {totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={currentPage >= totalPages}
                        onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                        className="p-1.5 rounded border border-gray-200 dark:border-gray-700 disabled:opacity-40 hover:bg-gray-100 dark:hover:bg-gray-800"
                      >
                        <ChevronRight size={13} />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Right-Side Inspector Panel (Details / Timeline / Developer / Property) */}
              {selectedPermit && (
                <div className="xl:col-span-4 bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden flex flex-col">
                  {/* Inspector Header */}
                  <div className="p-4 border-b border-gray-200 dark:border-gray-700 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-base font-bold text-gray-900 dark:text-white truncate">
                        {selectedPermit.address}
                      </h3>
                      <div className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums">
                        {selectedPermit.jurisdictionName} · Permit #{selectedPermit.permitNumber}
                      </div>
                      {selectedPermit.isLuxuryCandidate && (
                        <div className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 mt-1 flex items-center gap-1">
                          <Award size={12} />
                          Luxury Infill Candidate{selectedPermit.luxuryReason ? ` · ${selectedPermit.luxuryReason}` : ''}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="px-2 py-0.5 rounded border border-amber-500/40 text-amber-600 dark:text-amber-400 text-[11px] font-semibold">
                        {selectedPermit.status}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedPermit(null)}
                        className="p-1 rounded text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800"
                        title="Close Inspector"
                      >
                        <X size={15} />
                      </button>
                    </div>
                  </div>

                  {/* Inspector Tabs */}
                  <div className="px-4 pt-2 border-b border-gray-200 dark:border-gray-700 flex items-center gap-4 text-xs">
                    {(
                      [
                        { id: 'details', label: 'Details' },
                        { id: 'timeline', label: 'Timeline' },
                        { id: 'developer', label: 'Developer' },
                        { id: 'property', label: 'Property' },
                      ] as Array<{ id: InspectorTab; label: string }>
                    ).map((it) => (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => setInspectorTab(it.id)}
                        className={`pb-2 border-b-2 font-medium transition-colors ${
                          inspectorTab === it.id
                            ? 'border-amber-500 text-gray-900 dark:text-white'
                            : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                        }`}
                      >
                        {it.label}
                      </button>
                    ))}
                  </div>

                  {/* Inspector Body */}
                  <div className="p-4 space-y-4 text-xs">
                    {inspectorTab === 'details' && (
                      <>
                        <div className="space-y-2.5 tabular-nums">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-gray-500 dark:text-gray-400">Permit Type</span>
                            <span className="font-medium text-gray-900 dark:text-white text-right">
                              {selectedPermit.categories[0] || selectedPermit.rawType}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-gray-500 dark:text-gray-400">Estimated Valuation</span>
                            <span className="font-mono font-semibold text-gray-900 dark:text-white">
                              {formatCurrency(selectedPermit.valuation)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-gray-500 dark:text-gray-400">Applied / Issued Date</span>
                            <span className="font-mono text-gray-900 dark:text-white">
                              {formatDateShort(selectedPermit.appliedDate)} /{' '}
                              {formatDateShort(selectedPermit.issuedDate)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-gray-500 dark:text-gray-400">Proposed Square Footage</span>
                            <span className="font-mono text-gray-900 dark:text-white">
                              {selectedPermit.sqft ? `${selectedPermit.sqft.toLocaleString()} sq. ft.` : '—'}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-gray-500 dark:text-gray-400">Developer / Contractor</span>
                            <span className="font-medium text-gray-900 dark:text-white text-right truncate max-w-[190px]">
                              {getPermitDisplayDeveloper(selectedPermit) || '—'}
                            </span>
                          </div>
                          {selectedPermit.ownerName && (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-gray-500 dark:text-gray-400">Owner</span>
                              <span className="font-medium text-gray-900 dark:text-white text-right truncate max-w-[190px]">
                                {selectedPermit.ownerName}
                              </span>
                            </div>
                          )}
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-gray-500 dark:text-gray-400">Parcel ID</span>
                            <span className="font-mono text-gray-900 dark:text-white">
                              {selectedPermit.parcelId || '—'}
                            </span>
                          </div>
                        </div>

                        {/* 4-Step Project Status Stepper */}
                        {selectedPermitMilestones && (
                          <div className="pt-3 border-t border-gray-200 dark:border-gray-700">
                            <div className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 mb-3">
                              Project Status
                            </div>
                            <div className="grid grid-cols-4 items-center text-center relative">
                              {[
                                { label: 'Issued', done: selectedPermitMilestones.issued },
                                { label: 'Inspections', done: selectedPermitMilestones.inspections },
                                { label: 'CO', done: selectedPermitMilestones.co },
                                { label: 'Complete', done: selectedPermitMilestones.complete },
                              ].map((step) => (
                                <div key={step.label} className="flex flex-col items-center gap-1.5">
                                  <div
                                    className={`w-6 h-6 rounded-full flex items-center justify-center border ${
                                      step.done
                                        ? 'bg-emerald-500 border-emerald-500 text-white'
                                        : 'border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220] text-transparent'
                                    }`}
                                  >
                                    {step.done ? <Check size={12} strokeWidth={3} /> : null}
                                  </div>
                                  <span
                                    className={`text-[11px] ${
                                      step.done
                                        ? 'text-gray-900 dark:text-white font-medium'
                                        : 'text-gray-400'
                                    }`}
                                  >
                                    {step.label}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    )}

                    {inspectorTab === 'timeline' && (
                      <div className="space-y-3">
                        <div className="space-y-1.5 tabular-nums text-[11px]">
                          <div>
                            Applied: <span className="font-mono font-medium">{formatDateShort(selectedPermit.appliedDate)}</span>
                          </div>
                          <div>
                            Issued: <span className="font-mono font-medium">{formatDateShort(selectedPermit.issuedDate)}</span>
                          </div>
                          <div>
                            Final Inspection: <span className="font-mono font-medium">{formatDateShort(selectedPermit.finalInspectionDate)}</span>
                          </div>
                          <div>
                            CO Date: <span className="font-mono font-medium">{formatDateShort(selectedPermit.coDate)}</span>
                          </div>
                        </div>
                        <div className="pt-2 border-t border-gray-200 dark:border-gray-700 space-y-2">
                          <div className="font-semibold text-gray-900 dark:text-white">Detected Events</div>
                          {(() => {
                            const pe = events.filter(
                              (e) =>
                                e.jurisdictionId === selectedPermit.jurisdictionId &&
                                e.permitNumber === selectedPermit.permitNumber
                            );
                            if (pe.length === 0) {
                              return (
                                <div className="text-gray-500 dark:text-gray-400">
                                  No status changes recorded for this permit yet.
                                </div>
                              );
                            }
                            return pe.map((ev) => (
                              <div
                                key={ev.id}
                                className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700"
                              >
                                <div className="font-medium text-gray-900 dark:text-white">{ev.eventType}</div>
                                <div className="text-gray-600 dark:text-gray-300 mt-0.5">{ev.details}</div>
                                <div className="text-[11px] font-mono text-gray-400 mt-0.5">
                                  {formatDateShort(ev.occurredAt)}
                                </div>
                              </div>
                            ));
                          })()}
                        </div>
                      </div>
                    )}

                    {inspectorTab === 'developer' && (
                      <div className="space-y-3">
                        <div className="space-y-2">
                          <div className="flex justify-between gap-2">
                            <span className="text-gray-500 dark:text-gray-400">Developer Company</span>
                            <span className="font-semibold text-gray-900 dark:text-white text-right">
                              {selectedPermit.developerCompany || '—'}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-gray-500 dark:text-gray-400">Contractor</span>
                            <span className="text-gray-900 dark:text-white text-right">
                              {selectedPermit.contractorName || '—'}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-gray-500 dark:text-gray-400">Applicant</span>
                            <span className="text-gray-900 dark:text-white text-right">
                              {selectedPermit.applicantName || '—'}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-gray-500 dark:text-gray-400">Owner</span>
                            <span className="text-gray-900 dark:text-white text-right">
                              {selectedPermit.ownerName || '—'}
                            </span>
                          </div>
                          {selectedPermit.contractorPhone && (
                            <div className="flex justify-between gap-2">
                              <span className="text-gray-500 dark:text-gray-400">Phone</span>
                              <span className="font-mono text-gray-900 dark:text-white">
                                {selectedPermit.contractorPhone}
                              </span>
                            </div>
                          )}
                          {selectedPermit.contractorEmail && (
                            <div className="flex justify-between gap-2">
                              <span className="text-gray-500 dark:text-gray-400">Email</span>
                              <span className="text-gray-900 dark:text-white truncate max-w-[190px]">
                                {selectedPermit.contractorEmail}
                              </span>
                            </div>
                          )}
                        </div>

                        {selectedPermitDevProfile && (
                          <div className="p-3 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700 space-y-2 tabular-nums">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-gray-900 dark:text-white">
                                Associated Project History
                              </span>
                              <button
                                type="button"
                                onClick={() => openDeveloperDossier(selectedPermit)}
                                className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                              >
                                Open Dossier ({selectedPermitDevProfile.totalProjects})
                              </button>
                            </div>
                            <div className="text-[11px] text-gray-600 dark:text-gray-300">
                              {selectedPermitDevProfile.newConstructionCount} New Res ·{' '}
                              {selectedPermitDevProfile.luxuryCount} Luxury · Total Val{' '}
                              {formatCurrency(selectedPermitDevProfile.totalValuation)}
                            </div>
                          </div>
                        )}

                        {selectedPermitMatchedBuyers.length > 0 && (
                          <div className="space-y-2">
                            <div className="font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                              <UserCheck size={14} />
                              Matched Buyer Database Records
                            </div>
                            {selectedPermitMatchedBuyers.map((mb) => {
                              const fullBuyer = buyerById.get(String(mb.buyerId));
                              return (
                                <div
                                  key={mb.buyerId}
                                  className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between gap-2"
                                >
                                  <div className="min-w-0">
                                    <div className="font-semibold text-gray-900 dark:text-white truncate">
                                      {mb.companyName || mb.buyerName}
                                    </div>
                                    <div className="text-[11px] text-emerald-700 dark:text-emerald-300">
                                      {mb.buyerName} · {mb.matchType} ({mb.confidence})
                                    </div>
                                  </div>
                                  {fullBuyer && onViewBuyer && (
                                    <button
                                      type="button"
                                      onClick={() => onViewBuyer(fullBuyer)}
                                      className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-medium shrink-0"
                                    >
                                      Open Buyer
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {inspectorTab === 'property' && (
                      <div className="space-y-2.5">
                        <div>
                          <span className="text-gray-500 dark:text-gray-400 block text-[11px]">Raw Permit Type</span>
                          <span className="text-gray-900 dark:text-white font-medium">
                            {selectedPermit.rawType}
                            {selectedPermit.rawSubtype ? ` (${selectedPermit.rawSubtype})` : ''}
                          </span>
                        </div>
                        {selectedPermit.workDescription && (
                          <div>
                            <span className="text-gray-500 dark:text-gray-400 block text-[11px]">Work Description</span>
                            <span className="text-gray-700 dark:text-gray-300 leading-relaxed">
                              {selectedPermit.workDescription}
                            </span>
                          </div>
                        )}
                        {selectedPermit.subdivision && (
                          <div>
                            <span className="text-gray-500 dark:text-gray-400 block text-[11px]">Subdivision / Lot</span>
                            <span className="text-gray-900 dark:text-white">
                              {selectedPermit.subdivision}
                              {selectedPermit.lot ? ` · Lot ${selectedPermit.lot}` : ''}
                            </span>
                          </div>
                        )}
                        <div>
                          <span className="text-gray-500 dark:text-gray-400 block text-[11px]">All Categories</span>
                          <span className="text-gray-700 dark:text-gray-300">
                            {selectedPermit.categories.join(' · ')}
                          </span>
                        </div>
                        {(() => {
                          const matchedDeal = findMatchedDeal(selectedPermit);
                          if (!matchedDeal) return null;
                          return (
                            <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between gap-2">
                              <div>
                                <div className="font-semibold text-emerald-800 dark:text-emerald-300">
                                  In DealDesk Pipeline
                                </div>
                                <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                                  {matchedDeal.address}
                                </div>
                              </div>
                              {onViewDeal && (
                                <button
                                  type="button"
                                  onClick={() => onViewDeal(matchedDeal)}
                                  className="px-2.5 py-1 rounded bg-emerald-600 text-white font-medium"
                                >
                                  View
                                </button>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    )}

                    {/* Action Buttons */}
                    <div className="pt-3 border-t border-gray-200 dark:border-gray-700 grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {isSafeHttpsUrl(selectedPermit.sourceUrl) ? (
                        <a
                          href={selectedPermit.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-semibold text-center inline-flex items-center justify-center gap-1.5 transition-colors"
                        >
                          <ExternalLink size={13} />
                          View in Source Portal
                        </a>
                      ) : (
                        <span className="px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-400 text-center">
                          No Portal Link
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setTrackerModalPermit(selectedPermit)}
                        className="px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-900 dark:text-white font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <Plus size={13} />
                        Add to Project Tracker
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB: PERMIT FEED */}
        {activeTab === 'feed' && (
          <div className="space-y-4">
            <div className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-3 flex flex-wrap items-center gap-2.5 text-xs">
              <div className="relative flex-1 min-w-[220px]">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search address, permit #, developer, contractor, owner, parcel..."
                  className="w-full pl-8 pr-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white"
                />
              </div>

              <div className="flex items-center gap-2">
                <Filter size={13} className="text-gray-400" />
                <select
                  value={selectedJurisdiction}
                  onChange={(e) => setSelectedJurisdiction(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white"
                >
                  <option value="all">All 16 Jurisdictions</option>
                  {JURISDICTION_DEFINITIONS.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.name}
                    </option>
                  ))}
                </select>
              </div>

              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white max-w-[230px]"
              >
                <option value="all">All 9 Permit Categories</option>
                {PERMIT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              <select
                value={minValuation}
                onChange={(e) => setMinValuation(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white"
              >
                <option value="0">All Valuations</option>
                <option value="250000">$250k+</option>
                <option value="500000">$500k+</option>
                <option value="1000000">$1M+</option>
              </select>

              <button
                type="button"
                onClick={() => setOnlyMatchedBuyers((v) => !v)}
                className={`px-3 py-2 font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  onlyMatchedBuyers
                    ? 'bg-emerald-600 border-emerald-500 text-white'
                    : 'bg-gray-50 dark:bg-[#0B1220] border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300'
                }`}
              >
                Matched Buyers
              </button>

              <button
                type="button"
                onClick={() => setOnlyMatchedProperties((v) => !v)}
                className={`px-3 py-2 font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  onlyMatchedProperties
                    ? 'bg-blue-600 border-blue-500 text-white'
                    : 'bg-gray-50 dark:bg-[#0B1220] border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300'
                }`}
              >
                Pipeline ({matchedDealsCount})
              </button>
            </div>

            <div className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#111a2b] text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                      <th className="py-2.5 px-4 whitespace-nowrap">Permit #</th>
                      <th className="py-2.5 px-4">Address & Parcel</th>
                      <th className="py-2.5 px-4 whitespace-nowrap">Jurisdiction</th>
                      <th className="py-2.5 px-4">Category & Permit Type</th>
                      <th className="py-2.5 px-4">Developer / Contractor</th>
                      <th className="py-2.5 px-4 whitespace-nowrap">Status</th>
                      <th className="py-2.5 px-4 whitespace-nowrap text-right">Issued / Applied</th>
                      <th className="py-2.5 px-4 whitespace-nowrap text-right">Valuation</th>
                      <th className="py-2.5 px-4 whitespace-nowrap">Milestones</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap">Tracker</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200 dark:divide-gray-700/70 text-xs">
                    {pagedPermits.map((permit) => {
                      const matchedDeal = findMatchedDeal(permit);
                      const matchedBuyers = getMatchedBuyersForPermit(permit);
                      const devName = getPermitDisplayDeveloper(permit);
                      return (
                        <tr
                          key={permit.id}
                          onClick={() => {
                            setSelectedPermit(permit);
                            setInspectorTab('details');
                            setActiveTab('overview');
                          }}
                          className="hover:bg-gray-50 dark:hover:bg-[#1d2b42]/60 cursor-pointer transition-colors"
                        >
                          <td className="py-2.5 px-4 font-mono font-medium text-blue-600 dark:text-blue-400 whitespace-nowrap tabular-nums">
                            <div className="flex items-center gap-1.5">
                              <span>{permit.permitNumber}</span>
                              {permit.isLuxuryCandidate && (
                                <Award size={12} className="text-amber-500 shrink-0" />
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 min-w-[200px]">
                            <div className="font-medium text-gray-900 dark:text-white truncate max-w-[260px]">
                              {permit.address}
                            </div>
                            <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                              {permit.parcelId ? `Parcel ${permit.parcelId}` : permit.city || 'GA'}
                              {matchedDeal ? ' · Matched in Pipeline' : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">{permit.jurisdictionName}</td>
                          <td className="py-2.5 px-4 min-w-[180px] max-w-[230px]">
                            <div className="text-gray-900 dark:text-gray-100 truncate">
                              {permit.categories[0] || 'Building permit applications'}
                            </div>
                            <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                              {permit.rawType}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 min-w-[160px] max-w-[210px]">
                            <div className="text-gray-900 dark:text-gray-100 truncate font-medium">
                              {devName || '—'}
                            </div>
                            {matchedBuyers.length > 0 && (
                              <div className="text-[11px] text-emerald-600 dark:text-emerald-400 truncate">
                                Buyer: {matchedBuyers[0].companyName || matchedBuyers[0].buyerName}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap font-medium">{permit.status}</td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatDateShort(permit.issuedDate || permit.appliedDate || permit.statusDate)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatCurrency(permit.valuation)}
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <MilestoneDots permit={permit} />
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setTrackerModalPermit(permit);
                              }}
                              className="px-2.5 py-1 rounded border border-gray-300 dark:border-gray-600 hover:border-blue-500 text-[11px] font-medium inline-flex items-center gap-1"
                            >
                              <Plus size={11} />
                              Tracker
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {filteredPermits.length > 0 && (
                <div className="px-4 py-2.5 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400 tabular-nums">
                  <span>
                    Showing {((currentPage - 1) * pageSize + 1).toLocaleString()}–
                    {Math.min(currentPage * pageSize, filteredPermits.length).toLocaleString()} of{' '}
                    {filteredPermits.length.toLocaleString()} permits
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={currentPage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      className="p-1.5 rounded border border-gray-200 dark:border-gray-700 disabled:opacity-40"
                    >
                      <ChevronLeft size={13} />
                    </button>
                    <span className="px-2 font-mono text-gray-900 dark:text-white">
                      {currentPage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={currentPage >= totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      className="p-1.5 rounded border border-gray-200 dark:border-gray-700 disabled:opacity-40"
                    >
                      <ChevronRight size={13} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB: DEVELOPERS (DEVELOPER INTELLIGENCE & BUYER MATCHING) */}
        {activeTab === 'developers' && (
          <div className="space-y-4">
            <div className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <div className="relative flex-1 min-w-[220px] max-w-md">
                  <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    type="text"
                    value={devSearch}
                    onChange={(e) => setDevSearch(e.target.value)}
                    placeholder="Search developer company, contractor, applicant, owner, phone, email..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white"
                  />
                </div>
                <select
                  value={devJurisdictionFilter}
                  onChange={(e) => setDevJurisdictionFilter(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white"
                >
                  <option value="all">All Markets</option>
                  {JURISDICTION_DEFINITIONS.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1 p-1 bg-gray-100 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700 rounded-lg">
                {(
                  [
                    { id: 'all', label: `All (${developerProfiles.length})` },
                    {
                      id: 'luxury',
                      label: `Luxury (${developerProfiles.filter((d) => d.luxuryCount > 0).length})`,
                    },
                    {
                      id: 'matched',
                      label: `Matched Buyers (${developerProfiles.filter((d) => d.matchedBuyers.length > 0).length})`,
                    },
                    {
                      id: 'repeat',
                      label: `Multi-Project (${developerProfiles.filter((d) => d.totalProjects >= 2).length})`,
                    },
                  ] as Array<{ id: DeveloperFilterMode; label: string }>
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setDevFilterMode(mode.id)}
                    className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap ${
                      devFilterMode === mode.id
                        ? 'bg-white dark:bg-[#172235] text-gray-900 dark:text-white shadow-sm'
                        : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredDevelopers.length === 0 ? (
              <div className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-12 text-center text-xs text-gray-500 dark:text-gray-400">
                <HardHat size={28} className="mx-auto text-gray-400 mb-2" />
                No extracted developer entities match your current filter. Collect live permits from DeKalb, Alpharetta, Forsyth, Douglasville, or Gwinnett, or import CSV/XLSX reports containing Contractor / Applicant / Owner columns.
              </div>
            ) : (
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
                {/* Developer Directory Table */}
                <div className="xl:col-span-6 bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden">
                  <div className="overflow-x-auto max-h-[640px] overflow-y-auto">
                    <table className="w-full text-left border-collapse">
                      <thead className="sticky top-0 z-10 bg-gray-50 dark:bg-[#111a2b] border-b border-gray-200 dark:border-gray-700 text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                        <tr>
                          <th className="py-2.5 px-3">Developer / Builder Entity</th>
                          <th className="py-2.5 px-3 text-right">Luxury</th>
                          <th className="py-2.5 px-3 text-right">New Res</th>
                          <th className="py-2.5 px-3 text-right">Total</th>
                          <th className="py-2.5 px-3 text-right">Total Valuation</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200 dark:divide-gray-700/70 text-xs tabular-nums">
                        {filteredDevelopers.slice(0, 200).map((dev) => {
                          const selected = activeDeveloper?.developerKey === dev.developerKey;
                          return (
                            <tr
                              key={dev.developerKey}
                              onClick={() => setSelectedDeveloperKey(dev.developerKey)}
                              className={`cursor-pointer transition-colors ${
                                selected
                                  ? 'bg-amber-50/70 dark:bg-amber-500/10'
                                  : 'hover:bg-gray-50 dark:hover:bg-[#1d2b42]/60'
                              }`}
                            >
                              <td className="py-2.5 px-3 min-w-[200px]">
                                <div className="font-semibold text-gray-900 dark:text-white truncate max-w-[240px]">
                                  {dev.displayName}
                                </div>
                                <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate max-w-[260px]">
                                  {dev.jurisdictions.slice(0, 2).join(', ')}
                                  {dev.jurisdictions.length > 2 ? ` +${dev.jurisdictions.length - 2}` : ''}
                                  {dev.matchedBuyers.length > 0 && (
                                    <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                                      {' '}
                                      · Matched Buyer: {dev.matchedBuyers[0].companyName || dev.matchedBuyers[0].buyerName}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-semibold text-amber-600 dark:text-amber-400">
                                {dev.luxuryCount}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono text-emerald-600 dark:text-emerald-400">
                                {dev.newConstructionCount}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono text-gray-900 dark:text-white">
                                {dev.totalProjects}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono text-gray-900 dark:text-white whitespace-nowrap">
                                {dev.totalValuation > 0 ? formatCurrency(dev.totalValuation) : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Right: Active Developer Dossier */}
                {activeDeveloper && (
                  <div className="xl:col-span-6 bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-5 space-y-4 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-200 dark:border-gray-700 pb-3.5">
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 uppercase tracking-wide">
                          Developer Intelligence Dossier
                        </div>
                        <h3 className="text-base font-bold text-gray-900 dark:text-white mt-0.5 break-words">
                          {activeDeveloper.displayName}
                        </h3>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                          {activeDeveloper.phones[0] && (
                            <span className="inline-flex items-center gap-1 font-mono">
                              <Phone size={11} />
                              {activeDeveloper.phones[0]}
                            </span>
                          )}
                          {activeDeveloper.emails[0] && (
                            <span>{activeDeveloper.emails[0]}</span>
                          )}
                          <span>{activeDeveloper.jurisdictions.join(' · ')}</span>
                        </div>
                      </div>
                    </div>

                    {/* Matched Buyers Card */}
                    {activeDeveloper.matchedBuyers.length > 0 && (
                      <div className="space-y-2">
                        <div className="font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                          <UserCheck size={14} />
                          Matched Existing Buyers in Buyer Database ({activeDeveloper.matchedBuyers.length})
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {activeDeveloper.matchedBuyers.map((mb) => {
                            const fullBuyer = buyerById.get(String(mb.buyerId));
                            return (
                              <div
                                key={mb.buyerId}
                                className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <div className="font-semibold text-gray-900 dark:text-white truncate">
                                    {mb.companyName || mb.buyerName}
                                  </div>
                                  <div className="text-[11px] text-emerald-700 dark:text-emerald-300 truncate">
                                    {mb.buyerName} · {mb.matchType} ({mb.confidence})
                                  </div>
                                </div>
                                {fullBuyer && onViewBuyer && (
                                  <button
                                    type="button"
                                    onClick={() => onViewBuyer(fullBuyer)}
                                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-medium shrink-0"
                                  >
                                    Open Buyer
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Developer Summary Stats */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-nums">
                      <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700">
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">Permits</div>
                        <div className="text-base font-bold font-mono text-gray-900 dark:text-white">
                          {activeDeveloper.totalProjects}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700">
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">Luxury / New Res</div>
                        <div className="text-base font-bold font-mono text-amber-600 dark:text-amber-400">
                          {activeDeveloper.luxuryCount} / {activeDeveloper.newConstructionCount}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700">
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">Total Valuation</div>
                        <div className="text-base font-bold font-mono text-gray-900 dark:text-white">
                          {activeDeveloper.totalValuation > 0
                            ? formatCurrency(activeDeveloper.totalValuation)
                            : '—'}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700">
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">Avg Sq Ft</div>
                        <div className="text-base font-bold font-mono text-gray-900 dark:text-white">
                          {activeDeveloper.avgSqft ? activeDeveloper.avgSqft.toLocaleString() : '—'}
                        </div>
                      </div>
                    </div>

                    {/* Extracted Entity Names */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
                      <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700">
                        <div className="text-gray-500 dark:text-gray-400 font-semibold mb-1">Contractors</div>
                        <div className="text-gray-900 dark:text-gray-200">
                          {activeDeveloper.contractors.length > 0
                            ? activeDeveloper.contractors.join(', ')
                            : '—'}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700">
                        <div className="text-gray-500 dark:text-gray-400 font-semibold mb-1">Applicants</div>
                        <div className="text-gray-900 dark:text-gray-200">
                          {activeDeveloper.applicants.length > 0
                            ? activeDeveloper.applicants.join(', ')
                            : '—'}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700">
                        <div className="text-gray-500 dark:text-gray-400 font-semibold mb-1">Owners</div>
                        <div className="text-gray-900 dark:text-gray-200">
                          {activeDeveloper.owners.length > 0 ? activeDeveloper.owners.join(', ') : '—'}
                        </div>
                      </div>
                    </div>

                    {/* Associated Project History */}
                    <div className="space-y-2">
                      <div className="font-semibold text-gray-900 dark:text-white flex items-center justify-between">
                        <span>Associated Project History ({activeDeveloper.permits.length})</span>
                        <span className="text-[11px] font-normal text-gray-500 dark:text-gray-400">
                          Click + Tracker to add directly to a Buyer's Project Tracker
                        </span>
                      </div>
                      <div className="divide-y divide-gray-200 dark:divide-gray-700 border border-gray-200 dark:border-gray-700 rounded-lg max-h-[290px] overflow-y-auto">
                        {activeDeveloper.permits.map((p) => (
                          <div
                            key={p.id}
                            className="p-3 flex flex-wrap items-center justify-between gap-3 hover:bg-gray-50 dark:hover:bg-[#1d2b42]/50"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedPermit(p);
                                setInspectorTab('details');
                                setActiveTab('overview');
                              }}
                              className="text-left min-w-0 flex-1"
                            >
                              <div className="font-medium text-gray-900 dark:text-white truncate flex items-center gap-1.5">
                                <span>{p.address}</span>
                                {p.isLuxuryCandidate && (
                                  <Award size={12} className="text-amber-500 shrink-0" />
                                )}
                              </div>
                              <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums">
                                <span className="font-mono text-blue-600 dark:text-blue-400">
                                  {p.permitNumber}
                                </span>{' '}
                                · {p.jurisdictionName} · {p.status} ·{' '}
                                {formatDateShort(p.issuedDate || p.appliedDate)}
                                {p.valuation ? ` · ${formatCurrency(p.valuation)}` : ''}
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => setTrackerModalPermit(p)}
                              className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0"
                            >
                              <Plus size={11} />
                              Add to Project Tracker
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB: ALL 16 JURISDICTION COLLECTORS */}
        {activeTab === 'collectors' && (
          <div className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#111a2b] text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                    <th className="py-3 px-4">Jurisdiction</th>
                    <th className="py-3 px-4">Collection Method & Endpoints</th>
                    <th className="py-3 px-4 whitespace-nowrap">Cadence</th>
                    <th className="py-3 px-4 whitespace-nowrap text-right">Stored</th>
                    <th className="py-3 px-4">Last Run</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700/70 text-xs">
                  {jurisdictions.map((jur, idx) => {
                    const isRunning = collectingJurisdictionId === jur.id;
                    const run = jur.lastRun;
                    return (
                      <tr key={jur.id} className="align-top hover:bg-gray-50/70 dark:hover:bg-[#1d2b42]/40">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-semibold text-gray-900 dark:text-white">
                            {idx + 1}. {jur.name}
                          </div>
                          <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                            {jur.county} County · {jur.tier.toUpperCase()}
                          </div>
                        </td>
                        <td className="py-3 px-4 min-w-[280px] max-w-[420px]">
                          <div className="text-gray-800 dark:text-gray-200 leading-snug">
                            {jur.collectionMethod}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5">
                            {jur.sourceLinks.map((lnk) =>
                              isSafeHttpsUrl(lnk.url) ? (
                                <a
                                  key={lnk.url}
                                  href={lnk.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                                >
                                  {lnk.label}
                                  <ExternalLink size={10} />
                                </a>
                              ) : null
                            )}
                          </div>
                          {jur.id === 'brookhaven' && (
                            <div className="mt-2.5 flex items-center gap-2">
                              <input
                                type="url"
                                value={brookhavenUrlInput}
                                onChange={(e) => setBrookhavenUrlInput(e.target.value)}
                                placeholder="Paste Brookhaven ArcGIS FeatureServer .../query URL"
                                className="flex-1 px-2.5 py-1.5 text-[11px] font-mono rounded border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white"
                              />
                              <button
                                type="button"
                                onClick={handleSaveBrookhavenUrl}
                                disabled={savingConfigId === 'brookhaven'}
                                className="px-2.5 py-1.5 text-[11px] font-medium rounded bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 dark:hover:bg-gray-600 text-gray-900 dark:text-white whitespace-nowrap"
                              >
                                {savingConfigId === 'brookhaven' ? 'Saving...' : 'Save URL'}
                              </button>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-gray-600 dark:text-gray-300 whitespace-nowrap">
                          {jur.refreshCadence}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-semibold text-gray-900 dark:text-white whitespace-nowrap tabular-nums">
                          {jur.permitCount.toLocaleString()}
                        </td>
                        <td className="py-3 px-4 min-w-[200px] max-w-[260px]">
                          {run ? (
                            <div>
                              <div className="flex items-center gap-1.5 font-medium">
                                <span
                                  className={
                                    run.status === 'success'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : run.status === 'error'
                                      ? 'text-red-600 dark:text-red-400'
                                      : 'text-amber-600 dark:text-amber-400'
                                  }
                                >
                                  {run.status === 'worker_required'
                                    ? 'Worker / Import Needed'
                                    : run.status.charAt(0).toUpperCase() + run.status.slice(1)}
                                </span>
                                <span aria-hidden="true" className="text-gray-400">
                                  ·
                                </span>
                                <span className="text-gray-500 dark:text-gray-400 tabular-nums">
                                  {formatRelativeTime(run.finishedAt)}
                                </span>
                              </div>
                              <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 line-clamp-2">
                                {run.message}
                              </div>
                            </div>
                          ) : (
                            <span className="text-gray-400">Not collected yet</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleCollectSingle(jur.id)}
                              disabled={isRunning || isBatchCollecting}
                              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 inline-flex items-center gap-1.5 transition-colors"
                            >
                              {isRunning ? (
                                <>
                                  <Loader2 size={12} className="animate-spin" />
                                  Running
                                </>
                              ) : (
                                <>
                                  <Play size={12} />
                                  Run
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setImportJurisdictionId(jur.id);
                                setActiveTab('setup');
                              }}
                              className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                            >
                              Import
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB: STATUS CHANGES & MILESTONES */}
        {activeTab === 'events' && (
          <div className="space-y-4">
            <div className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white">
                  <History size={16} />
                  <span>Detected Status Changes, Inspections & CO Milestones</span>
                </div>
                <span className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">
                  {filteredEvents.length.toLocaleString()} events
                </span>
              </div>

              {filteredEvents.length === 0 ? (
                <div className="py-12 px-6 text-center text-xs text-gray-500 dark:text-gray-400">
                  No status transitions or inspection milestones logged yet. As you run recurring collections across jurisdictions, AZRE PIE diffs incoming records against stored permits and logs every change here.
                </div>
              ) : (
                <div className="divide-y divide-gray-200 dark:divide-gray-700/70">
                  {filteredEvents.map((ev) => (
                    <div key={ev.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-4 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium text-gray-900 dark:text-white">
                          {ev.eventType} ·{' '}
                          <span className="font-mono text-blue-600 dark:text-blue-400">{ev.permitNumber}</span>
                        </div>
                        <div className="text-gray-600 dark:text-gray-300 mt-0.5">
                          {ev.address} · {ev.jurisdictionName}
                        </div>
                        {ev.details && (
                          <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                            {ev.details}
                          </div>
                        )}
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <div className="text-gray-900 dark:text-white">
                          {ev.previousValue ? `${ev.previousValue} -> ${ev.newValue}` : ev.newValue}
                        </div>
                        <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                          {formatRelativeTime(ev.occurredAt)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 text-sm font-semibold text-gray-900 dark:text-white">
                Recent Collector Runs
              </div>
              {runs.length === 0 ? (
                <div className="py-8 px-4 text-center text-xs text-gray-500 dark:text-gray-400">
                  No collector runs recorded yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#111a2b] text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                        <th className="py-2 px-4">Jurisdiction</th>
                        <th className="py-2 px-4">Source</th>
                        <th className="py-2 px-4">Status</th>
                        <th className="py-2 px-4 text-right">Fetched</th>
                        <th className="py-2 px-4 text-right">Upserted</th>
                        <th className="py-2 px-4 text-right">Duration</th>
                        <th className="py-2 px-4">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200 dark:divide-gray-700/70">
                      {runs.slice(0, 30).map((r) => (
                        <tr key={r.id}>
                          <td className="py-2 px-4 font-medium whitespace-nowrap">{r.jurisdictionName}</td>
                          <td className="py-2 px-4 font-mono uppercase text-[11px] text-gray-500">
                            {r.sourceType}
                          </td>
                          <td className="py-2 px-4 whitespace-nowrap">{r.status}</td>
                          <td className="py-2 px-4 text-right font-mono tabular-nums">{r.recordsFetched}</td>
                          <td className="py-2 px-4 text-right font-mono tabular-nums">{r.recordsUpserted}</td>
                          <td className="py-2 px-4 text-right font-mono tabular-nums">{r.durationMs}ms</td>
                          <td className="py-2 px-4 text-gray-500 dark:text-gray-400 truncate max-w-[320px]">
                            {r.message}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB: IMPORT & SETUP */}
        {activeTab === 'setup' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 max-w-6xl">
            <div className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2.5">
                <FileSpreadsheet size={18} className="text-blue-500" />
                <div>
                  <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                    Import Municipal CSV / Excel / PDF Report
                  </h2>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Parse exports from OpenGov, BS&A, eTRAKiT, SagesGov, CityView, Accela, or Alpharetta spreadsheets.
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <label className="block text-xs font-medium text-gray-700 dark:text-gray-300">
                  Target Jurisdiction
                  <select
                    value={importJurisdictionId}
                    onChange={(e) => setImportJurisdictionId(e.target.value)}
                    className="mt-1.5 w-full px-3 py-2 text-xs rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-white"
                  >
                    {JURISDICTION_DEFINITIONS.map((j) => (
                      <option key={j.id} value={j.id}>
                        {j.name} ({j.collectionMethod})
                      </option>
                    ))}
                  </select>
                </label>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.xlsx,.xls,.pdf"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFileUpload(f);
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isImporting}
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full py-8 px-4 border-2 border-dashed border-gray-300 dark:border-gray-600 hover:border-blue-500 dark:hover:border-blue-400 rounded-xl text-center transition-colors"
                >
                  {isImporting ? (
                    <div className="flex flex-col items-center gap-2 text-xs text-blue-600 dark:text-blue-400">
                      <Loader2 size={22} className="animate-spin" />
                      <span>Parsing and normalizing permit records...</span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
                      <Upload size={22} className="text-gray-400" />
                      <span className="font-semibold">Click to select .CSV, .XLSX, .XLS, or .PDF file</span>
                      <span className="text-[11px] text-gray-400">
                        Extracts Contractor, Applicant, Owner & Developer Company and classifies all 9 categories
                      </span>
                    </div>
                  )}
                </button>
              </div>
            </div>

            <div className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2.5">
                <Server size={18} className="text-emerald-500" />
                <div>
                  <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                    Optional Remote Playwright Worker (Browser Portals)
                  </h2>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Connect an external Chromium worker for OpenGov, eTRAKiT, SagesGov, BS&A, CityView, and Accela.
                  </p>
                </div>
              </div>
              <div className="text-xs text-gray-600 dark:text-gray-300 space-y-2 leading-relaxed">
                <p>
                  Status:{' '}
                  <span className="font-semibold text-gray-900 dark:text-white">
                    {overview?.workerConfigured
                      ? 'Connected via PIE_PLAYWRIGHT_WORKER_URL'
                      : 'Not configured (Direct ArcGIS, PDF & Import collectors active)'}
                  </span>
                </p>
                <p>
                  Set{' '}
                  <code className="font-mono text-[11px] bg-gray-100 dark:bg-[#0B1220] px-1.5 py-0.5 rounded">
                    PIE_PLAYWRIGHT_WORKER_URL
                  </code>{' '}
                  and{' '}
                  <code className="font-mono text-[11px] bg-gray-100 dark:bg-[#0B1220] px-1.5 py-0.5 rounded">
                    PIE_PLAYWRIGHT_WORKER_TOKEN
                  </code>{' '}
                  in your server environment. AZRE PIE dispatches <code className="font-mono text-[11px]">POST</code>{' '}
                  requests with <code className="font-mono text-[11px]">{'{ jurisdictionId, portalUrl, daysBack }'}</code>{' '}
                  and ingests returned <code className="font-mono text-[11px]">{'{ records: [...] }'}</code>.
                </p>
              </div>
            </div>

            <div className="lg:col-span-2 bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Database size={18} className="text-violet-500" />
                  <div>
                    <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                      Supabase Permanent Storage Schema (supabase_pie_schema.sql)
                    </h2>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      Current Mode:{' '}
                      {overview?.persistenceMode === 'supabase'
                        ? 'Supabase Tables Detected (run ALTER TABLE lines below if upgrading existing table)'
                        : 'Session Cache — run this SQL in Supabase SQL Editor for permanent cross-session storage'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCopySql}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-gray-100 dark:bg-[#0B1220] border border-gray-300 dark:border-gray-600 hover:bg-gray-200 dark:hover:bg-gray-800 flex items-center gap-1.5"
                >
                  {copiedSql ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />}
                  {copiedSql ? 'Copied SQL' : 'Copy SQL Schema'}
                </button>
              </div>

              <pre className="p-3 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700 text-[11px] font-mono text-gray-700 dark:text-gray-300 overflow-x-auto max-h-64">
                {PIE_SQL_SNIPPET}
              </pre>
            </div>
          </div>
        )}
      </div>

      {/* Add to Buyer Project Tracker Modal */}
      {trackerModalPermit && (
        <AddToProjectTrackerModal
          permit={trackerModalPermit}
          buyers={buyers}
          matchedBuyers={getMatchedBuyersForPermit(trackerModalPermit)}
          onClose={() => setTrackerModalPermit(null)}
          onAddProject={handleAddProjectToBuyer}
        />
      )}
    </div>
  );
};
