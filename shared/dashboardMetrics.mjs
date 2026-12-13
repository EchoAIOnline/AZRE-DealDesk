import { projectPluginTaskRow } from './taskLifecycle.mjs';

export const REPORTING_TIMEZONE = 'America/New_York';

export const POTENTIAL_STATUSES = [
  'No Offer Made Yet',
  'Made Written Offer On Property',
  'Seller Counter-Offered',
  'Monitoring Pending Status Before Offer',
  'Requires A Buyers Agent',
  'Made Verbal Offer On Property',
  'Monitoring Pending Status After Offer',
  'Monitoring Offer After Seller Declined',
  'Research',
];

export const UNDER_CONTRACT_STATUSES = [
  'Seller Accepted Offer',
  'Agent Sending Contract',
  'Deal Under Contract',
];

export const DECLINED_STATUSES = [
  'Listing Removed - Now Off Market',
  'Offer Declined',
  'Offer Declined and Sold',
  'Sold To Another Investor',
  'Priced Too High To Buy',
  'No Longer Interested In Buying',
  'Declined',
  'Deal No Longer Available',
];

export const CANCELED_STATUSES = ['Deal Canceled', 'Canceled'];
export const CLOSED_STATUSES = ['Deal Successfully Closed'];
export const ACTIVE_STATUSES = [...POTENTIAL_STATUSES, ...UNDER_CONTRACT_STATUSES];

export const LISTINGS_REMOVED_STATUSES = ['Listing Removed - Now Off Market'];
export const OFFERS_DECLINED_STATUSES = ['Offer Declined', 'Offer Declined and Sold'];
export const DEAL_CANCELED_STATUSES = ['Deal Canceled', 'Canceled'];

const POTENTIAL_SET = new Set(POTENTIAL_STATUSES);
const UNDER_CONTRACT_SET = new Set(UNDER_CONTRACT_STATUSES);
const DECLINED_OR_CANCELED_CHART_SET = new Set([...DECLINED_STATUSES, ...CANCELED_STATUSES]);
const CLOSED_SET = new Set(CLOSED_STATUSES);
const ACTIVE_SET = new Set(ACTIVE_STATUSES);
const LISTINGS_REMOVED_SET = new Set(LISTINGS_REMOVED_STATUSES);
const OFFERS_DECLINED_SET = new Set(OFFERS_DECLINED_STATUSES);
const DEAL_CANCELED_SET = new Set(DEAL_CANCELED_STATUSES);

const WEEKDAY_TO_ISO = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

const easternPartsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: REPORTING_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

const easternMonthDayFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: REPORTING_TIMEZONE,
  month: 'short',
  day: 'numeric',
});

export function parseJsonSafe(val, fallback) {
  if (val == null) return fallback;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return fallback;
    try {
      return JSON.parse(trimmed);
    } catch {
      return fallback;
    }
  }
  return val;
}

export function normalizeOfferDecision(status) {
  if (!status) return status;
  if (status === 'Canceled') return 'Deal Canceled';
  if (status === 'Monitoring Pending Status - Before Offer') return 'Monitoring Pending Status Before Offer';
  if (status === 'Monitoring Pending Status - After Offer') return 'Monitoring Pending Status After Offer';
  if (status === 'Agent Responded To Offer' || status === 'Offer Submitted') return 'Made Written Offer On Property';
  if (status === 'Listing Removed - Now Off-Market') return 'Listing Removed - Now Off Market';
  if (status === 'No Longer Interested In Property') return 'No Longer Interested In Buying';
  if (status === 'Closed - Sold') return 'Deal Successfully Closed';
  return status;
}

export function getEasternDateParts(input = new Date()) {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) {
    throw new TypeError(`Invalid date passed to getEasternDateParts: ${String(input)}`);
  }
  const raw = {};
  for (const part of easternPartsFormatter.formatToParts(d)) {
    if (part.type !== 'literal') raw[part.type] = part.value;
  }
  const hour = Number(raw.hour) === 24 ? 0 : Number(raw.hour);
  return {
    year: Number(raw.year),
    month: Number(raw.month),
    day: Number(raw.day),
    hour,
    minute: Number(raw.minute),
    second: Number(raw.second),
    isoWeekday: WEEKDAY_TO_ISO[raw.weekday] || 1,
  };
}

/**
 * Converts a wall-clock date/time in America/New_York to an exact UTC Date,
 * accounting for EST (-05:00) and EDT (-04:00) DST boundaries automatically.
 */
export function easternWallClockToUtcDate(year, month, day, hour = 0, minute = 0, second = 0, ms = 0) {
  const targetUtcAsWall = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  let guessMs = targetUtcAsWall + 5 * 60 * 60 * 1000;
  for (let i = 0; i < 4; i++) {
    const p = getEasternDateParts(new Date(guessMs));
    const guessAsWall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, ms);
    const diff = targetUtcAsWall - guessAsWall;
    if (diff === 0) break;
    guessMs += diff;
  }
  return new Date(guessMs);
}

export function addCalendarDays(year, month, day, deltaDays) {
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

export function formatEasternMonthDay(input) {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '';
  return easternMonthDayFormatter.format(d);
}

export function formatEasternDateKey(input) {
  const p = getEasternDateParts(input);
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/**
 * Half-open [start, end) reporting window in America/New_York:
 * - today: midnight ET today .. now
 * - week: Monday 00:00:00 ET of current week .. now
 * - month: 1st of current calendar month 00:00:00 ET .. now
 * - year: Jan 1 00:00:00 ET of current year .. now
 */
export function getEasternTimeframeRange(timeframe = 'week', nowInput = new Date()) {
  const now = nowInput instanceof Date ? new Date(nowInput.getTime()) : new Date(nowInput);
  if (Number.isNaN(now.getTime())) {
    throw new TypeError(`Invalid now timestamp: ${String(nowInput)}`);
  }
  const p = getEasternDateParts(now);
  let start;
  if (timeframe === 'today') {
    start = easternWallClockToUtcDate(p.year, p.month, p.day, 0, 0, 0, 0);
  } else if (timeframe === 'week') {
    const monday = addCalendarDays(p.year, p.month, p.day, -(p.isoWeekday - 1));
    start = easternWallClockToUtcDate(monday.year, monday.month, monday.day, 0, 0, 0, 0);
  } else if (timeframe === 'month') {
    start = easternWallClockToUtcDate(p.year, p.month, 1, 0, 0, 0, 0);
  } else if (timeframe === 'year') {
    start = easternWallClockToUtcDate(p.year, 1, 1, 0, 0, 0, 0);
  } else {
    throw new TypeError(`Unsupported timeframe: ${String(timeframe)}`);
  }

  return {
    timeframe,
    timezone: REPORTING_TIMEZONE,
    start,
    end: now,
    startIso: start.toISOString(),
    endIso: now.toISOString(),
    startInclusive: true,
    endExclusive: true,
  };
}

export function getEasternRolling7DayRanges(nowInput = new Date()) {
  const now = nowInput instanceof Date ? new Date(nowInput.getTime()) : new Date(nowInput);
  const p = getEasternDateParts(now);
  const currStartYmd = addCalendarDays(p.year, p.month, p.day, -7);
  const prevStartYmd = addCalendarDays(p.year, p.month, p.day, -14);

  const currentStart = easternWallClockToUtcDate(
    currStartYmd.year,
    currStartYmd.month,
    currStartYmd.day,
    p.hour,
    p.minute,
    p.second,
    now.getMilliseconds(),
  );
  const previousStart = easternWallClockToUtcDate(
    prevStartYmd.year,
    prevStartYmd.month,
    prevStartYmd.day,
    p.hour,
    p.minute,
    p.second,
    now.getMilliseconds(),
  );

  return {
    current: { start: currentStart, end: now },
    previous: { start: previousStart, end: currentStart },
  };
}

export function getEasternLastNDaysBuckets(days = 14, nowInput = new Date()) {
  const now = nowInput instanceof Date ? new Date(nowInput.getTime()) : new Date(nowInput);
  const p = getEasternDateParts(now);
  const buckets = [];
  for (let i = days - 1; i >= 0; i--) {
    const dayYmd = addCalendarDays(p.year, p.month, p.day, -i);
    const nextYmd = addCalendarDays(dayYmd.year, dayYmd.month, dayYmd.day, 1);
    const start = easternWallClockToUtcDate(dayYmd.year, dayYmd.month, dayYmd.day, 0, 0, 0, 0);
    const nextMidnight = easternWallClockToUtcDate(nextYmd.year, nextYmd.month, nextYmd.day, 0, 0, 0, 0);
    const end = i === 0 ? new Date(Math.min(nextMidnight.getTime(), now.getTime())) : nextMidnight;
    const dateKey = `${String(dayYmd.year).padStart(4, '0')}-${String(dayYmd.month).padStart(2, '0')}-${String(dayYmd.day).padStart(2, '0')}`;
    buckets.push({
      dateKey,
      label: formatEasternMonthDay(start),
      start,
      end,
    });
  }
  return buckets;
}

export function isWithinHalfOpenRange(date, start, end) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return false;
  const ms = date.getTime();
  return ms >= start.getTime() && ms < end.getTime();
}

/**
 * Parses timestamps and date-only strings without shifting YYYY-MM-DD backwards a day in ET.
 * Returns null if missing or invalid (never returns current time).
 */
export function parseTimestampOrEasternDate(raw) {
  if (raw == null) return null;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw;
  }
  const str = String(raw).trim();
  if (!str) return null;

  // Date-only YYYY-MM-DD -> midnight Eastern Time of that date
  const isoDateOnly = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDateOnly) {
    const [, y, m, d] = isoDateOnly;
    return easternWallClockToUtcDate(Number(y), Number(m), Number(d), 0, 0, 0, 0);
  }

  // Date-only MM/DD/YYYY -> midnight Eastern Time of that date
  const slashDateOnly = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashDateOnly) {
    const [, m, d, y] = slashDateOnly;
    return easternWallClockToUtcDate(Number(y), Number(m), Number(d), 0, 0, 0, 0);
  }

  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= 0) return null;
  return parsed;
}

