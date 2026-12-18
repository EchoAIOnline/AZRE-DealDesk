import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import { APIProvider, Map, AdvancedMarker, Pin, InfoWindow, useMap, useMapsLibrary, ControlPosition, MapControl, useAdvancedMarkerRef } from '@vis.gl/react-google-maps';
import { GOOGLE_MAPS_API_KEY } from '../../constants';
import { PageNavBar } from '../Shared/PageNavBar';
import { Deal, OffMarketProperty, QuickNoteOption } from '../../types';
import { supabase } from '../../services/api';
import { activityLogService } from '../../services/activityLogService';
import { useAppStore } from '../../store/useAppStore';
import { formatCurrency } from '../../services/utils';
import { OffMarketPropertyModal, normalizeTextMessageTrackerLogs, normalizePhoneCallTrackerLogs, isPhoneStatusCallTrackerEntry } from './OffMarketPropertyModal';
import { ImportOffMarketPropertiesModal } from './ImportOffMarketPropertiesModal';
import {
    OffMarketPropertiesListModal,
    normalizeOffMarketLists,
} from './OffMarketPropertiesListModal';
import {
    DEFAULT_TEXT_MESSAGE_TEMPLATES,
    TextMessageTemplatesConfig,
    parseTemplatesFromGeneratorRow,
    loadLocalTextTemplates,
    saveLocalTextTemplates,
} from './TextMessageTemplateModal';
import {
    extractSharedQuickNoteOptions,
    getRawQuickNoteOptionsFromProperty,
    loadLocalQuickNoteOptions,
    resolveQuickNoteColumn,
    saveLocalQuickNoteOptions,
} from './QuickNotesModal';
import {
    Layout,
    Locate,
    Loader2,
    Navigation,
    AlertCircle,
    Search,
    MapPin,
    ChevronRight,
    ChevronLeft,
    RefreshCw,
    Home,
    BedDouble,
    Bath,
    Ruler,
    User,
    X,
    List,
    Trash2,
    Star,
    ListChecks,
    ListPlus,
    Phone,
    RotateCcw,
    ThumbsDown,
    UserCheck,
    UserX,
    Calendar,
    MessageSquare,
    PhoneCall,
} from 'lucide-react';

type MapPropertyListTarget =
    | 'property-pool'
    | 'interested'
    | 'not-interested'
    | 'owner-interested'
    | 'owner-not-interested'
    | 'trash';

interface MapAddressDetails {
    formattedAddress: string;
    streetAddress?: string;
    city?: string;
    state?: string;
    zip?: string;
    county?: string;
}

const normalizeAddressPart = (val?: string | number | null): string =>
    String(val ?? '')
        .trim()
        .toLowerCase()
        .replace(/[.,]/g, '')
        .replace(/\s+/g, ' ');

const parseFormattedAddressFallback = (formattedAddress: string): MapAddressDetails => {
    const cleaned = formattedAddress.trim();
    const parts = cleaned
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);

    if (
        parts.length > 1 &&
        ['usa', 'us', 'united states', 'united states of america'].includes(
            parts[parts.length - 1].toLowerCase()
        )
    ) {
        parts.pop();
    }

    let streetAddress = cleaned;
    let city = '';
    let state = '';
    let zip = '';

    if (parts.length >= 3) {
        const stateZipPart = parts[parts.length - 1];
        const cityPart = parts[parts.length - 2];
        streetAddress = parts.slice(0, parts.length - 2).join(', ');
        city = cityPart;

        const match = stateZipPart.match(/^([A-Za-z]{2})(?:\s+(\d{5}(?:-\d{4})?))?$/);
        if (match) {
            state = match[1].toUpperCase();
            zip = match[2] || '';
        } else {
            const zipOnly = stateZipPart.match(/\b(\d{5}(?:-\d{4})?)\b/);
            if (zipOnly) zip = zipOnly[1];
            const stateOnly = stateZipPart.replace(/\b\d{5}(?:-\d{4})?\b/, '').trim();
            if (stateOnly) state = stateOnly;
        }
    } else if (parts.length === 2) {
        streetAddress = parts[0];
        const second = parts[1];
        const match = second.match(/^([A-Za-z]{2})(?:\s+(\d{5}(?:-\d{4})?))?$/);
        if (match) {
            state = match[1].toUpperCase();
            zip = match[2] || '';
        } else {
            city = second;
        }
    }

    return {
        formattedAddress: cleaned,
        streetAddress: streetAddress || cleaned,
        city: city || undefined,
        state: state || undefined,
        zip: zip || undefined,
    };
};

const extractAddressDetailsFromGeocoderResult = (
    result: any,
    fallbackAddress?: string
): MapAddressDetails => {
    const formattedAddress = result?.formatted_address || fallbackAddress || '';
    const parsedFallback = parseFormattedAddressFallback(formattedAddress);
    const components = Array.isArray(result?.address_components) ? result.address_components : [];
    if (components.length === 0) {
        return parsedFallback;
    }

    const getComponent = (type: string, useShort = false): string => {
        const found = components.find((c: any) => Array.isArray(c.types) && c.types.includes(type));
        if (!found) return '';
        return (useShort ? found.short_name : found.long_name) || '';
    };

    const streetNumber = getComponent('street_number');
    const route = getComponent('route');
    const subpremise = getComponent('subpremise');
    const premise = getComponent('premise');
    const assembledStreet = [streetNumber, route].filter(Boolean).join(' ').trim();
    const fullStreet = assembledStreet
        ? subpremise
            ? `${assembledStreet} #${subpremise}`
            : assembledStreet
        : premise || parsedFallback.streetAddress || formattedAddress;

    const city =
        getComponent('locality') ||
        getComponent('sublocality_level_1') ||
        getComponent('sublocality') ||
        getComponent('postal_town') ||
        parsedFallback.city ||
        '';
    const state =
        getComponent('administrative_area_level_1', true) || parsedFallback.state || '';
    const zip = getComponent('postal_code') || parsedFallback.zip || '';
    const countyRaw = getComponent('administrative_area_level_2');
    const county = countyRaw ? countyRaw.replace(/\s+County$/i, '').trim() : '';

    return {
        formattedAddress: formattedAddress || fullStreet,
        streetAddress: fullStreet || formattedAddress,
        city: city || undefined,
        state: state || undefined,
        zip: zip || undefined,
        county: county || undefined,
    };
};

interface DFDScouterMapProps {
    handleAddDeal: (overrides?: Partial<Deal>) => Promise<void> | void;
    globalSearchQuery?: string;
}

