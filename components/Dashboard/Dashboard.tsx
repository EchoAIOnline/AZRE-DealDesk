import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Deal, Agent, Buyer, User as UserType, ActivityLog, OffMarketProperty, DashboardWidgetItem, DashboardWidgetType, CustomDashboard } from '../../types';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Plus, PlusCircle, TrendingUp, TrendingDown, Briefcase, FileText, DollarSign, CheckCircle, MoreHorizontal, Pencil, Save, CopyPlus, RotateCcw, X, LayoutGrid, Users, ShieldCheck, Building2, Hammer, Repeat, ArrowUpRight } from 'lucide-react';
import { formatCurrency, generateId, timeAgo } from '../../services/utils';
import { POTENTIAL_STATUSES, UNDER_CONTRACT_STATUSES, DECLINED_STATUSES, CLOSED_STATUSES } from '../../constants';
import { RecentDealCard } from './RecentDealCard';
import { activityLogService } from '../../services/activityLogService';
import { api, supabase } from '../../services/api';
import { FreeFormWidgetFrame } from './FreeFormWidgetFrame';
import { AddWidgetDrawer } from './AddWidgetDrawer';
import { DashboardWidgetMeta, getDefaultDashboardWidgets, getWidgetMeta } from './dashboardWidgets';
import { BuyerDonutWidget } from './BuyerDonutWidget';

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
const ACTIVE_DASHBOARD_STORAGE_KEY = 'azre_active_dashboard_id_v1';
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

const ZIP_AREA_LABELS: Record<string, string> = {
    '30004': 'Milton / Alpharetta',
    '30005': 'Alpharetta / Windward',
    '30009': 'Alpharetta',
    '30022': 'Johns Creek / Alpharetta',
    '30024': 'Suwanee',
    '30030': 'Decatur',
    '30032': 'Decatur',
    '30033': 'North Decatur',
    '30062': 'East Cobb / Marietta',
    '30064': 'West Marietta',
    '30066': 'Northeast Marietta',
    '30067': 'East Cobb / Marietta',
    '30068': 'East Cobb',
    '30075': 'Roswell',
    '30076': 'Roswell',
    '30080': 'Smyrna',
    '30082': 'Smyrna',
    '30092': 'Peachtree Corners',
    '30097': 'Johns Creek / Duluth',
    '30305': 'Buckhead',
    '30306': 'Morningside / Virginia-Highland',
    '30307': 'Candler Park / Inman Park',
    '30308': 'Midtown',
    '30309': 'Midtown / Ansley Park',
    '30310': 'West End / Oakland City',
    '30311': 'Cascade',
    '30312': 'Grant Park / Reynoldstown',
    '30314': 'Westside / Vine City',
    '30315': 'South Atlanta / Peoplestown',
    '30316': 'East Atlanta / Kirkwood',
    '30317': 'East Lake / Kirkwood',
    '30318': 'West Midtown / Howell Mill',
    '30319': 'Brookhaven',
    '30324': 'LaVista Park / Lindbergh',
    '30326': 'Buckhead / Lenox',
    '30327': 'Buckhead',
    '30328': 'Sandy Springs',
    '30329': 'Briarcliff / Toco Hills',
    '30338': 'Dunwoody',
    '30339': 'Vinings / Cumberland',
    '30340': 'Doraville',
    '30341': 'Chamblee',
    '30342': 'North Buckhead',
    '30344': 'East Point',
    '30345': 'Northlake / Briarlake',
    '30350': 'Sandy Springs',
};

