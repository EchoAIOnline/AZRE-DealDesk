import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Award,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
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
  Radar,
  RefreshCw,
  Scale,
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
  DeedRole,
  DeveloperBuyerMatch,
  DeveloperLifecycleStatus,
  DeveloperProfile,
  DeveloperReviewItem,
  JURISDICTION_DEFINITIONS,
  OwnershipChainSummary,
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
  onBack?: () => void;
}

type PieTab = 'overview' | 'feed' | 'developers' | 'reviews' | 'collectors' | 'events' | 'setup';
type TimeframeOption = '30d' | '6m' | '12m' | 'all';
type QuickFilter = 'all' | 'luxury' | 'new_construction' | 'demolition' | 'land_disturbance' | 'co' | 'flagged';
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
);

ALTER TABLE public.pie_scrape_runs ADD COLUMN IF NOT EXISTS pages_fetched INTEGER;
ALTER TABLE public.pie_scrape_runs ADD COLUMN IF NOT EXISTS exhausted_date_range BOOLEAN;
ALTER TABLE public.pie_scrape_runs ADD COLUMN IF NOT EXISTS date_range_days INTEGER;

CREATE TABLE IF NOT EXISTS public.pie_deed_records (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    organization_id TEXT NOT NULL DEFAULT 'org_azre_00001',
    jurisdiction_id TEXT NOT NULL,
    parcel_id TEXT NOT NULL,
    address TEXT NOT NULL,
    normalized_address TEXT NOT NULL DEFAULT '',
    instrument_number TEXT NOT NULL,
    deed_type TEXT NOT NULL DEFAULT '',
    transaction_type TEXT NOT NULL DEFAULT 'unknown',
    is_arms_length BOOLEAN NOT NULL DEFAULT false,
    grantor TEXT NOT NULL DEFAULT '',
    grantee TEXT NOT NULL DEFAULT '',
    recording_date DATE,
    sale_date DATE,
    sale_price NUMERIC,
    role TEXT NOT NULL DEFAULT 'unknown',
    source_name TEXT,
    source_url TEXT,
    verification_status TEXT NOT NULL DEFAULT 'imported',
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT pie_deeds_org_jur_inst_unique UNIQUE (organization_id, jurisdiction_id, instrument_number)
);

