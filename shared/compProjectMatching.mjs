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
  [/\bter\b/g, 'terrace'],
  [/\bpkwy\b/g, 'parkway'],
  [/\bhwy\b/g, 'highway'],
  [/\bste\b/g, 'suite'],
  [/\bapt\b/g, 'apartment'],
  [/\bn\b/g, 'north'],
  [/\bs\b/g, 'south'],
  [/\be\b/g, 'east'],
  [/\bw\b/g, 'west'],
  [/\bne\b/g, 'northeast'],
  [/\bnw\b/g, 'northwest'],
  [/\bse\b/g, 'southeast'],
  [/\bsw\b/g, 'southwest'],
];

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
  return out.replace(/\s+/g, ' ').trim();
}

export function normalizePropertyAddress(address) {
  if (!address) return '';
  return expandAddressTokens(String(address).replace(/,/g, ' '));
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

  if (restSegments.length > 0 && /^(apartment|suite|unit|lot|bldg|building)\b/.test(restSegments[0])) {
    street = `${street} ${restSegments[0]}`.trim();
    restSegments = restSegments.slice(1);
  }

  const rest = restSegments
    .join(' ')
    .replace(/\b\d{5}(?:-\d{4})?\b/g, '')
    .replace(/\bgeorgia\b/g, 'ga')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip trailing zip from street if someone wrote "123 Main St 30318" without comma
  const streetNoZip = street.replace(/\b\d{5}(?:-\d{4})?\b/g, '').replace(/\s+/g, ' ').trim();
  const hasStreetNumber = /^\d+\s+\S+/.test(streetNoZip);

  return {
    full,
    street: streetNoZip,
    zip,
    rest,
    hasStreetNumber,
    hasComma: commaSegments.length > 1,
  };
}

export function doPropertyAddressesMatch(addressA, addressB) {
  const a = extractAddressParts(addressA);
  const b = extractAddressParts(addressB);
  if (!a || !b) return false;

  if (a.full === b.full) return true;

  // Require a real street address (street number + name) before matching partial strings
  if (!a.hasStreetNumber || !b.hasStreetNumber) return false;

  if (a.zip && b.zip && a.zip !== b.zip) return false;

  let streetMatches = a.street === b.street;
  if (!streetMatches) {
    // Handle case where one address omitted commas ("123 Main St Atlanta GA 30318" vs "123 Main St, Atlanta, GA 30318")
    if (!a.hasComma && b.hasComma && a.full.startsWith(`${b.street} `)) {
      streetMatches = true;
    } else if (!b.hasComma && a.hasComma && b.full.startsWith(`${a.street} `)) {
      streetMatches = true;
    }
  }
  if (!streetMatches) return false;

  if (a.rest && b.rest && a.rest !== b.rest) {
    // Allow "atlanta ga" vs "atlanta"
    if (!a.rest.includes(b.rest) && !b.rest.includes(a.rest)) {
      return false;
    }
  }

  return true;
}

export function getBuyerProjectTrackerList(buyer) {
  const raw = buyer?.projectTracker ?? buyer?.['Project Tracker'];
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

export function buildProjectFromComparable(comp) {
  const address = String(comp?.address || '').trim();
  if (!address) return null;
  return {
    id: `proj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    status: 'Sold Property',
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
