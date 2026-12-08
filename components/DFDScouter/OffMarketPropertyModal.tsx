import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  Save,
  Loader2,
  MapPin,
  DollarSign,
  Home,
  Users,
  User,
  Mail,
  Landmark,
  FileText,
  Gavel,
  Database,
  Search,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  CheckCircle2,
  Trash2,
  Copy,
  Check,
  Star,
  ListPlus,
  RotateCcw,
  ThumbsDown,
  UserCheck,
  UserX,
  ChevronDown,
  StickyNote,
  MessageSquare,
  Edit3,
  TrendingUp,
  Ban,
  PhoneOff,
  Flag,
} from 'lucide-react';
import { Comparable, OffMarketProperty, PhoneNumberDecisionStatus, PhoneNumberStatusEntry } from '../../types';
import { supabase } from '../../services/api';
import { activityLogService } from '../../services/activityLogService';
import { useAppStore } from '../../store/useAppStore';
import { normalizeOffMarketLists } from './OffMarketPropertiesListModal';
import {
  TextMessageTemplateModal,
  TextMessageTemplatesConfig,
  TemplateKey,
  TEMPLATE_KEYS,
  DEFAULT_TEXT_MESSAGE_TEMPLATES,
  renderTextMessageTemplate,
  parseTextTemplatesConfig,
  loadLocalTextTemplates,
  saveLocalTextTemplates,
} from './TextMessageTemplateModal';

interface OffMarketPropertyModalProps {
  property: OffMarketProperty;
  initialTemplates?: TextMessageTemplatesConfig;
  onSaveTemplates?: (updatedTemplates: TextMessageTemplatesConfig) => Promise<void>;
  onPropertyUpdated?: (updated: OffMarketProperty) => void;
  onClose: () => void;
  onSave: (updated: OffMarketProperty) => Promise<void>;
  onDelete?: (id: number) => Promise<void>;
  onMoveToNotInterested?: (id: number) => Promise<void>;
  onMoveToOwnerInterested?: (id: number) => Promise<void>;
  onMoveToOwnerNotInterested?: (id: number) => Promise<void>;
  onRestore?: (id: number) => Promise<void>;
  onToggleInterested?: (property: OffMarketProperty) => Promise<void>;
  onAddToList?: (property: OffMarketProperty) => void;
  onLocateOnMap?: (address: string) => void;
  onNavigate?: (direction: 'prev' | 'next') => void;
  hasPrevious?: boolean;
  hasNext?: boolean;
}

type FieldType = 'text' | 'numeric' | 'currency' | 'date' | 'textarea' | 'readonly';

const formatDollarInput = (val: unknown): string => {
  if (val === null || val === undefined) return '';
  const raw = String(val).trim();
  if (!raw) return '';
  const isNegative = raw.startsWith('-');
  const cleaned = raw.replace(/[^0-9.]/g, '');
  if (!cleaned) return isNegative ? '-' : '';
  const dotIdx = cleaned.indexOf('.');
  const intPart = dotIdx >= 0 ? cleaned.slice(0, dotIdx) : cleaned;
  const decPart = dotIdx >= 0 ? cleaned.slice(dotIdx + 1).replace(/\./g, '') : null;
  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const sign = isNegative ? '-' : '';
  return decPart !== null ? `${sign}${formattedInt}.${decPart}` : `${sign}${formattedInt}`;
};

const parseCurrencyInputNumber = (val: unknown): number => {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const cleaned = String(val).replace(/[^0-9.]/g, '');
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
};

const formatWholeNumberWithCommas = (val?: number | null): string => {
  if (val === null || val === undefined || !Number.isFinite(val) || val === 0) return '';
  return Math.round(val).toLocaleString('en-US');
};

const normalizeComparableInput = (raw: unknown): Comparable | null => {
  if (!raw) return null;
  let obj: any = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object') return null;
  const address = typeof obj.address === 'string' ? obj.address : String(obj.address ?? '');
  const saleDate = typeof obj.saleDate === 'string' ? obj.saleDate : String(obj.saleDate ?? '');
  const salePrice = parseCurrencyInputNumber(obj.salePrice);
  const sqft = obj.sqft !== undefined && obj.sqft !== null && obj.sqft !== '' ? parseCurrencyInputNumber(obj.sqft) : undefined;
  const softenerPercent =
    obj.softenerPercent !== undefined && obj.softenerPercent !== null && obj.softenerPercent !== ''
      ? parseCurrencyInputNumber(obj.softenerPercent)
      : undefined;
  return {
    address,
    saleDate,
    salePrice,
    ...(sqft !== undefined ? { sqft } : {}),
    ...(softenerPercent !== undefined ? { softenerPercent } : {}),
  };
};

const serializeComparableForDb = (comp?: Comparable | null): Comparable | null => {
  if (!comp) return null;
  const address = String(comp.address ?? '').trim();
  const saleDate = String(comp.saleDate ?? '').trim();
  const salePrice = Number(comp.salePrice) || 0;
  const sqft = comp.sqft !== undefined && comp.sqft !== null ? Number(comp.sqft) || 0 : 0;
  const softenerPercent =
    comp.softenerPercent !== undefined && comp.softenerPercent !== null
      ? Number(comp.softenerPercent) || 0
      : 0;
  if (!address && !saleDate && salePrice <= 0 && sqft <= 0 && softenerPercent <= 0) {
    return null;
  }
  return {
    address,
    saleDate,
    salePrice,
    ...(sqft > 0 ? { sqft } : {}),
    ...(softenerPercent > 0 ? { softenerPercent } : {}),
  };
};

const getComparableSoftenerArv = (comp?: Comparable | null): number => {
  if (!comp || !comp.salePrice) return 0;
  const price = Number(comp.salePrice) || 0;
  const percent = Number(comp.softenerPercent) || 0;
  return price - price * (percent / 100);
};

const computeAverageArvFromComps = (
  comps: [Comparable | null, Comparable | null, Comparable | null]
): number | null => {
  const arvs = comps.map((c) => getComparableSoftenerArv(c)).filter((p) => p > 0);
  if (arvs.length === 0) return null;
  return Math.round(arvs.reduce((a, b) => a + b, 0) / arvs.length);
};

const formatCombinedAddress = (
  street?: string,
  city?: string,
  state?: string,
  zip?: string
): string => {
  const stateZip = [state?.trim(), zip?.trim()].filter(Boolean).join(' ');
  return [street?.trim(), city?.trim(), stateZip].filter(Boolean).join(', ');
};

const formatActionTimestamp = (val?: string | null): string | null => {
  if (!val) return null;
  const parsed = new Date(val);
  if (Number.isNaN(parsed.getTime())) return String(val);
  return parsed.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
};

const DNC_TIMESTAMP_CANDIDATES = [
  'DNC Date and Time',
  'DNC Status Date and Time',
  'DNC Date & Time',
  'DNC Status Date & Time',
  'DNC Timestamp',
  'DNC Date',
];

const DNC_LOCAL_TS_STORAGE_KEY = 'azre_off_market_dnc_timestamps';

const resolveDncTimestampColumn = (prop: Record<string, any>): string | null => {
  for (const candidate of DNC_TIMESTAMP_CANDIDATES) {
    if (Object.prototype.hasOwnProperty.call(prop, candidate)) {
      return candidate;
    }
  }
  const dynamicKey = Object.keys(prop).find(
    (k) => k !== 'DNC Status' && /dnc/i.test(k) && /(date|time|at|stamp)/i.test(k)
  );
  return dynamicKey || null;
};

const normalizeDncDateTimeValue = (raw: unknown): string | null => {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed || null;
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const candidate = obj.timestamp ?? obj.dateTime ?? obj.date_time ?? obj.iso ?? obj.date ?? obj.value;
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }
  return null;
};

const readLocalDncTimestamp = (propertyId: number): string | null => {
  try {
    const raw = localStorage.getItem(DNC_LOCAL_TS_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw);
    return typeof map?.[String(propertyId)] === 'string' ? map[String(propertyId)] : null;
  } catch {
    return null;
  }
};

const writeLocalDncTimestamp = (propertyId: number, ts: string | null) => {
  try {
    const raw = localStorage.getItem(DNC_LOCAL_TS_STORAGE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    if (ts) {
      map[String(propertyId)] = ts;
    } else {
      delete map[String(propertyId)];
    }
    localStorage.setItem(DNC_LOCAL_TS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
};

const PHONE_NUMBER_STATUS_OPTIONS: readonly PhoneNumberDecisionStatus[] = [
  'Phone Number Does Not Work',
  'Wrong Phone Number',
];

const parseOwnerPhoneFieldMeta = (
  fieldKey: string
): { ownerNumber: 1 | 2 | 3 | 4; phoneSlot: number } | null => {
  const match = String(fieldKey || '').match(/^Owner\s+([1-4])\s+Phone\s+Number\s+(\d+)$/i);
  if (!match) return null;
  return {
    ownerNumber: Number(match[1]) as 1 | 2 | 3 | 4,
    phoneSlot: Number(match[2]),
  };
};

const normalizePhoneNumberStatusMap = (
  raw: unknown
): Record<string, PhoneNumberStatusEntry> => {
  if (!raw) return {};
  let parsed = raw;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return {};
    }
  }
  const result: Record<string, PhoneNumberStatusEntry> = {};
  const assignEntry = (fieldKey: string, val: any) => {
    const meta = parseOwnerPhoneFieldMeta(fieldKey);
    if (typeof val === 'string') {
      if (val === 'Phone Number Does Not Work' || val === 'Wrong Phone Number') {
        result[fieldKey] = {
          ownerNumber: meta?.ownerNumber || 1,
          ownerName: null,
          phoneField: fieldKey,
          phoneNumber: null,
          status: val,
          updatedAt: null,
        };
      }
      return;
    }
    if (!val || typeof val !== 'object') return;
    const status = val.status;
    if (status !== 'Phone Number Does Not Work' && status !== 'Wrong Phone Number') return;
    const resolvedField =
      typeof val.phoneField === 'string' && val.phoneField.trim()
        ? val.phoneField.trim()
        : fieldKey;
    const resolvedMeta = parseOwnerPhoneFieldMeta(resolvedField) || meta;
    const ownerNum = ([1, 2, 3, 4].includes(Number(val.ownerNumber))
      ? Number(val.ownerNumber)
      : resolvedMeta?.ownerNumber || 1) as 1 | 2 | 3 | 4;
    result[resolvedField] = {
      ownerNumber: ownerNum,
      ownerName: typeof val.ownerName === 'string' ? val.ownerName : null,
      phoneField: resolvedField,
      phoneNumber: typeof val.phoneNumber === 'string' ? val.phoneNumber : null,
      status,
      updatedAt: typeof val.updatedAt === 'string' ? val.updatedAt : null,
    };
  };

  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (item && typeof item === 'object' && typeof (item as any).phoneField === 'string') {
        assignEntry((item as any).phoneField, item);
      }
    }
    return result;
  }
  if (typeof parsed === 'object') {
    for (const [k, v] of Object.entries(parsed as Record<string, any>)) {
      assignEntry(k, v);
    }
  }
  return result;
};

export const DATE_OFF_MARKET_COLUMNS = new Set<keyof OffMarketProperty>([
  'Last Sale Date',
  'Mortgage Document Date',
  'Recording Date',
  'Auction Date',
]);

export const normalizeToIsoDate = (val: any): string | null => {
  if (val === null || val === undefined) return null;

  // Handle Excel serial date numbers (e.g. 45231 -> 2023-11-01)
  if (typeof val === 'number' && Number.isFinite(val) && val > 1 && val < 100000) {
    const excelEpoch = Date.UTC(1899, 11, 30);
    const dt = new Date(excelEpoch + Math.round(val) * 86400000);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toISOString().slice(0, 10);
    }
  }

  const str = String(val).trim();
  if (!str) return null;

  // Already YYYY-MM-DD (or ISO timestamp starting with YYYY-MM-DD)
  const isoMatch = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  // Handle numeric string Excel serial dates
  if (/^\d{4,5}(\.\d+)?$/.test(str)) {
    const serial = Number(str);
    if (serial > 1 && serial < 100000) {
      const excelEpoch = Date.UTC(1899, 11, 30);
      const dt = new Date(excelEpoch + Math.round(serial) * 86400000);
      if (!Number.isNaN(dt.getTime())) {
        return dt.toISOString().slice(0, 10);
      }
    }
  }

  // Handle MM/DD/YYYY or MM-DD-YYYY (and 2-digit years)
  const usMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (usMatch) {
    let [, m, d, y] = usMatch;
    if (y.length === 2) {
      const yr = Number(y);
      y = yr >= 50 ? `19${y}` : `20${y}`;
    }
    const mm = Number(m);
    const dd = Number(d);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    }
  }

  // Fallback to native Date parsing
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    const year = parsed.getFullYear();
    if (year >= 1800 && year <= 2200) {
      const month = String(parsed.getMonth() + 1).padStart(2, '0');
      const day = String(parsed.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }
  }

  return null;
};

type FieldKey = keyof OffMarketProperty | 'Ownership Length (Years)';

interface FieldDef {
  key: FieldKey;
  label: string;
  type: FieldType;
  colSpan?: 2 | 3;
  uiOnly?: boolean;
}

interface SectionDef {
  id: string;
  title: string;
  icon: React.ReactNode;
  fields: FieldDef[];
}

export const NUMERIC_OFF_MARKET_COLUMNS = new Set<keyof OffMarketProperty>([
  'Zip',
  'Estimated Value',
  'Zillow Estimate',
  'Estimated Equity Percent',
  'Estimated Equity',
  'Living Square Feet',
  'Year Built',
  'Lot (Acres)',
  'Lot (Square Feet)',
  'APN',
  'Units Count',
  'Bedrooms',
  'Bathrooms',
  '# of Stories',
  'Garage Square Feet',
  'Carport Area',
  '# of Fireplaces',
  'Owner Mailing Zip',
  'Ownership Length (Months)',
  'Owner Occupied',
  'Vacant?',
  'Last Sale Amount',
  'Open Mortgage Balance',
  'Assessment Year',
  'Assessed Total Value',
  'Assessed Land Value',
  'Assessed Improvement Value',
  'Market Value',
  'Market Land Value',
  'Market Improvement Value',
  'Default Amount',
  'Opening bid',
  'My Estimated Offer',
]);