export function parseExplicitYearLogTimestamp(line) {
  if (typeof line !== 'string' || !line.trim()) return null;
  const trimmed = line.trim();

  // Leading ISO date/datetime before " | " or ": "
  const isoMatch = trimmed.match(/^\[?(\d{4}-\d{2}-\d{2}(?:T[0-9:.+-Z]+)?)\]?(?:\s*[|:]|$)/);
  if (isoMatch) {
    const parsed = parseTimestampOrEasternDate(isoMatch[1]);
    if (parsed) return parsed;
  }

  // Bracketed or prefixed date with explicit 4-digit year before ": " or " | "
  const sepMatch = trimmed.match(/^\[?([^\]:|]+?\b\d{4}\b[^\]:|]*)\]?(?:\s*:|\s*\|)/);
  if (sepMatch) {
    const candidate = sepMatch[1].trim();
    const parsed = new Date(candidate);
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > 0) return parsed;
  }

  return null;
}

const EASTERN_NAMED_MONTHS = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

export function parseOffMarketNoteTimestamp(line) {
  if (typeof line !== 'string' || !line.trim()) return null;
  const trimmed = line.trim();

  // Matches UI stamped note: "<User> • Dec 9, 2026, 7:48 PM EST - <body>"
  const uiMatch = trimmed.match(
    /^.+?\s+•\s+([A-Za-z]{3})\s+(\d{1,2}),\s+(\d{4}),\s+(\d{1,2}):(\d{2})\s+(AM|PM)(?:\s+[A-Z]{2,5})?\s+-/i,
  );
  if (uiMatch) {
    const mon = EASTERN_NAMED_MONTHS[uiMatch[1].toLowerCase()];
    const day = Number(uiMatch[2]);
    const year = Number(uiMatch[3]);
    let hour = Number(uiMatch[4]) % 12;
    if (uiMatch[6].toUpperCase() === 'PM') hour += 12;
    const minute = Number(uiMatch[5]);
    if (mon && day >= 1 && day <= 31 && year >= 2000) {
      return easternWallClockToUtcDate(year, mon, day, hour, minute, 0, 0);
    }
  }

  return parseExplicitYearLogTimestamp(trimmed);
}

function getLatestOffMarketActivityTimestamp(prop) {
  if (!prop || typeof prop !== 'object') return null;
  let latest = null;
  const consider = (d) => {
    if (!(d instanceof Date) || Number.isNaN(d.getTime())) return;
    if (!latest || d.getTime() > latest.getTime()) {
      latest = d;
    }
  };

  consider(parseTimestampOrEasternDate(prop.updatedAt ?? prop.updated_at));
  consider(
    parseTimestampOrEasternDate(prop['DNC Date and Time'] ?? prop['DNC Date & Time'] ?? prop.dncDateTime),
  );

  for (const tryNum of [1, 2, 3]) {
    consider(parseTimestampOrEasternDate(prop[`Called Try ${tryNum} Date and Time`]));
    consider(parseTimestampOrEasternDate(prop[`TMS ${tryNum} Date and Time`]));
  }

  for (const trackerCol of ['Conversation Tracker', 'Phone Call Tracker', 'Text Message Tracker']) {
    const raw = parseJsonSafe(prop[trackerCol], prop[trackerCol]);
    const list = Array.isArray(raw)
      ? raw
      : raw && typeof raw === 'object' && Array.isArray(raw.entries)
        ? raw.entries
        : [];
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      consider(
        parseTimestampOrEasternDate(entry.loggedAt || entry.timestamp || entry.dateTime || entry.loggedAtEst),
      );
    }
  }

  const phoneStatusRaw = parseJsonSafe(prop['Phone Number Status'], prop['Phone Number Status']);
  const statusItems = Array.isArray(phoneStatusRaw)
    ? phoneStatusRaw
    : phoneStatusRaw && typeof phoneStatusRaw === 'object'
      ? Object.values(phoneStatusRaw)
      : [];
  for (const item of statusItems) {
    if (!item || typeof item !== 'object') continue;
    consider(parseTimestampOrEasternDate(item.updatedAt || item.loggedAt || item.timestamp || item.dateTime));
  }

  const notesRaw = parseJsonSafe(prop.Notes ?? prop.notes, prop.Notes ?? prop.notes);
  const noteLines = Array.isArray(notesRaw)
    ? notesRaw
    : typeof notesRaw === 'string' && notesRaw.trim()
      ? notesRaw.split(/\r?\n+/)
      : [];
  for (const line of noteLines) {
    if (typeof line !== 'string') continue;
    consider(parseOffMarketNoteTimestamp(line));
  }

  return latest;
}

export function deduplicateDeals(deals) {
  const byId = new Map();
  for (const deal of Array.isArray(deals) ? deals : []) {
    if (!deal || deal.id == null) continue;
    if (deal.pluginArchivedAt != null) continue;
    const key = String(deal.id);
    if (!byId.has(key)) {
      byId.set(key, {
        ...deal,
        offerDecision: normalizeOfferDecision(deal.offerDecision),
      });
    }
  }
  return Array.from(byId.values());
}

/**
 * Resolves a deal's original creation timestamp from authoritative historical sources only.
 * Never returns current time (now) when missing; marks missing=true instead.
 */
export function resolveDealCreationEvent(deal, createLogMap = null) {
  if (!deal) return { date: null, source: null, recovered: false, missing: true };

  const rawCreated = deal.createdAt ?? deal.created_at;
  const parsedCreated = parseTimestampOrEasternDate(rawCreated);
  if (parsedCreated) {
    return { date: parsedCreated, source: 'createdAt', recovered: false, missing: false };
  }

  // Authoritative activity log CREATE / DEAL_CREATED event
  if (createLogMap && deal.id != null) {
    const fromLog = createLogMap.get(String(deal.id));
    if (fromLog instanceof Date && !Number.isNaN(fromLog.getTime())) {
      return { date: fromLog, source: 'activity_logs', recovered: true, missing: false };
    }
  }

  // Tracking array explicit Initial entry or earliest recorded entry
  const tracking = parseJsonSafe(deal.offerDecisionTracking, []);
  if (Array.isArray(tracking) && tracking.length > 0) {
    const initialEntry = tracking.find(t => t && t.user === 'Initial' && parseTimestampOrEasternDate(t.date));
    if (initialEntry) {
      return {
        date: parseTimestampOrEasternDate(initialEntry.date),
        source: 'offerDecisionTracking.initial',
        recovered: true,
        missing: false,
      };
    }
    let earliest = null;
    for (const entry of tracking) {
      const d = entry ? parseTimestampOrEasternDate(entry.date) : null;
      if (d && (!earliest || d.getTime() < earliest.getTime())) earliest = d;
    }
    if (earliest) {
      return { date: earliest, source: 'offerDecisionTracking.earliest', recovered: true, missing: false };
    }
  }

  // Explicit 4-digit-year creation log lines only (never edit logs without creation/import indicators if other logs exist)
  const logs = parseJsonSafe(deal.logs, []);
  if (Array.isArray(logs) && logs.length > 0) {
    let earliestCreationLog = null;
    for (const line of logs) {
      if (typeof line !== 'string') continue;
      if (!/(created|added|imported|zillow|initial)/i.test(line)) continue;
      const d = parseExplicitYearLogTimestamp(line);
      if (d && (!earliestCreationLog || d.getTime() < earliestCreationLog.getTime())) {
        earliestCreationLog = d;
      }
    }
    if (earliestCreationLog) {
      return { date: earliestCreationLog, source: 'logs.creation', recovered: true, missing: false };
    }
  }

  // Listing description entry/scan date
  if (typeof deal.listingDescription === 'string' && deal.listingDescription) {
    const m = deal.listingDescription.match(
      /(?:AZRE|scan|entered|added|created|import)[\s\w]*?([A-Za-z]{3}\s+\d{1,2},?\s+\d{4}|\d{1,2}\/\d{1,2}\/\d{4})/i,
    );
    if (m && m[1]) {
      const parsed = parseTimestampOrEasternDate(m[1].replace(',', ''));
      if (parsed) {
        return { date: parsed, source: 'listingDescription', recovered: true, missing: false };
      }
    }
  }

  return { date: null, source: null, recovered: false, missing: true };
}

/**
 * Resolves when a deal entered a target pipeline status using stage transition evidence ONLY
 * (never falls back to createdAt for stage transitions and never fabricates now).
 */
export function resolveDealStageEvent(deal, targetStatuses, explicitDateFields = []) {
  const statusSet = targetStatuses instanceof Set ? targetStatuses : new Set(targetStatuses);
  const tracking = parseJsonSafe(deal?.offerDecisionTracking, []);

  if (Array.isArray(tracking) && tracking.length > 0) {
    let latestTransition = null;
    for (const t of tracking) {
      if (!t) continue;
      const normalized = normalizeOfferDecision(t.status);
      if (!statusSet.has(normalized) && !statusSet.has(t.status)) continue;
      const d = parseTimestampOrEasternDate(t.date);
      if (d && (!latestTransition || d.getTime() > latestTransition.getTime())) {
        latestTransition = d;
      }
    }
    if (latestTransition) {
      return { date: latestTransition, source: 'offerDecisionTracking', missing: false };
    }
  }

  for (const field of explicitDateFields) {
    const d = parseTimestampOrEasternDate(deal?.[field]);
    if (d) {
      return { date: d, source: field, missing: false };
    }
  }

  const logs = parseJsonSafe(deal?.logs, []);
  if (Array.isArray(logs) && logs.length > 0) {
    let latestStageLog = null;
    for (const line of logs) {
      if (typeof line !== 'string') continue;
      const matchesStatus = Array.from(statusSet).some(s => line.includes(s));
      if (!matchesStatus) continue;
      const d = parseExplicitYearLogTimestamp(line);
      if (d && (!latestStageLog || d.getTime() > latestStageLog.getTime())) {
        latestStageLog = d;
      }
    }
    if (latestStageLog) {
      return { date: latestStageLog, source: 'logs.stage', missing: false };
    }
  }

  return { date: null, source: null, missing: true };
}

