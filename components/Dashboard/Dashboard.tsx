import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Deal, Agent, Buyer, User as UserType, ActivityLog, OffMarketProperty, DashboardWidgetItem, DashboardWidgetType, CustomDashboard } from '../../types';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Plus, PlusCircle, TrendingUp, TrendingDown, Briefcase, FileText, DollarSign, CheckCircle, MoreHorizontal, Pencil, Save, CopyPlus, RotateCcw, X, LayoutGrid, Users, ShieldCheck, Building2, Hammer, Repeat, ArrowUpRight, Star, MessageSquare, PhoneCall, MessagesSquare, PhoneOff, AlertTriangle, UserX, UserCheck, Ban } from 'lucide-react';
import { formatCurrency, generateId, timeAgo } from '../../services/utils';
import { POTENTIAL_STATUSES, UNDER_CONTRACT_STATUSES, DECLINED_STATUSES, CLOSED_STATUSES } from '../../constants';
import { RecentDealCard } from './RecentDealCard';
import { activityLogService } from '../../services/activityLogService';
import { api, supabase } from '../../services/api';
import { FreeFormWidgetFrame } from './FreeFormWidgetFrame';
import { AddWidgetDrawer } from './AddWidgetDrawer';
import { DashboardWidgetMeta, getDefaultDashboardWidgets, getWidgetMeta } from './dashboardWidgets';
import { BuyerDonutWidget } from './BuyerDonutWidget';
import { computeDispositionMetrics } from '../../shared/dashboardWidgetCatalog.mjs';
import { computeAcquisitionDashboardMetrics } from '../../shared/dashboardMetrics.mjs';

interface DashboardProps {
    currentUser: UserType | null;
    deals: Deal[];
    agents: Agent[];
    buyers: Buyer[];
    onEdit: (deal: Deal) => void;
    onUpdate: (id: string, updates: Partial<Deal>) => void;
    onDelete: (id: string) => void;
    onMove: (id: string, decision: string) => void;
    onAddDeal: () => void;
}

const CUSTOM_DASHBOARDS_STORAGE_KEY = 'azre_custom_dashboards_v1';
const UNSYNCED_DASHBOARDS_STORAGE_KEY = 'azre_unsynced_dashboards_v1';

const cloneWidgets = (items: DashboardWidgetItem[]): DashboardWidgetItem[] =>
    items.map((w) => ({ ...w }));

const WELCOME_MIGRATED_STORAGE_KEY = 'azre_welcome_widget_migrated_ids_v1';

