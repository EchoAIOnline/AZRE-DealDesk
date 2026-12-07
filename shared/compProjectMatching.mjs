const STREET_EXPANSIONS = [
  [/\bdr\b/g, 'drive'],
  [/\bst\b/g, 'street'],
  [/\brd\b/g, 'road'],
  [/\bave\b/g, 'avenue'],
  [/\bln\b/g, 'lane'],
  [/\bblvd\b/g, 'boulevard'],
  [/\bct\b/g, 'court'],
  [/\bcir\b/g, 'circle'],
  [/\bpl\b/g, 'place'],
  [/\bterr?\b/g, 'terrace'],
  [/\bpkwy\b|\bpkw\b|\bpky\b/g, 'parkway'],
  [/\bhwy\b/g, 'highway'],
  [/\bwy\b/g, 'way'],
  [/\btrl\b/g, 'trail'],
  [/\bxing\b/g, 'crossing'],
  [/\bsq\b/g, 'square'],
  [/\bpt\b/g, 'point'],
  [/\bcv\b/g, 'cove'],
  [/\brdg\b/g, 'ridge'],
  [/\bvw\b/g, 'view'],
  [/\bgrv\b/g, 'grove'],
  [/\blp\b/g, 'loop'],
  [/\bholw\b/g, 'hollow'],
  [/\bmdw\b/g, 'meadow'],
  [/\bcrk\b/g, 'creek'],
  [/\bplz\b/g, 'plaza'],
  [/\baly\b/g, 'alley'],
  [/\btrce\b/g, 'trace'],
  [/\b(?:ste|suite|apt|apartment|unit)\b/g, 'unit'],
  [/\bn\s+e\b/g, 'ne'],
  [/\bn\s+w\b/g, 'nw'],
  [/\bs\s+e\b/g, 'se'],
  [/\bs\s+w\b/g, 'sw'],
  [/\bn\b/g, 'north'],
  [/\bs\b/g, 'south'],
  [/\be\b/g, 'east'],
  [/\bw\b/g, 'west'],
  [/\bne\b/g, 'northeast'],
  [/\bnw\b/g, 'northwest'],
  [/\bse\b/g, 'southeast'],
  [/\bsw\b/g, 'southwest'],
];

const STREET_SUFFIX_WORDS = new Set([
  'drive', 'street', 'road', 'avenue', 'lane', 'boulevard', 'court', 'circle',
  'place', 'terrace', 'parkway', 'highway', 'way', 'trail', 'crossing', 'square',
  'point', 'cove', 'ridge', 'view', 'grove', 'loop', 'hollow', 'meadow',
  'creek', 'plaza', 'alley', 'trace',
]);