export function extractDealLoiEvents(deals, loiLogs = []) {
  const events = [];
  const dealRecordedEvents = [];

  for (const d of deals) {
    const tracking = parseJsonSafe(d.offerDecisionTracking, []);
    const dispo = parseJsonSafe(d.dispo, {});
    const agentRecipients = Array.isArray(dispo?.loiSentAgents) ? dispo.loiSentAgents.filter(Boolean) : [];
    const recipientWeight = Math.max(1, agentRecipients.length);
    const defaultUser = d.loiSentBy || d.acquisitionManager || 'Unknown User';

    const loiTrackings = Array.isArray(tracking)
      ? tracking
          .map(t => ({
            ...t,
            parsedDate: t ? parseTimestampOrEasternDate(t.date) : null,
          }))
          .filter(t => t && normalizeOfferDecision(t.status) === 'Made Written Offer On Property' && t.parsedDate)
      : [];

    if (loiTrackings.length > 0) {
      // Deduplicate tracking entries within 2 minutes of each other on the same deal
      const sorted = [...loiTrackings].sort((a, b) => a.parsedDate.getTime() - b.parsedDate.getTime());
      const deduped = [];
      for (const item of sorted) {
        const last = deduped[deduped.length - 1];
        if (!last || item.parsedDate.getTime() - last.parsedDate.getTime() > 2 * 60 * 1000) {
          deduped.push(item);
        }
      }
      deduped.forEach((item, idx) => {
        const weight = idx === deduped.length - 1 ? recipientWeight : 1;
        const ev = {
          dealId: String(d.id),
          date: item.parsedDate,
          user: item.user && item.user !== 'Initial' ? item.user : defaultUser,
          weight,
          source: 'offerDecisionTracking',
        };
        events.push(ev);
        dealRecordedEvents.push(ev);
      });
    } else if (d.loiSentDate) {
      const parsedLoiDate = parseTimestampOrEasternDate(d.loiSentDate);
      if (parsedLoiDate) {
        const ev = {
          dealId: String(d.id),
          date: parsedLoiDate,
          user: defaultUser,
          weight: recipientWeight,
          source: 'loiSentDate',
        };
        events.push(ev);
        dealRecordedEvents.push(ev);
      }
    }
  }

  // Merge standalone LOI_SENT activity logs without double counting already recorded deal events
  const seenLogKeys = new Set();
  for (const log of Array.isArray(loiLogs) ? loiLogs : []) {
    if (!log || log.pluginArchivedAt != null) continue;
    if (log.action_type && log.action_type !== 'LOI_SENT') continue;
    const logDate = parseTimestampOrEasternDate(log.created_at);
    if (!logDate) continue;

    const dealId = String(log.entity_id || '');
    const minuteKey = Math.floor(logDate.getTime() / (2 * 60 * 1000));
    const dedupeKey = `${dealId}:${minuteKey}`;
    if (seenLogKeys.has(dedupeKey)) continue;
    seenLogKeys.add(dedupeKey);

    const alreadyOnDeal = dealRecordedEvents.some(
      ev => ev.dealId === dealId && Math.abs(ev.date.getTime() - logDate.getTime()) <= 5 * 60 * 1000,
    );
    if (alreadyOnDeal) continue;

    events.push({
      dealId,
      date: logDate,
      user: log.user_name || 'Unknown User',
      weight: 1,
      source: 'activity_logs.LOI_SENT',
    });
  }

  return events;
}

export function extractAgentCommunicationEvents(agents, activityLogs = []) {
  const byId = new Map();
  for (const a of Array.isArray(agents) ? agents : []) {
    if (!a || a.id == null || a.pluginArchivedAt != null) continue;
    const key = String(a.id);
    if (!byId.has(key)) byId.set(key, a);
  }

  const textEvents = [];
  const conversationEvents = [];
  const textUserByAgent = new Map();

  for (const log of Array.isArray(activityLogs) ? activityLogs : []) {
    if (!log || log.pluginArchivedAt != null) continue;
    if (log.action_type !== 'UPDATE' || log.entity_type !== 'AGENT') continue;
    const meta = parseJsonSafe(log.metadata, {});
    if (meta?.sentTextToAgent === true && log.entity_id && log.user_name) {
      const key = String(log.entity_id);
      if (!textUserByAgent.has(key)) {
        textUserByAgent.set(key, { user: log.user_name, date: parseTimestampOrEasternDate(log.created_at) });
      }
    }
  }

  for (const agent of byId.values()) {
    const relDates = parseJsonSafe(agent.agentRelationshipDates, {});
    const agentId = String(agent.id);
    const logInfo = textUserByAgent.get(agentId);

    const smsTrackerRaw = parseJsonSafe(agent['Text Message Tracker'] ?? agent.textMessageTracker, []);
    const smsTrackerList = Array.isArray(smsTrackerRaw) ? smsTrackerRaw : [];
    const smsTrackerTimestamps = [];
    let hasLegacySmsInTracker = false;

    for (const entry of smsTrackerList) {
      if (!entry || typeof entry !== 'object') continue;
      if (typeof entry.id === 'string' && entry.id.startsWith('legacy-agent-sent-text')) {
        hasLegacySmsInTracker = true;
      }
      const evDate = parseTimestampOrEasternDate(entry.loggedAt || entry.timestamp || entry.dateTime || entry.loggedAtEst);
      if (!evDate) continue;
      smsTrackerTimestamps.push(evDate.getTime());
      textEvents.push({
        agentId,
        date: evDate,
        user:
          (typeof entry.loggedBy === 'string' && entry.loggedBy.trim()) ||
          agent.acquisitionManager ||
          (logInfo && Math.abs((logInfo.date?.getTime() || 0) - evDate.getTime()) <= 24 * 60 * 60 * 1000
            ? logInfo.user
            : null) ||
          logInfo?.user ||
          'Unknown User',
      });
    }

    if (agent.sentTextToAgent !== false) {
      const textDate = parseTimestampOrEasternDate(relDates?.sentTextToAgent || agent.sentTextToAgentDate);
      if (textDate) {
        const isCoveredByTracker =
          hasLegacySmsInTracker ||
          smsTrackerTimestamps.some(ts => Math.abs(ts - textDate.getTime()) <= 120000);
        if (!isCoveredByTracker) {
          const user =
            agent.acquisitionManager ||
            (logInfo && Math.abs((logInfo.date?.getTime() || 0) - textDate.getTime()) <= 24 * 60 * 60 * 1000
              ? logInfo.user
              : null) ||
            logInfo?.user ||
            'Unknown User';
          textEvents.push({
            agentId,
            date: textDate,
            user,
          });
        }
      }
    }

    const convTrackerRaw = parseJsonSafe(agent['Conversation Tracker'] ?? agent.conversationTracker, []);
    const convTrackerList = Array.isArray(convTrackerRaw) ? convTrackerRaw : [];
    const convTrackerTimestamps = [];
    let hasLegacyConvInTracker = false;

    for (const entry of convTrackerList) {
      if (!entry || typeof entry !== 'object') continue;
      if (typeof entry.id === 'string' && entry.id.startsWith('legacy-agent-spoke')) {
        hasLegacyConvInTracker = true;
      }
      const evDate = parseTimestampOrEasternDate(entry.loggedAt || entry.timestamp || entry.dateTime || entry.loggedAtEst);
      if (!evDate) continue;
      convTrackerTimestamps.push(evDate.getTime());
      conversationEvents.push({
        agentId,
        date: evDate,
        user:
          (typeof entry.loggedBy === 'string' && entry.loggedBy.trim()) ||
          agent.acquisitionManager ||
          'Unknown User',
      });
    }

    if (agent.spokeWithAgent !== false) {
      const spokeDate = parseTimestampOrEasternDate(relDates?.spokeWithAgent || agent.spokeWithAgentDate);
      if (spokeDate) {
        const isCoveredByTracker =
          hasLegacyConvInTracker ||
          convTrackerTimestamps.some(ts => Math.abs(ts - spokeDate.getTime()) <= 120000);
        if (!isCoveredByTracker) {
          conversationEvents.push({
            agentId,
            date: spokeDate,
            user: agent.acquisitionManager || 'Unknown User',
          });
        }
      }
    }
  }

  return { textEvents, conversationEvents };
}

function isFlagTrueValue(val) {
  return (
    val === true ||
    val === 1 ||
    (typeof val === 'string' && ['true', 'yes', '1'].includes(val.trim().toLowerCase()))
  );
}

function normalizePhoneDigits(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) {
    return digits.slice(1);
  }
  return digits;
}