CREATE TABLE IF NOT EXISTS public.pie_developer_reviews (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    organization_id TEXT NOT NULL DEFAULT 'org_azre_00001',
    developer_key TEXT NOT NULL,
    developer_name TEXT NOT NULL,
    lifecycle_status TEXT NOT NULL DEFAULT 'identified_developer',
    status TEXT NOT NULL DEFAULT 'pending',
    associated_llcs JSONB NOT NULL DEFAULT '[]'::jsonb,
    principals JSONB NOT NULL DEFAULT '[]'::jsonb,
    matched_buyer_id TEXT,
    matched_buyer_name TEXT,
    suggested_projects JSONB NOT NULL DEFAULT '[]'::jsonb,
    missing_contact_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
    missing_criteria_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
    evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
    notes TEXT,
    submitted_by TEXT,
    reviewed_by TEXT,
    reviewed_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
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

function formatLifecycleStage(stage: string): string {
  switch (stage) {
    case 'land_acquisition': return 'Land Acq.';
    case 'demolition': return 'Demolition';
    case 'land_disturbance': return 'Land Disturb.';
    case 'new_construction': return 'Construction';
    case 'inspections': return 'Inspections';
    case 'co_issued': return 'CO Issued';
    case 'resale': return 'Resale';
    default: return 'Permit';
  }
}

function formatDevLifecycleLabel(status: DeveloperLifecycleStatus): string {
  switch (status) {
    case 'identified_developer': return 'Identified Developer';
    case 'verified_developer': return 'Verified Developer';
    case 'prospective_buyer': return 'Prospective Buyer';
    case 'eligible_buyer': return 'Eligible Buyer';
    default: return status;
  }
}

function formatDevLifecycleBadgeClass(status: DeveloperLifecycleStatus): string {
  switch (status) {
    case 'eligible_buyer':
      return 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';
    case 'prospective_buyer':
      return 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800';
    case 'verified_developer':
      return 'bg-violet-100 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800';
    default:
      return 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700';
  }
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
  onBack,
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
  const [exhaustDateRange, setExhaustDateRange] = useState(false);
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

  // Deed reconstruction & import state
  const [ownershipChain, setOwnershipChain] = useState<OwnershipChainSummary | null>(null);
  const [loadingOwnership, setLoadingOwnership] = useState(false);
  const [cobbLookup, setCobbLookup] = useState<{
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
  } | null>(null);
  const [loadingCobbLookup, setLoadingCobbLookup] = useState(false);
  const [deedJurisdictionId, setDeedJurisdictionId] = useState<string>('cobb');
  const [isImportingDeeds, setIsImportingDeeds] = useState(false);
  const deedFileInputRef = useRef<HTMLInputElement | null>(null);
  const [savingDeed, setSavingDeed] = useState(false);
  const [deedForm, setDeedForm] = useState({
    parcelId: '',
    address: '',
    instrumentNumber: '',
    deedType: 'Warranty Deed',
    grantor: '',
    grantee: '',
    saleDate: '',
    salePrice: '',
    role: 'acquisition' as DeedRole,
    notes: '',
  });

  // Developer Review Queue state
  const [reviews, setReviews] = useState<DeveloperReviewItem[]>([]);
  const [reviewFilter, setReviewFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('pending');
  const [loadingReviews, setLoadingReviews] = useState(false);
  const [submittingReviewKey, setSubmittingReviewKey] = useState<string | null>(null);
  const [decidingReviewId, setDecidingReviewId] = useState<string | null>(null);
  const [reviewDraftLifecycle, setReviewDraftLifecycle] = useState<Record<string, DeveloperLifecycleStatus>>({});
  const [reviewDraftNotes, setReviewDraftNotes] = useState<Record<string, string>>({});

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
        pieApi.queryPermits({ limit: 2000 }),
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

  const loadReviews = useCallback(async () => {
    setLoadingReviews(true);
    try {
      const res = await pieApi.getReviews('all');
      setReviews(res.reviews || []);
    } catch {
      // Non-fatal if reviews endpoint/table not ready yet
    } finally {
      setLoadingReviews(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
    loadReviews();
  }, [loadAll, loadReviews]);

  // Reset inspector side lookups when selected permit changes
  useEffect(() => {
    setOwnershipChain(null);
    setCobbLookup(null);
  }, [selectedPermit?.id]);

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
      if (quickFilter === 'flagged' && (!p.reviewStatus || p.reviewStatus === 'qualified')) {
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
    let flaggedCount = 0;
    const activeJurisdictions = new Set<string>();

    for (const p of timeframePermits) {
      activeJurisdictions.add(p.jurisdictionId);
      if (p.categories.includes('New residential single-family construction')) newConstruction++;
      if (p.isLuxuryCandidate) luxuryCandidates++;
      if (p.categories.includes('Residential demolition')) demolition++;
      if (p.categories.includes('Residential land disturbance')) landDisturbance++;
      if (p.categories.includes('Certificates of occupancy') || p.coDate) coCount++;
      if (p.reviewStatus && p.reviewStatus !== 'qualified') flaggedCount++;
    }

    const verifiedMatchedDevelopers = developerProfiles.filter((d) => d.verifiedMatchCount > 0).length;
    const reviewMatchedDevelopers = developerProfiles.filter(
      (d) => d.verifiedMatchCount === 0 && d.reviewMatchCount > 0
    ).length;

    return {
      totalPermits: timeframePermits.length,
      newConstruction,
      luxuryCandidates,
      demolition,
      landDisturbance,
      coCount,
      flaggedCount,
      uniqueDevelopers: developerProfiles.length,
      matchedDevelopers: developerProfiles.filter((d) => d.matchedBuyers.length > 0).length,
      verifiedMatchedDevelopers,
      reviewMatchedDevelopers,
      activeJurisdictionCount: activeJurisdictions.size,
    };
  }, [timeframePermits, developerProfiles]);

  const timeframeShortLabel =
    timeframe === '30d' ? '30d' : timeframe === '6m' ? '6m' : timeframe === '12m' ? '12m' : 'all time';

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
      const res = await pieApi.collectBatch(undefined, {
        limitPerSource: exhaustDateRange ? 5000 : 250,
        daysBack: 183,
        exhaustDateRange,
      });
      const totalUpserted = res.runs.reduce((sum, r) => sum + r.recordsUpserted, 0);
      const totalEvents = res.runs.reduce((sum, r) => sum + r.eventsDetected, 0);
      const successCount = res.runs.filter(
        (r) => r.status === 'success' || r.status === 'partial'
      ).length;
      setBannerMessage({
        tone: totalUpserted > 0 ? 'success' : 'warning',
        text: `Collected ${totalUpserted.toLocaleString()} permits across ${successCount} of ${res.runs.length} automated sources (${totalEvents} new status/milestone events)${exhaustDateRange ? ' [full range]' : ''}.`,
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
        limitPerSource: exhaustDateRange ? 5000 : 250,
        daysBack: 183,
        exhaustDateRange,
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

  const handleLoadOwnershipChain = async (permit: PermitRecord) => {
    setLoadingOwnership(true);
    try {
      const chain = await pieApi.getOwnershipChain({
        jurisdictionId: permit.jurisdictionId,
        parcelId: permit.parcelId,
        address: permit.address,
      });
      setOwnershipChain(chain);
    } catch (err: any) {
      setBannerMessage({
        tone: 'error',
        text: err?.message || 'Could not load ownership chain.',
      });
    } finally {
      setLoadingOwnership(false);
    }
  };

  const handleLookupCobbInspections = async (permit: PermitRecord) => {
    setLoadingCobbLookup(true);
    try {
      const res = await pieApi.lookupCobbInspections({
        address: permit.address,
        parcelId: permit.parcelId,
      });
      setCobbLookup(res);
    } catch (err: any) {
      setBannerMessage({
        tone: 'error',
        text: err?.message || 'Could not query Cobb County inspections.',
      });
    } finally {
      setLoadingCobbLookup(false);
    }
  };

  const handleDeedFileUpload = async (file: File) => {
    setIsImportingDeeds(true);
    setBannerMessage(null);
    try {
      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = '';
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      const res = await pieApi.importDeedFile(deedJurisdictionId, file.name, btoa(binary));
      setBannerMessage({
        tone: res.importedCount > 0 ? 'success' : 'warning',
        text: `Imported ${res.importedCount} deed record${res.importedCount === 1 ? '' : 's'} into PIE ownership history.`,
      });
    } catch (err: any) {
      setBannerMessage({
        tone: 'error',
        text: err?.message || 'Deed file import failed.',
      });
    } finally {
      setIsImportingDeeds(false);
      if (deedFileInputRef.current) deedFileInputRef.current.value = '';
    }
  };

  const handleSaveManualDeed = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deedForm.parcelId.trim() || !deedForm.instrumentNumber.trim() || !deedForm.grantee.trim()) {
      setBannerMessage({
        tone: 'warning',
        text: 'Parcel ID, Instrument #, and Grantee are required to save a deed record.',
      });
      return;
    }
    setSavingDeed(true);
    setBannerMessage(null);
    try {
      const priceNum = deedForm.salePrice.trim()
        ? Number(deedForm.salePrice.replace(/[^0-9.]/g, ''))
        : null;
      await pieApi.saveDeed({
        jurisdictionId: deedJurisdictionId,
        parcelId: deedForm.parcelId.trim(),
        address: deedForm.address.trim() || deedForm.parcelId.trim(),
        instrumentNumber: deedForm.instrumentNumber.trim(),
        deedType: deedForm.deedType.trim() || 'Warranty Deed',
        grantor: deedForm.grantor.trim(),
        grantee: deedForm.grantee.trim(),
        saleDate: deedForm.saleDate || null,
        salePrice: priceNum && Number.isFinite(priceNum) ? priceNum : null,
        role: deedForm.role,
        verificationStatus: 'verified',
        sourceName: 'Manual Dispositions Research',
        notes: deedForm.notes.trim() || undefined,
      });
      setBannerMessage({
        tone: 'success',
        text: `Saved deed instrument ${deedForm.instrumentNumber.trim()} (classified automatically for arm's-length validity).`,
      });
      setDeedForm({
        parcelId: '',
        address: '',
        instrumentNumber: '',
        deedType: 'Warranty Deed',
        grantor: '',
        grantee: '',
        saleDate: '',
        salePrice: '',
        role: 'acquisition',
        notes: '',
      });
    } catch (err: any) {
      setBannerMessage({
        tone: 'error',
        text: err?.message || 'Could not save deed record.',
      });
    } finally {
      setSavingDeed(false);
    }
  };

  const handleSubmitDeveloperReview = async (dev: DeveloperProfile) => {
    setSubmittingReviewKey(dev.developerKey);
    setBannerMessage(null);
    try {
      const missingContactFields: string[] = [];
      if (dev.phones.length === 0) missingContactFields.push('Phone');
      if (dev.emails.length === 0) missingContactFields.push('Email');
      if (dev.principals.length === 0) missingContactFields.push('Principal Name');
      const topMatch = dev.matchedBuyers[0];
      const evidence = [
        `${dev.totalProjects} grouped projects (${dev.totalPermits} permits) across ${dev.jurisdictions.join(', ')}`,
        ...(topMatch ? topMatch.evidence.slice(0, 2) : []),
      ];
      await pieApi.submitReview({
        developerKey: dev.developerKey,
        developerName: dev.displayName,
        lifecycleStatus: 'identified_developer',
        associatedLlcs: dev.associatedLlcs.slice(0, 8),
        principals: dev.principals.slice(0, 8),
        matchedBuyerId: topMatch ? String(topMatch.buyerId) : null,
        matchedBuyerName: topMatch ? topMatch.companyName || topMatch.buyerName : null,
        suggestedProjects: dev.projects.slice(0, 5).map((p) => ({
          projectKey: p.projectKey,
          address: p.baseAddress,
          parcelId: p.parcelId,
          jurisdictionId: p.jurisdictionId,
          permitNumber: p.permits[0]?.permitNumber,
          role: 'Developer',
        })),
        missingContactFields,
        missingCriteriaFields: ['Target Buy Box / Price Range', 'Preferred Counties / ZIPs'],
        evidence,
      });
      await loadReviews();
      setBannerMessage({
        tone: 'success',
        text: `Queued "${dev.displayName}" for Dispositions Manager review. No DealDesk buyer record was created or modified.`,
      });
    } catch (err: any) {
      setBannerMessage({
        tone: 'error',
        text: err?.message || 'Could not submit developer for review.',
      });
    } finally {
      setSubmittingReviewKey(null);
    }
  };

  const handleDecideReview = async (
    item: DeveloperReviewItem,
    decision: 'approved' | 'rejected'
  ) => {
    setDecidingReviewId(item.id);
    setBannerMessage(null);
    try {
      const lifecycleStatus = reviewDraftLifecycle[item.id] || item.lifecycleStatus;
      const notes = reviewDraftNotes[item.id] ?? item.notes ?? '';
      await pieApi.decideReview({
        id: item.id,
        decision,
        lifecycleStatus,
        notes,
      });
      await loadReviews();
      setBannerMessage({
        tone: 'success',
        text: `Review for "${item.developerName}" marked ${decision} (${formatDevLifecycleLabel(lifecycleStatus)}).`,
      });
    } catch (err: any) {
      setBannerMessage({
        tone: 'error',
        text: err?.message || 'Failed to update review decision.',
      });
    } finally {
      setDecidingReviewId(null);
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
      'Review Status',
      'Validation Flags',
      'Applied Date',
      'Issued Date',
      'Final Inspection Date',
      'CO Date',
      'Construction Valuation',
      'Assessed Land Value',
      'Assessed Bldg Value',
      'Assessed Total Value',
      'Land Acquisition Price',
      'Resale Price',
      'SqFt',
      'Developer Company',
      'Contractor',
      'Applicant',
      'Owner',
      'Architect',
      'Phone',
      'Email',
      'Matched Buyers',
      'Match Confidence',
      'Source Type',
      'Source URL',
    ];
    const lines = [
      headers.join(','),
      ...filteredPermits.map((p) => {
        const mbList = getMatchedBuyersForPermit(p);
        const matchedB = mbList
          .map((m) => (m.companyName ? `${m.companyName} (${m.buyerName})` : m.buyerName))
          .join(' | ');
        const matchedConf = mbList
          .map((m) => `${m.confidence}${m.requiresReview ? ' (Review)' : ''}`)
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
          p.reviewStatus || 'qualified',
          (p.validationFlags || []).map((f) => f.message).join(' | '),
          p.appliedDate || '',
          p.issuedDate || '',
          p.finalInspectionDate || '',
          p.coDate || '',
          p.valuation ?? '',
          p.assessedLandValue ?? '',
          p.assessedBuildingValue ?? '',
          p.assessedTotalValue ?? '',
          p.landAcquisitionPrice ?? '',
          p.salePrice ?? '',
          p.sqft ?? '',
          p.developerCompany || '',
          p.contractorName || '',
          p.applicantName || '',
          p.ownerName || '',
          p.architectName || '',
          p.contractorPhone || '',
          p.contractorEmail || '',
          matchedB,
          matchedConf,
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
      <div className="px-4 py-2 bg-white dark:bg-[#172235] border-b border-gray-200 dark:border-gray-700 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="p-1.5 rounded-lg border border-gray-200 dark:border-gray-600/80 bg-gray-50 dark:bg-[#0B1220] text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors shrink-0"
              title="Back to AZRE Tools"
              aria-label="Back to AZRE Tools"
            >
              <ArrowLeft size={15} />
            </button>
          )}
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-sky-500 to-blue-700 text-white flex items-center justify-center shrink-0 shadow-sm">
            <Radar size={17} />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm sm:text-base font-bold tracking-tight text-gray-900 dark:text-white leading-tight truncate">
              AZRE Permit Intelligence Engine (PIE)
            </h1>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-gray-500 dark:text-gray-400 leading-tight tabular-nums">
              <span className="truncate">Luxury Residential Infill & Developer Intelligence across 16 Metro Atlanta Jurisdictions</span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => setActiveTab('setup')}
                className="text-blue-600 dark:text-blue-400 hover:underline font-medium shrink-0"
              >
                {overview?.persistenceMode === 'supabase'
                  ? 'Storage: Supabase Active'
                  : 'Storage: Session Cache (Setup SQL)'}
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <label
            className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220] text-[11px] font-medium text-gray-700 dark:text-gray-300 cursor-pointer select-none whitespace-nowrap"
            title="When enabled, partitions ArcGIS queries by date window until the full 6-month range is exhausted (up to 5,000 records/source)."
          >
            <input
              type="checkbox"
              checked={exhaustDateRange}
              onChange={(e) => setExhaustDateRange(e.target.checked)}
              className="rounded border-gray-400 text-blue-600 focus:ring-blue-500"
            />
            Full Range
          </label>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredPermits.length === 0}
            className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-gray-300 dark:border-gray-600 bg-white dark:bg-[#0B1220] text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-40 transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download size={13} />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleCollectAllLive}
            disabled={isBatchCollecting}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60 transition-colors flex items-center gap-1.5 whitespace-nowrap shadow-sm"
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
      <div className="px-4 py-1.5 bg-white dark:bg-[#111a2b] border-b border-gray-200 dark:border-gray-700 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto">
          {(
            [
              { id: 'overview', label: 'Overview' },
              { id: 'feed', label: `Permit Feed (${permits.length.toLocaleString()} total)` },
              { id: 'developers', label: `Developers (${developerProfiles.length.toLocaleString()})` },
              {
                id: 'reviews',
                label: `Review Queue (${reviews.filter((r) => r.status === 'pending').length})`,
              },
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
          className={`mx-4 mt-2 px-3 py-1.5 rounded-lg border text-xs flex items-center justify-between gap-3 shrink-0 ${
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
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
        {/* TAB: OVERVIEW */}
        {activeTab === 'overview' && (
          <div className="space-y-3">
            {/* 6-Card KPI Strip */}
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5 tabular-nums">
              <div className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl px-3 py-2.5 flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-blue-500/15 text-blue-500 flex items-center justify-center shrink-0">
                  <Layers size={16} />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate leading-tight">
                    Total Permits ({timeframeShortLabel})
                  </div>
                  <div className="text-lg font-bold font-mono text-gray-900 dark:text-white leading-tight">
                    {kpiStats.totalPermits.toLocaleString()}
                  </div>
                </div>
              </div>

              <div className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl px-3 py-2.5 flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
                  <Home size={16} />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate leading-tight">New Construction</div>
                  <div className="text-lg font-bold font-mono text-gray-900 dark:text-white leading-tight">
                    {kpiStats.newConstruction.toLocaleString()}
                  </div>
                </div>
              </div>

              <div className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl px-3 py-2.5 flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
                  <Award size={16} />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate leading-tight">Luxury Candidates</div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-lg font-bold font-mono text-amber-600 dark:text-amber-400 leading-tight">
                      {kpiStats.luxuryCandidates.toLocaleString()}
                    </span>
                    {kpiStats.flaggedCount > 0 && (
                      <span className="text-[10px] text-red-500/90 dark:text-red-400/90 font-medium truncate">
                        {kpiStats.flaggedCount} flagged
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setActiveTab('developers')}
                className="text-left bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 hover:border-violet-500/60 rounded-xl px-3 py-2.5 flex items-center gap-2.5 transition-colors"
              >
                <div className="w-8 h-8 rounded-lg bg-violet-500/15 text-violet-500 flex items-center justify-center shrink-0">
                  <Users size={16} />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate leading-tight">Unique Developers</div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-lg font-bold font-mono text-gray-900 dark:text-white leading-tight">
                      {kpiStats.uniqueDevelopers.toLocaleString()}
                    </span>
                    {(kpiStats.verifiedMatchedDevelopers > 0 || kpiStats.reviewMatchedDevelopers > 0) && (
                      <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium truncate">
                        {kpiStats.verifiedMatchedDevelopers} verified
                        {kpiStats.reviewMatchedDevelopers > 0 ? ` · ${kpiStats.reviewMatchedDevelopers} rev.` : ''}
                      </span>
                    )}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('collectors')}
                className="text-left bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 hover:border-teal-500/60 rounded-xl px-3 py-2.5 flex items-center gap-2.5 transition-colors"
              >
                <div className="w-8 h-8 rounded-lg bg-teal-500/15 text-teal-500 flex items-center justify-center shrink-0">
                  <MapPin size={16} />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate leading-tight">Jurisdictions</div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-lg font-bold font-mono text-gray-900 dark:text-white leading-tight">
                      16
                    </span>
                    <span className="text-[10px] text-gray-500 dark:text-gray-400 truncate">
                      {kpiStats.activeJurisdictionCount} populated
                    </span>
                  </div>
                </div>
              </button>

              <div className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl px-3 py-2.5 flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-sky-500/15 text-sky-500 flex items-center justify-center shrink-0">
                  <CheckCircle2 size={16} />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate leading-tight">Completions (COs)</div>
                  <div className="text-lg font-bold font-mono text-gray-900 dark:text-white leading-tight">
                    {kpiStats.coCount.toLocaleString()}
                  </div>
                </div>
              </div>
            </div>

            {/* 3-Panel Row: Map + Permits by Jurisdiction + Construction Trends */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
              {/* Left: Metro Atlanta Map */}
              <div className="lg:col-span-5 bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-3 flex flex-col">
                <div className="flex items-center justify-between mb-2">
                  <h2 className="text-xs font-bold text-gray-900 dark:text-white">
                    Permit Activity — Metro Atlanta
                  </h2>
                  <span className="text-[10px] text-gray-500 dark:text-gray-400 tabular-nums">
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
              <div className="lg:col-span-3 bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-3 flex flex-col">
                <div className="flex items-center justify-between mb-2">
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
                  <div className="space-y-1.5 flex-1 justify-center flex flex-col tabular-nums">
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
                            className={`w-24 truncate shrink-0 ${
                              active
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-gray-700 dark:text-gray-300 group-hover:text-gray-900 dark:group-hover:text-white'
                            }`}
                          >
                            {item.name}
                          </span>
                          <div className="flex-1 h-2.5 bg-gray-100 dark:bg-[#0B1220] rounded-sm overflow-hidden">
                            <div
                              className={`h-full rounded-sm transition-all ${
                                active ? 'bg-amber-500' : 'bg-amber-500/80 group-hover:bg-amber-500'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="w-9 text-right font-mono text-gray-700 dark:text-gray-300 shrink-0">
                            {item.count.toLocaleString()}
                          </span>
                        </button>
                      );
                    })}
                    {jurisdictionBreakdown.othersCount > 0 && (
                      <div className="w-full flex items-center gap-2 text-[11px] pt-0.5">
                        <span className="w-24 truncate text-gray-500 dark:text-gray-400 shrink-0">
                          Others ({jurisdictionBreakdown.othersJurCount})
                        </span>
                        <div className="flex-1 h-2.5 bg-gray-100 dark:bg-[#0B1220] rounded-sm overflow-hidden">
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
                        <span className="w-9 text-right font-mono text-gray-500 dark:text-gray-400 shrink-0">
                          {jurisdictionBreakdown.othersCount.toLocaleString()}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Right: Construction Trends Chart */}
              <div className="lg:col-span-4 bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-3 flex flex-col">
                <div className="flex items-center justify-between mb-1.5">
                  <h2 className="text-xs font-bold text-gray-900 dark:text-white">
                    Construction Trends
                  </h2>
                  <div className="flex items-center gap-2.5 text-[10px] text-gray-500 dark:text-gray-400">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-amber-400" />
                      New Construction
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-purple-400" />
                      Luxury Candidates
                    </span>
                  </div>
                </div>
                <div className="flex-1 min-h-[210px]">
                  {trendSeries.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-xs text-gray-500 dark:text-gray-400 text-center px-4">
                      Monthly chart populates as dated permits are collected.
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height={220}>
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
            <div className="flex flex-col xl:flex-row gap-3 items-start">
              {/* Left Table Region */}
              <div className="w-full xl:flex-1 min-w-0 bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden flex flex-col">
                {/* Quick Filter Bar */}
                <div className="px-3 pt-2 border-b border-gray-200 dark:border-gray-700 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3 overflow-x-auto text-xs tabular-nums">
                    {(
                      [
                        { id: 'all', label: `All Permits (${kpiStats.totalPermits.toLocaleString()})` },
                        { id: 'luxury', label: `Luxury (${kpiStats.luxuryCandidates.toLocaleString()})` },
                        { id: 'new_construction', label: `New Construction (${kpiStats.newConstruction.toLocaleString()})` },
                        { id: 'demolition', label: `Demolition (${kpiStats.demolition.toLocaleString()})` },
                        { id: 'land_disturbance', label: `Land Disturb. (${kpiStats.landDisturbance.toLocaleString()})` },
                        { id: 'co', label: `COs (${kpiStats.coCount.toLocaleString()})` },
                        { id: 'flagged', label: `Flagged / Excl. (${kpiStats.flaggedCount.toLocaleString()})` },
                      ] as Array<{ id: QuickFilter; label: string }>
                    ).map((qf) => (
                      <button
                        key={qf.id}
                        type="button"
                        onClick={() => setQuickFilter(qf.id)}
                        className={`pb-2 border-b-2 font-medium whitespace-nowrap transition-colors ${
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
                <div className="p-2 border-b border-gray-200 dark:border-gray-700 flex flex-wrap items-center gap-1.5 text-xs">
                  <div className="relative flex-1 min-w-[180px]">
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
                          <th className="py-1.5 px-2.5 whitespace-nowrap">Permit #</th>
                          <th className="py-1.5 px-2.5">Address</th>
                          <th className="py-1.5 px-2.5 whitespace-nowrap">Jurisdiction</th>
                          <th className="py-1.5 px-2.5">Permit Type</th>
                          <th className="py-1.5 px-2.5">Developer</th>
                          <th className="py-1.5 px-2.5">Contractor</th>
                          <th className="py-1.5 px-2.5">Applicant</th>
                          <th className="py-1.5 px-2.5 whitespace-nowrap text-right">Valuation</th>
                          <th className="py-1.5 px-2.5 whitespace-nowrap">Status</th>
                          <th className="py-1.5 px-2.5 whitespace-nowrap">Issued</th>
                          <th className="py-1.5 px-2.5 whitespace-nowrap">Milestones</th>
                          <th className="py-1.5 px-2.5 text-right whitespace-nowrap">Tracker</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200 dark:divide-gray-700/70 text-[11px]">
                        {pagedPermits.map((permit) => {
                          const isSelected = selectedPermit?.id === permit.id;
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
                              <td className="py-1.5 px-2.5 font-mono font-medium text-blue-600 dark:text-blue-400 whitespace-nowrap tabular-nums">
                                <div className="flex items-center gap-1">
                                  <span>{permit.permitNumber}</span>
                                  {permit.isLuxuryCandidate && (
                                    <span
                                      title={permit.luxuryReason || 'Luxury Infill Candidate'}
                                      className="inline-flex items-center shrink-0"
                                    >
                                      <Award size={11} className="text-amber-500" />
                                    </span>
                                  )}
                                  {permit.reviewStatus && permit.reviewStatus !== 'qualified' && (
                                    <span
                                      title={(permit.validationFlags || [])
                                        .filter((f) => f.severity === 'error')
                                        .map((f) => f.message)
                                        .join(' | ') || `Validation: ${permit.reviewStatus}`}
                                      className="inline-flex items-center shrink-0"
                                    >
                                      <AlertCircle size={11} className="text-red-500" />
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-1.5 px-2.5 min-w-[130px] max-w-[185px]">
                                <div className="font-medium text-gray-900 dark:text-white truncate">
                                  {permit.address}
                                </div>
                              </td>
                              <td className="py-1.5 px-2.5 whitespace-nowrap text-gray-700 dark:text-gray-300">
                                {permit.jurisdictionName.replace(/^City of\s+/i, '')}
                              </td>
                              <td className="py-1.5 px-2.5 min-w-[115px] max-w-[165px]">
                                <div className="text-gray-900 dark:text-gray-100 truncate">
                                  {primaryCat}
                                </div>
                              </td>
                              <td className="py-1.5 px-2.5 min-w-[110px] max-w-[160px]">
                                {permit.developerCompany ? (
                                  <div>
                                    <div className="text-gray-900 dark:text-gray-100 truncate font-medium">
                                      {permit.developerCompany}
                                    </div>
                                    {matchedBuyers.length > 0 && (
                                      <div
                                        className={`text-[10px] font-medium truncate ${
                                          matchedBuyers[0].requiresReview
                                            ? 'text-amber-600 dark:text-amber-400'
                                            : 'text-emerald-600 dark:text-emerald-400'
                                        }`}
                                      >
                                        {matchedBuyers[0].requiresReview ? 'Review: ' : `${matchedBuyers[0].confidence}: `}
                                        {matchedBuyers[0].companyName || matchedBuyers[0].buyerName}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-gray-400">—</span>
                                )}
                              </td>
                              <td className="py-1.5 px-2.5 min-w-[100px] max-w-[150px]">
                                <div className="text-gray-700 dark:text-gray-300 truncate">
                                  {permit.contractorName || <span className="text-gray-400">—</span>}
                                </div>
                              </td>
                              <td className="py-1.5 px-2.5 min-w-[95px] max-w-[140px]">
                                <div className="text-gray-600 dark:text-gray-400 truncate">
                                  {permit.applicantName || <span className="text-gray-400">—</span>}
                                </div>
                              </td>
                              <td className="py-1.5 px-2.5 text-right font-mono text-gray-900 dark:text-gray-100 whitespace-nowrap tabular-nums">
                                {formatCurrency(permit.valuation)}
                              </td>
                              <td className="py-1.5 px-2.5 whitespace-nowrap">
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
                              <td className="py-1.5 px-2.5 font-mono text-gray-600 dark:text-gray-300 whitespace-nowrap tabular-nums">
                                {formatDateShort(permit.issuedDate || permit.appliedDate || permit.statusDate)}
                              </td>
                              <td className="py-1.5 px-2.5 whitespace-nowrap">
                                <MilestoneDots permit={permit} />
                              </td>
                              <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setTrackerModalPermit(permit);
                                  }}
                                  className="px-1.5 py-0.5 rounded border border-gray-300 dark:border-gray-600 hover:border-blue-500 text-[10px] font-medium text-gray-700 dark:text-gray-200 hover:text-blue-600 dark:hover:text-blue-400 inline-flex items-center gap-1"
                                  title="Add to Buyer Project Tracker"
                                >
                                  <Plus size={10} />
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
                  <div className="px-3 py-2 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400 tabular-nums">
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
                <div className="w-full xl:w-[360px] 2xl:w-[395px] shrink-0 bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden flex flex-col">
                  {/* Inspector Header */}
                  <div className="p-3 border-b border-gray-200 dark:border-gray-700 flex items-start justify-between gap-2.5">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-gray-900 dark:text-white truncate">
                        {selectedPermit.address}
                      </h3>
                      <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums truncate">
                        {selectedPermit.jurisdictionName} · Permit #{selectedPermit.permitNumber}
                      </div>
                      {selectedPermit.isLuxuryCandidate && (
                        <div className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 mt-0.5 flex items-center gap-1">
                          <Award size={11} />
                          <span className="truncate">
                            Luxury Infill Candidate{selectedPermit.luxuryReason ? ` · ${selectedPermit.luxuryReason}` : ''}
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="px-2 py-0.5 rounded border border-amber-500/40 text-amber-600 dark:text-amber-400 text-[10px] font-semibold">
                        {selectedPermit.status}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedPermit(null)}
                        className="p-1 rounded text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800"
                        title="Close Inspector"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Inspector Tabs */}
                  <div className="px-3 pt-1.5 border-b border-gray-200 dark:border-gray-700 flex items-center gap-3.5 text-xs">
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
                        className={`pb-1.5 border-b-2 font-medium transition-colors ${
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
                  <div className="p-3 space-y-3 text-xs">
                    {inspectorTab === 'details' && (
                      <>
                        {selectedPermit.reviewStatus && selectedPermit.reviewStatus !== 'qualified' && (
                          <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-800/80 text-[11px] text-red-800 dark:text-red-300 space-y-1">
                            <div className="font-semibold uppercase tracking-wide">
                              {selectedPermit.reviewStatus === 'excluded'
                                ? 'Excluded from Luxury Residential Intelligence'
                                : 'Flagged for Data Validation Review'}
                            </div>
                            {(selectedPermit.validationFlags || [])
                              .filter((f) => f.severity === 'error' || f.severity === 'warning')
                              .map((f, i) => (
                                <div key={i} className="leading-snug">
                                  · {f.message}
                                </div>
                              ))}
                          </div>
                        )}
                        {selectedPermit.correctionNotes && selectedPermit.correctionNotes.length > 0 && (
                          <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-[10px] text-amber-800 dark:text-amber-300 space-y-0.5">
                            <div className="font-semibold">Audit Correction History</div>
                            {selectedPermit.correctionNotes.map((n, i) => (
                              <div key={i}>· {n}</div>
                            ))}
                          </div>
                        )}
                        <div className="space-y-1.5 tabular-nums">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-gray-500 dark:text-gray-400">Permit Type</span>
                            <span className="font-medium text-gray-900 dark:text-white text-right">
                              {selectedPermit.categories[0] || selectedPermit.rawType}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-gray-500 dark:text-gray-400">Construction Valuation</span>
                            <span className="font-mono font-semibold text-gray-900 dark:text-white">
                              {formatCurrency(selectedPermit.valuation)}
                            </span>
                          </div>
                          {(selectedPermit.assessedLandValue || selectedPermit.assessedTotalValue) && (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-gray-500 dark:text-gray-400">Assessed Land / Total</span>
                              <span className="font-mono text-gray-900 dark:text-white">
                                {formatCurrency(selectedPermit.assessedLandValue)} /{' '}
                                {formatCurrency(selectedPermit.assessedTotalValue)}
                              </span>
                            </div>
                          )}
                          {(selectedPermit.landAcquisitionPrice || selectedPermit.salePrice) && (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-gray-500 dark:text-gray-400">Land Acq. / Resale</span>
                              <span className="font-mono text-gray-900 dark:text-white">
                                {formatCurrency(selectedPermit.landAcquisitionPrice)} /{' '}
                                {formatCurrency(selectedPermit.salePrice)}
                              </span>
                            </div>
                          )}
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
                            <span className="text-gray-500 dark:text-gray-400">Economic Developer</span>
                            <span className="font-medium text-gray-900 dark:text-white text-right truncate max-w-[190px]">
                              {selectedPermit.developerCompany || '—'}
                            </span>
                          </div>
                          {selectedPermit.contractorName && (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-gray-500 dark:text-gray-400">General Contractor</span>
                              <span className="font-medium text-gray-900 dark:text-white text-right truncate max-w-[190px]">
                                {selectedPermit.contractorName}
                              </span>
                            </div>
                          )}
                          {selectedPermit.ownerName && (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-gray-500 dark:text-gray-400">Property Owner</span>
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
                        <div className="space-y-1.5">
                          <div className="flex justify-between gap-2">
                            <span className="text-gray-500 dark:text-gray-400">Property Owner</span>
                            <span className="text-gray-900 dark:text-white text-right">
                              {selectedPermit.ownerName || '—'}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-gray-500 dark:text-gray-400">Economic Developer</span>
                            <span className="font-semibold text-gray-900 dark:text-white text-right">
                              {selectedPermit.developerCompany || '—'}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-gray-500 dark:text-gray-400">General Contractor</span>
                            <span className="text-gray-900 dark:text-white text-right">
                              {selectedPermit.contractorName || '—'}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-gray-500 dark:text-gray-400">Permit Applicant</span>
                            <span className="text-gray-900 dark:text-white text-right">
                              {selectedPermit.applicantName || '—'}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-gray-500 dark:text-gray-400">Architect / Designer</span>
                            <span className="text-gray-900 dark:text-white text-right">
                              {selectedPermit.architectName || '—'}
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
                          <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700 space-y-1.5 tabular-nums">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-gray-900 dark:text-white">
                                Project History
                              </span>
                              <button
                                type="button"
                                onClick={() => openDeveloperDossier(selectedPermit)}
                                className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                              >
                                Open Dossier ({selectedPermitDevProfile.totalProjects} proj.)
                              </button>
                            </div>
                            <div className="text-[11px] text-gray-600 dark:text-gray-300">
                              {selectedPermitDevProfile.totalProjects} Projects ({selectedPermitDevProfile.totalPermits} permits) ·{' '}
                              {selectedPermitDevProfile.luxuryCount} Luxury · Const. Val{' '}
                              {formatCurrency(selectedPermitDevProfile.totalValuation)}
                            </div>
                          </div>
                        )}

                        {selectedPermitMatchedBuyers.length > 0 && (
                          <div className="space-y-2">
                            <div className="font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                              <UserCheck size={14} />
                              Associated DealDesk Buyers
                            </div>
                            {selectedPermitMatchedBuyers.map((mb) => {
                              const fullBuyer = buyerById.get(String(mb.buyerId));
                              return (
                                <div
                                  key={mb.buyerId}
                                  className={`p-2.5 rounded-lg border space-y-1.5 ${
                                    mb.requiresReview
                                      ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800'
                                      : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="min-w-0">
                                      <div className="font-semibold text-gray-900 dark:text-white truncate">
                                        {mb.companyName || mb.buyerName}
                                      </div>
                                      <div
                                        className={`text-[11px] ${
                                          mb.requiresReview
                                            ? 'text-amber-700 dark:text-amber-300'
                                            : 'text-emerald-700 dark:text-emerald-300'
                                        }`}
                                      >
                                        {mb.confidence}
                                        {mb.requiresReview ? ' (Manual Review)' : ''} · {mb.matchType}
                                        {mb.matchedPartyRole ? ` via ${mb.matchedPartyRole}` : ''}
                                      </div>
                                    </div>
                                    {fullBuyer && onViewBuyer && (
                                      <button
                                        type="button"
                                        onClick={() => onViewBuyer(fullBuyer)}
                                        className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-medium shrink-0"
                                      >
                                        Open Buyer
                                      </button>
                                    )}
                                  </div>
                                  {mb.evidence.length > 0 && (
                                    <div className="text-[10px] text-gray-600 dark:text-gray-300 space-y-0.5">
                                      {mb.evidence.map((ev, i) => (
                                        <div key={i}>· {ev}</div>
                                      ))}
                                    </div>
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

                        {/* Deed & Ownership Chain Reconstruction */}
                        <div className="pt-2 border-t border-gray-200 dark:border-gray-700 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-gray-800 dark:text-gray-200 inline-flex items-center gap-1">
                              <Scale size={12} className="text-violet-500" />
                              Deed & Ownership Chain
                            </span>
                            <button
                              type="button"
                              disabled={loadingOwnership}
                              onClick={() => handleLoadOwnershipChain(selectedPermit)}
                              className="px-2 py-1 rounded border border-violet-300 dark:border-violet-700 text-[10px] font-medium text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-950/40 disabled:opacity-50"
                            >
                              {loadingOwnership ? 'Loading...' : ownershipChain ? 'Refresh' : 'Load Chain'}
                            </button>
                          </div>

                          {ownershipChain && (
                            <div className="p-2 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700 space-y-1.5 text-[11px]">
                              <div className="grid grid-cols-2 gap-1.5">
                                <div>
                                  <span className="text-gray-500 block text-[10px]">Pre-Dev Owner</span>
                                  <span className="text-gray-900 dark:text-white font-medium">
                                    {ownershipChain.preDevelopmentOwner || '—'}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-gray-500 block text-[10px]">Acquiring Developer</span>
                                  <span className="text-gray-900 dark:text-white font-medium">
                                    {ownershipChain.acquiringDeveloper || '—'}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-gray-500 block text-[10px]">Acq. Price (Arm&apos;s-Length)</span>
                                  <span className="font-mono text-gray-900 dark:text-white">
                                    {ownershipChain.acquisitionPrice
                                      ? formatCurrency(ownershipChain.acquisitionPrice)
                                      : '—'}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-gray-500 block text-[10px]">Completed Sale Price</span>
                                  <span className="font-mono text-emerald-600 dark:text-emerald-400">
                                    {ownershipChain.completedSalePrice
                                      ? formatCurrency(ownershipChain.completedSalePrice)
                                      : '—'}
                                  </span>
                                </div>
                              </div>
                              {(ownershipChain.incomingDeedInstrument || ownershipChain.outgoingDeedInstrument) && (
                                <div className="text-[10px] font-mono text-gray-500 dark:text-gray-400 pt-1 border-t border-gray-200 dark:border-gray-700/70">
                                  In: {ownershipChain.incomingDeedInstrument || '—'} · Out:{' '}
                                  {ownershipChain.outgoingDeedInstrument || '—'}
                                  {ownershipChain.verifiedTimelineDays
                                    ? ` · ${ownershipChain.verifiedTimelineDays}d`
                                    : ''}
                                </div>
                              )}
                              {ownershipChain.deeds.length === 0 && (
                                <div className="text-[10px] text-amber-600 dark:text-amber-400">
                                  No county deed records imported for this parcel yet. Import via Import &amp; Setup.
                                </div>
                              )}
                              {ownershipChain.nonArmsLengthTransfers.length > 0 && (
                                <div className="text-[10px] text-gray-500">
                                  Excluded {ownershipChain.nonArmsLengthTransfers.length} non-arm&apos;s-length transfer
                                  {ownershipChain.nonArmsLengthTransfers.length > 1 ? 's' : ''} (quitclaim / related-party / nominal).
                                </div>
                              )}
                              {ownershipChain.timelineMilestones.length > 0 && (
                                <div className="space-y-0.5 pt-1 border-t border-gray-200 dark:border-gray-700/70">
                                  {ownershipChain.timelineMilestones.slice(0, 6).map((ms, idx) => (
                                    <div key={idx} className="text-[10px] text-gray-600 dark:text-gray-300 flex gap-1.5">
                                      <span className="font-mono text-gray-400 shrink-0">{ms.date.slice(0, 10)}</span>
                                      <span className="truncate">{ms.label}</span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                          {selectedPermit.jurisdictionId === 'cobb' && (
                            <div className="space-y-1.5 pt-1">
                              <button
                                type="button"
                                disabled={loadingCobbLookup}
                                onClick={() => handleLookupCobbInspections(selectedPermit)}
                                className="w-full px-2.5 py-1.5 rounded border border-blue-300 dark:border-blue-700 text-[10px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 disabled:opacity-50"
                              >
                                {loadingCobbLookup
                                  ? 'Querying Cobb ResCom Inspections...'
                                  : 'Lookup Cobb Parcel & ResCom Inspections'}
                              </button>
                              {cobbLookup && (
                                <div className="p-2 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700 text-[10px] space-y-1">
                                  {cobbLookup.parcel && (
                                    <div className="font-mono text-gray-700 dark:text-gray-300">
                                      PARID {cobbLookup.parcel.PARID} · FMV{' '}
                                      {formatCurrency(cobbLookup.parcel.FMV_TOTAL)}
                                    </div>
                                  )}
                                  {cobbLookup.permitsSummary.length > 0 ? (
                                    cobbLookup.permitsSummary.map((ps) => (
                                      <div key={ps.permitNo} className="text-gray-700 dark:text-gray-300">
                                        <span className="font-mono font-semibold">{ps.permitNo}</span> ({ps.subType}) —{' '}
                                        {ps.inspectionCount} inspections, {ps.firstDate || '—'} → {ps.lastDate || '—'}
                                        {ps.passedFinal ? ' · Final Passed' : ''}
                                      </div>
                                    ))
                                  ) : (
                                    <div className="text-gray-500">{cobbLookup.note}</div>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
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
                      <th className="py-2.5 px-4">Developer</th>
                      <th className="py-2.5 px-4">Contractor</th>
                      <th className="py-2.5 px-4">Applicant</th>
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
                          <td className="py-2.5 px-4 min-w-[140px] max-w-[190px]">
                            <div className="text-gray-900 dark:text-gray-100 truncate font-medium">
                              {permit.developerCompany || '—'}
                            </div>
                            {matchedBuyers.length > 0 && (
                              <div className="text-[11px] text-emerald-600 dark:text-emerald-400 truncate">
                                Buyer: {matchedBuyers[0].companyName || matchedBuyers[0].buyerName}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-4 min-w-[130px] max-w-[180px]">
                            <div className="text-gray-700 dark:text-gray-300 truncate">
                              {permit.contractorName || '—'}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 min-w-[120px] max-w-[170px]">
                            <div className="text-gray-600 dark:text-gray-400 truncate">
                              {permit.applicantName || '—'}
                            </div>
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
                          <th className="py-2.5 px-3 text-right">Proj. / Permits</th>
                          <th className="py-2.5 px-3 text-right">Const. Valuation</th>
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
                                    <span
                                      className={`font-medium ${
                                        dev.matchedBuyers[0].requiresReview
                                          ? 'text-amber-600 dark:text-amber-400'
                                          : 'text-emerald-600 dark:text-emerald-400'
                                      }`}
                                    >
                                      {' '}
                                      · {dev.matchedBuyers[0].requiresReview ? 'Review Buyer: ' : `${dev.matchedBuyers[0].confidence}: `}
                                      {dev.matchedBuyers[0].companyName || dev.matchedBuyers[0].buyerName}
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
                                {dev.totalProjects} / {dev.totalPermits}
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
                          Developer Intelligence Dossier · Verified {formatDateShort(activeDeveloper.lastVerifiedAt)}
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
                      <button
                        type="button"
                        disabled={submittingReviewKey === activeDeveloper.developerKey}
                        onClick={() => handleSubmitDeveloperReview(activeDeveloper)}
                        className="px-2.5 py-1.5 rounded-lg border border-violet-300 dark:border-violet-700 bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 hover:bg-violet-100 dark:hover:bg-violet-900/50 text-[11px] font-semibold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
                      >
                        <ClipboardCheck size={13} />
                        {submittingReviewKey === activeDeveloper.developerKey ? 'Submitting...' : 'Submit for Review'}
                      </button>
                    </div>

                    {/* Matched Buyers Card */}
                    {activeDeveloper.matchedBuyers.length > 0 && (
                      <div className="space-y-2">
                        <div className="font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                          <UserCheck size={14} />
                          Associated DealDesk Buyers ({activeDeveloper.verifiedMatchCount} verified ·{' '}
                          {activeDeveloper.reviewMatchCount} manual review)
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {activeDeveloper.matchedBuyers.map((mb) => {
                            const fullBuyer = buyerById.get(String(mb.buyerId));
                            return (
                              <div
                                key={mb.buyerId}
                                className={`p-2.5 rounded-lg border space-y-1.5 ${
                                  mb.requiresReview
                                    ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800'
                                    : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="font-semibold text-gray-900 dark:text-white truncate">
                                      {mb.companyName || mb.buyerName}
                                    </div>
                                    <div
                                      className={`text-[11px] truncate ${
                                        mb.requiresReview
                                          ? 'text-amber-700 dark:text-amber-300'
                                          : 'text-emerald-700 dark:text-emerald-300'
                                      }`}
                                    >
                                      {mb.confidence}
                                      {mb.requiresReview ? ' (Review)' : ''} · {mb.matchType}
                                      {mb.matchedPartyRole ? ` (${mb.matchedPartyRole})` : ''}
                                    </div>
                                  </div>
                                  {fullBuyer && onViewBuyer && (
                                    <button
                                      type="button"
                                      onClick={() => onViewBuyer(fullBuyer)}
                                      className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-medium shrink-0"
                                    >
                                      Open
                                    </button>
                                  )}
                                </div>
                                {mb.evidence.map((ev, i) => (
                                  <div key={i} className="text-[10px] text-gray-600 dark:text-gray-300">
                                    · {ev}
                                  </div>
                                ))}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Developer Summary Stats (Separated Financials & Deduplicated Projects) */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-nums">
                      <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700">
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">Projects (Permits)</div>
                        <div className="text-base font-bold font-mono text-gray-900 dark:text-white">
                          {activeDeveloper.totalProjects}{' '}
                          <span className="text-xs font-normal text-gray-400">({activeDeveloper.totalPermits})</span>
                        </div>
                        <div className="text-[10px] text-gray-500">
                          {activeDeveloper.activeProjectsCount} active · {activeDeveloper.completedProjectsCount} done
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700">
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">Const. Valuation</div>
                        <div className="text-base font-bold font-mono text-gray-900 dark:text-white">
                          {activeDeveloper.totalValuation > 0
                            ? formatCurrency(activeDeveloper.totalValuation)
                            : '—'}
                        </div>
                        <div className="text-[10px] text-gray-500">
                          Avg SqFt: {activeDeveloper.avgSqft ? activeDeveloper.avgSqft.toLocaleString() : '—'}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700">
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">Land Acquisitions</div>
                        <div className="text-base font-bold font-mono text-gray-900 dark:text-white">
                          {activeDeveloper.landAcquisitions.length > 0
                            ? formatCurrency(activeDeveloper.landAcquisitions[0].price)
                            : '—'}
                        </div>
                        <div className="text-[10px] text-gray-500">
                          {activeDeveloper.mostRecentAcquisitionDate || 'No deed price yet'}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700">
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">Resale / Timeline</div>
                        <div className="text-base font-bold font-mono text-gray-900 dark:text-white">
                          {activeDeveloper.completedSalePrices.length > 0
                            ? formatCurrency(activeDeveloper.completedSalePrices[0].price)
                            : '—'}
                        </div>
                        <div className="text-[10px] text-gray-500">
                          Avg: {activeDeveloper.avgDevelopmentTimelineDays ? `${activeDeveloper.avgDevelopmentTimelineDays}d` : '—'}
                        </div>
                      </div>
                    </div>

                    {/* Separated Party Roles & LLCs */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
                      <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700">
                        <div className="text-gray-500 dark:text-gray-400 font-semibold mb-1">
                          Associated LLCs / Owners
                        </div>
                        <div className="text-gray-900 dark:text-gray-200">
                          {[...activeDeveloper.associatedLlcs, ...activeDeveloper.owners]
                            .filter((v, i, a) => a.indexOf(v) === i)
                            .join(', ') || '—'}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700">
                        <div className="text-gray-500 dark:text-gray-400 font-semibold mb-1">
                          Principals / Contractors
                        </div>
                        <div className="text-gray-900 dark:text-gray-200">
                          {[...activeDeveloper.principals, ...activeDeveloper.contractors]
                            .filter((v, i, a) => a.indexOf(v) === i)
                            .join(', ') || '—'}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700">
                        <div className="text-gray-500 dark:text-gray-400 font-semibold mb-1">
                          Applicants / Architects
                        </div>
                        <div className="text-gray-900 dark:text-gray-200">
                          {[...activeDeveloper.applicants, ...activeDeveloper.architects]
                            .filter((v, i, a) => a.indexOf(v) === i)
                            .join(', ') || '—'}
                        </div>
                      </div>
                    </div>

                    {/* Geographic Activity Breakdown */}
                    {(activeDeveloper.cityBreakdown.length > 0 ||
                      activeDeveloper.zipBreakdown.length > 0 ||
                      activeDeveloper.neighborhoodBreakdown.length > 0) && (
                      <div className="text-[11px] flex flex-wrap gap-x-4 gap-y-1 text-gray-600 dark:text-gray-300">
                        {activeDeveloper.cityBreakdown.length > 0 && (
                          <span>
                            <strong className="text-gray-500">Cities:</strong>{' '}
                            {activeDeveloper.cityBreakdown.slice(0, 4).map((x) => `${x.key} (${x.count})`).join(', ')}
                          </span>
                        )}
                        {activeDeveloper.zipBreakdown.length > 0 && (
                          <span>
                            <strong className="text-gray-500">ZIPs:</strong>{' '}
                            {activeDeveloper.zipBreakdown.slice(0, 5).map((x) => `${x.key} (${x.count})`).join(', ')}
                          </span>
                        )}
                        {activeDeveloper.neighborhoodBreakdown.length > 0 && (
                          <span>
                            <strong className="text-gray-500">Subdivisions:</strong>{' '}
                            {activeDeveloper.neighborhoodBreakdown.slice(0, 3).map((x) => `${x.key} (${x.count})`).join(', ')}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Deduplicated Project Lifecycle History */}
                    <div className="space-y-2">
                      <div className="font-semibold text-gray-900 dark:text-white flex items-center justify-between">
                        <span>
                          Grouped Projects ({activeDeveloper.projects.length} projects · {activeDeveloper.permits.length} permits)
                        </span>
                        <span className="text-[11px] font-normal text-gray-500 dark:text-gray-400">
                          Grouped by parcel / street address
                        </span>
                      </div>
                      <div className="divide-y divide-gray-200 dark:divide-gray-700 border border-gray-200 dark:border-gray-700 rounded-lg max-h-[290px] overflow-y-auto">
                        {activeDeveloper.projects.map((proj) => {
                          const leadPermit = proj.permits[0];
                          return (
                            <div
                              key={proj.projectKey}
                              className="p-3 flex flex-wrap items-center justify-between gap-3 hover:bg-gray-50 dark:hover:bg-[#1d2b42]/50"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedPermit(leadPermit);
                                  setInspectorTab('details');
                                  setActiveTab('overview');
                                }}
                                className="text-left min-w-0 flex-1"
                              >
                                <div className="font-medium text-gray-900 dark:text-white truncate flex items-center gap-1.5">
                                  <span>{proj.baseAddress}</span>
                                  {proj.isLuxuryCandidate && (
                                    <Award size={12} className="text-amber-500 shrink-0" />
                                  )}
                                  {proj.reviewStatus !== 'qualified' && (
                                    <AlertCircle size={12} className="text-red-500 shrink-0" />
                                  )}
                                </div>
                                <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums">
                                  <span className="font-semibold text-blue-600 dark:text-blue-400">
                                    {formatLifecycleStage(proj.stage)}
                                  </span>{' '}
                                  · {proj.jurisdictionName} · {proj.permitCount} permit{proj.permitCount > 1 ? 's' : ''} ·{' '}
                                  {formatDateShort(proj.latestDate)}
                                  {proj.constructionValuation ? ` · Const. ${formatCurrency(proj.constructionValuation)}` : ''}
                                  {proj.timelineDays ? ` · ${proj.timelineDays}d span` : ''}
                                </div>
                              </button>
                              <button
                                type="button"
                                onClick={() => setTrackerModalPermit(leadPermit)}
                                className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0"
                              >
                                <Plus size={11} />
                                Add to Project Tracker
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Source Links */}
                    {activeDeveloper.sourceLinks.length > 0 && (
                      <div className="pt-2 border-t border-gray-200 dark:border-gray-700 flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="text-gray-500">Sources:</span>
                        {activeDeveloper.sourceLinks.slice(0, 4).map((url, idx) =>
                          isSafeHttpsUrl(url) ? (
                            <a
                              key={url}
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                            >
                              Portal {idx + 1}
                              <ExternalLink size={10} />
                            </a>
                          ) : null
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB: DEVELOPER REVIEW QUEUE (DISPOSITIONS MANAGER WORKFLOW) */}
        {activeTab === 'reviews' && (
          <div className="space-y-4">
            <div className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2">
                <ClipboardCheck size={16} className="text-violet-500" />
                <div>
                  <div className="font-bold text-gray-900 dark:text-white">
                    Developer Review Queue
                  </div>
                  <div className="text-[11px] text-gray-500 dark:text-gray-400">
                    Manual verification gate separating Identified Developer, Verified Developer, Prospective Buyer &amp; Eligible Buyer. Never auto-creates DealDesk buyers or mutates Google Sheets.
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {(['pending', 'approved', 'rejected', 'all'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setReviewFilter(st)}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium capitalize ${
                      reviewFilter === st
                        ? 'bg-violet-600 border-violet-500 text-white'
                        : 'bg-gray-50 dark:bg-[#0B1220] border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300'
                    }`}
                  >
                    {st} ({st === 'all' ? reviews.length : reviews.filter((r) => r.status === st).length})
                  </button>
                ))}
                <button
                  type="button"
                  onClick={loadReviews}
                  className="p-1.5 rounded-lg border border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800"
                  title="Refresh review queue"
                >
                  <RefreshCw size={12} className={loadingReviews ? 'animate-spin' : ''} />
                </button>
              </div>
            </div>

            {(() => {
              const visibleReviews =
                reviewFilter === 'all' ? reviews : reviews.filter((r) => r.status === reviewFilter);
              if (visibleReviews.length === 0) {
                return (
                  <div className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl py-12 px-6 text-center text-xs text-gray-500 dark:text-gray-400">
                    No {reviewFilter === 'all' ? '' : `${reviewFilter} `}developer review items. Open the Developers tab and click &ldquo;Submit for Review&rdquo; on any dossier, or submit via DealDesk MCP.
                  </div>
                );
              }
              return (
                <div className="space-y-3">
                  {visibleReviews.map((item) => {
                    const draftLifecycle = reviewDraftLifecycle[item.id] || item.lifecycleStatus;
                    const draftNotes = reviewDraftNotes[item.id] ?? item.notes ?? '';
                    return (
                      <div
                        key={item.id}
                        className="bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-4 space-y-3 text-xs"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-gray-900 dark:text-white">
                                {item.developerName}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${formatDevLifecycleBadgeClass(
                                  item.lifecycleStatus
                                )}`}
                              >
                                {formatDevLifecycleLabel(item.lifecycleStatus)}
                              </span>
                              <span className="text-[10px] font-mono uppercase text-gray-500">
                                {item.status}
                              </span>
                            </div>
                            <div className="text-[11px] text-gray-500 dark:text-gray-400">
                              Submitted {formatRelativeTime(item.createdAt)}
                              {item.submittedBy ? ` by ${item.submittedBy}` : ''}
                              {item.reviewedBy ? ` · Reviewed by ${item.reviewedBy}` : ''}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              value={draftLifecycle}
                              onChange={(e) =>
                                setReviewDraftLifecycle((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.value as DeveloperLifecycleStatus,
                                }))
                              }
                              className="px-2 py-1 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220] text-[11px]"
                            >
                              <option value="identified_developer">Identified Developer</option>
                              <option value="verified_developer">Verified Developer</option>
                              <option value="prospective_buyer">Prospective Buyer</option>
                              <option value="eligible_buyer">Eligible Buyer</option>
                            </select>
                            <button
                              type="button"
                              disabled={decidingReviewId === item.id}
                              onClick={() => handleDecideReview(item, 'approved')}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold disabled:opacity-50"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              disabled={decidingReviewId === item.id}
                              onClick={() => handleDecideReview(item, 'rejected')}
                              className="px-2.5 py-1 rounded-lg border border-red-300 dark:border-red-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-[11px] font-semibold disabled:opacity-50"
                            >
                              Reject
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[11px]">
                          <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700">
                            <div className="font-semibold text-gray-500 mb-1">Associated LLCs &amp; Principals</div>
                            <div className="text-gray-800 dark:text-gray-200">
                              {[...item.associatedLlcs, ...item.principals].join(', ') || '—'}
                            </div>
                          </div>
                          <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700">
                            <div className="font-semibold text-gray-500 mb-1">Matched DealDesk Buyer</div>
                            <div className="text-gray-800 dark:text-gray-200">
                              {item.matchedBuyerName || 'No existing buyer linked'}
                            </div>
                            {(item.missingContactFields.length > 0 || item.missingCriteriaFields.length > 0) && (
                              <div className="text-[10px] text-amber-600 dark:text-amber-400 mt-1">
                                Missing: {[...item.missingContactFields, ...item.missingCriteriaFields].join(', ')}
                              </div>
                            )}
                          </div>
                          <div className="p-2.5 rounded-lg bg-gray-50 dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700">
                            <div className="font-semibold text-gray-500 mb-1">
                              Suggested Projects ({item.suggestedProjects.length})
                            </div>
                            <div className="text-gray-800 dark:text-gray-200 space-y-0.5">
                              {item.suggestedProjects.slice(0, 3).map((sp) => (
                                <div key={sp.projectKey} className="truncate">
                                  {sp.address} {sp.permitNumber ? `(${sp.permitNumber})` : ''}
                                </div>
                              ))}
                              {item.suggestedProjects.length === 0 && '—'}
                            </div>
                          </div>
                        </div>

                        {item.evidence.length > 0 && (
                          <div className="text-[11px] text-gray-600 dark:text-gray-300 space-y-0.5">
                            {item.evidence.map((ev, idx) => (
                              <div key={idx}>· {ev}</div>
                            ))}
                          </div>
                        )}

                        <input
                          type="text"
                          value={draftNotes}
                          onChange={(e) =>
                            setReviewDraftNotes((prev) => ({ ...prev, [item.id]: e.target.value }))
                          }
                          placeholder="Dispositions review notes (LLC verification, contact check, buying criteria)..."
                          className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#0B1220] text-[11px]"
                        />

                        {item.status === 'approved' &&
                          item.lifecycleStatus === 'verified_developer' &&
                          !item.matchedBuyerId && (
                            <div className="text-[10px] text-violet-600 dark:text-violet-400">
                              Verified Developer ready for explicit Buyer Database creation inside the Buyers tab (never auto-created by PIE).
                            </div>
                          )}
                      </div>
                    );
                  })}
                </div>
              );
            })()}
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
                    <th className="py-3 px-4">Collection Method &amp; Endpoints</th>
                    <th className="py-3 px-4 whitespace-nowrap text-right">Stored &amp; Range</th>
                    <th className="py-3 px-4 whitespace-nowrap">Completeness</th>
                    <th className="py-3 px-4">Collection Health</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700/70 text-xs">
                  {jurisdictions.map((jur, idx) => {
                    const isRunning = collectingJurisdictionId === jur.id;
                    const run = jur.lastRun;
                    const health = jur.health;
                    const freshness = health?.freshnessStatus || 'no_data';
                    const freshnessColor =
                      freshness === 'live'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : freshness === 'lagging'
                        ? 'text-amber-600 dark:text-amber-400'
                        : freshness === 'stale'
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-gray-400';
                    const freshnessLabel =
                      freshness === 'live'
                        ? 'Live'
                        : freshness === 'lagging'
                        ? 'Lagging'
                        : freshness === 'stale'
                        ? 'Stale'
                        : 'No Data';
                    return (
                      <tr key={jur.id} className="align-top hover:bg-gray-50/70 dark:hover:bg-[#1d2b42]/40">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-semibold text-gray-900 dark:text-white flex items-center gap-1.5">
                            <span>{idx + 1}. {jur.name}</span>
                            {health && (
                              <span
                                title={`Threshold: warn ≥ ${health.warnLagDays}d, stale ≥ ${health.staleLagDays}d source lag`}
                                className={`text-[10px] font-semibold ${freshnessColor}`}
                              >
                                ({freshnessLabel})
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                            {jur.county} County · {jur.tier.toUpperCase()}
                          </div>
                        </td>
                        <td className="py-3 px-4 min-w-[260px] max-w-[380px]">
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
                        <td className="py-3 px-4 text-right whitespace-nowrap tabular-nums">
                          <div className="font-mono font-semibold text-gray-900 dark:text-white">
                            {jur.permitCount.toLocaleString()}
                          </div>
                          {health && health.recordsRetrieved > 0 && (
                            <div className="text-[10px] text-gray-500 dark:text-gray-400 mt-0.5 font-mono">
                              {health.earliestPermitDate || '—'} → {health.latestPermitDate || '—'}
                            </div>
                          )}
                          {health && health.flaggedCount > 0 && (
                            <div className="text-[10px] text-red-500 mt-0.5">
                              {health.flaggedCount} flagged
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap tabular-nums text-[10px] text-gray-600 dark:text-gray-300">
                          {health && health.recordsRetrieved > 0 ? (
                            <div className="space-y-0.5 font-mono">
                              <div>Addr {health.completenessAddressPct}% · Parcel {health.completenessParcelPct}%</div>
                              <div>Party {health.completenessPartyPct}% · Val {health.completenessValuationPct}%</div>
                              <div>Coords {health.completenessCoordsPct}%</div>
                            </div>
                          ) : (
                            <span className="text-gray-400">—</span>
                          )}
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
                                  Collected {formatRelativeTime(health?.lastCollectionAt || run.finishedAt)}
                                </span>
                              </div>
                              {health && (
                                <div className="text-[10px] text-gray-600 dark:text-gray-300 mt-0.5 font-mono tabular-nums">
                                  Source newest: {health.latestSourceRecordDate || '—'}
                                  {health.sourceAgeDays !== null ? ` (${health.sourceAgeDays}d old)` : ''}
                                  {health.pagesFetched ? ` · ${health.pagesFetched}p` : ''}
                                  {health.exhaustedDateRange === false ? ' · capped' : health.exhaustedDateRange === true ? ' · full' : ''}
                                </div>
                              )}
                              {health && health.failedRunCount > 0 && (
                                <div className="text-[10px] text-red-500 mt-0.5">
                                  {health.failedRunCount} failed request{health.failedRunCount > 1 ? 's' : ''}
                                </div>
                              )}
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

            {/* Historical Deed Import & Manual Entry Card */}
            <div className="lg:col-span-2 bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Scale size={18} className="text-violet-500" />
                  <div>
                    <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                      Historical Deed &amp; Ownership Import (GSCCCA / County Deed Records)
                    </h2>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      Automatically distinguishes arm&apos;s-length purchases from quitclaim, related-party, corrective, and nominal transfers. Stored strictly inside PIE tables (never mutates Google Sheets).
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={deedJurisdictionId}
                    onChange={(e) => setDeedJurisdictionId(e.target.value)}
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220]"
                  >
                    {JURISDICTION_DEFINITIONS.map((j) => (
                      <option key={j.id} value={j.id}>
                        {j.name}
                      </option>
                    ))}
                  </select>
                  <input
                    ref={deedFileInputRef}
                    type="file"
                    accept=".csv,.xlsx,.xls"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleDeedFileUpload(f);
                    }}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={isImportingDeeds}
                    onClick={() => deedFileInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-violet-600 hover:bg-violet-700 text-white disabled:opacity-50 inline-flex items-center gap-1.5"
                  >
                    <Upload size={12} />
                    {isImportingDeeds ? 'Importing...' : 'Import Deed CSV/XLSX'}
                  </button>
                </div>
              </div>

              <form onSubmit={handleSaveManualDeed} className="grid grid-cols-2 md:grid-cols-5 gap-2 text-xs">
                <input
                  type="text"
                  placeholder="Parcel ID *"
                  value={deedForm.parcelId}
                  onChange={(e) => setDeedForm((f) => ({ ...f, parcelId: e.target.value }))}
                  className="px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220]"
                />
                <input
                  type="text"
                  placeholder="Address"
                  value={deedForm.address}
                  onChange={(e) => setDeedForm((f) => ({ ...f, address: e.target.value }))}
                  className="px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220]"
                />
                <input
                  type="text"
                  placeholder="Instrument # *"
                  value={deedForm.instrumentNumber}
                  onChange={(e) => setDeedForm((f) => ({ ...f, instrumentNumber: e.target.value }))}
                  className="px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220]"
                />
                <input
                  type="text"
                  placeholder="Deed Type (Warranty, Quitclaim...)"
                  value={deedForm.deedType}
                  onChange={(e) => setDeedForm((f) => ({ ...f, deedType: e.target.value }))}
                  className="px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220]"
                />
                <select
                  value={deedForm.role}
                  onChange={(e) => setDeedForm((f) => ({ ...f, role: e.target.value as DeedRole }))}
                  className="px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220]"
                >
                  <option value="acquisition">Acquisition (Incoming)</option>
                  <option value="resale">Resale (Outgoing)</option>
                  <option value="transfer">Transfer</option>
                </select>
                <input
                  type="text"
                  placeholder="Grantor (Seller)"
                  value={deedForm.grantor}
                  onChange={(e) => setDeedForm((f) => ({ ...f, grantor: e.target.value }))}
                  className="px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220]"
                />
                <input
                  type="text"
                  placeholder="Grantee (Buyer/LLC) *"
                  value={deedForm.grantee}
                  onChange={(e) => setDeedForm((f) => ({ ...f, grantee: e.target.value }))}
                  className="px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220]"
                />
                <input
                  type="date"
                  value={deedForm.saleDate}
                  onChange={(e) => setDeedForm((f) => ({ ...f, saleDate: e.target.value }))}
                  className="px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220]"
                />
                <input
                  type="text"
                  placeholder="Sale Price ($)"
                  value={deedForm.salePrice}
                  onChange={(e) => setDeedForm((f) => ({ ...f, salePrice: e.target.value }))}
                  className="px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-[#0B1220]"
                />
                <button
                  type="submit"
                  disabled={savingDeed}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
                >
                  {savingDeed ? 'Saving...' : 'Save Deed Record'}
                </button>
              </form>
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