const SECTIONS: SectionDef[] = [
  {
    id: 'location',
    title: 'Property Location & Overview',
    icon: <MapPin size={14} />,
    fields: [
      { key: 'Address', label: 'Address', type: 'text', colSpan: 2 },
      { key: 'Status', label: 'Status', type: 'text' },
      { key: 'City', label: 'City', type: 'text' },
      { key: 'State', label: 'State', type: 'text' },
      { key: 'Zip', label: 'Zip', type: 'numeric' },
      { key: 'County', label: 'County', type: 'text' },
      { key: 'Subdivision', label: 'Subdivision', type: 'text' },
      { key: 'APN', label: 'APN', type: 'numeric' },
      { key: 'Legal Description', label: 'Legal Description', type: 'textarea', colSpan: 3 },
    ],
  },
  {
    id: 'details',
    title: 'Property Details & Features',
    icon: <Home size={14} />,
    fields: [
      { key: 'Property Type', label: 'Property Type', type: 'text' },
      { key: 'Property Use', label: 'Property Use', type: 'text' },
      { key: 'Land Use', label: 'Land Use', type: 'text' },
      { key: 'Living Square Feet', label: 'Living Square Feet', type: 'numeric' },
      { key: 'Year Built', label: 'Year Built', type: 'numeric' },
      { key: 'Units Count', label: 'Units Count', type: 'numeric' },
      { key: 'Bedrooms', label: 'Bedrooms', type: 'numeric' },
      { key: 'Bathrooms', label: 'Bathrooms', type: 'numeric' },
      { key: '# of Stories', label: '# of Stories', type: 'numeric' },
      { key: 'Lot (Acres)', label: 'Lot (Acres)', type: 'numeric' },
      { key: 'Lot (Square Feet)', label: 'Lot (Square Feet)', type: 'numeric' },
      { key: '# of Fireplaces', label: '# of Fireplaces', type: 'numeric' },
      { key: 'Garage Type', label: 'Garage Type', type: 'text' },
      { key: 'Garage Square Feet', label: 'Garage Square Feet', type: 'numeric' },
      { key: 'Carport', label: 'Carport', type: 'text' },
      { key: 'Carport Area', label: 'Carport Area', type: 'numeric' },
      { key: 'Air Conditioning Type', label: 'Air Conditioning Type', type: 'text' },
      { key: 'Heating Type', label: 'Heating Type', type: 'text' },
    ],
  },
  {
    id: 'owners',
    title: 'Owner Information',
    icon: <Users size={14} />,
    fields: [
      { key: 'Owner 1 First Name', label: 'Owner 1 First Name', type: 'text' },
      { key: 'Owner 1 Last Name', label: 'Owner 1 Last Name', type: 'text' },
      { key: 'Owner 1 Phone Number 1', label: 'Owner 1 Phone Number 1', type: 'text' },
      { key: 'Owner 1 Phone Number 2', label: 'Owner 1 Phone Number 2', type: 'text' },
      { key: 'Owner 1 Phone Number 3', label: 'Owner 1 Phone Number 3', type: 'text' },
      { key: 'Owner 2 First Name', label: 'Owner 2 First Name', type: 'text' },
      { key: 'Owner 2 Last Name', label: 'Owner 2 Last Name', type: 'text' },
      { key: 'Owner 2 Phone Number 1', label: 'Owner 2 Phone Number 1', type: 'text' },
      { key: 'Owner 2 Phone Number 2', label: 'Owner 2 Phone Number 2', type: 'text' },
      { key: 'Owner 2 Phone Number 3', label: 'Owner 2 Phone Number 3', type: 'text' },
      { key: 'Owner 3 First Name', label: 'Owner 3 First Name', type: 'text' },
      { key: 'Owner 3 Last Name', label: 'Owner 3 Last Name', type: 'text' },
      { key: 'Owner 3 Phone Number 1', label: 'Owner 3 Phone Number 1', type: 'text' },
      { key: 'Owner 3 Phone Number 2', label: 'Owner 3 Phone Number 2', type: 'text' },
      { key: 'Owner 3 Phone Number 3', label: 'Owner 3 Phone Number 3', type: 'text' },
      { key: 'Owner 4 First Name', label: 'Owner 4 First Name', type: 'text' },
      { key: 'Owner 4 Last Name', label: 'Owner 4 Last Name', type: 'text' },
      { key: 'Owner 4 Phone Number 1', label: 'Owner 4 Phone Number 1', type: 'text' },
      { key: 'Owner 4 Phone Number 2', label: 'Owner 4 Phone Number 2', type: 'text' },
      { key: 'Owner 4 Phone Number 3', label: 'Owner 4 Phone Number 3', type: 'text' },
    ],
  },
  {
    id: 'mailing',
    title: 'Owner Mailing & Occupancy',
    icon: <Mail size={14} />,
    fields: [
      { key: 'Owner Mailing Address', label: 'Owner Mailing Address', type: 'text', colSpan: 2 },
      { key: 'Owner Type', label: 'Owner Type', type: 'text' },
      { key: 'Owner Mailing City', label: 'Owner Mailing City', type: 'text' },
      { key: 'Owner Mailing State', label: 'Owner Mailing State', type: 'text' },
      { key: 'Owner Mailing Zip', label: 'Owner Mailing Zip', type: 'numeric' },
      { key: 'Owner Occupied', label: 'Owner Occupied', type: 'numeric' },
      { key: 'Vacant?', label: 'Vacant?', type: 'numeric' },
    ],
  },
  {
    id: 'valuation-comparables',
    title: 'Valuation & Comparables',
    icon: <TrendingUp size={14} />,
    fields: [],
  },
  {
    id: 'valuation',
    title: 'Valuation & Equity',
    icon: <DollarSign size={14} />,
    fields: [
      { key: 'Estimated Value', label: 'Estimated Value', type: 'currency' },
      { key: 'Zillow Estimate', label: 'Zillow Estimate', type: 'currency' },
      { key: 'Estimated Equity Percent', label: 'Estimated Equity Percent', type: 'numeric' },
      { key: 'Estimated Equity', label: 'Estimated Equity', type: 'currency' },
      { key: 'Market Value', label: 'Market Value', type: 'currency' },
      { key: 'Market Land Value', label: 'Market Land Value', type: 'currency' },
      { key: 'Market Improvement Value', label: 'Market Improvement Value', type: 'currency' },
      { key: 'Market Improvement Percentage', label: 'Market Improvement Percentage', type: 'text' },
      { key: 'My Estimated Offer', label: 'My Estimated Offer', type: 'currency' },
    ],
  },
  {
    id: 'mortgage',
    title: 'Sale & Mortgage Details',
    icon: <Landmark size={14} />,
    fields: [
      { key: 'Last Sale Date', label: 'Last Sale Date', type: 'date' },
      { key: 'Last Sale Amount', label: 'Last Sale Amount', type: 'currency' },
      { key: 'Open Mortgage Balance', label: 'Open Mortgage Balance', type: 'currency' },
      { key: 'Ownership Length (Months)', label: 'Ownership Length (Months)', type: 'numeric' },
      { key: 'Ownership Length (Years)', label: 'Ownership Length (Years)', type: 'numeric', uiOnly: true },
      { key: 'Recorded Mortgage Interest Rate', label: 'Recorded Mortgage Interest Rate', type: 'text' },
      { key: 'Mortgage Document Date', label: 'Mortgage Document Date', type: 'date' },
      { key: 'Mortgage Loan Type', label: 'Mortgage Loan Type', type: 'text' },
      { key: 'Lender Name', label: 'Lender Name', type: 'text' },
      { key: 'Deed Type', label: 'Deed Type', type: 'text' },
      { key: 'Position', label: 'Position', type: 'text' },
    ],
  },
  {
    id: 'tax',
    title: 'Tax & Assessment',
    icon: <FileText size={14} />,
    fields: [
      { key: 'Tax Amount', label: 'Tax Amount', type: 'currency' },
      { key: 'Assessment Year', label: 'Assessment Year', type: 'numeric' },
      { key: 'Assessed Total Value', label: 'Assessed Total Value', type: 'currency' },
      { key: 'Assessed Land Value', label: 'Assessed Land Value', type: 'currency' },
      { key: 'Assessed Improvement Value', label: 'Assessed Improvement Value', type: 'currency' },
      { key: 'Assessed Improvement Percentage', label: 'Assessed Improvement Percentage', type: 'text' },
    ],
  },
  {
    id: 'auction',
    title: 'Foreclosure & Auction Details',
    icon: <Gavel size={14} />,
    fields: [
      { key: 'Default Amount', label: 'Default Amount', type: 'currency' },
      { key: 'Opening bid', label: 'Opening bid', type: 'numeric' },
      { key: 'Recording Date', label: 'Recording Date', type: 'date' },
      { key: 'Auction Date', label: 'Auction Date', type: 'date' },
      { key: 'Auction Time', label: 'Auction Time', type: 'text' },
      { key: 'Auction Courthouse', label: 'Auction Courthouse', type: 'text' },
      { key: 'Auction Address', label: 'Auction Address', type: 'text', colSpan: 2 },
      { key: 'Auction City State', label: 'Auction City State', type: 'text' },
    ],
  },
  {
    id: 'text-message-generator',
    title: 'Text Message Generator',
    icon: <MessageSquare size={14} />,
    fields: [],
  },
  {
    id: 'notes',
    title: 'Notes',
    icon: <StickyNote size={14} />,
    fields: [
      { key: 'Notes', label: 'Notes', type: 'textarea', colSpan: 3 },
    ],
  },
  {
    id: 'metadata',
    title: 'Record Metadata',
    icon: <Database size={14} />,
    fields: [
      { key: 'id', label: 'id', type: 'readonly' },
      { key: 'created_at', label: 'created_at', type: 'text' },
    ],
  },
];