export function extractOwnerCommunicationEvents(offMarketProps, ownerTextLogs = [], allActivityLogs = []) {
  const byId = new Map();
  for (const p of Array.isArray(offMarketProps) ? offMarketProps : []) {
    if (!p || p.id == null || p.pluginArchivedAt != null) continue;
    const key = String(p.id);
    if (!byId.has(key)) byId.set(key, p);
  }

  // Index OWNER_TEXT_SENT logs for user attribution and deduplication against retried logs
  const logByPropAndTry = new Map();
  const dedupedLogs = [];
  const seenLogKeys = new Set();

  for (const log of Array.isArray(ownerTextLogs) ? ownerTextLogs : []) {
    if (!log || log.pluginArchivedAt != null) continue;
    if (log.action_type && log.action_type !== 'OWNER_TEXT_SENT') continue;
    const entityId = String(log.entity_id || '');
    const meta = parseJsonSafe(log.metadata, {});
    const textTry = Number(meta?.textTry);
    const logDate = parseTimestampOrEasternDate(meta?.tmsDateTime || log.created_at);
    if (!logDate) continue;

    const dedupeKey = Number.isInteger(textTry) && textTry >= 1 && textTry <= 3
      ? `${entityId}:try${textTry}`
      : `${entityId}:min${Math.floor(logDate.getTime() / (2 * 60 * 1000))}`;
    if (entityId && seenLogKeys.has(dedupeKey)) continue;
    if (entityId) seenLogKeys.add(dedupeKey);

    dedupedLogs.push({ entityId, textTry, date: logDate, user: log.user_name || 'Unknown User' });
    if (entityId) {
      if (Number.isInteger(textTry) && !logByPropAndTry.has(`${entityId}:${textTry}`)) {
        logByPropAndTry.set(`${entityId}:${textTry}`, log.user_name || 'Unknown User');
      }
      if (!logByPropAndTry.has(`${entityId}:any`)) {
        logByPropAndTry.set(`${entityId}:any`, log.user_name || 'Unknown User');
      }
    }
  }

  // Index OWNER_INTEREST_STATUS & UPDATE logs for Owner Interested / Owner Not Interested decision timestamps
  const ownerInterestLogsByProp = new Map();
  for (const log of Array.isArray(allActivityLogs) ? allActivityLogs : []) {
    if (!log || log.pluginArchivedAt != null) continue;
    const entityType = String(log.entity_type || '').toUpperCase();
    if (entityType !== 'OFF_MARKET_PROPERTY' && entityType !== 'OFFMARKETPROPERTIES') continue;
    const actionType = String(log.action_type || '').toUpperCase();
    const meta = parseJsonSafe(log.metadata, {});
    const entityId = String(log.entity_id || meta?.propertyId || '');
    if (!entityId) continue;

    const descStr = String(log.description || '');
    const isInterestAction =
      actionType === 'OWNER_INTEREST_STATUS' ||
      (actionType === 'UPDATE' &&
        (meta?.ownerInterested !== undefined ||
          meta?.ownerNotInterested !== undefined ||
          meta?.['Owner Interested'] !== undefined ||
          meta?.['Owner Not Interested'] !== undefined ||
          /\bOwner (?:Not )?Interested\b/i.test(descStr)));
    if (!isInterestAction) continue;

    const decidedDate = parseTimestampOrEasternDate(
      meta?.decidedAt ||
        meta?.['Owner Interested Date and Time'] ||
        meta?.['Owner Not Interested Date and Time'] ||
        log.created_at,
    );
    if (!decidedDate) continue;
    const prev = ownerInterestLogsByProp.get(entityId) || {};
    const statusStr = String(meta?.status || '');
    const markedInterested =
      meta?.ownerInterested === true ||
      meta?.['Owner Interested'] === true ||
      statusStr === 'Owner Interested' ||
      (/\bOwner Interested\b/i.test(descStr) && !/\bOwner Not Interested\b/i.test(descStr));
    const markedNotInterested =
      meta?.ownerNotInterested === true ||
      meta?.['Owner Not Interested'] === true ||
      statusStr === 'Owner Not Interested' ||
      /\bOwner Not Interested\b/i.test(descStr);

    if (markedInterested && (!prev.ownerInterestedAt || decidedDate.getTime() > prev.ownerInterestedAt.getTime())) {
      prev.ownerInterestedAt = decidedDate;
    }
    if (markedNotInterested && (!prev.ownerNotInterestedAt || decidedDate.getTime() > prev.ownerNotInterestedAt.getTime())) {
      prev.ownerNotInterestedAt = decidedDate;
    }
    ownerInterestLogsByProp.set(entityId, prev);
  }

  const DEDUPE_WINDOW_MS = 2 * 60 * 1000;
  const textEvents = [];
  const recordedTextTries = new Set();
  const tmsTimesByProp = new Map();
  const allPropTextTimes = new Map();
  const propsWithTextTracker = new Set();

  const recordPropTime = (map, propId, ms) => {
    const arr = map.get(propId) || [];
    arr.push(ms);
    map.set(propId, arr);
  };

  for (const prop of byId.values()) {
    const propId = String(prop.id);
    for (const tryNum of [1, 2, 3]) {
      const sentFlag = prop[`Text Message ${tryNum} Sent`];
      const sentTs = prop[`TMS ${tryNum} Date and Time`];
      if (sentFlag === true) {
        const parsed = parseTimestampOrEasternDate(sentTs);
        if (parsed) {
          const ms = parsed.getTime();
          recordedTextTries.add(`${propId}:${tryNum}`);
          recordPropTime(tmsTimesByProp, propId, ms);
          recordPropTime(allPropTextTimes, propId, ms);
          const user =
            logByPropAndTry.get(`${propId}:${tryNum}`) ||
            logByPropAndTry.get(`${propId}:any`) ||
            'Unknown User';
          textEvents.push({
            propertyId: propId,
            tryNum,
            date: parsed,
            user,
            source: `OffMarketProperties.TMS${tryNum}`,
          });
        }
      }
    }

    const smsTrackerRaw = parseJsonSafe(prop['Text Message Tracker'], prop['Text Message Tracker']);
    const smsTrackerEntries = Array.isArray(smsTrackerRaw)
      ? smsTrackerRaw
      : smsTrackerRaw && typeof smsTrackerRaw === 'object' && Array.isArray(smsTrackerRaw.entries)
        ? smsTrackerRaw.entries
        : [];
    const seenSmsTrackerIds = new Set();
    const tmsTimes = tmsTimesByProp.get(propId) || [];
    for (const entry of smsTrackerEntries) {
      if (!entry || typeof entry !== 'object') continue;
      const entryId = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : null;
      if (entryId) {
        if (seenSmsTrackerIds.has(entryId)) continue;
        seenSmsTrackerIds.add(entryId);
      }

      const legacyTryMatch = entryId ? entryId.match(/^legacy-sms-try-(?:\d+-)?([123])$/) : null;
      if (legacyTryMatch && recordedTextTries.has(`${propId}:${legacyTryMatch[1]}`)) {
        continue;
      }

      const parsed = parseTimestampOrEasternDate(
        entry.loggedAt || entry.timestamp || entry.dateTime || entry.loggedAtEst,
      );
      if (!parsed) continue;
      const ms = parsed.getTime();

      if (tmsTimes.some(t => Math.abs(t - ms) <= DEDUPE_WINDOW_MS)) {
        continue;
      }

      propsWithTextTracker.add(propId);
      recordPropTime(allPropTextTimes, propId, ms);
      textEvents.push({
        propertyId: propId,
        tryNum: legacyTryMatch ? Number(legacyTryMatch[1]) : null,
        date: parsed,
        user: entry.loggedBy || logByPropAndTry.get(`${propId}:any`) || 'Unknown User',
        source: 'OffMarketProperties.TextMessageTracker',
      });
    }
  }

  // Include standalone OWNER_TEXT_SENT logs only if not already represented on OffMarketProperties
  for (const logEv of dedupedLogs) {
    const matchedProp = logEv.entityId ? byId.get(logEv.entityId) : undefined;
    if (matchedProp) {
      if (Number.isInteger(logEv.textTry) && matchedProp[`Text Message ${logEv.textTry} Sent`] !== true) {
        continue;
      }
      if (
        matchedProp['Text Message 1 Sent'] !== true &&
        matchedProp['Text Message 2 Sent'] !== true &&
        matchedProp['Text Message 3 Sent'] !== true &&
        !propsWithTextTracker.has(logEv.entityId)
      ) {
        continue;
      }
      if (Number.isInteger(logEv.textTry) && recordedTextTries.has(`${logEv.entityId}:${logEv.textTry}`)) {
        continue;
      }
      const propTextTimes = allPropTextTimes.get(logEv.entityId) || [];
      if (propTextTimes.some(t => Math.abs(t - logEv.date.getTime()) <= DEDUPE_WINDOW_MS)) {
        continue;
      }
      if (!Number.isInteger(logEv.textTry) && propsWithTextTracker.has(logEv.entityId)) {
        continue;
      }
      // Only attribute once per property if no try number & timestamps already recorded on property
      if (!Number.isInteger(logEv.textTry) && [1, 2, 3].some(n => recordedTextTries.has(`${logEv.entityId}:${n}`))) {
        continue;
      }
    }

    textEvents.push({
      propertyId: logEv.entityId || 'unknown',
      tryNum: Number.isInteger(logEv.textTry) ? logEv.textTry : null,
      date: logEv.date,
      user: logEv.user,
      source: 'activity_logs.OWNER_TEXT_SENT',
    });
  }

  const phoneCallEvents = [];
  const recordedCallTries = new Set();
  const callTimesByProp = new Map();
  const callTrackerDetailsByProp = new Map();

  for (const prop of byId.values()) {
    const propId = String(prop.id);
    for (const tryNum of [1, 2, 3]) {
      if (prop[`Called Owner Try ${tryNum}`] === true) {
        const parsed = parseTimestampOrEasternDate(prop[`Called Try ${tryNum} Date and Time`]);
        if (parsed) {
          recordedCallTries.add(`${propId}:${tryNum}`);
          recordPropTime(callTimesByProp, propId, parsed.getTime());
          phoneCallEvents.push({
            propertyId: propId,
            tryNum,
            date: parsed,
            source: `OffMarketProperties.CalledTry${tryNum}`,
          });
        }
      }
    }

    const callTrackerRaw = parseJsonSafe(prop['Phone Call Tracker'], prop['Phone Call Tracker']);
    const callTrackerEntries = Array.isArray(callTrackerRaw)
      ? callTrackerRaw
      : callTrackerRaw && typeof callTrackerRaw === 'object' && Array.isArray(callTrackerRaw.entries)
        ? callTrackerRaw.entries
        : [];
    const seenCallTrackerIds = new Set();
    const callTimes = callTimesByProp.get(propId) || [];
    const trackerDetails = [];

    for (const entry of callTrackerEntries) {
      if (!entry || typeof entry !== 'object') continue;
      const entryId = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : null;
      if (entryId) {
        if (seenCallTrackerIds.has(entryId)) continue;
        seenCallTrackerIds.add(entryId);
      }

      const legacyCallMatch = entryId ? entryId.match(/^legacy-call-try-(?:\d+-)?([123])$/) : null;
      if (legacyCallMatch && recordedCallTries.has(`${propId}:${legacyCallMatch[1]}`)) {
        continue;
      }

      const parsed = parseTimestampOrEasternDate(
        entry.loggedAt || entry.timestamp || entry.dateTime || entry.loggedAtEst,
      );
      if (!parsed) continue;
      const ms = parsed.getTime();

      if (callTimes.some(t => Math.abs(t - ms) <= DEDUPE_WINDOW_MS)) {
        continue;
      }

      trackerDetails.push({
        ms,
        phoneDigits: normalizePhoneDigits(entry.ownerPhoneNumber || entry.phoneNumber),
        message: String(entry.message || ''),
      });
      phoneCallEvents.push({
        propertyId: propId,
        tryNum: legacyCallMatch ? Number(legacyCallMatch[1]) : null,
        date: parsed,
        source: 'OffMarketProperties.PhoneCallTracker',
      });
    }
    callTrackerDetailsByProp.set(propId, trackerDetails);
  }

  const liveConversationEvents = [];
  const phoneStatusEvents = [];
  const ownerInterestedEvents = [];
  const ownerNotInterestedEvents = [];
  const dncEvents = [];
  let dncPropertiesCount = 0;
  let doesNotWorkCount = 0;
  let wrongNumberCount = 0;
  let ownerInterestedCount = 0;
  let ownerNotInterestedCount = 0;
  let phoneNumberStatusCallsAdded = 0;
  const uniqueFlaggedProps = new Set();

  for (const prop of byId.values()) {
    const propId = String(prop.id);
    const isOwnerInt = isFlagTrueValue(prop['Owner Interested']);
    const isOwnerNotInt = isFlagTrueValue(prop['Owner Not Interested']) && !isOwnerInt;
    const logInterestDates = ownerInterestLogsByProp.get(propId) || null;
    const resolveFallbackActivityOrCreated = () =>
      getLatestOffMarketActivityTimestamp(prop) ||
      parseTimestampOrEasternDate(prop.created_at || prop.createdAt);

    if (isOwnerInt) {
      ownerInterestedCount += 1;
      const oiDate =
        parseTimestampOrEasternDate(
          prop['Owner Interested Date and Time'] ||
            prop['Owner Interested At'] ||
            prop.ownerInterestedAt ||
            logInterestDates?.ownerInterestedAt,
        ) || resolveFallbackActivityOrCreated();
      ownerInterestedEvents.push({
        propertyId: propId,
        date: oiDate,
      });
    }

    if (isOwnerNotInt) {
      ownerNotInterestedCount += 1;
      const oniDate =
        parseTimestampOrEasternDate(
          prop['Owner Not Interested Date and Time'] ||
            prop['Owner Not Interested At'] ||
            prop.ownerNotInterestedAt ||
            logInterestDates?.ownerNotInterestedAt,
        ) || resolveFallbackActivityOrCreated();
      ownerNotInterestedEvents.push({
        propertyId: propId,
        date: oniDate,
      });
    }

    if (isFlagTrueValue(prop['DNC Status'])) {
      dncPropertiesCount += 1;
      const dncDate =
        parseTimestampOrEasternDate(
          prop['DNC Date and Time'] || prop['DNC Date & Time'] || prop.dncDateTime,
        ) || resolveFallbackActivityOrCreated();
      dncEvents.push({
        propertyId: propId,
        date: dncDate,
      });
    }

    const convTrackerRaw = parseJsonSafe(prop['Conversation Tracker'], prop['Conversation Tracker']);
    const convEntries = Array.isArray(convTrackerRaw)
      ? convTrackerRaw
      : convTrackerRaw && typeof convTrackerRaw === 'object' && Array.isArray(convTrackerRaw.entries)
        ? convTrackerRaw.entries
        : [];
    const seenConvIds = new Set();
    for (const entry of convEntries) {
      if (!entry || typeof entry !== 'object') continue;
      const entryId = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : null;
      if (entryId) {
        if (seenConvIds.has(entryId)) continue;
        seenConvIds.add(entryId);
      }
      const parsed = parseTimestampOrEasternDate(
        entry.loggedAt || entry.timestamp || entry.dateTime || entry.loggedAtEst,
      );
      if (!parsed) continue;
      liveConversationEvents.push({
        propertyId: propId,
        date: parsed,
        user: entry.loggedBy || 'Unknown User',
        ownerName: entry.ownerName || null,
        ownerPhoneNumber: entry.ownerPhoneNumber || null,
        source: 'OffMarketProperties.ConversationTracker',
      });
    }

    const phoneStatusRaw = parseJsonSafe(prop['Phone Number Status'], prop['Phone Number Status']);
    const statusItems = Array.isArray(phoneStatusRaw)
      ? phoneStatusRaw
      : phoneStatusRaw && typeof phoneStatusRaw === 'object'
        ? Object.values(phoneStatusRaw)
        : [];
    const callTrackerDetails = callTrackerDetailsByProp.get(propId) || [];
    let propHasFlagged = false;
    for (const item of statusItems) {
      const statusVal = typeof item === 'string' ? item : item && typeof item === 'object' ? item.status : null;
      if (statusVal !== 'Phone Number Does Not Work' && statusVal !== 'Wrong Phone Number') continue;

      if (statusVal === 'Phone Number Does Not Work') {
        doesNotWorkCount += 1;
        propHasFlagged = true;
      } else {
        wrongNumberCount += 1;
        propHasFlagged = true;
      }

      const rawUpdatedAt =
        item && typeof item === 'object'
          ? item.updatedAt || item.loggedAt || item.timestamp || item.dateTime
          : null;
      const updatedDate = parseTimestampOrEasternDate(rawUpdatedAt);
      const itemPhone = item && typeof item === 'object' ? item.phoneNumber : null;
      const itemDigits = normalizePhoneDigits(itemPhone);

      phoneStatusEvents.push({
        propertyId: propId,
        status: statusVal,
        phoneNumber: itemPhone || null,
        date: updatedDate,
      });

      // Every Phone Number Status move counts as a Phone Call Attempt when not already represented in Phone Call Tracker
      if (updatedDate) {
        const updatedMs = updatedDate.getTime();
        const coveredByCallTracker = callTrackerDetails.some(c => {
          const closeInTime = Math.abs(c.ms - updatedMs) <= DEDUPE_WINDOW_MS;
          if (!closeInTime) return false;
          if (itemDigits && c.phoneDigits) {
            return itemDigits === c.phoneDigits;
          }
          if (c.message.includes(statusVal)) return true;
          return !c.phoneDigits && !itemDigits && Math.abs(c.ms - updatedMs) <= 5000;
        });
        if (!coveredByCallTracker) {
          phoneNumberStatusCallsAdded += 1;
          phoneCallEvents.push({
            propertyId: propId,
            tryNum: null,
            date: updatedDate,
            source: 'OffMarketProperties.PhoneNumberStatus',
          });
        }
      }
    }
    if (propHasFlagged) uniqueFlaggedProps.add(propId);
  }

  return {
    textEvents,
    phoneCallEvents,
    conversationEvents: phoneCallEvents,
    liveConversationEvents,
    phoneStatusEvents,
    ownerInterestedEvents,
    ownerNotInterestedEvents,
    dncEvents,
    phoneNumberStatusCallsAdded,
    phoneStatusSummary: {
      totalFlaggedNumbers: doesNotWorkCount + wrongNumberCount,
      doesNotWorkCount,
      wrongNumberCount,
      uniquePropertiesWithFlaggedNumbers: uniqueFlaggedProps.size,
      dncPropertiesCount,
      ownerInterestedCount,
      ownerNotInterestedCount,
    },
  };
}