export const DFDScouterMap: React.FC<DFDScouterMapProps> = ({ handleAddDeal }) => {
    const currentUser = useAppStore((s) => s.currentUser);
    const [search, setSearch] = useState('');
    const [triggerSearch, setTriggerSearch] = useState<string | null>(null);
    const [locateRequest, setLocateRequest] = useState<{ address: string; id: number } | null>(null);

    const [offMarketProperties, setOffMarketProperties] = useState<OffMarketProperty[]>([]);
    const [isLoadingProperties, setIsLoadingProperties] = useState(true);
    const [propertiesError, setPropertiesError] = useState<string | null>(null);
    const [isListOpen, setIsListOpen] = useState(true);
    const [propertyTab, setPropertyTab] = useState<'Property Pool' | 'Interested' | 'Not Interested' | 'Owner Interested' | 'Owner Not Interested' | 'Trash'>('Property Pool');
    const [listSearch, setListSearch] = useState('');
    const [sortBy, setSortBy] = useState<
        | 'default'
        | 'highest_equity'
        | 'lowest_equity'
        | 'highest_equity_percent'
        | 'lowest_equity_percent'
        | 'oldest_year_built'
        | 'youngest_year_built'
        | 'address_asc'
        | 'address_desc'
        | 'phone_included_first'
        | 'phone_included_last'
        | 'sms_sent_first'
        | 'sms_sent_last'
        | 'phone_and_sms_first'
        | 'called_first'
        | 'called_last'
        | 'phone_sms_and_called_first'
        | 'phone_sms_and_called_last'
        | 'land_first'
        | 'land_last'
    >('default');
    const [selectedProperty, setSelectedProperty] = useState<OffMarketProperty | null>(null);
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);
    const [openMoveMenuId, setOpenMoveMenuId] = useState<number | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
    const [deletingId, setDeletingId] = useState<number | null>(null);
    const [restoringId, setRestoringId] = useState<number | null>(null);
    const [togglingInterestedId, setTogglingInterestedId] = useState<number | null>(null);
    const [isListsModalOpen, setIsListsModalOpen] = useState(false);
    const [listTargetProperty, setListTargetProperty] = useState<OffMarketProperty | null>(null);
    const [customLists, setCustomLists] = useState<string[]>(() => {
        try {
            const raw = localStorage.getItem('azre_off_market_custom_lists');
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string' && x.trim()) : [];
        } catch {
            return [];
        }
    });

    const [textTemplatesRowId, setTextTemplatesRowId] = useState<number | null>(null);
    const [textTemplates, setTextTemplates] = useState<TextMessageTemplatesConfig>(
        () => loadLocalTextTemplates() || DEFAULT_TEXT_MESSAGE_TEMPLATES
    );
    const [quickNoteOptions, setQuickNoteOptions] = useState<QuickNoteOption[]>(
        () => loadLocalQuickNoteOptions() || []
    );

    const listScrollContainerRef = useRef<HTMLDivElement | null>(null);
    const lastUserScrollTopRef = useRef<number>(0);
    const modalSessionScrollTopRef = useRef<number | null>(null);
    const isRestoringScrollRef = useRef<boolean>(false);
    const selectedPropertyRef = useRef<OffMarketProperty | null>(selectedProperty);
    selectedPropertyRef.current = selectedProperty;
    const prevFilterKeyRef = useRef<string>(`${propertyTab}::${sortBy}::${listSearch}`);

    const openPropertyRecord = useCallback((prop: OffMarketProperty) => {
        if (modalSessionScrollTopRef.current === null && listScrollContainerRef.current) {
            const currentTop = listScrollContainerRef.current.scrollTop;
            modalSessionScrollTopRef.current = currentTop;
            lastUserScrollTopRef.current = currentTop;
        }
        setSelectedProperty(prop);
    }, []);

    const handleListScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
        if (isRestoringScrollRef.current || selectedPropertyRef.current !== null || modalSessionScrollTopRef.current !== null) {
            return;
        }
        lastUserScrollTopRef.current = e.currentTarget.scrollTop;
    }, []);

    const fetchOffMarketProperties = useCallback(async () => {
        setIsLoadingProperties(true);
        setPropertiesError(null);
        try {
            const PAGE_SIZE = 1000;
            const allRows: OffMarketProperty[] = [];
            const seenIds = new Set<number>();
            let from = 0;
            let totalCount: number | null = null;

            while (true) {
                const { data, error, count } = await supabase
                    .from('OffMarketProperties')
                    .select('*', from === 0 ? { count: 'exact' as const } : undefined)
                    .order('created_at', { ascending: false, nullsFirst: false })
                    .order('id', { ascending: false })
                    .range(from, from + PAGE_SIZE - 1);

                if (error) {
                    throw error;
                }

                if (from === 0 && typeof count === 'number') {
                    totalCount = count;
                }

                const pageRows = (data as OffMarketProperty[]) || [];
                for (const row of pageRows) {
                    if (!seenIds.has(row.id)) {
                        seenIds.add(row.id);
                        allRows.push(row);
                    }
                }

                if (pageRows.length === 0) {
                    break;
                }
                from += pageRows.length;
                if (totalCount !== null && from >= totalCount) {
                    break;
                }
                if (totalCount === null && pageRows.length < PAGE_SIZE) {
                    break;
                }
            }

            setOffMarketProperties(allRows);
            const hasQuickNoteColumnInDb = allRows.some(
                (p) =>
                    Object.prototype.hasOwnProperty.call(p, 'Quick Note Options') ||
                    Object.prototype.hasOwnProperty.call(p, 'Quick Notes Options')
            );
            const sharedQuickNotes = extractSharedQuickNoteOptions(allRows);
            if (sharedQuickNotes !== null) {
                setQuickNoteOptions(sharedQuickNotes);
                saveLocalQuickNoteOptions(sharedQuickNotes);
            } else if (hasQuickNoteColumnInDb) {
                setQuickNoteOptions([]);
                saveLocalQuickNoteOptions([]);
            }
        } catch (err: any) {
            console.error('Failed to fetch OffMarketProperties:', err);
            setPropertiesError(err?.message || 'Unable to load Off-Market Properties.');
        } finally {
            setIsLoadingProperties(false);
        }
    }, []);

    const fetchTextMessageTemplates = useCallback(async () => {
        try {
            const { data, error } = await supabase
                .from('OffMarketOfferTextMessageGenerator')
                .select('*')
                .order('id', { ascending: true })
                .limit(1);

            if (error) {
                console.warn('Failed to fetch OffMarketOfferTextMessageGenerator:', error);
                return;
            }

            if (data && data.length > 0) {
                const row = data[0] as Record<string, any>;
                if (typeof row.id === 'number') {
                    setTextTemplatesRowId(row.id);
                }
                const parsed = parseTemplatesFromGeneratorRow(row);
                if (parsed) {
                    setTextTemplates(parsed);
                    saveLocalTextTemplates(parsed);
                }
            }
        } catch (err) {
            console.warn('Error loading OffMarketOfferTextMessageGenerator:', err);
        }
    }, []);

    useEffect(() => {
        fetchOffMarketProperties();
        fetchTextMessageTemplates();
    }, [fetchOffMarketProperties, fetchTextMessageTemplates]);

    useEffect(() => {
        if (openMoveMenuId === null) return;
        const handleWindowClick = () => setOpenMoveMenuId(null);
        window.addEventListener('click', handleWindowClick);
        return () => window.removeEventListener('click', handleWindowClick);
    }, [openMoveMenuId]);

    const isFlagTrue = useCallback((val: unknown): boolean => {
        return (
            val === true ||
            val === 1 ||
            (typeof val === 'string' && ['true', 'yes', '1'].includes(val.trim().toLowerCase()))
        );
    }, []);

    const isTrashedProperty = useCallback((p: OffMarketProperty) => {
        return isFlagTrue(p['Trash']);
    }, [isFlagTrue]);

    const isNotInterestedProperty = useCallback((p: OffMarketProperty) => {
        return isFlagTrue(p["I'm Not Interested"]) && !isFlagTrue(p['Trash']);
    }, [isFlagTrue]);

    const isOwnerInterestedProperty = useCallback((p: OffMarketProperty) => {
        return (
            isFlagTrue(p['Owner Interested']) &&
            !isFlagTrue(p['Trash']) &&
            !isFlagTrue(p["I'm Not Interested"])
        );
    }, [isFlagTrue]);

    const isOwnerNotInterestedProperty = useCallback((p: OffMarketProperty) => {
        return (
            isFlagTrue(p['Owner Not Interested']) &&
            !isFlagTrue(p['Trash']) &&
            !isFlagTrue(p["I'm Not Interested"]) &&
            !isFlagTrue(p['Owner Interested'])
        );
    }, [isFlagTrue]);

    const isInterestedProperty = useCallback((p: OffMarketProperty) => {
        return (
            isFlagTrue(p['Interested']) &&
            !isFlagTrue(p['Trash']) &&
            !isFlagTrue(p["I'm Not Interested"]) &&
            !isFlagTrue(p['Owner Interested']) &&
            !isFlagTrue(p['Owner Not Interested'])
        );
    }, [isFlagTrue]);

    const searchFilteredProperties = useMemo(() => {
        const q = listSearch.trim().toLowerCase();
        if (!q) return offMarketProperties;
        const queryDigits = q.replace(/\D/g, '');
        const normalizedQueryDigits =
            queryDigits.length === 11 && queryDigits.startsWith('1')
                ? queryDigits.slice(1)
                : queryDigits;
        const shouldMatchPhoneDigits = normalizedQueryDigits.length >= 3 && !/[a-z]/i.test(q);

        return offMarketProperties.filter((p) => {
            const ownerPhones = [
                p['Owner 1 Phone Number 1'],
                p['Owner 1 Phone Number 2'],
                p['Owner 1 Phone Number 3'],
                p['Owner 2 Phone Number 1'],
                p['Owner 2 Phone Number 2'],
                p['Owner 2 Phone Number 3'],
                p['Owner 3 Phone Number 1'],
                p['Owner 3 Phone Number 2'],
                p['Owner 3 Phone Number 3'],
                p['Owner 4 Phone Number 1'],
                p['Owner 4 Phone Number 2'],
                p['Owner 4 Phone Number 3'],
            ];

            if (shouldMatchPhoneDigits) {
                const phoneDigitMatch = ownerPhones.some((phone) => {
                    if (phone === null || phone === undefined || phone === '') return false;
                    const digits = String(phone).replace(/\D/g, '');
                    if (!digits) return false;
                    const normalizedDigits =
                        digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
                    return (
                        digits.includes(queryDigits) ||
                        normalizedDigits.includes(normalizedQueryDigits)
                    );
                });
                if (phoneDigitMatch) return true;
            }

            const haystack = [
                p['Address'],
                p['City'],
                p['State'],
                p['Zip'],
                p['County'],
                p['Subdivision'],
                p['Status'],
                p['Property Type'],
                p['Owner 1 First Name'],
                p['Owner 1 Last Name'],
                p['Owner 2 First Name'],
                p['Owner 2 Last Name'],
                ...ownerPhones,
            ]
                .filter((v) => v !== null && v !== undefined && v !== '')
                .join(' ')
                .toLowerCase();
            return haystack.includes(q);
        });
    }, [offMarketProperties, listSearch]);

    const activeSearchFilteredProperties = useMemo(
        () => searchFilteredProperties.filter((p) => !isTrashedProperty(p)),
        [searchFilteredProperties, isTrashedProperty]
    );

    const propertyPoolProperties = useMemo(
        () =>
            activeSearchFilteredProperties.filter(
                (p) =>
                    !isInterestedProperty(p) &&
                    !isNotInterestedProperty(p) &&
                    !isOwnerInterestedProperty(p) &&
                    !isOwnerNotInterestedProperty(p)
            ),
        [
            activeSearchFilteredProperties,
            isInterestedProperty,
            isNotInterestedProperty,
            isOwnerInterestedProperty,
            isOwnerNotInterestedProperty,
        ]
    );

    const interestedPropertiesCount = useMemo(
        () => activeSearchFilteredProperties.filter(isInterestedProperty).length,
        [activeSearchFilteredProperties, isInterestedProperty]
    );

    const notInterestedPropertiesCount = useMemo(
        () => activeSearchFilteredProperties.filter(isNotInterestedProperty).length,
        [activeSearchFilteredProperties, isNotInterestedProperty]
    );

    const ownerInterestedPropertiesCount = useMemo(
        () => activeSearchFilteredProperties.filter(isOwnerInterestedProperty).length,
        [activeSearchFilteredProperties, isOwnerInterestedProperty]
    );

    const ownerNotInterestedPropertiesCount = useMemo(
        () => activeSearchFilteredProperties.filter(isOwnerNotInterestedProperty).length,
        [activeSearchFilteredProperties, isOwnerNotInterestedProperty]
    );

    const trashedPropertiesCount = useMemo(
        () => searchFilteredProperties.filter(isTrashedProperty).length,
        [searchFilteredProperties, isTrashedProperty]
    );

    const filteredProperties = useMemo(() => {
        const base =
            propertyTab === 'Trash'
                ? searchFilteredProperties.filter(isTrashedProperty)
                : propertyTab === 'Not Interested'
                    ? activeSearchFilteredProperties.filter(isNotInterestedProperty)
                    : propertyTab === 'Owner Interested'
                        ? activeSearchFilteredProperties.filter(isOwnerInterestedProperty)
                        : propertyTab === 'Owner Not Interested'
                            ? activeSearchFilteredProperties.filter(isOwnerNotInterestedProperty)
                            : propertyTab === 'Interested'
                                ? activeSearchFilteredProperties.filter(isInterestedProperty)
                                : propertyPoolProperties;

        if (sortBy === 'default') {
            return base;
        }

        const parseNum = (val: unknown): number | null => {
            if (val === null || val === undefined || val === '') return null;
            if (typeof val === 'number') return Number.isFinite(val) ? val : null;
            const cleaned = String(val).replace(/[$,%\s,]/g, '').trim();
            if (!cleaned) return null;
            const num = Number(cleaned);
            return Number.isFinite(num) ? num : null;
        };

        return [...base].sort((a, b) => {
            if (sortBy === 'highest_equity' || sortBy === 'lowest_equity') {
                const aEq = parseNum(a['Estimated Equity']);
                const bEq = parseNum(b['Estimated Equity']);
                if (aEq === null && bEq === null) return 0;
                if (aEq === null) return 1;
                if (bEq === null) return -1;
                return sortBy === 'highest_equity' ? bEq - aEq : aEq - bEq;
            }

            if (sortBy === 'highest_equity_percent' || sortBy === 'lowest_equity_percent') {
                const aPct = parseNum(a['Estimated Equity Percent']);
                const bPct = parseNum(b['Estimated Equity Percent']);
                if (aPct === null && bPct === null) return 0;
                if (aPct === null) return 1;
                if (bPct === null) return -1;
                return sortBy === 'highest_equity_percent' ? bPct - aPct : aPct - bPct;
            }

            if (sortBy === 'oldest_year_built' || sortBy === 'youngest_year_built') {
                const aRaw = parseNum(a['Year Built']);
                const bRaw = parseNum(b['Year Built']);
                const aYear = aRaw !== null && aRaw > 0 ? aRaw : null;
                const bYear = bRaw !== null && bRaw > 0 ? bRaw : null;
                if (aYear === null && bYear === null) return 0;
                if (aYear === null) return 1;
                if (bYear === null) return -1;
                return sortBy === 'oldest_year_built' ? aYear - bYear : bYear - aYear;
            }

            if (sortBy === 'address_asc' || sortBy === 'address_desc') {
                const aAddr = String(a['Address'] ?? '').trim();
                const bAddr = String(b['Address'] ?? '').trim();
                if (!aAddr && !bAddr) return 0;
                if (!aAddr) return 1;
                if (!bAddr) return -1;
                const cmp = aAddr.localeCompare(bAddr, undefined, {
                    numeric: true,
                    sensitivity: 'base',
                });
                return sortBy === 'address_asc' ? cmp : -cmp;
            }

            const hasPhone = (p: OffMarketProperty) =>
                [
                    p['Owner 1 Phone Number 1'],
                    p['Owner 1 Phone Number 2'],
                    p['Owner 1 Phone Number 3'],
                    p['Owner 2 Phone Number 1'],
                    p['Owner 2 Phone Number 2'],
                    p['Owner 2 Phone Number 3'],
                    p['Owner 3 Phone Number 1'],
                    p['Owner 3 Phone Number 2'],
                    p['Owner 3 Phone Number 3'],
                    p['Owner 4 Phone Number 1'],
                    p['Owner 4 Phone Number 2'],
                    p['Owner 4 Phone Number 3'],
                ].some((phone) => phone !== null && phone !== undefined && String(phone).trim() !== '');

            if (sortBy === 'phone_included_first' || sortBy === 'phone_included_last') {
                const aHas = hasPhone(a);
                const bHas = hasPhone(b);
                if (aHas === bHas) return 0;
                return sortBy === 'phone_included_first' ? (aHas ? -1 : 1) : (aHas ? 1 : -1);
            }

            const hasTrackerEntries = (val: unknown): boolean => {
                if (Array.isArray(val)) return val.length > 0;
                if (val && typeof val === 'object' && Array.isArray((val as any).entries)) {
                    return (val as any).entries.length > 0;
                }
                if (typeof val === 'string') {
                    const trimmed = val.trim();
                    if (!trimmed || trimmed === '[]' || trimmed === '{}' || trimmed === 'null') return false;
                    try {
                        const parsed = JSON.parse(trimmed);
                        if (Array.isArray(parsed)) return parsed.length > 0;
                        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.entries)) {
                            return parsed.entries.length > 0;
                        }
                        return Boolean(parsed);
                    } catch {
                        return true;
                    }
                }
                return false;
            };

            const hasAnyTextSent = (p: OffMarketProperty) =>
                normalizeTextMessageTrackerLogs(p['Text Message Tracker'], p).length > 0;

            const hasAnyCalled = (p: OffMarketProperty) =>
                normalizePhoneCallTrackerLogs(p['Phone Call Tracker'], p).some(
                    (entry) => !isPhoneStatusCallTrackerEntry(entry)
                );

            if (sortBy === 'sms_sent_first' || sortBy === 'sms_sent_last') {
                const aSent = hasAnyTextSent(a);
                const bSent = hasAnyTextSent(b);
                if (aSent === bSent) return 0;
                return sortBy === 'sms_sent_first' ? (aSent ? -1 : 1) : (aSent ? 1 : -1);
            }

            if (sortBy === 'called_first' || sortBy === 'called_last') {
                const aCalled = hasAnyCalled(a);
                const bCalled = hasAnyCalled(b);
                if (aCalled === bCalled) return 0;
                return sortBy === 'called_first' ? (aCalled ? -1 : 1) : (aCalled ? 1 : -1);
            }

            if (sortBy === 'phone_and_sms_first') {
                const getScore = (p: OffMarketProperty) => {
                    const phone = hasPhone(p);
                    const sms = hasAnyTextSent(p);
                    if (phone && sms) return 3;
                    if (phone) return 2;
                    if (sms) return 1;
                    return 0;
                };
                return getScore(b) - getScore(a);
            }

            if (sortBy === 'phone_sms_and_called_first' || sortBy === 'phone_sms_and_called_last') {
                const getScore = (p: OffMarketProperty) =>
                    (hasPhone(p) ? 4 : 0) +
                    (hasAnyTextSent(p) ? 2 : 0) +
                    (hasAnyCalled(p) ? 1 : 0);
                return sortBy === 'phone_sms_and_called_first'
                    ? getScore(b) - getScore(a)
                    : getScore(a) - getScore(b);
            }

            if (sortBy === 'land_first' || sortBy === 'land_last') {
                const isLand = (p: OffMarketProperty) => {
                    const propType = String(p['Property Type'] ?? '').trim().toLowerCase();
                    const propUse = String(p['Property Use'] ?? '').trim().toLowerCase();
                    const landUse = String(p['Land Use'] ?? '').trim().toLowerCase();
                    if (/\bland\b/.test(propType) || propType === 'vacant lot' || propType === 'lot') {
                        return true;
                    }
                    if (!propType) {
                        return (
                            /\bland\b/.test(propUse) ||
                            /\bland\b/.test(landUse) ||
                            propUse === 'vacant' ||
                            landUse === 'vacant'
                        );
                    }
                    return /\bvacant\s+land\b/.test(propUse) || /\bvacant\s+land\b/.test(landUse);
                };
                const aLand = isLand(a);
                const bLand = isLand(b);
                if (aLand === bLand) return 0;
                return sortBy === 'land_first' ? (aLand ? -1 : 1) : (aLand ? 1 : -1);
            }

            return 0;
        });
    }, [
        searchFilteredProperties,
        activeSearchFilteredProperties,
        propertyPoolProperties,
        propertyTab,
        sortBy,
        isFlagTrue,
        isInterestedProperty,
        isNotInterestedProperty,
        isOwnerInterestedProperty,
        isOwnerNotInterestedProperty,
        isTrashedProperty,
    ]);

    const selectedIndex = useMemo(() => {
        if (!selectedProperty) return -1;
        return filteredProperties.findIndex((p) => p.id === selectedProperty.id);
    }, [filteredProperties, selectedProperty]);

    useLayoutEffect(() => {
        const filterKey = `${propertyTab}::${sortBy}::${listSearch}`;
        if (prevFilterKeyRef.current !== filterKey) {
            prevFilterKeyRef.current = filterKey;
            modalSessionScrollTopRef.current = null;
            lastUserScrollTopRef.current = 0;
            return;
        }

        const container = listScrollContainerRef.current;
        if (!container || isLoadingProperties) return;

        const targetTop =
            modalSessionScrollTopRef.current !== null
                ? modalSessionScrollTopRef.current
                : lastUserScrollTopRef.current;

        if (targetTop <= 0 && modalSessionScrollTopRef.current === null) {
            return;
        }

        isRestoringScrollRef.current = true;
        if (Math.abs(container.scrollTop - targetTop) > 1) {
            container.scrollTop = targetTop;
        }

        const rafId = window.requestAnimationFrame(() => {
            const el = listScrollContainerRef.current;
            if (el) {
                if (Math.abs(el.scrollTop - targetTop) > 1) {
                    el.scrollTop = targetTop;
                }
                lastUserScrollTopRef.current = el.scrollTop;
            }
            if (!selectedPropertyRef.current) {
                modalSessionScrollTopRef.current = null;
            }
            isRestoringScrollRef.current = false;
        });

        return () => window.cancelAnimationFrame(rafId);
    }, [filteredProperties, selectedProperty, isLoadingProperties, propertyTab, sortBy, listSearch]);

    const handleSaveTextMessageTemplates = useCallback(
        async (updatedTemplates: TextMessageTemplatesConfig) => {
            const dbPayload = {
                'Text Message Template 1': updatedTemplates['Text Template 1'],
                'Text Message Template 2': updatedTemplates['Text Template 2'],
                'Text Message Template 3': updatedTemplates['Text Template 3'],
                'Text Message Template 4': updatedTemplates['Text Template 4'],
            };

            let targetId = textTemplatesRowId;
            if (targetId === null) {
                const { data: existingRows, error: lookupError } = await supabase
                    .from('OffMarketOfferTextMessageGenerator')
                    .select('id')
                    .order('id', { ascending: true })
                    .limit(1);

                if (lookupError) {
                    const msg = lookupError.message || 'Failed to query OffMarketOfferTextMessageGenerator.';
                    if (msg.toLowerCase().includes('row-level security')) {
                        throw new Error(
                            'Permission denied by Supabase RLS on OffMarketOfferTextMessageGenerator. Please disable RLS or add a policy in Supabase.'
                        );
                    }
                    throw new Error(msg);
                }
                if (existingRows && existingRows.length > 0 && typeof existingRows[0].id === 'number') {
                    targetId = existingRows[0].id;
                }
            }

            const query =
                targetId !== null
                    ? supabase
                          .from('OffMarketOfferTextMessageGenerator')
                          .update(dbPayload)
                          .eq('id', targetId)
                          .select()
                          .single()
                    : supabase
                          .from('OffMarketOfferTextMessageGenerator')
                          .insert(dbPayload)
                          .select()
                          .single();

            const { data, error } = await query;

            if (error) {
                const msg = error.message || 'Failed to save templates to OffMarketOfferTextMessageGenerator.';
                if (msg.toLowerCase().includes('row-level security')) {
                    throw new Error(
                        'Permission denied by Supabase RLS on OffMarketOfferTextMessageGenerator. Please disable RLS or add SELECT/INSERT/UPDATE policies in Supabase.'
                    );
                }
                throw new Error(msg);
            }

            const savedRow = data as Record<string, any> | null;
            if (savedRow && typeof savedRow.id === 'number') {
                setTextTemplatesRowId(savedRow.id);
            } else if (targetId !== null) {
                setTextTemplatesRowId(targetId);
            }

            setTextTemplates(updatedTemplates);
            saveLocalTextTemplates(updatedTemplates);
        },
        [textTemplatesRowId]
    );

    const handleSaveQuickNoteOptions = useCallback(
        async (updatedOptions: QuickNoteOption[], targetProperty: OffMarketProperty) => {
            const dbValue = updatedOptions.length > 0 ? updatedOptions : null;
            const primaryCol = resolveQuickNoteColumn(targetProperty as Record<string, any>);
            const fallbackCol =
                primaryCol === 'Quick Note Options' ? 'Quick Notes Options' : 'Quick Note Options';

            const rowsToSyncIds = new Set<number>();
            if (targetProperty.id && targetProperty.id > 0) {
                rowsToSyncIds.add(targetProperty.id);
            }
            for (const p of offMarketProperties) {
                if (p.id && p.id > 0 && getRawQuickNoteOptionsFromProperty(p) !== null) {
                    rowsToSyncIds.add(p.id);
                }
            }
            if (rowsToSyncIds.size === 0) {
                const fallbackRow = offMarketProperties.find((p) => p.id && p.id > 0);
                if (fallbackRow) {
                    rowsToSyncIds.add(fallbackRow.id);
                }
            }

            const targetIds = Array.from(rowsToSyncIds);
            if (targetIds.length > 0) {
                let usedCol = primaryCol;
                let { data, error } = await supabase
                    .from('OffMarketProperties')
                    .update({ [primaryCol]: dbValue })
                    .in('id', targetIds)
                    .select();

                if (
                    error &&
                    /column|schema cache/i.test(error.message || '') &&
                    error.message.includes(primaryCol)
                ) {
                    usedCol = fallbackCol;
                    const retry = await supabase
                        .from('OffMarketProperties')
                        .update({ [fallbackCol]: dbValue })
                        .in('id', targetIds)
                        .select();
                    data = retry.data;
                    error = retry.error;
                }

                if (error) {
                    throw new Error(error.message || 'Failed to save Quick Note Options in Supabase.');
                }

                const updatedRows = (data as OffMarketProperty[]) || [];
                const updatedById: Record<number, OffMarketProperty> = {};
                for (const row of updatedRows) {
                    updatedById[row.id] = row;
                }

                setOffMarketProperties((prev) =>
                    prev.map((p) => {
                        const returned = updatedById[p.id];
                        if (returned) return returned;
                        if (rowsToSyncIds.has(p.id)) {
                            return { ...p, [usedCol]: dbValue };
                        }
                        return p;
                    })
                );
                setSelectedProperty((prev) => {
                    if (!prev) return prev;
                    const returned = updatedById[prev.id];
                    if (returned) return returned;
                    if (rowsToSyncIds.has(prev.id)) {
                        return { ...prev, [usedCol]: dbValue };
                    }
                    return prev;
                });
            }

            setQuickNoteOptions(updatedOptions);
            saveLocalQuickNoteOptions(updatedOptions);
        },
        [offMarketProperties]
    );

    const handleSaveProperty = async (updated: OffMarketProperty) => {
        const { id, ...fieldsToUpdate } = updated;
        if (!id || id <= 0) {
            const { data, error } = await supabase
                .from('OffMarketProperties')
                .insert(fieldsToUpdate)
                .select()
                .single();

            if (error) {
                throw new Error(error.message || 'Failed to add property to Supabase.');
            }

            const saved = data as OffMarketProperty;
            if (saved) {
                setOffMarketProperties((prev) => [saved, ...prev]);
                setSelectedProperty(saved);
            }
            return;
        }

        const { data, error } = await supabase
            .from('OffMarketProperties')
            .update(fieldsToUpdate)
            .eq('id', id)
            .select()
            .single();

        if (error) {
            throw new Error(error.message || 'Failed to update property in Supabase.');
        }

        const saved = (data as OffMarketProperty) || updated;
        setOffMarketProperties((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
        setSelectedProperty(saved);
    };

    const handleDeleteProperty = async (id: number) => {
        if (id === undefined || id === null) {
            throw new Error('Cannot delete property: missing record ID.');
        }
        const target = offMarketProperties.find((p) => p.id === id);
        const isAlreadyTrashed = target ? isTrashedProperty(target) : false;

        setDeletingId(id);
        setPropertiesError(null);
        try {
            if (!isAlreadyTrashed) {
                const { data, error } = await supabase
                    .from('OffMarketProperties')
                    .update({
                        Trash: true,
                        "I'm Not Interested": false,
                        'Owner Interested': false,
                        'Owner Not Interested': false,
                    })
                    .eq('id', id)
                    .select()
                    .single();

                if (error) {
                    throw new Error(error.message || 'Failed to move property to Trash in Supabase.');
                }

                const saved =
                    (data as OffMarketProperty) ||
                    (target
                        ? {
                              ...target,
                              Trash: true,
                              "I'm Not Interested": false,
                              'Owner Interested': false,
                              'Owner Not Interested': false,
                          }
                        : null);
                if (saved) {
                    setOffMarketProperties((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
                }
                setSelectedProperty((prev) => (prev && prev.id === id ? null : prev));
                setConfirmDeleteId((prev) => (prev === id ? null : prev));
                setOpenMoveMenuId((prev) => (prev === id ? null : prev));
                return;
            }

            const { data, error } = await supabase
                .from('OffMarketProperties')
                .delete()
                .eq('id', id)
                .select('id');

            if (error) {
                throw new Error(error.message || 'Failed to delete property from Supabase.');
            }

            if (!data || data.length === 0) {
                throw new Error(
                    'Supabase did not delete this record (0 rows affected). Please ensure RLS is disabled or a DELETE policy is enabled on the OffMarketProperties table in Supabase.'
                );
            }

            setOffMarketProperties((prev) => prev.filter((p) => p.id !== id));
            setSelectedProperty((prev) => (prev && prev.id === id ? null : prev));
            setConfirmDeleteId((prev) => (prev === id ? null : prev));
            setOpenMoveMenuId((prev) => (prev === id ? null : prev));
        } finally {
            setDeletingId(null);
        }
    };

    const handleMoveToNotInterested = async (id: number) => {
        if (id === undefined || id === null) {
            throw new Error('Cannot move property: missing record ID.');
        }
        const target = offMarketProperties.find((p) => p.id === id);
        setDeletingId(id);
        setPropertiesError(null);
        try {
            const { data, error } = await supabase
                .from('OffMarketProperties')
                .update({
                    "I'm Not Interested": true,
                    'Owner Interested': false,
                    'Owner Not Interested': false,
                    Interested: false,
                    Trash: false,
                })
                .eq('id', id)
                .select()
                .single();

            if (error) {
                throw new Error(error.message || "Failed to move property to I'm Not Interested in Supabase.");
            }

            const saved =
                (data as OffMarketProperty) ||
                (target
                    ? {
                          ...target,
                          "I'm Not Interested": true,
                          'Owner Interested': false,
                          'Owner Not Interested': false,
                          Interested: false,
                          Trash: false,
                      }
                    : null);
            if (saved) {
                setOffMarketProperties((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
            }
            setSelectedProperty((prev) => (prev && prev.id === id ? null : prev));
            setConfirmDeleteId((prev) => (prev === id ? null : prev));
            setOpenMoveMenuId((prev) => (prev === id ? null : prev));
        } finally {
            setDeletingId(null);
        }
    };

    const handleMoveToOwnerInterested = async (id: number) => {
        if (id === undefined || id === null) {
            throw new Error('Cannot move property: missing record ID.');
        }
        const target = offMarketProperties.find((p) => p.id === id);
        setDeletingId(id);
        setPropertiesError(null);
        try {
            const { data, error } = await supabase
                .from('OffMarketProperties')
                .update({
                    'Owner Interested': true,
                    'Owner Not Interested': false,
                    "I'm Not Interested": false,
                    Interested: false,
                    Trash: false,
                })
                .eq('id', id)
                .select()
                .single();

            if (error) {
                throw new Error(
                    error.message || 'Failed to move property to Owner Interested in Supabase.'
                );
            }

            const saved =
                (data as OffMarketProperty) ||
                (target
                    ? {
                          ...target,
                          'Owner Interested': true,
                          'Owner Not Interested': false,
                          "I'm Not Interested": false,
                          Interested: false,
                          Trash: false,
                      }
                    : null);
            if (saved) {
                setOffMarketProperties((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
            }
            const displayAddr = (saved?.['Address'] || target?.['Address'] || `Property #${id}`).trim();
            const actor = currentUser || ({ id: 'web-operator', name: 'DealDesk User' } as any);
            await activityLogService.logActivity(
                actor,
                'OWNER_INTEREST_STATUS',
                'OFF_MARKET_PROPERTY',
                String(id),
                `Marked Owner Interested on ${displayAddr}`,
                {
                    propertyId: id,
                    status: 'Owner Interested',
                    ownerInterested: true,
                    ownerNotInterested: false,
                    decidedAt: new Date().toISOString(),
                },
                displayAddr
            );
            setSelectedProperty((prev) => (prev && prev.id === id ? null : prev));
            setConfirmDeleteId((prev) => (prev === id ? null : prev));
            setOpenMoveMenuId((prev) => (prev === id ? null : prev));
        } finally {
            setDeletingId(null);
        }
    };

    const handleMoveToOwnerNotInterested = async (id: number) => {
        if (id === undefined || id === null) {
            throw new Error('Cannot move property: missing record ID.');
        }
        const target = offMarketProperties.find((p) => p.id === id);
        setDeletingId(id);
        setPropertiesError(null);
        try {
            const { data, error } = await supabase
                .from('OffMarketProperties')
                .update({
                    'Owner Not Interested': true,
                    'Owner Interested': false,
                    "I'm Not Interested": false,
                    Interested: false,
                    Trash: false,
                })
                .eq('id', id)
                .select()
                .single();

            if (error) {
                throw new Error(
                    error.message || 'Failed to move property to Owner Not Interested in Supabase.'
                );
            }

            const saved =
                (data as OffMarketProperty) ||
                (target
                    ? {
                          ...target,
                          'Owner Not Interested': true,
                          'Owner Interested': false,
                          "I'm Not Interested": false,
                          Interested: false,
                          Trash: false,
                      }
                    : null);
            if (saved) {
                setOffMarketProperties((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
            }
            const displayAddr = (saved?.['Address'] || target?.['Address'] || `Property #${id}`).trim();
            const actor = currentUser || ({ id: 'web-operator', name: 'DealDesk User' } as any);
            await activityLogService.logActivity(
                actor,
                'OWNER_INTEREST_STATUS',
                'OFF_MARKET_PROPERTY',
                String(id),
                `Marked Owner Not Interested on ${displayAddr}`,
                {
                    propertyId: id,
                    status: 'Owner Not Interested',
                    ownerInterested: false,
                    ownerNotInterested: true,
                    decidedAt: new Date().toISOString(),
                },
                displayAddr
            );
            setSelectedProperty((prev) => (prev && prev.id === id ? null : prev));
            setConfirmDeleteId((prev) => (prev === id ? null : prev));
            setOpenMoveMenuId((prev) => (prev === id ? null : prev));
        } finally {
            setDeletingId(null);
        }
    };

    const handleRestoreProperty = async (id: number) => {
        if (id === undefined || id === null) return;
        const target = offMarketProperties.find((p) => p.id === id);
        setRestoringId(id);
        setPropertiesError(null);
        try {
            const { data, error } = await supabase
                .from('OffMarketProperties')
                .update({
                    Trash: false,
                    "I'm Not Interested": false,
                    'Owner Interested': false,
                    'Owner Not Interested': false,
                })
                .eq('id', id)
                .select()
                .single();

            if (error) {
                throw new Error(error.message || 'Failed to restore property in Supabase.');
            }

            const saved =
                (data as OffMarketProperty) ||
                (target
                    ? {
                          ...target,
                          Trash: false,
                          "I'm Not Interested": false,
                          'Owner Interested': false,
                          'Owner Not Interested': false,
                      }
                    : null);
            if (saved) {
                setOffMarketProperties((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
            }
            if (isFlagTrue(target?.['Owner Interested']) || isFlagTrue(target?.['Owner Not Interested'])) {
                const displayAddr = (saved?.['Address'] || target?.['Address'] || `Property #${id}`).trim();
                const actor = currentUser || ({ id: 'web-operator', name: 'DealDesk User' } as any);
                await activityLogService.logActivity(
                    actor,
                    'OWNER_INTEREST_STATUS',
                    'OFF_MARKET_PROPERTY',
                    String(id),
                    `Cleared owner interest status on ${displayAddr}`,
                    {
                        propertyId: id,
                        status: 'Cleared',
                        ownerInterested: false,
                        ownerNotInterested: false,
                        decidedAt: new Date().toISOString(),
                    },
                    displayAddr
                );
            }
            setSelectedProperty((prev) => (prev && prev.id === id ? null : prev));
            setConfirmDeleteId((prev) => (prev === id ? null : prev));
            setOpenMoveMenuId((prev) => (prev === id ? null : prev));
        } finally {
            setRestoringId(null);
        }
    };

    const handleToggleInterested = async (prop: OffMarketProperty) => {
        const nextValue = !isFlagTrue(prop['Interested']);
        setTogglingInterestedId(prop.id);
        setPropertiesError(null);
        try {
            const updates = nextValue
                ? {
                      Interested: true,
                      "I'm Not Interested": false,
                      'Owner Interested': false,
                      'Owner Not Interested': false,
                      Trash: false,
                  }
                : { Interested: false };

            const { data, error } = await supabase
                .from('OffMarketProperties')
                .update(updates)
                .eq('id', prop.id)
                .select()
                .single();

            if (error) {
                throw new Error(error.message || "Failed to update I'm Interested status in Supabase.");
            }

            const saved = (data as OffMarketProperty) || { ...prop, ...updates };
            setOffMarketProperties((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
            setSelectedProperty((prev) => (prev && prev.id === saved.id ? saved : prev));
        } finally {
            setTogglingInterestedId(null);
        }
    };

    const persistCustomLists = (next: string[]) => {
        setCustomLists(next);
        try {
            localStorage.setItem('azre_off_market_custom_lists', JSON.stringify(next));
        } catch {
            // ignore storage errors
        }
    };

    const handleCreateCustomList = (listName: string) => {
        const trimmed = listName.trim();
        if (!trimmed) return;
        if (customLists.some((l) => l.toLowerCase() === trimmed.toLowerCase())) return;
        persistCustomLists([...customLists, trimmed]);
    };

    const handleUpdatePropertyLists = async (prop: OffMarketProperty, nextLists: string[]) => {
        const cleaned = Array.from(new Set(nextLists.map((l) => l.trim()).filter(Boolean)));
        const dbValue = cleaned.length > 0 ? cleaned : null;

        const { data, error } = await supabase
            .from('OffMarketProperties')
            .update({ 'Off Market List': dbValue })
            .eq('id', prop.id)
            .select()
            .single();

        if (error) {
            throw new Error(error.message || 'Failed to update Off Market List in Supabase.');
        }

        const saved = (data as OffMarketProperty) || { ...prop, 'Off Market List': dbValue };
        setOffMarketProperties((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
        setSelectedProperty((prev) => (prev && prev.id === saved.id ? saved : prev));
        setListTargetProperty((prev) => (prev && prev.id === saved.id ? saved : prev));
    };

    const handleDeleteCustomList = async (listName: string) => {
        const affected = offMarketProperties.filter((p) =>
            normalizeOffMarketLists(p['Off Market List']).includes(listName)
        );

        for (const prop of affected) {
            const remaining = normalizeOffMarketLists(prop['Off Market List']).filter(
                (l) => l !== listName
            );
            await handleUpdatePropertyLists(prop, remaining);
        }

        persistCustomLists(customLists.filter((l) => l !== listName));
    };

    const handleOpenAddToList = (prop: OffMarketProperty) => {
        setListTargetProperty(prop);
    };

    const handleLocateProperty = (address: string) => {
        if (address.trim()) {
            setLocateRequest({ address: address.trim(), id: Date.now() });
        }
    };

    const handleAddMapPropertyToList = async (
        target: MapPropertyListTarget,
        addressDetails: MapAddressDetails
    ): Promise<{ action: 'created' | 'updated'; property: OffMarketProperty }> => {
        const rawFormatted = (addressDetails.formattedAddress || '').trim();
        if (
            !rawFormatted ||
            rawFormatted === 'Unknown Address' ||
            rawFormatted === 'Loading address...'
        ) {
            throw new Error('Please wait for a valid address before saving.');
        }

        const parsed = addressDetails.streetAddress
            ? addressDetails
            : parseFormattedAddressFallback(rawFormatted);
        const streetToMatch = normalizeAddressPart(parsed.streetAddress || rawFormatted);
        const fullToMatch = normalizeAddressPart(rawFormatted);
        const parsedZip5 = (parsed.zip || '').slice(0, 5);
        const parsedCityNorm = normalizeAddressPart(parsed.city);

        const existing = offMarketProperties.find((p) => {
            const propAddrNorm = normalizeAddressPart(p['Address']);
            if (!propAddrNorm) return false;
            if (propAddrNorm === fullToMatch) return true;
            if (propAddrNorm !== streetToMatch) return false;

            const propZip5 = String(p['Zip'] ?? '').trim().slice(0, 5);
            if (parsedZip5 && propZip5) {
                return parsedZip5 === propZip5;
            }
            const propCityNorm = normalizeAddressPart(p['City']);
            if (parsedCityNorm && propCityNorm) {
                return parsedCityNorm === propCityNorm;
            }
            return true;
        });

        const statusFlags: Record<string, boolean> =
            target === 'property-pool'
                ? {
                      Interested: false,
                      "I'm Not Interested": false,
                      'Owner Interested': false,
                      'Owner Not Interested': false,
                      Trash: false,
                  }
                : target === 'interested'
                ? {
                      Interested: true,
                      "I'm Not Interested": false,
                      'Owner Interested': false,
                      'Owner Not Interested': false,
                      Trash: false,
                  }
                : target === 'not-interested'
                ? {
                      "I'm Not Interested": true,
                      'Owner Interested': false,
                      'Owner Not Interested': false,
                      Interested: false,
                      Trash: false,
                  }
                : target === 'owner-interested'
                ? {
                      'Owner Interested': true,
                      'Owner Not Interested': false,
                      "I'm Not Interested": false,
                      Interested: false,
                      Trash: false,
                  }
                : target === 'owner-not-interested'
                ? {
                      'Owner Not Interested': true,
                      'Owner Interested': false,
                      "I'm Not Interested": false,
                      Interested: false,
                      Trash: false,
                  }
                : {
                      Trash: true,
                      "I'm Not Interested": false,
                      'Owner Interested': false,
                      'Owner Not Interested': false,
                      Interested: false,
                  };

        setPropertiesError(null);

        if (existing) {
            const { data, error } = await supabase
                .from('OffMarketProperties')
                .update(statusFlags)
                .eq('id', existing.id)
                .select()
                .single();

            if (error) {
                throw new Error(error.message || 'Failed to update property status in Supabase.');
            }

            const saved = (data as OffMarketProperty) || { ...existing, ...statusFlags };
            setOffMarketProperties((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
            setSelectedProperty((prev) => (prev && prev.id === saved.id ? saved : prev));
            if (
                target === 'owner-interested' ||
                target === 'owner-not-interested' ||
                isFlagTrue(existing['Owner Interested']) ||
                isFlagTrue(existing['Owner Not Interested'])
            ) {
                const displayAddr = (saved?.['Address'] || rawFormatted || `Property #${saved.id}`).trim();
                const actor = currentUser || ({ id: 'web-operator', name: 'DealDesk User' } as any);
                const statusLabel =
                    target === 'owner-interested'
                        ? 'Owner Interested'
                        : target === 'owner-not-interested'
                          ? 'Owner Not Interested'
                          : 'Cleared';
                await activityLogService.logActivity(
                    actor,
                    'OWNER_INTEREST_STATUS',
                    'OFF_MARKET_PROPERTY',
                    String(saved.id),
                    statusLabel === 'Cleared'
                        ? `Cleared owner interest status on ${displayAddr}`
                        : `Marked ${statusLabel} on ${displayAddr}`,
                    {
                        propertyId: saved.id,
                        status: statusLabel,
                        ownerInterested: target === 'owner-interested',
                        ownerNotInterested: target === 'owner-not-interested',
                        decidedAt: new Date().toISOString(),
                    },
                    displayAddr
                );
            }
            return { action: 'updated', property: saved };
        }

        const insertPayload: Record<string, any> = {
            Address: parsed.streetAddress || rawFormatted,
            City: parsed.city || null,
            State: parsed.state || null,
            Zip: parsed.zip || null,
            County: parsed.county || null,
            ...statusFlags,
        };

        const { data, error } = await supabase
            .from('OffMarketProperties')
            .insert(insertPayload)
            .select()
            .single();

        if (error) {
            throw new Error(error.message || 'Failed to add property to Supabase.');
        }

        const saved = data as OffMarketProperty;
        if (saved) {
            setOffMarketProperties((prev) => [saved, ...prev]);
            if (target === 'owner-interested' || target === 'owner-not-interested') {
                const displayAddr = (saved['Address'] || rawFormatted || `Property #${saved.id}`).trim();
                const actor = currentUser || ({ id: 'web-operator', name: 'DealDesk User' } as any);
                const statusLabel = target === 'owner-interested' ? 'Owner Interested' : 'Owner Not Interested';
                await activityLogService.logActivity(
                    actor,
                    'OWNER_INTEREST_STATUS',
                    'OFF_MARKET_PROPERTY',
                    String(saved.id),
                    `Marked ${statusLabel} on ${displayAddr}`,
                    {
                        propertyId: saved.id,
                        status: statusLabel,
                        ownerInterested: target === 'owner-interested',
                        ownerNotInterested: target === 'owner-not-interested',
                        decidedAt: new Date().toISOString(),
                    },
                    displayAddr
                );
            }
        }
        return { action: 'created', property: saved };
    };

    const handleSearchSubmit = (e?: React.FormEvent) => {
        if (e) e.preventDefault();
        const trimmed = search.trim();
        if (!trimmed) return;
        const digits = trimmed.replace(/\D/g, '');
        if (!/[a-z]/i.test(trimmed) && digits.length >= 7) {
            setListSearch(trimmed);
            setIsListOpen(true);
            return;
        }
        setTriggerSearch(trimmed);
    };

    return (
        <div className="w-full h-full flex flex-col">
            <form onSubmit={handleSearchSubmit} className="w-full">
                <PageNavBar 
                    title="Off-Market Scouter" 
                    icon={<Layout/>}
                    searchValue={search}
                    onSearchChange={setSearch}
                    searchPlaceholder="Search address or city on map..."
                    actionLabel="Add Property"
                    onAction={() => setSelectedProperty({ id: 0 } as OffMarketProperty)} 
                    secondaryActionLabel="Import Deals"
                    onSecondaryAction={() => setIsImportModalOpen(true)}
                />
            </form>
            <div className="flex-1 w-full relative flex overflow-hidden min-h-0">
                {/* Map Area */}
                <div className="flex-1 h-full relative min-w-0">
                    <APIProvider apiKey={GOOGLE_MAPS_API_KEY} version="weekly">
                        <DFDMapContent 
                            handleAddDeal={handleAddDeal} 
                            onAddPropertyToList={handleAddMapPropertyToList}
                            searchQuery={triggerSearch}
                            onSearchHandled={() => setTriggerSearch(null)}
                            locateRequest={locateRequest}
                            onLocateHandled={() => setLocateRequest(null)}
                        />
                    </APIProvider>

                    {/* Expand Button when Right Panel is Collapsed */}
                    {!isListOpen && (
                        <button
                            type="button"
                            onClick={() => setIsListOpen(true)}
                            className="absolute top-4 right-4 z-20 bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700 text-gray-800 dark:text-white px-3 py-2 rounded-xl shadow-lg hover:bg-gray-50 dark:hover:bg-gray-800 transition-all flex items-center gap-2 text-xs font-bold"
                            title="Show Off-Market Properties"
                        >
                            <ChevronLeft size={16} className="text-blue-500" />
                            <List size={15} className="text-blue-500" />
                            <span>Properties</span>
                            <span className="px-1.5 py-0.5 rounded-md bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 font-mono text-[11px]">
                                {offMarketProperties.filter((p) => p['Trash'] !== true).length}
                            </span>
                        </button>
                    )}
                </div>

                {/* Collapsible, Scrollable Right-Side Property List */}
                <aside
                    className={`h-full bg-white dark:bg-[#111a2b] border-l border-gray-200 dark:border-gray-700/80 flex flex-col shrink-0 transition-all duration-200 ease-in-out overflow-hidden ${
                        isListOpen ? 'w-80 sm:w-96 opacity-100' : 'w-0 border-l-0 opacity-0 pointer-events-none'
                    }`}
                >
                    {/* Panel Header */}
                    <div className="p-3.5 bg-gray-50 dark:bg-[#172235] border-b border-gray-200 dark:border-gray-700/80 flex flex-col gap-2.5 shrink-0">
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                                <Home size={16} className="text-blue-500 shrink-0" />
                                <h3 className="text-sm font-bold text-gray-900 dark:text-white truncate">
                                    Off-Market Properties
                                </h3>
                                <span className="text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-gray-200 dark:bg-gray-800 text-gray-700 dark:text-gray-300 shrink-0">
                                    {filteredProperties.length}
                                </span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setListTargetProperty(null);
                                        setIsListsModalOpen(true);
                                    }}
                                    className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center gap-1 transition-colors"
                                    title="View Custom Lists"
                                >
                                    <ListChecks size={13} className="text-blue-500" />
                                    <span>View Lists</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={fetchOffMarketProperties}
                                    disabled={isLoadingProperties}
                                    className="p-1.5 rounded-lg text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-200/70 dark:hover:bg-gray-700 transition-colors disabled:opacity-50"
                                    title="Refresh Properties"
                                >
                                    <RefreshCw size={14} className={isLoadingProperties ? 'animate-spin' : ''} />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setIsListOpen(false)}
                                    className="p-1.5 rounded-lg text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-200/70 dark:hover:bg-gray-700 transition-colors"
                                    title="Collapse Property List"
                                >
                                    <ChevronRight size={16} />
                                </button>
                            </div>
                        </div>

                        {/* Property View Toggle Tabs */}
                        <div className="flex overflow-x-auto gap-4 no-scrollbar border-b border-gray-200 dark:border-gray-700/70">
                            {(
                                [
                                    { id: 'Property Pool', label: 'Property Pool', count: propertyPoolProperties.length },
                                    { id: 'Interested', label: "I'm Interested", count: interestedPropertiesCount },
                                    { id: 'Not Interested', label: "I'm Not Interested", count: notInterestedPropertiesCount },
                                    { id: 'Owner Interested', label: 'Owner Interested', count: ownerInterestedPropertiesCount },
                                    { id: 'Owner Not Interested', label: 'Owner Not Interested', count: ownerNotInterestedPropertiesCount },
                                    { id: 'Trash', label: 'Trash', count: trashedPropertiesCount },
                                ] as const
                            ).map((tab) => (
                                <button
                                    key={tab.id}
                                    type="button"
                                    onClick={() => setPropertyTab(tab.id)}
                                    className={`whitespace-nowrap pb-2 text-xs font-bold transition-all border-b-2 px-1 -mb-px ${
                                        propertyTab === tab.id
                                            ? 'text-blue-600 dark:text-blue-400 border-blue-600 dark:border-blue-400'
                                            : 'text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 border-transparent hover:border-gray-300 dark:hover:border-gray-600'
                                    }`}
                                >
                                    {tab.label}
                                    <span
                                        className={`ml-2 text-[11px] py-0.5 px-1.5 rounded-full ${
                                            propertyTab === tab.id
                                                ? 'bg-gray-100 dark:bg-gray-700 text-gray-900 dark:text-white'
                                                : 'bg-gray-100 dark:bg-gray-800 text-gray-500'
                                        }`}
                                    >
                                        {tab.count}
                                    </span>
                                </button>
                            ))}
                        </div>

                        {/* List Search Input & Sort By Dropdown */}
                        <div className="flex items-center gap-2">
                            <div className="relative flex-1 min-w-0">
                                <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                                <input
                                    type="text"
                                    value={listSearch}
                                    onChange={(e) => setListSearch(e.target.value)}
                                    placeholder="Filter by address, city, zip, owner, phone..."
                                    className="w-full bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg py-1.5 pl-8 pr-7 text-xs text-gray-900 dark:text-white placeholder-gray-400 focus:border-blue-500 outline-none"
                                />
                                {listSearch && (
                                    <button
                                        type="button"
                                        onClick={() => setListSearch('')}
                                        className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                                    >
                                        <X size={13} />
                                    </button>
                                )}
                            </div>
                            <select
                                aria-label="Sort By"
                                value={sortBy}
                                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                                className="shrink-0 w-[124px] sm:w-[144px] bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg py-1.5 px-2 text-xs font-medium text-gray-700 dark:text-gray-200 focus:border-blue-500 outline-none cursor-pointer truncate"
                            >
                                <option value="default">Sort By</option>
                                <option value="highest_equity">Highest Equity First</option>
                                <option value="lowest_equity">Lowest Equity First</option>
                                <option value="highest_equity_percent">Highest Equity % First</option>
                                <option value="lowest_equity_percent">Lowest Equity % First</option>
                                <option value="oldest_year_built">Oldest Year Built First</option>
                                <option value="youngest_year_built">Youngest Year Built First</option>
                                <option value="address_asc">Address A to Z</option>
                                <option value="address_desc">Address Z to A</option>
                                <option value="phone_included_first">Phone Number Included First</option>
                                <option value="phone_included_last">Phone Number Included Last</option>
                                <option value="phone_and_sms_first">Phone Number Included + SMS Sent First</option>
                                <option value="phone_sms_and_called_first">Phone Number + SMS Sent + Called First</option>
                                <option value="phone_sms_and_called_last">Phone Number + SMS Sent + Called Last</option>
                                <option value="sms_sent_first">SMS Sent First</option>
                                <option value="sms_sent_last">SMS Sent Last</option>
                                <option value="called_first">Called First</option>
                                <option value="called_last">Called Last</option>
                                <option value="land_first">Land First</option>
                                <option value="land_last">Land Last</option>
                            </select>
                        </div>
                    </div>

                    {/* Scrollable Property List Body */}
                    <div
                        ref={listScrollContainerRef}
                        onScroll={handleListScroll}
                        className="flex-1 overflow-y-auto p-3 space-y-2.5 [overflow-anchor:none]"
                    >
                        {isLoadingProperties ? (
                            <div className="flex flex-col items-center justify-center py-14 text-gray-500 dark:text-gray-400 gap-2">
                                <Loader2 size={22} className="animate-spin text-blue-500" />
                                <span className="text-xs">Loading properties...</span>
                            </div>
                        ) : propertiesError ? (
                            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/60 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                                <AlertCircle size={15} className="shrink-0 mt-0.5" />
                                <div className="space-y-1.5">
                                    <p>{propertiesError}</p>
                                    <button
                                        type="button"
                                        onClick={fetchOffMarketProperties}
                                        className="font-semibold underline hover:no-underline"
                                    >
                                        Try again
                                    </button>
                                </div>
                            </div>
                        ) : filteredProperties.length === 0 ? (
                            <div className="text-center py-14 px-4 text-gray-500 dark:text-gray-400">
                                <Home size={28} className="mx-auto mb-2 opacity-35" />
                                <p className="text-xs font-medium">
                                    {listSearch
                                        ? 'No properties match your filter.'
                                        : propertyTab === 'Trash'
                                            ? 'Trash is empty.'
                                            : propertyTab === 'Not Interested'
                                                ? "No I'm not interested properties found yet."
                                                : propertyTab === 'Owner Interested'
                                                    ? 'No owner interested properties found yet.'
                                                    : propertyTab === 'Owner Not Interested'
                                                        ? 'No owner not interested properties found yet.'
                                                        : propertyTab === 'Interested'
                                                            ? "No I'm interested properties found yet."
                                                            : 'No off-market properties found yet.'}
                                </p>
                            </div>
                        ) : (
                            filteredProperties.map((prop) => {
                                const cityStateZip = [prop['City'], prop['State'], prop['Zip']]
                                    .filter((v) => v !== null && v !== undefined && v !== '')
                                    .join(', ');
                                const fullAddr = [prop['Address'], cityStateZip]
                                    .filter(Boolean)
                                    .join(', ');
                                const ownerName = [prop['Owner 1 First Name'], prop['Owner 1 Last Name']]
                                    .filter(Boolean)
                                    .join(' ');
                                const hasOwnerPhone = [
                                    prop['Owner 1 Phone Number 1'],
                                    prop['Owner 1 Phone Number 2'],
                                    prop['Owner 1 Phone Number 3'],
                                    prop['Owner 2 Phone Number 1'],
                                    prop['Owner 2 Phone Number 2'],
                                    prop['Owner 2 Phone Number 3'],
                                    prop['Owner 3 Phone Number 1'],
                                    prop['Owner 3 Phone Number 2'],
                                    prop['Owner 3 Phone Number 3'],
                                    prop['Owner 4 Phone Number 1'],
                                    prop['Owner 4 Phone Number 2'],
                                    prop['Owner 4 Phone Number 3'],
                                ].some((phone) => phone !== null && phone !== undefined && String(phone).trim() !== '');
                                const estVal = Number(prop['Estimated Value']);
                                const eqPct = prop['Estimated Equity Percent'];
                                const hasEqPct =
                                    eqPct !== null &&
                                    eqPct !== undefined &&
                                    String(eqPct).trim() !== '';
                                const eqPctDisplay = hasEqPct
                                    ? `${String(eqPct).trim().replace(/%+$/, '')}%`
                                    : '—';
                                const rawOffer = prop['My Estimated Offer'];
                                const cleanOfferStr =
                                    rawOffer !== null && rawOffer !== undefined
                                        ? String(rawOffer).replace(/[$,\s]/g, '').trim()
                                        : '';
                                const estOffer = cleanOfferStr !== '' ? Number(cleanOfferStr) : Number.NaN;

                                return (
                                    <div
                                        key={prop.id}
                                        onClick={() => openPropertyRecord(prop)}
                                        className="interactive-card cursor-pointer rounded-xl bg-white dark:bg-[#172235] border border-gray-200 dark:border-gray-700/80 p-3 flex flex-col gap-2 transition-all"
                                    >
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0">
                                                <div className="text-sm font-bold text-gray-900 dark:text-white truncate">
                                                    {prop['Address'] || `Property #${prop.id}`}
                                                </div>
                                                <div className="text-xs text-gray-500 dark:text-gray-400 truncate">
                                                    {cityStateZip || (prop['County'] ? `${prop['County']} County` : 'Location not set')}
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-0.5 shrink-0">
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleOpenAddToList(prop);
                                                    }}
                                                    className={`p-1.5 rounded-lg transition-colors ${
                                                        normalizeOffMarketLists(prop['Off Market List']).length > 0
                                                            ? 'text-blue-500 bg-blue-50 dark:bg-blue-900/30 hover:bg-blue-100 dark:hover:bg-blue-900/50'
                                                            : 'text-gray-400 hover:text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-900/30'
                                                    }`}
                                                    title="Add To List"
                                                >
                                                    <ListPlus size={14} />
                                                </button>
                                                {fullAddr && (
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleLocateProperty(fullAddr);
                                                        }}
                                                        className="p-1.5 rounded-lg text-gray-400 hover:text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors"
                                                        title="Locate on Map"
                                                    >
                                                        <MapPin size={14} />
                                                    </button>
                                                )}
                                                {(isTrashedProperty(prop) || isNotInterestedProperty(prop) || isOwnerInterestedProperty(prop) || isOwnerNotInterestedProperty(prop)) && (
                                                    <button
                                                        type="button"
                                                        disabled={restoringId === prop.id || deletingId === prop.id}
                                                        onClick={async (e) => {
                                                            e.stopPropagation();
                                                            try {
                                                                await handleRestoreProperty(prop.id);
                                                            } catch (err: any) {
                                                                setPropertiesError(err?.message || 'Failed to restore property.');
                                                            }
                                                        }}
                                                        className="p-1.5 rounded-lg text-gray-400 hover:text-emerald-500 hover:bg-emerald-50 dark:hover:bg-emerald-900/30 transition-colors disabled:opacity-50"
                                                        title="Restore to Property Pool"
                                                    >
                                                        {restoringId === prop.id ? (
                                                            <Loader2 size={14} className="animate-spin" />
                                                        ) : (
                                                            <RotateCcw size={14} />
                                                        )}
                                                    </button>
                                                )}
                                                <div className="relative">
                                                    <button
                                                        type="button"
                                                        disabled={deletingId === prop.id}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setConfirmDeleteId(null);
                                                            setOpenMoveMenuId(openMoveMenuId === prop.id ? null : prop.id);
                                                        }}
                                                        className={`p-1.5 rounded-lg transition-colors disabled:opacity-50 ${
                                                            openMoveMenuId === prop.id
                                                                ? 'text-red-500 bg-red-50 dark:bg-red-900/30'
                                                                : 'text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30'
                                                        }`}
                                                        title="Move Property"
                                                    >
                                                        {deletingId === prop.id ? (
                                                            <Loader2 size={14} className="animate-spin" />
                                                        ) : (
                                                            <Trash2 size={14} />
                                                        )}
                                                    </button>
                                                    {openMoveMenuId === prop.id && (
                                                        <div
                                                            onClick={(e) => e.stopPropagation()}
                                                            className="absolute right-0 top-full mt-1 w-48 rounded-lg bg-white dark:bg-[#1e293b] border border-gray-200 dark:border-gray-700 shadow-lg py-1 z-30"
                                                        >
                                                            <button
                                                                type="button"
                                                                disabled={deletingId === prop.id}
                                                                onClick={async () => {
                                                                    setOpenMoveMenuId(null);
                                                                    if (isTrashedProperty(prop)) {
                                                                        setConfirmDeleteId(prop.id);
                                                                        return;
                                                                    }
                                                                    try {
                                                                        await handleDeleteProperty(prop.id);
                                                                    } catch (err: any) {
                                                                        setPropertiesError(err?.message || 'Failed to move property to Trash.');
                                                                    }
                                                                }}
                                                                className="w-full px-3 py-1.5 text-left text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30 flex items-center gap-2 transition-colors disabled:opacity-50"
                                                            >
                                                                <Trash2 size={13} />
                                                                <span>Trash</span>
                                                            </button>
                                                            <button
                                                                type="button"
                                                                disabled={deletingId === prop.id}
                                                                onClick={async () => {
                                                                    setOpenMoveMenuId(null);
                                                                    try {
                                                                        await handleMoveToNotInterested(prop.id);
                                                                    } catch (err: any) {
                                                                        setPropertiesError(err?.message || "Failed to move property to I'm Not Interested.");
                                                                    }
                                                                }}
                                                                className="w-full px-3 py-1.5 text-left text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700/70 flex items-center gap-2 transition-colors disabled:opacity-50"
                                                            >
                                                                <ThumbsDown size={13} />
                                                                <span>I&apos;m Not Interested</span>
                                                            </button>
                                                            <button
                                                                type="button"
                                                                disabled={deletingId === prop.id}
                                                                onClick={async () => {
                                                                    setOpenMoveMenuId(null);
                                                                    try {
                                                                        await handleMoveToOwnerInterested(prop.id);
                                                                    } catch (err: any) {
                                                                        setPropertiesError(err?.message || 'Failed to move property to Owner Interested.');
                                                                    }
                                                                }}
                                                                className="w-full px-3 py-1.5 text-left text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-900/30 flex items-center gap-2 transition-colors disabled:opacity-50"
                                                            >
                                                                <UserCheck size={13} />
                                                                <span>Owner Interested</span>
                                                            </button>
                                                            <button
                                                                type="button"
                                                                disabled={deletingId === prop.id}
                                                                onClick={async () => {
                                                                    setOpenMoveMenuId(null);
                                                                    try {
                                                                        await handleMoveToOwnerNotInterested(prop.id);
                                                                    } catch (err: any) {
                                                                        setPropertiesError(err?.message || 'Failed to move property to Owner Not Interested.');
                                                                    }
                                                                }}
                                                                className="w-full px-3 py-1.5 text-left text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700/70 flex items-center gap-2 transition-colors disabled:opacity-50"
                                                            >
                                                                <UserX size={13} />
                                                                <span>Owner Not Interested</span>
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        {confirmDeleteId === prop.id && (
                                            <div
                                                onClick={(e) => e.stopPropagation()}
                                                className="flex items-center justify-between gap-2 bg-red-50 dark:bg-red-900/25 border border-red-200 dark:border-red-800/70 rounded-lg px-2.5 py-1.5"
                                            >
                                                <span className="text-[11px] font-semibold text-red-700 dark:text-red-300">
                                                    {isTrashedProperty(prop) ? 'Delete permanently?' : 'Move to Trash?'}
                                                </span>
                                                <div className="flex items-center gap-1.5">
                                                    <button
                                                        type="button"
                                                        disabled={deletingId === prop.id}
                                                        onClick={async () => {
                                                            try {
                                                                await handleDeleteProperty(prop.id);
                                                            } catch (err: any) {
                                                                setPropertiesError(err?.message || 'Failed to delete property.');
                                                            }
                                                        }}
                                                        className="px-2 py-0.5 text-[11px] font-bold rounded bg-red-600 hover:bg-red-500 text-white flex items-center gap-1 disabled:opacity-60 transition-colors"
                                                    >
                                                        {deletingId === prop.id && <Loader2 size={11} className="animate-spin" />}
                                                        <span>{isTrashedProperty(prop) ? 'Delete' : 'Move to Trash'}</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        disabled={deletingId === prop.id}
                                                        onClick={() => setConfirmDeleteId(null)}
                                                        className="px-2 py-0.5 text-[11px] font-medium rounded text-gray-600 dark:text-gray-300 hover:bg-gray-200/70 dark:hover:bg-gray-700 transition-colors"
                                                    >
                                                        Cancel
                                                    </button>
                                                </div>
                                            </div>
                                        )}

                                        {(prop['Status'] || prop['Property Type']) && (
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                {prop['Status'] && (
                                                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 border border-blue-200/70 dark:border-blue-800/70">
                                                        {prop['Status']}
                                                    </span>
                                                )}
                                                {prop['Property Type'] && (
                                                    <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300">
                                                        {prop['Property Type']}
                                                    </span>
                                                )}
                                            </div>
                                        )}

                                        {(prop['Bedrooms'] !== null && prop['Bedrooms'] !== undefined && prop['Bedrooms'] !== '' ||
                                            prop['Bathrooms'] !== null && prop['Bathrooms'] !== undefined && prop['Bathrooms'] !== '' ||
                                            prop['Living Square Feet'] !== null && prop['Living Square Feet'] !== undefined && prop['Living Square Feet'] !== '' ||
                                            prop['Year Built'] !== null && prop['Year Built'] !== undefined && prop['Year Built'] !== '') && (
                                            <div className="flex flex-wrap items-center gap-3 text-[11px] text-gray-600 dark:text-gray-300">
                                                {prop['Bedrooms'] !== null && prop['Bedrooms'] !== undefined && prop['Bedrooms'] !== '' && (
                                                    <span className="flex items-center gap-1">
                                                        <BedDouble size={12} className="text-gray-400" />
                                                        {prop['Bedrooms']} bd
                                                    </span>
                                                )}
                                                {prop['Bathrooms'] !== null && prop['Bathrooms'] !== undefined && prop['Bathrooms'] !== '' && (
                                                    <span className="flex items-center gap-1">
                                                        <Bath size={12} className="text-gray-400" />
                                                        {prop['Bathrooms']} ba
                                                    </span>
                                                )}
                                                {prop['Living Square Feet'] !== null && prop['Living Square Feet'] !== undefined && prop['Living Square Feet'] !== '' && (
                                                    <span className="flex items-center gap-1">
                                                        <Ruler size={12} className="text-gray-400" />
                                                        {Number(prop['Living Square Feet']).toLocaleString()} sqft
                                                    </span>
                                                )}
                                                {prop['Year Built'] !== null && prop['Year Built'] !== undefined && prop['Year Built'] !== '' && (
                                                    <span className="flex items-center gap-1" title="Year Built">
                                                        <Calendar size={12} className="text-gray-400" />
                                                        {prop['Year Built']}
                                                    </span>
                                                )}
                                            </div>
                                        )}

                                        {((!Number.isNaN(estVal) && estVal > 0) ||
                                            hasEqPct ||
                                            (!Number.isNaN(estOffer) && estOffer > 0)) && (
                                            <div className="flex flex-wrap items-stretch gap-x-3.5 gap-y-1.5 pt-1.5 border-t border-gray-100 dark:border-gray-800/80">
                                                <div className="shrink-0 flex flex-col justify-between">
                                                    <div className="text-[10px] leading-tight text-gray-400 uppercase font-semibold whitespace-nowrap">Est. Value</div>
                                                    <div className="text-xs font-bold text-gray-900 dark:text-white font-mono whitespace-nowrap">
                                                        {!Number.isNaN(estVal) && estVal > 0 ? formatCurrency(estVal) : '—'}
                                                    </div>
                                                </div>
                                                <div className="shrink-0 flex flex-col justify-between">
                                                    <div className="text-[10px] leading-tight text-gray-400 uppercase font-semibold whitespace-nowrap">My Est. Offer</div>
                                                    <div className="text-xs font-bold text-blue-600 dark:text-blue-400 font-mono whitespace-nowrap">
                                                        {!Number.isNaN(estOffer) && estOffer > 0 ? formatCurrency(estOffer) : '—'}
                                                    </div>
                                                </div>
                                                <div className="min-w-0 flex flex-col justify-between">
                                                    <div className="text-[10px] leading-tight text-gray-400 uppercase font-semibold whitespace-nowrap">Est. Equity</div>
                                                    <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400 font-mono whitespace-nowrap">
                                                        {eqPctDisplay}
                                                    </div>
                                                </div>
                                            </div>
                                        )}

                                        <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-gray-100 dark:border-gray-800/80">
                                            {(() => {
                                                const smsAttemptsCount = normalizeTextMessageTrackerLogs(prop['Text Message Tracker'], prop).length;
                                                const callTrackerLogs = normalizePhoneCallTrackerLogs(prop['Phone Call Tracker'], prop);
                                                const hasAnySmsSent = smsAttemptsCount > 0;
                                                const hasAnyCalled = callTrackerLogs.some(
                                                    (entry) => !isPhoneStatusCallTrackerEntry(entry)
                                                );
                                                const callAttemptsCount = hasAnyCalled ? callTrackerLogs.length : 0;
                                                return ownerName || hasOwnerPhone || hasAnySmsSent || hasAnyCalled ? (
                                                <div className="flex flex-col gap-1 min-w-0">
                                                    {ownerName && (
                                                        <div className="flex items-center gap-1.5 text-[11px] text-gray-500 dark:text-gray-400 min-w-0">
                                                            <User size={12} className="shrink-0 text-gray-400" />
                                                            <span className="truncate">{ownerName}</span>
                                                        </div>
                                                    )}
                                                    {(hasOwnerPhone || hasAnySmsSent || hasAnyCalled) && (
                                                        <div className="flex flex-wrap items-center gap-1.5">
                                                            {hasOwnerPhone && (
                                                                <span
                                                                    className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-400 border border-emerald-300 dark:border-emerald-700/80 shrink-0"
                                                                    title="Phone Number Found"
                                                                >
                                                                    <Phone size={9} />
                                                                </span>
                                                            )}
                                                            {hasAnySmsSent && (
                                                                <span
                                                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700/80 text-[9px] font-bold shrink-0"
                                                                    title={`${smsAttemptsCount} Text Message Attempt${smsAttemptsCount === 1 ? '' : 's'}`}
                                                                >
                                                                    <MessageSquare size={9} />
                                                                    <span className="tabular-nums">{smsAttemptsCount}</span>
                                                                    <span>SMS Sent</span>
                                                                </span>
                                                            )}
                                                            {hasAnyCalled && (
                                                                <span
                                                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-transparent text-emerald-600 dark:text-emerald-400 border border-emerald-500 dark:border-emerald-500/80 text-[9px] font-bold shrink-0"
                                                                    title={`${callAttemptsCount} Called Attempt${callAttemptsCount === 1 ? '' : 's'}`}
                                                                >
                                                                    <PhoneCall size={9} />
                                                                    <span className="tabular-nums">{callAttemptsCount}</span>
                                                                    <span>Called</span>
                                                                </span>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                                ) : (
                                                    <div />
                                                );
                                            })()}
                                            <button
                                                type="button"
                                                disabled={togglingInterestedId === prop.id}
                                                onClick={async (e) => {
                                                    e.stopPropagation();
                                                    try {
                                                        await handleToggleInterested(prop);
                                                    } catch (err: any) {
                                                        setPropertiesError(err?.message || "Failed to update I'm Interested status.");
                                                    }
                                                }}
                                                className={`px-2 py-1 rounded-lg text-[11px] font-semibold border flex items-center gap-1 shrink-0 transition-colors disabled:opacity-60 ${
                                                    isFlagTrue(prop['Interested'])
                                                        ? 'bg-amber-50 dark:bg-amber-900/30 border-amber-300 dark:border-amber-700/80 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50'
                                                        : 'bg-gray-50 dark:bg-gray-800/80 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
                                                }`}
                                                title={isFlagTrue(prop['Interested']) ? "Remove from I'm Interested" : "Mark as I'm Interested"}
                                            >
                                                {togglingInterestedId === prop.id ? (
                                                    <Loader2 size={11} className="animate-spin" />
                                                ) : (
                                                    <Star
                                                        size={11}
                                                        className={
                                                            isFlagTrue(prop['Interested'])
                                                                ? 'fill-amber-400 text-amber-500 dark:text-amber-400'
                                                                : 'text-gray-400'
                                                        }
                                                    />
                                                )}
                                                <span>I&apos;m Interested</span>
                                            </button>
                                        </div>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </aside>
            </div>

            {/* Off-Market Property Review / Edit Modal */}
            {selectedProperty && (
                <OffMarketPropertyModal
                    property={selectedProperty}
                    initialTemplates={textTemplates}
                    onSaveTemplates={handleSaveTextMessageTemplates}
                    initialQuickNotes={quickNoteOptions}
                    onSaveQuickNotes={handleSaveQuickNoteOptions}
                    onPropertyUpdated={(saved) => {
                        setOffMarketProperties((prev) =>
                            prev.map((p) => (p.id === saved.id ? saved : p))
                        );
                        setSelectedProperty((prev) =>
                            prev && prev.id === saved.id ? saved : prev
                        );
                    }}
                    onClose={() => setSelectedProperty(null)}
                    onSave={handleSaveProperty}
                    onDelete={selectedProperty.id > 0 ? handleDeleteProperty : undefined}
                    onMoveToNotInterested={
                        selectedProperty.id > 0 ? handleMoveToNotInterested : undefined
                    }
                    onMoveToOwnerInterested={
                        selectedProperty.id > 0 ? handleMoveToOwnerInterested : undefined
                    }
                    onMoveToOwnerNotInterested={
                        selectedProperty.id > 0 ? handleMoveToOwnerNotInterested : undefined
                    }
                    onRestore={selectedProperty.id > 0 ? handleRestoreProperty : undefined}
                    onToggleInterested={
                        selectedProperty.id > 0 ? handleToggleInterested : undefined
                    }
                    onAddToPipeline={
                        selectedProperty.id > 0
                            ? async (dealOverrides) => {
                                  await handleAddDeal(dealOverrides);
                              }
                            : undefined
                    }
                    onAddToList={selectedProperty.id > 0 ? handleOpenAddToList : undefined}
                    onLocateOnMap={handleLocateProperty}
                    onNavigate={
                        selectedProperty.id > 0
                            ? (dir) => {
                                  if (selectedIndex === -1) return;
                                  const nextIdx =
                                      dir === 'next' ? selectedIndex + 1 : selectedIndex - 1;
                                  if (nextIdx >= 0 && nextIdx < filteredProperties.length) {
                                      setSelectedProperty(filteredProperties[nextIdx]);
                                  }
                              }
                            : undefined
                    }
                    hasPrevious={selectedIndex > 0}
                    hasNext={selectedIndex !== -1 && selectedIndex < filteredProperties.length - 1}
                />
            )}

            {/* Off-Market Properties Custom Lists Manager Modal */}
            {isListsModalOpen && (
                <OffMarketPropertiesListModal
                    properties={offMarketProperties}
                    customLists={customLists}
                    onCreateList={handleCreateCustomList}
                    onDeleteList={handleDeleteCustomList}
                    onUpdatePropertyLists={handleUpdatePropertyLists}
                    onSelectProperty={(prop) => openPropertyRecord(prop)}
                    isOccluded={Boolean(selectedProperty || listTargetProperty)}
                    onClose={() => setIsListsModalOpen(false)}
                />
            )}

            {/* Add To List Picker Modal */}
            {listTargetProperty && (
                <OffMarketPropertiesListModal
                    properties={offMarketProperties}
                    customLists={customLists}
                    onCreateList={handleCreateCustomList}
                    onDeleteList={handleDeleteCustomList}
                    onUpdatePropertyLists={handleUpdatePropertyLists}
                    onSelectProperty={(prop) => openPropertyRecord(prop)}
                    targetProperty={listTargetProperty}
                    onClearTargetProperty={() => {
                        setListTargetProperty(null);
                        setSelectedProperty(null);
                        setIsListsModalOpen(true);
                    }}
                    onClose={() => setListTargetProperty(null)}
                />
            )}

            {/* Bulk CSV / Excel Importer Modal */}
            {isImportModalOpen && (
                <ImportOffMarketPropertiesModal
                    existingProperties={offMarketProperties}
                    onClose={() => setIsImportModalOpen(false)}
                    onImportComplete={(imported) => {
                        if (imported.length > 0) {
                            setOffMarketProperties((prev) => [...imported, ...prev]);
                            setIsListOpen(true);
                        } else {
                            fetchOffMarketProperties();
                        }
                    }}
                />
            )}
        </div>
    );
};

interface DFDMapContentProps {
    handleAddDeal: (overrides?: Partial<Deal>) => Promise<void> | void;
    onAddPropertyToList: (
        target: MapPropertyListTarget,
        addressDetails: MapAddressDetails
    ) => Promise<{ action: 'created' | 'updated'; property: OffMarketProperty }>;
    searchQuery: string | null;
    onSearchHandled: () => void;
    locateRequest: { address: string; id: number } | null;
    onLocateHandled: () => void;
}

const DFDMapContent = ({
    handleAddDeal,
    onAddPropertyToList,
    searchQuery,
    onSearchHandled,
    locateRequest,
    onLocateHandled,
}: DFDMapContentProps) => {
    const map = useMap();
    const geocodingLib = useMapsLibrary('geocoding');
    const [locatedPinRef, locatedPinMarker] = useAdvancedMarkerRef();
    const [userLocation, setUserLocation] = useState<{ lat: number; lng: number }>({ lat: 33.7490, lng: -84.3880 }); // Atlanta default
    const [clickedLocation, setClickedLocation] = useState<{ lat: number; lng: number } | null>(null);
    const [selectedAddress, setSelectedAddress] = useState('');
    const [selectedAddressDetails, setSelectedAddressDetails] = useState<MapAddressDetails | null>(null);
    const [locatedPin, setLocatedPin] = useState<{
        position: { lat: number; lng: number };
        address: string;
        details?: MapAddressDetails;
    } | null>(null);
    const [isLocatedPinInfoOpen, setIsLocatedPinInfoOpen] = useState(false);
    const [savingListTarget, setSavingListTarget] = useState<MapPropertyListTarget | null>(null);
    const [popupActionError, setPopupActionError] = useState<string | null>(null);
    const [hasLocated, setHasLocated] = useState(false);
    const [isLocating, setIsLocating] = useState(false);
    const [locationMethod, setLocationMethod] = useState<'gps' | 'ip' | 'default' | null>(null);
    const [statusMessage, setStatusMessage] = useState<string | null>(null);
    const [showGpsHelp, setShowGpsHelp] = useState(false);
    const [showLocationPrompt, setShowLocationPrompt] = useState(() => {
        return localStorage.getItem('dfd_location_prompt_seen') !== 'true';
    });
    const [customZipInput, setCustomZipInput] = useState('');

    // Fallback handler when browser geolocation fails or is denied
    const fallbackToAtlanta = (reason?: string) => {
        const savedLoc = localStorage.getItem('dfd_home_location');
        let initialPos = { lat: 33.7490, lng: -84.3880 }; // Atlanta GA
        let locName = 'Atlanta, GA';
        if (savedLoc) {
            try {
                const parsed = JSON.parse(savedLoc);
                if (parsed.lat && parsed.lng) {
                    initialPos = { lat: parsed.lat, lng: parsed.lng };
                    if (parsed.name) locName = parsed.name;
                }
            } catch (e) {
                console.warn('Failed to parse saved location');
            }
        }
        setUserLocation(initialPos);
        setHasLocated(true);
        setLocationMethod('default');
        setStatusMessage(reason || `Centered on ${locName}`);
        if (map) {
            map.panTo(initialPos);
            map.setZoom(13);
        }
        setTimeout(() => setStatusMessage(null), 6000);
    };

    const locateUser = useCallback(() => {
        setIsLocating(true);
        setStatusMessage('Detecting current location...');

        if (!navigator.geolocation) {
            fallbackToAtlanta('Browser geolocation unavailable. Defaulted to Atlanta, GA');
            setIsLocating(false);
            return;
        }

        const handleSuccess = (position: GeolocationPosition) => {
            const pos = {
                lat: position.coords.latitude,
                lng: position.coords.longitude
            };
            setUserLocation(pos);
            setHasLocated(true);
            setLocationMethod('gps');
            setIsLocating(false);
            setStatusMessage('GPS Location detected!');
            setTimeout(() => setStatusMessage(null), 4000);

            if (map) {
                map.panTo(pos);
                map.setZoom(15);
            }
        };

        // Primary attempt: high accuracy with 10s timeout
        navigator.geolocation.getCurrentPosition(
            handleSuccess,
            (primaryError) => {
                console.warn('High accuracy geolocation attempt failed, trying low accuracy fallback:', primaryError);
                // Fallback attempt: low accuracy with 15s timeout and 1 minute cache
                navigator.geolocation.getCurrentPosition(
                    handleSuccess,
                    (fallbackError) => {
                        console.warn('Geolocation fallback failed:', fallbackError);
                        fallbackToAtlanta('GPS permission denied or unavailable. Centered on Atlanta, GA');
                        setIsLocating(false);
                    },
                    {
                        enableHighAccuracy: false,
                        timeout: 15000,
                        maximumAge: 60000
                    }
                );
            },
            {
                enableHighAccuracy: true,
                timeout: 10000,
                maximumAge: 30000
            }
        );
    }, [map]);

    // Handle search query from PageNavBar
    useEffect(() => {
        if (searchQuery && geocodingLib) {
            const geocoder = new geocodingLib.Geocoder();
            geocoder.geocode({ address: searchQuery }, (results, status) => {
                if (status === 'OK' && results && results[0]) {
                    const loc = results[0].geometry.location;
                    const latLng = { lat: loc.lat(), lng: loc.lng() };
                    if (map) {
                        map.panTo(latLng);
                        map.setZoom(16);
                    }
                    setClickedLocation(latLng);
                    setSelectedAddress(results[0].formatted_address);
                    setSelectedAddressDetails(extractAddressDetailsFromGeocoderResult(results[0]));
                    setPopupActionError(null);
                } else {
                    setStatusMessage(`No results found for "${searchQuery}"`);
                    setTimeout(() => setStatusMessage(null), 4000);
                }
                onSearchHandled();
            });
        }
    }, [searchQuery, geocodingLib, map, onSearchHandled]);

    // Handle "Locate on Map" button from Off-Market Properties list or modal
    useEffect(() => {
        if (locateRequest && geocodingLib) {
            const geocoder = new geocodingLib.Geocoder();
            geocoder.geocode({ address: locateRequest.address }, (results, status) => {
                if (status === 'OK' && results && results[0]) {
                    const loc = results[0].geometry.location;
                    const latLng = { lat: loc.lat(), lng: loc.lng() };
                    if (map) {
                        map.panTo(latLng);
                        map.setZoom(16);
                    }
                    setClickedLocation(null);
                    setSelectedAddress('');
                    setSelectedAddressDetails(null);
                    setPopupActionError(null);
                    setLocatedPin({
                        position: latLng,
                        address: results[0].formatted_address || locateRequest.address,
                        details: extractAddressDetailsFromGeocoderResult(results[0], locateRequest.address),
                    });
                    setIsLocatedPinInfoOpen(false);
                } else {
                    setStatusMessage(`No results found for "${locateRequest.address}"`);
                    setTimeout(() => setStatusMessage(null), 4000);
                }
                onLocateHandled();
            });
        }
    }, [locateRequest, geocodingLib, map, onLocateHandled]);

    useEffect(() => {
        const el = locatedPinMarker?.element;
        if (!el) return;
        const handleMouseEnter = () => {
            setPopupActionError(null);
            setIsLocatedPinInfoOpen(true);
        };
        el.addEventListener('mouseenter', handleMouseEnter);
        return () => {
            el.removeEventListener('mouseenter', handleMouseEnter);
        };
    }, [locatedPinMarker]);

    const handleMapClick = async (e: any) => {
        if (!e.detail || !e.detail.latLng) return;
        const latLng = e.detail.latLng;
        setIsLocatedPinInfoOpen(false);
        setPopupActionError(null);
        setClickedLocation(latLng);
        setSelectedAddress('Loading address...');
        setSelectedAddressDetails(null);
        
        if (geocodingLib) {
            const geocoder = new geocodingLib.Geocoder();
            try {
                const response = await geocoder.geocode({ location: latLng });
                if (response.results && response.results[0]) {
                    setSelectedAddress(response.results[0].formatted_address);
                    setSelectedAddressDetails(extractAddressDetailsFromGeocoderResult(response.results[0]));
                } else {
                    setSelectedAddress('Unknown Address');
                    setSelectedAddressDetails(null);
                }
            } catch (error) {
                console.error("Geocoding failed", error);
                setSelectedAddress('Unknown Address');
                setSelectedAddressDetails(null);
            }
        }
    };

    const handleAddToPipeline = (type: 'mls' | 'off-market' | 'dfd', addressOverride?: string) => {
        handleAddDeal({ address: addressOverride ?? selectedAddress, pipelineType: type });
        setClickedLocation(null);
        setSelectedAddress('');
        setSelectedAddressDetails(null);
        setIsLocatedPinInfoOpen(false);
        setPopupActionError(null);
    };

    const MAP_LIST_LABELS: Record<MapPropertyListTarget, string> = {
        'property-pool': 'Property Pool',
        'interested': "I'm Interested",
        'not-interested': "I'm Not Interested",
        'owner-interested': 'Owner Interested',
        'owner-not-interested': 'Owner Not Interested',
        'trash': 'Trash',
    };

    const handleSelectPropertyListAction = async (
        target: MapPropertyListTarget,
        addressOverride?: string,
        detailsOverride?: MapAddressDetails
    ) => {
        const address = (addressOverride ?? selectedAddress).trim();
        const details: MapAddressDetails = detailsOverride ||
            selectedAddressDetails || {
                formattedAddress: address,
            };

        setSavingListTarget(target);
        setPopupActionError(null);
        try {
            const result = await onAddPropertyToList(target, {
                ...details,
                formattedAddress: details.formattedAddress || address,
            });
            setClickedLocation(null);
            setSelectedAddress('');
            setSelectedAddressDetails(null);
            setIsLocatedPinInfoOpen(false);
            const label = MAP_LIST_LABELS[target];
            setStatusMessage(
                result.action === 'updated'
                    ? `Moved property to ${label}`
                    : `Added property to ${label}`
            );
            setTimeout(() => setStatusMessage(null), 4000);
        } catch (err: any) {
            setPopupActionError(err?.message || 'Failed to save property to list.');
        } finally {
            setSavingListTarget(null);
        }
    };

    const renderSelectedPropertyModalContent = (
        address: string,
        addressOverride?: string,
        detailsOverride?: MapAddressDetails
    ) => {
        const isSaving = savingListTarget !== null;
        const listButtons: Array<{
            target: MapPropertyListTarget;
            label: string;
            className: string;
        }> = [
            {
                target: 'property-pool',
                label: 'Add to Property Pool',
                className: 'bg-indigo-600 hover:bg-indigo-700 text-white',
            },
            {
                target: 'interested',
                label: "Add to I'm Interested",
                className: 'bg-amber-600 hover:bg-amber-700 text-white',
            },
            {
                target: 'not-interested',
                label: "Add to I'm Not Interested",
                className: 'bg-orange-600 hover:bg-orange-700 text-white',
            },
            {
                target: 'owner-interested',
                label: 'Add to Owner Interested',
                className: 'bg-emerald-600 hover:bg-emerald-700 text-white',
            },
            {
                target: 'owner-not-interested',
                label: 'Add to Owner Not Interested',
                className: 'bg-purple-600 hover:bg-purple-700 text-white',
            },
            {
                target: 'trash',
                label: 'Add to Trash',
                className: 'bg-red-600 hover:bg-red-700 text-white',
            },
        ];

        return (
            <div className="p-4 bg-white dark:bg-gray-800 rounded shadow text-gray-900 dark:text-white max-w-sm">
                <h3 className="font-bold text-lg mb-2">Selected Property</h3>
                <p className="mb-3 text-sm text-gray-600 dark:text-gray-300">{address}</p>
                {popupActionError && (
                    <p className="mb-2 text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded px-2.5 py-1.5">
                        {popupActionError}
                    </p>
                )}
                <div className="flex flex-col gap-1.5">
                    <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => handleAddToPipeline('off-market', addressOverride)}
                        className="bg-blue-600 text-white px-4 py-2 rounded text-sm font-medium hover:bg-blue-700 transition disabled:opacity-60"
                    >
                        Add to Off-Market Pipeline
                    </button>
                    <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => handleAddToPipeline('mls', addressOverride)}
                        className="bg-green-600 text-white px-4 py-2 rounded text-sm font-medium hover:bg-green-700 transition disabled:opacity-60"
                    >
                        Add to MLS Pipeline
                    </button>
                    <div className="border-t border-gray-200 dark:border-gray-700 my-0.5" />
                    {listButtons.map((btn) => (
                        <button
                            key={btn.target}
                            type="button"
                            disabled={isSaving}
                            onClick={() =>
                                handleSelectPropertyListAction(
                                    btn.target,
                                    addressOverride,
                                    detailsOverride
                                )
                            }
                            className={`${btn.className} px-4 py-1.5 rounded text-sm font-medium transition flex items-center justify-center gap-1.5 disabled:opacity-60`}
                        >
                            {savingListTarget === btn.target && (
                                <Loader2 size={14} className="animate-spin shrink-0" />
                            )}
                            <span>{btn.label}</span>
                        </button>
                    ))}
                </div>
            </div>
        );
    };

    return (
        <>
            <Map
                defaultCenter={userLocation}
                defaultZoom={12}
                mapId="DFD_SCOUTER_MAP"
                gestureHandling="greedy"
                onClick={handleMapClick}
                options={{ mapTypeControl: true, streetViewControl: true, gestureHandling: 'greedy' }}
                style={{ width: '100%', height: '100%' }}
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            >
                {hasLocated && (
                    <AdvancedMarker position={userLocation} title={locationMethod === 'gps' ? "Your GPS Location" : "Approximate Location"}>
                        <Pin 
                            background={locationMethod === 'gps' ? "#4285F4" : "#EA4335"} 
                            glyphColor="#fff" 
                            borderColor="#1967d2" 
                        />
                    </AdvancedMarker>
                )}

                {locatedPin && (
                    <AdvancedMarker
                        ref={locatedPinRef}
                        position={locatedPin.position}
                        title={locatedPin.address}
                        onClick={() => {
                            setPopupActionError(null);
                            setIsLocatedPinInfoOpen(true);
                        }}
                    >
                        <Pin
                            background="#EA4335"
                            borderColor="#B31412"
                            glyphColor="#A50E0E"
                        />
                    </AdvancedMarker>
                )}

                {locatedPin && isLocatedPinInfoOpen && (
                    <InfoWindow
                        anchor={locatedPinMarker}
                        onCloseClick={() => {
                            setIsLocatedPinInfoOpen(false);
                            setPopupActionError(null);
                        }}
                    >
                        {renderSelectedPropertyModalContent(
                            locatedPin.address,
                            locatedPin.address,
                            locatedPin.details
                        )}
                    </InfoWindow>
                )}

                {clickedLocation && (
                    <InfoWindow
                        position={clickedLocation}
                        onCloseClick={() => {
                            setClickedLocation(null);
                            setPopupActionError(null);
                        }}
                    >
                        {renderSelectedPropertyModalContent(selectedAddress)}
                    </InfoWindow>
                )}
            </Map>

            {/* Location Prompt Modal */}
            {showLocationPrompt && (
                <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl p-6 max-w-md w-full shadow-2xl relative animate-fadeIn">
                        <div className="flex justify-center mb-4">
                            <div className="bg-blue-100 dark:bg-blue-900/50 p-4 rounded-full text-blue-600 dark:text-blue-400">
                                <MapPin size={32} />
                            </div>
                        </div>
                        <h3 className="text-xl font-bold text-gray-900 dark:text-white mb-2 text-center">
                            Enable Location Services
                        </h3>
                        <p className="text-sm text-gray-600 dark:text-gray-300 mb-6 text-center">
                            DealDesk needs your location to center the map on your local real estate market. 
                            By allowing GPS access, you can quickly find properties near you.
                        </p>
                        
                        <div className="flex flex-col gap-3">
                            <button
                                onClick={() => {
                                    localStorage.setItem('dfd_location_prompt_seen', 'true');
                                    setShowLocationPrompt(false);
                                    locateUser();
                                }}
                                className="w-full py-3 bg-blue-600 text-white rounded-xl text-sm font-semibold hover:bg-blue-700 transition shadow-lg shadow-blue-500/30 flex justify-center items-center gap-2"
                            >
                                <Locate size={18} />
                                Allow Location Access
                            </button>
                            <button
                                onClick={() => {
                                    localStorage.setItem('dfd_location_prompt_seen', 'true');
                                    setShowLocationPrompt(false);
                                    fallbackToAtlanta('Set to default market');
                                }}
                                className="w-full py-3 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 rounded-xl text-sm font-semibold hover:bg-gray-200 dark:hover:bg-gray-600 transition"
                            >
                                Skip for Now
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* GPS Instructions Modal */}
            {showGpsHelp && (
                <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
                    <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl p-6 max-w-md w-full shadow-2xl relative animate-fadeIn">
                        <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-2 flex items-center gap-2">
                            <Navigation className="text-blue-500" size={20} />
                            Enabling GPS Location Permissions
                        </h3>
                        <p className="text-xs text-gray-600 dark:text-gray-300 mb-4">
                            When hosted on Vercel or in an embedded browser/iframe, browser security requires explicit site location permission.
                        </p>
                        
                        <div className="space-y-3 text-xs text-gray-700 dark:text-gray-200 bg-gray-50 dark:bg-gray-900/50 p-3.5 rounded-xl border border-gray-200 dark:border-gray-700/80">
                            <div className="flex items-start gap-2.5">
                                <span className="font-bold text-blue-600 dark:text-blue-400 bg-blue-100 dark:bg-blue-900/50 w-5 h-5 rounded-full flex items-center justify-center shrink-0 text-[10px]">1</span>
                                <div>
                                    <strong>Click the Lock/Tune Icon:</strong> Next to the URL in your browser address bar (top left of screen).
                                </div>
                            </div>
                            <div className="flex items-start gap-2.5">
                                <span className="font-bold text-blue-600 dark:text-blue-400 bg-blue-100 dark:bg-blue-900/50 w-5 h-5 rounded-full flex items-center justify-center shrink-0 text-[10px]">2</span>
                                <div>
                                    <strong>Allow Location:</strong> Toggle <em>Location</em> or <em>Permissions</em> from <strong>Block</strong> to <strong>Allow</strong>.
                                </div>
                            </div>
                            <div className="flex items-start gap-2.5">
                                <span className="font-bold text-blue-600 dark:text-blue-400 bg-blue-100 dark:bg-blue-900/50 w-5 h-5 rounded-full flex items-center justify-center shrink-0 text-[10px]">3</span>
                                <div>
                                    <strong>Refresh the Page:</strong> Reload the app tab and click the blue <strong>Locate</strong> button again!
                                </div>
                            </div>
                        </div>

                        <div className="mt-5 flex gap-2 justify-end">
                            <button
                                onClick={() => setShowGpsHelp(false)}
                                className="px-4 py-2 bg-blue-600 text-white rounded-xl text-xs font-semibold hover:bg-blue-700 transition"
                            >
                                Got It
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Status Toast Banner */}
            {statusMessage && (
                <div className="absolute top-4 left-1/2 -translate-x-1/2 z-20 bg-gray-900/90 text-white text-xs px-4 py-2 rounded-full shadow-lg backdrop-blur flex items-center gap-2 border border-gray-700 animate-fadeIn">
                    {isLocating ? <Loader2 size={14} className="animate-spin text-blue-400" /> : <Navigation size={14} className="text-green-400" />}
                    <span>{statusMessage}</span>
                </div>
            )}
            
            {/* Custom Map Controls */}
            <MapControl position={ControlPosition.RIGHT_BOTTOM}>
                <div className="m-4 flex flex-col gap-2">
                    <button 
                        onClick={locateUser}
                        disabled={isLocating}
                        className={`p-3 rounded-full shadow-lg transition-all flex items-center justify-center ${
                            isLocating 
                                ? 'bg-blue-100 text-blue-600 dark:bg-blue-950 dark:text-blue-400 cursor-wait' 
                                : hasLocated 
                                    ? 'bg-blue-600 text-white hover:bg-blue-700' 
                                    : 'bg-white text-gray-700 hover:bg-gray-50 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700'
                        }`}
                        title="Locate Current Location"
                    >
                        {isLocating ? (
                            <Loader2 size={20} className="animate-spin" />
                        ) : (
                            <Locate size={20} />
                        )}
                    </button>
                </div>
            </MapControl>
        </>
    );
};