export const Dashboard: React.FC<DashboardProps> = ({ currentUser, deals, agents, buyers, onEdit, onUpdate, onDelete, onMove, onAddDeal }) => {
    const navigate = useNavigate();
    // Default Theme Images
    const DEFAULT_THEME_IMAGES = {
        totalDeals: 'https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?auto=format&fit=crop&q=80&w=800', // Skyscrapers/Business
        underContract: 'https://images.unsplash.com/photo-1556761175-5973dc0f32e7?auto=format&fit=crop&q=80&w=800', // Meeting/Signing
        potentialRevenue: 'https://images.unsplash.com/photo-1554224155-6726b3ff858f?auto=format&fit=crop&q=80&w=800', // Finance/Accounting
        closedDeals: 'https://images.unsplash.com/photo-1560518883-ce09059eeffa?auto=format&fit=crop&q=80&w=800' // Keys/Property
    };

    // KPI Calculations
    const kpis = useMemo(() => {
        const now = new Date();
        // Use 7-day trend comparison
        const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        const twoWeeksAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

        const getDealsInPeriod = (start: Date, end: Date) => {
            return deals.filter(d => {
                // Use createdAt or fallback to now
                const date = new Date(d.createdAt || new Date());
                return date >= start && date < end;
            });
        };

        const currentPeriodDeals = getDealsInPeriod(oneWeekAgo, now);
        const previousPeriodDeals = getDealsInPeriod(twoWeeksAgo, oneWeekAgo);

        const calculateTrend = (current: number, previous: number) => {
            return current - previous;
        };

        // Active Statuses
        const activeStatuses = [...POTENTIAL_STATUSES, ...UNDER_CONTRACT_STATUSES];

        // Total Deals (Active Pipeline)
        const totalDeals = deals.filter(d => activeStatuses.includes(d.offerDecision)).length;
        const currentTotal = currentPeriodDeals.filter(d => activeStatuses.includes(d.offerDecision)).length;
        const previousTotal = previousPeriodDeals.filter(d => activeStatuses.includes(d.offerDecision)).length;
        const totalTrend = calculateTrend(currentTotal, previousTotal);

        // Under Contract
        const underContract = deals.filter(d => UNDER_CONTRACT_STATUSES.includes(d.offerDecision)).length;
        const currentUC = currentPeriodDeals.filter(d => UNDER_CONTRACT_STATUSES.includes(d.offerDecision)).length;
        const previousUC = previousPeriodDeals.filter(d => UNDER_CONTRACT_STATUSES.includes(d.offerDecision)).length;
        const ucTrend = calculateTrend(currentUC, previousUC);

        // Closed Deals
        const closedDeals = deals.filter(d => CLOSED_STATUSES.includes(d.offerDecision)).length;
        const currentClosed = currentPeriodDeals.filter(d => CLOSED_STATUSES.includes(d.offerDecision)).length;
        const previousClosed = previousPeriodDeals.filter(d => CLOSED_STATUSES.includes(d.offerDecision)).length;
        const closedTrend = calculateTrend(currentClosed, previousClosed);

        // Potential Revenue (Sum of desiredWholesaleProfit for Active Deals)
        const potentialRevenue = deals
            .filter(d => activeStatuses.includes(d.offerDecision))
            .reduce((sum, d) => sum + (d.desiredWholesaleProfit || 0), 0);
        
        const currentRevenue = currentPeriodDeals
            .filter(d => activeStatuses.includes(d.offerDecision))
            .reduce((sum, d) => sum + (d.desiredWholesaleProfit || 0), 0);
        const previousRevenue = previousPeriodDeals
            .filter(d => activeStatuses.includes(d.offerDecision))
            .reduce((sum, d) => sum + (d.desiredWholesaleProfit || 0), 0);
        const revenueTrend = calculateTrend(currentRevenue, previousRevenue);

        return {
            totalDeals, totalTrend,
            underContract, ucTrend,
            closedDeals, closedTrend,
            potentialRevenue, revenueTrend
        };
    }, [deals]);

    // Sort deals by newest first for Recent Deals section
    const recentDeals = useMemo(() => {
        const unique = Array.from(new Map(deals.map(d => [d.id, d])).values());
        return unique
            .filter(d => !d.pipelineType || d.pipelineType === 'mls' || d.pipelineType === 'off-market' || d.pipelineType === 'dfd' || d.pipelineType === 'azre-queue')
            .sort((a, b) => {
                const dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
                const dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
                return dateB - dateA;
            });
    }, [deals]);

    // Chart Data Calculation (Last 14 Days Daily)
    const chartData = useMemo(() => {
        const days = 14;
        const data = [];
        const now = new Date();

        for (let i = days - 1; i >= 0; i--) {
            const date = new Date(now);
            date.setDate(now.getDate() - i);
            date.setHours(0, 0, 0, 0);
            
            const nextDate = new Date(date);
            nextDate.setDate(date.getDate() + 1);

            // Format: "Oct 24"
            const label = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' });

            const dealsInDay = deals.filter(d => {
                const dDate = new Date(d.createdAt || new Date());
                return dDate >= date && dDate < nextDate;
            });

            data.push({
                name: label,
                Potential: dealsInDay.filter(d => POTENTIAL_STATUSES.includes(d.offerDecision)).length,
                UnderContract: dealsInDay.filter(d => UNDER_CONTRACT_STATUSES.includes(d.offerDecision)).length,
                Closed: dealsInDay.filter(d => CLOSED_STATUSES.includes(d.offerDecision)).length,
                Declined: dealsInDay.filter(d => DECLINED_STATUSES.includes(d.offerDecision)).length
            });
        }
        return data;
    }, [deals]);

    // Real Upcoming Tasks from Agents & Buyers
    const upcomingTasks = useMemo(() => {
        const tasks: { id: string; title: string; date: Date; type: 'agent' | 'buyer'; timeDisplay: string }[] = [];
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        // Process Agents
        agents.forEach(agent => {
            if (agent.nextFollowUpDate) {
                // Parse "YYYY-MM-DD"
                const [y, m, d] = agent.nextFollowUpDate.split('-').map(Number);
                const date = new Date(y, m - 1, d);
                if (date >= today) {
                    tasks.push({
                        id: agent.id,
                        title: `Follow up with ${agent.name}`,
                        date: date,
                        type: 'agent',
                        timeDisplay: date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                    });
                }
            }
        });

        // Process Buyers
        buyers.forEach(buyer => {
            if (buyer.nextFollowUpDate) {
                const [y, m, d] = buyer.nextFollowUpDate.split('-').map(Number);
                const date = new Date(y, m - 1, d);
                if (date >= today) {
                    tasks.push({
                        id: buyer.id,
                        title: `Follow up with buyer ${buyer.name}`,
                        date: date,
                        type: 'buyer',
                        timeDisplay: date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                    });
                }
            }
        });

        // Sort by Date Ascending
        return tasks.sort((a, b) => a.date.getTime() - b.date.getTime()).slice(0, 20);
    }, [agents, buyers]);

    // Real Activity Feed
    const [activities, setActivities] = useState<ActivityLog[]>([]);
    const [loiLogs, setLoiLogs] = useState<ActivityLog[]>([]);
    const [ownerTextLogs, setOwnerTextLogs] = useState<ActivityLog[]>([]);
    const [offMarketProps, setOffMarketProps] = useState<Pick<OffMarketProperty, 'id' | 'created_at' | 'Text Message 1 Sent' | 'Text Message 2 Sent' | 'Text Message 3 Sent' | 'TMS 1 Date and Time' | 'TMS 2 Date and Time' | 'TMS 3 Date and Time' | 'Called Owner Try 1' | 'Called Owner Try 2' | 'Called Owner Try 3' | 'Called Try 1 Date and Time' | 'Called Try 2 Date and Time' | 'Called Try 3 Date and Time'>[]>([]);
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
            
            const loiLogsData = await activityLogService.getLogsByActionType('LOI_SENT');
            setLoiLogs(loiLogsData);

            const ownerTextLogsData = await activityLogService.getLogsByActionType('OWNER_TEXT_SENT');
            setOwnerTextLogs(ownerTextLogsData);

            try {
                const users = await api.load('Users') as UserType[];
                setAllUsers(users);
            } catch (e) {
                console.error("Failed to fetch users", e);
            }

            try {
                const PAGE_SIZE = 1000;
                const rows: Pick<OffMarketProperty, 'id' | 'created_at' | 'Text Message 1 Sent' | 'Text Message 2 Sent' | 'Text Message 3 Sent' | 'TMS 1 Date and Time' | 'TMS 2 Date and Time' | 'TMS 3 Date and Time' | 'Called Owner Try 1' | 'Called Owner Try 2' | 'Called Owner Try 3' | 'Called Try 1 Date and Time' | 'Called Try 2 Date and Time' | 'Called Try 3 Date and Time'>[] = [];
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
                            rows.push({
                                id: row.id,
                                created_at: row.created_at ?? null,
                                'Text Message 1 Sent': row['Text Message 1 Sent'] ?? null,
                                'Text Message 2 Sent': row['Text Message 2 Sent'] ?? null,
                                'Text Message 3 Sent': row['Text Message 3 Sent'] ?? null,
                                'TMS 1 Date and Time': row['TMS 1 Date and Time'] ?? null,
                                'TMS 2 Date and Time': row['TMS 2 Date and Time'] ?? null,
                                'TMS 3 Date and Time': row['TMS 3 Date and Time'] ?? null,
                                'Called Owner Try 1': row['Called Owner Try 1'] ?? null,
                                'Called Owner Try 2': row['Called Owner Try 2'] ?? null,
                                'Called Owner Try 3': row['Called Owner Try 3'] ?? null,
                                'Called Try 1 Date and Time': row['Called Try 1 Date and Time'] ?? null,
                                'Called Try 2 Date and Time': row['Called Try 2 Date and Time'] ?? null,
                                'Called Try 3 Date and Time': row['Called Try 3 Date and Time'] ?? null,
                            });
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

    const getStartDateForTimeframe = (timeframe: 'today' | 'week' | 'month' | 'year') => {
        const now = new Date();
        const startDate = new Date();
        if (timeframe === 'today') {
            startDate.setHours(0, 0, 0, 0);
        } else if (timeframe === 'week') {
            const day = startDate.getDay();
            const diff = startDate.getDate() - day + (day === 0 ? -6 : 1);
            startDate.setDate(diff);
            startDate.setHours(0, 0, 0, 0);
        }
        if (timeframe === 'month') {
            startDate.setDate(1);
            startDate.setHours(0, 0, 0, 0);
        }
        if (timeframe === 'year') {
            startDate.setMonth(0, 1);
            startDate.setHours(0, 0, 0, 0);
        }
        return startDate;
    };

    const totalLoisSent = useMemo(() => {
        const startDate = getStartDateForTimeframe(totalLoisTimeframe);
        return deals.filter(d => {
            const hasLoi = d.loiSent || d.offerDecision === 'Made Written Offer On Property';
            if (!hasLoi) return false;
            
            let dateToUseStr = d.loiSentDate || d.createdAt;
            if (d.offerDecisionTracking && d.offerDecisionTracking.length > 0) {
                 const tracking = d.offerDecisionTracking.find(t => t.status === 'Made Written Offer On Property');
                 if (tracking) dateToUseStr = tracking.date;
            }
            const dateToUse = dateToUseStr ? new Date(dateToUseStr) : new Date();
            return dateToUse >= startDate;
        }).reduce((sum, d) => sum + Math.max(1, d.dispo?.loiSentAgents?.length || 1), 0);
    }, [deals, totalLoisTimeframe]);

    const loiSentByUser = useMemo(() => {
        const startDate = getStartDateForTimeframe(userLoisTimeframe);
        const counts: Record<string, number> = {};
        
        allUsers.forEach(u => {
            counts[u.name] = 0;
        });

        // Add any missing users from the deals just in case
        deals.forEach(d => {
            const hasLoi = d.loiSent || d.offerDecision === 'Made Written Offer On Property';
            if (!hasLoi) return;
            
            let dateToUseStr = d.loiSentDate || d.createdAt;
            let sentBy = d.loiSentBy || d.acquisitionManager || 'Unknown User';
            
            if (d.offerDecisionTracking && d.offerDecisionTracking.length > 0) {
                 const tracking = d.offerDecisionTracking.find(t => t.status === 'Made Written Offer On Property');
                 if (tracking) { 
                     dateToUseStr = tracking.date;
                     sentBy = tracking.user || sentBy;
                 }
            }
            const dateToUse = dateToUseStr ? new Date(dateToUseStr) : new Date();
            if (dateToUse >= startDate) {
                if (counts[sentBy] === undefined) counts[sentBy] = 0;
                counts[sentBy] += Math.max(1, d.dispo?.loiSentAgents?.length || 1);
            }
        });
        
        return counts;
    }, [deals, userLoisTimeframe, allUsers]);

    const dealsAddedCount = useMemo(() => {
        const startDate = getStartDateForTimeframe(dealsAddedTimeframe);
        return deals.filter(d => new Date(d.createdAt || new Date()) >= startDate).length;
    }, [deals, dealsAddedTimeframe]);

    const listingsRemovedCount = useMemo(() => {
        const startDate = getStartDateForTimeframe(listingsRemovedTimeframe);
        return deals.filter(d => d.offerDecision === 'Listing Removed - Now Off Market' && new Date(d.createdAt || new Date()) >= startDate).length;
    }, [deals, listingsRemovedTimeframe]);

    const offersDeclinedCount = useMemo(() => {
        const startDate = getStartDateForTimeframe(offersDeclinedTimeframe);
        return deals.filter(d => (d.offerDecision === 'Offer Declined' || d.offerDecision === 'Offer Declined and Sold') && new Date(d.createdAt || new Date()) >= startDate).length;
    }, [deals, offersDeclinedTimeframe]);

    const dealCanceledCount = useMemo(() => {
        const startDate = getStartDateForTimeframe(dealCanceledTimeframe);
        return deals.filter(d => (d.offerDecision === 'Deal Canceled' || d.offerDecision === 'Canceled') && new Date(d.createdAt || new Date()) >= startDate).length;
    }, [deals, dealCanceledTimeframe]);

    const totalAgentTextsSent = useMemo(() => {
        const startDate = getStartDateForTimeframe(totalAgentTextsTimeframe);
        return agents.filter(a => {
            const dateStr = a.agentRelationshipDates?.sentTextToAgent || (a as any).sentTextToAgentDate;
            if (!dateStr) return false;
            return new Date(dateStr) >= startDate;
        }).length;
    }, [agents, totalAgentTextsTimeframe]);

    const agentTextsSentByUser = useMemo(() => {
        const startDate = getStartDateForTimeframe(userAgentTextsTimeframe);
        const counts: Record<string, number> = {};
        
        allUsers.forEach(u => {
            counts[u.name] = 0;
        });

        agents.forEach(a => {
            const dateStr = a.agentRelationshipDates?.sentTextToAgent || (a as any).sentTextToAgentDate;
            if (!dateStr) return;
            const dateToUse = new Date(dateStr);
            let sentBy = a.acquisitionManager || 'Unknown User';
            if (dateToUse >= startDate) {
                if (counts[sentBy] === undefined) counts[sentBy] = 0;
                counts[sentBy] += 1;
            }
        });
        
        return counts;
    }, [agents, userAgentTextsTimeframe, allUsers]);

    const agentConversationsCount = useMemo(() => {
        const startDate = getStartDateForTimeframe(agentConvosTimeframe);
        return agents.filter(a => {
            const dateStr = a.agentRelationshipDates?.spokeWithAgent || (a as any).spokeWithAgentDate;
            if (!dateStr) return false;
            return new Date(dateStr) >= startDate;
        }).length;
    }, [agents, agentConvosTimeframe]);

    const getLatestActiveTimestamp = (pairs: Array<[boolean | null | undefined, string | null | undefined]>): string | null => {
        let latestStr: string | null = null;
        let latestMs = -Infinity;
        for (const [flag, ts] of pairs) {
            if (flag === true && ts) {
                const ms = new Date(ts).getTime();
                if (!Number.isNaN(ms) && ms > latestMs) {
                    latestMs = ms;
                    latestStr = ts;
                }
            }
        }
        return latestStr;
    };

    type OffMarketMetricRow = Pick<OffMarketProperty, 'id' | 'created_at' | 'Text Message 1 Sent' | 'Text Message 2 Sent' | 'Text Message 3 Sent' | 'TMS 1 Date and Time' | 'TMS 2 Date and Time' | 'TMS 3 Date and Time' | 'Called Owner Try 1' | 'Called Owner Try 2' | 'Called Owner Try 3' | 'Called Try 1 Date and Time' | 'Called Try 2 Date and Time' | 'Called Try 3 Date and Time'>;

    const getOwnerTextTimestamp = (p: OffMarketMetricRow) =>
        getLatestActiveTimestamp([
            [p['Text Message 1 Sent'], p['TMS 1 Date and Time']],
            [p['Text Message 2 Sent'], p['TMS 2 Date and Time']],
            [p['Text Message 3 Sent'], p['TMS 3 Date and Time']],
        ]);

    const getOwnerCalledTimestamp = (p: OffMarketMetricRow) =>
        getLatestActiveTimestamp([
            [p['Called Owner Try 1'], p['Called Try 1 Date and Time']],
            [p['Called Owner Try 2'], p['Called Try 2 Date and Time']],
            [p['Called Owner Try 3'], p['Called Try 3 Date and Time']],
        ]);

    const hasAnyOwnerTextSent = (p: Pick<OffMarketProperty, 'Text Message 1 Sent' | 'Text Message 2 Sent' | 'Text Message 3 Sent'>) =>
        p['Text Message 1 Sent'] === true || p['Text Message 2 Sent'] === true || p['Text Message 3 Sent'] === true;

    const totalOwnerTextsSent = useMemo(() => {
        const startDate = getStartDateForTimeframe(totalOwnerTextsTimeframe);
        return offMarketProps.filter(p => {
            const dateStr = getOwnerTextTimestamp(p);
            if (!dateStr) return false;
            return new Date(dateStr) >= startDate;
        }).length;
    }, [offMarketProps, totalOwnerTextsTimeframe]);

    const ownerTextsSentByUser = useMemo(() => {
        const startDate = getStartDateForTimeframe(userOwnerTextsTimeframe);
        const counts: Record<string, number> = {};

        allUsers.forEach(u => {
            counts[u.name] = 0;
        });

        const propMap = new Map<string, OffMarketMetricRow>();
        offMarketProps.forEach(p => {
            propMap.set(String(p.id), p);
        });

        const seenPropertyIds = new Set<string>();
        ownerTextLogs.forEach(log => {
            const entityId = String(log.entity_id || '');
            if (entityId) {
                if (seenPropertyIds.has(entityId)) return;
                const matchedProp = propMap.get(entityId);
                if (matchedProp && !hasAnyOwnerTextSent(matchedProp)) {
                    return;
                }
                seenPropertyIds.add(entityId);
            }

            const matchedProp = entityId ? propMap.get(entityId) : undefined;
            const dateStr = (matchedProp ? getOwnerTextTimestamp(matchedProp) : null) || log.metadata?.tmsDateTime || log.created_at;
            if (!dateStr) return;

            const dateToUse = new Date(dateStr);
            const sentBy = log.user_name || 'Unknown User';
            if (dateToUse >= startDate) {
                if (counts[sentBy] === undefined) counts[sentBy] = 0;
                counts[sentBy] += 1;
            }
        });

        return counts;
    }, [ownerTextLogs, offMarketProps, userOwnerTextsTimeframe, allUsers]);

    const ownerConversationsCount = useMemo(() => {
        const startDate = getStartDateForTimeframe(ownerConvosTimeframe);
        return offMarketProps.filter(p => {
            const dateStr = getOwnerCalledTimestamp(p);
            if (!dateStr) return false;
            return new Date(dateStr) >= startDate;
        }).length;
    }, [offMarketProps, ownerConvosTimeframe]);

    const [vettedBuyersStrategy, setVettedBuyersStrategy] = useState<'new-build' | 'renovation'>('new-build');

    const vettedBuyersByZipData = useMemo(() => {
        const counts = new Map<string, { count: number; area?: string }>();
        let matchingBuyerCount = 0;

        buyers.forEach((buyer) => {
            const statusStr = String(buyer.status || '').toLowerCase();
            if (!statusStr.includes('vetted') || statusStr.includes('deactivated')) {
                return;
            }

            const strategies = (buyer.buyBox?.propertyTypes || []).map((t) => String(t).trim().toLowerCase());
            const matchesStrategy =
                vettedBuyersStrategy === 'new-build'
                    ? strategies.some((s) => s === 'new build' || s === 'new construction' || s.includes('new build') || s.includes('new construction'))
                    : strategies.some((s) => s === 'renovation' || s === 'reno' || s === 'fix & flip' || s === 'flip' || s.includes('renovat'));

            if (!matchesStrategy) return;
            matchingBuyerCount += 1;

            const rawLocations = String(buyer.buyBox?.locations || '').trim();
            if (!rawLocations) return;

            const seenZipsForBuyer = new Set<string>();
            rawLocations
                .split(',')
                .map((part) => part.trim())
                .filter(Boolean)
                .forEach((token) => {
                    const zipMatch = token.match(/\b(\d{5})\b/);
                    if (!zipMatch) return;
                    const zip = zipMatch[1];
                    if (seenZipsForBuyer.has(zip)) return;
                    seenZipsForBuyer.add(zip);

                    const inlineArea = token
                        .replace(/zip(\s*code)?\s*:/i, '')
                        .replace(zip, '')
                        .replace(/^[\s\-–—:/()]+|[\s\-–—:/()]+$/g, '')
                        .trim();
                    const area = ZIP_AREA_LABELS[zip] || inlineArea || undefined;

                    const existing = counts.get(zip);
                    if (existing) {
                        existing.count += 1;
                        if (!existing.area && area) existing.area = area;
                    } else {
                        counts.set(zip, { count: 1, area });
                    }
                });
        });

        const rows = Array.from(counts.entries())
            .map(([zip, info]) => ({
                zip,
                area: info.area,
                count: info.count,
            }))
            .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.zip.localeCompare(b.zip)));

        const maxCount = rows.length > 0 ? rows[0].count : 0;
        return { rows, maxCount, matchingBuyerCount };
    }, [buyers, vettedBuyersStrategy]);

    const dispositionBuyerMetrics = useMemo(() => {
        const cutoffMs = Date.now() - 30 * 24 * 60 * 60 * 1000;
        const summarize = (list: Buyer[]) => {
            const count = list.length;
            const recentCount = list.filter((b) => {
                const dateStr = b.dateAdded || b.createdAt;
                if (!dateStr) return false;
                const ms = new Date(dateStr).getTime();
                return !Number.isNaN(ms) && ms >= cutoffMs;
            }).length;
            const previousCount = count - recentCount;
            const growthPct =
                previousCount > 0
                    ? Math.round((recentCount / previousCount) * 100)
                    : count > 0 && recentCount > 0
                        ? 100
                        : 0;
            return { count, growthPct };
        };

        const getStrategies = (buyer: Buyer): string[] => {
            const raw = buyer.buyBox?.propertyTypes;
            const list = Array.isArray(raw)
                ? raw
                : typeof raw === 'string'
                    ? String(raw).split(',')
                    : [];
            return list.map((t) => String(t).trim().toLowerCase()).filter(Boolean);
        };

        const activeBuyers = buyers.filter((b) => !String(b.status || '').toLowerCase().includes('deactivated'));
        const vettedBuyers = activeBuyers.filter((b) => String(b.status || '').toLowerCase().includes('vetted'));
        const isNewBuildBuyer = (b: Buyer) =>
            getStrategies(b).some((s) => s === 'new build' || s === 'new construction' || s.includes('new build') || s.includes('new construction'));
        const isRenoBuyer = (b: Buyer) =>
            getStrategies(b).some((s) => s === 'renovation' || s === 'reno' || s === 'fix & flip' || s === 'flip' || s.includes('renovat'));
        const newBuildBuyers = buyers.filter(isNewBuildBuyer);
        const renovationBuyers = buyers.filter(isRenoBuyer);
        const repeatBuyers = activeBuyers.filter((b) => String(b.status || '').toLowerCase().includes('repeat'));

        return {
            allBuyers: summarize(buyers),
            vettedBuyers: summarize(vettedBuyers),
            vettedBuyersNewBuild: summarize(vettedBuyers.filter(isNewBuildBuyer)),
            vettedBuyersReno: summarize(vettedBuyers.filter(isRenoBuyer)),
            newBuildBuyers: summarize(newBuildBuyers),
            newBuildBuyersActive: summarize(activeBuyers.filter(isNewBuildBuyer)),
            renovationBuyers: summarize(renovationBuyers),
            renovationBuyersActive: summarize(activeBuyers.filter(isRenoBuyer)),
            repeatBuyers: summarize(repeatBuyers),
        };
    }, [buyers]);

    const [vettedBuyersCardFilter, setVettedBuyersCardFilter] = useState<'all' | 'new-build' | 'reno'>('all');
    const [newBuildBuyersCardFilter, setNewBuildBuyersCardFilter] = useState<'all' | 'active'>('all');
    const [renovationBuyersCardFilter, setRenovationBuyersCardFilter] = useState<'all' | 'active'>('all');

    const buyerDonutBreakdowns = useMemo(() => {
        let newBuildCount = 0;
        let renovationCount = 0;
        let buyAndHoldCount = 0;
        let otherCount = 0;

        let newLeadCount = 0;
        let vettedCount = 0;
        let repeatCount = 0;
        let vipCount = 0;
        let deactivatedCount = 0;

        for (const buyer of buyers) {
            const rawStrategies = buyer.buyBox?.propertyTypes;
            const strategyList = (Array.isArray(rawStrategies)
                ? rawStrategies
                : typeof rawStrategies === 'string'
                    ? String(rawStrategies).split(',')
                    : []
            )
                .map((t) => String(t).trim().toLowerCase())
                .filter(Boolean);

            const hasNewBuild = strategyList.some(
                (s) => s === 'new build' || s === 'new construction' || s.includes('new build') || s.includes('new construction')
            );
            const hasRenovation = strategyList.some(
                (s) => s === 'renovation' || s === 'reno' || s === 'fix & flip' || s === 'flip' || s.includes('renovat')
            );
            const hasBuyAndHold = strategyList.some(
                (s) =>
                    s === 'rental' ||
                    s === 'buy & hold' ||
                    s === 'buy and hold' ||
                    s.includes('rental') ||
                    s.includes('buy & hold') ||
                    s.includes('buy and hold') ||
                    s.includes('multi-family') ||
                    s.includes('multifamily')
            );

            if (hasNewBuild) newBuildCount += 1;
            else if (hasRenovation) renovationCount += 1;
            else if (hasBuyAndHold) buyAndHoldCount += 1;
            else otherCount += 1;

            const statusLower = String(buyer.status || '').toLowerCase();
            if (statusLower.includes('deactivated')) deactivatedCount += 1;
            else if (statusLower.includes('vip')) vipCount += 1;
            else if (statusLower.includes('repeat')) repeatCount += 1;
            else if (statusLower.includes('vetted')) vettedCount += 1;
            else newLeadCount += 1;
        }

        return {
            total: buyers.length,
            strategySegments: [
                { id: 'new-build', label: 'New Build', count: newBuildCount, color: '#3B82F6' },
                { id: 'renovation', label: 'Renovation', count: renovationCount, color: '#10B981' },
                { id: 'buy-and-hold', label: 'Buy & Hold', count: buyAndHoldCount, color: '#F59E0B' },
                { id: 'other', label: 'Other / Unknown', count: otherCount, color: '#64748B' },
            ],
            classificationSegments: [
                { id: 'new-lead', label: 'New Lead', count: newLeadCount, color: '#94A3B8' },
                { id: 'vetted-buyer', label: 'Vetted Buyer', count: vettedCount, color: '#3B82F6' },
                { id: 'repeat-buyer', label: 'Repeat Buyer', count: repeatCount, color: '#10B981' },
                { id: 'vip-buyer', label: 'VIP Buyer', count: vipCount, color: '#A855F7' },
                { id: 'deactivated', label: 'Deactivated', count: deactivatedCount, color: '#EF4444' },
            ],
        };
    }, [buyers]);

    // --- Free-Form Dashboard Layout & Edit Mode State ---
    const [savedDashboards, setSavedDashboards] = useState<CustomDashboard[]>(() => readLocalDashboards());
    const [activeDashboardId, setActiveDashboardId] = useState<string>(() => {
        try {
            return localStorage.getItem(ACTIVE_DASHBOARD_STORAGE_KEY) || 'default';
        } catch {
            return 'default';
        }
    });
    const [widgets, setWidgets] = useState<DashboardWidgetItem[]>(() => {
        const local = readLocalDashboards();
        let storedId = 'default';
        try {
            storedId = localStorage.getItem(ACTIVE_DASHBOARD_STORAGE_KEY) || 'default';
        } catch {
            storedId = 'default';
        }
        const match = local.find((d) => d.id === storedId) || (storedId === 'default' ? local.find((d) => d.is_default) : undefined);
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

    const CANONICAL_CANVAS_WIDTH = 1200;
    const MIN_RESPONSIVE_CANVAS_WIDTH = 960;
    const canvasContainerRef = useRef<HTMLDivElement | null>(null);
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
                    const active =
                        merged.find((d) => d.id === resolvedActiveId) ||
                        (resolvedActiveId === 'default' ? merged.find((d) => d.is_default) : undefined) ||
                        merged[0];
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
        try {
            localStorage.setItem(ACTIVE_DASHBOARD_STORAGE_KEY, activeDashboardId);
        } catch {
            // Ignore storage errors
        }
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

    const handleSelectDashboard = (dashboardId: string) => {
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
        setPreEditSnapshot(cloneWidgets(widgets));
        setPreEditDashboardName(currentName);
        setEditingDashboardName(currentName);
        setIsRenamingTab(false);
        setIsEditMode(true);
    };

    const handleCancelEditMode = () => {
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

    const handleRemoveWidget = (id: string) => {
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
        record: CustomDashboard
    ): Promise<{ syncedToSupabase: boolean; errorMessage?: string }> => {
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
        setActiveDashboardId(record.id);

        try {
            const saved = await api.save(record, 'CustomDashboards');
            clearDashboardUnsynced(record.id);
            if (saved && saved.id !== undefined && saved.id !== null) {
                const resolvedId = String(saved.id);
                clearDashboardUnsynced(resolvedId);
                const syncedRecord: CustomDashboard = { ...record, ...saved, id: resolvedId };
                const syncedList = upsertInList(savedDashboardsRef.current, syncedRecord, record.id);
                savedDashboardsRef.current = syncedList;
                setSavedDashboards(syncedList);
                writeLocalDashboards(syncedList);
                setActiveDashboardId(resolvedId);
                markWelcomeMigratedId(resolvedId);
            }
            return { syncedToSupabase: true };
        } catch (err: any) {
            markDashboardUnsynced(record.id);
            const errorMessage = err?.message || err?.details || String(err || 'Unknown Supabase error');
            console.warn('Supabase CustomDashboards save failed; saved locally:', errorMessage);
            return { syncedToSupabase: false, errorMessage };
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
                  is_default: true,
                  createdAt: now,
                  updatedAt: now,
              };

        markWelcomeMigratedId(record.id);
        const { syncedToSupabase, errorMessage } = await persistDashboardRecord(record);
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

    const canvasBounds = useMemo(() => {
        let maxRightCanonical = CANONICAL_CANVAS_WIDTH;
        let maxBottom = 900;
        for (const w of widgets) {
            maxRightCanonical = Math.max(maxRightCanonical, w.x + w.width);
            maxBottom = Math.max(maxBottom, w.y + w.height + 72);
        }
        const renderedWidth =
            maxRightCanonical <= CANONICAL_CANVAS_WIDTH
                ? Math.max(containerWidth, MIN_RESPONSIVE_CANVAS_WIDTH)
                : Math.ceil(maxRightCanonical * scaleX) + 48;
        return { width: renderedWidth, height: maxBottom };
    }, [widgets, containerWidth, scaleX]);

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
                        centerMode="total"
                        totalLabel="Total buyers"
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
        <div className="bg-gray-50 dark:bg-gray-900 min-h-screen text-gray-900 dark:text-white font-sans">
            {/* Dashboard Navigation Bar */}
            <div className="bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700/80 px-6 pt-2.5 sticky top-0 z-30 transition-colors duration-200">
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
                <div className="px-4 py-2 rounded-xl bg-blue-500/10 border border-blue-500/25 text-xs md:text-sm text-blue-700 dark:text-blue-300">
                    <strong>Dashboard Edit Mode</strong> — drag any widget freely, resize from any edge or corner, click the dashboard name to rename, or remove widgets (including the Welcome Back greeting) with <strong>×</strong>.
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
            <div ref={canvasContainerRef} className="w-full overflow-x-auto pb-6 custom-scrollbar">
                <div
                    className={`relative rounded-2xl transition-colors ${
                        isEditMode ? 'border border-dashed border-blue-500/40 bg-white/40 dark:bg-gray-950/30' : ''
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
                        return (
                            <FreeFormWidgetFrame
                                key={widget.id}
                                item={widget}
                                title={meta.title}
                                minWidth={meta.minWidth}
                                minHeight={meta.minHeight}
                                scaleX={scaleX}
                                isEditMode={isEditMode}
                                onChange={handleUpdateWidget}
                                onBringToFront={handleBringToFront}
                                onRemove={handleRemoveWidget}
                            >
                                {renderWidgetContent(widget.widgetType)}
                            </FreeFormWidgetFrame>
                        );
                    })}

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