export function buildMetricDefinitions() {
  return {
    reportingTimezone: REPORTING_TIMEZONE,
    boundarySemantics: 'Half-open intervals [start, end) in America/New_York with automatic EST/EDT DST handling. Missing timestamps are never substituted with the current time.',
    dealsAddedCount: 'Deduplicated non-archived deals (Deals + JVDeals) whose authoritative original creation timestamp falls within [start, end). Editing a deal or moving between pipelines/queues does not re-create or alter createdAt.',
    kpis: {
      totalDeals: 'Current active pipeline deals (POTENTIAL_STATUSES + UNDER_CONTRACT_STATUSES). 7-day trend compares active deals created in [now-7d, now) vs [now-14d, now-7d).',
      underContract: 'Current deals in UNDER_CONTRACT_STATUSES. 7-day trend compares Under Contract transition events in [now-7d, now) vs [now-14d, now-7d).',
      closedDeals: 'Current deals in CLOSED_STATUSES. 7-day trend compares closing transition events in [now-7d, now) vs [now-14d, now-7d).',
      potentialRevenue: 'Sum of desiredWholesaleProfit for current active deals. 7-day trend compares profit of active deals created in [now-7d, now) vs [now-14d, now-7d).',
    },
    chartData: '14 consecutive Eastern Time calendar days ending on today ET. Potential uses creation event date; UnderContract uses under-contract transition date; Closed uses closing transition date; Declined uses declined/removed/canceled transition date.',
    listingsRemovedCount: 'Deals in "Listing Removed - Now Off Market" whose stage transition timestamp falls within [start, end).',
    offersDeclinedCount: 'Deals in "Offer Declined" or "Offer Declined and Sold" whose stage transition timestamp falls within [start, end).',
    dealCanceledCount: 'Deals in "Deal Canceled" (or legacy "Canceled") whose stage transition timestamp falls within [start, end).',
    totalLoisSent: 'Deduplicated LOI transmission events within [start, end) resolved from offerDecisionTracking ("Made Written Offer On Property"), loiSentDate, and standalone LOI_SENT logs (weighted by loiSentAgents when applicable).',
    totalAgentTextsSent: 'Unique agents with sentTextToAgent active and text timestamp within [start, end).',
    agentConversationsCount: 'Unique agents with spokeWithAgent active and conversation timestamp within [start, end).',
    totalOwnerTextsSent: 'Individual verified off-market owner SMS sends (Text Message Tracker + deduplicated legacy Tries 1-3 + unlinked OWNER_TEXT_SENT logs) within [start, end), with unique property count reported separately in metricBreakdowns.',
    ownerConversationsCount: 'Individual live owner conversations logged in OffMarketProperties["Conversation Tracker"] within [start, end), with unique property count reported separately in metricBreakdowns.',
    offMarketPhoneCalls: 'Individual verified off-market owner phone call attempts (Phone Call Tracker + deduplicated legacy Called Owner Try 1-3 + deduplicated Phone Number Status moves) within [start, end).',
    offMarketOutreach: 'Unified off-market outreach breakdown over [start, end) covering Text Messages Sent, Phone Calls Made (Phone Call Tracker + Phone Number Status attempts), Live Conversations (Conversation Tracker), Wrong Phone Numbers, Phone Number Does Not Work, Owner Not Interested, Owner Interested, and DNC count.',
    offMarketPhoneStatus: 'Current counts of Phone Number Does Not Work, Wrong Phone Number, Owner Interested, Owner Not Interested, and DNC Status properties across active OffMarketProperties.',
    upcomingTasks: 'Open tasks and agent/buyer follow-ups scheduled on or after today midnight Eastern Time.',
  };
}

