import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  CheckSquare,
  Plus,
  Search,
  RefreshCw,
  Edit3,
  Trash2,
  Check,
  X,
  ArrowUpDown,
  AlertCircle,
  ExternalLink,
  Calendar,
  History,
} from 'lucide-react';
import { tasksApi, type TaskExecutionEventInput } from '../../services/tasksApi';
import type {
  Deal,
  Agent,
  Buyer,
  Wholesaler,
  User,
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
} from '../../types';

interface TasksManagerProps {
  deals: Deal[];
  agents: Agent[];
  buyers: Buyer[];
  wholesalers: Wholesaler[];
  currentUser?: User | null;
  onViewDeal?: (deal: Deal) => void;
  onViewAgent?: (agent: Agent) => void;
  onViewBuyer?: (buyer: Buyer) => void;
  onViewWholesaler?: (wholesaler: Wholesaler) => void;
}

const ENTITY_TYPE_OPTIONS: Array<{ value: PluginTaskEntityType; label: string }> = [
  { value: 'Deals', label: 'Deal' },
  { value: 'JVDeals', label: 'JV Deal' },
  { value: 'Buyers', label: 'Buyer' },
  { value: 'Agents', label: 'Agent' },
  { value: 'Wholesalers', label: 'Wholesaler' },
];

const PRIORITY_OPTIONS: PluginTaskPriority[] = ['Low', 'Normal', 'High', 'Urgent'];
const PRIORITY_RANK: Record<PluginTaskPriority, number> = {
  Urgent: 4,
  High: 3,
  Normal: 2,
  Low: 1,
};

const STAGE_FILTER_OPTIONS = [
  'Awaiting Acknowledgement',
  'Acknowledged',
  'In Progress',
  'Blocked',
  'Ready for Review',
  'Under Review',
  'Accepted as Complete',
  'Returned for Correction',
  'Canceled',
] as const;

interface LifecycleStateSnapshot {
  acknowledgementStage: PluginTaskAcknowledgementStage;
  executionStage: PluginTaskExecutionStage | null;
  reviewStage: PluginTaskReviewStage | null;
  resolutionStage: PluginTaskResolutionStage | null;
}

function calculateTaskStatus(resolutionStage: PluginTaskResolutionStage | null): PluginTaskStatus {
  if (resolutionStage === 'Accepted as Complete') return 'Completed';
  if (resolutionStage === 'Canceled') return 'Canceled';
  return 'Open';
}

function makeClientUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `evt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function applyDecisionToLifecycle(
  current: LifecycleStateSnapshot,
  group: Exclude<PluginTaskExecutionGroup, 'System'>,
  decision: string
): LifecycleStateSnapshot {
  if (group === 'Acknowledgement' && decision === 'Acknowledged') {
    const reopenFromTerminal =
      current.resolutionStage === 'Accepted as Complete' ||
      current.resolutionStage === 'Canceled';
    return {
      acknowledgementStage: 'Acknowledged',
      executionStage: current.executionStage,
      reviewStage: reopenFromTerminal ? null : current.reviewStage,
      resolutionStage: reopenFromTerminal ? null : current.resolutionStage,
    };
  }

  if (group === 'Execution Stage') {
    const stage = decision as PluginTaskExecutionStage;
    return {
      acknowledgementStage: 'Acknowledged',
      executionStage: stage,
      reviewStage: null,
      resolutionStage: null,
    };
  }

  if (group === 'Review Status' && decision === 'Under Review') {
    return {
      acknowledgementStage: 'Acknowledged',
      executionStage: current.executionStage || 'Ready for Review',
      reviewStage: 'Under Review',
      resolutionStage: null,
    };
  }

  if (group === 'Task Resolution') {
    const res = decision as PluginTaskResolutionStage;
    return {
      acknowledgementStage:
        res === 'Canceled' ? current.acknowledgementStage : 'Acknowledged',
      executionStage: current.executionStage,
      reviewStage: null,
      resolutionStage: res,
    };
  }

  return current;
}

function getEffectiveSnapshot(task: PluginTask): LifecycleStateSnapshot {
  const resolutionStage: PluginTaskResolutionStage | null =
    task.resolutionStage ??
    (task.status === 'Completed'
      ? 'Accepted as Complete'
      : task.status === 'Canceled'
        ? 'Canceled'
        : null);
  const acknowledgementStage: PluginTaskAcknowledgementStage =
    task.acknowledgementStage ||
    (task.status === 'Completed' ? 'Acknowledged' : 'Awaiting Acknowledgement');
  return {
    acknowledgementStage,
    executionStage: task.executionStage ?? null,
    reviewStage: task.reviewStage ?? null,
    resolutionStage,
  };
}

function getAcknowledgementTextClass(stage: PluginTaskAcknowledgementStage): string {
  return stage === 'Acknowledged'
    ? 'text-gray-800 dark:text-gray-200 font-semibold'
    : 'text-amber-600 dark:text-amber-400 font-semibold';
}

function getExecutionTextClass(stage: PluginTaskExecutionStage | null): string {
  switch (stage) {
    case 'In Progress':
      return 'text-blue-600 dark:text-blue-400 font-semibold';
    case 'Blocked':
      return 'text-red-600 dark:text-red-400 font-semibold';
    case 'Ready for Review':
      return 'text-violet-600 dark:text-violet-400 font-semibold';
    default:
      return 'text-gray-400 dark:text-gray-500';
  }
}

function getReviewTextClass(stage: PluginTaskReviewStage | null): string {
  return stage === 'Under Review'
    ? 'text-indigo-600 dark:text-indigo-400 font-semibold'
    : 'text-gray-400 dark:text-gray-500';
}

function getResolutionTextClass(stage: PluginTaskResolutionStage | null): string {
  switch (stage) {
    case 'Accepted as Complete':
      return 'text-emerald-600 dark:text-emerald-400 font-semibold';
    case 'Returned for Correction':
      return 'text-amber-600 dark:text-amber-400 font-semibold';
    case 'Canceled':
      return 'text-gray-500 dark:text-gray-400 font-semibold';
    default:
      return 'text-gray-400 dark:text-gray-500';
  }
}

function getTableStageSummary(task: PluginTask): {
  primary: string;
  primaryClass: string;
  secondary: string;
} {
  const snap = getEffectiveSnapshot(task);
  if (snap.resolutionStage) {
    return {
      primary: snap.resolutionStage,
      primaryClass: getResolutionTextClass(snap.resolutionStage),
      secondary: snap.executionStage
        ? `Execution: ${snap.executionStage}`
        : snap.acknowledgementStage,
    };
  }
  if (snap.reviewStage) {
    return {
      primary: snap.reviewStage,
      primaryClass: getReviewTextClass(snap.reviewStage),
      secondary: snap.executionStage
        ? `Execution: ${snap.executionStage}`
        : snap.acknowledgementStage,
    };
  }
  if (snap.executionStage) {
    return {
      primary: snap.executionStage,
      primaryClass: getExecutionTextClass(snap.executionStage),
      secondary: snap.acknowledgementStage,
    };
  }
  return {
    primary: snap.acknowledgementStage,
    primaryClass: getAcknowledgementTextClass(snap.acknowledgementStage),
    secondary: 'Awaiting Execution',
  };
}

function getTodayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseDueDateInputs(raw: string | undefined | null): { date: string; time: string } {
  if (!raw) return { date: getTodayDateString(), time: '' };
  const dateOnlyMatch = /^(\d{4}-\d{2}-\d{2})$/.exec(raw.trim());
  if (dateOnlyMatch) {
    return { date: dateOnlyMatch[1], time: '' };
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return { date: getTodayDateString(), time: '' };
  }
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, '0');
  const d = String(parsed.getDate()).padStart(2, '0');
  const hh = String(parsed.getHours()).padStart(2, '0');
  const mm = String(parsed.getMinutes()).padStart(2, '0');
  const isMidnightUtc =
    raw.endsWith('T00:00:00.000Z') || raw.endsWith('T00:00:00Z') || raw.endsWith('T00:00:00+00:00');
  if (isMidnightUtc) {
    return { date: raw.slice(0, 10), time: '' };
  }
  return { date: `${y}-${m}-${d}`, time: `${hh}:${mm}` };
}

function buildDueDatePayload(dateStr: string, timeStr: string): string {
  const cleanDate = dateStr.trim();
  const cleanTime = timeStr.trim();
  if (!cleanTime) return cleanDate;
  const [y, m, d] = cleanDate.split('-').map(Number);
  const [hh, mm] = cleanTime.split(':').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1, hh || 0, mm || 0, 0, 0);
  if (Number.isNaN(dt.getTime())) return cleanDate;
  return dt.toISOString();
}

function computeDeadlineStatus(
  dueDateRaw: string,
  status: PluginTaskStatus
): {
  label: 'Overdue' | 'Due Today' | 'On Track' | 'Completed' | 'Canceled';
  tone: 'overdue' | 'today' | 'upcoming' | 'completed' | 'canceled';
  displayDate: string;
} {
  const raw = (dueDateRaw || '').trim();
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  let displayDate = raw || '—';
  let dueDayKey = '';
  let isOverdue = false;

  if (dateOnlyMatch) {
    const [, y, m, d] = dateOnlyMatch;
    dueDayKey = `${y}-${m}-${d}`;
    const localDate = new Date(Number(y), Number(m) - 1, Number(d));
    displayDate = localDate.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    isOverdue = dueDayKey < getTodayDateString();
  } else if (raw) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      const y = parsed.getFullYear();
      const m = String(parsed.getMonth() + 1).padStart(2, '0');
      const d = String(parsed.getDate()).padStart(2, '0');
      dueDayKey = `${y}-${m}-${d}`;
      const hasExplicitTime =
        !raw.endsWith('T00:00:00.000Z') &&
        !raw.endsWith('T00:00:00Z') &&
        !raw.endsWith('T00:00:00+00:00');
      displayDate = parsed.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
      if (hasExplicitTime) {
        const timePart = parsed.toLocaleTimeString('en-US', {
          hour: 'numeric',
          minute: '2-digit',
        });
        displayDate = `${displayDate} · ${timePart}`;
        isOverdue = parsed.getTime() < Date.now();
      } else {
        const localFromUtcDate = new Date(
          Number(raw.slice(0, 4)),
          Number(raw.slice(5, 7)) - 1,
          Number(raw.slice(8, 10))
        );
        displayDate = localFromUtcDate.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        });
        isOverdue = raw.slice(0, 10) < getTodayDateString();
      }
    }
  }

  if (status === 'Completed') {
    return { label: 'Completed', tone: 'completed', displayDate };
  }
  if (status === 'Canceled') {
    return { label: 'Canceled', tone: 'canceled', displayDate };
  }
  const todayKey = getTodayDateString();
  if (isOverdue) {
    return { label: 'Overdue', tone: 'overdue', displayDate };
  }
  if (dueDayKey === todayKey) {
    return { label: 'Due Today', tone: 'today', displayDate };
  }
  return { label: 'On Track', tone: 'upcoming', displayDate };
}

function formatTimestamp(raw: string | null | undefined): string {
  if (!raw) return '—';
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getPriorityTextClass(priority: PluginTaskPriority): string {
  switch (priority) {
    case 'Urgent':
      return 'text-red-600 dark:text-red-400 font-semibold';
    case 'High':
      return 'text-amber-600 dark:text-amber-400 font-semibold';
    case 'Low':
      return 'text-gray-500 dark:text-gray-400';
    default:
      return 'text-gray-800 dark:text-gray-200 font-medium';
  }
}

function getEntityTypeLabel(entityType: PluginTaskEntityType): string {
  return ENTITY_TYPE_OPTIONS.find((opt) => opt.value === entityType)?.label || entityType;
}

interface EntityChoice {
  id: string;
  label: string;
  secondary?: string;
}

type PendingTrackerEntry = PluginTaskExecutionTrackerEntry & { _pending?: boolean };

export const TasksManager: React.FC<TasksManagerProps> = ({
  deals,
  agents,
  buyers,
  wholesalers,
  currentUser,
  onViewDeal,
  onViewAgent,
  onViewBuyer,
  onViewWholesaler,
}) => {
  const [tasks, setTasks] = useState<PluginTask[]>([]);
  const [teamMembers, setTeamMembers] = useState<Array<{ id: string; name: string }>>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [schemaNotice, setSchemaNotice] = useState<string | null>(null);

  // Filters & sorting
  const [statusFilter, setStatusFilter] = useState<'Open' | 'Completed' | 'Canceled' | 'All'>('Open');
  const [stageFilter, setStageFilter] = useState<string>('All');
  const [priorityFilter, setPriorityFilter] = useState<string>('All');
  const [entityTypeFilter, setEntityTypeFilter] = useState<string>('All');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'dueDate' | 'priority' | 'title'>('dueDate');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  // Row-level busy state
  const [togglingId, setTogglingId] = useState<string | null>(null);

  // Create / Task Manager modal state
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<PluginTask | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formEntityType, setFormEntityType] = useState<PluginTaskEntityType>('Deals');
  const [formEntityId, setFormEntityId] = useState('');
  const [entityPickerSearch, setEntityPickerSearch] = useState('');
  const [useManualEntityId, setUseManualEntityId] = useState(false);
  const [formDueDate, setFormDueDate] = useState(getTodayDateString());
  const [formDueTime, setFormDueTime] = useState('');
  const [formPriority, setFormPriority] = useState<PluginTaskPriority>('Normal');
  const [formAssignee, setFormAssignee] = useState('');

  // Four-stage lifecycle state + Task Execution Tracker queue
  const [formAckStage, setFormAckStage] =
    useState<PluginTaskAcknowledgementStage>('Awaiting Acknowledgement');
  const [formExecutionStage, setFormExecutionStage] =
    useState<PluginTaskExecutionStage | null>(null);
  const [formReviewStage, setFormReviewStage] = useState<PluginTaskReviewStage | null>(null);
  const [formResolutionStage, setFormResolutionStage] =
    useState<PluginTaskResolutionStage | null>(null);
  const [formPendingEvents, setFormPendingEvents] = useState<PendingTrackerEntry[]>([]);
  const [formTransitionNote, setFormTransitionNote] = useState('');

  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Delete confirmation modal state
  const [deletingTask, setDeletingTask] = useState<PluginTask | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadTasks = useCallback(async (background = false) => {
    if (background) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }
    setLoadError(null);
    try {
      const res = await tasksApi.list({ include_users: true });
      setTasks(res.tasks);
      setTeamMembers(res.teamMembers);
    } catch (err: any) {
      setLoadError(err?.message || 'Unable to load tasks');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadTasks(false);
  }, [loadTasks]);

  // Trap Escape cleanly inside sub-modals so parent AzreToolsView modal stays open
  useEffect(() => {
    if (!deletingTask && !isFormOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (deletingTask && !isDeleting) {
        setDeletingTask(null);
        setDeleteError(null);
        return;
      }
      if (isFormOpen && !isSaving) {
        setIsFormOpen(false);
        setEditingTask(null);
        setFormError(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [deletingTask, isDeleting, isFormOpen, isSaving]);

  const regularDeals = useMemo(
    () => deals.filter((d) => !d._isJV && d.pipelineType !== 'dfd'),
    [deals]
  );

  const jvDeals = useMemo(
    () => deals.filter((d) => d._isJV === true || d.pipelineType === 'dfd'),
    [deals]
  );

  const entityChoicesByType = useMemo<Record<PluginTaskEntityType, EntityChoice[]>>(
    () => ({
      Deals: regularDeals.map((d) => ({
        id: String(d.id),
        label: d.address || d.mls || String(d.id),
        secondary: [d.offerDecision, d.subMarket].filter(Boolean).join(' · '),
      })),
      JVDeals: jvDeals.map((d) => ({
        id: String(d.id),
        label: d.address || String(d.id),
        secondary: [d.offerDecision || 'JV / DFD', d.subMarket].filter(Boolean).join(' · '),
      })),
      Buyers: buyers.map((b) => ({
        id: String(b.id),
        label: b.name || b.companyName || String(b.id),
        secondary: [b.companyName && b.name ? b.companyName : '', b.email || b.phone]
          .filter(Boolean)
          .join(' · '),
      })),
      Agents: agents.map((a) => ({
        id: String(a.id),
        label: a.name || String(a.id),
        secondary: [a.brokerage, a.phone || a.email].filter(Boolean).join(' · '),
      })),
      Wholesalers: wholesalers.map((w) => ({
        id: String(w.id),
        label: w.name || w.companyName || String(w.id),
        secondary: [w.companyName && w.name ? w.companyName : '', w.phone || w.email]
          .filter(Boolean)
          .join(' · '),
      })),
    }),
    [regularDeals, jvDeals, buyers, agents, wholesalers]
  );

  const resolveLinkedRecord = useCallback(
    (entityType: PluginTaskEntityType, entityId: string) => {
      const targetId = String(entityId);
      if (entityType === 'Deals' || entityType === 'JVDeals') {
        const pool = entityType === 'JVDeals' ? jvDeals : regularDeals;
        const found =
          pool.find((d) => String(d.id) === targetId) ||
          deals.find((d) => String(d.id) === targetId);
        return {
          label: found ? found.address || found.mls || targetId : targetId,
          canOpen: Boolean(found && onViewDeal),
          open: () => found && onViewDeal?.(found),
        };
      }
      if (entityType === 'Buyers') {
        const found = buyers.find((b) => String(b.id) === targetId);
        return {
          label: found ? found.name || found.companyName || targetId : targetId,
          canOpen: Boolean(found && onViewBuyer),
          open: () => found && onViewBuyer?.(found),
        };
      }
      if (entityType === 'Agents') {
        const found = agents.find((a) => String(a.id) === targetId);
        return {
          label: found ? found.name || targetId : targetId,
          canOpen: Boolean(found && onViewAgent),
          open: () => found && onViewAgent?.(found),
        };
      }
      const found = wholesalers.find((w) => String(w.id) === targetId);
      return {
        label: found ? found.name || found.companyName || targetId : targetId,
        canOpen: Boolean(found && onViewWholesaler),
        open: () => found && onViewWholesaler?.(found),
      };
    },
    [
      regularDeals,
      jvDeals,
      deals,
      buyers,
      agents,
      wholesalers,
      onViewDeal,
      onViewBuyer,
      onViewAgent,
      onViewWholesaler,
    ]
  );

  const assigneeOptions = useMemo(() => {
    const names = new Set<string>();
    if (currentUser?.name?.trim()) names.add(currentUser.name.trim());
    teamMembers.forEach((u) => {
      if (u.name.trim()) names.add(u.name.trim());
    });
    tasks.forEach((t) => {
      if (t.assignee?.trim()) names.add(t.assignee.trim());
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [currentUser, teamMembers, tasks]);

  const summary = useMemo(() => {
    let open = 0;
    let overdue = 0;
    let readyForReview = 0;
    let completed = 0;
    for (const task of tasks) {
      if (task.status === 'Completed') {
        completed += 1;
      } else if (task.status === 'Open') {
        open += 1;
        if (computeDeadlineStatus(task.dueDate, task.status).tone === 'overdue') overdue += 1;
        if (task.executionStage === 'Ready for Review' || task.reviewStage === 'Under Review') {
          readyForReview += 1;
        }
      }
    }
    return {
      total: tasks.length,
      open,
      overdue,
      readyForReview,
      completed,
    };
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = tasks.filter((task) => {
      const snap = getEffectiveSnapshot(task);
      if (statusFilter !== 'All' && task.status !== statusFilter) return false;
      if (stageFilter !== 'All') {
        const matchesStage =
          snap.acknowledgementStage === stageFilter ||
          snap.executionStage === stageFilter ||
          snap.reviewStage === stageFilter ||
          snap.resolutionStage === stageFilter;
        if (!matchesStage) return false;
      }
      if (priorityFilter !== 'All' && task.priority !== priorityFilter) return false;
      if (entityTypeFilter !== 'All' && task.entityType !== entityTypeFilter) return false;
      if (assigneeFilter === '__unassigned__' && task.assignee?.trim()) return false;
      if (
        assigneeFilter !== 'All' &&
        assigneeFilter !== '__unassigned__' &&
        (task.assignee || '').trim() !== assigneeFilter
      ) {
        return false;
      }
      if (!q) return true;
      const linked = resolveLinkedRecord(task.entityType, task.entityId);
      return (
        task.title.toLowerCase().includes(q) ||
        (task.description || '').toLowerCase().includes(q) ||
        (task.assignee || '').toLowerCase().includes(q) ||
        snap.acknowledgementStage.toLowerCase().includes(q) ||
        (snap.executionStage || '').toLowerCase().includes(q) ||
        (snap.reviewStage || '').toLowerCase().includes(q) ||
        (snap.resolutionStage || '').toLowerCase().includes(q) ||
        linked.label.toLowerCase().includes(q) ||
        task.entityId.toLowerCase().includes(q) ||
        getEntityTypeLabel(task.entityType).toLowerCase().includes(q)
      );
    });

    const sorted = [...list].sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'dueDate') {
        cmp = (a.dueDate || '').localeCompare(b.dueDate || '');
      } else if (sortBy === 'priority') {
        cmp = (PRIORITY_RANK[a.priority] || 2) - (PRIORITY_RANK[b.priority] || 2);
      } else {
        cmp = a.title.localeCompare(b.title);
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return sorted;
  }, [
    tasks,
    statusFilter,
    stageFilter,
    priorityFilter,
    entityTypeFilter,
    assigneeFilter,
    searchQuery,
    sortBy,
    sortDir,
    resolveLinkedRecord,
  ]);

  const handleSort = (col: 'dueDate' | 'priority' | 'title') => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir(col === 'priority' ? 'desc' : 'asc');
    }
  };

  const handleTaskExecutionDecision = (
    group: Exclude<PluginTaskExecutionGroup, 'System'>,
    decision: string
  ) => {
    const next = applyDecisionToLifecycle(
      {
        acknowledgementStage: formAckStage,
        executionStage: formExecutionStage,
        reviewStage: formReviewStage,
        resolutionStage: formResolutionStage,
      },
      group,
      decision
    );
    const nextStatus = calculateTaskStatus(next.resolutionStage);

    setFormAckStage(next.acknowledgementStage);
    setFormExecutionStage(next.executionStage);
    setFormReviewStage(next.reviewStage);
    setFormResolutionStage(next.resolutionStage);

    const noteText = formTransitionNote.trim() || null;
    if (noteText) {
      setFormTransitionNote('');
    }

    const newEvent: PendingTrackerEntry = {
      id: makeClientUuid(),
      at: new Date().toISOString(),
      actor: currentUser?.name?.trim() || currentUser?.email || 'Team member',
      actorEmail: currentUser?.email || null,
      group,
      decision,
      acknowledgementStage: next.acknowledgementStage,
      executionStage: next.executionStage,
      reviewStage: next.reviewStage,
      resolutionStage: next.resolutionStage,
      taskStatus: nextStatus,
      ...(noteText ? { note: noteText } : {}),
      _pending: true,
    };

    setFormPendingEvents((prev) => [newEvent, ...prev]);
  };

  const openCreateModal = () => {
    const defaultType: PluginTaskEntityType =
      regularDeals.length > 0
        ? 'Deals'
        : jvDeals.length > 0
          ? 'JVDeals'
          : agents.length > 0
            ? 'Agents'
            : buyers.length > 0
              ? 'Buyers'
              : wholesalers.length > 0
                ? 'Wholesalers'
                : 'Deals';
    const defaultList = entityChoicesByType[defaultType];
    setEditingTask(null);
    setFormTitle('');
    setFormDescription('');
    setFormEntityType(defaultType);
    setFormEntityId(defaultList[0]?.id || '');
    setEntityPickerSearch('');
    setUseManualEntityId(defaultList.length === 0);
    setFormDueDate(getTodayDateString());
    setFormDueTime('');
    setFormPriority('Normal');
    setFormAssignee(currentUser?.name?.trim() || '');
    // Default new tasks to Awaiting Acknowledgement
    setFormAckStage('Awaiting Acknowledgement');
    setFormExecutionStage(null);
    setFormReviewStage(null);
    setFormResolutionStage(null);
    setFormPendingEvents([]);
    setFormTransitionNote('');
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEditModal = (task: PluginTask) => {
    const { date, time } = parseDueDateInputs(task.dueDate);
    const choices = entityChoicesByType[task.entityType] || [];
    const inChoices = choices.some((c) => c.id === String(task.entityId));
    const snap = getEffectiveSnapshot(task);
    setEditingTask(task);
    setFormTitle(task.title);
    setFormDescription(task.description || '');
    setFormEntityType(task.entityType);
    setFormEntityId(String(task.entityId));
    setEntityPickerSearch('');
    setUseManualEntityId(!inChoices);
    setFormDueDate(date);
    setFormDueTime(time);
    setFormPriority(task.priority || 'Normal');
    setFormAssignee(task.assignee || '');
    setFormAckStage(snap.acknowledgementStage);
    setFormExecutionStage(snap.executionStage);
    setFormReviewStage(snap.reviewStage);
    setFormResolutionStage(snap.resolutionStage);
    setFormPendingEvents([]);
    setFormTransitionNote('');
    setFormError(null);
    setIsFormOpen(true);
  };

  const handleToggleStatus = async (task: PluginTask) => {
    if (togglingId) return;
    const isCompleted = task.status === 'Completed';
    const nextResolution: PluginTaskResolutionStage | null = isCompleted
      ? null
      : 'Accepted as Complete';
    const nextStatus: PluginTaskStatus = isCompleted ? 'Open' : 'Completed';
    const nextExec: PluginTaskExecutionStage | null = isCompleted
      ? 'In Progress'
      : task.executionStage ?? null;

    setTogglingId(task.id);
    setLoadError(null);
    try {
      const result = await tasksApi.update({
        id: task.id,
        expected_revision: task._revision,
        status: nextStatus,
        acknowledgementStage: 'Acknowledged',
        executionStage: nextExec,
        reviewStage: null,
        resolutionStage: nextResolution,
      });
      if (result.schemaMigrationRequired) {
        setSchemaNotice(
          'Column "Other Task Data" (jsonb) was not found on PluginTasks in Supabase, so stage metadata could not be persisted.'
        );
      }
      setTasks((prev) => prev.map((t) => (t.id === result.task.id ? result.task : t)));
    } catch (err: any) {
      setLoadError(err?.message || 'Failed to update task status');
      await loadTasks(true);
    } finally {
      setTogglingId(null);
    }
  };

  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = formTitle.trim();
    const entityId = formEntityId.trim();
    const dueDate = buildDueDatePayload(formDueDate, formDueTime);

    if (!title) {
      setFormError('Task title is required.');
      return;
    }
    if (!entityId) {
      setFormError('Please select or enter a linked CRM record.');
      return;
    }
    if (!formDueDate.trim()) {
      setFormError('Due date is required.');
      return;
    }

    const serializedEvents: TaskExecutionEventInput[] = [...formPendingEvents]
      .sort((a, b) => a.at.localeCompare(b.at))
      .map((ev) => ({
        id: ev.id,
        at: ev.at,
        group: ev.group,
        decision: ev.decision,
        acknowledgementStage: ev.acknowledgementStage,
        executionStage: ev.executionStage ?? null,
        reviewStage: ev.reviewStage ?? null,
        resolutionStage: ev.resolutionStage ?? null,
        taskStatus: ev.taskStatus,
        ...(ev.note ? { note: ev.note } : {}),
      }));

    setIsSaving(true);
    setFormError(null);
    try {
      if (editingTask) {
        const result = await tasksApi.update({
          id: editingTask.id,
          expected_revision: editingTask._revision,
          title,
          description: formDescription.trim() || null,
          entityType: formEntityType,
          entityId,
          dueDate,
          assignee: formAssignee.trim() || null,
          priority: formPriority,
          acknowledgementStage: formAckStage,
          executionStage: formExecutionStage,
          reviewStage: formReviewStage,
          resolutionStage: formResolutionStage,
          ...(serializedEvents.length > 0 ? { executionEvents: serializedEvents } : {}),
          ...(formTransitionNote.trim() ? { transitionNote: formTransitionNote.trim() } : {}),
        });
        if (result.schemaMigrationRequired) {
          setSchemaNotice(
            'Column "Other Task Data" (jsonb) was not found on PluginTasks in Supabase, so stage metadata could not be persisted.'
          );
        }
        setTasks((prev) => prev.map((t) => (t.id === result.task.id ? result.task : t)));
      } else {
        const result = await tasksApi.create({
          title,
          description: formDescription.trim() || null,
          entityType: formEntityType,
          entityId,
          dueDate,
          assignee: formAssignee.trim() || null,
          priority: formPriority,
          acknowledgementStage: formAckStage,
          executionStage: formExecutionStage,
          reviewStage: formReviewStage,
          resolutionStage: formResolutionStage,
          ...(serializedEvents.length > 0 ? { executionEvents: serializedEvents } : {}),
          ...(formTransitionNote.trim() ? { transitionNote: formTransitionNote.trim() } : {}),
        });
        if (result.schemaMigrationRequired) {
          setSchemaNotice(
            'Column "Other Task Data" (jsonb) was not found on PluginTasks in Supabase, so stage metadata could not be persisted.'
          );
        }
        setTasks((prev) => [result.task, ...prev]);
      }
      setIsFormOpen(false);
      setEditingTask(null);
    } catch (err: any) {
      setFormError(err?.message || 'Unable to save task.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingTask) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await tasksApi.delete(deletingTask.id);
      setTasks((prev) => prev.filter((t) => t.id !== deletingTask.id));
      setDeletingTask(null);
    } catch (err: any) {
      setDeleteError(err?.message || 'Unable to delete task.');
    } finally {
      setIsDeleting(false);
    }
  };

  const filteredEntityChoices = useMemo(() => {
    const pool = entityChoicesByType[formEntityType] || [];
    const q = entityPickerSearch.trim().toLowerCase();
    if (!q) return pool.slice(0, 120);
    return pool
      .filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          (item.secondary || '').toLowerCase().includes(q) ||
          item.id.toLowerCase().includes(q)
      )
      .slice(0, 120);
  }, [entityChoicesByType, formEntityType, entityPickerSearch]);

  const selectedChoicePreview = useMemo(() => {
    if (!formEntityId.trim()) return null;
    return (
      (entityChoicesByType[formEntityType] || []).find((c) => c.id === formEntityId.trim()) || null
    );
  }, [entityChoicesByType, formEntityType, formEntityId]);

  const liveTaskStatus = useMemo(
    () => calculateTaskStatus(formResolutionStage),
    [formResolutionStage]
  );

  const liveDeadlineStatus = useMemo(
    () => computeDeadlineStatus(buildDueDatePayload(formDueDate, formDueTime), liveTaskStatus),
    [formDueDate, formDueTime, liveTaskStatus]
  );

  const combinedTrackerEntries = useMemo<PendingTrackerEntry[]>(() => {
    const savedEntries: PendingTrackerEntry[] = editingTask?.executionTracker || [];
    const seen = new Set<string>();
    const merged: PendingTrackerEntry[] = [];
    for (const entry of [...formPendingEvents, ...savedEntries]) {
      if (!entry?.id || seen.has(entry.id)) continue;
      seen.add(entry.id);
      merged.push(entry);
    }
    return merged.sort((a, b) => (b.at || '').localeCompare(a.at || ''));
  }, [formPendingEvents, editingTask]);

  return (
    <div className="w-full h-full flex flex-col bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-gray-100">
      {/* Top Toolbar & Summary */}
      <div className="px-5 py-4 bg-white dark:bg-[#111a2b] border-b border-gray-200 dark:border-gray-700 shrink-0 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-6">
            <div>
              <h3 className="text-base font-semibold text-gray-900 dark:text-white leading-tight">
                DealDesk Tasks
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Manage assignments, execution progress, review decisions, and tracker history
              </p>
            </div>

            {/* Clean Typographic Metric Strip */}
            <div className="hidden sm:flex items-center gap-5 pl-5 border-l border-gray-200 dark:border-gray-700">
              <div>
                <div className="text-[11px] text-gray-500 dark:text-gray-400">Total</div>
                <div className="text-sm font-semibold font-mono tabular-nums text-gray-900 dark:text-white">
                  {summary.total}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-gray-500 dark:text-gray-400">Open</div>
                <div className="text-sm font-semibold font-mono tabular-nums text-blue-600 dark:text-blue-400">
                  {summary.open}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-gray-500 dark:text-gray-400">In Review</div>
                <div className="text-sm font-semibold font-mono tabular-nums text-violet-600 dark:text-violet-400">
                  {summary.readyForReview}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-gray-500 dark:text-gray-400">Overdue</div>
                <div
                  className={`text-sm font-semibold font-mono tabular-nums ${
                    summary.overdue > 0
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-gray-900 dark:text-white'
                  }`}
                >
                  {summary.overdue}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-gray-500 dark:text-gray-400">Completed</div>
                <div className="text-sm font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {summary.completed}
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => loadTasks(true)}
              disabled={isLoading || isRefreshing}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#172235] text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-[#1d2b42] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              title="Refresh tasks"
            >
              <RefreshCw size={14} className={isRefreshing ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white shadow-sm transition-colors whitespace-nowrap shrink-0"
            >
              <Plus size={15} />
              <span>New Task</span>
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Segmented Status Control */}
          <div
            role="tablist"
            aria-label="Filter by task status"
            className="inline-flex items-center gap-1 p-1 bg-gray-100 dark:bg-[#172235] border border-gray-200 dark:border-gray-700 rounded-lg shrink-0"
          >
            {(['Open', 'Completed', 'Canceled', 'All'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={statusFilter === tab}
                onClick={() => setStatusFilter(tab)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === tab
                    ? 'bg-white dark:bg-blue-600 text-gray-900 dark:text-white shadow-sm'
                    : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          {/* Search */}
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title, stage, assignee, or record..."
              className="w-full pl-8 pr-8 py-1.5 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#172235] text-gray-900 dark:text-gray-100 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                aria-label="Clear search"
              >
                <X size={13} />
              </button>
            )}
          </div>

          <select
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value)}
            aria-label="Filter by stage"
            className="px-3 py-1.5 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#172235] text-gray-700 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
          >
            <option value="All">All Stages</option>
            {STAGE_FILTER_OPTIONS.map((stageName) => (
              <option key={stageName} value={stageName}>
                {stageName}
              </option>
            ))}
          </select>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            aria-label="Filter by priority"
            className="px-3 py-1.5 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#172235] text-gray-700 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
          >
            <option value="All">All Priorities</option>
            {PRIORITY_OPTIONS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <select
            value={entityTypeFilter}
            onChange={(e) => setEntityTypeFilter(e.target.value)}
            aria-label="Filter by record type"
            className="px-3 py-1.5 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#172235] text-gray-700 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
          >
            <option value="All">All Record Types</option>
            {ENTITY_TYPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
            aria-label="Filter by assignee"
            className="px-3 py-1.5 text-xs rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#172235] text-gray-700 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
          >
            <option value="All">All Assignees</option>
            <option value="__unassigned__">Unassigned</option>
            {assigneeOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 min-h-0 overflow-auto p-5">
        {schemaNotice && (
          <div className="mb-4 px-4 py-2.5 rounded-lg border border-amber-300 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300 text-xs flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle size={15} className="shrink-0" />
              <span>{schemaNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setSchemaNotice(null)}
              className="text-amber-700 dark:text-amber-300 hover:opacity-80 shrink-0"
              aria-label="Dismiss notice"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {loadError && (
          <div className="mb-4 px-4 py-3 rounded-lg border border-red-300 dark:border-red-700/70 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 text-xs flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle size={15} className="shrink-0" />
              <span className="truncate">{loadError}</span>
            </div>
            <button
              type="button"
              onClick={() => loadTasks(false)}
              className="px-3 py-1 rounded-md bg-red-600 text-white font-medium hover:bg-red-700 transition-colors whitespace-nowrap shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {/* Loading Skeleton */}
        {isLoading ? (
          <div className="bg-white dark:bg-[#111a2b] border border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden">
            <div className="divide-y divide-gray-200 dark:divide-gray-700/80">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="px-4 py-3.5 flex items-center gap-4 animate-pulse">
                  <div className="w-5 h-5 rounded bg-gray-200 dark:bg-gray-700 shrink-0" />
                  <div className="flex-1 space-y-1.5">
                    <div className="h-3.5 bg-gray-200 dark:bg-gray-700 rounded w-1/3" />
                    <div className="h-2.5 bg-gray-100 dark:bg-gray-800 rounded w-1/2" />
                  </div>
                  <div className="h-3 bg-gray-200 dark:bg-gray-700 rounded w-28 hidden md:block" />
                  <div className="h-3 bg-gray-200 dark:bg-gray-700 rounded w-20 hidden sm:block" />
                </div>
              ))}
            </div>
          </div>
        ) : filteredTasks.length === 0 ? (
          /* Empty State */
          <div className="bg-white dark:bg-[#111a2b] border border-gray-200 dark:border-gray-700 rounded-xl p-10 text-center max-w-lg mx-auto mt-6">
            <div className="w-12 h-12 rounded-xl bg-gray-100 dark:bg-[#172235] border border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-300 flex items-center justify-center mx-auto mb-3">
              <CheckSquare size={22} />
            </div>
            <h4 className="text-sm font-semibold text-gray-900 dark:text-white">
              {tasks.length === 0 ? 'No tasks created yet' : 'No matching tasks'}
            </h4>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 mb-5">
              {tasks.length === 0
                ? 'Create follow-up tasks tied to Deals, JV Deals, Buyers, Agents, or Wholesalers.'
                : 'Try clearing or adjusting your active search and filter selections.'}
            </p>
            {tasks.length === 0 ? (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors"
              >
                <Plus size={14} />
                <span>Create First Task</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('All');
                  setStageFilter('All');
                  setPriorityFilter('All');
                  setEntityTypeFilter('All');
                  setAssigneeFilter('All');
                  setSearchQuery('');
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#172235] text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-[#1d2b42] transition-colors"
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          /* High-Density Tasks Data Grid */
          <div className="bg-white dark:bg-[#111a2b] border border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[980px]">
                <thead>
                  <tr className="border-b border-gray-200 dark:border-gray-700 bg-gray-50/80 dark:bg-[#172235] text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                    <th className="py-2.5 pl-4 pr-2 w-10">Done</th>
                    <th className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => handleSort('title')}
                        className="inline-flex items-center gap-1 hover:text-gray-900 dark:hover:text-white transition-colors"
                      >
                        <span>Task</span>
                        <ArrowUpDown size={12} />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 w-56">Task Execution</th>
                    <th className="py-2.5 px-3">Linked Record</th>
                    <th className="py-2.5 px-3 w-24">
                      <button
                        type="button"
                        onClick={() => handleSort('priority')}
                        className="inline-flex items-center gap-1 hover:text-gray-900 dark:hover:text-white transition-colors"
                      >
                        <span>Priority</span>
                        <ArrowUpDown size={12} />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 w-36">Assignee</th>
                    <th className="py-2.5 px-3 w-52">
                      <button
                        type="button"
                        onClick={() => handleSort('dueDate')}
                        className="inline-flex items-center gap-1 hover:text-gray-900 dark:hover:text-white transition-colors"
                      >
                        <span>Due &amp; Deadline</span>
                        <ArrowUpDown size={12} />
                      </button>
                    </th>
                    <th className="py-2.5 pl-3 pr-4 text-right w-28">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700/70 text-xs">
                  {filteredTasks.map((task) => {
                    const isCompleted = task.status === 'Completed';
                    const isCanceled = task.status === 'Canceled';
                    const isBusy = togglingId === task.id;
                    const linked = resolveLinkedRecord(task.entityType, task.entityId);
                    const due = computeDeadlineStatus(task.dueDate, task.status);
                    const stageSummary = getTableStageSummary(task);

                    return (
                      <tr
                        key={task.id}
                        className="hover:bg-gray-50/70 dark:hover:bg-[#172235]/60 transition-colors"
                      >
                        <td className="py-2.5 pl-4 pr-2 align-top">
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(task)}
                            disabled={isBusy}
                            aria-label={
                              isCompleted ? `Reopen ${task.title}` : `Complete ${task.title}`
                            }
                            title={isCompleted ? 'Reopen task' : 'Accept & complete task'}
                            className={`mt-0.5 w-5 h-5 rounded border flex items-center justify-center transition-colors ${
                              isCompleted
                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                : 'border-gray-300 dark:border-gray-600 hover:border-blue-500 text-transparent'
                            } ${isBusy ? 'opacity-50 cursor-wait' : ''}`}
                          >
                            <Check size={12} strokeWidth={2.75} />
                          </button>
                        </td>

                        <td className="py-2.5 px-3 align-top max-w-md">
                          <button
                            type="button"
                            onClick={() => openEditModal(task)}
                            className={`text-left font-medium text-[13px] leading-snug hover:text-blue-600 dark:hover:text-blue-400 transition-colors ${
                              isCompleted || isCanceled
                                ? 'line-through text-gray-400 dark:text-gray-500'
                                : 'text-gray-900 dark:text-gray-100'
                            }`}
                          >
                            {task.title}
                          </button>
                          {task.description && (
                            <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 line-clamp-1">
                              {task.description}
                            </p>
                          )}
                        </td>

                        <td className="py-2.5 px-3 align-top whitespace-nowrap">
                          <div className={stageSummary.primaryClass}>{stageSummary.primary}</div>
                          <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                            {stageSummary.secondary}
                          </div>
                        </td>

                        <td className="py-2.5 px-3 align-top">
                          <div className="flex items-center gap-1.5 text-xs min-w-0">
                            <span className="text-gray-500 dark:text-gray-400 shrink-0">
                              {getEntityTypeLabel(task.entityType)}
                            </span>
                            <span aria-hidden="true" className="text-gray-400">
                              ·
                            </span>
                            {linked.canOpen ? (
                              <button
                                type="button"
                                onClick={linked.open}
                                className="inline-flex items-center gap-1 font-medium text-blue-600 dark:text-blue-400 hover:underline truncate max-w-[200px]"
                                title={`Open ${linked.label}`}
                              >
                                <span className="truncate">{linked.label}</span>
                                <ExternalLink size={11} className="shrink-0 opacity-75" />
                              </button>
                            ) : (
                              <span
                                className="text-gray-800 dark:text-gray-200 truncate max-w-[200px]"
                                title={linked.label}
                              >
                                {linked.label}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-2.5 px-3 align-top whitespace-nowrap">
                          <span className={getPriorityTextClass(task.priority || 'Normal')}>
                            {task.priority || 'Normal'}
                          </span>
                        </td>

                        <td className="py-2.5 px-3 align-top">
                          {task.assignee?.trim() ? (
                            <span className="text-gray-800 dark:text-gray-200 truncate block max-w-[140px]">
                              {task.assignee}
                            </span>
                          ) : (
                            <span className="text-gray-400 dark:text-gray-500">Unassigned</span>
                          )}
                        </td>

                        <td className="py-2.5 px-3 align-top whitespace-nowrap">
                          <div className="font-mono tabular-nums text-[11px] text-gray-800 dark:text-gray-200">
                            {due.displayDate}
                          </div>
                          <div
                            className={`text-[11px] mt-0.5 ${
                              due.tone === 'overdue'
                                ? 'text-red-600 dark:text-red-400 font-semibold'
                                : due.tone === 'today'
                                  ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                  : due.tone === 'completed'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-gray-500 dark:text-gray-400'
                            }`}
                          >
                            {due.label}
                          </div>
                        </td>

                        <td className="py-2.5 pl-3 pr-4 align-top text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(task)}
                              className="p-2 rounded-lg text-gray-500 dark:text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-gray-100 dark:hover:bg-[#253550] transition-colors"
                              title="Open Task Manager"
                              aria-label={`Manage ${task.title}`}
                            >
                              <Edit3 size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteError(null);
                                setDeletingTask(task);
                              }}
                              className="p-2 rounded-lg text-gray-500 dark:text-gray-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-gray-100 dark:hover:bg-[#253550] transition-colors"
                              title="Delete task"
                              aria-label={`Delete ${task.title}`}
                            >
                              <Trash2 size={14} />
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
      </div>

      {/* Task Manager Modal (2x wide: max-w-6xl) */}
      {isFormOpen && (
        <div
          className="fixed inset-0 z-[130] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !isSaving && setIsFormOpen(false)}
        >
          <div
            className="w-full max-w-6xl bg-white dark:bg-[#111a2b] border border-gray-200 dark:border-gray-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-6 py-3.5 bg-gray-50 dark:bg-[#172235] border-b border-gray-200 dark:border-gray-700 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
                  <Calendar size={15} />
                </div>
                <h3 className="text-sm font-semibold text-gray-900 dark:text-white truncate">
                  {editingTask ? 'Task Manager' : 'New Task'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => !isSaving && setIsFormOpen(false)}
                className="p-1.5 rounded-lg text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white hover:bg-gray-200/70 dark:hover:bg-gray-700 transition-colors"
                aria-label="Close Task Manager"
              >
                <X size={16} />
              </button>
            </div>

            {/* 2-Column Workspace Form */}
            <form
              onSubmit={handleSaveTask}
              className="flex-1 min-h-0 flex flex-col overflow-hidden"
            >
              <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-y-auto lg:overflow-hidden">
                {/* Left Column: Details, Task Execution & Description */}
                <div className="lg:col-span-7 p-6 lg:overflow-y-auto space-y-4 text-xs">
                  {formError && (
                    <div className="px-3.5 py-2.5 rounded-lg border border-red-300 dark:border-red-700/70 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 flex items-center gap-2">
                      <AlertCircle size={14} className="shrink-0" />
                      <span>{formError}</span>
                    </div>
                  )}

                  <div>
                    <label className="block font-semibold text-gray-700 dark:text-gray-200 mb-1">
                      Title <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={formTitle}
                      onChange={(e) => setFormTitle(e.target.value)}
                      placeholder="e.g. Follow up with listing agent on counter offer"
                      required
                      autoFocus
                      className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#172235] text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-gray-700 dark:text-gray-200 mb-1">
                        Record Type <span className="text-red-500">*</span>
                      </label>
                      <select
                        value={formEntityType}
                        onChange={(e) => {
                          const nextType = e.target.value as PluginTaskEntityType;
                          setFormEntityType(nextType);
                          const nextChoices = entityChoicesByType[nextType] || [];
                          setFormEntityId(nextChoices[0]?.id || '');
                          setEntityPickerSearch('');
                          setUseManualEntityId(nextChoices.length === 0);
                        }}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#172235] text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                      >
                        {ENTITY_TYPE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block font-semibold text-gray-700 dark:text-gray-200 mb-1">
                        Assignee
                      </label>
                      <input
                        type="text"
                        list="tasks-assignee-options"
                        value={formAssignee}
                        onChange={(e) => setFormAssignee(e.target.value)}
                        placeholder="Select or type team member"
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#172235] text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                      />
                      <datalist id="tasks-assignee-options">
                        {assigneeOptions.map((name) => (
                          <option key={name} value={name} />
                        ))}
                      </datalist>
                    </div>
                  </div>

                  {/* Linked CRM Record Selector */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block font-semibold text-gray-700 dark:text-gray-200">
                        Linked {getEntityTypeLabel(formEntityType)}{' '}
                        <span className="text-red-500">*</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => setUseManualEntityId((v) => !v)}
                        className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        {useManualEntityId ? 'Choose from list' : 'Enter record ID'}
                      </button>
                    </div>

                    {useManualEntityId ? (
                      <input
                        type="text"
                        value={formEntityId}
                        onChange={(e) => setFormEntityId(e.target.value)}
                        placeholder={`Enter ${getEntityTypeLabel(formEntityType)} ID`}
                        required
                        className="w-full px-3 py-2 font-mono text-xs rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#172235] text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                      />
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={entityPickerSearch}
                          onChange={(e) => setEntityPickerSearch(e.target.value)}
                          placeholder={`Filter ${getEntityTypeLabel(formEntityType).toLowerCase()}s...`}
                          className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-[#0B1220] text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                        />
                        <select
                          value={formEntityId}
                          onChange={(e) => setFormEntityId(e.target.value)}
                          required
                          className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#172235] text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                        >
                          <option value="">
                            {filteredEntityChoices.length === 0
                              ? `No matching ${getEntityTypeLabel(formEntityType).toLowerCase()}s`
                              : `Select ${getEntityTypeLabel(formEntityType)}...`}
                          </option>
                          {filteredEntityChoices.map((choice) => (
                            <option key={choice.id} value={choice.id}>
                              {choice.secondary
                                ? `${choice.label} (${choice.secondary})`
                                : choice.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {selectedChoicePreview && (
                      <div className="text-[11px] text-gray-500 dark:text-gray-400">
                        Selected:{' '}
                        <span className="font-medium text-gray-700 dark:text-gray-300">
                          {selectedChoicePreview.label}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold text-gray-700 dark:text-gray-200 mb-1">
                        Due Date <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="date"
                        value={formDueDate}
                        onChange={(e) => setFormDueDate(e.target.value)}
                        required
                        className="w-full px-3 py-2 font-mono tabular-nums rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#172235] text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-gray-700 dark:text-gray-200 mb-1">
                        Due Time (Optional)
                      </label>
                      <input
                        type="time"
                        value={formDueTime}
                        onChange={(e) => setFormDueTime(e.target.value)}
                        className="w-full px-3 py-2 font-mono tabular-nums rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#172235] text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-gray-700 dark:text-gray-200 mb-1">
                        Priority
                      </label>
                      <select
                        value={formPriority}
                        onChange={(e) => setFormPriority(e.target.value as PluginTaskPriority)}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#172235] text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                      >
                        {PRIORITY_OPTIONS.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Task Execution Section (located directly above Description) */}
                  <div className="pt-1 space-y-3.5 rounded-xl border border-gray-200 dark:border-gray-700/80 bg-gray-50/60 dark:bg-[#0d1526] p-4">
                    <div className="text-[11px] font-semibold text-gray-700 dark:text-gray-200">
                      Task Execution
                    </div>

                    {/* 1. Acknowledgement */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                        Acknowledgement
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            handleTaskExecutionDecision('Acknowledgement', 'Acknowledged')
                          }
                          className={`px-3 py-1.5 text-[11px] rounded-lg border transition-colors whitespace-nowrap ${
                            formAckStage === 'Acknowledged'
                              ? 'bg-blue-600/15 border-blue-500 text-blue-600 dark:text-blue-300 font-semibold'
                              : 'bg-white dark:bg-[#172235] border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:border-gray-400 dark:hover:border-gray-500'
                          }`}
                        >
                          Acknowledged
                        </button>
                      </div>
                    </div>

                    {/* 2. Execution Stage */}
                    <div className="pt-3 border-t border-gray-200/70 dark:border-gray-700/70 space-y-1.5">
                      <div className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                        Execution Stage
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {(['In Progress', 'Blocked', 'Ready for Review'] as const).map(
                          (execOption) => {
                            const isActive = formExecutionStage === execOption;
                            return (
                              <button
                                key={execOption}
                                type="button"
                                onClick={() =>
                                  handleTaskExecutionDecision('Execution Stage', execOption)
                                }
                                className={`px-3 py-1.5 text-[11px] rounded-lg border transition-colors whitespace-nowrap ${
                                  isActive
                                    ? execOption === 'Blocked'
                                      ? 'bg-red-600/15 border-red-500 text-red-600 dark:text-red-300 font-semibold'
                                      : execOption === 'Ready for Review'
                                        ? 'bg-violet-600/15 border-violet-500 text-violet-600 dark:text-violet-300 font-semibold'
                                        : 'bg-blue-600/15 border-blue-500 text-blue-600 dark:text-blue-300 font-semibold'
                                    : 'bg-white dark:bg-[#172235] border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:border-gray-400 dark:hover:border-gray-500'
                                }`}
                              >
                                {execOption}
                              </button>
                            );
                          }
                        )}
                      </div>
                    </div>

                    {/* 3. Review Status (directly under Execution Stage) */}
                    <div className="pt-3 border-t border-gray-200/70 dark:border-gray-700/70 space-y-1.5">
                      <div className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                        Review Status
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            handleTaskExecutionDecision('Review Status', 'Under Review')
                          }
                          className={`px-3 py-1.5 text-[11px] rounded-lg border transition-colors whitespace-nowrap ${
                            formReviewStage === 'Under Review'
                              ? 'bg-indigo-600/15 border-indigo-500 text-indigo-600 dark:text-indigo-300 font-semibold'
                              : 'bg-white dark:bg-[#172235] border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:border-gray-400 dark:hover:border-gray-500'
                          }`}
                        >
                          Under Review
                        </button>
                      </div>
                    </div>

                    {/* 4. Task Resolution */}
                    <div className="pt-3 border-t border-gray-200/70 dark:border-gray-700/70 space-y-1.5">
                      <div className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                        Task Resolution
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {(
                          [
                            'Accepted as Complete',
                            'Returned for Correction',
                            'Canceled',
                          ] as const
                        ).map((resOption) => {
                          const isActive = formResolutionStage === resOption;
                          return (
                            <button
                              key={resOption}
                              type="button"
                              onClick={() =>
                                handleTaskExecutionDecision('Task Resolution', resOption)
                              }
                              className={`px-3 py-1.5 text-[11px] rounded-lg border transition-colors whitespace-nowrap ${
                                isActive
                                  ? resOption === 'Accepted as Complete'
                                    ? 'bg-emerald-600/15 border-emerald-500 text-emerald-600 dark:text-emerald-300 font-semibold'
                                    : resOption === 'Returned for Correction'
                                      ? 'bg-amber-600/15 border-amber-500 text-amber-600 dark:text-amber-300 font-semibold'
                                      : 'bg-gray-600/20 border-gray-500 text-gray-700 dark:text-gray-200 font-semibold'
                                  : 'bg-white dark:bg-[#172235] border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:border-gray-400 dark:hover:border-gray-500'
                              }`}
                            >
                              {resOption}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Description (2x taller: rows=6) */}
                  <div>
                    <label className="block font-semibold text-gray-700 dark:text-gray-200 mb-1">
                      Description
                    </label>
                    <textarea
                      rows={6}
                      value={formDescription}
                      onChange={(e) => setFormDescription(e.target.value)}
                      placeholder="Assignment details, deliverables, or context..."
                      className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#172235] text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40 resize-y"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-gray-700 dark:text-gray-200 mb-1">
                      Execution Note (Optional)
                    </label>
                    <input
                      type="text"
                      value={formTransitionNote}
                      onChange={(e) => setFormTransitionNote(e.target.value)}
                      placeholder="Optional context logged with your next Task Execution decision or save"
                      className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#172235] text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                    />
                  </div>
                </div>

                {/* Right Column: Task Report & Task Execution Tracker */}
                <div className="lg:col-span-5 p-6 border-t lg:border-t-0 lg:border-l border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-[#0d1526] lg:overflow-y-auto space-y-5 text-xs">
                  {/* Task Report */}
                  <div className="space-y-3.5 pb-4 border-b border-gray-200 dark:border-gray-700/80">
                    <div className="text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                      Task Report
                    </div>

                    <div className="grid grid-cols-2 gap-x-6 gap-y-4">
                      <div className="col-span-2">
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">Created</div>
                        <div className="font-semibold font-mono tabular-nums text-gray-900 dark:text-white mt-0.5">
                          {editingTask?.createdAt
                            ? formatTimestamp(editingTask.createdAt)
                            : 'On creation'}
                        </div>
                      </div>

                      <div>
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">
                          Acknowledgement Stage
                        </div>
                        <div className={`mt-0.5 ${getAcknowledgementTextClass(formAckStage)}`}>
                          {formAckStage}
                        </div>
                      </div>

                      <div>
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">
                          Execution Stage
                        </div>
                        <div className={`mt-0.5 ${getExecutionTextClass(formExecutionStage)}`}>
                          {formExecutionStage || '—'}
                        </div>
                      </div>

                      <div>
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">
                          Review Stage
                        </div>
                        <div className={`mt-0.5 ${getReviewTextClass(formReviewStage)}`}>
                          {formReviewStage || '—'}
                        </div>
                      </div>

                      <div>
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">
                          Resolution Stage
                        </div>
                        <div className={`mt-0.5 ${getResolutionTextClass(formResolutionStage)}`}>
                          {formResolutionStage || '—'}
                        </div>
                      </div>

                      <div>
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">
                          Task Status
                        </div>
                        <div
                          className={`font-semibold mt-0.5 ${
                            liveTaskStatus === 'Completed'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : liveTaskStatus === 'Canceled'
                                ? 'text-gray-500 dark:text-gray-400'
                                : 'text-blue-600 dark:text-blue-400'
                          }`}
                        >
                          {liveTaskStatus}
                        </div>
                      </div>

                      <div>
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">
                          Deadline Status
                        </div>
                        <div
                          className={`font-semibold mt-0.5 ${
                            liveDeadlineStatus.tone === 'overdue'
                              ? 'text-red-600 dark:text-red-400'
                              : liveDeadlineStatus.tone === 'today'
                                ? 'text-amber-600 dark:text-amber-400'
                                : liveDeadlineStatus.tone === 'completed'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-gray-700 dark:text-gray-200'
                          }`}
                        >
                          {liveDeadlineStatus.label}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Task Execution Tracker */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                        <History size={13} />
                        <span>Task Execution Tracker</span>
                      </div>
                      {formPendingEvents.length > 0 && (
                        <span className="text-[10px] font-medium text-blue-600 dark:text-blue-400">
                          {formPendingEvents.length} pending save
                        </span>
                      )}
                    </div>

                    {combinedTrackerEntries.length === 0 ? (
                      <p className="text-[11px] text-gray-500 dark:text-gray-400">
                        {editingTask
                          ? 'No execution events recorded yet. Press any Task Execution button to log an event.'
                          : 'Awaiting Acknowledgement will be logged automatically upon creation, along with any Task Execution decisions made here.'}
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {combinedTrackerEntries.map((entry) => (
                          <div
                            key={entry.id}
                            className="pb-2.5 border-b border-gray-200/60 dark:border-gray-800 last:border-b-0 last:pb-0"
                          >
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="font-medium text-gray-900 dark:text-gray-100">
                                {entry.decision}
                                {entry._pending && (
                                  <span className="ml-1.5 text-[10px] font-normal text-blue-600 dark:text-blue-400">
                                    (Unsaved)
                                  </span>
                                )}
                              </span>
                              <span className="font-mono tabular-nums text-[10px] text-gray-500 dark:text-gray-400 shrink-0">
                                {formatTimestamp(entry.at)}
                              </span>
                            </div>
                            <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                              <span>{entry.group}</span>
                              <span aria-hidden="true"> · </span>
                              <span>{entry.actor}</span>
                            </div>
                            {entry.note && (
                              <p className="text-[11px] text-gray-700 dark:text-gray-300 mt-1">
                                {entry.note}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Modal Footer Actions */}
              <div className="px-6 py-3.5 bg-gray-50 dark:bg-[#172235] border-t border-gray-200 dark:border-gray-700 flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => !isSaving && setIsFormOpen(false)}
                  disabled={isSaving}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#111a2b] text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-[#1d2b42] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors disabled:opacity-60"
                >
                  {isSaving ? 'Saving...' : editingTask ? 'Save Changes' : 'Create Task'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingTask && (
        <div
          className="fixed inset-0 z-[135] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !isDeleting && setDeletingTask(null)}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-[#111a2b] border border-gray-200 dark:border-gray-700 rounded-2xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5 space-y-3">
              <h4 className="text-sm font-semibold text-gray-900 dark:text-white">
                Delete Task
              </h4>
              <p className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed">
                Are you sure you want to permanently delete{' '}
                <span className="font-semibold text-gray-900 dark:text-white">
                  &ldquo;{deletingTask.title}&rdquo;
                </span>
                ? This action cannot be undone.
              </p>
              {deleteError && (
                <div className="px-3 py-2 rounded-lg border border-red-300 dark:border-red-700/70 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 text-xs">
                  {deleteError}
                </div>
              )}
              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeletingTask(null)}
                  disabled={isDeleting}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#172235] text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-[#1d2b42] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  disabled={isDeleting}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-700 text-white transition-colors disabled:opacity-60"
                >
                  {isDeleting ? 'Deleting...' : 'Delete Task'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
