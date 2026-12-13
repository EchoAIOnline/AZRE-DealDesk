export const ZIP_AREA_LABELS = {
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

export const DASHBOARD_WIDGET_CATALOG = [
  {
    type: 'welcome-greeting',
    title: 'Welcome Back Greeting',
    category: 'General',
    groups: ['general'],
    description: 'Personalized welcome greeting banner showing your name and daily summary.',
    accentColor: '#6366F1',
    defaultWidth: 560,
    defaultHeight: 84,
    minWidth: 260,
    minHeight: 72,
  },
  {
    type: 'total-deals',
    title: 'Total Deals',
    category: 'Core KPIs',
    groups: ['acquisition'],
    description: 'Active pipeline deal count with 7-day trend comparison.',
    accentColor: '#3B82F6',
    defaultWidth: 265,
    defaultHeight: 170,
    minWidth: 200,
    minHeight: 130,
  },
  {
    type: 'under-contract',
    title: 'Under Contract',
    category: 'Core KPIs',
    groups: ['acquisition'],
    description: 'Properties currently under contract with weekly delta.',
    accentColor: '#10B981',
    defaultWidth: 265,
    defaultHeight: 170,
    minWidth: 200,
    minHeight: 130,
  },
  {
    type: 'potential-revenue',
    title: 'Potential Revenue',
    category: 'Core KPIs',
    groups: ['acquisition'],
    description: 'Projected wholesale profit across active pipeline deals.',
    accentColor: '#F59E0B',
    defaultWidth: 265,
    defaultHeight: 170,
    minWidth: 210,
    minHeight: 130,
  },
  {
    type: 'closed-deals',
    title: 'Closed Deals',
    category: 'Core KPIs',
    groups: ['acquisition'],
    description: 'Successfully closed deals with 7-day trend indicator.',
    accentColor: '#A855F7',
    defaultWidth: 365,
    defaultHeight: 170,
    minWidth: 210,
    minHeight: 130,
  },
  {
    type: 'deals-overview',
    title: 'Deals Overview Chart',
    category: 'Charts & Lists',
    groups: ['acquisition'],
    description: '14-day multi-series line chart of Potential, Under Contract, Closed, and Declined deals.',
    accentColor: '#3B82F6',
    defaultWidth: 810,
    defaultHeight: 270,
    minWidth: 360,
    minHeight: 220,
  },
  {
    type: 'upcoming-tasks',
    title: 'Upcoming Tasks',
    category: 'Charts & Lists',
    groups: ['acquisition'],
    description: 'Scheduled agent and buyer follow-ups sorted chronologically.',
    accentColor: '#6366F1',
    defaultWidth: 365,
    defaultHeight: 270,
    minWidth: 260,
    minHeight: 180,
  },
  {
    type: 'pipeline-deals-added',
    title: 'Pipeline Deals Added',
    category: 'Outreach & Pipeline KPIs',
    groups: ['acquisition'],
    description: 'Count of new deals added with timeframe selector.',
    accentColor: '#00D4FF',
    defaultWidth: 390,
    defaultHeight: 120,
    minWidth: 220,
    minHeight: 100,
  },
  {
    type: 'total-lois-sent',
    title: 'Total LOI Emails Sent',
    category: 'Outreach & Pipeline KPIs',
    groups: ['acquisition'],
    description: 'Organization-wide LOIs sent within selected timeframe.',
    accentColor: '#10B981',
    defaultWidth: 390,
    defaultHeight: 120,
    minWidth: 220,
    minHeight: 100,
  },
  {
    type: 'loi-sent-by-user',
    title: 'LOI Emails Sent by User',
    category: 'Outreach & Pipeline KPIs',
    groups: ['acquisition'],
    description: 'LOIs sent filtered by specific team member and timeframe.',
    accentColor: '#A855F7',
    defaultWidth: 390,
    defaultHeight: 145,
    minWidth: 240,
    minHeight: 125,
  },
  {
    type: 'total-agent-texts',
    title: 'Total Agent Text Messages Sent',
    category: 'Outreach & Pipeline KPIs',
    groups: ['acquisition'],
    description: 'Total agent SMS outreach count for the selected period.',
    accentColor: '#DB2777',
    defaultWidth: 390,
    defaultHeight: 120,
    minWidth: 220,
    minHeight: 100,
  },
  {
    type: 'agent-texts-by-user',
    title: 'Agent Text Messages Sent By User',
    category: 'Outreach & Pipeline KPIs',
    groups: ['acquisition'],
    description: 'Agent SMS outreach broken down by user and timeframe.',
    accentColor: '#4F46E5',
    defaultWidth: 390,
    defaultHeight: 145,
    minWidth: 240,
    minHeight: 125,
  },
  {
    type: 'agent-conversations',
    title: 'Agent Conversations',
    category: 'Outreach & Pipeline KPIs',
    groups: ['acquisition'],
    description: 'Recorded agent phone/text conversations within timeframe.',
    accentColor: '#EA580C',
    defaultWidth: 390,
    defaultHeight: 120,
    minWidth: 220,
    minHeight: 100,
  },
  {
    type: 'total-owner-texts',
    title: 'Total Owner Text Messages Sent',
    category: 'Outreach & Pipeline KPIs',
    groups: ['acquisition'],
    description: 'Off-market owner text messages sent in the selected period.',
    accentColor: '#0284C7',
    defaultWidth: 390,
    defaultHeight: 120,
    minWidth: 220,
    minHeight: 100,
  },
  {
    type: 'owner-texts-by-user',
    title: 'Owner Text Messages Sent by User',
    category: 'Outreach & Pipeline KPIs',
    groups: ['acquisition'],
    description: 'Owner SMS outreach filtered by user and timeframe.',
    accentColor: '#7C3AED',
    defaultWidth: 390,
    defaultHeight: 145,
    minWidth: 240,
    minHeight: 125,
  },
  {
    type: 'owner-conversations',
    title: 'Owner Conversations',
    category: 'Outreach & Pipeline KPIs',
    groups: ['acquisition'],
    description: 'Logged live owner conversations via Conversation Tracker within the selected period.',
    accentColor: '#0D9488',
    defaultWidth: 390,
    defaultHeight: 120,
    minWidth: 220,
    minHeight: 100,
  },
  {
    type: 'off-market-owner-outreach',
    title: 'Off-Market Owner Outreach',
    category: 'Outreach & Pipeline KPIs',
    groups: ['acquisition'],
    description: 'Tracks owner texts, phone calls (including Phone Number Status attempts), live conversations, wrong/non-working numbers, owner interest statuses, and DNC counts by timeframe.',
    accentColor: '#0EA5E9',
    defaultWidth: 796,
    defaultHeight: 270,
    minWidth: 460,
    minHeight: 210,
  },
  {
    type: 'listings-removed',
    title: 'Listings Removed',
    category: 'Outreach & Pipeline KPIs',
    groups: ['acquisition'],
    description: 'Deals whose listings were removed and moved off-market.',
    accentColor: '#F59E0B',
    defaultWidth: 390,
    defaultHeight: 120,
    minWidth: 220,
    minHeight: 100,
  },
  {
    type: 'offers-declined',
    title: 'Offers Declined',
    category: 'Outreach & Pipeline KPIs',
    groups: ['acquisition'],
    description: 'Count of declined offers within the selected timeframe.',
    accentColor: '#FB7185',
    defaultWidth: 390,
    defaultHeight: 120,
    minWidth: 220,
    minHeight: 100,
  },
  {
    type: 'deal-canceled',
    title: 'Deal Canceled',
    category: 'Outreach & Pipeline KPIs',
    groups: ['acquisition'],
    description: 'Canceled deals recorded during the chosen period.',
    accentColor: '#EF4444',
    defaultWidth: 390,
    defaultHeight: 120,
    minWidth: 220,
    minHeight: 100,
  },
  {
    type: 'recent-deals',
    title: 'Recent Deals',
    category: 'Charts & Lists',
    groups: ['acquisition'],
    description: 'Horizontal scrollable showcase of your newest pipeline properties.',
    accentColor: '#3B82F6',
    defaultWidth: 810,
    defaultHeight: 450,
    minWidth: 340,
    minHeight: 300,
  },
  {
    type: 'activity-feed',
    title: 'Activity Feed',
    category: 'Charts & Lists',
    groups: ['acquisition'],
    description: 'Live timeline of team updates, deal edits, and outreach.',
    accentColor: '#64748B',
    defaultWidth: 365,
    defaultHeight: 450,
    minWidth: 260,
    minHeight: 240,
  },
  {
    type: 'vetted-buyers-by-zip',
    title: 'Vetted Buyers By Zip Code',
    category: 'Charts & Lists',
    groups: ['disposition'],
    description: 'Horizontal bar breakdown of vetted New Build and Renovation buyers by zip code.',
    accentColor: '#3B82F6',
    defaultWidth: 520,
    defaultHeight: 380,
    minWidth: 320,
    minHeight: 260,
  },
  {
    type: 'all-buyers',
    title: 'All Buyers',
    category: 'Core KPIs',
    groups: ['disposition'],
    description: 'Total buyers in your disposition database with 30-day growth percentage.',
    accentColor: '#3B82F6',
    defaultWidth: 265,
    defaultHeight: 136,
    minWidth: 200,
    minHeight: 112,
  },
  {
    type: 'vetted-buyers',
    title: 'Vetted Buyers',
    category: 'Core KPIs',
    groups: ['disposition'],
    description: 'Active vetted buyers with All, New Build, and Reno filters and 30-day growth.',
    accentColor: '#0EA5E9',
    defaultWidth: 265,
    defaultHeight: 168,
    minWidth: 220,
    minHeight: 144,
  },
  {
    type: 'new-build-buyers',
    title: 'New Build Buyers',
    category: 'Core KPIs',
    groups: ['disposition'],
    description: 'Buyers targeting New Build / New Construction deals with All and Active filters.',
    accentColor: '#10B981',
    defaultWidth: 265,
    defaultHeight: 168,
    minWidth: 220,
    minHeight: 144,
  },
  {
    type: 'renovation-buyers',
    title: 'Renovation Buyers',
    category: 'Core KPIs',
    groups: ['disposition'],
    description: 'Buyers targeting Renovation / Fix & Flip deals with All and Active filters.',
    accentColor: '#F59E0B',
    defaultWidth: 265,
    defaultHeight: 168,
    minWidth: 220,
    minHeight: 144,
  },
  {
    type: 'repeat-buyers',
    title: 'Repeat Buyers',
    category: 'Core KPIs',
    groups: ['disposition'],
    description: 'Active repeat buyers with 30-day growth percentage.',
    accentColor: '#A855F7',
    defaultWidth: 265,
    defaultHeight: 136,
    minWidth: 200,
    minHeight: 112,
  },
  {
    type: 'buyer-investment-strategy',
    title: 'Investment Strategy',
    category: 'Charts & Lists',
    groups: ['disposition'],
    description: 'Donut breakdown of buyers by investment strategy (New Build, Renovation, New Build + Reno, Buy & Hold, Other / Unknown).',
    accentColor: '#3B82F6',
    defaultWidth: 340,
    defaultHeight: 470,
    minWidth: 260,
    minHeight: 340,
  },
  {
    type: 'buyer-classification',
    title: 'Buyer Classification',
    category: 'Charts & Lists',
    groups: ['disposition'],
    description: 'Donut breakdown of total buyers by status classification (New Lead, Vetted, Repeat, VIP, Deactivated).',
    accentColor: '#A855F7',
    defaultWidth: 340,
    defaultHeight: 470,
    minWidth: 260,
    minHeight: 340,
  },
];

export function getDashboardDedupeKey(d) {
  if (d && d.is_default) return '__default__';
  const name = String(d?.name || '').trim().toLowerCase();
  if (name) return `name:${name}`;
  return `id:${String(d?.id ?? '')}`;
}

export function dedupeCustomDashboards(rows) {
  if (!Array.isArray(rows) || rows.length <= 1) return Array.isArray(rows) ? rows : [];
  const widgetCount = d => {
    const raw = d?.widgets;
    if (Array.isArray(raw)) return raw.length;
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.length : 0;
      } catch {
        return 0;
      }
    }
    return 0;
  };
  const updatedMs = d => {
    const ts = d?.updatedAt || d?.createdAt;
    if (!ts) return 0;
    const ms = new Date(ts).getTime();
    return Number.isFinite(ms) ? ms : 0;
  };
  const groups = new Map();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const key = getDashboardDedupeKey(row);
    const list = groups.get(key) || [];
    list.push(row);
    groups.set(key, list);
  }
  const deduped = [];
  for (const group of groups.values()) {
    if (group.length === 1) {
      deduped.push(group[0]);
      continue;
    }
    const sorted = [...group].sort((a, b) => {
      const widgetDiff = widgetCount(b) - widgetCount(a);
      if (widgetDiff !== 0) return widgetDiff;
      const timeDiff = updatedMs(b) - updatedMs(a);
      if (timeDiff !== 0) return timeDiff;
      return String(a?.id ?? '').localeCompare(String(b?.id ?? ''), undefined, { numeric: true });
    });
    deduped.push(sorted[0]);
  }
  return deduped;
}