export function computeAcquisitionDashboardMetrics({
  deals = [],
  agents = [],
  buyers = [],
  offMarketProps = [],
  activityLogs = [],
  loiLogs = [],
  ownerTextLogs = [],
  pluginTasks = [],
  users = [],
  now: nowInput = new Date(),
  timeframes = {},
  includeChart = true,
  recentDealsLimit = 10,
  upcomingTasksLimit = 20,
} = {}) {
  const now = nowInput instanceof Date ? new Date(nowInput.getTime()) : new Date(nowInput);
  const defaultTf = timeframes.default || 'week';
  const dealsAddedTf = timeframes.dealsAdded || defaultTf;
  const listingsRemovedTf = timeframes.listingsRemoved || dealsAddedTf;
  const offersDeclinedTf = timeframes.offersDeclined || dealsAddedTf;
  const dealCanceledTf = timeframes.dealCanceled || dealsAddedTf;
  const totalLoisTf = timeframes.lois || defaultTf;
  const userLoisTf = timeframes.userLois || totalLoisTf;
  const totalAgentTextsTf = timeframes.agentTexts || defaultTf;
  const userAgentTextsTf = timeframes.userAgentTexts || totalAgentTextsTf;
  const agentConvosTf = timeframes.agentConvos || totalAgentTextsTf;
  const totalOwnerTextsTf = timeframes.ownerTexts || defaultTf;
  const userOwnerTextsTf = timeframes.userOwnerTexts || totalOwnerTextsTf;
  const ownerConvosTf = timeframes.ownerConvos || totalOwnerTextsTf;
  const offMarketOutreachTf = timeframes.offMarketOutreach || defaultTf;

  const dedupedDeals = deduplicateDeals(deals);

  // Merge all activity logs available for creation lookup, LOI logs, and owner text logs
  const mergedLogsById = new Map();
  for (const log of [...(activityLogs || []), ...(loiLogs || []), ...(ownerTextLogs || [])]) {
    if (!log || log.pluginArchivedAt != null) continue;
    const key = log.id ? String(log.id) : `${log.action_type}:${log.entity_type}:${log.entity_id}:${log.created_at}`;
    if (!mergedLogsById.has(key)) mergedLogsById.set(key, log);
  }
  const allLogs = Array.from(mergedLogsById.values());

  const createLogMap = new Map();
  for (const log of allLogs) {
    const isDealCreate =
      log.entity_type === 'DEAL' &&
      (log.action_type === 'CREATE' || log.action_type === 'DEAL_CREATED');
    if (!isDealCreate || !log.entity_id) continue;
    const parsed = parseTimestampOrEasternDate(log.created_at);
    if (!parsed) continue;
    const key = String(log.entity_id);
    const existing = createLogMap.get(key);
    if (!existing || parsed.getTime() < existing.getTime()) {
      createLogMap.set(key, parsed);
    }
  }

  // Data-quality accounting + timestamp resolution
  let missingCreatedAtCount = 0;
  let recoveredCreatedAtCount = 0;
  const unrecoverableDealIds = [];
  const missingStageTimestampDeals = [];

  const creationEventByDealId = new Map();
  const ucEventByDealId = new Map();
  const closedEventByDealId = new Map();
  const declinedChartEventByDealId = new Map();
  const listingsRemovedEventByDealId = new Map();
  const offersDeclinedEventByDealId = new Map();
  const dealCanceledEventByDealId = new Map();

  for (const d of dedupedDeals) {
    const idStr = String(d.id);
    const creationEv = resolveDealCreationEvent(d, createLogMap);
    creationEventByDealId.set(idStr, creationEv);
    if (creationEv.missing) {
      missingCreatedAtCount += 1;
      unrecoverableDealIds.push(idStr);
    } else if (creationEv.recovered) {
      recoveredCreatedAtCount += 1;
    }

    if (UNDER_CONTRACT_SET.has(d.offerDecision)) {
      const ev = resolveDealStageEvent(d, UNDER_CONTRACT_SET, ['underContractDate']);
      ucEventByDealId.set(idStr, ev);
      if (ev.missing) missingStageTimestampDeals.push({ dealId: idStr, stage: d.offerDecision });
    }
    if (CLOSED_SET.has(d.offerDecision)) {
      const ev = resolveDealStageEvent(d, CLOSED_SET, ['closedDate']);
      closedEventByDealId.set(idStr, ev);
      if (ev.missing) missingStageTimestampDeals.push({ dealId: idStr, stage: d.offerDecision });
    }
    if (DECLINED_OR_CANCELED_CHART_SET.has(d.offerDecision)) {
      const ev = resolveDealStageEvent(d, DECLINED_OR_CANCELED_CHART_SET, ['declinedDate']);
      declinedChartEventByDealId.set(idStr, ev);
      if (ev.missing) missingStageTimestampDeals.push({ dealId: idStr, stage: d.offerDecision });
    }
    if (LISTINGS_REMOVED_SET.has(d.offerDecision)) {
      listingsRemovedEventByDealId.set(idStr, resolveDealStageEvent(d, LISTINGS_REMOVED_SET, ['declinedDate']));
    }
    if (OFFERS_DECLINED_SET.has(d.offerDecision)) {
      offersDeclinedEventByDealId.set(idStr, resolveDealStageEvent(d, OFFERS_DECLINED_SET, ['declinedDate']));
    }
    if (DEAL_CANCELED_SET.has(d.offerDecision)) {
      dealCanceledEventByDealId.set(idStr, resolveDealStageEvent(d, DEAL_CANCELED_SET, ['declinedDate']));
    }
  }

  // 1. KPIs + 7-day rolling trends
  const { current: curr7, previous: prev7 } = getEasternRolling7DayRanges(now);
  const activeDeals = dedupedDeals.filter(d => ACTIVE_SET.has(d.offerDecision));
  const totalDeals = activeDeals.length;
  const underContract = dedupedDeals.filter(d => UNDER_CONTRACT_SET.has(d.offerDecision)).length;
  const closedDeals = dedupedDeals.filter(d => CLOSED_SET.has(d.offerDecision)).length;
  const potentialRevenue = activeDeals.reduce((sum, d) => sum + (Number(d.desiredWholesaleProfit) || 0), 0);

  const countActiveCreatedIn = (start, end) =>
    activeDeals.filter(d => isWithinHalfOpenRange(creationEventByDealId.get(String(d.id))?.date, start, end)).length;
  const sumActiveRevenueIn = (start, end) =>
    activeDeals
      .filter(d => isWithinHalfOpenRange(creationEventByDealId.get(String(d.id))?.date, start, end))
      .reduce((sum, d) => sum + (Number(d.desiredWholesaleProfit) || 0), 0);
  const countStageIn = (evMap, start, end) => {
    let n = 0;
    for (const ev of evMap.values()) {
      if (isWithinHalfOpenRange(ev.date, start, end)) n += 1;
    }
    return n;
  };

  const totalTrend = countActiveCreatedIn(curr7.start, curr7.end) - countActiveCreatedIn(prev7.start, prev7.end);
  const ucTrend = countStageIn(ucEventByDealId, curr7.start, curr7.end) - countStageIn(ucEventByDealId, prev7.start, prev7.end);
  const closedTrend = countStageIn(closedEventByDealId, curr7.start, curr7.end) - countStageIn(closedEventByDealId, prev7.start, prev7.end);
  const revenueTrend = sumActiveRevenueIn(curr7.start, curr7.end) - sumActiveRevenueIn(prev7.start, prev7.end);

  const kpis = {
    totalDeals,
    totalTrend,
    underContract,
    ucTrend,
    closedDeals,
    closedTrend,
    potentialRevenue,
    revenueTrend,
  };

  // 2. Timeframe Metrics
  const dealsAddedRange = getEasternTimeframeRange(dealsAddedTf, now);
  const listingsRemovedRange = getEasternTimeframeRange(listingsRemovedTf, now);
  const offersDeclinedRange = getEasternTimeframeRange(offersDeclinedTf, now);
  const dealCanceledRange = getEasternTimeframeRange(dealCanceledTf, now);
  const totalLoisRange = getEasternTimeframeRange(totalLoisTf, now);
  const userLoisRange = getEasternTimeframeRange(userLoisTf, now);
  const totalAgentTextsRange = getEasternTimeframeRange(totalAgentTextsTf, now);
  const userAgentTextsRange = getEasternTimeframeRange(userAgentTextsTf, now);
  const agentConvosRange = getEasternTimeframeRange(agentConvosTf, now);
  const totalOwnerTextsRange = getEasternTimeframeRange(totalOwnerTextsTf, now);
  const userOwnerTextsRange = getEasternTimeframeRange(userOwnerTextsTf, now);
  const ownerConvosRange = getEasternTimeframeRange(ownerConvosTf, now);
  const offMarketOutreachRange = getEasternTimeframeRange(offMarketOutreachTf, now);

  const dealsAddedCount = dedupedDeals.filter(d =>
    isWithinHalfOpenRange(creationEventByDealId.get(String(d.id))?.date, dealsAddedRange.start, dealsAddedRange.end),
  ).length;

  const listingsRemovedCount = countStageIn(
    listingsRemovedEventByDealId,
    listingsRemovedRange.start,
    listingsRemovedRange.end,
  );
  const offersDeclinedCount = countStageIn(
    offersDeclinedEventByDealId,
    offersDeclinedRange.start,
    offersDeclinedRange.end,
  );
  const dealCanceledCount = countStageIn(
    dealCanceledEventByDealId,
    dealCanceledRange.start,
    dealCanceledRange.end,
  );

  // LOIs
  const effectiveLoiLogs = (loiLogs && loiLogs.length > 0)
    ? loiLogs
    : allLogs.filter(l => l.action_type === 'LOI_SENT');
  const loiEvents = extractDealLoiEvents(dedupedDeals, effectiveLoiLogs);
  const loiSentByUser = Object.fromEntries((users || []).map(u => [u.name, 0]));
  let totalLoisSent = 0;
  const uniqueLoiDeals = new Set();

  for (const ev of loiEvents) {
    if (isWithinHalfOpenRange(ev.date, totalLoisRange.start, totalLoisRange.end)) {
      totalLoisSent += ev.weight;
      if (ev.dealId) uniqueLoiDeals.add(ev.dealId);
    }
    if (isWithinHalfOpenRange(ev.date, userLoisRange.start, userLoisRange.end)) {
      loiSentByUser[ev.user] = (loiSentByUser[ev.user] || 0) + ev.weight;
    }
  }

  // Agent comms
  const { textEvents: agentTextEvents, conversationEvents: agentConvoEvents } =
    extractAgentCommunicationEvents(agents, allLogs);
  const agentTextsSentByUser = Object.fromEntries((users || []).map(u => [u.name, 0]));
  let totalAgentTextsSent = 0;
  for (const ev of agentTextEvents) {
    if (isWithinHalfOpenRange(ev.date, totalAgentTextsRange.start, totalAgentTextsRange.end)) {
      totalAgentTextsSent += 1;
    }
    if (isWithinHalfOpenRange(ev.date, userAgentTextsRange.start, userAgentTextsRange.end)) {
      agentTextsSentByUser[ev.user] = (agentTextsSentByUser[ev.user] || 0) + 1;
    }
  }
  const agentConversationsCount = agentConvoEvents.filter(ev =>
    isWithinHalfOpenRange(ev.date, agentConvosRange.start, agentConvosRange.end),
  ).length;

  // Owner comms
  const effectiveOwnerTextLogs = (ownerTextLogs && ownerTextLogs.length > 0)
    ? ownerTextLogs
    : allLogs.filter(l => l.action_type === 'OWNER_TEXT_SENT');
  const {
    textEvents: ownerTextEvents,
    phoneCallEvents: ownerPhoneCallEvents,
    liveConversationEvents: ownerLiveConvoEvents,
    phoneStatusEvents,
    ownerInterestedEvents,
    ownerNotInterestedEvents,
    dncEvents,
    phoneStatusSummary,
  } = extractOwnerCommunicationEvents(offMarketProps, effectiveOwnerTextLogs, allLogs);
  const ownerTextsSentByUser = Object.fromEntries((users || []).map(u => [u.name, 0]));
  let totalOwnerTextsSent = 0;
  const uniqueOwnerTextProps = new Set();

  for (const ev of ownerTextEvents) {
    if (isWithinHalfOpenRange(ev.date, totalOwnerTextsRange.start, totalOwnerTextsRange.end)) {
      totalOwnerTextsSent += 1;
      if (ev.propertyId) uniqueOwnerTextProps.add(ev.propertyId);
    }
    if (isWithinHalfOpenRange(ev.date, userOwnerTextsRange.start, userOwnerTextsRange.end)) {
      ownerTextsSentByUser[ev.user] = (ownerTextsSentByUser[ev.user] || 0) + 1;
    }
  }

  // Phone Call Tracker (+ Phone Number Status attempts) metrics for tracking summary
  let phoneCallsInOwnerConvosRange = 0;
  const uniqueOwnerCallProps = new Set();
  for (const ev of ownerPhoneCallEvents) {
    if (isWithinHalfOpenRange(ev.date, ownerConvosRange.start, ownerConvosRange.end)) {
      phoneCallsInOwnerConvosRange += 1;
      if (ev.propertyId) uniqueOwnerCallProps.add(ev.propertyId);
    }
  }

  // "Owner Conversations" widget is linked directly to Conversation Tracker (live conversations)
  let ownerConversationsCount = 0;
  const uniqueOwnerLiveConvoProps = new Set();
  for (const ev of ownerLiveConvoEvents) {
    if (isWithinHalfOpenRange(ev.date, ownerConvosRange.start, ownerConvosRange.end)) {
      ownerConversationsCount += 1;
      if (ev.propertyId) uniqueOwnerLiveConvoProps.add(ev.propertyId);
    }
  }

  // "Off-Market Owner Outreach" widget metrics (scoped to offMarketOutreachRange)
  let outreachTextsSent = 0;
  const uniqueOutreachTextProps = new Set();
  for (const ev of ownerTextEvents) {
    if (isWithinHalfOpenRange(ev.date, offMarketOutreachRange.start, offMarketOutreachRange.end)) {
      outreachTextsSent += 1;
      if (ev.propertyId) uniqueOutreachTextProps.add(ev.propertyId);
    }
  }

  let outreachPhoneCallsMade = 0;
  const uniqueOutreachCallProps = new Set();
  for (const ev of ownerPhoneCallEvents) {
    if (isWithinHalfOpenRange(ev.date, offMarketOutreachRange.start, offMarketOutreachRange.end)) {
      outreachPhoneCallsMade += 1;
      if (ev.propertyId) uniqueOutreachCallProps.add(ev.propertyId);
    }
  }

  let outreachLiveConversations = 0;
  const uniqueOutreachConvoProps = new Set();
  for (const ev of ownerLiveConvoEvents) {
    if (isWithinHalfOpenRange(ev.date, offMarketOutreachRange.start, offMarketOutreachRange.end)) {
      outreachLiveConversations += 1;
      if (ev.propertyId) uniqueOutreachConvoProps.add(ev.propertyId);
    }
  }

  let outreachWrongPhoneNumbers = 0;
  let outreachPhoneDoesNotWork = 0;
  for (const ev of phoneStatusEvents) {
    if (!isWithinHalfOpenRange(ev.date, offMarketOutreachRange.start, offMarketOutreachRange.end)) continue;
    if (ev.status === 'Wrong Phone Number') {
      outreachWrongPhoneNumbers += 1;
    } else if (ev.status === 'Phone Number Does Not Work') {
      outreachPhoneDoesNotWork += 1;
    }
  }

  let outreachOwnerInterested = 0;
  for (const ev of ownerInterestedEvents) {
    if (isWithinHalfOpenRange(ev.date, offMarketOutreachRange.start, offMarketOutreachRange.end)) {
      outreachOwnerInterested += 1;
    }
  }

  let outreachOwnerNotInterested = 0;
  for (const ev of ownerNotInterestedEvents) {
    if (isWithinHalfOpenRange(ev.date, offMarketOutreachRange.start, offMarketOutreachRange.end)) {
      outreachOwnerNotInterested += 1;
    }
  }

  let outreachDncCount = 0;
  for (const ev of dncEvents) {
    if (isWithinHalfOpenRange(ev.date, offMarketOutreachRange.start, offMarketOutreachRange.end)) {
      outreachDncCount += 1;
    }
  }

  const offMarketOutreach = {
    timeframe: offMarketOutreachTf,
    textMessagesSent: outreachTextsSent,
    phoneCallsMade: outreachPhoneCallsMade,
    liveConversations: outreachLiveConversations,
    wrongPhoneNumbers: outreachWrongPhoneNumbers,
    phoneNumberDoesNotWork: outreachPhoneDoesNotWork,
    ownerNotInterested: outreachOwnerNotInterested,
    ownerInterested: outreachOwnerInterested,
    dncCount: outreachDncCount,
    uniquePropertiesTexted: uniqueOutreachTextProps.size,
    uniquePropertiesCalled: uniqueOutreachCallProps.size,
    uniquePropertiesConversed: uniqueOutreachConvoProps.size,
    totals: {
      wrongPhoneNumbers: phoneStatusSummary.wrongNumberCount,
      phoneNumberDoesNotWork: phoneStatusSummary.doesNotWorkCount,
      ownerNotInterested: phoneStatusSummary.ownerNotInterestedCount,
      ownerInterested: phoneStatusSummary.ownerInterestedCount,
      dncCount: phoneStatusSummary.dncPropertiesCount,
    },
  };

  const offMarketTrackingSummary = {
    textMessages: {
      eventCount: totalOwnerTextsSent,
      uniquePropertiesCount: uniqueOwnerTextProps.size,
      byUser: ownerTextsSentByUser,
    },
    phoneCalls: {
      eventCount: phoneCallsInOwnerConvosRange,
      uniquePropertiesCount: uniqueOwnerCallProps.size,
      totalAllTimeCount: ownerPhoneCallEvents.length,
    },
    liveConversations: {
      eventCount: ownerConversationsCount,
      uniquePropertiesCount: uniqueOwnerLiveConvoProps.size,
      totalAllTimeCount: ownerLiveConvoEvents.length,
    },
    phoneNumberStatus: phoneStatusSummary,
    outreach: offMarketOutreach,
  };

  const timeframeMetrics = {
    timeframe: defaultTf,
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
  };

  // 3. 14-Day Chart Series (Eastern Time calendar days, stage-accurate event timestamps)
  const chartData = [];
  if (includeChart) {
    const buckets = getEasternLastNDaysBuckets(14, now);
    for (const bucket of buckets) {
      let Potential = 0;
      let UnderContract = 0;
      let Closed = 0;
      let Declined = 0;

      for (const d of dedupedDeals) {
        const idStr = String(d.id);
        if (POTENTIAL_SET.has(d.offerDecision)) {
          const cDate = creationEventByDealId.get(idStr)?.date;
          if (isWithinHalfOpenRange(cDate, bucket.start, bucket.end)) Potential += 1;
        }
        if (UNDER_CONTRACT_SET.has(d.offerDecision)) {
          const ucDate = ucEventByDealId.get(idStr)?.date;
          if (isWithinHalfOpenRange(ucDate, bucket.start, bucket.end)) UnderContract += 1;
        }
        if (CLOSED_SET.has(d.offerDecision)) {
          const clDate = closedEventByDealId.get(idStr)?.date;
          if (isWithinHalfOpenRange(clDate, bucket.start, bucket.end)) Closed += 1;
        }
        if (DECLINED_OR_CANCELED_CHART_SET.has(d.offerDecision)) {
          const decDate = declinedChartEventByDealId.get(idStr)?.date;
          if (isWithinHalfOpenRange(decDate, bucket.start, bucket.end)) Declined += 1;
        }
      }

      chartData.push({
        name: bucket.label,
        date: bucket.dateKey,
        Potential,
        UnderContract,
        Closed,
        Declined,
      });
    }
  }

  // 4. Recent Deals (sorted newest creation event first; missing timestamps sort last)
  const sortedRecentDeals = [...dedupedDeals]
    .filter(d => !d.pipelineType || ['mls', 'off-market', 'dfd', 'azre-queue'].includes(d.pipelineType))
    .sort((a, b) => {
      const ta = creationEventByDealId.get(String(a.id))?.date?.getTime() || 0;
      const tb = creationEventByDealId.get(String(b.id))?.date?.getTime() || 0;
      return tb - ta;
    });
  const recentDeals = sortedRecentDeals.slice(0, recentDealsLimit);

  // 5. Upcoming Tasks (scheduled >= midnight ET today)
  const nowEtParts = getEasternDateParts(now);
  const todayMidnightEt = easternWallClockToUtcDate(nowEtParts.year, nowEtParts.month, nowEtParts.day, 0, 0, 0, 0);
  const upcomingTasks = [];

  for (const agent of Array.isArray(agents) ? agents : []) {
    if (!agent || agent.pluginArchivedAt != null || !agent.nextFollowUpDate) continue;
    const d = parseTimestampOrEasternDate(agent.nextFollowUpDate);
    if (d && d.getTime() >= todayMidnightEt.getTime()) {
      upcomingTasks.push({
        id: agent.id,
        title: `Follow up with ${agent.name}`,
        date: d,
        dateIso: d.toISOString(),
        timeDisplay: formatEasternMonthDay(d),
        type: 'agent',
      });
    }
  }

  for (const buyer of Array.isArray(buyers) ? buyers : []) {
    if (!buyer || buyer.pluginArchivedAt != null || !buyer.nextFollowUpDate) continue;
    const d = parseTimestampOrEasternDate(buyer.nextFollowUpDate);
    if (d && d.getTime() >= todayMidnightEt.getTime()) {
      upcomingTasks.push({
        id: buyer.id,
        title: `Follow up with buyer ${buyer.name}`,
        date: d,
        dateIso: d.toISOString(),
        timeDisplay: formatEasternMonthDay(d),
        type: 'buyer',
      });
    }
  }

  for (const rawTask of Array.isArray(pluginTasks) ? pluginTasks : []) {
    if (!rawTask || rawTask.pluginArchivedAt != null || !rawTask.dueDate) continue;
    const task = projectPluginTaskRow(rawTask);
    if (task.status !== 'Open') continue;
    const d = parseTimestampOrEasternDate(task.dueDate);
    if (d && d.getTime() >= todayMidnightEt.getTime()) {
      upcomingTasks.push({
        id: task.id,
        title: task.title,
        date: d,
        dateIso: d.toISOString(),
        timeDisplay: formatEasternMonthDay(d),
        type: 'task',
        entityType: task.entityType,
        entityId: task.entityId,
        priority: task.priority || 'Normal',
        status: task.status,
        acknowledgementStage: task.acknowledgementStage,
        executionStage: task.executionStage ?? null,
        reviewStage: task.reviewStage ?? null,
        resolutionStage: task.resolutionStage ?? null,
      });
    }
  }

  upcomingTasks.sort((a, b) => a.date.getTime() - b.date.getTime());
  const slicedUpcomingTasks = upcomingTasks.slice(0, upcomingTasksLimit);

  const warnings = [];
  if (unrecoverableDealIds.length > 0) {
    warnings.push(
      `${unrecoverableDealIds.length} deal record(s) have missing/unrecoverable creation timestamps and were excluded from date-filtered creation metrics rather than assigned today's date.`,
    );
  }
  if (missingStageTimestampDeals.length > 0) {
    warnings.push(
      `${missingStageTimestampDeals.length} deal record(s) lack explicit stage-transition timestamps and were excluded from transition-period counts.`,
    );
  }

  const reportingMetadata = {
    timezone: REPORTING_TIMEZONE,
    calculatedAt: now.toISOString(),
    effectiveRanges: {
      dealsAdded: { start: dealsAddedRange.startIso, end: dealsAddedRange.endIso, timeframe: dealsAddedTf, startInclusive: true, endExclusive: true },
      listingsRemoved: { start: listingsRemovedRange.startIso, end: listingsRemovedRange.endIso, timeframe: listingsRemovedTf, startInclusive: true, endExclusive: true },
      offersDeclined: { start: offersDeclinedRange.startIso, end: offersDeclinedRange.endIso, timeframe: offersDeclinedTf, startInclusive: true, endExclusive: true },
      dealCanceled: { start: dealCanceledRange.startIso, end: dealCanceledRange.endIso, timeframe: dealCanceledTf, startInclusive: true, endExclusive: true },
      loisSent: { start: totalLoisRange.startIso, end: totalLoisRange.endIso, timeframe: totalLoisTf, startInclusive: true, endExclusive: true },
      agentTextsSent: { start: totalAgentTextsRange.startIso, end: totalAgentTextsRange.endIso, timeframe: totalAgentTextsTf, startInclusive: true, endExclusive: true },
      agentConversations: { start: agentConvosRange.startIso, end: agentConvosRange.endIso, timeframe: agentConvosTf, startInclusive: true, endExclusive: true },
      ownerTextsSent: { start: totalOwnerTextsRange.startIso, end: totalOwnerTextsRange.endIso, timeframe: totalOwnerTextsTf, startInclusive: true, endExclusive: true },
      ownerConversations: { start: ownerConvosRange.startIso, end: ownerConvosRange.endIso, timeframe: ownerConvosTf, startInclusive: true, endExclusive: true },
      offMarketOutreach: { start: offMarketOutreachRange.startIso, end: offMarketOutreachRange.endIso, timeframe: offMarketOutreachTf, startInclusive: true, endExclusive: true },
    },
    metricBreakdowns: {
      loisSent: { eventCount: totalLoisSent, uniqueDealsCount: uniqueLoiDeals.size },
      ownerTextsSent: { eventCount: totalOwnerTextsSent, uniquePropertiesCount: uniqueOwnerTextProps.size },
      ownerConversations: { eventCount: ownerConversationsCount, uniquePropertiesCount: uniqueOwnerLiveConvoProps.size, totalAllTimeCount: ownerLiveConvoEvents.length },
      ownerPhoneCalls: { eventCount: phoneCallsInOwnerConvosRange, uniquePropertiesCount: uniqueOwnerCallProps.size, totalAllTimeCount: ownerPhoneCallEvents.length },
      offMarketOutreach,
      offMarketPhoneStatus: phoneStatusSummary,
    },
    metricDefinitions: buildMetricDefinitions(),
    dataQuality: {
      totalDealsEvaluated: dedupedDeals.length,
      missingCreatedAtCount: unrecoverableDealIds.length,
      recoveredCreatedAtCount,
      unrecoverableDealIds,
      missingStageTimestampCount: missingStageTimestampDeals.length,
      missingStageTimestampDeals,
      warnings,
    },
  };

  return {
    kpis,
    timeframeMetrics,
    chartData,
    recentDeals,
    upcomingTasks: slicedUpcomingTasks,
    offMarketTrackingSummary,
    reportingMetadata,
  };
}
