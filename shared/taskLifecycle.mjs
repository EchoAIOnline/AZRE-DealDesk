const randomUUID = () => {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `evt_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
};

export const OTHER_TASK_DATA_COL = 'Other Task Data';

export const TASK_ENTITY_TYPES = ['Deals', 'JVDeals', 'Buyers', 'Agents', 'Wholesalers'];
export const TASK_STATUSES = ['Open', 'Completed', 'Canceled'];
export const TASK_PRIORITIES = ['Low', 'Normal', 'High', 'Urgent'];

export const ACKNOWLEDGEMENT_STAGES = ['Awaiting Acknowledgement', 'Acknowledged'];
export const EXECUTION_STAGES = ['In Progress', 'Blocked', 'Ready for Review'];
export const REVIEW_STAGES = ['Under Review'];
export const RESOLUTION_STAGES = [
  'Accepted as Complete',
  'Returned for Correction',
  'Canceled',
];
export const EXECUTION_GROUPS = [
  'Acknowledgement',
  'Execution Stage',
  'Review Status',
  'Task Resolution',
  'System',
];

export function normalizeOtherData(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return { ...raw };
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      return {};
    }
  }
  return {};
}

export function normalizeAcknowledgementStage(raw, fallbackStatus) {
  if (raw === 'Acknowledged' || raw === 'Awaiting Acknowledgement') {
    return raw;
  }
  if (typeof raw === 'string') {
    const low = raw.toLowerCase();
    if (
      low === 'acknowledged' ||
      low === 'in progress' ||
      low === 'blocked' ||
      low === 'ready for review' ||
      low === 'accepted and verified'
    ) {
      return 'Acknowledged';
    }
  }
  if (fallbackStatus === 'Completed') return 'Acknowledged';
  return 'Awaiting Acknowledgement';
}

export function normalizeExecutionStage(raw) {
  if (typeof raw === 'string' && EXECUTION_STAGES.includes(raw)) {
    return raw;
  }
  if (typeof raw === 'string') {
    const low = raw.toLowerCase();
    if (low === 'in progress') return 'In Progress';
    if (low === 'blocked') return 'Blocked';
    if (low === 'ready for review') return 'Ready for Review';
  }
  return null;
}

export function normalizeReviewStage(raw) {
  if (raw === 'Under Review') return 'Under Review';
  return null;
}

export function normalizeResolutionStage(raw, fallbackStatus) {
  if (typeof raw === 'string' && RESOLUTION_STAGES.includes(raw)) {
    return raw;
  }
  if (typeof raw === 'string') {
    const low = raw.toLowerCase();
    if (low === 'accepted as complete' || low === 'accepted and verified') {
      return 'Accepted as Complete';
    }
    if (low === 'returned for correction') return 'Returned for Correction';
    if (low === 'canceled' || low === 'cancelled') return 'Canceled';
  }
  if (fallbackStatus === 'Completed') return 'Accepted as Complete';
  if (fallbackStatus === 'Canceled' || fallbackStatus === 'Cancelled') return 'Canceled';
  return null;
}

export function calculateTaskStatus(resolutionStage, explicitFallback) {
  if (resolutionStage === 'Accepted as Complete') return 'Completed';
  if (resolutionStage === 'Canceled') return 'Canceled';
  if (explicitFallback === 'Completed') return 'Completed';
  if (explicitFallback === 'Canceled' || explicitFallback === 'Cancelled') return 'Canceled';
  return 'Open';
}

export function toSqlBaseStatus(taskStatus) {
  return taskStatus === 'Open' ? 'Open' : 'Completed';
}

export function normalizeTracker(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item) => item && typeof item === 'object');
}

export function mergeTrackerEntries(existing, additions) {
  const seen = new Set();
  const combined = [...additions, ...existing].filter((entry) => {
    if (!entry?.id || seen.has(entry.id)) return false;
    seen.add(entry.id);
    return true;
  });
  combined.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  return combined;
}

export function projectPluginTaskRow(row) {
  if (!row || typeof row !== 'object') return row;
  const {
    organization_id: _org,
    pluginRevision,
    pluginArchiveReason: _reason,
    [OTHER_TASK_DATA_COL]: rawOtherData,
    ...rest
  } = row;

  const otherData = normalizeOtherData(rawOtherData);
  const baseRawStatus = rest.status;
  const resolutionStage = normalizeResolutionStage(
    otherData.resolutionStage,
    otherData.taskStatus ?? baseRawStatus
  );
  const status = calculateTaskStatus(resolutionStage, otherData.taskStatus ?? baseRawStatus);
  const acknowledgementStage = normalizeAcknowledgementStage(
    otherData.acknowledgementStage,
    status
  );
  const executionStage = normalizeExecutionStage(otherData.executionStage);
  const reviewStage = normalizeReviewStage(otherData.reviewStage);
  const executionTracker = normalizeTracker(otherData.executionTracker);

  return {
    id: rest.id,
    title: rest.title,
    description: rest.description ?? null,
    entityType: rest.entityType,
    entityId: rest.entityId,
    dueDate: rest.dueDate,
    assignee: rest.assignee ?? null,
    priority: rest.priority || 'Normal',
    status,
    createdAt: rest.createdAt,
    acknowledgementStage,
    executionStage,
    reviewStage,
    resolutionStage,
    executionTracker,
    otherTaskData: Object.keys(otherData).length > 0 ? otherData : null,
    pluginArchivedAt: rest.pluginArchivedAt ?? null,
    ...(typeof pluginRevision === 'number' ? { _revision: pluginRevision } : { _revision: 0 }),
  };
}

export function matchesPluginTaskFilters(projectedTask, filters = {}) {
  if (!filters || typeof filters !== 'object') return true;
  for (const [key, rawVal] of Object.entries(filters)) {
    if (rawVal === undefined) continue;
    if (key === 'status') {
      const normalized = rawVal === 'Cancelled' ? 'Canceled' : rawVal;
      if (projectedTask.status !== normalized) return false;
    } else if (key === 'acknowledgementStage') {
      if (projectedTask.acknowledgementStage !== rawVal) return false;
    } else if (key === 'executionStage') {
      if (projectedTask.executionStage !== rawVal) return false;
    } else if (key === 'reviewStage') {
      if (projectedTask.reviewStage !== rawVal) return false;
    } else if (key === 'resolutionStage') {
      if (projectedTask.resolutionStage !== rawVal) return false;
    } else if (projectedTask[key] !== rawVal) {
      return false;
    }
  }
  return true;
}

export function buildCreateTaskPayload({
  payload,
  orgId,
  actorName = 'Team member',
  actorEmail = null,
  taskId = randomUUID(),
  nowIso = new Date().toISOString(),
}) {
  let acknowledgementStage =
    payload.acknowledgementStage || 'Awaiting Acknowledgement';
  let executionStage =
    payload.executionStage !== undefined ? payload.executionStage : null;
  let reviewStage = payload.reviewStage !== undefined ? payload.reviewStage : null;
  let resolutionStage =
    payload.resolutionStage !== undefined ? payload.resolutionStage : null;

  if (executionStage || reviewStage) {
    acknowledgementStage = 'Acknowledged';
  }
  if (!resolutionStage && (payload.status === 'Canceled' || payload.status === 'Cancelled')) {
    resolutionStage = 'Canceled';
  } else if (!resolutionStage && payload.status === 'Completed') {
    resolutionStage = 'Accepted as Complete';
    acknowledgementStage = 'Acknowledged';
  }

  const taskStatus = calculateTaskStatus(resolutionStage);

  const trackerEntries = [
    {
      id: randomUUID(),
      at: nowIso,
      actor: actorName || 'Team member',
      actorEmail,
      group: 'Acknowledgement',
      decision: 'Awaiting Acknowledgement',
      acknowledgementStage: 'Awaiting Acknowledgement',
      executionStage: null,
      reviewStage: null,
      resolutionStage: null,
      taskStatus: 'Open',
      note: payload.transitionNote || 'Task created',
    },
  ];

  // If created directly into a further lifecycle decision without explicit executionEvents, log that decision too
  if (
    !payload.executionEvents?.length &&
    (acknowledgementStage !== 'Awaiting Acknowledgement' ||
      executionStage ||
      reviewStage ||
      resolutionStage)
  ) {
    const group = resolutionStage
      ? 'Task Resolution'
      : reviewStage
        ? 'Review Status'
        : executionStage
          ? 'Execution Stage'
          : 'Acknowledgement';
    const decision =
      resolutionStage || reviewStage || executionStage || acknowledgementStage;
    trackerEntries.push({
      id: randomUUID(),
      at: nowIso,
      actor: actorName || 'Team member',
      actorEmail,
      group,
      decision,
      acknowledgementStage,
      executionStage,
      reviewStage,
      resolutionStage,
      taskStatus,
      ...(payload.transitionNote ? { note: payload.transitionNote } : {}),
    });
  }

  if (Array.isArray(payload.executionEvents) && payload.executionEvents.length > 0) {
    for (const ev of payload.executionEvents) {
      trackerEntries.push({
        id: ev.id || randomUUID(),
        at: ev.at || nowIso,
        actor: actorName || 'Team member',
        actorEmail,
        group: ev.group,
        decision: ev.decision,
        acknowledgementStage: ev.acknowledgementStage || acknowledgementStage,
        executionStage: ev.executionStage !== undefined ? ev.executionStage : executionStage,
        reviewStage: ev.reviewStage !== undefined ? ev.reviewStage : reviewStage,
        resolutionStage: ev.resolutionStage !== undefined ? ev.resolutionStage : resolutionStage,
        taskStatus: ev.taskStatus || taskStatus,
        ...(ev.note ? { note: ev.note } : {}),
      });
    }
  }

  const otherTaskData = {
    ...(payload[OTHER_TASK_DATA_COL] && typeof payload[OTHER_TASK_DATA_COL] === 'object'
      ? payload[OTHER_TASK_DATA_COL]
      : {}),
    acknowledgementStage,
    executionStage,
    reviewStage,
    resolutionStage,
    taskStatus,
    executionTracker: mergeTrackerEntries([], trackerEntries),
  };

  return {
    id: taskId,
    organization_id: orgId,
    title: payload.title,
    description:
      typeof payload.description === 'string' && payload.description.trim()
        ? payload.description.trim()
        : null,
    entityType: payload.entityType,
    entityId: payload.entityId,
    dueDate: payload.dueDate,
    assignee:
      typeof payload.assignee === 'string' && payload.assignee.trim()
        ? payload.assignee.trim()
        : actorName || null,
    status: toSqlBaseStatus(taskStatus),
    priority: payload.priority || 'Normal',
    [OTHER_TASK_DATA_COL]: otherTaskData,
  };
}

export function buildUpdateTaskPatch({
  currentRow,
  patchFields,
  actorName = 'Team member',
  actorEmail = null,
  executionEvents,
  transitionNote = null,
  nowIso = new Date().toISOString(),
}) {
  const existingOtherData = normalizeOtherData(currentRow[OTHER_TASK_DATA_COL]);
  const currentResolutionStage = normalizeResolutionStage(
    existingOtherData.resolutionStage,
    existingOtherData.taskStatus ?? currentRow.status
  );
  const currentStatus = calculateTaskStatus(
    currentResolutionStage,
    existingOtherData.taskStatus ?? currentRow.status
  );
  const currentAckStage = normalizeAcknowledgementStage(
    existingOtherData.acknowledgementStage,
    currentStatus
  );
  const currentExecStage = normalizeExecutionStage(existingOtherData.executionStage);
  const currentReviewStage = normalizeReviewStage(existingOtherData.reviewStage);
  const existingTracker = normalizeTracker(existingOtherData.executionTracker);

  let nextAckStage =
    patchFields.acknowledgementStage !== undefined
      ? patchFields.acknowledgementStage
      : currentAckStage;
  let nextExecStage =
    patchFields.executionStage !== undefined ? patchFields.executionStage : currentExecStage;
  let nextReviewStage =
    patchFields.reviewStage !== undefined ? patchFields.reviewStage : currentReviewStage;
  let nextResolutionStage =
    patchFields.resolutionStage !== undefined
      ? patchFields.resolutionStage
      : currentResolutionStage;

  // Smart stage coherence when MCP or API callers update a single stage without supplying the full set
  if (patchFields.executionStage !== undefined && patchFields.executionStage !== null) {
    if (patchFields.acknowledgementStage === undefined) nextAckStage = 'Acknowledged';
    if (patchFields.reviewStage === undefined && patchFields.executionStage !== currentExecStage) {
      nextReviewStage = null;
    }
    if (patchFields.resolutionStage === undefined && patchFields.status === undefined) {
      nextResolutionStage = null;
    }
  }
  if (patchFields.reviewStage === 'Under Review') {
    if (patchFields.acknowledgementStage === undefined) nextAckStage = 'Acknowledged';
    if (patchFields.executionStage === undefined && !nextExecStage) {
      nextExecStage = 'Ready for Review';
    }
    if (patchFields.resolutionStage === undefined && patchFields.status === undefined) {
      nextResolutionStage = null;
    }
  }
  if (patchFields.resolutionStage !== undefined && patchFields.resolutionStage !== null) {
    if (patchFields.acknowledgementStage === undefined && patchFields.resolutionStage !== 'Canceled') {
      nextAckStage = 'Acknowledged';
    }
    if (patchFields.reviewStage === undefined) nextReviewStage = null;
  }

  if (patchFields.status !== undefined && patchFields.resolutionStage === undefined) {
    if (patchFields.status === 'Completed') {
      nextAckStage = 'Acknowledged';
      nextReviewStage = null;
      nextResolutionStage = 'Accepted as Complete';
    } else if (patchFields.status === 'Canceled' || patchFields.status === 'Cancelled') {
      nextReviewStage = null;
      nextResolutionStage = 'Canceled';
    } else if (patchFields.status === 'Open') {
      nextResolutionStage = null;
      if (!nextExecStage) {
        nextAckStage = 'Acknowledged';
        nextExecStage = 'In Progress';
      }
    }
  }

  const nextStatus = calculateTaskStatus(nextResolutionStage);
  const newTrackerEntries = [];

  if (Array.isArray(executionEvents) && executionEvents.length > 0) {
    for (const ev of executionEvents) {
      newTrackerEntries.push({
        id: ev.id || randomUUID(),
        at: ev.at || nowIso,
        actor: actorName || 'Team member',
        actorEmail,
        group: ev.group,
        decision: ev.decision,
        acknowledgementStage: ev.acknowledgementStage || nextAckStage,
        executionStage: ev.executionStage !== undefined ? ev.executionStage : nextExecStage,
        reviewStage: ev.reviewStage !== undefined ? ev.reviewStage : nextReviewStage,
        resolutionStage: ev.resolutionStage !== undefined ? ev.resolutionStage : nextResolutionStage,
        taskStatus: ev.taskStatus || nextStatus,
        ...(ev.note ? { note: ev.note } : transitionNote ? { note: transitionNote } : {}),
      });
    }
  } else {
    if (nextResolutionStage !== currentResolutionStage && nextResolutionStage) {
      newTrackerEntries.push({
        id: randomUUID(),
        at: nowIso,
        actor: actorName || 'Team member',
        actorEmail,
        group: 'Task Resolution',
        decision: nextResolutionStage,
        acknowledgementStage: nextAckStage,
        executionStage: nextExecStage,
        reviewStage: nextReviewStage,
        resolutionStage: nextResolutionStage,
        taskStatus: nextStatus,
        ...(transitionNote ? { note: transitionNote } : {}),
      });
    } else if (nextReviewStage !== currentReviewStage && nextReviewStage) {
      newTrackerEntries.push({
        id: randomUUID(),
        at: nowIso,
        actor: actorName || 'Team member',
        actorEmail,
        group: 'Review Status',
        decision: nextReviewStage,
        acknowledgementStage: nextAckStage,
        executionStage: nextExecStage,
        reviewStage: nextReviewStage,
        resolutionStage: nextResolutionStage,
        taskStatus: nextStatus,
        ...(transitionNote ? { note: transitionNote } : {}),
      });
    } else if (nextExecStage !== currentExecStage && nextExecStage) {
      newTrackerEntries.push({
        id: randomUUID(),
        at: nowIso,
        actor: actorName || 'Team member',
        actorEmail,
        group: 'Execution Stage',
        decision: nextExecStage,
        acknowledgementStage: nextAckStage,
        executionStage: nextExecStage,
        reviewStage: nextReviewStage,
        resolutionStage: nextResolutionStage,
        taskStatus: nextStatus,
        ...(transitionNote ? { note: transitionNote } : {}),
      });
    } else if (nextAckStage !== currentAckStage) {
      newTrackerEntries.push({
        id: randomUUID(),
        at: nowIso,
        actor: actorName || 'Team member',
        actorEmail,
        group: 'Acknowledgement',
        decision: nextAckStage,
        acknowledgementStage: nextAckStage,
        executionStage: nextExecStage,
        reviewStage: nextReviewStage,
        resolutionStage: nextResolutionStage,
        taskStatus: nextStatus,
        ...(transitionNote ? { note: transitionNote } : {}),
      });
    } else if (nextStatus !== currentStatus) {
      newTrackerEntries.push({
        id: randomUUID(),
        at: nowIso,
        actor: actorName || 'Team member',
        actorEmail,
        group: 'Task Resolution',
        decision: nextStatus === 'Open' ? 'Reopened (Open)' : nextStatus,
        acknowledgementStage: nextAckStage,
        executionStage: nextExecStage,
        reviewStage: nextReviewStage,
        resolutionStage: nextResolutionStage,
        taskStatus: nextStatus,
        ...(transitionNote ? { note: transitionNote } : {}),
      });
    } else if (transitionNote) {
      newTrackerEntries.push({
        id: randomUUID(),
        at: nowIso,
        actor: actorName || 'Team member',
        actorEmail,
        group: 'System',
        decision: 'Note Added',
        acknowledgementStage: nextAckStage,
        executionStage: nextExecStage,
        reviewStage: nextReviewStage,
        resolutionStage: nextResolutionStage,
        taskStatus: nextStatus,
        note: transitionNote,
      });
    }
  }

  const nextOtherData = {
    ...existingOtherData,
    ...(patchFields[OTHER_TASK_DATA_COL] && typeof patchFields[OTHER_TASK_DATA_COL] === 'object'
      ? patchFields[OTHER_TASK_DATA_COL]
      : {}),
    acknowledgementStage: nextAckStage,
    executionStage: nextExecStage,
    reviewStage: nextReviewStage,
    resolutionStage: nextResolutionStage,
    taskStatus: nextStatus,
    executionTracker: mergeTrackerEntries(existingTracker, newTrackerEntries),
  };

  const dbPatch = {
    status: toSqlBaseStatus(nextStatus),
    [OTHER_TASK_DATA_COL]: nextOtherData,
  };

  if (patchFields.title !== undefined) dbPatch.title = patchFields.title;
  if (patchFields.description !== undefined) {
    dbPatch.description =
      typeof patchFields.description === 'string' && patchFields.description.trim()
        ? patchFields.description.trim()
        : null;
  }
  if (patchFields.entityType !== undefined) dbPatch.entityType = patchFields.entityType;
  if (patchFields.entityId !== undefined) dbPatch.entityId = patchFields.entityId;
  if (patchFields.dueDate !== undefined) dbPatch.dueDate = patchFields.dueDate;
  if (patchFields.assignee !== undefined) {
    dbPatch.assignee =
      typeof patchFields.assignee === 'string' && patchFields.assignee.trim()
        ? patchFields.assignee.trim()
        : null;
  }
  if (patchFields.priority !== undefined) dbPatch.priority = patchFields.priority;

  return { dbPatch, nextOtherData, nextStatus };
}