export const OffMarketPropertyModal: React.FC<OffMarketPropertyModalProps> = ({
  property,
  initialTemplates,
  onSaveTemplates,
  onPropertyUpdated,
  onClose,
  onSave,
  onDelete,
  onMoveToNotInterested,
  onMoveToOwnerInterested,
  onMoveToOwnerNotInterested,
  onRestore,
  onToggleInterested,
  onAddToList,
  onLocateOnMap,
  onNavigate,
  hasPrevious = false,
  hasNext = false,
}) => {
  const currentUser = useAppStore((s) => s.currentUser);
  const [formState, setFormState] = useState<Record<string, string>>({});
  const [fieldSearch, setFieldSearch] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [isTogglingInterested, setIsTogglingInterested] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isMoveMenuOpen, setIsMoveMenuOpen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [copiedField, setCopiedField] = useState<
    'property' | 'mailing' | 'textMessage' | 'phone-1' | 'phone-2' | 'phone-3' | 'phone-4' | null
  >(null);

  const isNewProperty = !property.id || property.id <= 0;
  const justSavedRef = useRef(false);
  const [selectedOwner, setSelectedOwner] = useState<1 | 2 | 3 | 4>(1);
  const [selectedTemplate, setSelectedTemplate] = useState<TemplateKey>('Text Template 1');
  const [templatesConfig, setTemplatesConfig] = useState<TextMessageTemplatesConfig>(() => ({
    ...DEFAULT_TEXT_MESSAGE_TEMPLATES,
    ...(initialTemplates || {}),
  }));
  const [textMessageText, setTextMessageText] = useState('');
  const [textSentStates, setTextSentStates] = useState<[boolean, boolean, boolean]>([
    property['Text Message 1 Sent'] === true,
    property['Text Message 2 Sent'] === true,
    property['Text Message 3 Sent'] === true,
  ]);
  const [tmsDateTimes, setTmsDateTimes] = useState<[string | null, string | null, string | null]>([
    property['TMS 1 Date and Time'] ?? null,
    property['TMS 2 Date and Time'] ?? null,
    property['TMS 3 Date and Time'] ?? null,
  ]);
  const [markingTextTry, setMarkingTextTry] = useState<1 | 2 | 3 | null>(null);
  const [calledStates, setCalledStates] = useState<[boolean, boolean, boolean]>([
    property['Called Owner Try 1'] === true,
    property['Called Owner Try 2'] === true,
    property['Called Owner Try 3'] === true,
  ]);
  const [calledDateTimes, setCalledDateTimes] = useState<[string | null, string | null, string | null]>([
    property['Called Try 1 Date and Time'] ?? null,
    property['Called Try 2 Date and Time'] ?? null,
    property['Called Try 3 Date and Time'] ?? null,
  ]);
  const [markingCalledTry, setMarkingCalledTry] = useState<1 | 2 | 3 | null>(null);
  const [dncStatus, setDncStatus] = useState<boolean>(() => property['DNC Status'] === true);
  const [dncDateTime, setDncDateTime] = useState<string | null>(() => {
    const tsCol = resolveDncTimestampColumn(property as Record<string, any>);
    const rawDb = tsCol ? (property as Record<string, any>)[tsCol] : property['DNC Date and Time'];
    const fromDb = normalizeDncDateTimeValue(rawDb);
    if (fromDb) return fromDb;
    return property['DNC Status'] === true && property.id ? readLocalDncTimestamp(property.id) : null;
  });
  const [isMarkingDnc, setIsMarkingDnc] = useState(false);
  const [phoneNumberStatusMap, setPhoneNumberStatusMap] = useState<
    Record<string, PhoneNumberStatusEntry>
  >(() => normalizePhoneNumberStatusMap(property['Phone Number Status']));
  const [openPhoneStatusMenu, setOpenPhoneStatusMenu] = useState<string | null>(null);
  const [markingPhoneField, setMarkingPhoneField] = useState<string | null>(null);
  const [phoneStatusError, setPhoneStatusError] = useState<string | null>(null);
  const [textGeneratorError, setTextGeneratorError] = useState<string | null>(null);
  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);

  const [renovationComps, setRenovationComps] = useState<[Comparable | null, Comparable | null, Comparable | null]>(() => [
    normalizeComparableInput(property['Renovation Comparable 1']),
    normalizeComparableInput(property['Renovation Comparable 2']),
    normalizeComparableInput(property['Renovation Comparable 3']),
  ]);
  const [newConstructionComps, setNewConstructionComps] = useState<[Comparable | null, Comparable | null, Comparable | null]>(() => [
    normalizeComparableInput(property['New Construction Comparable 1']),
    normalizeComparableInput(property['New Construction Comparable 2']),
    normalizeComparableInput(property['New Construction Comparable 3']),
  ]);
  const [renovationARV, setRenovationARV] = useState<number | null>(() => {
    if (property['Renovation ARV'] !== null && property['Renovation ARV'] !== undefined) {
      return Number(property['Renovation ARV']) || 0;
    }
    return computeAverageArvFromComps([
      normalizeComparableInput(property['Renovation Comparable 1']),
      normalizeComparableInput(property['Renovation Comparable 2']),
      normalizeComparableInput(property['Renovation Comparable 3']),
    ]);
  });
  const [newConstructionARV, setNewConstructionARV] = useState<number | null>(() => {
    if (property['New Construction ARV'] !== null && property['New Construction ARV'] !== undefined) {
      return Number(property['New Construction ARV']) || 0;
    }
    return computeAverageArvFromComps([
      normalizeComparableInput(property['New Construction Comparable 1']),
      normalizeComparableInput(property['New Construction Comparable 2']),
      normalizeComparableInput(property['New Construction Comparable 3']),
    ]);
  });
  const [renovationARVToggle, setRenovationARVToggle] = useState<boolean>(() => {
    const newFlag = property['New Construction ARV Toggle'] === true;
    return property['Renovation ARV Toggle'] !== null && property['Renovation ARV Toggle'] !== undefined
      ? property['Renovation ARV Toggle'] === true
      : !newFlag;
  });
  const [newConstructionARVToggle, setNewConstructionARVToggle] = useState<boolean>(
    () => property['New Construction ARV Toggle'] === true
  );
  const [compsError, setCompsError] = useState<string | null>(null);
  const prevPropertyIdRef = useRef<number | null | undefined>(undefined);

  const buildTemplateContext = (ownerNum: 1 | 2 | 3 | 4, stateMap: Record<string, string>) => {
    const ownerFirstName = (stateMap[`Owner ${ownerNum} First Name`] || '').trim();
    const ownerLastName = (stateMap[`Owner ${ownerNum} Last Name`] || '').trim();
    const ownerFullName = [ownerFirstName, ownerLastName].filter(Boolean).join(' ');
    const combinedAddress = formatCombinedAddress(
      stateMap['Address'],
      stateMap['City'],
      stateMap['State'],
      stateMap['Zip']
    );
    const propertyAddress = combinedAddress || (stateMap['Address'] || '').trim();
    const rawFromForm = (stateMap['My Estimated Offer'] || '').trim();
    const rawEstimatedOffer =
      rawFromForm ||
      (property['My Estimated Offer'] !== null &&
      property['My Estimated Offer'] !== undefined &&
      property['My Estimated Offer'] !== '' &&
      !(typeof stateMap['My Estimated Offer'] === 'string' && stateMap['My Estimated Offer'] === '' && Object.keys(stateMap).length > 0)
        ? formatDollarInput(property['My Estimated Offer'])
        : '');
    const myEstimatedOffer = rawEstimatedOffer
      ? rawEstimatedOffer.startsWith('$')
        ? rawEstimatedOffer
        : `$${rawEstimatedOffer}`
      : '';
    const userFullName = (currentUser?.name || '').trim();
    const userFirstName = userFullName ? userFullName.split(/\s+/)[0] : '';

    return {
      ownerFirstName,
      ownerLastName,
      ownerFullName,
      propertyAddress,
      myEstimatedOffer,
      userFirstName,
      userFullName,
    };
  };

  useEffect(() => {
    const initial: Record<string, string> = {};
    SECTIONS.forEach((section) => {
      section.fields.forEach((f) => {
        if (isNewProperty && f.key === 'id') {
          initial[f.key] = '';
          return;
        }
        if (f.key === 'Ownership Length (Years)') {
          const monthsRaw = property['Ownership Length (Months)'];
          if (monthsRaw === null || monthsRaw === undefined || monthsRaw === '') {
            initial[f.key] = '';
          } else {
            const cleanedMonths = String(monthsRaw).replace(/[$,%\s,]/g, '');
            const parsedMonths = Number(cleanedMonths);
            initial[f.key] =
              Number.isFinite(parsedMonths) && parsedMonths >= 0
                ? String(Number((parsedMonths / 12).toFixed(2)))
                : '';
          }
          return;
        }
        const val = property[f.key];
        if (val === null || val === undefined || val === '') {
          initial[f.key] = '';
        } else if (f.type === 'currency') {
          initial[f.key] = formatDollarInput(val);
        } else if (f.type === 'date') {
          initial[f.key] = normalizeToIsoDate(val) ?? '';
        } else if (f.key === 'Notes') {
          if (typeof val === 'string') {
            initial[f.key] = val;
          } else if (Array.isArray(val)) {
            initial[f.key] = val.join('\n');
          } else {
            initial[f.key] = JSON.stringify(val);
          }
        } else if (f.key === 'Lot (Square Feet)') {
          initial[f.key] = formatDollarInput(val);
        } else {
          initial[f.key] = String(val);
        }
      });
    });

    const SQFT_PER_ACRE = 43560;
    const rawLotSqft = (initial['Lot (Square Feet)'] ?? '').replace(/[,\s]/g, '');
    const rawLotAcres = (initial['Lot (Acres)'] ?? '').replace(/[,\s]/g, '');
    const parsedLotSqft = rawLotSqft !== '' ? Number(rawLotSqft) : NaN;
    const parsedLotAcres = rawLotAcres !== '' ? Number(rawLotAcres) : NaN;

    if (Number.isFinite(parsedLotSqft) && parsedLotSqft > 0) {
      const expectedSqftFromAcres =
        Number.isFinite(parsedLotAcres) && parsedLotAcres > 0
          ? parsedLotAcres * SQFT_PER_ACRE
          : null;
      const isAcresMissingOrMismatched =
        expectedSqftFromAcres === null ||
        Math.abs(expectedSqftFromAcres - parsedLotSqft) > Math.max(50, parsedLotSqft * 0.02);
      if (isAcresMissingOrMismatched) {
        initial['Lot (Acres)'] = String(Number((parsedLotSqft / SQFT_PER_ACRE).toFixed(4)));
      }
    } else if (Number.isFinite(parsedLotAcres) && parsedLotAcres > 0) {
      initial['Lot (Square Feet)'] = formatDollarInput(
        Number((parsedLotAcres * SQFT_PER_ACRE).toFixed(2))
      );
    }

    const localTemplates = loadLocalTextTemplates();
    const resolvedTemplates: TextMessageTemplatesConfig = {
      ...DEFAULT_TEXT_MESSAGE_TEMPLATES,
      ...(initialTemplates || localTemplates || parseTextTemplatesConfig(property['Text Message Templates']) || {}),
    };

    let nextOwner: 1 | 2 | 3 | 4 = 1;
    let nextTemplate: TemplateKey = 'Text Template 1';
    let initialGeneratedText = '';

    const savedGen = property['Text Message Generator'];
    if (typeof savedGen === 'string' && savedGen.trim() !== '') {
      initialGeneratedText = savedGen;
    } else if (savedGen && typeof savedGen === 'object') {
      const obj = savedGen as { message?: string; selectedOwner?: number; selectedTemplate?: number };
      if (obj.selectedOwner && [1, 2, 3, 4].includes(obj.selectedOwner)) {
        nextOwner = obj.selectedOwner as 1 | 2 | 3 | 4;
      }
      if (obj.selectedTemplate && [1, 2, 3, 4].includes(obj.selectedTemplate)) {
        nextTemplate = `Text Template ${obj.selectedTemplate}` as TemplateKey;
      }
      if (typeof obj.message === 'string' && obj.message.trim() !== '') {
        initialGeneratedText = obj.message;
      }
    }

    if (!initialGeneratedText) {
      initialGeneratedText = renderTextMessageTemplate(
        resolvedTemplates[nextTemplate],
        buildTemplateContext(nextOwner, initial)
      );
    }

    const isSamePropertyUpdate = prevPropertyIdRef.current === property.id;
    prevPropertyIdRef.current = property.id;

    setTextSentStates([
      property['Text Message 1 Sent'] === true,
      property['Text Message 2 Sent'] === true,
      property['Text Message 3 Sent'] === true,
    ]);
    setTmsDateTimes([
      property['TMS 1 Date and Time'] ?? null,
      property['TMS 2 Date and Time'] ?? null,
      property['TMS 3 Date and Time'] ?? null,
    ]);
    setCalledStates([
      property['Called Owner Try 1'] === true,
      property['Called Owner Try 2'] === true,
      property['Called Owner Try 3'] === true,
    ]);
    setCalledDateTimes([
      property['Called Try 1 Date and Time'] ?? null,
      property['Called Try 2 Date and Time'] ?? null,
      property['Called Try 3 Date and Time'] ?? null,
    ]);
    const nextDnc = property['DNC Status'] === true;
    const dncTsCol = resolveDncTimestampColumn(property as Record<string, any>);
    const nextDncTs = normalizeDncDateTimeValue(
      dncTsCol ? (property as Record<string, any>)[dncTsCol] : property['DNC Date and Time']
    );
    setDncStatus(nextDnc);
    setDncDateTime(nextDnc ? (nextDncTs || (property.id ? readLocalDncTimestamp(property.id) : null)) : null);
    setPhoneNumberStatusMap(normalizePhoneNumberStatusMap(property['Phone Number Status']));

    const nextRenoComps: [Comparable | null, Comparable | null, Comparable | null] = [
      normalizeComparableInput(property['Renovation Comparable 1']),
      normalizeComparableInput(property['Renovation Comparable 2']),
      normalizeComparableInput(property['Renovation Comparable 3']),
    ];
    const nextNewComps: [Comparable | null, Comparable | null, Comparable | null] = [
      normalizeComparableInput(property['New Construction Comparable 1']),
      normalizeComparableInput(property['New Construction Comparable 2']),
      normalizeComparableInput(property['New Construction Comparable 3']),
    ];
    const nextNewToggle = property['New Construction ARV Toggle'] === true;
    const nextRenoToggle =
      property['Renovation ARV Toggle'] !== null && property['Renovation ARV Toggle'] !== undefined
        ? property['Renovation ARV Toggle'] === true
        : !nextNewToggle;

    if (!isSamePropertyUpdate || justSavedRef.current) {
      setFormState(initial);
      setTemplatesConfig(resolvedTemplates);
      setSelectedOwner(nextOwner);
      setSelectedTemplate(nextTemplate);
      setTextMessageText(initialGeneratedText);
      setRenovationComps(nextRenoComps);
      setNewConstructionComps(nextNewComps);
      setRenovationARV(
        property['Renovation ARV'] !== null && property['Renovation ARV'] !== undefined
          ? Number(property['Renovation ARV']) || 0
          : computeAverageArvFromComps(nextRenoComps)
      );
      setNewConstructionARV(
        property['New Construction ARV'] !== null && property['New Construction ARV'] !== undefined
          ? Number(property['New Construction ARV']) || 0
          : computeAverageArvFromComps(nextNewComps)
      );
      setRenovationARVToggle(nextRenoToggle);
      setNewConstructionARVToggle(nextNewToggle);
      setCompsError(null);
      setTextGeneratorError(null);
      setPhoneStatusError(null);
      setOpenPhoneStatusMenu(null);
      setIsTemplateModalOpen(false);
      setSaveError(null);
      setConfirmDelete(false);
      setIsMoveMenuOpen(false);
    }
    if (justSavedRef.current) {
      justSavedRef.current = false;
      setSaveSuccess(true);
    } else if (!isSamePropertyUpdate) {
      setSaveSuccess(false);
    }
  }, [property]);

  useEffect(() => {
    if (!initialTemplates) return;
    setTemplatesConfig({
      ...DEFAULT_TEXT_MESSAGE_TEMPLATES,
      ...initialTemplates,
    });
  }, [initialTemplates]);

  useEffect(() => {
    if (!isMoveMenuOpen && !openPhoneStatusMenu) return;
    const handleWindowClick = () => {
      setIsMoveMenuOpen(false);
      setOpenPhoneStatusMenu(null);
    };
    window.addEventListener('click', handleWindowClick);
    return () => window.removeEventListener('click', handleWindowClick);
  }, [isMoveMenuOpen, openPhoneStatusMenu]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (openPhoneStatusMenu) {
          setOpenPhoneStatusMenu(null);
          return;
        }
        if (isTemplateModalOpen) {
          setIsTemplateModalOpen(false);
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, isTemplateModalOpen, openPhoneStatusMenu]);

  const fullPropertyAddress = useMemo(
    () =>
      formatCombinedAddress(
        formState['Address'],
        formState['City'],
        formState['State'],
        formState['Zip']
      ),
    [formState]
  );

  const fullOwnerMailingAddress = useMemo(
    () =>
      formatCombinedAddress(
        formState['Owner Mailing Address'],
        formState['Owner Mailing City'],
        formState['Owner Mailing State'],
        formState['Owner Mailing Zip']
      ),
    [formState]
  );

  const handleCopyAddress = (
    type: 'property' | 'mailing' | 'textMessage' | 'phone-1' | 'phone-2' | 'phone-3' | 'phone-4',
    value: string
  ) => {
    if (!value) return;
    navigator.clipboard?.writeText(value);
    setCopiedField(type);
    setTimeout(() => {
      setCopiedField((prev) => (prev === type ? null : prev));
    }, 1500);
  };

  const handleSelectOwnerForText = (ownerNum: 1 | 2 | 3 | 4) => {
    setSelectedOwner(ownerNum);
    const generated = renderTextMessageTemplate(
      templatesConfig[selectedTemplate],
      buildTemplateContext(ownerNum, formState)
    );
    setTextMessageText(generated);
    if (saveSuccess) setSaveSuccess(false);
  };

  const handleSelectTemplateForText = (tplKey: TemplateKey) => {
    setSelectedTemplate(tplKey);
    const generated = renderTextMessageTemplate(
      templatesConfig[tplKey],
      buildTemplateContext(selectedOwner, formState)
    );
    setTextMessageText(generated);
    if (saveSuccess) setSaveSuccess(false);
  };

  const handleMarkTextMessageSent = async (tryNum: 1 | 2 | 3) => {
    const colName = `Text Message ${tryNum} Sent` as const;
    const tsColName = `TMS ${tryNum} Date and Time` as const;
    if (isNewProperty) {
      setTextGeneratorError(`Please click Save first before marking ${colName}.`);
      return;
    }
    setMarkingTextTry(tryNum);
    setTextGeneratorError(null);
    const nextSent = !textSentStates[tryNum - 1];
    const nextStates: [boolean, boolean, boolean] = [...textSentStates] as [boolean, boolean, boolean];
    nextStates[tryNum - 1] = nextSent;
    const nextTimestamp = nextSent ? new Date().toISOString() : null;
    try {
      const nextGeneratorVal = textMessageText.trim() === '' ? null : textMessageText;
      const updatePayload: Record<string, any> = {
        [colName]: nextSent,
        [tsColName]: nextTimestamp,
      };
      if (nextSent) {
        updatePayload['Text Message Generator'] = nextGeneratorVal;
      }

      const { data, error } = await supabase
        .from('OffMarketProperties')
        .update(updatePayload)
        .eq('id', property.id)
        .select()
        .single();

      if (error) {
        throw new Error(error.message || `Failed to update ${colName} in Supabase.`);
      }

      const saved = (data as OffMarketProperty) || {
        ...property,
        ...updatePayload,
      };
      const resolvedTs = saved[tsColName] ?? nextTimestamp;
      setTextSentStates(nextStates);
      setTmsDateTimes((prev) => {
        const next: [string | null, string | null, string | null] = [...prev];
        next[tryNum - 1] = resolvedTs;
        return next;
      });
      if (nextSent) {
        const displayAddr = formState['Address'] || property['Address'] || `Property #${property.id}`;
        activityLogService.logActivity(
          currentUser,
          'OWNER_TEXT_SENT',
          'OFF_MARKET_PROPERTY',
          String(property.id),
          `Sent text message ${tryNum} to owner for ${displayAddr}`,
          {
            propertyId: property.id,
            textTry: tryNum,
            tmsDateTime: resolvedTs,
          },
          displayAddr
        );
      }
      onPropertyUpdated?.(saved);
    } catch (err: any) {
      setTextGeneratorError(err?.message || `Failed to update ${colName}.`);
    } finally {
      setMarkingTextTry(null);
    }
  };

  const handleMarkCalled = async (tryNum: 1 | 2 | 3) => {
    const colName = `Called Owner Try ${tryNum}` as const;
    const tsColName = `Called Try ${tryNum} Date and Time` as const;
    if (isNewProperty) {
      setTextGeneratorError(`Please click Save first before marking Called - Try ${tryNum}.`);
      return;
    }
    setMarkingCalledTry(tryNum);
    setTextGeneratorError(null);
    const nextCalled = !calledStates[tryNum - 1];
    const nextStates: [boolean, boolean, boolean] = [...calledStates] as [boolean, boolean, boolean];
    nextStates[tryNum - 1] = nextCalled;
    const nextTimestamp = nextCalled ? new Date().toISOString() : null;
    try {
      const updatePayload: Record<string, any> = {
        [colName]: nextCalled,
        [tsColName]: nextTimestamp,
      };

      const { data, error } = await supabase
        .from('OffMarketProperties')
        .update(updatePayload)
        .eq('id', property.id)
        .select()
        .single();

      if (error) {
        throw new Error(error.message || `Failed to update ${colName} in Supabase.`);
      }

      const saved = (data as OffMarketProperty) || {
        ...property,
        ...updatePayload,
      };
      const resolvedTs = saved[tsColName] ?? nextTimestamp;
      setCalledStates(nextStates);
      setCalledDateTimes((prev) => {
        const next: [string | null, string | null, string | null] = [...prev];
        next[tryNum - 1] = resolvedTs;
        return next;
      });
      onPropertyUpdated?.(saved);
    } catch (err: any) {
      setTextGeneratorError(err?.message || `Failed to update ${colName}.`);
    } finally {
      setMarkingCalledTry(null);
    }
  };

  const handleToggleDnc = async () => {
    if (isNewProperty) {
      setTextGeneratorError('Please click Save first before marking DNC.');
      return;
    }
    setIsMarkingDnc(true);
    setTextGeneratorError(null);
    const nextDnc = !dncStatus;
    const nextTimestamp = nextDnc ? new Date().toISOString() : null;
    const detectedTsCol = resolveDncTimestampColumn(property as Record<string, any>);
    const primaryTsCol = detectedTsCol || 'DNC Date and Time';

    try {
      let updatePayload: Record<string, any> = {
        'DNC Status': nextDnc,
        [primaryTsCol]: nextTimestamp,
      };

      let { data, error } = await supabase
        .from('OffMarketProperties')
        .update(updatePayload)
        .eq('id', property.id)
        .select()
        .single();

      if (
        error &&
        !detectedTsCol &&
        /column|schema cache/i.test(error.message || '') &&
        error.message.includes('DNC Date and Time')
      ) {
        updatePayload = { 'DNC Status': nextDnc };
        const fallbackRes = await supabase
          .from('OffMarketProperties')
          .update(updatePayload)
          .eq('id', property.id)
          .select()
          .single();
        data = fallbackRes.data;
        error = fallbackRes.error;
      }

      if (error) {
        throw new Error(error.message || 'Failed to update DNC Status in Supabase.');
      }

      const saved = (data as OffMarketProperty) || {
        ...property,
        ...updatePayload,
      };
      const savedTsCol = resolveDncTimestampColumn(saved as Record<string, any>) || primaryTsCol;
      const resolvedTs = nextDnc
        ? (normalizeDncDateTimeValue((saved as Record<string, any>)[savedTsCol]) ?? nextTimestamp)
        : null;
      writeLocalDncTimestamp(property.id, resolvedTs);
      setDncStatus(nextDnc);
      setDncDateTime(resolvedTs);
      onPropertyUpdated?.(saved);
    } catch (err: any) {
      setTextGeneratorError(err?.message || 'Failed to update DNC Status.');
    } finally {
      setIsMarkingDnc(false);
    }
  };

  const buildOwnerDisplayName = (
    ownerNum: 1 | 2 | 3 | 4,
    stateMap: Record<string, string>,
    fallbackName?: string | null
  ): string => {
    const full = [
      stateMap[`Owner ${ownerNum} First Name`],
      stateMap[`Owner ${ownerNum} Last Name`],
    ]
      .filter(Boolean)
      .join(' ')
      .trim();
    return full || (fallbackName && fallbackName.trim()) || `Owner ${ownerNum}`;
  };

  const handleSetPhoneNumberStatus = async (
    phoneFieldKey: string,
    ownerNum: 1 | 2 | 3 | 4,
    chosenStatus: PhoneNumberDecisionStatus | null
  ) => {
    setOpenPhoneStatusMenu(null);
    setPhoneStatusError(null);

    const currentEntry = phoneNumberStatusMap[phoneFieldKey];
    const nextStatus: PhoneNumberDecisionStatus | null =
      chosenStatus && currentEntry?.status === chosenStatus ? null : chosenStatus;

    const nextMap: Record<string, PhoneNumberStatusEntry> = { ...phoneNumberStatusMap };
    const liveOwnerName = buildOwnerDisplayName(ownerNum, formState);
    const livePhoneNumber = (formState[phoneFieldKey] ?? '').trim();

    if (nextStatus === null) {
      delete nextMap[phoneFieldKey];
    } else {
      nextMap[phoneFieldKey] = {
        ownerNumber: ownerNum,
        ownerName: liveOwnerName,
        phoneField: phoneFieldKey,
        phoneNumber: livePhoneNumber,
        status: nextStatus,
        updatedAt: new Date().toISOString(),
      };
    }

    if (isNewProperty) {
      setPhoneNumberStatusMap(nextMap);
      if (saveSuccess) setSaveSuccess(false);
      return;
    }

    setMarkingPhoneField(phoneFieldKey);
    const payloadToSave = Object.keys(nextMap).length > 0 ? nextMap : null;

    try {
      const { data, error } = await supabase
        .from('OffMarketProperties')
        .update({ 'Phone Number Status': payloadToSave })
        .eq('id', property.id)
        .select()
        .single();

      if (error) {
        throw new Error(error.message || 'Failed to update Phone Number Status in Supabase.');
      }

      const saved = (data as OffMarketProperty) || {
        ...property,
        'Phone Number Status': payloadToSave,
      };
      setPhoneNumberStatusMap(
        normalizePhoneNumberStatusMap(saved['Phone Number Status'] ?? payloadToSave)
      );
      onPropertyUpdated?.(saved);
    } catch (err: any) {
      setPhoneStatusError(err?.message || 'Failed to update Phone Number Status.');
    } finally {
      setMarkingPhoneField(null);
    }
  };

  const handleSaveTemplates = async (updatedTemplates: TextMessageTemplatesConfig) => {
    if (onSaveTemplates) {
      await onSaveTemplates(updatedTemplates);
    } else {
      const dbPayload = {
        'Text Message Template 1': updatedTemplates['Text Template 1'],
        'Text Message Template 2': updatedTemplates['Text Template 2'],
        'Text Message Template 3': updatedTemplates['Text Template 3'],
        'Text Message Template 4': updatedTemplates['Text Template 4'],
      };

      const { data: existingRows, error: lookupError } = await supabase
        .from('OffMarketOfferTextMessageGenerator')
        .select('id')
        .order('id', { ascending: true })
        .limit(1);

      if (lookupError) {
        throw new Error(lookupError.message || 'Failed to read OffMarketOfferTextMessageGenerator.');
      }

      const existingId =
        existingRows && existingRows.length > 0 && typeof existingRows[0].id === 'number'
          ? existingRows[0].id
          : null;

      const { error } =
        existingId !== null
          ? await supabase
              .from('OffMarketOfferTextMessageGenerator')
              .update(dbPayload)
              .eq('id', existingId)
              .select()
              .single()
          : await supabase
              .from('OffMarketOfferTextMessageGenerator')
              .insert(dbPayload)
              .select()
              .single();

      if (error) {
        throw new Error(
          error.message || 'Failed to save templates to OffMarketOfferTextMessageGenerator.'
        );
      }

      saveLocalTextTemplates(updatedTemplates);
    }

    setTemplatesConfig(updatedTemplates);

    const regenerated = renderTextMessageTemplate(
      updatedTemplates[selectedTemplate],
      buildTemplateContext(selectedOwner, formState)
    );
    setTextMessageText(regenerated);
  };

  const handleUpdateComp = (
    kind: 'renovation' | 'newConstruction',
    index: 0 | 1 | 2,
    field: keyof Comparable,
    value: any
  ) => {
    const updater = kind === 'newConstruction' ? setNewConstructionComps : setRenovationComps;
    const currentList = kind === 'newConstruction' ? newConstructionComps : renovationComps;
    const existing = currentList[index] || { address: '', saleDate: '', salePrice: 0 };
    const updatedComp: Comparable = { ...existing, [field]: value };
    const nextComps: [Comparable | null, Comparable | null, Comparable | null] = [...currentList] as [
      Comparable | null,
      Comparable | null,
      Comparable | null
    ];
    nextComps[index] = updatedComp;
    updater(nextComps);

    if (field === 'salePrice' || field === 'softenerPercent') {
      const avg = computeAverageArvFromComps(nextComps);
      if (kind === 'newConstruction') {
        setNewConstructionARV(avg);
      } else {
        setRenovationARV(avg);
      }
    }
    if (saveSuccess) setSaveSuccess(false);
    if (saveError) setSaveError(null);
  };

  const handleToggleArvMode = async (mode: 'renovation' | 'newConstruction') => {
    const nextReno = mode === 'renovation';
    const nextNew = mode === 'newConstruction';
    setRenovationARVToggle(nextReno);
    setNewConstructionARVToggle(nextNew);
    if (saveSuccess) setSaveSuccess(false);
    if (saveError) setSaveError(null);

    if (!isNewProperty) {
      const togglePayload = {
        'Renovation ARV Toggle': nextReno,
        'New Construction ARV Toggle': nextNew,
      };
      try {
        const { data, error } = await supabase
          .from('OffMarketProperties')
          .update(togglePayload)
          .eq('id', property.id)
          .select()
          .single();
        if (error) {
          throw new Error(error.message || 'Failed to update ARV toggle in Supabase.');
        }
        const saved = (data as OffMarketProperty) || { ...property, ...togglePayload };
        onPropertyUpdated?.(saved);
      } catch (err: any) {
        setCompsError(err?.message || 'Failed to save ARV toggle selection.');
      }
    }
  };

  const filteredSections = useMemo(() => {
    const q = fieldSearch.trim().toLowerCase();
    if (!q) {
      return SECTIONS.map((section) => ({
        ...section,
        showFullAddress: section.id === 'location',
        showFullMailingAddress: section.id === 'mailing',
        showPhoneNumberStatus: section.id === 'owners',
        showValuationComparables: section.id === 'valuation-comparables',
        showTextGenerator: section.id === 'text-message-generator',
      }));
    }
    return SECTIONS.map((section) => {
      const showFullAddress =
        section.id === 'location' &&
        ('full address'.includes(q) || fullPropertyAddress.toLowerCase().includes(q));
      const showFullMailingAddress =
        section.id === 'mailing' &&
        ('full owner mailing address'.includes(q) ||
          fullOwnerMailingAddress.toLowerCase().includes(q));
      const phoneStatusMatchText = Object.values(phoneNumberStatusMap)
        .map((entry) => `${entry.ownerName || ''} ${entry.phoneNumber || ''} ${entry.status || ''}`)
        .join(' ')
        .toLowerCase();
      const showPhoneNumberStatus =
        section.id === 'owners' &&
        ('phone number status'.includes(q) ||
          'phone number does not work'.includes(q) ||
          'wrong phone number'.includes(q) ||
          'owner name'.includes(q) ||
          phoneStatusMatchText.includes(q));
      const compAddressesText = [...renovationComps, ...newConstructionComps]
        .map((c) => c?.address || '')
        .join(' ')
        .toLowerCase();
      const showValuationComparables =
        section.id === 'valuation-comparables' &&
        ('valuation & comparables'.includes(q) ||
          'renovation arv'.includes(q) ||
          'new construction arv'.includes(q) ||
          'use renovation arv'.includes(q) ||
          'use new construction arv'.includes(q) ||
          'renovation comps'.includes(q) ||
          'new construction comps'.includes(q) ||
          'comparable'.includes(q) ||
          'softener'.includes(q) ||
          compAddressesText.includes(q));
      const showTextGenerator =
        section.id === 'text-message-generator' &&
        ('text message generator'.includes(q) ||
          'text message sent'.includes(q) ||
          'called'.includes(q) ||
          'owner called'.includes(q) ||
          'dnc'.includes(q) ||
          'text message templates'.includes(q) ||
          'owner 1 owner 2 owner 3 owner 4'.includes(q) ||
          'text template 1 text template 2 text template 3 text template 4'.includes(q) ||
          textMessageText.toLowerCase().includes(q));

      return {
        ...section,
        showFullAddress,
        showFullMailingAddress,
        showPhoneNumberStatus,
        showValuationComparables,
        showTextGenerator,
        fields: section.fields.filter(
          (f) =>
            f.label.toLowerCase().includes(q) ||
            (formState[f.key] || '').toLowerCase().includes(q)
        ),
      };
    }).filter(
      (s) =>
        s.fields.length > 0 ||
        s.showFullAddress ||
        s.showFullMailingAddress ||
        s.showPhoneNumberStatus ||
        s.showValuationComparables ||
        s.showTextGenerator
    );
  }, [
    fieldSearch,
    formState,
    fullPropertyAddress,
    fullOwnerMailingAddress,
    phoneNumberStatusMap,
    textMessageText,
    renovationComps,
    newConstructionComps,
  ]);

  const handleFieldChange = (key: FieldKey, value: string) => {
    const SQFT_PER_ACRE = 43560;
    const MONTHS_PER_YEAR = 12;
    const next: Record<string, string> = { ...formState, [key]: value };
    if (key === 'Lot (Acres)') {
      const cleaned = value.replace(/[,\s]/g, '');
      if (cleaned === '') {
        next['Lot (Square Feet)'] = '';
      } else if (cleaned !== '.' && cleaned !== '-') {
        const parsed = Number(cleaned);
        if (Number.isFinite(parsed) && parsed >= 0) {
          next['Lot (Square Feet)'] = formatDollarInput(Number((parsed * SQFT_PER_ACRE).toFixed(2)));
        }
      }
    } else if (key === 'Lot (Square Feet)') {
      const formatted = formatDollarInput(value);
      next['Lot (Square Feet)'] = formatted;
      const cleaned = formatted.replace(/[,\s]/g, '');
      if (cleaned === '') {
        next['Lot (Acres)'] = '';
      } else if (cleaned !== '.' && cleaned !== '-') {
        const parsed = Number(cleaned);
        if (Number.isFinite(parsed) && parsed >= 0) {
          next['Lot (Acres)'] = String(Number((parsed / SQFT_PER_ACRE).toFixed(4)));
        }
      }
    } else if (key === 'Ownership Length (Months)') {
      const cleaned = value.replace(/[,\s]/g, '');
      if (cleaned === '') {
        next['Ownership Length (Years)'] = '';
      } else if (cleaned !== '.' && cleaned !== '-') {
        const parsed = Number(cleaned);
        if (Number.isFinite(parsed) && parsed >= 0) {
          next['Ownership Length (Years)'] = String(Number((parsed / MONTHS_PER_YEAR).toFixed(2)));
        }
      }
    } else if (key === 'Ownership Length (Years)') {
      const cleaned = value.replace(/[,\s]/g, '');
      if (cleaned === '') {
        next['Ownership Length (Months)'] = '';
      } else if (cleaned !== '.' && cleaned !== '-') {
        const parsed = Number(cleaned);
        if (Number.isFinite(parsed) && parsed >= 0) {
          next['Ownership Length (Months)'] = String(Number((parsed * MONTHS_PER_YEAR).toFixed(2)));
        }
      }
    } else if (key === 'Zillow Estimate') {
      next['Estimated Value'] = value;
    }
    setFormState(next);
    if (
      key === 'My Estimated Offer' ||
      key === 'Address' ||
      key === 'City' ||
      key === 'State' ||
      key === 'Zip' ||
      key.startsWith('Owner ')
    ) {
      const activeTemplateStr = templatesConfig[selectedTemplate] || '';
      const shouldAutoRefresh =
        !property['Text Message Generator'] ||
        activeTemplateStr.toLowerCase().includes('{my estimated offer}');
      if (shouldAutoRefresh) {
        setTextMessageText(
          renderTextMessageTemplate(activeTemplateStr, buildTemplateContext(selectedOwner, next))
        );
      }
    }
    if (saveSuccess) setSaveSuccess(false);
    if (saveError) setSaveError(null);
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setIsSaving(true);
    setSaveError(null);
    setSaveSuccess(false);

    try {
      const payload: Record<string, any> = isNewProperty ? {} : { id: property.id };

      for (const section of SECTIONS) {
        for (const field of section.fields) {
          if (field.key === 'id' || field.key === 'Ownership Length (Years)' || field.uiOnly) continue;
          const raw = (formState[field.key] ?? '').trim();

          if (field.key === 'created_at') {
            if (raw) payload[field.key] = raw;
            continue;
          }

          if (NUMERIC_OFF_MARKET_COLUMNS.has(field.key)) {
            if (raw === '') {
              payload[field.key] = null;
            } else {
              const cleaned = raw.replace(/[$,%\s,]/g, '');
              const parsed = Number(cleaned);
              if (Number.isNaN(parsed)) {
                throw new Error(`"${field.label}" must be a valid number.`);
              }
              payload[field.key] = parsed;
            }
          } else if (DATE_OFF_MARKET_COLUMNS.has(field.key)) {
            if (raw === '') {
              payload[field.key] = null;
            } else {
              const iso = normalizeToIsoDate(raw);
              if (!iso) {
                throw new Error(`"${field.label}" must be a valid date (YYYY-MM-DD).`);
              }
              payload[field.key] = iso;
            }
          } else if (field.type === 'currency') {
            const formatted = formatDollarInput(raw);
            payload[field.key] = formatted === '' ? null : `$${formatted}`;
          } else {
            payload[field.key] = raw === '' ? null : raw;
          }
        }
      }

      payload['Text Message Generator'] = textMessageText.trim() === '' ? null : textMessageText;
      payload['Renovation ARV'] =
        renovationARV !== null && Number.isFinite(renovationARV) ? Math.round(renovationARV) : null;
      payload['Renovation ARV Toggle'] = renovationARVToggle;
      payload['New Construction ARV'] =
        newConstructionARV !== null && Number.isFinite(newConstructionARV)
          ? Math.round(newConstructionARV)
          : null;
      payload['New Construction ARV Toggle'] = newConstructionARVToggle;
      payload['Renovation Comparable 1'] = serializeComparableForDb(renovationComps[0]);
      payload['Renovation Comparable 2'] = serializeComparableForDb(renovationComps[1]);
      payload['Renovation Comparable 3'] = serializeComparableForDb(renovationComps[2]);
      payload['New Construction Comparable 1'] = serializeComparableForDb(newConstructionComps[0]);
      payload['New Construction Comparable 2'] = serializeComparableForDb(newConstructionComps[1]);
      payload['New Construction Comparable 3'] = serializeComparableForDb(newConstructionComps[2]);
      const syncedPhoneStatusMap: Record<string, PhoneNumberStatusEntry> = {};
      for (const [k, entry] of Object.entries(phoneNumberStatusMap)) {
        syncedPhoneStatusMap[k] = {
          ...entry,
          ownerName: buildOwnerDisplayName(entry.ownerNumber, formState, entry.ownerName),
          phoneNumber: (formState[k] ?? '').trim() || entry.phoneNumber || '',
        };
      }
      payload['Phone Number Status'] =
        Object.keys(syncedPhoneStatusMap).length > 0 ? syncedPhoneStatusMap : null;

      justSavedRef.current = true;
      await onSave(payload as OffMarketProperty);
      setSaveSuccess(true);
    } catch (err: any) {
      justSavedRef.current = false;
      setSaveError(err?.message || 'Failed to save property changes.');
    } finally {
      setIsSaving(false);
    }
  };

  const isTrashed = property['Trash'] === true;
  const isNotInterested = property["I'm Not Interested"] === true && !isTrashed;
  const isOwnerInterested = property['Owner Interested'] === true && !isTrashed && !isNotInterested;
  const isOwnerNotInterested =
    property['Owner Not Interested'] === true && !isTrashed && !isNotInterested && !isOwnerInterested;

  const handleConfirmDelete = async () => {
    if (!onDelete) return;
    setIsDeleting(true);
    setSaveError(null);
    try {
      await onDelete(property.id);
      onClose();
    } catch (err: any) {
      setSaveError(err?.message || 'Failed to move property to Trash.');
      setIsDeleting(false);
      setConfirmDelete(false);
    }
  };

  const handleMoveToNotInterestedClick = async () => {
    if (!onMoveToNotInterested) return;
    setIsDeleting(true);
    setSaveError(null);
    try {
      await onMoveToNotInterested(property.id);
      onClose();
    } catch (err: any) {
      setSaveError(err?.message || "Failed to move property to I'm Not Interested.");
      setIsDeleting(false);
    }
  };

  const handleMoveToOwnerInterestedClick = async () => {
    if (!onMoveToOwnerInterested) return;
    setIsDeleting(true);
    setSaveError(null);
    try {
      await onMoveToOwnerInterested(property.id);
      onClose();
    } catch (err: any) {
      setSaveError(err?.message || 'Failed to move property to Owner Interested.');
      setIsDeleting(false);
    }
  };

  const handleMoveToOwnerNotInterestedClick = async () => {
    if (!onMoveToOwnerNotInterested) return;
    setIsDeleting(true);
    setSaveError(null);
    try {
      await onMoveToOwnerNotInterested(property.id);
      onClose();
    } catch (err: any) {
      setSaveError(err?.message || 'Failed to move property to Owner Not Interested.');
      setIsDeleting(false);
    }
  };

  const handleRestoreClick = async () => {
    if (!onRestore) return;
    setIsRestoring(true);
    setSaveError(null);
    try {
      await onRestore(property.id);
      onClose();
    } catch (err: any) {
      setSaveError(err?.message || 'Failed to restore property.');
      setIsRestoring(false);
    }
  };

  const handleToggleInterestedClick = async () => {
    if (!onToggleInterested) return;
    setIsTogglingInterested(true);
    setSaveError(null);
    try {
      await onToggleInterested(property);
    } catch (err: any) {
      setSaveError(err?.message || "Failed to update I'm Interested status.");
    } finally {
      setIsTogglingInterested(false);
    }
  };

  const fullAddress = [
    formState['Address'],
    formState['City'],
    formState['State'],
    formState['Zip'],
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div
      className="fixed inset-0 z-[140] bg-black/70 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-[#0B1220] border border-gray-200 dark:border-gray-700 rounded-2xl w-full max-w-5xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-4 bg-gray-50 dark:bg-[#172235] border-b border-gray-200 dark:border-gray-700 flex flex-col gap-3 shrink-0">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-bold text-gray-900 dark:text-white truncate">
                  {formState['Address'] ||
                    (isNewProperty ? 'Add Off-Market Property' : `Off-Market Property #${property.id}`)}
                </h2>
                {formState['Status'] && (
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                    {formState['Status']}
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate">
                {[formState['City'], formState['State'], formState['Zip']]
                  .filter(Boolean)
                  .join(', ') || 'No city/state/zip recorded'}
                {formState['County'] ? ` • ${formState['County']} County` : ''}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {onNavigate && (
                <div className="flex items-center border border-gray-300 dark:border-gray-700 rounded-lg overflow-hidden bg-white dark:bg-gray-800">
                  <button
                    type="button"
                    disabled={!hasPrevious}
                    onClick={() => onNavigate('prev')}
                    className="p-1.5 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                    title="Previous Property"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <button
                    type="button"
                    disabled={!hasNext}
                    onClick={() => onNavigate('next')}
                    className="p-1.5 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-35 disabled:cursor-not-allowed transition-colors border-l border-gray-300 dark:border-gray-700"
                    title="Next Property"
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              )}

              {onToggleInterested && (
                <button
                  type="button"
                  disabled={isTogglingInterested || isDeleting}
                  onClick={handleToggleInterestedClick}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border flex items-center gap-1.5 transition-colors disabled:opacity-60 ${
                    property['Interested'] === true
                      ? 'bg-amber-50 dark:bg-amber-900/30 border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50'
                      : 'bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700'
                  }`}
                  title={property['Interested'] === true ? "Remove from I'm Interested" : "Mark as I'm Interested"}
                >
                  {isTogglingInterested ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Star
                      size={14}
                      className={
                        property['Interested'] === true
                          ? 'fill-amber-400 text-amber-500 dark:text-amber-400'
                          : 'text-gray-400'
                      }
                    />
                  )}
                  <span>I&apos;m Interested</span>
                </button>
              )}

              {onAddToList && (
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => onAddToList(property)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border flex items-center gap-1.5 transition-colors disabled:opacity-60 ${
                    normalizeOffMarketLists(property['Off Market List']).length > 0
                      ? 'bg-blue-50 dark:bg-blue-900/30 border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50'
                      : 'bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700'
                  }`}
                  title="Add To List"
                >
                  <ListPlus size={14} className="text-blue-500" />
                  <span>Add To List</span>
                  {normalizeOffMarketLists(property['Off Market List']).length > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full bg-blue-100 dark:bg-blue-800/80 text-blue-700 dark:text-blue-200 text-[10px] font-mono">
                      {normalizeOffMarketLists(property['Off Market List']).length}
                    </span>
                  )}
                </button>
              )}

              {onLocateOnMap && fullAddress && (
                <button
                  type="button"
                  onClick={() => {
                    onLocateOnMap(fullAddress);
                    onClose();
                  }}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center gap-1.5 transition-colors"
                  title="Locate on Map"
                >
                  <MapPin size={14} className="text-blue-500" />
                  <span className="hidden sm:inline">Locate</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleSubmit}
                disabled={isSaving}
                className="px-3.5 py-1.5 text-xs font-bold rounded-lg bg-blue-600 hover:bg-blue-500 text-white shadow-sm flex items-center gap-1.5 disabled:opacity-60 transition-colors"
              >
                {isSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                <span>{isSaving ? 'Saving...' : isNewProperty ? 'Save' : 'Save Changes'}</span>
              </button>

              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-200/70 dark:hover:bg-gray-700 transition-colors"
                title="Close"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          {/* Search Fields Filter Bar */}
          <div className="relative">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
            />
            <input
              type="text"
              value={fieldSearch}
              onChange={(e) => setFieldSearch(e.target.value)}
              placeholder="Filter fields by column name or value..."
              className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg py-1.5 pl-8 pr-8 text-xs text-gray-900 dark:text-white placeholder-gray-400 focus:border-blue-500 outline-none"
            />
            {fieldSearch && (
              <button
                type="button"
                onClick={() => setFieldSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {saveError && (
            <div className="flex items-center gap-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-lg px-3 py-2">
              <AlertCircle size={14} className="shrink-0" />
              <span>{saveError}</span>
            </div>
          )}

          {saveSuccess && (
            <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/30 border border-emerald-200 dark:border-emerald-800 rounded-lg px-3 py-2">
              <CheckCircle2 size={14} className="shrink-0" />
              <span>Property saved to OffMarketProperties.</span>
            </div>
          )}
        </div>

        {/* Scrollable Body */}
        <form
          onSubmit={handleSubmit}
          className="flex-1 overflow-y-auto p-5 space-y-6 bg-white dark:bg-[#0B1220]"
        >
          {filteredSections.length === 0 ? (
            <div className="text-center py-12 text-sm text-gray-500 dark:text-gray-400">
              No fields match &ldquo;{fieldSearch}&rdquo;.
            </div>
          ) : (
            filteredSections.map((section) => (
              <div key={section.id} className="space-y-3">
                {section.id === 'valuation-comparables' ? (
                  <div className="flex flex-wrap items-center gap-4 pb-2 border-b border-gray-200 dark:border-gray-800">
                    <h3 className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider flex items-center gap-2">
                      <span className="text-blue-500">{section.icon}</span>
                      {section.title}
                    </h3>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleToggleArvMode('renovation')}
                        className={`text-[11px] font-semibold px-2.5 py-1 rounded transition-colors shadow-sm ${
                          !newConstructionARVToggle
                            ? 'bg-blue-600 text-white dark:bg-blue-500'
                            : 'bg-gray-200 text-gray-600 dark:bg-gray-800 dark:text-gray-400 hover:bg-gray-300 dark:hover:bg-gray-700'
                        }`}
                      >
                        Use Renovation ARV
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleArvMode('newConstruction')}
                        className={`text-[11px] font-semibold px-2.5 py-1 rounded transition-colors shadow-sm ${
                          newConstructionARVToggle
                            ? 'bg-blue-600 text-white dark:bg-blue-500'
                            : 'bg-gray-200 text-gray-600 dark:bg-gray-800 dark:text-gray-400 hover:bg-gray-300 dark:hover:bg-gray-700'
                        }`}
                      >
                        Use New Construction ARV
                      </button>
                    </div>
                  </div>
                ) : (
                  <h3 className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider flex items-center gap-2 pb-2 border-b border-gray-200 dark:border-gray-800">
                    <span className="text-blue-500">{section.icon}</span>
                    {section.title}
                  </h3>
                )}

                {section.id === 'valuation-comparables' ? (
                  <div className="bg-gray-50 dark:bg-[#172235]/60 rounded-xl p-4 border border-gray-200 dark:border-gray-700/60 space-y-4">
                    {compsError && (
                      <div className="flex items-center gap-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-lg px-3 py-2">
                        <AlertCircle size={14} className="shrink-0" />
                        <span>{compsError}</span>
                      </div>
                    )}

                    {/* Top ARV Summary Inputs */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="text-xs text-gray-500 dark:text-gray-400 block mb-1 font-bold">
                          Renovation ARV
                        </label>
                        <div className="relative">
                          <span className="absolute left-4 top-4 text-emerald-600 dark:text-emerald-500 text-xl font-bold">
                            $
                          </span>
                          <input
                            type="text"
                            inputMode="numeric"
                            className="w-full bg-white dark:bg-gray-800/90 border border-gray-300 dark:border-gray-700 rounded-lg p-4 pl-10 text-emerald-600 dark:text-emerald-400 placeholder-emerald-600/70 dark:placeholder-emerald-400/70 text-2xl font-bold focus:border-emerald-500 outline-none transition-colors"
                            value={formatWholeNumberWithCommas(renovationARV)}
                            onChange={(e) => {
                              const raw = e.target.value.trim();
                              setRenovationARV(raw === '' ? null : parseCurrencyInputNumber(raw));
                              if (saveSuccess) setSaveSuccess(false);
                            }}
                            placeholder="0"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="text-xs text-gray-500 dark:text-gray-400 block mb-1 font-bold">
                          New Construction ARV
                        </label>
                        <div className="relative">
                          <span className="absolute left-4 top-4 text-emerald-600 dark:text-emerald-500 text-xl font-bold">
                            $
                          </span>
                          <input
                            type="text"
                            inputMode="numeric"
                            className="w-full bg-white dark:bg-gray-800/90 border border-gray-300 dark:border-gray-700 rounded-lg p-4 pl-10 text-emerald-600 dark:text-emerald-400 placeholder-emerald-600/70 dark:placeholder-emerald-400/70 text-2xl font-bold focus:border-emerald-500 outline-none transition-colors"
                            value={formatWholeNumberWithCommas(newConstructionARV)}
                            onChange={(e) => {
                              const raw = e.target.value.trim();
                              setNewConstructionARV(raw === '' ? null : parseCurrencyInputNumber(raw));
                              if (saveSuccess) setSaveSuccess(false);
                            }}
                            placeholder="0"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Renovation Comps */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="text-xs text-gray-500 dark:text-gray-400 font-bold uppercase tracking-wider">
                          Renovation Comps
                        </label>
                      </div>
                      <div className="overflow-x-auto bg-white/80 dark:bg-gray-900/50 p-3 rounded-lg border border-gray-200 dark:border-gray-800">
                        <div className="min-w-[660px] space-y-2.5">
                          <div className="grid grid-cols-12 gap-2 text-[10px] text-gray-500 dark:text-gray-400 uppercase font-bold">
                            <div className="col-span-1 flex items-center">#</div>
                            <div className="col-span-3">Address</div>
                            <div className="col-span-1">Sqft</div>
                            <div className="col-span-2">Sale Date</div>
                            <div className="col-span-2">Price</div>
                            <div className="col-span-1">Softener %</div>
                            <div className="col-span-2">Softener ARV</div>
                          </div>
                          {([0, 1, 2] as const).map((idx) => {
                            const comp = renovationComps[idx] || {
                              address: '',
                              saleDate: '',
                              salePrice: 0,
                              sqft: 0,
                              softenerPercent: 0,
                            };
                            const softenerArv = Math.round(getComparableSoftenerArv(comp));
                            return (
                              <div key={`reno-comp-${idx}`} className="grid grid-cols-12 gap-2 items-center">
                                <div className="col-span-1 text-xs text-gray-500 dark:text-gray-400 font-bold">
                                  Comp {idx + 1}
                                </div>
                                <div className="col-span-3">
                                  <input
                                    type="text"
                                    className="w-full bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-1.5 text-gray-900 dark:text-white text-xs outline-none focus:border-blue-500"
                                    placeholder="Address"
                                    value={comp.address || ''}
                                    onChange={(e) => handleUpdateComp('renovation', idx, 'address', e.target.value)}
                                  />
                                </div>
                                <div className="col-span-1">
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    className="w-full bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-1.5 text-gray-900 dark:text-white text-xs outline-none focus:border-blue-500"
                                    placeholder="Sqft"
                                    value={formatWholeNumberWithCommas(comp.sqft)}
                                    onChange={(e) =>
                                      handleUpdateComp(
                                        'renovation',
                                        idx,
                                        'sqft',
                                        parseCurrencyInputNumber(e.target.value)
                                      )
                                    }
                                  />
                                </div>
                                <div className="col-span-2">
                                  <input
                                    type="text"
                                    className="w-full bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-1.5 text-gray-900 dark:text-white text-xs outline-none focus:border-blue-500"
                                    placeholder="Date"
                                    value={comp.saleDate || ''}
                                    onChange={(e) => handleUpdateComp('renovation', idx, 'saleDate', e.target.value)}
                                  />
                                </div>
                                <div className="col-span-2 relative">
                                  <span className="absolute left-2 top-1.5 text-gray-400 text-xs">$</span>
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    className="w-full bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-1.5 pl-5 text-gray-900 dark:text-white text-xs outline-none focus:border-blue-500"
                                    placeholder="Price"
                                    value={formatWholeNumberWithCommas(comp.salePrice)}
                                    onChange={(e) =>
                                      handleUpdateComp(
                                        'renovation',
                                        idx,
                                        'salePrice',
                                        parseCurrencyInputNumber(e.target.value)
                                      )
                                    }
                                  />
                                </div>
                                <div className="col-span-1 relative">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    className="w-full bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-1.5 pr-4 text-gray-900 dark:text-white text-xs outline-none focus:border-blue-500"
                                    placeholder="%"
                                    value={comp.softenerPercent ? String(comp.softenerPercent) : ''}
                                    onChange={(e) =>
                                      handleUpdateComp(
                                        'renovation',
                                        idx,
                                        'softenerPercent',
                                        parseCurrencyInputNumber(e.target.value)
                                      )
                                    }
                                  />
                                  <span className="absolute right-2 top-1.5 text-gray-400 text-xs">%</span>
                                </div>
                                <div className="col-span-2 relative">
                                  <span className="absolute left-2 top-1.5 text-gray-400 text-xs">$</span>
                                  <input
                                    type="text"
                                    disabled
                                    className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded p-1.5 pl-5 text-gray-700 dark:text-gray-300 text-xs"
                                    placeholder="ARV"
                                    value={softenerArv > 0 ? formatWholeNumberWithCommas(softenerArv) : ''}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* New Construction Comps */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="text-xs text-gray-500 dark:text-gray-400 font-bold uppercase tracking-wider">
                          New Construction Comps
                        </label>
                      </div>
                      <div className="overflow-x-auto bg-white/80 dark:bg-gray-900/50 p-3 rounded-lg border border-gray-200 dark:border-gray-800">
                        <div className="min-w-[660px] space-y-2.5">
                          <div className="grid grid-cols-12 gap-2 text-[10px] text-gray-500 dark:text-gray-400 uppercase font-bold">
                            <div className="col-span-1 flex items-center">#</div>
                            <div className="col-span-3">Address</div>
                            <div className="col-span-1">Sqft</div>
                            <div className="col-span-2">Sale Date</div>
                            <div className="col-span-2">Price</div>
                            <div className="col-span-1">Softener %</div>
                            <div className="col-span-2">Softener ARV</div>
                          </div>
                          {([0, 1, 2] as const).map((idx) => {
                            const comp = newConstructionComps[idx] || {
                              address: '',
                              saleDate: '',
                              salePrice: 0,
                              sqft: 0,
                              softenerPercent: 0,
                            };
                            const softenerArv = Math.round(getComparableSoftenerArv(comp));
                            return (
                              <div key={`new-comp-${idx}`} className="grid grid-cols-12 gap-2 items-center">
                                <div className="col-span-1 text-xs text-gray-500 dark:text-gray-400 font-bold">
                                  Comp {idx + 1}
                                </div>
                                <div className="col-span-3">
                                  <input
                                    type="text"
                                    className="w-full bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-1.5 text-gray-900 dark:text-white text-xs outline-none focus:border-blue-500"
                                    placeholder="Address"
                                    value={comp.address || ''}
                                    onChange={(e) =>
                                      handleUpdateComp('newConstruction', idx, 'address', e.target.value)
                                    }
                                  />
                                </div>
                                <div className="col-span-1">
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    className="w-full bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-1.5 text-gray-900 dark:text-white text-xs outline-none focus:border-blue-500"
                                    placeholder="Sqft"
                                    value={formatWholeNumberWithCommas(comp.sqft)}
                                    onChange={(e) =>
                                      handleUpdateComp(
                                        'newConstruction',
                                        idx,
                                        'sqft',
                                        parseCurrencyInputNumber(e.target.value)
                                      )
                                    }
                                  />
                                </div>
                                <div className="col-span-2">
                                  <input
                                    type="text"
                                    className="w-full bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-1.5 text-gray-900 dark:text-white text-xs outline-none focus:border-blue-500"
                                    placeholder="Date"
                                    value={comp.saleDate || ''}
                                    onChange={(e) =>
                                      handleUpdateComp('newConstruction', idx, 'saleDate', e.target.value)
                                    }
                                  />
                                </div>
                                <div className="col-span-2 relative">
                                  <span className="absolute left-2 top-1.5 text-gray-400 text-xs">$</span>
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    className="w-full bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-1.5 pl-5 text-gray-900 dark:text-white text-xs outline-none focus:border-blue-500"
                                    placeholder="Price"
                                    value={formatWholeNumberWithCommas(comp.salePrice)}
                                    onChange={(e) =>
                                      handleUpdateComp(
                                        'newConstruction',
                                        idx,
                                        'salePrice',
                                        parseCurrencyInputNumber(e.target.value)
                                      )
                                    }
                                  />
                                </div>
                                <div className="col-span-1 relative">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    className="w-full bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded p-1.5 pr-4 text-gray-900 dark:text-white text-xs outline-none focus:border-blue-500"
                                    placeholder="%"
                                    value={comp.softenerPercent ? String(comp.softenerPercent) : ''}
                                    onChange={(e) =>
                                      handleUpdateComp(
                                        'newConstruction',
                                        idx,
                                        'softenerPercent',
                                        parseCurrencyInputNumber(e.target.value)
                                      )
                                    }
                                  />
                                  <span className="absolute right-2 top-1.5 text-gray-400 text-xs">%</span>
                                </div>
                                <div className="col-span-2 relative">
                                  <span className="absolute left-2 top-1.5 text-gray-400 text-xs">$</span>
                                  <input
                                    type="text"
                                    disabled
                                    className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded p-1.5 pl-5 text-gray-700 dark:text-gray-300 text-xs"
                                    placeholder="ARV"
                                    value={softenerArv > 0 ? formatWholeNumberWithCommas(softenerArv) : ''}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : section.id === 'owners' ? (
                  <div className="bg-gray-50 dark:bg-[#172235]/60 rounded-xl p-4 border border-gray-200 dark:border-gray-700/60 divide-y divide-gray-200 dark:divide-gray-700/60">
                    {[1, 2, 3, 4].map((ownerNum) => {
                      const prefix = `Owner ${ownerNum} `;
                      const ownerFields = section.fields.filter((f) => f.key.startsWith(prefix));
                      if (ownerFields.length === 0) return null;

                      const nameFields = ownerFields.filter(
                        (f) => f.key.endsWith('First Name') || f.key.endsWith('Last Name')
                      );
                      const phoneFields = ownerFields.filter((f) => f.key.includes('Phone Number'));

                      return (
                        <div
                          key={`owner-group-${ownerNum}`}
                          className="first:pt-0 pt-5 first:mt-0 pb-5 space-y-3"
                        >
                          <div className="flex items-center gap-2">
                            <User size={13} className="text-blue-500" />
                            <h4 className="text-xs font-bold text-gray-700 dark:text-gray-200 uppercase tracking-wider">
                              Owner {ownerNum}
                            </h4>
                          </div>

                          {nameFields.length > 0 && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                              {nameFields.map((field) => (
                                <div key={field.key}>
                                  <label className="text-xs text-gray-600 dark:text-gray-400 font-medium block mb-1">
                                    {field.label}
                                  </label>
                                  <input
                                    type="text"
                                    value={formState[field.key] ?? ''}
                                    onChange={(e) => handleFieldChange(field.key, e.target.value)}
                                    className="w-full rounded-lg p-2 text-sm border outline-none transition-colors bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white focus:border-blue-500"
                                  />
                                </div>
                              ))}
                            </div>
                          )}

                          {phoneFields.length > 0 && (
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                              {phoneFields.map((field) => {
                                const currentDecision = phoneNumberStatusMap[field.key]?.status;
                                const isMenuOpen = openPhoneStatusMenu === field.key;
                                const isBusy = markingPhoneField === field.key;

                                return (
                                  <div key={field.key}>
                                    <label className="text-xs text-gray-600 dark:text-gray-400 font-medium block mb-1">
                                      {field.label}
                                    </label>
                                    <div className="flex items-center gap-1.5 relative">
                                      <input
                                        type="text"
                                        value={formState[field.key] ?? ''}
                                        onChange={(e) => handleFieldChange(field.key, e.target.value)}
                                        className="w-full min-w-0 flex-1 rounded-lg p-2 text-sm border outline-none transition-colors bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white focus:border-blue-500"
                                      />
                                      <div className="relative shrink-0">
                                        <button
                                          type="button"
                                          disabled={isBusy || isSaving || isDeleting}
                                          aria-label={`Set status for ${field.label}`}
                                          aria-expanded={isMenuOpen}
                                          title={
                                            currentDecision
                                              ? `${currentDecision} (click to change)`
                                              : 'Phone Number Status Decision'
                                          }
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setOpenPhoneStatusMenu((prev) =>
                                              prev === field.key ? null : field.key
                                            );
                                          }}
                                          className={`h-[38px] w-[34px] flex items-center justify-center rounded-lg border transition-colors disabled:opacity-60 ${
                                            currentDecision === 'Phone Number Does Not Work'
                                              ? 'bg-red-50 dark:bg-red-950/40 border-red-400 dark:border-red-700 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/60'
                                              : currentDecision === 'Wrong Phone Number'
                                                ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-400 dark:border-amber-700 text-amber-600 dark:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-950/60'
                                                : 'bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700'
                                          }`}
                                        >
                                          {isBusy ? (
                                            <Loader2 size={14} className="animate-spin" />
                                          ) : currentDecision === 'Phone Number Does Not Work' ? (
                                            <PhoneOff size={14} />
                                          ) : currentDecision === 'Wrong Phone Number' ? (
                                            <AlertCircle size={14} />
                                          ) : (
                                            <Flag size={13} />
                                          )}
                                        </button>

                                        {isMenuOpen && (
                                          <div
                                            onClick={(e) => e.stopPropagation()}
                                            className="absolute right-0 top-full mt-1 w-60 rounded-lg bg-white dark:bg-[#1e293b] border border-gray-200 dark:border-gray-700 shadow-xl py-1 z-40"
                                          >
                                            {PHONE_NUMBER_STATUS_OPTIONS.map((option) => {
                                              const isSelected = currentDecision === option;
                                              return (
                                                <button
                                                  key={option}
                                                  type="button"
                                                  onClick={() =>
                                                    handleSetPhoneNumberStatus(
                                                      field.key,
                                                      ownerNum as 1 | 2 | 3 | 4,
                                                      option
                                                    )
                                                  }
                                                  className={`w-full px-3 py-2 text-left text-xs font-semibold flex items-center justify-between gap-2 transition-colors ${
                                                    option === 'Phone Number Does Not Work'
                                                      ? isSelected
                                                        ? 'bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300'
                                                        : 'text-gray-700 dark:text-gray-200 hover:bg-red-50 dark:hover:bg-red-900/20'
                                                      : isSelected
                                                        ? 'bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300'
                                                        : 'text-gray-700 dark:text-gray-200 hover:bg-amber-50 dark:hover:bg-amber-900/20'
                                                  }`}
                                                >
                                                  <span className="flex items-center gap-2 min-w-0">
                                                    {option === 'Phone Number Does Not Work' ? (
                                                      <PhoneOff size={13} className="text-red-500 shrink-0" />
                                                    ) : (
                                                      <AlertCircle size={13} className="text-amber-500 shrink-0" />
                                                    )}
                                                    <span className="truncate">{option}</span>
                                                  </span>
                                                  {isSelected && <Check size={13} className="shrink-0" />}
                                                </button>
                                              );
                                            })}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {/* Phone Number Status Section directly under Owner 4 */}
                    {section.showPhoneNumberStatus && (
                      <div className="pt-5 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <PhoneOff size={13} className="text-blue-500" />
                            <h4 className="text-xs font-bold text-gray-700 dark:text-gray-200 uppercase tracking-wider">
                              Phone Number Status
                            </h4>
                          </div>
                          {Object.keys(phoneNumberStatusMap).length > 0 && (
                            <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                              {Object.keys(phoneNumberStatusMap).length} decided
                            </span>
                          )}
                        </div>

                        {phoneStatusError && (
                          <div className="flex items-center gap-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-lg px-3 py-2">
                            <AlertCircle size={14} className="shrink-0" />
                            <span>{phoneStatusError}</span>
                          </div>
                        )}

                        {(() => {
                          const entries = Object.values(phoneNumberStatusMap);
                          const rowsByOwner = ([1, 2, 3, 4] as const)
                            .map((ownerNum) => {
                              const ownerEntries = entries
                                .filter((entry) => {
                                  const meta = parseOwnerPhoneFieldMeta(entry.phoneField);
                                  return (meta?.ownerNumber || entry.ownerNumber) === ownerNum;
                                })
                                .sort((a, b) => a.phoneField.localeCompare(b.phoneField));

                              if (ownerEntries.length === 0) return null;

                              const explicitFullName = [
                                formState[`Owner ${ownerNum} First Name`],
                                formState[`Owner ${ownerNum} Last Name`],
                              ]
                                .filter(Boolean)
                                .join(' ')
                                .trim();
                              const ownerDisplayName =
                                explicitFullName ||
                                ownerEntries.find((e) => e.ownerName && e.ownerName.trim())?.ownerName?.trim() ||
                                `Owner ${ownerNum}`;

                              const doesNotWorkList = ownerEntries.filter(
                                (e) => e.status === 'Phone Number Does Not Work'
                              );
                              const wrongNumberList = ownerEntries.filter(
                                (e) => e.status === 'Wrong Phone Number'
                              );

                              return {
                                ownerNum,
                                ownerDisplayName,
                                hasCustomName: Boolean(explicitFullName),
                                doesNotWorkList,
                                wrongNumberList,
                              };
                            })
                            .filter((row): row is NonNullable<typeof row> => row !== null);

                          return (
                            <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800/80">
                              <table className="w-full text-left border-collapse text-xs">
                                <thead>
                                  <tr className="border-b border-gray-200 dark:border-gray-700 bg-gray-100/80 dark:bg-gray-900/60 text-[11px] font-bold uppercase tracking-wider text-gray-600 dark:text-gray-300">
                                    <th className="py-2.5 px-3 w-1/3">Owner Name</th>
                                    <th className="py-2.5 px-3 w-1/3">Phone Number Does Not Work</th>
                                    <th className="py-2.5 px-3 w-1/3">Wrong Phone Number</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-200 dark:divide-gray-700/70">
                                  {rowsByOwner.length === 0 ? (
                                    <tr>
                                      <td
                                        colSpan={3}
                                        className="py-3.5 px-3 text-center text-xs text-gray-500 dark:text-gray-400"
                                      >
                                        No phone number statuses decided yet. Use the decision icon next to any owner phone number above.
                                      </td>
                                    </tr>
                                  ) : (
                                    rowsByOwner.map((row) => (
                                      <tr key={`phone-status-owner-${row.ownerNum}`}>
                                        <td className="py-2.5 px-3 align-top">
                                          <div className="font-semibold text-gray-900 dark:text-white">
                                            {row.ownerDisplayName}
                                          </div>
                                          {row.hasCustomName && (
                                            <div className="text-[10px] text-gray-500 dark:text-gray-400">
                                              Owner {row.ownerNum}
                                            </div>
                                          )}
                                        </td>
                                        <td className="py-2.5 px-3 align-top">
                                          {row.doesNotWorkList.length === 0 ? (
                                            <span className="text-gray-400 dark:text-gray-500">—</span>
                                          ) : (
                                            <div className="flex flex-wrap gap-1.5">
                                              {row.doesNotWorkList.map((entry) => {
                                                const meta = parseOwnerPhoneFieldMeta(entry.phoneField);
                                                const displayPhone =
                                                  (formState[entry.phoneField] ?? '').trim() ||
                                                  (entry.phoneNumber ?? '').trim() ||
                                                  'No number entered';
                                                return (
                                                  <span
                                                    key={entry.phoneField}
                                                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-300 font-medium"
                                                  >
                                                    <span>{displayPhone}</span>
                                                    {meta && (
                                                      <span className="text-[10px] text-red-500/80 dark:text-red-400/80">
                                                        (P{meta.phoneSlot})
                                                      </span>
                                                    )}
                                                    <button
                                                      type="button"
                                                      title={`Clear status for ${entry.phoneField}`}
                                                      disabled={markingPhoneField === entry.phoneField}
                                                      onClick={() =>
                                                        handleSetPhoneNumberStatus(
                                                          entry.phoneField,
                                                          row.ownerNum,
                                                          null
                                                        )
                                                      }
                                                      className="ml-0.5 text-red-400 hover:text-red-700 dark:hover:text-red-200 transition-colors disabled:opacity-50"
                                                    >
                                                      <X size={11} />
                                                    </button>
                                                  </span>
                                                );
                                              })}
                                            </div>
                                          )}
                                        </td>
                                        <td className="py-2.5 px-3 align-top">
                                          {row.wrongNumberList.length === 0 ? (
                                            <span className="text-gray-400 dark:text-gray-500">—</span>
                                          ) : (
                                            <div className="flex flex-wrap gap-1.5">
                                              {row.wrongNumberList.map((entry) => {
                                                const meta = parseOwnerPhoneFieldMeta(entry.phoneField);
                                                const displayPhone =
                                                  (formState[entry.phoneField] ?? '').trim() ||
                                                  (entry.phoneNumber ?? '').trim() ||
                                                  'No number entered';
                                                return (
                                                  <span
                                                    key={entry.phoneField}
                                                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-amber-700 dark:text-amber-300 font-medium"
                                                  >
                                                    <span>{displayPhone}</span>
                                                    {meta && (
                                                      <span className="text-[10px] text-amber-600/80 dark:text-amber-400/80">
                                                        (P{meta.phoneSlot})
                                                      </span>
                                                    )}
                                                    <button
                                                      type="button"
                                                      title={`Clear status for ${entry.phoneField}`}
                                                      disabled={markingPhoneField === entry.phoneField}
                                                      onClick={() =>
                                                        handleSetPhoneNumberStatus(
                                                          entry.phoneField,
                                                          row.ownerNum,
                                                          null
                                                        )
                                                      }
                                                      className="ml-0.5 text-amber-500 hover:text-amber-800 dark:hover:text-amber-200 transition-colors disabled:opacity-50"
                                                    >
                                                      <X size={11} />
                                                    </button>
                                                  </span>
                                                );
                                              })}
                                            </div>
                                          )}
                                        </td>
                                      </tr>
                                    ))
                                  )}
                                </tbody>
                              </table>
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                ) : section.id === 'text-message-generator' ? (
                  <div className="bg-gray-50 dark:bg-[#172235]/60 rounded-xl p-4 border border-gray-200 dark:border-gray-700/60 space-y-4">
                    {/* Action Buttons: Edit Text Message Templates, DNC, Text Message 1-3 Sent & Called - Try 1-3 */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setIsTemplateModalOpen(true)}
                          className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center gap-1.5 transition-colors"
                        >
                          <Edit3 size={13} className="text-blue-500 shrink-0" />
                          <span>Edit Text Message Templates</span>
                        </button>

                        <button
                          type="button"
                          disabled={isMarkingDnc || markingTextTry !== null || markingCalledTry !== null || isSaving || isDeleting}
                          onClick={handleToggleDnc}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-lg border flex items-center gap-1.5 disabled:opacity-60 transition-colors text-left ${
                            dncStatus
                              ? 'bg-red-600 border-red-600 text-white hover:bg-red-700 dark:bg-red-600 dark:border-red-600 dark:hover:bg-red-700'
                              : 'bg-white dark:bg-gray-800 border-red-500 dark:border-red-500 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40'
                          }`}
                        >
                          {isMarkingDnc ? (
                            <Loader2 size={13} className="animate-spin shrink-0" />
                          ) : (
                            <Ban
                              size={13}
                              className={`shrink-0 ${dncStatus ? 'text-white' : 'text-red-500 dark:text-red-400'}`}
                            />
                          )}
                          <div className="flex flex-col leading-tight">
                            <span>DNC</span>
                            {dncStatus && dncDateTime && (
                              <span
                                className={`text-[10px] font-normal mt-0.5 ${
                                  dncStatus ? 'text-red-100' : 'text-red-500/80 dark:text-red-400/80'
                                }`}
                              >
                                {formatActionTimestamp(dncDateTime)}
                              </span>
                            )}
                          </div>
                        </button>
                      </div>

                      <div className="inline-grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {([1, 2, 3] as const).map((tryNum) => {
                          const isSent = textSentStates[tryNum - 1];
                          const btnTmsDateTime = tmsDateTimes[tryNum - 1];
                          const isBusy = markingTextTry === tryNum;
                          return (
                            <button
                              key={`text-msg-sent-${tryNum}`}
                              type="button"
                              disabled={isMarkingDnc || markingTextTry !== null || markingCalledTry !== null || isSaving || isDeleting}
                              onClick={() => handleMarkTextMessageSent(tryNum)}
                              className={`px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-gray-800 border hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center gap-1.5 disabled:opacity-60 transition-colors text-left ${
                                isSent
                                  ? 'border-emerald-500 dark:border-emerald-500 text-emerald-600 dark:text-emerald-400'
                                  : 'border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200'
                              }`}
                            >
                              {isBusy ? (
                                <Loader2 size={13} className="animate-spin shrink-0" />
                              ) : (
                                <CheckCircle2
                                  size={13}
                                  className={`shrink-0 ${
                                    isSent
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-gray-400'
                                  }`}
                                />
                              )}
                              <div className="flex flex-col leading-tight">
                                <span>{`Text Message ${tryNum} Sent`}</span>
                                {isSent && btnTmsDateTime && (
                                  <span className="text-[10px] font-normal text-emerald-600/80 dark:text-emerald-400/80 mt-0.5">
                                    {formatActionTimestamp(btnTmsDateTime)}
                                  </span>
                                )}
                              </div>
                            </button>
                          );
                        })}

                        {([1, 2, 3] as const).map((tryNum) => {
                          const isCalled = calledStates[tryNum - 1];
                          const btnCalledDateTime = calledDateTimes[tryNum - 1];
                          const isBusy = markingCalledTry === tryNum;
                          return (
                            <button
                              key={`called-try-${tryNum}`}
                              type="button"
                              disabled={isMarkingDnc || markingCalledTry !== null || markingTextTry !== null || isSaving || isDeleting}
                              onClick={() => handleMarkCalled(tryNum)}
                              className={`px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-gray-800 border hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center gap-1.5 disabled:opacity-60 transition-colors text-left ${
                                isCalled
                                  ? 'border-emerald-500 dark:border-emerald-500 text-emerald-600 dark:text-emerald-400'
                                  : 'border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200'
                              }`}
                            >
                              {isBusy ? (
                                <Loader2 size={13} className="animate-spin shrink-0" />
                              ) : (
                                <CheckCircle2
                                  size={13}
                                  className={`shrink-0 ${
                                    isCalled
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-gray-400'
                                  }`}
                                />
                              )}
                              <div className="flex flex-col leading-tight">
                                <span>{`Called - Try ${tryNum}`}</span>
                                {isCalled && btnCalledDateTime && (
                                  <span className="text-[10px] font-normal text-emerald-600/80 dark:text-emerald-400/80 mt-0.5">
                                    {formatActionTimestamp(btnCalledDateTime)}
                                  </span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {textGeneratorError && (
                      <div className="flex items-center gap-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-lg px-3 py-2">
                        <AlertCircle size={14} className="shrink-0" />
                        <span>{textGeneratorError}</span>
                      </div>
                    )}

                    {/* Top Row: Owner 1 - Owner 4 */}
                    <div className="space-y-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 block">
                        Select Owner
                      </span>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {([1, 2, 3, 4] as const).map((ownerNum) => {
                          const ownerName = [
                            formState[`Owner ${ownerNum} First Name`],
                            formState[`Owner ${ownerNum} Last Name`],
                          ]
                            .filter(Boolean)
                            .join(' ')
                            .trim();
                          const isSelected = selectedOwner === ownerNum;

                          return (
                            <button
                              key={`tmg-owner-${ownerNum}`}
                              type="button"
                              onClick={() => handleSelectOwnerForText(ownerNum)}
                              className={`px-3 py-2 rounded-lg border text-left transition-all ${
                                isSelected
                                  ? 'bg-blue-600 border-blue-600 text-white shadow-sm'
                                  : 'bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-800 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700'
                              }`}
                            >
                              <div className="text-xs font-bold">Owner {ownerNum}</div>
                              <div
                                className={`text-[11px] truncate ${
                                  isSelected
                                    ? 'text-blue-100'
                                    : 'text-gray-500 dark:text-gray-400'
                                }`}
                              >
                                {ownerName || 'No name'}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Selected Owner Phone Numbers 1 - 4 */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                      {([1, 2, 3, 4] as const).map((phoneNum) => {
                        const phoneKey = `Owner ${selectedOwner} Phone Number ${phoneNum}`;
                        const rawPropVal = (property as Record<string, any>)[phoneKey];
                        const phoneVal =
                          phoneNum <= 3
                            ? (formState[phoneKey] ?? '').trim()
                            : String(formState[phoneKey] ?? rawPropVal ?? '').trim();
                        const copyKey = `phone-${phoneNum}` as
                          | 'phone-1'
                          | 'phone-2'
                          | 'phone-3'
                          | 'phone-4';

                        return (
                          <div key={`tmg-phone-${phoneNum}`}>
                            <label className="text-[11px] font-medium text-gray-600 dark:text-gray-400 block mb-1">
                              Phone Number {phoneNum}
                            </label>
                            <div className="relative">
                              <input
                                type="text"
                                readOnly
                                value={phoneVal}
                                placeholder="No phone"
                                onClick={(e) => {
                                  if (phoneVal) {
                                    (e.target as HTMLInputElement).select();
                                  }
                                }}
                                className="w-full rounded-lg p-2 pr-8 text-xs font-medium border outline-none bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white placeholder-gray-400"
                              />
                              {phoneVal && (
                                <button
                                  type="button"
                                  onClick={() => handleCopyAddress(copyKey, phoneVal)}
                                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-gray-400 hover:text-gray-700 dark:hover:text-white transition-colors"
                                  title={`Copy Owner ${selectedOwner} Phone Number ${phoneNum}`}
                                >
                                  {copiedField === copyKey ? (
                                    <Check size={13} className="text-emerald-500" />
                                  ) : (
                                    <Copy size={13} />
                                  )}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Second Row: Text Template 1 - Text Template 4 */}
                    <div className="space-y-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 block">
                        Select Template
                      </span>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {TEMPLATE_KEYS.map((tplKey) => {
                          const isSelected = selectedTemplate === tplKey;
                          return (
                            <button
                              key={`tmg-tpl-${tplKey}`}
                              type="button"
                              onClick={() => handleSelectTemplateForText(tplKey)}
                              className={`px-3 py-2 rounded-lg border text-xs font-bold transition-all text-center ${
                                isSelected
                                  ? 'bg-blue-600 border-blue-600 text-white shadow-sm'
                                  : 'bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-800 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700'
                              }`}
                            >
                              {tplKey}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Auto-Generated Seller Text Message Box */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-xs text-gray-600 dark:text-gray-400 font-medium">
                          Auto-Generated Seller Text Message
                        </label>
                        {textMessageText && (
                          <button
                            type="button"
                            onClick={() => handleCopyAddress('textMessage', textMessageText)}
                            className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 flex items-center gap-1 transition-colors"
                            title="Copy Text Message"
                          >
                            {copiedField === 'textMessage' ? (
                              <>
                                <Check size={12} className="text-emerald-500" />
                                <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy size={12} />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                      <textarea
                        rows={4}
                        value={textMessageText}
                        onChange={(e) => {
                          setTextMessageText(e.target.value);
                          if (saveSuccess) setSaveSuccess(false);
                        }}
                        placeholder="Select an owner and template above to generate a seller text message..."
                        className="w-full bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg p-2.5 text-sm text-gray-900 dark:text-white focus:border-blue-500 outline-none resize-y"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="bg-gray-50 dark:bg-[#172235]/60 rounded-xl p-4 border border-gray-200 dark:border-gray-700/60 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {section.showFullAddress && (
                      <div className="sm:col-span-2 lg:col-span-3">
                        <label className="text-xs text-gray-600 dark:text-gray-400 font-medium block mb-1">
                          Full Address
                        </label>
                        <div className="relative">
                          <input
                            type="text"
                            readOnly
                            value={fullPropertyAddress}
                            placeholder="Automatically combined from Address, City, State, and Zip"
                            className="w-full rounded-lg p-2 pr-9 text-sm border outline-none bg-gray-100/80 dark:bg-gray-900/70 border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white font-medium"
                          />
                          {fullPropertyAddress && (
                            <button
                              type="button"
                              onClick={() => handleCopyAddress('property', fullPropertyAddress)}
                              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-gray-400 hover:text-gray-700 dark:hover:text-white transition-colors"
                              title="Copy Full Address"
                            >
                              {copiedField === 'property' ? (
                                <Check size={14} className="text-emerald-500" />
                              ) : (
                                <Copy size={14} />
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                    {section.showFullMailingAddress && (
                      <div className="sm:col-span-2 lg:col-span-3">
                        <label className="text-xs text-gray-600 dark:text-gray-400 font-medium block mb-1">
                          Full Owner Mailing Address
                        </label>
                        <div className="relative">
                          <input
                            type="text"
                            readOnly
                            value={fullOwnerMailingAddress}
                            placeholder="Automatically combined from Owner Mailing Address, City, State, and Zip"
                            className="w-full rounded-lg p-2 pr-9 text-sm border outline-none bg-gray-100/80 dark:bg-gray-900/70 border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white font-medium"
                          />
                          {fullOwnerMailingAddress && (
                            <button
                              type="button"
                              onClick={() => handleCopyAddress('mailing', fullOwnerMailingAddress)}
                              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-gray-400 hover:text-gray-700 dark:hover:text-white transition-colors"
                              title="Copy Full Owner Mailing Address"
                            >
                              {copiedField === 'mailing' ? (
                                <Check size={14} className="text-emerald-500" />
                              ) : (
                                <Copy size={14} />
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                    {section.fields.map((field) => {
                      const spanClass =
                        field.colSpan === 3
                          ? 'sm:col-span-2 lg:col-span-3'
                          : field.colSpan === 2
                            ? 'sm:col-span-2'
                            : '';

                      const isEstimatedOffer = field.key === 'My Estimated Offer';

                      return (
                        <div key={field.key} className={spanClass}>
                          <label
                            className={`text-xs block mb-1 ${
                              isEstimatedOffer
                                ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                : 'text-gray-600 dark:text-gray-400 font-medium'
                            }`}
                          >
                            {field.label}
                          </label>
                          {field.type === 'textarea' ? (
                            <textarea
                              rows={field.key === 'Notes' ? 5 : 2}
                              placeholder={field.key === 'Notes' ? 'Add notes about this property...' : undefined}
                              value={formState[field.key] ?? ''}
                              onChange={(e) => handleFieldChange(field.key, e.target.value)}
                              className="w-full bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg p-2 text-sm text-gray-900 dark:text-white focus:border-blue-500 outline-none resize-y"
                            />
                          ) : field.type === 'currency' ? (
                            <div className="relative">
                              <span
                                className={`absolute left-2.5 top-2 text-sm ${
                                  isEstimatedOffer
                                    ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                    : 'text-gray-400'
                                }`}
                              >
                                $
                              </span>
                              <input
                                type="text"
                                inputMode="decimal"
                                value={formState[field.key] ?? ''}
                                onChange={(e) => handleFieldChange(field.key, formatDollarInput(e.target.value))}
                                className={`w-full rounded-lg p-2 pl-6 text-sm border outline-none transition-colors bg-white dark:bg-gray-800 ${
                                  isEstimatedOffer
                                    ? 'border-emerald-500 dark:border-emerald-500 text-emerald-600 dark:text-emerald-400 focus:border-emerald-400 font-semibold'
                                    : 'border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white focus:border-blue-500'
                                }`}
                              />
                            </div>
                          ) : field.type === 'date' ? (
                            <input
                              type="date"
                              value={formState[field.key] ?? ''}
                              onChange={(e) => handleFieldChange(field.key, e.target.value)}
                              className="w-full rounded-lg p-2 text-sm border outline-none transition-colors bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white focus:border-blue-500"
                            />
                          ) : (
                            <input
                              type="text"
                              inputMode={field.type === 'numeric' ? 'decimal' : 'text'}
                              disabled={field.type === 'readonly'}
                              value={formState[field.key] ?? ''}
                              onChange={(e) => handleFieldChange(field.key, e.target.value)}
                              className={`w-full rounded-lg p-2 text-sm border outline-none transition-colors ${
                                field.type === 'readonly'
                                  ? 'bg-gray-100 dark:bg-gray-900/80 border-gray-200 dark:border-gray-800 text-gray-500 dark:text-gray-400 cursor-not-allowed'
                                  : 'bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white focus:border-blue-500'
                              }`}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))
          )}
        </form>

        {/* Footer */}
        <div className="px-5 py-3 bg-gray-50 dark:bg-[#172235] border-t border-gray-200 dark:border-gray-700 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            {(isTrashed || isNotInterested || isOwnerInterested || isOwnerNotInterested) && onRestore && (
              <button
                type="button"
                disabled={isSaving || isDeleting || isRestoring}
                onClick={handleRestoreClick}
                className="px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 flex items-center gap-1.5 disabled:opacity-50 transition-colors"
              >
                {isRestoring ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />}
                <span>Restore</span>
              </button>
            )}
            {(onDelete || onMoveToNotInterested || onMoveToOwnerInterested || onMoveToOwnerNotInterested) && (
              confirmDelete ? (
                <div className="flex items-center gap-2 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-lg px-2.5 py-1">
                  <span className="text-xs font-semibold text-red-700 dark:text-red-300">
                    Delete permanently?
                  </span>
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={handleConfirmDelete}
                    className="px-2.5 py-1 text-xs font-bold rounded bg-red-600 hover:bg-red-500 text-white flex items-center gap-1 disabled:opacity-60 transition-colors"
                  >
                    {isDeleting && <Loader2 size={12} className="animate-spin" />}
                    <span>Yes, Delete</span>
                  </button>
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={() => setConfirmDelete(false)}
                    className="px-2 py-1 text-xs font-medium rounded text-gray-600 dark:text-gray-300 hover:bg-gray-200/70 dark:hover:bg-gray-700 transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="relative">
                  <button
                    type="button"
                    disabled={isSaving || isDeleting || isRestoring}
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsMoveMenuOpen((prev) => !prev);
                    }}
                    className="px-3 py-1.5 text-xs font-bold rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/70 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/40 flex items-center gap-1.5 disabled:opacity-50 transition-colors"
                  >
                    {isDeleting ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                    <span>Delete</span>
                    <ChevronDown size={13} />
                  </button>
                  {isMoveMenuOpen && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute left-0 bottom-full mb-1.5 w-48 rounded-lg bg-white dark:bg-[#1e293b] border border-gray-200 dark:border-gray-700 shadow-xl py-1 z-30"
                    >
                      {onDelete && (
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={async () => {
                            setIsMoveMenuOpen(false);
                            if (isTrashed) {
                              setConfirmDelete(true);
                              return;
                            }
                            await handleConfirmDelete();
                          }}
                          className="w-full px-3 py-2 text-left text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30 flex items-center gap-2 transition-colors disabled:opacity-50"
                        >
                          <Trash2 size={13} />
                          <span>Trash</span>
                        </button>
                      )}
                      {onMoveToNotInterested && (
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={async () => {
                            setIsMoveMenuOpen(false);
                            await handleMoveToNotInterestedClick();
                          }}
                          className="w-full px-3 py-2 text-left text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700/70 flex items-center gap-2 transition-colors disabled:opacity-50"
                        >
                          <ThumbsDown size={13} />
                          <span>I&apos;m Not Interested</span>
                        </button>
                      )}
                      {onMoveToOwnerInterested && (
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={async () => {
                            setIsMoveMenuOpen(false);
                            await handleMoveToOwnerInterestedClick();
                          }}
                          className="w-full px-3 py-2 text-left text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-900/30 flex items-center gap-2 transition-colors disabled:opacity-50"
                        >
                          <UserCheck size={13} />
                          <span>Owner Interested</span>
                        </button>
                      )}
                      {onMoveToOwnerNotInterested && (
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={async () => {
                            setIsMoveMenuOpen(false);
                            await handleMoveToOwnerNotInterestedClick();
                          }}
                          className="w-full px-3 py-2 text-left text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700/70 flex items-center gap-2 transition-colors disabled:opacity-50"
                        >
                          <UserX size={13} />
                          <span>Owner Not Interested</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )
            )}
            <span className="text-xs text-gray-500 dark:text-gray-400 hidden sm:inline">
              Table: <span className="font-mono">OffMarketProperties</span>
              {!isNewProperty ? ` • ID #${property.id}` : ' • New Record'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isDeleting}
              onClick={onClose}
              className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors disabled:opacity-50"
            >
              Close
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={isSaving || isDeleting}
              className="px-4 py-1.5 text-xs font-bold rounded-lg bg-blue-600 hover:bg-blue-500 text-white shadow-sm flex items-center gap-1.5 disabled:opacity-60 transition-colors"
            >
              {isSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              <span>{isSaving ? 'Saving...' : isNewProperty ? 'Save' : 'Save Changes'}</span>
            </button>
          </div>
        </div>
      </div>

      {isTemplateModalOpen && (
        <TextMessageTemplateModal
          templates={templatesConfig}
          initialTemplateKey={selectedTemplate}
          previewContext={buildTemplateContext(selectedOwner, formState)}
          onSave={handleSaveTemplates}
          onClose={() => setIsTemplateModalOpen(false)}
        />
      )}
    </div>
  );
};