function parseJsonSafe(val, fallback) {
  if (val == null) return fallback;
  if (typeof val === 'string') {
    try { return JSON.parse(val); } catch { return fallback; }
  }
  return val;
}

function getBuyerStrategiesList(buyer) {
  const buyBox = parseJsonSafe(buyer?.buyBox, {});
  const raw = buyBox?.propertyTypes;
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? String(raw).split(',')
      : [];
  return list.map(t => String(t).trim().toLowerCase()).filter(Boolean);
}

const isNewBuildStrategy = s =>
  s === 'new build' || s === 'new construction' || s.includes('new build') || s.includes('new construction');
const isRenovationStrategy = s =>
  s === 'renovation' || s === 'reno' || s === 'fix & flip' || s === 'flip' || s.includes('renovat');
const isBuyAndHoldStrategy = s =>
  s === 'rental' ||
  s === 'buy & hold' ||
  s === 'buy and hold' ||
  s.includes('rental') ||
  s.includes('buy & hold') ||
  s.includes('buy and hold') ||
  s.includes('multi-family') ||
  s.includes('multifamily');

const isDeactivatedBuyer = buyer => String(buyer?.status || '').toLowerCase().includes('deactivated');

export function deduplicateBuyersById(buyers = []) {
  const seen = new Set();
  const unique = [];
  for (let i = 0; i < (Array.isArray(buyers) ? buyers : []).length; i++) {
    const b = buyers[i];
    if (!b || typeof b !== 'object') continue;
    const key = b.id !== undefined && b.id !== null && String(b.id).trim() !== ''
      ? `id:${String(b.id).trim()}`
      : `idx:${i}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(b);
  }
  return unique;
}

export function computeDispositionMetrics(buyers = [], now = new Date()) {
  const uniqueBuyers = deduplicateBuyersById(buyers);
  const cutoffMs = now.getTime() - 30 * 24 * 60 * 60 * 1000;

  const summarize = list => {
    const uniqueList = deduplicateBuyersById(list);
    const count = uniqueList.length;
    const recentCount = uniqueList.filter(b => {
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

  const activeBuyers = uniqueBuyers.filter(b => !isDeactivatedBuyer(b));
  const vettedBuyers = activeBuyers.filter(b => String(b.status || '').toLowerCase().includes('vetted'));
  const isNewBuildBuyer = b => getBuyerStrategiesList(b).some(isNewBuildStrategy);
  const isRenoBuyer = b => getBuyerStrategiesList(b).some(isRenovationStrategy);
  const newBuildBuyers = uniqueBuyers.filter(isNewBuildBuyer);
  const renovationBuyers = uniqueBuyers.filter(isRenoBuyer);
  const repeatBuyers = activeBuyers.filter(b => String(b.status || '').toLowerCase().includes('repeat'));

  const computeVettedByZip = strategy => {
    const counts = new Map();
    let matchingBuyerCount = 0;

    for (const buyer of vettedBuyers) {
      const strategies = getBuyerStrategiesList(buyer);
      const matchesStrategy =
        strategy === 'new-build' ? strategies.some(isNewBuildStrategy) : strategies.some(isRenovationStrategy);
      if (!matchesStrategy) continue;
      matchingBuyerCount += 1;

      const buyBox = parseJsonSafe(buyer?.buyBox, {});
      const rawLocations = String(buyBox?.locations || '').trim();
      if (!rawLocations) continue;

      const seenZipsForBuyer = new Set();
      rawLocations
        .split(',')
        .map(part => part.trim())
        .filter(Boolean)
        .forEach(token => {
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
    }

    const rows = Array.from(counts.entries())
      .map(([zip, info]) => ({ zip, ...(info.area ? { area: info.area } : {}), count: info.count }))
      .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.zip.localeCompare(b.zip)));
    const maxCount = rows.length > 0 ? rows[0].count : 0;
    return { rows, maxCount, matchingBuyerCount };
  };

  let newBuildOnlyCount = 0;
  let renovationOnlyCount = 0;
  let bothStrategiesCount = 0;
  let buyAndHoldCount = 0;
  let otherCount = 0;

  let newLeadCount = 0;
  let vettedCount = 0;
  let repeatCount = 0;
  let vipCount = 0;
  let deactivatedCount = 0;

  for (const buyer of uniqueBuyers) {
    const strategies = getBuyerStrategiesList(buyer);
    const hasNewBuild = strategies.some(isNewBuildStrategy);
    const hasRenovation = strategies.some(isRenovationStrategy);
    const hasBuyAndHold = strategies.some(isBuyAndHoldStrategy);

    if (hasNewBuild && hasRenovation) bothStrategiesCount += 1;
    else if (hasNewBuild) newBuildOnlyCount += 1;
    else if (hasRenovation) renovationOnlyCount += 1;
    else if (hasBuyAndHold) buyAndHoldCount += 1;
    else otherCount += 1;

    const statusLower = String(buyer.status || '').toLowerCase();
    if (statusLower.includes('deactivated')) deactivatedCount += 1;
    else if (statusLower.includes('vip')) vipCount += 1;
    else if (statusLower.includes('repeat')) repeatCount += 1;
    else if (statusLower.includes('vetted')) vettedCount += 1;
    else newLeadCount += 1;
  }

  const total = uniqueBuyers.length;
  const pctFor = count => (total > 0 ? Math.round((count / total) * 100) : 0);

  return {
    allBuyers: summarize(uniqueBuyers),
    vettedBuyers: summarize(vettedBuyers),
    vettedBuyersNewBuild: summarize(vettedBuyers.filter(isNewBuildBuyer)),
    vettedBuyersReno: summarize(vettedBuyers.filter(isRenoBuyer)),
    newBuildBuyers: summarize(newBuildBuyers),
    newBuildBuyersActive: summarize(activeBuyers.filter(isNewBuildBuyer)),
    renovationBuyers: summarize(renovationBuyers),
    renovationBuyersActive: summarize(activeBuyers.filter(isRenoBuyer)),
    repeatBuyers: summarize(repeatBuyers),
    vettedBuyersByZip: {
      newBuild: computeVettedByZip('new-build'),
      renovation: computeVettedByZip('renovation'),
    },
    donutBreakdowns: {
      total,
      strategySegments: [
        { id: 'new-build', label: 'New Build', count: newBuildOnlyCount, pct: pctFor(newBuildOnlyCount), color: '#3B82F6' },
        { id: 'renovation', label: 'Renovation', count: renovationOnlyCount, pct: pctFor(renovationOnlyCount), color: '#10B981' },
        { id: 'both-strategies', label: 'New Build + Reno', count: bothStrategiesCount, pct: pctFor(bothStrategiesCount), color: '#A855F7' },
        ...(buyAndHoldCount > 0
          ? [{ id: 'buy-and-hold', label: 'Buy & Hold', count: buyAndHoldCount, pct: pctFor(buyAndHoldCount), color: '#F59E0B' }]
          : []),
        { id: 'other', label: 'Other / Unknown', count: otherCount, pct: pctFor(otherCount), color: '#64748B' },
      ],
      classificationSegments: [
        { id: 'new-lead', label: 'New Lead', count: newLeadCount, pct: pctFor(newLeadCount), color: '#94A3B8' },
        { id: 'vetted-buyer', label: 'Vetted Buyer', count: vettedCount, pct: pctFor(vettedCount), color: '#3B82F6' },
        { id: 'repeat-buyer', label: 'Repeat Buyer', count: repeatCount, pct: pctFor(repeatCount), color: '#10B981' },
        { id: 'vip-buyer', label: 'VIP Buyer', count: vipCount, pct: pctFor(vipCount), color: '#A855F7' },
        { id: 'deactivated', label: 'Deactivated', count: deactivatedCount, pct: pctFor(deactivatedCount), color: '#EF4444' },
      ],
    },
  };
}