function expandAddressTokens(str) {
  let out = String(str || '')
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/#/g, ' unit ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const [regex, replacement] of STREET_EXPANSIONS) {
    out = out.replace(regex, replacement);
  }
  return out
    .replace(/\bunit(?:\s+unit)+\b/g, 'unit')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePropertyAddress(address) {
  if (!address) return '';
  return expandAddressTokens(String(address).replace(/,/g, ' '))
    .replace(/\b(?:united states|usa)\b$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanAddressRest(segments) {
  return segments
    .join(' ')
    .replace(/\b\d{5}(?:-\d{4})?\b/g, '')
    .replace(/\bgeorgia\b/g, 'ga')
    .replace(/\b(?:united states|usa|us)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractAddressParts(address) {
  const raw = String(address || '').trim();
  if (!raw) return null;

  const full = normalizePropertyAddress(raw);
  if (!full) return null;

  const zipMatches = full.match(/\b\d{5}\b/g);
  const zip = zipMatches && zipMatches.length > 0 ? zipMatches[zipMatches.length - 1] : '';

  const commaSegments = raw.split(',').map(s => expandAddressTokens(s)).filter(Boolean);
  let street = commaSegments[0] || '';
  let restSegments = commaSegments.slice(1);

  while (
    restSegments.length > 0 &&
    (/^(unit|lot|bldg|building)\b/.test(restSegments[0]) ||
      /^(north|south|east|west|northeast|northwest|southeast|southwest)$/.test(restSegments[0]))
  ) {
    street = `${street} ${restSegments[0]}`.trim();
    restSegments = restSegments.slice(1);
  }

  const rest = cleanAddressRest(restSegments);

  // Strip trailing zip/country from street if someone wrote "123 Main St 30318" without comma
  const streetNoZip = street
    .replace(/\b(?:united states|usa)\b$/g, '')
    .replace(/\b\d{5}(?:-\d{4})?\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const hasStreetNumber = /^\d+[a-z0-9-]*\s+\S+/.test(streetNoZip);

  return {
    full,
    street: streetNoZip,
    zip,
    rest,
    hasStreetNumber,
    hasComma: commaSegments.length > 1,
  };
}

function isRestCompatible(restA, restB) {
  if (!restA || !restB) return true;
  if (restA === restB) return true;
  return restA.includes(restB) || restB.includes(restA);
}

export function doPropertyAddressesMatch(addressA, addressB) {
  const a = extractAddressParts(addressA);
  const b = extractAddressParts(addressB);
  if (!a || !b) return false;

  if (a.full === b.full) return true;

  // Require a real street address (street number + name) before matching partial strings
  if (!a.hasStreetNumber || !b.hasStreetNumber) return false;

  if (a.zip && b.zip && a.zip !== b.zip) return false;

  if (a.street === b.street) {
    return isRestCompatible(a.rest, b.rest);
  }

  const checkPrefixMatch = (longer, shorter) => {
    if (!longer.full.startsWith(`${shorter.street} `)) return false;
    const tail = longer.full.slice(shorter.street.length).trim();
    if (!tail) return false;
    const firstTailWord = tail.split(/\s+/)[0] || '';
    // Avoid matching a partial street without its suffix (e.g., "100 Main" vs "100 Main St")
    // or matching a bare street to a specific unit/lot when the other omits the unit
    if (STREET_SUFFIX_WORDS.has(firstTailWord)) return false;
    if (/^(unit|lot|bldg|building|north|south|east|west|northeast|northwest|southeast|southwest)\b/.test(firstTailWord)) {
      return false;
    }
    const tailRest = cleanAddressRest([tail]);
    return isRestCompatible(tailRest, shorter.rest);
  };

  if (checkPrefixMatch(a, b) || checkPrefixMatch(b, a)) {
    return true;
  }

  return false;
}

function parseProjectTrackerRaw(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function getBuyerProjectTrackerList(buyer) {
  const primary = parseProjectTrackerRaw(buyer?.projectTracker);
  if (primary.length > 0) return primary;
  const legacy = parseProjectTrackerRaw(buyer?.['Project Tracker']);
  return legacy;
}

export function findBuyersMatchingAddress(address, buyers) {
  if (!address || !String(address).trim() || !Array.isArray(buyers) || buyers.length === 0) {
    return [];
  }
  const matches = [];
  const seenBuyerIds = new Set();

  for (const buyer of buyers) {
    if (!buyer || typeof buyer !== 'object') continue;
    const projects = getBuyerProjectTrackerList(buyer);
    if (projects.length === 0) continue;

    const matchedProjects = projects.filter(p => p && doPropertyAddressesMatch(address, p.address));
    if (matchedProjects.length === 0) continue;

    const buyerKey = buyer.id !== undefined && buyer.id !== null ? String(buyer.id) : null;
    if (buyerKey) {
      if (seenBuyerIds.has(buyerKey)) continue;
      seenBuyerIds.add(buyerKey);
    }

    matches.push({ buyer, matchedProjects });
  }

  matches.sort((a, b) => {
    const aDeactivated = String(a.buyer?.status || '').toLowerCase().includes('deactivated') ? 1 : 0;
    const bDeactivated = String(b.buyer?.status || '').toLowerCase().includes('deactivated') ? 1 : 0;
    return aDeactivated - bDeactivated;
  });

  return matches;
}

export function formatProjectSoldDate(dateStr) {
  if (!dateStr) return '';
  const trimmed = String(dateStr).trim();
  if (!trimmed) return '';

  const isoMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${m.padStart(2, '0')}/${d.padStart(2, '0')}/${y}`;
  }

  const mdyMatch = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (mdyMatch) {
    let [, m, d, y] = mdyMatch;
    if (y.length === 2) {
      const yrNum = Number(y);
      y = `${yrNum >= 70 ? '19' : '20'}${y}`;
    }
    return `${m.padStart(2, '0')}/${d.padStart(2, '0')}/${y}`;
  }

  const digitsOnly = trimmed.replace(/\D/g, '');
  if (digitsOnly.length === 8 && /^\d{8}$/.test(trimmed)) {
    const firstFour = Number(digitsOnly.slice(0, 4));
    if (firstFour >= 1900 && firstFour <= 2100) {
      return `${digitsOnly.slice(4, 6)}/${digitsOnly.slice(6, 8)}/${digitsOnly.slice(0, 4)}`;
    }
    return `${digitsOnly.slice(0, 2)}/${digitsOnly.slice(2, 4)}/${digitsOnly.slice(4, 8)}`;
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    const mm = String(parsed.getMonth() + 1).padStart(2, '0');
    const dd = String(parsed.getDate()).padStart(2, '0');
    const yyyy = parsed.getFullYear();
    return `${mm}/${dd}/${yyyy}`;
  }

  return trimmed;
}

/**
 * @param {any} comp
 * @returns {{ id: string; status: 'Pre-Construction' | 'Active Listing' | 'Sold Property'; address: string; boughtFor: number; soldFor: number; soldDate: string; createdAt: string } | null}
 */
export function buildProjectFromComparable(comp) {
  const address = String(comp?.address || '').trim();
  if (!address) return null;
  return {
    id: `proj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    status: /** @type {'Sold Property'} */ ('Sold Property'),
    address,
    boughtFor: 0,
    soldFor: Number(comp?.salePrice) || 0,
    soldDate: formatProjectSoldDate(comp?.saleDate),
    createdAt: new Date().toISOString(),
  };
}

const COMP_SLOTS = [
  { key: 'renovationComparable1', compType: 'renovation', index: 1 },
  { key: 'renovationComparable2', compType: 'renovation', index: 2 },
  { key: 'renovationComparable3', compType: 'renovation', index: 3 },
  { key: 'newConstructionComparable1', compType: 'newConstruction', index: 1 },
  { key: 'newConstructionComparable2', compType: 'newConstruction', index: 2 },
  { key: 'newConstructionComparable3', compType: 'newConstruction', index: 3 },
];

export function findCompBuyerMatchesForDeal(deal, buyers) {
  return COMP_SLOTS.map(({ key, compType, index }) => {
    const rawComp = deal?.[key];
    const comp = typeof rawComp === 'string'
      ? (() => { try { return JSON.parse(rawComp); } catch { return {}; } })()
      : (rawComp || {});
    const address = String(comp?.address || '').trim();
    const matches = address ? findBuyersMatchingAddress(address, buyers) : [];
    return {
      compKey: key,
      compType,
      index,
      address,
      status: matches.length > 0 ? 'Buyer Match' : 'Add Investor',
      matchedBuyers: matches.map(({ buyer, matchedProjects }) => ({
        buyerId: buyer.id,
        name: buyer.name || '',
        companyName: buyer.companyName || '',
        status: buyer.status || '',
        matchedProjects,
      })),
    };
  });
}

/**
 * @param {any} project
 * @param {string} query
 * @returns {boolean}
 */
export function doesProjectMatchQuery(project, query) {
  const rawQuery = String(query || '').trim();
  if (!rawQuery) return true;
  if (!project || typeof project !== 'object') return false;

  const formattedSoldDate = formatProjectSoldDate(project.soldDate);
  const rawHaystack = [
    project.address,
    project.status,
    project.yearBuild,
    project.soldDate,
    formattedSoldDate,
    project.boughtFor,
    project.soldFor,
  ]
    .filter(v => v !== undefined && v !== null && String(v).trim() !== '')
    .join(' ')
    .toLowerCase();

  const cleanHaystack = rawHaystack.replace(/[$,]/g, '');
  const normalizedAddress = normalizePropertyAddress(project.address || '');

  const words = rawQuery
    .toLowerCase()
    .replace(/,/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  if (words.length === 0) return true;

  return words.every(word => {
    const cleanWord = word.replace(/[$,.]/g, '');
    const normalizedWord = normalizePropertyAddress(word);
    if (rawHaystack.includes(word)) return true;
    if (cleanWord && cleanHaystack.includes(cleanWord)) return true;
    if (normalizedWord && normalizedAddress.includes(normalizedWord)) return true;
    return false;
  });
}

/**
 * @param {any} buyer
 * @param {string} query
 * @returns {boolean}
 */
export function doesBuyerProjectTrackerMatchQuery(buyer, query) {
  const rawQuery = String(query || '').trim();
  if (!rawQuery) return true;
  const projects = getBuyerProjectTrackerList(buyer);
  if (projects.length === 0) return false;
  return projects.some(project => doesProjectMatchQuery(project, rawQuery));
}

/**
 * @param {any} buyer
 * @param {string} query
 * @returns {boolean}
 */
export function doesBuyerNameOrCompanyMatchQuery(buyer, query) {
  const rawQuery = String(query || '').trim().toLowerCase();
  if (!rawQuery) return true;
  if (!buyer || typeof buyer !== 'object') return false;
  const name = String(buyer.name || '').toLowerCase();
  const company = String(buyer.companyName || '').toLowerCase();
  const combined = `${name} ${company}`.trim();
  if (!combined) return false;
  const words = rawQuery.split(/\s+/).filter(Boolean);
  return words.every(w => combined.includes(w));
}

/**
 * @param {{ comp?: any; address?: string; status?: 'Pre-Construction' | 'Active Listing' | 'Sold Property'; boughtFor?: number; soldFor?: number; yearBuild?: number; soldDate?: string; seed?: string }} params
 */
export function buildLinkedBuyerProjectEntry({ comp = null, address, status, boughtFor, soldFor, yearBuild, soldDate, seed = '' } = {}) {
  const base = comp ? buildProjectFromComparable(comp) : null;
  const resolvedAddress = String(address !== undefined ? address : base?.address || '').trim();
  if (!resolvedAddress) return null;
  const resolvedStatus =
    status === 'Pre-Construction' || status === 'Active Listing' || status === 'Sold Property'
      ? status
      : (base?.status || 'Sold Property');
  const resolvedBoughtFor = Number(boughtFor !== undefined ? boughtFor : base?.boughtFor || 0) || 0;
  const resolvedSoldFor = Number(soldFor !== undefined ? soldFor : base?.soldFor || 0) || 0;
  const parsedYear = Number(yearBuild);
  const resolvedSoldDate = formatProjectSoldDate(soldDate !== undefined ? soldDate : base?.soldDate || '');
  const idSeed = seed ? `${seed}_` : '';
  return {
    id: `proj_${idSeed}${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    status: resolvedStatus,
    address: resolvedAddress,
    boughtFor: resolvedBoughtFor,
    soldFor: resolvedSoldFor,
    ...(Number.isInteger(parsedYear) && parsedYear > 0 ? { yearBuild: parsedYear } : {}),
    soldDate: resolvedSoldDate,
    createdAt: new Date().toISOString(),
  };
}