const getWelcomeMigratedIds = (): Set<string> => {
    try {
        const raw = localStorage.getItem(WELCOME_MIGRATED_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
    } catch {
        return new Set();
    }
};

const markWelcomeMigratedId = (id: string) => {
    try {
        const set = getWelcomeMigratedIds();
        if (!set.has(id)) {
            set.add(id);
            localStorage.setItem(WELCOME_MIGRATED_STORAGE_KEY, JSON.stringify(Array.from(set)));
        }
    } catch {
        // Ignore storage errors
    }
};

const upgradeLegacyDefaultWidgets = (
    items: DashboardWidgetItem[],
    dashboardId?: string,
    isDefault?: boolean
): DashboardWidgetItem[] => {
    const migrated = dashboardId ? getWelcomeMigratedIds().has(dashboardId) : false;
    if (
        !migrated &&
        isDefault &&
        items.length > 0 &&
        !items.some((w) => w.widgetType === 'welcome-greeting') &&
        items.some((w) => w.id === 'w-total-deals' && w.y === 0)
    ) {
        return [
            {
                id: 'w-welcome-greeting',
                widgetType: 'welcome-greeting',
                x: 0,
                y: 0,
                width: 560,
                height: 84,
                zIndex: 1,
            },
            ...items.map((w) => ({
                ...w,
                y: w.y + 104,
                zIndex: (w.zIndex || 1) + 1,
            })),
        ];
    }
    return items;
};

const readLocalDashboards = (): CustomDashboard[] => {
    try {
        const raw = localStorage.getItem(CUSTOM_DASHBOARDS_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
};

const writeLocalDashboards = (dashboards: CustomDashboard[]) => {
    try {
        localStorage.setItem(CUSTOM_DASHBOARDS_STORAGE_KEY, JSON.stringify(dashboards));
    } catch {
        // Ignore storage quota errors
    }
};

const readUnsyncedDashboardState = (): { initialized: boolean; ids: Set<string> } => {
    try {
        const raw = localStorage.getItem(UNSYNCED_DASHBOARDS_STORAGE_KEY);
        if (raw === null) return { initialized: false, ids: new Set() };
        const parsed = JSON.parse(raw);
        return {
            initialized: true,
            ids: Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set(),
        };
    } catch {
        return { initialized: false, ids: new Set() };
    }
};

const writeUnsyncedDashboardIds = (ids: Set<string>) => {
    try {
        localStorage.setItem(UNSYNCED_DASHBOARDS_STORAGE_KEY, JSON.stringify(Array.from(ids)));
    } catch {
        // Ignore storage quota errors
    }
};

const markDashboardUnsynced = (id: string) => {
    if (!id) return;
    const { ids } = readUnsyncedDashboardState();
    ids.add(String(id));
    writeUnsyncedDashboardIds(ids);
};

const clearDashboardUnsynced = (id: string) => {
    if (!id) return;
    const { ids } = readUnsyncedDashboardState();
    ids.delete(String(id));
    writeUnsyncedDashboardIds(ids);
};

const getDashboardDedupeKey = (d: Pick<CustomDashboard, 'name' | 'is_default'>): string => {
    if (d.is_default) return '__default__';
    return `name:${String(d.name || '').trim().toLowerCase()}`;
};

let dashboardSyncInFlight: Promise<{ merged: CustomDashboard[]; remappedIds: Map<string, string> } | null> | null = null;
let inSessionActiveDashboardId: string | null = null;
let hasUserSelectedDashboardInSession = false;

type DashboardOffMarketProp = OffMarketProperty & Record<string, any>;

export const Dashboard: React.FC<DashboardProps> = ({ currentUser, deals, agents, buyers, onEdit, onUpdate, onDelete, onMove, onAddDeal }) => {
    const navigate = useNavigate();
    // Default Theme Images
    const DEFAULT_THEME_IMAGES = {
        totalDeals: 'https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?auto=format&fit=crop&q=80&w=800', // Skyscrapers/Business
        underContract: 'https://images.unsplash.com/photo-1556761175-5973dc0f32e7?auto=format&fit=crop&q=80&w=800', // Meeting/Signing
        potentialRevenue: 'https://images.unsplash.com/photo-1554224155-6726b3ff858f?auto=format&fit=crop&q=80&w=800', // Finance/Accounting
        closedDeals: 'https://images.unsplash.com/photo-1560518883-ce09059eeffa?auto=format&fit=crop&q=80&w=800' // Keys/Property
    };

    // Real Activity Feed & Metric Data Sources
    const [activities, setActivities] = useState<ActivityLog[]>([]);
    const [createLogs, setCreateLogs] = useState<ActivityLog[]>([]);
    const [loiLogs, setLoiLogs] = useState<ActivityLog[]>([]);
    const [ownerTextLogs, setOwnerTextLogs] = useState<ActivityLog[]>([]);
    const [ownerInterestLogs, setOwnerInterestLogs] = useState<ActivityLog[]>([]);
    const [offMarketUpdateLogs, setOffMarketUpdateLogs] = useState<ActivityLog[]>([]);
    const [offMarketProps, setOffMarketProps] = useState<DashboardOffMarketProp[]>([]);
    const [allUsers, setAllUsers] = useState<UserType[]>([]);
    const [selectedUserForLoi, setSelectedUserForLoi] = useState<string>(currentUser?.name || 'All');
    const [totalLoisTimeframe, setTotalLoisTimeframe] = useState<'today' | 'week' | 'month' | 'year'>('week');
    const [userLoisTimeframe, setUserLoisTimeframe] = useState<'today' | 'week' | 'month' | 'year'>('week');
    const [dealsAddedTimeframe, setDealsAddedTimeframe] = useState<'today' | 'week' | 'month' | 'year'>('week');
    const [listingsRemovedTimeframe, setListingsRemovedTimeframe] = useState<'today' | 'week' | 'month' | 'year'>('week');
    const [offersDeclinedTimeframe, setOffersDeclinedTimeframe] = useState<'today' | 'week' | 'month' | 'year'>('week');
    const [dealCanceledTimeframe, setDealCanceledTimeframe] = useState<'today' | 'week' | 'month' | 'year'>('week');

    const [totalAgentTextsTimeframe, setTotalAgentTextsTimeframe] = useState<'today' | 'week' | 'month' | 'year'>('week');
    const [userAgentTextsTimeframe, setUserAgentTextsTimeframe] = useState<'today' | 'week' | 'month' | 'year'>('week');
    const [agentConvosTimeframe, setAgentConvosTimeframe] = useState<'today' | 'week' | 'month' | 'year'>('week');
    const [selectedUserForAgentTexts, setSelectedUserForAgentTexts] = useState<string>(currentUser?.name || 'All');

    const [totalOwnerTextsTimeframe, setTotalOwnerTextsTimeframe] = useState<'today' | 'week' | 'month' | 'year'>('week');
    const [userOwnerTextsTimeframe, setUserOwnerTextsTimeframe] = useState<'today' | 'week' | 'month' | 'year'>('week');
    const [ownerConvosTimeframe, setOwnerConvosTimeframe] = useState<'today' | 'week' | 'month' | 'year'>('week');
    const [offMarketOutreachTimeframe, setOffMarketOutreachTimeframe] = useState<'today' | 'week' | 'month' | 'year'>('week');
    const [selectedUserForOwnerTexts, setSelectedUserForOwnerTexts] = useState<string>(currentUser?.name || 'All');

    const hasSetInitialUser = useRef(false);
    useEffect(() => {
        if (currentUser?.name && !hasSetInitialUser.current) {
            setSelectedUserForLoi(currentUser.name);
            setSelectedUserForAgentTexts(currentUser.name);
            setSelectedUserForOwnerTexts(currentUser.name);
            hasSetInitialUser.current = true;
        }
    }, [currentUser]);

    useEffect(() => {
        const fetchActivities = async () => {
            const logs = await activityLogService.getRecentActivity(20);
            setActivities(logs);

            const [createLogsData, dealCreatedLogsData, loiLogsData, ownerTextLogsData, ownerInterestLogsData, offMarketUpdateLogsData] = await Promise.all([
                activityLogService.getLogsByActionType('CREATE'),
                activityLogService.getLogsByActionType('DEAL_CREATED'),
                activityLogService.getLogsByActionType('LOI_SENT'),
                activityLogService.getLogsByActionType('OWNER_TEXT_SENT'),
                activityLogService.getLogsByActionType('OWNER_INTEREST_STATUS'),
                activityLogService.getLogsByActionType('UPDATE', 'OFF_MARKET_PROPERTY'),
            ]);
            setCreateLogs([...(createLogsData || []), ...(dealCreatedLogsData || [])]);
            setLoiLogs(loiLogsData);
            setOwnerTextLogs(ownerTextLogsData);
            setOwnerInterestLogs(ownerInterestLogsData || []);
            setOffMarketUpdateLogs(offMarketUpdateLogsData || []);

            try {
                const users = await api.load('Users') as UserType[];
                setAllUsers(users);
            } catch (e) {
                console.error("Failed to fetch users", e);
            }

            try {
                const PAGE_SIZE = 1000;
                const rows: DashboardOffMarketProp[] = [];
                const seenIds = new Set<number>();
                let from = 0;

                while (true) {
                    const { data, error } = await supabase
                        .from('OffMarketProperties')
                        .select('*')
                        .order('id', { ascending: false })
                        .range(from, from + PAGE_SIZE - 1);

                    if (error) {
                        throw error;
                    }

                    const pageRows = (data as any[]) || [];
                    for (const row of pageRows) {
                        if (!seenIds.has(row.id)) {
                            seenIds.add(row.id);
                            if (row.pluginArchivedAt == null) {
                                rows.push({ ...row });
                            }
                        }
                    }

                    if (pageRows.length < PAGE_SIZE) {
                        break;
                    }
                    from += pageRows.length;
                }

                setOffMarketProps(rows);
            } catch (e) {
                console.error("Failed to fetch OffMarketProperties metrics", e);
            }
        };
        fetchActivities();
        
        // Optional: Poll for updates every minute
        const interval = setInterval(fetchActivities, 60000);
        return () => clearInterval(interval);
    }, []);

    // Unified Acquisition Dashboard Metrics (shared calculation engine with Hosted MCP & REST APIs)
    const acquisitionMetrics = useMemo(() => {
        return computeAcquisitionDashboardMetrics({
            deals,
            agents,
            buyers,
            offMarketProps,
            activityLogs: [...activities, ...createLogs, ...ownerInterestLogs, ...offMarketUpdateLogs],
            loiLogs,
            ownerTextLogs,
            users: allUsers,
            timeframes: {
                default: dealsAddedTimeframe,
                dealsAdded: dealsAddedTimeframe,
                listingsRemoved: listingsRemovedTimeframe,
                offersDeclined: offersDeclinedTimeframe,
                dealCanceled: dealCanceledTimeframe,
                lois: totalLoisTimeframe,
                userLois: userLoisTimeframe,
                agentTexts: totalAgentTextsTimeframe,
                userAgentTexts: userAgentTextsTimeframe,
                agentConvos: agentConvosTimeframe,
                ownerTexts: totalOwnerTextsTimeframe,
                userOwnerTexts: userOwnerTextsTimeframe,
                ownerConvos: ownerConvosTimeframe,
                offMarketOutreach: offMarketOutreachTimeframe,
            },
            includeChart: true,
            recentDealsLimit: Math.max(deals.length, 50),
            upcomingTasksLimit: 20,
        });
    }, [
        deals,
        agents,
        buyers,
        offMarketProps,
        activities,
        createLogs,
        ownerInterestLogs,
        offMarketUpdateLogs,
        loiLogs,
        ownerTextLogs,
        allUsers,
        dealsAddedTimeframe,
        listingsRemovedTimeframe,
        offersDeclinedTimeframe,
        dealCanceledTimeframe,
        totalLoisTimeframe,
        userLoisTimeframe,
        totalAgentTextsTimeframe,
        userAgentTextsTimeframe,
        agentConvosTimeframe,
        totalOwnerTextsTimeframe,
        userOwnerTextsTimeframe,
        ownerConvosTimeframe,
        offMarketOutreachTimeframe,
    ]);

    const { kpis, chartData, recentDeals, upcomingTasks, timeframeMetrics } = acquisitionMetrics;
    const {
        dealsAddedCount,
        listingsRemovedCount,
        offersDeclinedCount,
        dealCanceledCount,
        totalLoisSent,
        loiSentByUser,
        totalAgentTextsSent,
        agentTextsSentByUser,
        agentConversationsCount,
        totalOwnerTextsSent,
        ownerTextsSentByUser,
        ownerConversationsCount,
        offMarketOutreach,
    } = timeframeMetrics;

    const [vettedBuyersStrategy, setVettedBuyersStrategy] = useState<'new-build' | 'renovation'>('new-build');

    const dispositionMetrics = useMemo(() => computeDispositionMetrics(buyers), [buyers]);

    const vettedBuyersByZipData = useMemo(
        () =>
            vettedBuyersStrategy === 'new-build'
                ? dispositionMetrics.vettedBuyersByZip.newBuild
                : dispositionMetrics.vettedBuyersByZip.renovation,
        [dispositionMetrics, vettedBuyersStrategy]
    );

    const dispositionBuyerMetrics = dispositionMetrics;

    const [vettedBuyersCardFilter, setVettedBuyersCardFilter] = useState<'all' | 'new-build' | 'reno'>('all');
    const [newBuildBuyersCardFilter, setNewBuildBuyersCardFilter] = useState<'all' | 'active'>('all');
    const [renovationBuyersCardFilter, setRenovationBuyersCardFilter] = useState<'all' | 'active'>('all');

    const buyerDonutBreakdowns = dispositionMetrics.donutBreakdowns;

    // --- Free-Form Dashboard Layout & Edit Mode State ---
    const [savedDashboards, setSavedDashboards] = useState<CustomDashboard[]>(() => readLocalDashboards());
    const [activeDashboardId, setActiveDashboardId] = useState<string>(() => {
        const local = readLocalDashboards();
        if (hasUserSelectedDashboardInSession && inSessionActiveDashboardId) {
            const match =
                local.find((d) => d.id === inSessionActiveDashboardId) ||
                (inSessionActiveDashboardId === 'default' ? local.find((d) => d.is_default) : undefined);
            if (match) return match.id;
            if (inSessionActiveDashboardId === 'default') return 'default';
        }
        const defaultDash = local.find((d) => d.is_default);
        return defaultDash ? defaultDash.id : 'default';
    });
    const [widgets, setWidgets] = useState<DashboardWidgetItem[]>(() => {
        const local = readLocalDashboards();
        const defaultDash = local.find((d) => d.is_default);
        const match =
            hasUserSelectedDashboardInSession && inSessionActiveDashboardId
                ? local.find((d) => d.id === inSessionActiveDashboardId) ||
                  (inSessionActiveDashboardId === 'default' ? defaultDash : undefined)
                : defaultDash;
        return match && Array.isArray(match.widgets)
            ? cloneWidgets(upgradeLegacyDefaultWidgets(match.widgets, match.id, match.is_default))
            : getDefaultDashboardWidgets();
    });
    const [preEditSnapshot, setPreEditSnapshot] = useState<DashboardWidgetItem[] | null>(null);
    const [isEditMode, setIsEditMode] = useState(false);
    const [isAddWidgetDrawerOpen, setIsAddWidgetDrawerOpen] = useState(false);
    const [isSaveAsModalOpen, setIsSaveAsModalOpen] = useState(false);
    const [saveAsName, setSaveAsName] = useState('');
    const [isAddDashboardModalOpen, setIsAddDashboardModalOpen] = useState(false);
    const [newDashboardName, setNewDashboardName] = useState('');
    const [dashboardToDelete, setDashboardToDelete] = useState<{ id: string; name: string } | null>(null);
    const [isDeletingDashboard, setIsDeletingDashboard] = useState(false);
    const [editingDashboardName, setEditingDashboardName] = useState('');
    const [preEditDashboardName, setPreEditDashboardName] = useState<string | null>(null);
    const [isRenamingTab, setIsRenamingTab] = useState(false);
    const [isSavingDashboard, setIsSavingDashboard] = useState(false);
    const [saveFeedback, setSaveFeedback] = useState<{ type: 'success' | 'warning'; text: string } | null>(null);
    const [selectedWidgetIds, setSelectedWidgetIds] = useState<string[]>([]);
    const [draggingWidgetIds, setDraggingWidgetIds] = useState<string[]>([]);
    const [primaryDraggingWidgetId, setPrimaryDraggingWidgetId] = useState<string | null>(null);
    const [marqueeBox, setMarqueeBox] = useState<{ x: number; y: number; width: number; height: number } | null>(null);

    const CANONICAL_CANVAS_WIDTH = 1200;
    const MIN_RESPONSIVE_CANVAS_WIDTH = 960;
    const canvasContainerRef = useRef<HTMLDivElement | null>(null);
    const canvasInnerRef = useRef<HTMLDivElement | null>(null);
    const [containerWidth, setContainerWidth] = useState<number>(CANONICAL_CANVAS_WIDTH);

    useEffect(() => {
        const el = canvasContainerRef.current;
        if (!el) return;

        const updateWidth = () => {
            const next = el.clientWidth;
            if (next > 0) setContainerWidth(next);
        };
        updateWidth();

        if (typeof ResizeObserver !== 'undefined') {
            const observer = new ResizeObserver((entries) => {
                for (const entry of entries) {
                    if (entry.contentRect.width > 0) {
                        setContainerWidth(entry.contentRect.width);
                    }
                }
            });
            observer.observe(el);
            return () => observer.disconnect();
        }

        window.addEventListener('resize', updateWidth);
        return () => window.removeEventListener('resize', updateWidth);
    }, []);

    const isEditModeRef = useRef(isEditMode);
    useEffect(() => {
        isEditModeRef.current = isEditMode;
    }, [isEditMode]);

    const activeDashboardIdRef = useRef(activeDashboardId);
    useEffect(() => {
        activeDashboardIdRef.current = activeDashboardId;
    }, [activeDashboardId]);

    const savedDashboardsRef = useRef(savedDashboards);
    useEffect(() => {
        savedDashboardsRef.current = savedDashboards;
    }, [savedDashboards]);

    const widgetsRef = useRef(widgets);
    useEffect(() => {
        widgetsRef.current = widgets;
    }, [widgets]);

    const selectedWidgetIdsRef = useRef(selectedWidgetIds);
    useEffect(() => {
        selectedWidgetIdsRef.current = selectedWidgetIds;
    }, [selectedWidgetIds]);

    const activeInteractionCleanupRef = useRef<(() => void) | null>(null);

    useEffect(() => {
        return () => {
            if (activeInteractionCleanupRef.current) {
                activeInteractionCleanupRef.current();
                activeInteractionCleanupRef.current = null;
            }
        };
    }, []);

    useEffect(() => {
        if (!isEditMode) return;
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && selectedWidgetIdsRef.current.length > 0) {
                setSelectedWidgetIds([]);
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isEditMode]);

    // Load shared custom dashboards from Supabase for all users and merge with any unsynced local drafts
    useEffect(() => {
        let cancelled = false;

        const runSerializedSync = async (): Promise<{ merged: CustomDashboard[]; remappedIds: Map<string, string> } | null> => {
            if (dashboardSyncInFlight) {
                return dashboardSyncInFlight;
            }

            const task = (async () => {
                const rawRemote = (await api.load('CustomDashboards')) as CustomDashboard[];
                if (!Array.isArray(rawRemote)) return null;

                const normalizedRemote: CustomDashboard[] = rawRemote
                    .filter((d) => d && d.id !== undefined && d.id !== null)
                    .map((d) => ({
                        ...d,
                        id: String(d.id),
                        widgets: Array.isArray(d.widgets) ? d.widgets : [],
                    }));

                // Deduplicate any auto-created duplicate rows in Supabase sharing the same dashboard name/default flag
                const remappedIds = new Map<string, string>();
                const remoteGroups = new Map<string, CustomDashboard[]>();
                for (const item of normalizedRemote) {
                    const key = getDashboardDedupeKey(item);
                    const group = remoteGroups.get(key) || [];
                    group.push(item);
                    remoteGroups.set(key, group);
                }

                const dedupedRemote: CustomDashboard[] = [];
                for (const group of remoteGroups.values()) {
                    if (group.length === 1) {
                        dedupedRemote.push(group[0]);
                        continue;
                    }
                    const sorted = [...group].sort((a, b) => {
                        const widgetDiff = (b.widgets?.length || 0) - (a.widgets?.length || 0);
                        if (widgetDiff !== 0) return widgetDiff;
                        const timeA = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
                        const timeB = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
                        if (timeB !== timeA) return timeB - timeA;
                        return String(a.id).localeCompare(String(b.id), undefined, { numeric: true });
                    });
                    const keeper = sorted[0];
                    dedupedRemote.push(keeper);

                    for (let i = 1; i < sorted.length; i++) {
                        const dup = sorted[i];
                        remappedIds.set(dup.id, keeper.id);
                        clearDashboardUnsynced(dup.id);
                        try {
                            await api.delete(dup.id, 'CustomDashboards');
                        } catch {
                            // Even if remote delete is blocked, keep it deduplicated locally
                        }
                    }
                }

                const local = readLocalDashboards();
                const remoteIds = new Set(dedupedRemote.map((d) => d.id));
                const remoteByKey = new Map<string, CustomDashboard>();
                dedupedRemote.forEach((d) => remoteByKey.set(getDashboardDedupeKey(d), d));

                const unsyncedState = readUnsyncedDashboardState();
                const nextUnsynced = new Set<string>(unsyncedState.ids);
                const syncedLocalReplacements = new Map<string, CustomDashboard>();

                // Sync only truly new unsynced local dashboards; never insert a second copy if a matching remote dashboard exists
                for (const localItem of local) {
                    if (!localItem || !localItem.id) continue;
                    const localId = String(localItem.id);
                    if (remoteIds.has(localId)) {
                        nextUnsynced.delete(localId);
                        continue;
                    }
                    const mappedDupId = remappedIds.get(localId);
                    if (mappedDupId) {
                        const keeper = dedupedRemote.find((d) => d.id === mappedDupId);
                        if (keeper) {
                            syncedLocalReplacements.set(localId, keeper);
                            remappedIds.set(localId, keeper.id);
                        }
                        nextUnsynced.delete(localId);
                        continue;
                    }

                    const key = getDashboardDedupeKey(localItem);
                    const existingRemote = remoteByKey.get(key);
                    if (existingRemote) {
                        const localTime = localItem.updatedAt ? new Date(localItem.updatedAt).getTime() : 0;
                        const remoteTime = existingRemote.updatedAt ? new Date(existingRemote.updatedAt).getTime() : 0;
                        const localWidgetsCount = Array.isArray(localItem.widgets) ? localItem.widgets.length : 0;
                        const remoteWidgetsCount = Array.isArray(existingRemote.widgets) ? existingRemote.widgets.length : 0;
                        const shouldUpdateExisting =
                            unsyncedState.ids.has(localId) &&
                            (localTime > remoteTime || (localWidgetsCount > 0 && remoteWidgetsCount === 0));

                        if (shouldUpdateExisting) {
                            try {
                                const updated = await api.save(
                                    { ...existingRemote, ...localItem, id: existingRemote.id },
                                    'CustomDashboards'
                                );
                                const normalized: CustomDashboard = {
                                    ...existingRemote,
                                    ...localItem,
                                    ...(updated || {}),
                                    id: String(updated?.id ?? existingRemote.id),
                                    widgets: Array.isArray(updated?.widgets) ? updated.widgets : localItem.widgets || [],
                                };
                                syncedLocalReplacements.set(localId, normalized);
                                remoteByKey.set(key, normalized);
                                nextUnsynced.delete(localId);
                                remappedIds.set(localId, normalized.id);
                                continue;
                            } catch {
                                nextUnsynced.add(localId);
                                continue;
                            }
                        }

                        syncedLocalReplacements.set(localId, existingRemote);
                        remappedIds.set(localId, existingRemote.id);
                        nextUnsynced.delete(localId);
                        continue;
                    }

                    const shouldTrySync = !unsyncedState.initialized || unsyncedState.ids.has(localId);
                    if (!shouldTrySync) continue;

                    try {
                        const saved = await api.save(localItem, 'CustomDashboards');
                        if (saved && saved.id !== undefined && saved.id !== null) {
                            const normalized: CustomDashboard = {
                                ...localItem,
                                ...saved,
                                id: String(saved.id),
                                widgets: Array.isArray(saved.widgets) ? saved.widgets : localItem.widgets || [],
                            };
                            syncedLocalReplacements.set(localId, normalized);
                            remoteIds.add(normalized.id);
                            remoteByKey.set(key, normalized);
                            remappedIds.set(localId, normalized.id);
                            nextUnsynced.delete(localId);
                            nextUnsynced.delete(normalized.id);
                        }
                    } catch {
                        nextUnsynced.add(localId);
                    }
                }

                writeUnsyncedDashboardIds(nextUnsynced);

                const mergedByKey = new Map<string, CustomDashboard>();
                dedupedRemote.forEach((d) => {
                    mergedByKey.set(getDashboardDedupeKey(d), d);
                });

                local.forEach((d) => {
                    if (!d || !d.id) return;
                    const localId = String(d.id);
                    const replaced = syncedLocalReplacements.get(localId);
                    if (replaced) {
                        mergedByKey.set(getDashboardDedupeKey(replaced), replaced);
                        markWelcomeMigratedId(replaced.id);
                    } else if (nextUnsynced.has(localId) || dedupedRemote.length === 0) {
                        const key = getDashboardDedupeKey(d);
                        if (!mergedByKey.has(key)) {
                            mergedByKey.set(key, { ...d, id: localId });
                        }
                    }
                });

                const merged = Array.from(mergedByKey.values());
                writeLocalDashboards(merged);
                return { merged, remappedIds };
            })().finally(() => {
                if (dashboardSyncInFlight === task) {
                    dashboardSyncInFlight = null;
                }
            });

            dashboardSyncInFlight = task;
            return task;
        };

        const loadDashboards = async () => {
            try {
                const outcome = await runSerializedSync();
                if (cancelled || !outcome || outcome.merged.length === 0) return;

                const { merged, remappedIds } = outcome;
                const currentActiveId = activeDashboardIdRef.current;
                const resolvedActiveId = remappedIds.get(currentActiveId) || currentActiveId;

                setSavedDashboards(merged);

                if (!isEditModeRef.current) {
                    const defaultDash = merged.find((d) => d.is_default);
                    const active = hasUserSelectedDashboardInSession
                        ? merged.find((d) => d.id === resolvedActiveId) || defaultDash || merged[0]
                        : defaultDash || merged[0];
                    if (active && Array.isArray(active.widgets)) {
                        setWidgets(cloneWidgets(upgradeLegacyDefaultWidgets(active.widgets, active.id, active.is_default)));
                        setActiveDashboardId(active.id);
                    }
                } else if (resolvedActiveId !== currentActiveId) {
                    setActiveDashboardId(resolvedActiveId);
                }
            } catch (err) {
                console.warn('Could not load CustomDashboards from Supabase, using local cache:', err);
            }
        };

        loadDashboards();
        return () => {
            cancelled = true;
        };
    }, [currentUser?.id, currentUser?.organization_id]);

    useEffect(() => {
        inSessionActiveDashboardId = activeDashboardId;
    }, [activeDashboardId]);

    const showFeedback = (type: 'success' | 'warning', text: string) => {
        setSaveFeedback({ type, text });
        setTimeout(() => {
            setSaveFeedback((prev) => (prev?.text === text ? null : prev));
        }, 4500);
    };

    const getDashboardTabName = (dashboardId: string): string => {
        const found =
            savedDashboards.find((d) => d.id === dashboardId) ||
            (dashboardId === 'default' ? savedDashboards.find((d) => d.is_default) : undefined);
        if (found) {
            return found.is_default && (!found.name || found.name === 'Default Dashboard')
                ? 'Acquisitions Dashboard'
                : found.name;
        }
        return 'Acquisitions Dashboard';
    };

    const clearWidgetSelectionState = () => {
        if (activeInteractionCleanupRef.current) {
            activeInteractionCleanupRef.current();
            activeInteractionCleanupRef.current = null;
        }
        setSelectedWidgetIds([]);
        setDraggingWidgetIds([]);
        setPrimaryDraggingWidgetId(null);
        setMarqueeBox(null);
    };

    const handleSelectDashboard = (dashboardId: string) => {
        hasUserSelectedDashboardInSession = true;
        inSessionActiveDashboardId = dashboardId;
        clearWidgetSelectionState();
        setPreEditSnapshot(null);
        setPreEditDashboardName(null);
        setEditingDashboardName('');
        setIsRenamingTab(false);
        setIsAddWidgetDrawerOpen(false);
        setIsEditMode(false);
        setActiveDashboardId(dashboardId);
        if (dashboardId === 'default') {
            const defaultSaved = savedDashboards.find((d) => d.is_default);
            setWidgets(
                defaultSaved
                    ? cloneWidgets(upgradeLegacyDefaultWidgets(defaultSaved.widgets, defaultSaved.id, defaultSaved.is_default))
                    : getDefaultDashboardWidgets()
            );
            return;
        }
        const target = savedDashboards.find((d) => d.id === dashboardId);
        if (target && Array.isArray(target.widgets)) {
            setWidgets(cloneWidgets(upgradeLegacyDefaultWidgets(target.widgets, target.id, target.is_default)));
        }
    };

    const handleEnterEditMode = () => {
        const currentName = getDashboardTabName(activeDashboardId);
        clearWidgetSelectionState();
        setPreEditSnapshot(cloneWidgets(widgets));
        setPreEditDashboardName(currentName);
        setEditingDashboardName(currentName);
        setIsRenamingTab(false);
        setIsEditMode(true);
    };

    const handleCancelEditMode = () => {
        clearWidgetSelectionState();
        if (preEditSnapshot) {
            setWidgets(cloneWidgets(preEditSnapshot));
        }
        setPreEditSnapshot(null);
        setPreEditDashboardName(null);
        setEditingDashboardName('');
        setIsRenamingTab(false);
        setIsAddWidgetDrawerOpen(false);
        setIsEditMode(false);
    };

    const handleResetToDefaultLayout = () => {
        clearWidgetSelectionState();
        setWidgets(getDefaultDashboardWidgets());
    };

    const handleUpdateWidget = (id: string, patch: Partial<DashboardWidgetItem>) => {
        setWidgets((prev) => prev.map((w) => (w.id === id ? { ...w, ...patch } : w)));
    };

    const handleBringToFront = (id: string) => {
        setWidgets((prev) => {
            const maxZ = prev.reduce((max, w) => Math.max(max, w.zIndex || 1), 1);
            const target = prev.find((w) => w.id === id);
            if (!target || target.zIndex === maxZ) return prev;
            return prev.map((w) => (w.id === id ? { ...w, zIndex: maxZ + 1 } : w));
        });
    };

    const handleBringGroupToFront = (ids: string[]) => {
        if (ids.length <= 1) {
            if (ids[0]) handleBringToFront(ids[0]);
            return;
        }
        const idSet = new Set(ids);
        setWidgets((prev) => {
            const selected = prev.filter((w) => idSet.has(w.id));
            const unselected = prev.filter((w) => !idSet.has(w.id));
            if (selected.length === 0 || unselected.length === 0) return prev;

            const maxUnselectedZ = unselected.reduce((max, w) => Math.max(max, w.zIndex || 1), 0);
            const minSelectedZ = selected.reduce((min, w) => Math.min(min, w.zIndex || 1), Infinity);
            if (minSelectedZ > maxUnselectedZ) return prev;

            const sortedSelected = [...selected].sort((a, b) => (a.zIndex || 1) - (b.zIndex || 1));
            const nextZById = new Map<string, number>();
            sortedSelected.forEach((w, idx) => {
                nextZById.set(w.id, maxUnselectedZ + idx + 1);
            });
            return prev.map((w) => (nextZById.has(w.id) ? { ...w, zIndex: nextZById.get(w.id)! } : w));
        });
    };

    const handleStartWidgetDrag = (draggedId: string, e: React.PointerEvent<HTMLDivElement>) => {
        if (!isEditModeRef.current || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();

        if (activeInteractionCleanupRef.current) {
            activeInteractionCleanupRef.current();
            activeInteractionCleanupRef.current = null;
        }

        const isModifierHeld = e.shiftKey || e.metaKey || e.ctrlKey;
        const currentSelected = selectedWidgetIdsRef.current;
        const currentWidgets = widgetsRef.current;

        let activeSelectedIds: string[];
        if (isModifierHeld) {
            activeSelectedIds = currentSelected.includes(draggedId)
                ? currentSelected
                : [...currentSelected, draggedId];
        } else if (currentSelected.includes(draggedId) && currentSelected.length > 1) {
            activeSelectedIds = currentSelected;
        } else {
            activeSelectedIds = [draggedId];
            setSelectedWidgetIds([draggedId]);
        }

        const movingSet = new Set(activeSelectedIds);
        const initialPositions = new Map<string, { x: number; y: number }>();
        let minStartX = Infinity;
        let minStartY = Infinity;

        for (const w of currentWidgets) {
            if (!movingSet.has(w.id)) continue;
            initialPositions.set(w.id, { x: w.x, y: w.y });
            if (w.x < minStartX) minStartX = w.x;
            if (w.y < minStartY) minStartY = w.y;
        }

        if (initialPositions.size === 0) return;
        if (!Number.isFinite(minStartX)) minStartX = 0;
        if (!Number.isFinite(minStartY)) minStartY = 0;

        handleBringGroupToFront(Array.from(initialPositions.keys()));
        setDraggingWidgetIds(Array.from(initialPositions.keys()));
        setPrimaryDraggingWidgetId(draggedId);

        const startClientX = e.clientX;
        const startClientY = e.clientY;
        let hasMoved = false;

        const handleMove = (moveEvent: PointerEvent) => {
            const clientDx = moveEvent.clientX - startClientX;
            const clientDy = moveEvent.clientY - startClientY;
            if (!hasMoved && Math.hypot(clientDx, clientDy) >= 3) {
                hasMoved = true;
                if (isModifierHeld && !currentSelected.includes(draggedId)) {
                    setSelectedWidgetIds(activeSelectedIds);
                }
            }

            const sx = scaleXRef.current || 1;
            const clampedDx = Math.max(-minStartX, Math.round(clientDx / sx));
            const clampedDy = Math.max(-minStartY, Math.round(clientDy));

            setWidgets((prev) =>
                prev.map((w) => {
                    const init = initialPositions.get(w.id);
                    if (!init) return w;
                    return {
                        ...w,
                        x: init.x + clampedDx,
                        y: init.y + clampedDy,
                    };
                })
            );
        };

        const cleanup = () => {
            setDraggingWidgetIds([]);
            setPrimaryDraggingWidgetId(null);
            window.removeEventListener('pointermove', handleMove);
            window.removeEventListener('pointerup', handleUp);
            window.removeEventListener('pointercancel', handleUp);
            if (activeInteractionCleanupRef.current === cleanup) {
                activeInteractionCleanupRef.current = null;
            }
        };

        const handleUp = () => {
            cleanup();
            if (!hasMoved && isModifierHeld) {
                setSelectedWidgetIds((prev) =>
                    prev.includes(draggedId) ? prev.filter((id) => id !== draggedId) : [...prev, draggedId]
                );
            }
        };

        activeInteractionCleanupRef.current = cleanup;
        window.addEventListener('pointermove', handleMove);
        window.addEventListener('pointerup', handleUp);
        window.addEventListener('pointercancel', handleUp);
    };

    const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        if (!isEditModeRef.current || e.button !== 0) return;
        if ((e.target as HTMLElement | null)?.closest('[data-widget-frame="true"]')) return;
        const canvasEl = canvasInnerRef.current;
        if (!canvasEl) return;

        e.preventDefault();
        if (activeInteractionCleanupRef.current) {
            activeInteractionCleanupRef.current();
            activeInteractionCleanupRef.current = null;
        }

        const isAdditive = e.shiftKey || e.metaKey || e.ctrlKey;
        const baseSelected = isAdditive ? [...selectedWidgetIdsRef.current] : [];

        const initialRect = canvasEl.getBoundingClientRect();
        const startCanvasX = Math.max(0, Math.min(initialRect.width, e.clientX - initialRect.left));
        const startCanvasY = Math.max(0, Math.min(initialRect.height, e.clientY - initialRect.top));
        const startClientX = e.clientX;
        const startClientY = e.clientY;
        let hasDraggedBox = false;

        const handleMove = (moveEvent: PointerEvent) => {
            const rect = canvasEl.getBoundingClientRect();
            const currCanvasX = Math.max(0, Math.min(rect.width, moveEvent.clientX - rect.left));
            const currCanvasY = Math.max(0, Math.min(rect.height, moveEvent.clientY - rect.top));

            if (!hasDraggedBox && Math.hypot(moveEvent.clientX - startClientX, moveEvent.clientY - startClientY) < 4) {
                return;
            }
            hasDraggedBox = true;

            const boxX = Math.min(startCanvasX, currCanvasX);
            const boxY = Math.min(startCanvasY, currCanvasY);
            const boxWidth = Math.abs(currCanvasX - startCanvasX);
            const boxHeight = Math.abs(currCanvasY - startCanvasY);

            setMarqueeBox({ x: boxX, y: boxY, width: boxWidth, height: boxHeight });

            const sx = scaleXRef.current || 1;
            const hitIds: string[] = [];
            for (const w of widgetsRef.current) {
                const wLeft = w.x * sx;
                const wTop = w.y;
                const wRight = wLeft + w.width * sx;
                const wBottom = wTop + w.height;
                const intersects = !(
                    wRight < boxX ||
                    wLeft > boxX + boxWidth ||
                    wBottom < boxY ||
                    wTop > boxY + boxHeight
                );
                if (intersects) {
                    hitIds.push(w.id);
                }
            }

            if (isAdditive) {
                setSelectedWidgetIds(Array.from(new Set([...baseSelected, ...hitIds])));
            } else {
                setSelectedWidgetIds(hitIds);
            }
        };

        const cleanup = () => {
            setMarqueeBox(null);
            window.removeEventListener('pointermove', handleMove);
            window.removeEventListener('pointerup', handleUp);
            window.removeEventListener('pointercancel', handleUp);
            if (activeInteractionCleanupRef.current === cleanup) {
                activeInteractionCleanupRef.current = null;
            }
        };

        const handleUp = () => {
            cleanup();
            if (!hasDraggedBox && !isAdditive) {
                setSelectedWidgetIds([]);
            }
        };

        activeInteractionCleanupRef.current = cleanup;
        window.addEventListener('pointermove', handleMove);
        window.addEventListener('pointerup', handleUp);
        window.addEventListener('pointercancel', handleUp);
    };

    const handleRemoveWidget = (id: string) => {
        setSelectedWidgetIds((prev) => prev.filter((wid) => wid !== id));
        setWidgets((prev) => prev.filter((w) => w.id !== id));
    };

    const handleAddWidget = (meta: DashboardWidgetMeta) => {
        setWidgets((prev) => {
            const maxZ = prev.reduce((max, w) => Math.max(max, w.zIndex || 1), 1);
            const stagger = (prev.length % 6) * 24;
            const scrollOffset = typeof window !== 'undefined' && window.scrollY > 140 ? Math.round(window.scrollY - 120) : 24;
            const newItem: DashboardWidgetItem = {
                id: `w-${meta.type}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                widgetType: meta.type,
                x: 24 + stagger,
                y: Math.max(0, scrollOffset + stagger),
                width: meta.defaultWidth,
                height: meta.defaultHeight,
                zIndex: maxZ + 1,
            };
            return [...prev, newItem];
        });
    };

    const persistDashboardRecord = async (
        record: CustomDashboard,
        options: { activate?: boolean } = {}
    ): Promise<{ syncedToSupabase: boolean; errorMessage?: string; savedRecord: CustomDashboard }> => {
        const shouldActivate = options.activate !== false;
        const upsertInList = (list: CustomDashboard[], entry: CustomDashboard, replaceId?: string): CustomDashboard[] => {
            const targetId = replaceId ?? entry.id;
            const exists = list.some((d) => d.id === targetId || d.id === entry.id);
            if (exists) {
                return list.map((d) => (d.id === targetId || d.id === entry.id ? entry : d));
            }
            return [...list, entry];
        };

        const updatedList = upsertInList(savedDashboardsRef.current, record);
        savedDashboardsRef.current = updatedList;
        setSavedDashboards(updatedList);
        writeLocalDashboards(updatedList);
        markDashboardUnsynced(record.id);
        if (shouldActivate) {
            hasUserSelectedDashboardInSession = true;
            inSessionActiveDashboardId = record.id;
            setActiveDashboardId(record.id);
        }

        try {
            const saved = await api.save(record, 'CustomDashboards');
            clearDashboardUnsynced(record.id);
            let finalRecord = record;
            if (saved && saved.id !== undefined && saved.id !== null) {
                const resolvedId = String(saved.id);
                clearDashboardUnsynced(resolvedId);
                const syncedRecord: CustomDashboard = { ...record, ...saved, id: resolvedId };
                finalRecord = syncedRecord;
                const syncedList = upsertInList(savedDashboardsRef.current, syncedRecord, record.id);
                savedDashboardsRef.current = syncedList;
                setSavedDashboards(syncedList);
                writeLocalDashboards(syncedList);
                if (shouldActivate) {
                    hasUserSelectedDashboardInSession = true;
                    inSessionActiveDashboardId = resolvedId;
                    setActiveDashboardId(resolvedId);
                }
                markWelcomeMigratedId(resolvedId);
            }
            return { syncedToSupabase: true, savedRecord: finalRecord };
        } catch (err: any) {
            markDashboardUnsynced(record.id);
            const errorMessage = err?.message || err?.details || String(err || 'Unknown Supabase error');
            console.warn('Supabase CustomDashboards save failed; saved locally:', errorMessage);
            return { syncedToSupabase: false, errorMessage, savedRecord: record };
        }
    };

    const handleSetDefaultDashboard = async (tab: { id: string; name: string; isDefault: boolean }) => {
        if (tab.isDefault) {
            showFeedback('success', `"${tab.name}" is already the default dashboard.`);
            return;
        }
        setIsSavingDashboard(true);
        if (dashboardSyncInFlight) {
            try {
                await dashboardSyncInFlight;
            } catch {
                // Continue with local state if initial sync failed
            }
        }

        const now = new Date().toISOString();
        const latestDashboards = savedDashboardsRef.current;
        const target = latestDashboards.find((d) => d.id === tab.id);
        if (!target) {
            setIsSavingDashboard(false);
            return;
        }

        let allSynced = true;
        let lastError: string | undefined;

        const prevDefaults = latestDashboards.filter((d) => d.is_default && d.id !== target.id);
        if (prevDefaults.length > 0) {
            for (const prev of prevDefaults) {
                const prevName =
                    !prev.name || prev.name === 'Default Dashboard'
                        ? 'Acquisitions Dashboard'
                        : prev.name;
                const clearedPrev: CustomDashboard = {
                    ...prev,
                    name: prevName,
                    is_default: false,
                    updatedAt: now,
                };
                const res = await persistDashboardRecord(clearedPrev, { activate: false });
                if (!res.syncedToSupabase) {
                    allSynced = false;
                    lastError = res.errorMessage;
                }
            }
        } else {
            // Preserve the virtual default Acquisitions Dashboard as a non-default tab before reassigning default
            const virtualDefaultRecord: CustomDashboard = {
                id: generateId(),
                name: 'Acquisitions Dashboard',
                user_id: currentUser?.id || null,
                user_name: currentUser?.name || null,
                widgets: cloneWidgets(
                    activeDashboardIdRef.current === 'default' ? widgets : getDefaultDashboardWidgets()
                ),
                is_default: false,
                createdAt: now,
                updatedAt: now,
            };
            const res = await persistDashboardRecord(virtualDefaultRecord, { activate: false });
            if (!res.syncedToSupabase) {
                allSynced = false;
                lastError = res.errorMessage;
            }
        }

        const isEditingThisTab = activeDashboardIdRef.current === target.id;
        const nextDefaultRecord: CustomDashboard = {
            ...target,
            name: isEditingThisTab && editingDashboardName.trim() ? editingDashboardName.trim() : target.name,
            ...(isEditingThisTab ? { widgets: cloneWidgets(widgets) } : {}),
            is_default: true,
            updatedAt: now,
        };

        markWelcomeMigratedId(nextDefaultRecord.id);
        const targetRes = await persistDashboardRecord(nextDefaultRecord, {
            activate: isEditingThisTab,
        });
        if (!targetRes.syncedToSupabase) {
            allSynced = false;
            lastError = targetRes.errorMessage;
        }

        setIsSavingDashboard(false);
        if (allSynced) {
            showFeedback('success', `Set "${nextDefaultRecord.name}" as the default dashboard.`);
        } else {
            showFeedback(
                'warning',
                `Set "${nextDefaultRecord.name}" as default locally. Supabase sync issue: ${lastError}`
            );
        }
    };

    const handleSaveCurrentDashboard = async () => {
        setIsSavingDashboard(true);
        if (dashboardSyncInFlight) {
            try {
                await dashboardSyncInFlight;
            } catch {
                // Ignore sync failures and proceed with local save
            }
        }
        const now = new Date().toISOString();
        const latestDashboards = savedDashboardsRef.current;
        const latestActiveId = activeDashboardIdRef.current;
        const existing =
            latestDashboards.find((d) => d.id === latestActiveId) ||
            (latestActiveId === 'default' ? latestDashboards.find((d) => d.is_default) : undefined);

        const resolvedName =
            editingDashboardName.trim() ||
            preEditDashboardName ||
            (existing
                ? existing.is_default && (!existing.name || existing.name === 'Default Dashboard')
                    ? 'Acquisitions Dashboard'
                    : existing.name
                : 'Acquisitions Dashboard');

        const record: CustomDashboard = existing
            ? {
                  ...existing,
                  name: resolvedName,
                  widgets: cloneWidgets(widgets),
                  updatedAt: now,
              }
            : {
                  id: generateId(),
                  name: resolvedName,
                  user_id: currentUser?.id || null,
                  user_name: currentUser?.name || null,
                  widgets: cloneWidgets(widgets),
                  is_default: !latestDashboards.some((d) => d.is_default),
                  createdAt: now,
                  updatedAt: now,
              };

        markWelcomeMigratedId(record.id);
        const { syncedToSupabase, errorMessage } = await persistDashboardRecord(record);
        clearWidgetSelectionState();
        setIsSavingDashboard(false);
        setPreEditSnapshot(null);
        setPreEditDashboardName(null);
        setEditingDashboardName('');
        setIsRenamingTab(false);
        setIsAddWidgetDrawerOpen(false);
        setIsEditMode(false);

        if (syncedToSupabase) {
            showFeedback('success', `Saved "${record.name}".`);
        } else {
            showFeedback('warning', `Saved "${record.name}" locally. Supabase sync issue: ${errorMessage}`);
        }
    };

    const handleOpenSaveAsModal = () => {
        const currentName = editingDashboardName.trim() || getDashboardTabName(activeDashboardId);
        setSaveAsName(`${currentName} Copy`);
        setIsSaveAsModalOpen(true);
    };

    const handleConfirmSaveAs = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmedName = saveAsName.trim();
        if (!trimmedName) return;

        setIsSavingDashboard(true);
        const now = new Date().toISOString();
        const newRecord: CustomDashboard = {
            id: generateId(),
            name: trimmedName,
            user_id: currentUser?.id || null,
            user_name: currentUser?.name || null,
            widgets: cloneWidgets(widgets),
            is_default: false,
            createdAt: now,
            updatedAt: now,
        };

        const { syncedToSupabase, errorMessage } = await persistDashboardRecord(newRecord);
        clearWidgetSelectionState();
        setIsSavingDashboard(false);
        setIsSaveAsModalOpen(false);
        setSaveAsName('');
        setPreEditSnapshot(null);
        setPreEditDashboardName(null);
        setEditingDashboardName('');
        setIsRenamingTab(false);
        setIsAddWidgetDrawerOpen(false);
        setIsEditMode(false);

        if (syncedToSupabase) {
            showFeedback('success', `Saved custom dashboard "${trimmedName}".`);
        } else {
            showFeedback('warning', `Saved "${trimmedName}" locally. Supabase sync issue: ${errorMessage}`);
        }
    };

    const handleOpenAddDashboardModal = () => {
        const customCount = savedDashboards.filter((d) => !d.is_default).length;
        setNewDashboardName(`Custom Dashboard ${customCount + 1}`);
        setIsAddDashboardModalOpen(true);
    };

    const handleCreateBlankDashboard = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmedName = newDashboardName.trim();
        if (!trimmedName) return;

        setIsSavingDashboard(true);
        const now = new Date().toISOString();
        const blankRecord: CustomDashboard = {
            id: generateId(),
            name: trimmedName,
            user_id: currentUser?.id || null,
            user_name: currentUser?.name || null,
            widgets: [],
            is_default: false,
            createdAt: now,
            updatedAt: now,
        };

        clearWidgetSelectionState();
        setWidgets([]);
        const { syncedToSupabase, errorMessage } = await persistDashboardRecord(blankRecord);
        setIsSavingDashboard(false);
        setIsAddDashboardModalOpen(false);
        setNewDashboardName('');
        setPreEditSnapshot([]);
        setPreEditDashboardName(trimmedName);
        setEditingDashboardName(trimmedName);
        setIsRenamingTab(false);
        setIsEditMode(true);

        if (syncedToSupabase) {
            showFeedback('success', `Created blank dashboard "${trimmedName}". Add widgets to customize it.`);
        } else {
            showFeedback('warning', `Created "${trimmedName}" locally. Supabase sync issue: ${errorMessage}`);
        }
    };

    const handleConfirmDeleteDashboard = async () => {
        if (!dashboardToDelete) return;
        const target = dashboardToDelete;
        setIsDeletingDashboard(true);

        const remaining = savedDashboards.filter((d) => d.id !== target.id);
        setSavedDashboards(remaining);
        writeLocalDashboards(remaining);
        clearDashboardUnsynced(target.id);

        let deletedRemote = true;
        try {
            const ok = await api.delete(target.id, 'CustomDashboards');
            if (ok === false) deletedRemote = false;
        } catch (err) {
            console.warn('Supabase CustomDashboards delete failed; removed locally:', err);
            deletedRemote = false;
        }

        if (activeDashboardId === target.id) {
            const fallback = remaining.find((d) => d.is_default) || remaining[0];
            if (fallback) {
                setActiveDashboardId(fallback.id);
                setWidgets(
                    cloneWidgets(upgradeLegacyDefaultWidgets(fallback.widgets || [], fallback.id, fallback.is_default))
                );
            } else {
                setActiveDashboardId('default');
                setWidgets(getDefaultDashboardWidgets());
            }
            setPreEditSnapshot(null);
            setPreEditDashboardName(null);
            setEditingDashboardName('');
            setIsRenamingTab(false);
            setIsAddWidgetDrawerOpen(false);
            setIsEditMode(false);
        }

        setIsDeletingDashboard(false);
        setDashboardToDelete(null);

        if (deletedRemote) {
            showFeedback('success', `Removed dashboard "${target.name}".`);
        } else {
            showFeedback('warning', `Removed "${target.name}" locally. Could not confirm deletion in Supabase.`);
        }
    };

    const dashboardTabs = useMemo(() => {
        const defaultEntry = savedDashboards.find((d) => d.is_default);
        const customEntries = savedDashboards
            .filter((d) => !d.is_default)
            .sort((a, b) => {
                const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
                const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
                return ta - tb;
            });

        const tabs: Array<{ id: string; name: string; isDefault: boolean }> = [];
        if (defaultEntry) {
            const resolvedDefaultName =
                !defaultEntry.name || defaultEntry.name === 'Default Dashboard'
                    ? 'Acquisitions Dashboard'
                    : defaultEntry.name;
            tabs.push({
                id: defaultEntry.id,
                name: resolvedDefaultName,
                isDefault: true,
            });
        } else {
            tabs.push({
                id: 'default',
                name: 'Acquisitions Dashboard',
                isDefault: true,
            });
        }
        customEntries.forEach((d) => {
            tabs.push({
                id: d.id,
                name: d.name,
                isDefault: false,
            });
        });
        return tabs;
    }, [savedDashboards]);

    const scaleX = useMemo(() => {
        const effectiveWidth = Math.max(containerWidth, MIN_RESPONSIVE_CANVAS_WIDTH);
        return effectiveWidth / CANONICAL_CANVAS_WIDTH;
    }, [containerWidth]);

    const scaleXRef = useRef(scaleX);
    useEffect(() => {
        scaleXRef.current = scaleX;
    }, [scaleX]);

    const canvasBounds = useMemo(() => {
        let maxRightCanonical = CANONICAL_CANVAS_WIDTH;
        let maxBottom = 900;
        for (const w of widgets) {
            const wx = Number.isFinite(Number(w.x)) ? Number(w.x) : 0;
            const wy = Number.isFinite(Number(w.y)) ? Number(w.y) : 0;
            const ww = Number.isFinite(Number(w.width)) ? Number(w.width) : 260;
            const wh = Number.isFinite(Number(w.height)) ? Number(w.height) : 140;
            maxRightCanonical = Math.max(maxRightCanonical, wx + ww);
            maxBottom = Math.max(maxBottom, wy + wh + 72);
        }
        const renderedWidth =
            maxRightCanonical <= CANONICAL_CANVAS_WIDTH
                ? Math.max(containerWidth, MIN_RESPONSIVE_CANVAS_WIDTH)
                : Math.ceil(maxRightCanonical * scaleX) + 48;
        return { width: renderedWidth, height: maxBottom };
    }, [widgets, containerWidth, scaleX]);

    const needsHorizontalScroll = canvasBounds.width > containerWidth + 1;

    const renderWidgetContent = (widgetType: DashboardWidgetType) => {
        switch (widgetType) {
            case 'welcome-greeting':
                return (
                    <div className="h-full w-full flex flex-col justify-center px-1 overflow-hidden">
                        <h1 className="text-2xl font-bold truncate">
                            Welcome back, <span className="text-transparent bg-clip-text bg-gradient-to-r from-blue-500 to-purple-600">{(currentUser?.name || 'User').split(' ')[0]}</span>!
                        </h1>
                        <p className="text-gray-500 dark:text-gray-400 text-sm truncate">
                            Here&apos;s what&apos;s happening with your deals today.
                        </p>
                    </div>
                );

            case 'total-deals':
                return (
                    <div className="relative h-full w-full overflow-hidden rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-6 shadow-xl group hover:border-blue-500/50 transition-all flex flex-col justify-center">
                        <div className="absolute inset-0 z-0 opacity-20 transition-opacity group-hover:opacity-30">
                            <img src={DEFAULT_THEME_IMAGES.totalDeals} alt="bg" className="w-full h-full object-cover" />
                            <div className="absolute inset-0 bg-gradient-to-br from-white dark:from-gray-900 via-white dark:via-gray-900/80 to-transparent"></div>
                        </div>
                        <div className="relative z-10">
                            <div className="flex items-center gap-3 mb-4">
                                <div className="p-2 rounded-lg bg-blue-500/20 text-blue-400">
                                    <Briefcase size={20} />
                                </div>
                                <span className="text-gray-500 dark:text-gray-400 font-medium">Total Deals</span>
                            </div>
                            <div className="text-3xl xl:text-4xl font-bold text-gray-900 dark:text-white mb-2 truncate">{kpis.totalDeals}</div>
                            {renderTrend(kpis.totalTrend)}
                        </div>
                    </div>
                );

            case 'under-contract':
                return (
                    <div className="relative h-full w-full overflow-hidden rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-6 shadow-xl group hover:border-emerald-500/50 transition-all flex flex-col justify-center">
                        <div className="absolute inset-0 z-0 opacity-20 transition-opacity group-hover:opacity-30">
                            <img src={DEFAULT_THEME_IMAGES.underContract} alt="bg" className="w-full h-full object-cover" />
                            <div className="absolute inset-0 bg-gradient-to-br from-white dark:from-gray-900 via-white dark:via-gray-900/80 to-transparent"></div>
                        </div>
                        <div className="relative z-10">
                            <div className="flex items-center gap-3 mb-4">
                                <div className="p-2 rounded-lg bg-emerald-500/20 text-emerald-400">
                                    <FileText size={20} />
                                </div>
                                <span className="text-gray-500 dark:text-gray-400 font-medium">Under Contract</span>
                            </div>
                            <div className="text-3xl xl:text-4xl font-bold text-gray-900 dark:text-white mb-2 truncate">{kpis.underContract}</div>
                            {renderTrend(kpis.ucTrend)}
                        </div>
                    </div>
                );

            case 'potential-revenue':
                return (
                    <div className="relative h-full w-full overflow-hidden rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-6 shadow-xl group hover:border-amber-500/50 transition-all flex flex-col justify-center">
                        <div className="absolute inset-0 z-0 opacity-20 transition-opacity group-hover:opacity-30">
                            <img src={DEFAULT_THEME_IMAGES.potentialRevenue} alt="bg" className="w-full h-full object-cover" />
                            <div className="absolute inset-0 bg-gradient-to-br from-white dark:from-gray-900 via-white dark:via-gray-900/80 to-transparent"></div>
                        </div>
                        <div className="relative z-10">
                            <div className="flex items-center gap-3 mb-4">
                                <div className="p-2 rounded-lg bg-amber-500/20 text-amber-400">
                                    <DollarSign size={20} />
                                </div>
                                <span className="text-gray-500 dark:text-gray-400 font-medium">Potential Revenue</span>
                            </div>
                            <div className="text-3xl xl:text-4xl font-bold text-gray-900 dark:text-white mb-2 truncate">{formatCurrency(kpis.potentialRevenue)}</div>
                            {renderTrend(kpis.revenueTrend, true)}
                        </div>
                    </div>
                );

            case 'closed-deals':
                return (
                    <div className="relative h-full w-full overflow-hidden rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-6 shadow-xl group hover:border-purple-500/50 transition-all">
                        <div className="absolute inset-0 z-0 opacity-20 transition-opacity group-hover:opacity-30">
                            <img src={DEFAULT_THEME_IMAGES.closedDeals} alt="bg" className="w-full h-full object-cover" />
                            <div className="absolute inset-0 bg-gradient-to-br from-white dark:from-gray-900 via-white dark:via-gray-900/80 to-transparent"></div>
                        </div>
                        <div className="relative z-10 h-full flex flex-col justify-center">
                            <div className="flex items-center gap-3 mb-4">
                                <div className="p-2 rounded-lg bg-purple-500/20 text-purple-400">
                                    <CheckCircle size={20} />
                                </div>
                                <span className="text-gray-500 dark:text-gray-400 font-medium">Closed Deals</span>
                            </div>
                            <div className="text-3xl xl:text-4xl font-bold text-gray-900 dark:text-white mb-2 truncate">{kpis.closedDeals}</div>
                            {renderTrend(kpis.closedTrend)}
                        </div>
                    </div>
                );

            case 'deals-overview':
                return (
                    <div className="h-full w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl p-6 shadow-xl flex flex-col overflow-hidden">
                        <div className="flex items-center justify-between mb-4 shrink-0">
                            <div>
                                <h3 className="text-lg font-bold text-gray-900 dark:text-white">Deals Overview</h3>
                                <p className="text-sm text-gray-500 dark:text-gray-400">{kpis.totalDeals} Total Deals</p>
                            </div>
                            <div className="flex items-center gap-2">
                                <button className="px-3 py-1 text-xs font-medium bg-blue-600 text-white rounded-lg">Last 14 Days</button>
                            </div>
                        </div>
                        <div className="flex-1 min-h-[110px] w-full">
                            <ResponsiveContainer width="100%" height="100%">
                                <LineChart data={chartData}>
                                    <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} />
                                    <XAxis dataKey="name" stroke="#9ca3af" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} interval={1} />
                                    <YAxis stroke="#9ca3af" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} />
                                    <Tooltip
                                        contentStyle={{ backgroundColor: '#1f2937', borderColor: '#374151', borderRadius: '0.5rem', fontSize: '12px' }}
                                        itemStyle={{ color: '#e5e7eb' }}
                                    />
                                    <Line type="monotone" dataKey="Potential" name="Potential" stroke="#3b82f6" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                                    <Line type="monotone" dataKey="UnderContract" name="Under Contract" stroke="#10b981" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                                    <Line type="monotone" dataKey="Closed" name="Closed" stroke="#a855f7" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                                    <Line type="monotone" dataKey="Declined" name="Declined" stroke="#a855f7" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                                </LineChart>
                            </ResponsiveContainer>
                        </div>
                        <div className="flex flex-wrap items-center gap-4 mt-3 text-xs font-medium shrink-0">
                            <div className="flex items-center gap-2">
                                <div className="w-2 h-2 rounded-full bg-blue-500"></div>
                                <span className="text-gray-600 dark:text-gray-300">Potential Deals</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <div className="w-2 h-2 rounded-full bg-emerald-500"></div>
                                <span className="text-gray-600 dark:text-gray-300">Under Contract</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <div className="w-2 h-2 rounded-full bg-teal-500"></div>
                                <span className="text-gray-600 dark:text-gray-300">Closed</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <div className="w-2 h-2 rounded-full bg-purple-500"></div>
                                <span className="text-gray-600 dark:text-gray-300">Declined</span>
                            </div>
                            <div className="flex items-center gap-2 ml-auto">
                                <div className="w-2 h-2 rounded-full bg-purple-400"></div>
                                <span className="text-gray-600 dark:text-gray-300">16</span>
                            </div>
                        </div>
                    </div>
                );

            case 'upcoming-tasks':
                return (
                    <div className="h-full w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl p-6 shadow-xl flex flex-col overflow-hidden">
                        <div className="flex items-center justify-between mb-4 shrink-0">
                            <h3 className="text-lg font-bold text-gray-900 dark:text-white">Upcoming Tasks</h3>
                            <button
                                onClick={() => navigate('/calendar')}
                                className="flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300"
                            >
                                <Plus size={14} /> Add
                            </button>
                        </div>
                        <div className="flex-1 min-h-0 space-y-3 overflow-y-auto pr-2 custom-scrollbar">
                            {upcomingTasks.length > 0 ? (
                                upcomingTasks.map((task) => (
                                    <div
                                        key={`${task.type}-${task.id}`}
                                        onClick={() => navigate('/calendar')}
                                        className="flex items-start gap-3 p-2 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-700/50 transition-colors group cursor-pointer border border-transparent hover:border-gray-300 dark:hover:border-gray-600"
                                    >
                                        <div
                                            className={`mt-1 w-2 h-2 rounded-full shrink-0 ${
                                                task.type === 'agent' ? 'bg-blue-500' : 'bg-purple-500'
                                            }`}
                                        />
                                        <div>
                                            <p className="text-xs font-medium text-gray-700 dark:text-gray-200 group-hover:text-gray-900 dark:text-white transition-colors line-clamp-1">
                                                {task.title}
                                            </p>
                                            <p className="text-[10px] text-gray-500">{task.timeDisplay}</p>
                                        </div>
                                    </div>
                                ))
                            ) : (
                                <div className="flex flex-col items-center justify-center h-full text-gray-500 text-xs italic">
                                    <CheckCircle size={16} className="mb-1 opacity-50" />
                                    No upcoming tasks
                                </div>
                            )}
                        </div>
                    </div>
                );

            case 'pipeline-deals-added':
                return (
                    <div className="h-full w-full bg-[#00D4FF] rounded-2xl p-6 shadow-xl flex flex-col justify-between overflow-hidden">
                        <div className="flex items-center justify-between mb-2">
                            <h3 className="text-sm font-bold text-white/90">Pipeline Deals Added</h3>
                            <select
                                className="bg-white/20 border-none text-xs rounded-lg px-2 py-1 text-white outline-none cursor-pointer"
                                value={dealsAddedTimeframe}
                                onChange={(e) => setDealsAddedTimeframe(e.target.value as any)}
                            >
                                <option value="today" className="text-gray-900">Today</option>
                                <option value="week" className="text-gray-900">This Week</option>
                                <option value="month" className="text-gray-900">This Month</option>
                                <option value="year" className="text-gray-900">This Year</option>
                            </select>
                        </div>
                        <div className="text-3xl font-bold text-white">{dealsAddedCount}</div>
                    </div>
                );

            case 'total-lois-sent':
                return (
                    <div className="h-full w-full bg-[#10B981] rounded-2xl p-6 shadow-xl flex flex-col justify-between overflow-hidden">
                        <div className="flex items-center justify-between mb-2">
                            <h3 className="text-sm font-bold text-white/90">Total LOI Emails Sent</h3>
                            <select
                                className="bg-white/20 border-none text-xs rounded-lg px-2 py-1 text-white outline-none cursor-pointer"
                                value={totalLoisTimeframe}
                                onChange={(e) => setTotalLoisTimeframe(e.target.value as any)}
                            >
                                <option value="today" className="text-gray-900">Today</option>
                                <option value="week" className="text-gray-900">This Week</option>
                                <option value="month" className="text-gray-900">This Month</option>
                                <option value="year" className="text-gray-900">This Year</option>
                            </select>
                        </div>
                        <div className="text-3xl font-bold text-white">{totalLoisSent}</div>
                    </div>
                );

            case 'loi-sent-by-user':
                return (
                    <div className="h-full w-full bg-[#A855F7] rounded-2xl p-6 shadow-xl flex flex-col justify-between overflow-hidden">
                        <div className="flex items-center justify-between mb-2">
                            <h3 className="text-sm font-bold text-white/90">LOI Emails Sent by User</h3>
                            <div className="flex flex-col gap-2 items-end">
                                <select
                                    className="bg-white/20 border-none text-xs rounded-lg px-2 py-1 text-white outline-none cursor-pointer"
                                    value={selectedUserForLoi}
                                    onChange={(e) => setSelectedUserForLoi(e.target.value)}
                                >
                                    <option value="All" className="text-gray-900">All Users</option>
                                    {Object.keys(loiSentByUser).map((user) => (
                                        <option key={user} value={user} className="text-gray-900">{user}</option>
                                    ))}
                                </select>
                                <select
                                    className="bg-white/20 border-none text-xs rounded-lg px-2 py-1 text-white outline-none cursor-pointer"
                                    value={userLoisTimeframe}
                                    onChange={(e) => setUserLoisTimeframe(e.target.value as any)}
                                >
                                    <option value="today" className="text-gray-900">Today</option>
                                    <option value="week" className="text-gray-900">This Week</option>
                                    <option value="month" className="text-gray-900">This Month</option>
                                    <option value="year" className="text-gray-900">This Year</option>
                                </select>
                            </div>
                        </div>
                        <div className="text-3xl font-bold text-white mt-auto">
                            {selectedUserForLoi === 'All'
                                ? Object.values(loiSentByUser).reduce((a: number, b: number) => a + b, 0)
                                : loiSentByUser[selectedUserForLoi] || 0}
                        </div>
                    </div>
                );

            case 'total-agent-texts':
                return (
                    <div className="h-full w-full bg-[#DB2777] rounded-2xl p-6 shadow-xl flex flex-col justify-between overflow-hidden">
                        <div className="flex items-center justify-between mb-2">
                            <h3 className="text-sm font-bold text-white/90">Total Agent Text Messages Sent</h3>
                            <select
                                className="bg-white/20 border-none text-xs rounded-lg px-2 py-1 text-white outline-none cursor-pointer"
                                value={totalAgentTextsTimeframe}
                                onChange={(e) => setTotalAgentTextsTimeframe(e.target.value as any)}
                            >
                                <option value="today" className="text-gray-900">Today</option>
                                <option value="week" className="text-gray-900">This Week</option>
                                <option value="month" className="text-gray-900">This Month</option>
                                <option value="year" className="text-gray-900">This Year</option>
                            </select>
                        </div>
                        <div className="text-3xl font-bold text-white">{totalAgentTextsSent}</div>
                    </div>
                );

            case 'agent-texts-by-user':
                return (
                    <div className="h-full w-full bg-[#4F46E5] rounded-2xl p-6 shadow-xl flex flex-col justify-between overflow-hidden">
                        <div className="flex items-center justify-between mb-2">
                            <h3 className="text-sm font-bold text-white/90">Agent Text Messages Sent By User</h3>
                            <div className="flex flex-col gap-2 items-end">
                                <select
                                    className="bg-white/20 border-none text-xs rounded-lg px-2 py-1 text-white outline-none cursor-pointer"
                                    value={selectedUserForAgentTexts}
                                    onChange={(e) => setSelectedUserForAgentTexts(e.target.value)}
                                >
                                    <option value="All" className="text-gray-900">All Users</option>
                                    {Object.keys(agentTextsSentByUser).map((user) => (
                                        <option key={user} value={user} className="text-gray-900">{user}</option>
                                    ))}
                                </select>
                                <select
                                    className="bg-white/20 border-none text-xs rounded-lg px-2 py-1 text-white outline-none cursor-pointer"
                                    value={userAgentTextsTimeframe}
                                    onChange={(e) => setUserAgentTextsTimeframe(e.target.value as any)}
                                >
                                    <option value="today" className="text-gray-900">Today</option>
                                    <option value="week" className="text-gray-900">This Week</option>
                                    <option value="month" className="text-gray-900">This Month</option>
                                    <option value="year" className="text-gray-900">This Year</option>
                                </select>
                            </div>
                        </div>
                        <div className="text-3xl font-bold text-white mt-auto">
                            {selectedUserForAgentTexts === 'All'
                                ? Object.values(agentTextsSentByUser).reduce((a: number, b: number) => a + b, 0)
                                : agentTextsSentByUser[selectedUserForAgentTexts] || 0}
                        </div>
                    </div>
                );

            case 'agent-conversations':
                return (
                    <div className="h-full w-full bg-[#EA580C] rounded-2xl p-6 shadow-xl flex flex-col justify-between overflow-hidden">
                        <div className="flex items-center justify-between mb-2">
                            <h3 className="text-sm font-bold text-white/90">Agent Conversations</h3>
                            <select
                                className="bg-white/20 border-none text-xs rounded-lg px-2 py-1 text-white outline-none cursor-pointer"
                                value={agentConvosTimeframe}
                                onChange={(e) => setAgentConvosTimeframe(e.target.value as any)}
                            >
                                <option value="today" className="text-gray-900">Today</option>
                                <option value="week" className="text-gray-900">This Week</option>
                                <option value="month" className="text-gray-900">This Month</option>
                                <option value="year" className="text-gray-900">This Year</option>
                            </select>
                        </div>
                        <div className="text-3xl font-bold text-white">{agentConversationsCount}</div>
                    </div>
                );

            case 'total-owner-texts':
                return (
                    <div className="h-full w-full bg-[#0284C7] rounded-2xl p-6 shadow-xl flex flex-col justify-between overflow-hidden">
                        <div className="flex items-center justify-between mb-2">
                            <h3 className="text-sm font-bold text-white/90">Total Owner Text Messages Sent</h3>
                            <select
                                className="bg-white/20 border-none text-xs rounded-lg px-2 py-1 text-white outline-none cursor-pointer"
                                value={totalOwnerTextsTimeframe}
                                onChange={(e) => setTotalOwnerTextsTimeframe(e.target.value as any)}
                            >
                                <option value="today" className="text-gray-900">Today</option>
                                <option value="week" className="text-gray-900">This Week</option>
                                <option value="month" className="text-gray-900">This Month</option>
                                <option value="year" className="text-gray-900">This Year</option>
                            </select>
                        </div>
                        <div className="text-3xl font-bold text-white">{totalOwnerTextsSent}</div>
                    </div>
                );

            case 'owner-texts-by-user':
                return (
                    <div className="h-full w-full bg-[#7C3AED] rounded-2xl p-6 shadow-xl flex flex-col justify-between overflow-hidden">
                        <div className="flex items-center justify-between mb-2">
                            <h3 className="text-sm font-bold text-white/90">Owner Text Messages Sent by User</h3>
                            <div className="flex flex-col gap-2 items-end">
                                <select
                                    className="bg-white/20 border-none text-xs rounded-lg px-2 py-1 text-white outline-none cursor-pointer"
                                    value={selectedUserForOwnerTexts}
                                    onChange={(e) => setSelectedUserForOwnerTexts(e.target.value)}
                                >
                                    <option value="All" className="text-gray-900">All Users</option>
                                    {Object.keys(ownerTextsSentByUser).map((user) => (
                                        <option key={user} value={user} className="text-gray-900">{user}</option>
                                    ))}
                                </select>
                                <select
                                    className="bg-white/20 border-none text-xs rounded-lg px-2 py-1 text-white outline-none cursor-pointer"
                                    value={userOwnerTextsTimeframe}
                                    onChange={(e) => setUserOwnerTextsTimeframe(e.target.value as any)}
                                >
                                    <option value="today" className="text-gray-900">Today</option>
                                    <option value="week" className="text-gray-900">This Week</option>
                                    <option value="month" className="text-gray-900">This Month</option>
                                    <option value="year" className="text-gray-900">This Year</option>
                                </select>
                            </div>
                        </div>
                        <div className="text-3xl font-bold text-white mt-auto">
                            {selectedUserForOwnerTexts === 'All'
                                ? Object.values(ownerTextsSentByUser).reduce((a: number, b: number) => a + b, 0)
                                : ownerTextsSentByUser[selectedUserForOwnerTexts] || 0}
                        </div>
                    </div>
                );

            case 'owner-conversations':
                return (
                    <div className="h-full w-full bg-[#0D9488] rounded-2xl p-6 shadow-xl flex flex-col justify-between overflow-hidden">
                        <div className="flex items-center justify-between mb-2">
                            <h3 className="text-sm font-bold text-white/90">Owner Conversations</h3>
                            <select
                                className="bg-white/20 border-none text-xs rounded-lg px-2 py-1 text-white outline-none cursor-pointer"
                                value={ownerConvosTimeframe}
                                onChange={(e) => setOwnerConvosTimeframe(e.target.value as any)}
                            >
                                <option value="today" className="text-gray-900">Today</option>
                                <option value="week" className="text-gray-900">This Week</option>
                                <option value="month" className="text-gray-900">This Month</option>
                                <option value="year" className="text-gray-900">This Year</option>
                            </select>
                        </div>
                        <div className="text-3xl font-bold text-white">{ownerConversationsCount}</div>
                    </div>
                );

            case 'off-market-owner-outreach': {
                const outreachItems: Array<{
                    label: string;
                    value: number;
                    totalHint?: number;
                    icon: React.ReactNode;
                    iconClass: string;
                }> = [
                    {
                        label: 'Text Messages Sent',
                        value: offMarketOutreach.textMessagesSent,
                        icon: <MessageSquare size={15} />,
                        iconClass: 'text-sky-600 dark:text-sky-400 bg-sky-500/10',
                    },
                    {
                        label: 'Phone Calls Made',
                        value: offMarketOutreach.phoneCallsMade,
                        icon: <PhoneCall size={15} />,
                        iconClass: 'text-blue-600 dark:text-blue-400 bg-blue-500/10',
                    },
                    {
                        label: 'Live Conversations',
                        value: offMarketOutreach.liveConversations,
                        icon: <MessagesSquare size={15} />,
                        iconClass: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10',
                    },
                    {
                        label: 'DNC Count',
                        value: offMarketOutreach.dncCount,
                        totalHint: offMarketOutreach.totals?.dncCount,
                        icon: <Ban size={15} />,
                        iconClass: 'text-red-600 dark:text-red-400 bg-red-500/10',
                    },
                    {
                        label: 'Phone Number Does Not Work',
                        value: offMarketOutreach.phoneNumberDoesNotWork,
                        totalHint: offMarketOutreach.totals?.phoneNumberDoesNotWork,
                        icon: <PhoneOff size={15} />,
                        iconClass: 'text-orange-600 dark:text-orange-400 bg-orange-500/10',
                    },
                    {
                        label: 'Wrong Phone Numbers',
                        value: offMarketOutreach.wrongPhoneNumbers,
                        totalHint: offMarketOutreach.totals?.wrongPhoneNumbers,
                        icon: <AlertTriangle size={15} />,
                        iconClass: 'text-amber-600 dark:text-amber-400 bg-amber-500/10',
                    },
                    {
                        label: 'Owner Not Interested',
                        value: offMarketOutreach.ownerNotInterested,
                        totalHint: offMarketOutreach.totals?.ownerNotInterested,
                        icon: <UserX size={15} />,
                        iconClass: 'text-rose-600 dark:text-rose-400 bg-rose-500/10',
                    },
                    {
                        label: 'Owner Interested',
                        value: offMarketOutreach.ownerInterested,
                        totalHint: offMarketOutreach.totals?.ownerInterested,
                        icon: <UserCheck size={15} />,
                        iconClass: 'text-teal-600 dark:text-teal-400 bg-teal-500/10',
                    },
                ];

                return (
                    <div className="h-full w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl p-5 shadow-xl flex flex-col justify-between overflow-hidden">
                        <div className="flex items-center justify-between gap-3 mb-3.5 shrink-0">
                            <div className="min-w-0">
                                <h3 className="text-base font-bold text-gray-900 dark:text-white truncate">
                                    Off-Market Owner Outreach
                                </h3>
                                <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                                    Texts, phone attempts, live conversations &amp; owner status activity
                                </p>
                            </div>
                            <select
                                aria-label="Off-Market Owner Outreach timeframe"
                                className="bg-gray-100 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 text-xs font-medium rounded-lg px-2.5 py-1.5 text-gray-800 dark:text-gray-100 outline-none cursor-pointer shrink-0"
                                value={offMarketOutreachTimeframe}
                                onMouseDown={(e) => e.stopPropagation()}
                                onChange={(e) => setOffMarketOutreachTimeframe(e.target.value as any)}
                            >
                                <option value="today">Today</option>
                                <option value="week">This Week</option>
                                <option value="month">This Month</option>
                                <option value="year">This Year</option>
                            </select>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 flex-1 min-h-0 overflow-y-auto custom-scrollbar pr-0.5">
                            {outreachItems.map((item) => (
                                <div
                                    key={item.label}
                                    className="rounded-xl border border-gray-200/80 dark:border-gray-700/80 bg-gray-50/75 dark:bg-gray-900/45 px-3.5 py-2.5 flex flex-col justify-between min-w-0"
                                >
                                    <div className="flex items-center justify-between gap-2 mb-1.5">
                                        <span className="text-xs font-medium text-gray-600 dark:text-gray-300 leading-tight truncate" title={item.label}>
                                            {item.label}
                                        </span>
                                        <span className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 ${item.iconClass}`}>
                                            {item.icon}
                                        </span>
                                    </div>
                                    <div className="flex items-baseline gap-2">
                                        <span className="text-2xl font-bold text-gray-900 dark:text-white tabular-nums tracking-tight leading-none">
                                            {item.value.toLocaleString()}
                                        </span>
                                        {typeof item.totalHint === 'number' && item.totalHint > item.value && (
                                            <span className="text-[11px] text-gray-500 dark:text-gray-400 tabular-nums whitespace-nowrap">
                                                {item.totalHint.toLocaleString()} total
                                            </span>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                );
            }

            case 'listings-removed':
                return (
                    <div className="h-full w-full bg-[#F59E0B] rounded-2xl p-6 shadow-xl flex flex-col justify-between overflow-hidden">
                        <div className="flex items-center justify-between mb-2">
                            <h3 className="text-sm font-bold text-white/90">Listings Removed</h3>
                            <select
                                className="bg-white/20 border-none text-xs rounded-lg px-2 py-1 text-white outline-none cursor-pointer"
                                value={listingsRemovedTimeframe}
                                onChange={(e) => setListingsRemovedTimeframe(e.target.value as any)}
                            >
                                <option value="today" className="text-gray-900">Today</option>
                                <option value="week" className="text-gray-900">This Week</option>
                                <option value="month" className="text-gray-900">This Month</option>
                                <option value="year" className="text-gray-900">This Year</option>
                            </select>
                        </div>
                        <div className="text-3xl font-bold text-white">{listingsRemovedCount}</div>
                    </div>
                );

            case 'offers-declined':
                return (
                    <div className="h-full w-full bg-[#FB7185] rounded-2xl p-6 shadow-xl flex flex-col justify-between overflow-hidden">
                        <div className="flex items-center justify-between mb-2">
                            <h3 className="text-sm font-bold text-white/90">Offers Declined</h3>
                            <select
                                className="bg-white/20 border-none text-xs rounded-lg px-2 py-1 text-white outline-none cursor-pointer"
                                value={offersDeclinedTimeframe}
                                onChange={(e) => setOffersDeclinedTimeframe(e.target.value as any)}
                            >
                                <option value="today" className="text-gray-900">Today</option>
                                <option value="week" className="text-gray-900">This Week</option>
                                <option value="month" className="text-gray-900">This Month</option>
                                <option value="year" className="text-gray-900">This Year</option>
                            </select>
                        </div>
                        <div className="text-3xl font-bold text-white">{offersDeclinedCount}</div>
                    </div>
                );

            case 'deal-canceled':
                return (
                    <div className="h-full w-full bg-[#EF4444] rounded-2xl p-6 shadow-xl flex flex-col justify-between overflow-hidden">
                        <div className="flex items-center justify-between mb-2">
                            <h3 className="text-sm font-bold text-white/90">Deal Canceled</h3>
                            <select
                                className="bg-white/20 border-none text-xs rounded-lg px-2 py-1 text-white outline-none cursor-pointer"
                                value={dealCanceledTimeframe}
                                onChange={(e) => setDealCanceledTimeframe(e.target.value as any)}
                            >
                                <option value="today" className="text-gray-900">Today</option>
                                <option value="week" className="text-gray-900">This Week</option>
                                <option value="month" className="text-gray-900">This Month</option>
                                <option value="year" className="text-gray-900">This Year</option>
                            </select>
                        </div>
                        <div className="text-3xl font-bold text-white">{dealCanceledCount}</div>
                    </div>
                );

            case 'recent-deals':
                return (
                    <div className="h-full w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl p-6 shadow-xl flex flex-col overflow-hidden">
                        <div className="flex items-center justify-between mb-4 shrink-0">
                            <h3 className="text-lg font-bold text-gray-900 dark:text-white">Recent Deals</h3>
                            <button onClick={() => navigate('/pipeline')} className="text-sm text-blue-400 hover:text-blue-300 hover:underline">
                                View Pipeline
                            </button>
                        </div>
                        <div className="flex-1 min-h-0 flex gap-4 overflow-x-auto pb-2 scrollbar-thin scrollbar-thumb-gray-700 scrollbar-track-transparent items-start">
                            {recentDeals.slice(0, 10).map((deal, idx) => (
                                <div key={deal.id ? `${deal.id}-${idx}` : idx} className="min-w-[260px] w-[260px] shrink-0">
                                    <RecentDealCard deal={deal} onClick={onEdit} />
                                </div>
                            ))}
                            {recentDeals.length === 0 && (
                                <div className="w-full py-12 text-center text-gray-500">
                                    No recent deals found.
                                </div>
                            )}
                        </div>
                    </div>
                );

            case 'activity-feed':
                return (
                    <div className="h-full w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl p-6 shadow-xl flex flex-col overflow-hidden">
                        <div className="flex items-center justify-between mb-4 shrink-0">
                            <h3 className="text-lg font-bold text-gray-900 dark:text-white">Activity Feed</h3>
                            <MoreHorizontal size={16} className="text-gray-500 dark:text-gray-400 cursor-pointer hover:text-gray-900 dark:text-white" />
                        </div>
                        <div className="flex-1 min-h-0 space-y-6 overflow-y-auto custom-scrollbar pr-2">
                            {activities.length > 0 ? (
                                activities.map((activity) => (
                                    <div key={activity.id} className="relative pl-6 border-l border-gray-200 dark:border-gray-700 last:border-0 pb-6 last:pb-0">
                                        <div className="absolute -left-1.5 top-0 w-3 h-3 rounded-full bg-gray-200 dark:bg-gray-600 border-2 border-white dark:border-gray-800 ring-2 ring-white dark:ring-gray-800 group-hover:bg-blue-500 transition-colors"></div>
                                        <div className="flex items-start gap-3">
                                            <div className="w-8 h-8 rounded-full bg-gray-100 dark:bg-gray-700 flex items-center justify-center shrink-0 text-xs font-bold text-gray-600 dark:text-gray-300">
                                                {activity.user_name ? activity.user_name.split(' ').map((n) => n[0]).join('') : 'U'}
                                            </div>
                                            <div>
                                                <p className="text-sm text-gray-600 dark:text-gray-300">
                                                    <span className="font-bold text-gray-900 dark:text-white">{activity.user_name}</span> {activity.description}
                                                </p>
                                                <p className="text-xs text-gray-500 mt-1">{timeAgo(activity.created_at)}</p>
                                            </div>
                                        </div>
                                    </div>
                                ))
                            ) : (
                                <div className="text-center text-gray-500 py-8 text-sm">
                                    No recent activity
                                </div>
                            )}
                        </div>
                    </div>
                );

            case 'vetted-buyers-by-zip': {
                const { rows, maxCount, matchingBuyerCount } = vettedBuyersByZipData;
                return (
                    <div className="h-full w-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl p-6 shadow-xl flex flex-col overflow-hidden">
                        <div className="flex flex-wrap items-center justify-between gap-3 mb-4 shrink-0">
                            <div>
                                <h3 className="text-lg font-bold text-gray-900 dark:text-white">
                                    Vetted Buyers By Zip Code
                                </h3>
                                <p className="text-xs text-gray-500 dark:text-gray-400">
                                    {matchingBuyerCount} vetted {vettedBuyersStrategy === 'new-build' ? 'new build' : 'renovation'} buyer{matchingBuyerCount === 1 ? '' : 's'}
                                </p>
                            </div>

                            <div className="inline-flex items-center p-1 rounded-xl bg-gray-100 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 shrink-0">
                                <button
                                    type="button"
                                    onClick={() => setVettedBuyersStrategy('new-build')}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
                                        vettedBuyersStrategy === 'new-build'
                                            ? 'bg-blue-600 text-white shadow-sm'
                                            : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                                    }`}
                                >
                                    New Build Buyers
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setVettedBuyersStrategy('renovation')}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
                                        vettedBuyersStrategy === 'renovation'
                                            ? 'bg-blue-600 text-white shadow-sm'
                                            : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                                    }`}
                                >
                                    Renovation Buyers
                                </button>
                            </div>
                        </div>

                        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar pr-1 space-y-3.5">
                            {rows.length > 0 ? (
                                rows.map((row) => {
                                    const widthPct = maxCount > 0 ? Math.max(4, Math.round((row.count / maxCount) * 100)) : 0;
                                    return (
                                        <div key={row.zip} className="space-y-1.5">
                                            <div className="flex items-baseline justify-between gap-3 text-sm">
                                                <div className="min-w-0 truncate">
                                                    <span className="font-bold text-gray-900 dark:text-white">
                                                        {row.zip}
                                                    </span>
                                                    {row.area && (
                                                        <span className="ml-2 text-gray-500 dark:text-gray-400">
                                                            {row.area}
                                                        </span>
                                                    )}
                                                </div>
                                                <span className="font-semibold text-gray-900 dark:text-white tabular-nums shrink-0">
                                                    {row.count}
                                                </span>
                                            </div>
                                            <div className="w-full h-2.5 rounded-full bg-gray-100 dark:bg-gray-700/60 overflow-hidden">
                                                <div
                                                    className="h-full rounded-full bg-blue-500 transition-all duration-300"
                                                    style={{ width: `${widthPct}%` }}
                                                />
                                            </div>
                                        </div>
                                    );
                                })
                            ) : (
                                <div className="h-full flex flex-col items-center justify-center text-center text-gray-500 dark:text-gray-400 py-8 text-sm">
                                    No vetted {vettedBuyersStrategy === 'new-build' ? 'New Build' : 'Renovation'} buyers with target zip codes found.
                                </div>
                            )}
                        </div>
                    </div>
                );
            }

            case 'all-buyers':
            case 'vetted-buyers':
            case 'new-build-buyers':
            case 'renovation-buyers':
            case 'repeat-buyers': {
                const cardConfigs: Record<
                    'all-buyers' | 'vetted-buyers' | 'new-build-buyers' | 'renovation-buyers' | 'repeat-buyers',
                    {
                        label: string;
                        metric: { count: number; growthPct: number };
                        icon: React.ReactNode;
                        iconBoxClass: string;
                        hoverBorderClass: string;
                    }
                > = {
                    'all-buyers': {
                        label: 'All Buyers',
                        metric: dispositionBuyerMetrics.allBuyers,
                        icon: <Users size={18} />,
                        iconBoxClass: 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/20',
                        hoverBorderClass: 'hover:border-blue-500/50',
                    },
                    'vetted-buyers': {
                        label: 'Vetted Buyers',
                        metric:
                            vettedBuyersCardFilter === 'new-build'
                                ? dispositionBuyerMetrics.vettedBuyersNewBuild
                                : vettedBuyersCardFilter === 'reno'
                                  ? dispositionBuyerMetrics.vettedBuyersReno
                                  : dispositionBuyerMetrics.vettedBuyers,
                        icon: <ShieldCheck size={18} />,
                        iconBoxClass: 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/20',
                        hoverBorderClass: 'hover:border-sky-500/50',
                    },
                    'new-build-buyers': {
                        label: 'New Build Buyers',
                        metric:
                            newBuildBuyersCardFilter === 'active'
                                ? dispositionBuyerMetrics.newBuildBuyersActive
                                : dispositionBuyerMetrics.newBuildBuyers,
                        icon: <Building2 size={18} />,
                        iconBoxClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/20',
                        hoverBorderClass: 'hover:border-emerald-500/50',
                    },
                    'renovation-buyers': {
                        label: 'Renovation Buyers',
                        metric:
                            renovationBuyersCardFilter === 'active'
                                ? dispositionBuyerMetrics.renovationBuyersActive
                                : dispositionBuyerMetrics.renovationBuyers,
                        icon: <Hammer size={18} />,
                        iconBoxClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/20',
                        hoverBorderClass: 'hover:border-amber-500/50',
                    },
                    'repeat-buyers': {
                        label: 'Repeat Buyers',
                        metric: dispositionBuyerMetrics.repeatBuyers,
                        icon: <Repeat size={18} />,
                        iconBoxClass: 'bg-purple-500/15 text-purple-600 dark:text-purple-400 border-purple-500/20',
                        hoverBorderClass: 'hover:border-purple-500/50',
                    },
                };

                const cfg = cardConfigs[widgetType];
                const isVettedCard = widgetType === 'vetted-buyers';
                const isNewBuildCard = widgetType === 'new-build-buyers';
                const isRenoCard = widgetType === 'renovation-buyers';
                const hasBottomToggle = isVettedCard || isNewBuildCard || isRenoCard;
                return (
                    <div
                        className={`relative h-full w-full overflow-hidden rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 ${
                            hasBottomToggle ? 'p-4 justify-between' : 'p-5 justify-center'
                        } shadow-xl transition-all flex flex-col ${cfg.hoverBorderClass}`}
                    >
                        <div>
                            <div className={`flex items-center gap-3 ${hasBottomToggle ? 'mb-2' : 'mb-3.5'}`}>
                                <div className={`${hasBottomToggle ? 'w-8 h-8' : 'w-9 h-9'} rounded-lg border flex items-center justify-center shrink-0 ${cfg.iconBoxClass}`}>
                                    {cfg.icon}
                                </div>
                                <span className="text-sm font-medium text-gray-600 dark:text-gray-300 truncate">
                                    {cfg.label}
                                </span>
                            </div>
                            <div className="flex items-center gap-3">
                                <span className="text-3xl xl:text-4xl font-bold text-gray-900 dark:text-white tracking-tight tabular-nums leading-none">
                                    {cfg.metric.count.toLocaleString()}
                                </span>
                                <span
                                    title="30-day growth"
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 shrink-0 tabular-nums"
                                >
                                    <ArrowUpRight size={13} strokeWidth={2.5} />
                                    {cfg.metric.growthPct}%
                                </span>
                            </div>
                        </div>

                        {isVettedCard && (
                            <div className="flex items-center gap-0.5 p-0.5 mt-2 rounded-lg bg-gray-100 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 shrink-0 w-full">
                                {([
                                    { id: 'all', label: 'All', flexClass: 'flex-1' },
                                    { id: 'new-build', label: 'New Build', flexClass: 'flex-[1.65]' },
                                    { id: 'reno', label: 'Reno', flexClass: 'flex-1' },
                                ] as const).map((option) => {
                                    const isActive = vettedBuyersCardFilter === option.id;
                                    return (
                                        <button
                                            key={option.id}
                                            type="button"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setVettedBuyersCardFilter(option.id);
                                            }}
                                            className={`${option.flexClass} min-w-0 px-1.5 py-1 rounded-md text-[11px] font-semibold leading-tight transition-all whitespace-nowrap text-center ${
                                                isActive
                                                    ? 'bg-blue-600 text-white shadow-sm'
                                                    : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                                            }`}
                                        >
                                            {option.label}
                                        </button>
                                    );
                                })}
                            </div>
                        )}

                        {(isNewBuildCard || isRenoCard) && (
                            <div className="flex items-center gap-0.5 p-0.5 mt-2 rounded-lg bg-gray-100 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 shrink-0 w-full">
                                {([
                                    { id: 'all', label: 'All' },
                                    { id: 'active', label: 'Active' },
                                ] as const).map((option) => {
                                    const activeValue = isNewBuildCard ? newBuildBuyersCardFilter : renovationBuyersCardFilter;
                                    const setFilter = isNewBuildCard ? setNewBuildBuyersCardFilter : setRenovationBuyersCardFilter;
                                    const isActive = activeValue === option.id;
                                    return (
                                        <button
                                            key={option.id}
                                            type="button"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setFilter(option.id);
                                            }}
                                            className={`flex-1 min-w-0 px-2 py-1 rounded-md text-[11px] font-semibold leading-tight transition-all whitespace-nowrap text-center ${
                                                isActive
                                                    ? 'bg-blue-600 text-white shadow-sm'
                                                    : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                                            }`}
                                        >
                                            {option.label}
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                );
            }

            case 'buyer-investment-strategy':
                return (
                    <BuyerDonutWidget
                        title="Investment strategy"
                        segments={buyerDonutBreakdowns.strategySegments}
                        total={buyerDonutBreakdowns.total}
                        centerMode="primary-pct"
                    />
                );

            case 'buyer-classification':
                return (
                    <BuyerDonutWidget
                        title="Buyer classification"
                        segments={buyerDonutBreakdowns.classificationSegments}
                        total={buyerDonutBreakdowns.total}
                        centerMode="total-pct"
                    />
                );
        }
    };

    const renderTrend = (trend: number, isCurrency = false) => {
        const isPositive = trend >= 0;
        const Icon = isPositive ? TrendingUp : TrendingDown;
        const colorClass = isPositive ? 'text-green-400' : 'text-red-400';

        const formattedTrend = isCurrency
            ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(Math.abs(trend))
            : Math.abs(trend).toString();

        return (
            <div className={`flex items-center gap-1 text-sm ${colorClass}`}>
                <Icon size={14} />
                <span>{isPositive ? '+' : '-'}{formattedTrend}</span>
                <span className="text-gray-500 text-xs ml-1">vs last 7 days</span>
            </div>
        );
    };

    return (
        <div className="bg-gray-50 dark:bg-gray-900 min-h-full text-gray-900 dark:text-white font-sans">
            {/* Dashboard Navigation Bar */}
            <div className="bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700/80 px-6 pt-2.5 sticky top-0 z-30">
                <div className="flex items-end justify-between gap-4">
                    <div className="flex items-center overflow-x-auto gap-4 md:gap-5 no-scrollbar min-w-0 flex-1">
                        {dashboardTabs.map((tab) => {
                            const isActive = activeDashboardId === tab.id;
                            const displayName =
                                isEditMode && isActive && editingDashboardName.trim()
                                    ? editingDashboardName
                                    : tab.name;

                            if (isEditMode && isActive && isRenamingTab) {
                                return (
                                    <input
                                        key={tab.id}
                                        type="text"
                                        autoFocus
                                        value={editingDashboardName}
                                        size={Math.max(10, editingDashboardName.length + 1)}
                                        onChange={(e) => setEditingDashboardName(e.target.value)}
                                        onBlur={() => {
                                            if (!editingDashboardName.trim()) {
                                                setEditingDashboardName(preEditDashboardName || tab.name);
                                            }
                                            setIsRenamingTab(false);
                                        }}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                if (!editingDashboardName.trim()) {
                                                    setEditingDashboardName(preEditDashboardName || tab.name);
                                                }
                                                setIsRenamingTab(false);
                                            } else if (e.key === 'Escape') {
                                                e.preventDefault();
                                                setEditingDashboardName(preEditDashboardName || tab.name);
                                                setIsRenamingTab(false);
                                            }
                                        }}
                                        aria-label="Edit dashboard name"
                                        className="bg-transparent pb-2.5 px-1 text-sm font-bold text-blue-600 dark:text-blue-400 border-b-2 border-blue-600 dark:border-blue-400 outline-none shrink-0"
                                    />
                                );
                            }

                            return (
                                <div
                                    key={tab.id}
                                    className={`flex items-center gap-1 whitespace-nowrap pb-2.5 text-sm font-bold transition-all border-b-2 px-1 shrink-0 ${
                                        isActive
                                            ? 'text-blue-600 dark:text-blue-400 border-blue-600 dark:border-blue-400'
                                            : 'text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 border-transparent hover:border-gray-300 dark:hover:border-gray-600'
                                    }`}
                                >
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (isEditMode && isActive) {
                                                setEditingDashboardName(editingDashboardName || tab.name);
                                                setIsRenamingTab(true);
                                            } else {
                                                handleSelectDashboard(tab.id);
                                            }
                                        }}
                                        title={isEditMode && isActive ? 'Click to rename dashboard' : tab.name}
                                        className="flex items-center gap-1.5"
                                    >
                                        <span>{displayName}</span>
                                        {isEditMode && isActive && (
                                            <Pencil size={12} className="opacity-75" />
                                        )}
                                    </button>
                                    {isEditMode && (
                                        <button
                                            type="button"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                handleSetDefaultDashboard(tab);
                                            }}
                                            disabled={isSavingDashboard}
                                            title={tab.isDefault ? 'Default dashboard on load' : `Set "${displayName}" as default dashboard`}
                                            aria-label={tab.isDefault ? `${displayName} is default dashboard` : `Set ${displayName} as default dashboard`}
                                            className={`p-0.5 rounded transition-colors ${
                                                tab.isDefault
                                                    ? 'text-amber-500 hover:bg-amber-500/15'
                                                    : 'text-gray-400 hover:text-amber-500 hover:bg-amber-500/15'
                                            }`}
                                        >
                                            <Star size={13} className={tab.isDefault ? 'fill-amber-500' : ''} />
                                        </button>
                                    )}
                                    {isEditMode && !tab.isDefault && (
                                        <button
                                            type="button"
                                            onClick={() => setDashboardToDelete({ id: tab.id, name: displayName })}
                                            title={`Remove "${displayName}"`}
                                            aria-label={`Remove ${displayName}`}
                                            className="p-0.5 rounded text-gray-400 hover:text-red-500 hover:bg-red-500/15 transition-colors"
                                        >
                                            <X size={13} />
                                        </button>
                                    )}
                                </div>
                            );
                        })}

                        {isEditMode && (
                            <button
                                type="button"
                                onClick={handleOpenAddDashboardModal}
                                title="Add Dashboard"
                                aria-label="Add Dashboard"
                                className="shrink-0 inline-flex items-center justify-center pb-2.5 px-1 text-gray-500 hover:text-blue-600 dark:text-gray-400 dark:hover:text-blue-400 border-b-2 border-transparent transition-colors"
                            >
                                <PlusCircle size={16} />
                            </button>
                        )}
                    </div>

                    <div className="shrink-0 flex flex-wrap items-center gap-2 pb-2">
                        {!isEditMode ? (
                            <>
                                <button
                                    type="button"
                                    onClick={handleEnterEditMode}
                                    title="Edit Dashboard"
                                    aria-label="Edit Dashboard"
                                    className="p-2 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white transition-colors border border-gray-200 dark:border-gray-700"
                                >
                                    <Pencil size={15} />
                                </button>

                                <button
                                    onClick={() => {
                                        onAddDeal();
                                        navigate('/pipeline');
                                    }}
                                    className="flex items-center gap-1.5 px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-sm font-medium transition-colors shadow-lg shadow-blue-900/20"
                                >
                                    <Plus size={15} />
                                    Add Deal
                                </button>
                            </>
                        ) : (
                            <>
                                <button
                                    type="button"
                                    onClick={() => setIsAddWidgetDrawerOpen(true)}
                                    className="flex items-center gap-1.5 px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm font-medium transition-colors shadow-sm"
                                >
                                    <LayoutGrid size={15} />
                                    Add Widget
                                </button>

                                <button
                                    type="button"
                                    onClick={handleOpenSaveAsModal}
                                    disabled={isSavingDashboard}
                                    className="flex items-center gap-1.5 px-3.5 py-1.5 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-100 rounded-lg text-sm font-medium transition-colors border border-gray-300 dark:border-gray-600"
                                >
                                    <CopyPlus size={15} />
                                    Save As
                                </button>

                                <button
                                    type="button"
                                    onClick={handleSaveCurrentDashboard}
                                    disabled={isSavingDashboard}
                                    className="flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-sm font-medium transition-colors shadow-sm"
                                >
                                    <Save size={15} />
                                    {isSavingDashboard ? 'Saving...' : 'Save'}
                                </button>

                                <button
                                    type="button"
                                    onClick={handleResetToDefaultLayout}
                                    title="Reset widget positions to default"
                                    className="flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300 rounded-lg text-sm font-medium transition-colors border border-gray-200 dark:border-gray-700"
                                >
                                    <RotateCcw size={14} />
                                    Reset
                                </button>

                                <button
                                    type="button"
                                    onClick={handleCancelEditMode}
                                    title="Cancel edits"
                                    className="flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-300 rounded-lg text-sm font-medium transition-colors border border-gray-200 dark:border-gray-700"
                                >
                                    <X size={14} />
                                    Cancel
                                </button>
                            </>
                        )}
                    </div>
                </div>
            </div>

            <div className="p-6 space-y-6">
            {isEditMode && (
                <div className="px-4 py-2 rounded-xl bg-blue-500/10 border border-blue-500/25 text-xs md:text-sm text-blue-700 dark:text-blue-300 flex flex-wrap items-center justify-between gap-2">
                    <span>
                        <strong>Dashboard Edit Mode</strong> — drag empty canvas to box-select multiple widgets and move them together, drag any widget freely, resize from any edge or corner, click the dashboard name to rename, or remove widgets with <strong>×</strong>.
                    </span>
                    {selectedWidgetIds.length > 0 && (
                        <span className="inline-flex items-center gap-2 shrink-0 font-medium text-blue-600 dark:text-blue-200">
                            <span>{selectedWidgetIds.length} widget{selectedWidgetIds.length === 1 ? '' : 's'} selected</span>
                            <button
                                type="button"
                                onClick={() => setSelectedWidgetIds([])}
                                className="underline hover:no-underline opacity-85 hover:opacity-100"
                            >
                                Clear
                            </button>
                        </span>
                    )}
                </div>
            )}

            {saveFeedback && (
                <div
                    className={`px-4 py-2.5 rounded-xl text-sm font-medium border flex items-center justify-between ${
                        saveFeedback.type === 'success'
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-300'
                            : 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300'
                    }`}
                >
                    <span>{saveFeedback.text}</span>
                    <button
                        type="button"
                        onClick={() => setSaveFeedback(null)}
                        className="ml-4 opacity-70 hover:opacity-100"
                    >
                        <X size={15} />
                    </button>
                </div>
            )}

            {/* True Free-Form Canvas */}
            <div
                ref={canvasContainerRef}
                className={`relative z-0 w-full pb-6 ${
                    needsHorizontalScroll ? 'overflow-x-auto custom-scrollbar' : 'overflow-visible'
                }`}
            >
                <div
                    ref={canvasInnerRef}
                    onPointerDown={handleCanvasPointerDown}
                    className={`relative rounded-2xl ${
                        isEditMode ? 'border border-dashed border-blue-500/40 bg-white/40 dark:bg-gray-950/30 select-none cursor-crosshair' : ''
                    }`}
                    style={{
                        width: `${canvasBounds.width}px`,
                        height: `${canvasBounds.height}px`,
                        minHeight: '900px',
                        ...(isEditMode
                            ? {
                                  backgroundImage:
                                      'radial-gradient(circle, rgba(148, 163, 184, 0.25) 1px, transparent 1px)',
                                  backgroundSize: '20px 20px',
                              }
                            : {}),
                    }}
                >
                    {widgets.map((widget) => {
                        const meta = getWidgetMeta(widget.widgetType);
                        const isSelected = selectedWidgetIds.includes(widget.id);
                        const isDraggingGroup = draggingWidgetIds.includes(widget.id);
                        return (
                            <FreeFormWidgetFrame
                                key={widget.id}
                                item={widget}
                                title={meta.title}
                                minWidth={meta.minWidth}
                                minHeight={meta.minHeight}
                                scaleX={scaleX}
                                isEditMode={isEditMode}
                                isSelected={isSelected}
                                isDraggingGroup={isDraggingGroup}
                                isPrimaryDragging={primaryDraggingWidgetId === widget.id}
                                selectedCount={isSelected ? selectedWidgetIds.length : 0}
                                onStartDrag={handleStartWidgetDrag}
                                onChange={handleUpdateWidget}
                                onBringToFront={handleBringToFront}
                                onRemove={handleRemoveWidget}
                            >
                                {renderWidgetContent(widget.widgetType)}
                            </FreeFormWidgetFrame>
                        );
                    })}

                    {isEditMode && marqueeBox && (
                        <div
                            aria-hidden="true"
                            className="absolute pointer-events-none z-50 rounded-sm border border-blue-500 bg-blue-500/15 shadow-sm"
                            style={{
                                left: `${marqueeBox.x}px`,
                                top: `${marqueeBox.y}px`,
                                width: `${marqueeBox.width}px`,
                                height: `${marqueeBox.height}px`,
                            }}
                        />
                    )}

                    {widgets.length === 0 && (
                        <div className="absolute inset-0 flex flex-col items-center justify-center text-gray-500 dark:text-gray-400">
                            <p className="text-base font-medium mb-3">
                                This dashboard is blank. Add widgets to customize your layout.
                            </p>
                            <button
                                type="button"
                                onClick={() => {
                                    if (!isEditMode) {
                                        handleEnterEditMode();
                                    }
                                    setIsAddWidgetDrawerOpen(true);
                                }}
                                className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm font-medium transition-colors shadow-sm"
                            >
                                <LayoutGrid size={16} />
                                Add Widget
                            </button>
                        </div>
                    )}
                </div>
            </div>

            {/* Right-Hand Add Widget Drawer */}
            <AddWidgetDrawer
                isOpen={isAddWidgetDrawerOpen}
                onClose={() => setIsAddWidgetDrawerOpen(false)}
                currentWidgets={widgets}
                onAddWidget={handleAddWidget}
            />

            {/* Create Blank Dashboard Modal */}
            {isAddDashboardModalOpen && (
                <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
                    <div
                        onClick={() => !isSavingDashboard && setIsAddDashboardModalOpen(false)}
                        className="fixed inset-0 bg-black/55 backdrop-blur-xs"
                    />
                    <form
                        onSubmit={handleCreateBlankDashboard}
                        className="relative z-10 w-full max-w-md rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-6 shadow-2xl space-y-4"
                    >
                        <div className="flex items-center justify-between">
                            <h3 className="text-lg font-bold text-gray-900 dark:text-white">
                                Create Blank Dashboard
                            </h3>
                            <button
                                type="button"
                                onClick={() => setIsAddDashboardModalOpen(false)}
                                className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <div>
                            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
                                Dashboard Name
                            </label>
                            <input
                                type="text"
                                autoFocus
                                required
                                value={newDashboardName}
                                onChange={(e) => setNewDashboardName(e.target.value)}
                                placeholder="e.g. Dispo Overview"
                                className="w-full px-3.5 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                            />
                            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1.5">
                                Starts with a blank canvas in Edit Mode so you can add and arrange any widgets freely.
                            </p>
                        </div>

                        <div className="flex items-center justify-end gap-2.5 pt-2">
                            <button
                                type="button"
                                onClick={() => setIsAddDashboardModalOpen(false)}
                                disabled={isSavingDashboard}
                                className="px-4 py-2 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={!newDashboardName.trim() || isSavingDashboard}
                                className="px-4 py-2 rounded-lg text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 transition-colors"
                            >
                                {isSavingDashboard ? 'Creating...' : 'Create Dashboard'}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {/* Save As Custom Dashboard Modal */}
            {isSaveAsModalOpen && (
                <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
                    <div
                        onClick={() => !isSavingDashboard && setIsSaveAsModalOpen(false)}
                        className="fixed inset-0 bg-black/55 backdrop-blur-xs"
                    />
                    <form
                        onSubmit={handleConfirmSaveAs}
                        className="relative z-10 w-full max-w-md rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-6 shadow-2xl space-y-4"
                    >
                        <div className="flex items-center justify-between">
                            <h3 className="text-lg font-bold text-gray-900 dark:text-white">
                                Save Custom Dashboard As
                            </h3>
                            <button
                                type="button"
                                onClick={() => setIsSaveAsModalOpen(false)}
                                className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <div>
                            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
                                Dashboard Name
                            </label>
                            <input
                                type="text"
                                autoFocus
                                required
                                value={saveAsName}
                                onChange={(e) => setSaveAsName(e.target.value)}
                                placeholder="e.g. Acquisitions Executive View"
                                className="w-full px-3.5 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                            />
                        </div>

                        <div className="flex items-center justify-end gap-2.5 pt-2">
                            <button
                                type="button"
                                onClick={() => setIsSaveAsModalOpen(false)}
                                disabled={isSavingDashboard}
                                className="px-4 py-2 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={!saveAsName.trim() || isSavingDashboard}
                                className="px-4 py-2 rounded-lg text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 transition-colors"
                            >
                                {isSavingDashboard ? 'Saving...' : 'Save Dashboard'}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {/* Confirm Remove Dashboard Modal */}
            {dashboardToDelete && (
                <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
                    <div
                        onClick={() => !isDeletingDashboard && setDashboardToDelete(null)}
                        className="fixed inset-0 bg-black/55 backdrop-blur-xs"
                    />
                    <div className="relative z-10 w-full max-w-md rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-6 shadow-2xl space-y-4">
                        <div className="flex items-center justify-between">
                            <h3 className="text-lg font-bold text-gray-900 dark:text-white">
                                Remove Dashboard
                            </h3>
                            <button
                                type="button"
                                onClick={() => !isDeletingDashboard && setDashboardToDelete(null)}
                                className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <p className="text-sm text-gray-600 dark:text-gray-300 leading-relaxed">
                            Are you sure you want to remove <span className="font-semibold text-gray-900 dark:text-white">"{dashboardToDelete.name}"</span>? This will delete the dashboard and its saved widget layout.
                        </p>

                        <div className="flex items-center justify-end gap-2.5 pt-2">
                            <button
                                type="button"
                                onClick={() => setDashboardToDelete(null)}
                                disabled={isDeletingDashboard}
                                className="px-4 py-2 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={handleConfirmDeleteDashboard}
                                disabled={isDeletingDashboard}
                                className="px-4 py-2 rounded-lg text-sm font-medium text-white bg-red-600 hover:bg-red-500 disabled:opacity-50 transition-colors"
                            >
                                {isDeletingDashboard ? 'Removing...' : 'Remove Dashboard'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
            </div>
        </div>
    );
};

