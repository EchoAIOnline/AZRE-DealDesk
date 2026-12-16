export const PERMIT_CATEGORIES = [
  'New residential single-family construction',
  'Residential demolition',
  'Residential land disturbance',
  'Building permit applications',
  'Issued building permits',
  'Construction inspection records',
  'Final building inspections',
  'Certificates of occupancy',
  'Permit status changes',
] as const;

export type PermitCategory = (typeof PERMIT_CATEGORIES)[number];

export type JurisdictionTier = 'arcgis' | 'document' | 'browser' | 'hybrid';

export type SourceSupportMode =
  | 'live_arcgis'
  | 'live_pdf'
  | 'live_html'
  | 'arcgis_plus_worker'
  | 'pdf_plus_worker'
  | 'worker_or_import';

export interface JurisdictionSourceLink {
  label: string;
  url: string;
}

export interface JurisdictionDefinition {
  id: string;
  name: string;
  county: string;
  tier: JurisdictionTier;
  supportMode: SourceSupportMode;
  collectionMethod: string;
  refreshCadence: string;
  arcgisQueryUrl?: string;
  reportIndexUrls?: string[];
  portalUrl?: string;
  notes?: string;
  sourceLinks: JurisdictionSourceLink[];
}

export const JURISDICTION_CENTROIDS: Record<string, [number, number]> = {
  atlanta: [33.779, -84.388],
  brookhaven: [33.865, -84.337],
  'sandy-springs': [33.9304, -84.3733],
  milton: [34.132, -84.3007],
  alpharetta: [34.0754, -84.2941],
  dunwoody: [33.9462, -84.3346],
  'johns-creek': [34.0289, -84.1986],
  marietta: [33.9526, -84.5499],
  'peachtree-corners': [33.9699, -84.2215],
  'south-fulton': [33.6401, -84.5597],
  douglasville: [33.7515, -84.7477],
  cherokee: [34.2368, -84.4908],
  gwinnett: [33.9562, -84.0232],
  cobb: [33.9412, -84.5767],
  dekalb: [33.7715, -84.2264],
  forsyth: [34.2073, -84.1402],
};

export const PRIME_INFILL_JURISDICTIONS = new Set([
  'atlanta',
  'brookhaven',
  'sandy-springs',
  'milton',
  'alpharetta',
  'dunwoody',
  'johns-creek',
]);

export const JURISDICTION_DEFINITIONS: JurisdictionDefinition[] = [
  {
    id: 'atlanta',
    name: 'City of Atlanta',
    county: 'Fulton / DeKalb',
    tier: 'hybrid',
    supportMode: 'arcgis_plus_worker',
    collectionMethod: 'ArcGIS REST API; verify current permitting system transition (Accela).',
    refreshCadence: 'Daily / Live API',
    arcgisQueryUrl:
      'https://services5.arcgis.com/5RxyIIJ9boPdptdo/ArcGIS/rest/services/Building_Permit_Tracker/FeatureServer/2/query',
    portalUrl: 'https://aca-prod.accela.com/ATLANTA_GA/customization/common/home.aspx',
    notes: 'Verify live transition between Building Permit Tracker FeatureServer and Accela Citizen Access.',
    sourceLinks: [
      {
        label: 'Building Permit Tracker (ArcGIS)',
        url: 'https://services5.arcgis.com/5RxyIIJ9boPdptdo/ArcGIS/rest/services/Building_Permit_Tracker/FeatureServer/2',
      },
      {
        label: 'Accela Citizen Access',
        url: 'https://aca-prod.accela.com/ATLANTA_GA/customization/common/home.aspx',
      },
      {
        label: 'GIS Portal',
        url: 'https://gis.atlantaga.gov/',
      },
    ],
  },
  {
    id: 'brookhaven',
    name: 'City of Brookhaven',
    county: 'DeKalb',
    tier: 'arcgis',
    supportMode: 'live_arcgis',
    collectionMethod: 'ArcGIS data-layer discovery and extraction.',
    refreshCadence: 'Daily / Configurable FeatureServer',
    portalUrl: 'https://www.brookhavenga.gov/192/Land-Development-Transparency',
    notes: 'Configure discovered FeatureServer/MapServer query URL in Jurisdictions settings.',
    sourceLinks: [
      {
        label: 'Land Development Transparency',
        url: 'https://www.brookhavenga.gov/192/Land-Development-Transparency',
      },
      {
        label: 'Project Portal Viewer',
        url: 'https://experience.arcgis.com/experience/89248bcfadf04786b6307cb81c89481f',
      },
    ],
  },
  {
    id: 'sandy-springs',
    name: 'City of Sandy Springs',
    county: 'Fulton',
    tier: 'browser',
    supportMode: 'worker_or_import',
    collectionMethod: 'Playwright browser automation (OpenGov Permitting Portal).',
    refreshCadence: 'Daily via Worker or CSV/XLSX Import',
    portalUrl: 'https://sandyspringsga.portal.opengov.com/',
    sourceLinks: [
      { label: 'OpenGov Permitting Portal', url: 'https://sandyspringsga.portal.opengov.com/' },
      { label: 'Build Sandy Springs Docs', url: 'https://www.sandyspringsga.gov/build-sandy-springs-website/' },
    ],
  },
  {
    id: 'milton',
    name: 'City of Milton',
    county: 'Fulton',
    tier: 'hybrid',
    supportMode: 'arcgis_plus_worker',
    collectionMethod: 'ArcGIS extraction and CityView browser automation.',
    refreshCadence: 'Daily via ArcGIS / Worker',
    arcgisQueryUrl: 'https://gis.miltonga.gov/arcgis/rest/services/Permits_Portal/FeatureServer/42/query',
    portalUrl: 'https://www.miltonga.gov/CityView',
    notes: 'Uses Milton On Demand GIS Permits_Portal layer plus CityView portal automation.',
    sourceLinks: [
      { label: 'CityView Permitting Portal', url: 'https://www.miltonga.gov/CityView' },
      { label: 'Milton On Demand GIS', url: 'https://ondemand-miltonga.hub.arcgis.com/' },
      {
        label: 'Milton Permits FeatureServer',
        url: 'https://gis.miltonga.gov/arcgis/rest/services/Permits_Portal/FeatureServer/42',
      },
    ],
  },
  {
    id: 'alpharetta',
    name: 'City of Alpharetta',
    county: 'Fulton',
    tier: 'hybrid',
    supportMode: 'live_arcgis',
    collectionMethod: 'REST API, Excel and spreadsheet extraction.',
    refreshCadence: 'Daily / Live API + Spreadsheet Import',
    arcgisQueryUrl:
      'https://alphagis.alpharetta.ga.us/arcgis/rest/services/OpenData/OpenData_PCE_Full/FeatureServer/3/query',
    reportIndexUrls: ['https://www.alpharetta.ga.us/resources'],
    sourceLinks: [
      {
        label: 'ArcGIS Permit Database API',
        url: 'https://alphagis.alpharetta.ga.us/arcgis/rest/services/OpenData/OpenData_PCE_Full/FeatureServer/3/query',
      },
      { label: 'Downloadable Permit & CO Reports', url: 'https://www.alpharetta.ga.us/resources' },
    ],
  },
  {
    id: 'dunwoody',
    name: 'City of Dunwoody',
    county: 'DeKalb',
    tier: 'browser',
    supportMode: 'worker_or_import',
    collectionMethod: 'Playwright browser automation (CentralSquare eTRAKiT).',
    refreshCadence: 'Daily via Worker or CSV/XLSX Import',
    portalUrl: 'https://dunw.csqrcloud.com/community-etrakit/',
    sourceLinks: [
      { label: 'CentralSquare eTRAKiT Portal', url: 'https://dunw.csqrcloud.com/community-etrakit/' },
    ],
  },
  {
    id: 'johns-creek',
    name: 'City of Johns Creek',
    county: 'Fulton',
    tier: 'arcgis',
    supportMode: 'live_arcgis',
    collectionMethod: 'ArcGIS REST API.',
    refreshCadence: 'Daily / Live API',
    arcgisQueryUrl:
      'https://services1.arcgis.com/bqfNVPUK3HOnCFmA/arcgis/rest/services/Building_Permits_Issued/FeatureServer/0/query',
    portalUrl: 'https://datahub.johnscreekga.gov/',
    sourceLinks: [
      {
        label: 'Building Permits Issued (ArcGIS)',
        url: 'https://services1.arcgis.com/bqfNVPUK3HOnCFmA/arcgis/rest/services/Building_Permits_Issued/FeatureServer/0/query',
      },
      { label: 'Johns Creek DataHub', url: 'https://datahub.johnscreekga.gov/' },
    ],
  },
  {
    id: 'marietta',
    name: 'City of Marietta',
    county: 'Cobb',
    tier: 'browser',
    supportMode: 'worker_or_import',
    collectionMethod: 'Playwright browser automation and HTML extraction (SagesGov).',
    refreshCadence: 'Daily via Worker or HTML/CSV Import',
    portalUrl: 'https://www.sagesgov.com/marietta-ga/Portal/Search.aspx',
    sourceLinks: [
      { label: 'SagesGov Public Permit Search', url: 'https://www.sagesgov.com/marietta-ga/Portal/Search.aspx' },
      {
        label: 'Inspection Schedule Database',
        url: 'https://www.sagesgov.com/marietta-ga/Portal/InspectionSchedule.aspx',
      },
      { label: 'Permit Reports', url: 'https://www.sagesgov.com/marietta-ga/portal/reports.aspx' },
    ],
  },
  {
    id: 'peachtree-corners',
    name: 'City of Peachtree Corners',
    county: 'Gwinnett',
    tier: 'hybrid',
    supportMode: 'arcgis_plus_worker',
    collectionMethod: 'BS&A browser automation and historical ArcGIS extraction.',
    refreshCadence: 'Daily (BS&A Worker/Import) + Historical ArcGIS',
    arcgisQueryUrl:
      'https://services3.arcgis.com/jEYjQXUX2JTVoctH/arcgis/rest/services/Building_Permits/FeatureServer/0/query',
    portalUrl: 'https://bsaonline.com/Home/MunicipalityHome?uid=2417',
    sourceLinks: [
      { label: 'BS&A Online Permitting', url: 'https://bsaonline.com/Home/MunicipalityHome?uid=2417' },
      {
        label: 'Historical ArcGIS Permits',
        url: 'https://services3.arcgis.com/jEYjQXUX2JTVoctH/arcgis/rest/services/Building_Permits/FeatureServer/0/query',
      },
    ],
  },
  {
    id: 'south-fulton',
    name: 'City of South Fulton',
    county: 'Fulton',
    tier: 'hybrid',
    supportMode: 'pdf_plus_worker',
    collectionMethod: 'Playwright browser automation (SagesGov) and historical PDF extraction.',
    refreshCadence: 'Monthly PDFs + Daily Worker',
    reportIndexUrls: ['https://www.cityofsouthfultonga.gov/2870/Monthly-Reports'],
    portalUrl: 'https://www.sagesgov.com/southfulton-ga/portal/search.aspx',
    sourceLinks: [
      { label: 'SagesGov Public Permit Search', url: 'https://www.sagesgov.com/southfulton-ga/portal/search.aspx' },
      { label: 'Monthly Permit Reports (PDFs)', url: 'https://www.cityofsouthfultonga.gov/2870/Monthly-Reports' },
    ],
  },
  {
    id: 'douglasville',
    name: 'City of Douglasville',
    county: 'Douglas',
    tier: 'document',
    supportMode: 'live_pdf',
    collectionMethod: 'Automated PDF discovery, downloading and extraction.',
    refreshCadence: 'Monthly PDF Reports',
    reportIndexUrls: [
      'https://www.douglasvillega.gov/Departments/Community-Development/Building-Division/Monthly-Building-Department-Permit-Reports',
    ],
    sourceLinks: [
      {
        label: 'Monthly Building Permit Reports',
        url: 'https://www.douglasvillega.gov/Departments/Community-Development/Building-Division/Monthly-Building-Department-Permit-Reports',
      },
    ],
  },
  {
    id: 'cherokee',
    name: 'Cherokee County',
    county: 'Cherokee',
    tier: 'hybrid',
    supportMode: 'live_html',
    collectionMethod: 'HTML extraction and browser automation (Cherokee Status).',
    refreshCadence: 'Daily',
    portalUrl: 'https://www.cherokeecountyga.gov/cherokeestatus/permit-applications.php',
    sourceLinks: [
      {
        label: 'Cherokee Status Permit Applications',
        url: 'https://www.cherokeecountyga.gov/cherokeestatus/permit-applications.php',
      },
      { label: 'Cherokee Status Main Portal', url: 'https://cherokeecountyga.gov/cherokeestatus/index.php' },
    ],
  },
  {
    id: 'gwinnett',
    name: 'Gwinnett County',
    county: 'Gwinnett',
    tier: 'hybrid',
    supportMode: 'pdf_plus_worker',
    collectionMethod: 'Automated PDF extraction and Accela browser automation.',
    refreshCadence: 'Weekly Building & Development PDFs + Accela Worker',
    reportIndexUrls: [
      'https://www.gwinnettcounty.gov/government/departments/planning-development/building-services/building-permits-issued',
      'https://www.gwinnettcounty.gov/government/departments/planning-development/building-services/development-permits-issued',
    ],
    portalUrl: 'https://aca-prod.accela.com/gwinnett/Default.aspx',
    sourceLinks: [
      {
        label: 'Weekly Building Permit Reports',
        url: 'https://www.gwinnettcounty.gov/government/departments/planning-development/building-services/building-permits-issued',
      },
      {
        label: 'Development Permit Reports',
        url: 'https://www.gwinnettcounty.gov/government/departments/planning-development/building-services/development-permits-issued',
      },
      { label: 'Accela ZIP Portal', url: 'https://aca-prod.accela.com/gwinnett/Default.aspx' },
    ],
  },
  {
    id: 'cobb',
    name: 'Cobb County',
    county: 'Cobb',
    tier: 'arcgis',
    supportMode: 'live_arcgis',
    collectionMethod: 'ArcGIS REST API (Accela Residential Permits).',
    refreshCadence: 'Daily / Live API',
    arcgisQueryUrl:
      'https://gis.cobbcounty.gov/gisserver/rest/services/comdev/Accela_PermitsDashboard/MapServer/4/query',
    sourceLinks: [
      {
        label: 'Accela Residential Permits (ArcGIS)',
        url: 'https://gis.cobbcounty.gov/gisserver/rest/services/comdev/Accela_PermitsDashboard/MapServer/4/query',
      },
    ],
  },
  {
    id: 'dekalb',
    name: 'DeKalb County',
    county: 'DeKalb',
    tier: 'arcgis',
    supportMode: 'live_arcgis',
    collectionMethod: 'ArcGIS REST API (Building Permit Applications).',
    refreshCadence: 'Daily / Live API',
    arcgisQueryUrl:
      'https://dcgis.dekalbcountyga.gov/mapping/rest/services/Building_Permit_Applications/FeatureServer/0/query',
    sourceLinks: [
      {
        label: 'Building Permit Applications (ArcGIS)',
        url: 'https://dcgis.dekalbcountyga.gov/mapping/rest/services/Building_Permit_Applications/FeatureServer/0/query',
      },
    ],
  },
  {
    id: 'forsyth',
    name: 'Forsyth County',
    county: 'Forsyth',
    tier: 'arcgis',
    supportMode: 'live_arcgis',
    collectionMethod: 'ArcGIS REST API (EnerGov Building Permits, refreshed twice weekly).',
    refreshCadence: 'Twice Weekly',
    arcgisQueryUrl:
      'https://geo.forsythco.com/gis3/rest/services/Public_EnerGovPlans/Building_Permits/FeatureServer/0/query',
    sourceLinks: [
      {
        label: 'EnerGov Building Permits (Query)',
        url: 'https://geo.forsythco.com/gis3/rest/services/Public_EnerGovPlans/Building_Permits/FeatureServer/0/query',
      },
      {
        label: 'Building Permit FeatureServer',
        url: 'https://geo.forsythco.com/gis3/rest/services/Public_EnerGovPlans/Building_Permits/FeatureServer',
      },
    ],
  },
];

export interface PermitRecord {
  id: string;
  jurisdictionId: string;
  jurisdictionName: string;
  permitNumber: string;
  address: string;
  normalizedAddress: string;
  city?: string;
  state?: string;
  zip?: string;
  parcelId?: string;
  subdivision?: string;
  lot?: string;
  rawType: string;
  rawSubtype?: string;
  workDescription?: string;
  occupancyType?: string;
  categories: PermitCategory[];
  status: string;
  inspectionStatus?: string;
  appliedDate?: string | null;
  issuedDate?: string | null;
  finalInspectionDate?: string | null;
  coDate?: string | null;
  statusDate?: string | null;
  valuation?: number | null;
  sqft?: number | null;
  applicantName?: string;
  ownerName?: string;
  developerCompany?: string;
  contractorName?: string;
  contractorPhone?: string;
  contractorEmail?: string;
  isLuxuryCandidate?: boolean;
  luxuryReason?: string;
  sourceType: 'arcgis' | 'pdf' | 'html' | 'spreadsheet' | 'browser_worker';
  sourceUrl?: string;
  latitude?: number | null;
  longitude?: number | null;
  lastSeenAt: string;
  createdAt: string;
  updatedAt: string;
  rawAttributes?: Record<string, any>;
}

export interface PermitEvent {
  id: string;
  permitId: string;
  jurisdictionId: string;
  jurisdictionName: string;
  permitNumber: string;
  address: string;
  eventType:
    | 'Permit status changes'
    | 'Construction inspection records'
    | 'Final building inspections'
    | 'Certificates of occupancy'
    | 'New permit discovered';
  previousValue?: string | null;
  newValue: string;
  details?: string;
  occurredAt: string;
}

export interface ScrapeRunRecord {
  id: string;
  jurisdictionId: string;
  jurisdictionName: string;
  sourceType: string;
  status: 'success' | 'partial' | 'worker_required' | 'error';
  recordsFetched: number;
  recordsUpserted: number;
  eventsDetected: number;
  durationMs: number;
  message?: string;
  startedAt: string;
  finishedAt: string;
}

export interface JurisdictionConfigOverride {
  jurisdictionId: string;
  customArcgisUrl?: string;
  enabled?: boolean;
  updatedAt?: string;
}

export interface PieOverviewResponse {
  persistenceMode: 'supabase' | 'session_cache';
  workerConfigured: boolean;
  totalPermits: number;
  totalEvents: number;
  statusChangeCount: number;
  jurisdictions: Array<
    JurisdictionDefinition & {
      permitCount: number;
      lastRun: ScrapeRunRecord | null;
      customArcgisUrl?: string;
      enabled: boolean;
    }
  >;
}

export interface BuyerMatchCandidate {
  id: string;
  name: string;
  companyName?: string;
  phone?: string;
  email?: string;
}

export interface DeveloperBuyerMatch {
  buyerId: string;
  buyerName: string;
  companyName: string;
  matchType: 'Company' | 'Email' | 'Phone' | 'Contact Name';
  confidence: 'Exact' | 'Strong';
}

export interface DeveloperProfile {
  developerKey: string;
  displayName: string;
  companyName?: string;
  contractors: string[];
  applicants: string[];
  owners: string[];
  phones: string[];
  emails: string[];
  totalProjects: number;
  newConstructionCount: number;
  demolitionCount: number;
  landDisturbanceCount: number;
  coCount: number;
  luxuryCount: number;
  totalValuation: number;
  avgValuation: number | null;
  maxValuation: number | null;
  avgSqft: number | null;
  jurisdictions: string[];
  latestDate: string | null;
  permits: PermitRecord[];
  matchedBuyers: DeveloperBuyerMatch[];
}

export function normalizeAddressForMatch(addr: string | null | undefined): string {
  if (!addr) return '';
  return String(addr)
    .toUpperCase()
    .replace(/[.,#]/g, ' ')
    .replace(/\bSTREET\b/g, 'ST')
    .replace(/\bROAD\b/g, 'RD')
    .replace(/\bAVENUE\b/g, 'AVE')
    .replace(/\bDRIVE\b/g, 'DR')
    .replace(/\bLANE\b/g, 'LN')
    .replace(/\bCOURT\b/g, 'CT')
    .replace(/\bCIRCLE\b/g, 'CIR')
    .replace(/\bBOULEVARD\b/g, 'BLVD')
    .replace(/\bPARKWAY\b/g, 'PKWY')
    .replace(/\bPLACE\b/g, 'PL')
    .replace(/\bTERRACE\b/g, 'TER')
    .replace(/\bNORTH\b/g, 'N')
    .replace(/\bSOUTH\b/g, 'S')
    .replace(/\bEAST\b/g, 'E')
    .replace(/\bWEST\b/g, 'W')
    .replace(/\s+/g, ' ')
    .trim();
}

const ENTITY_SUFFIX_RE =
  /\b(LLC|L\.L\.C\.|INC|INCORPORATED|CORP|CORPORATION|CO|COMPANY|LTD|LIMITED|LP|LLP|PLLC|PC|OF\s+GEORGIA|GEORGIA|GA)\b/gi;

const COMPANY_HINT_RE =
  /\b(LLC|INC|CORP|LP|LLP|HOMES|HOMEBUILDERS|BUILDERS|BUILDING|CONSTRUCTION|CONTRACTING|CONTRACTOR|DEVELOPMENT|DEVELOPERS|PROPERTIES|PROPERTY|GROUP|HOLDINGS|VENTURES|CUSTOM|ESTATES|RESIDENTIAL|DESIGN|PARTNERS|CAPITAL|REALTY|ENTERPRISES|INVESTMENTS)\b/i;

export function normalizeEntityKey(name: string | null | undefined): string {
  if (!name) return '';
  return String(name)
    .toUpperCase()
    .replace(/&/g, ' AND ')
    .replace(ENTITY_SUFFIX_RE, ' ')
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePhoneDigits(phone: string | null | undefined): string {
  if (!phone) return '';
  const digits = String(phone).replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

function cleanText(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\s+/g, ' ').trim();
}

export function extractDeveloperFields(input: {
  contractorName?: string;
  applicantName?: string;
  ownerName?: string;
  developerCompany?: string;
  contractorPhone?: string;
  contractorEmail?: string;
  workDescription?: string;
  rawAttributes?: Record<string, any>;
}): {
  contractorName?: string;
  applicantName?: string;
  ownerName?: string;
  developerCompany?: string;
  contractorPhone?: string;
  contractorEmail?: string;
} {
  const raw = input.rawAttributes || {};
  let contractorName = cleanText(
    input.contractorName ||
      raw.contractorName ||
      raw.ContractorName ||
      raw.CONTRACTOR ||
      raw.Contractor ||
      raw.builder
  );
  let applicantName = cleanText(
    input.applicantName ||
      raw.applicantName ||
      raw.ApplicantName ||
      raw.USER_NameApplicant ||
      raw.Applicant ||
      raw.APPLICANT
  );
  let ownerName = cleanText(
    input.ownerName ||
      raw.ownerName ||
      raw.OwnerName ||
      raw.OWNER ||
      raw.Owner ||
      raw.PROPERTY_OWNER ||
      raw.Owner_Name
  );
  let developerCompany = cleanText(
    input.developerCompany ||
      raw.developerCompany ||
      raw.CompanyName ||
      raw.COMPANY ||
      raw.Firm
  );
  const contractorPhone = cleanText(
    input.contractorPhone ||
      raw.contractorPhone ||
      raw.primaryContactPhone ||
      raw.Phone ||
      raw.PHONE
  );
  const contractorEmail = cleanText(
    input.contractorEmail ||
      raw.contractorEmail ||
      raw.primaryContactEMailAddress ||
      raw.Email ||
      raw.EMAIL
  );

  // Extract builder/company hints from Alpharetta CASE_NAME ("Wexler Demo - Cole Construction") or project title
  const caseTitle = cleanText(raw.CASE_NAME || raw.Name || input.workDescription);
  if (caseTitle) {
    const dashParts = caseTitle.split(/\s+[-–—/]\s+/);
    for (const part of dashParts) {
      if (COMPANY_HINT_RE.test(part) && part.length >= 4 && part.length <= 70) {
        if (!developerCompany) developerCompany = part.trim();
        if (!contractorName) contractorName = part.trim();
      }
    }
    if (!ownerName && dashParts.length >= 2 && /\b(demo|res|new|house|home)\b/i.test(dashParts[0])) {
      const candidateOwner = dashParts[0]
        .replace(/\b(demo|demolition|new\s*construction|res|residential|house|home)\b/gi, '')
        .trim();
      if (candidateOwner.length >= 3 && candidateOwner.length <= 45) {
        ownerName = candidateOwner;
      }
    }
  }

  // Extract LLC / Builder company from applicant/contractor combined strings (e.g. "STARLIGHT HOMES GEORGIA, LLC JOE INGRAM")
  const candidates = [developerCompany, contractorName, applicantName, ownerName].filter(Boolean);
  if (!developerCompany) {
    for (const c of candidates) {
      const llcMatch = c.match(/^(.+?\b(?:LLC|L\.L\.C\.|INC\.?|CORP\.?|LP|LLP|LTD\.?))\b/i);
      if (llcMatch) {
        developerCompany = llcMatch[1].replace(/,\s*$/, '').trim();
        break;
      }
      if (COMPANY_HINT_RE.test(c)) {
        developerCompany = c;
        break;
      }
    }
  }

  // If DeKalb primaryContactType indicates Contractor vs Owner/Applicant, assign cleanly
  const contactType = cleanText(raw.primaryContactType).toLowerCase();
  const primaryContact = cleanText(raw.primaryContactName);
  if (primaryContact) {
    if (contactType.includes('owner') && !ownerName) ownerName = primaryContact;
    if (contactType.includes('applicant') && !applicantName) applicantName = primaryContact;
    if ((contactType.includes('contractor') || contactType.includes('builder')) && !contractorName) {
      contractorName = primaryContact;
    }
  }

  return {
    ...(contractorName ? { contractorName } : {}),
    ...(applicantName ? { applicantName } : {}),
    ...(ownerName ? { ownerName } : {}),
    ...(developerCompany ? { developerCompany } : {}),
    ...(contractorPhone ? { contractorPhone } : {}),
    ...(contractorEmail ? { contractorEmail } : {}),
  };
}

export function evaluateLuxuryInfillCandidate(input: {
  jurisdictionId: string;
  categories: PermitCategory[];
  valuation?: number | null;
  sqft?: number | null;
  rawType?: string;
  rawSubtype?: string;
  workDescription?: string;
  developerCompany?: string;
  contractorName?: string;
}): { isLuxuryCandidate: boolean; luxuryReason?: string } {
  const isNewRes = input.categories.includes('New residential single-family construction');
  const isDemo = input.categories.includes('Residential demolition');
  const isLand = input.categories.includes('Residential land disturbance');
  const val = input.valuation ?? 0;
  const sqft = input.sqft ?? 0;
  const text = [
    input.rawType,
    input.rawSubtype,
    input.workDescription,
    input.developerCompany,
    input.contractorName,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const isExplicitCommercial =
    /\b(commercial|retail|warehouse|office|industrial|hotel|hospital|school|restaurant|church|multifamily|multi-family|apartment)\b/.test(
      text
    ) && !/\b(residential|single[\s-]*family|sfd|new\s*home)\b/.test(text);

  if (isExplicitCommercial) {
    return { isLuxuryCandidate: false };
  }

  const reasons: string[] = [];
  if (val >= 500000 && (isNewRes || isDemo || isLand || /\b(res|single|home|house|dwelling|custom|estate)\b/.test(text))) {
    reasons.push(`Est. valuation >= $500k`);
  }
  if (sqft >= 3500 && (isNewRes || /\b(res|single|home|house|dwelling|new)\b/.test(text))) {
    reasons.push(`3,500+ sq ft`);
  }
  if (PRIME_INFILL_JURISDICTIONS.has(input.jurisdictionId) && (isNewRes || isDemo)) {
    reasons.push(isDemo ? 'Prime infill teardown' : 'Prime infill corridor');
  }
  if (/\b(custom\s*home|luxury|estate|infill|loudermilk|spec\s*home)\b/.test(text)) {
    reasons.push('Custom / luxury infill profile');
  }

  return {
    isLuxuryCandidate: reasons.length > 0,
    ...(reasons.length > 0 ? { luxuryReason: reasons.join(' · ') } : {}),
  };
}

export function getPermitDisplayDeveloper(permit: Partial<PermitRecord>): string {
  return (
    permit.developerCompany ||
    permit.contractorName ||
    permit.applicantName ||
    permit.ownerName ||
    ''
  );
}

export function computeDeveloperProfiles(
  permits: PermitRecord[],
  buyers: BuyerMatchCandidate[] = []
): DeveloperProfile[] {
  const groups = new Map<
    string,
    {
      displayName: string;
      companyName?: string;
      contractors: Set<string>;
      applicants: Set<string>;
      owners: Set<string>;
      phones: Set<string>;
      emails: Set<string>;
      permits: PermitRecord[];
      jurisdictions: Set<string>;
    }
  >();

  for (const permit of permits) {
    const primaryLabel = getPermitDisplayDeveloper(permit);
    const key = normalizeEntityKey(primaryLabel);
    if (!key) continue;

    let entry = groups.get(key);
    if (!entry) {
      entry = {
        displayName: primaryLabel,
        companyName: permit.developerCompany,
        contractors: new Set(),
        applicants: new Set(),
        owners: new Set(),
        phones: new Set(),
        emails: new Set(),
        permits: [],
        jurisdictions: new Set(),
      };
      groups.set(key, entry);
    }
    if (!entry.companyName && permit.developerCompany) {
      entry.companyName = permit.developerCompany;
      entry.displayName = permit.developerCompany;
    }
    if (permit.contractorName) entry.contractors.add(permit.contractorName);
    if (permit.applicantName) entry.applicants.add(permit.applicantName);
    if (permit.ownerName) entry.owners.add(permit.ownerName);
    if (permit.contractorPhone) entry.phones.add(permit.contractorPhone);
    if (permit.contractorEmail) entry.emails.add(permit.contractorEmail.toLowerCase());
    entry.permits.push(permit);
    entry.jurisdictions.add(permit.jurisdictionName);
  }

  // Pre-index Buyers for fast matching
  const indexedBuyers = buyers.map((b) => ({
    raw: b,
    companyKey: normalizeEntityKey(b.companyName),
    nameKey: normalizeEntityKey(b.name),
    phoneDigits: normalizePhoneDigits(b.phone),
    emailLower: cleanText(b.email).toLowerCase(),
  }));

  const profiles: DeveloperProfile[] = [];
  for (const [developerKey, g] of groups.entries()) {
    const entityKeys = new Set<string>([developerKey]);
    for (const c of g.contractors) {
      const k = normalizeEntityKey(c);
      if (k) entityKeys.add(k);
    }
    for (const a of g.applicants) {
      const k = normalizeEntityKey(a);
      if (k) entityKeys.add(k);
    }
    for (const o of g.owners) {
      const k = normalizeEntityKey(o);
      if (k) entityKeys.add(k);
    }

    const phoneSet = new Set(Array.from(g.phones).map(normalizePhoneDigits).filter(Boolean));
    const emailSet = new Set(Array.from(g.emails).filter(Boolean));

    const matchedBuyers: DeveloperBuyerMatch[] = [];
    for (const b of indexedBuyers) {
      let matchType: DeveloperBuyerMatch['matchType'] | null = null;
      let confidence: 'Exact' | 'Strong' = 'Exact';

      if (b.emailLower && emailSet.has(b.emailLower)) {
        matchType = 'Email';
      } else if (b.phoneDigits && phoneSet.has(b.phoneDigits)) {
        matchType = 'Phone';
      } else if (b.companyKey && b.companyKey.length >= 4) {
        for (const ek of entityKeys) {
          if (ek === b.companyKey) {
            matchType = 'Company';
            confidence = 'Exact';
            break;
          }
          if (ek.length >= 5 && (ek.includes(b.companyKey) || b.companyKey.includes(ek))) {
            matchType = 'Company';
            confidence = 'Strong';
            break;
          }
        }
      }
      if (!matchType && b.nameKey && b.nameKey.length >= 4) {
        for (const ek of entityKeys) {
          if (ek === b.nameKey) {
            matchType = 'Contact Name';
            confidence = 'Exact';
            break;
          }
        }
      }

      if (matchType) {
        matchedBuyers.push({
          buyerId: b.raw.id,
          buyerName: b.raw.name,
          companyName: b.raw.companyName || '',
          matchType,
          confidence,
        });
      }
    }

    let newConstructionCount = 0;
    let demolitionCount = 0;
    let landDisturbanceCount = 0;
    let coCount = 0;
    let luxuryCount = 0;
    let totalValuation = 0;
    let maxValuation: number | null = null;
    let valCount = 0;
    let sqftSum = 0;
    let sqftCount = 0;
    let latestDate: string | null = null;

    const sortedPermits = [...g.permits].sort((a, b) => {
      const da = a.issuedDate || a.appliedDate || a.statusDate || a.updatedAt;
      const db = b.issuedDate || b.appliedDate || b.statusDate || b.updatedAt;
      return db.localeCompare(da);
    });

    for (const p of sortedPermits) {
      if (p.categories.includes('New residential single-family construction')) newConstructionCount++;
      if (p.categories.includes('Residential demolition')) demolitionCount++;
      if (p.categories.includes('Residential land disturbance')) landDisturbanceCount++;
      if (p.categories.includes('Certificates of occupancy') || p.coDate) coCount++;
      if (p.isLuxuryCandidate) luxuryCount++;
      if (typeof p.valuation === 'number' && p.valuation > 0) {
        totalValuation += p.valuation;
        valCount++;
        if (maxValuation === null || p.valuation > maxValuation) maxValuation = p.valuation;
      }
      if (typeof p.sqft === 'number' && p.sqft > 0) {
        sqftSum += p.sqft;
        sqftCount++;
      }
      const d = p.issuedDate || p.appliedDate || p.statusDate;
      if (d && (!latestDate || d > latestDate)) latestDate = d;
    }

    profiles.push({
      developerKey,
      displayName: g.displayName,
      companyName: g.companyName,
      contractors: Array.from(g.contractors),
      applicants: Array.from(g.applicants),
      owners: Array.from(g.owners),
      phones: Array.from(g.phones),
      emails: Array.from(g.emails),
      totalProjects: sortedPermits.length,
      newConstructionCount,
      demolitionCount,
      landDisturbanceCount,
      coCount,
      luxuryCount,
      totalValuation,
      avgValuation: valCount > 0 ? Math.round(totalValuation / valCount) : null,
      maxValuation,
      avgSqft: sqftCount > 0 ? Math.round(sqftSum / sqftCount) : null,
      jurisdictions: Array.from(g.jurisdictions),
      latestDate,
      permits: sortedPermits,
      matchedBuyers,
    });
  }

  return profiles.sort((a, b) => {
    if (b.luxuryCount !== a.luxuryCount) return b.luxuryCount - a.luxuryCount;
    if (b.newConstructionCount !== a.newConstructionCount) {
      return b.newConstructionCount - a.newConstructionCount;
    }
    if (b.totalValuation !== a.totalValuation) return b.totalValuation - a.totalValuation;
    return b.totalProjects - a.totalProjects;
  });
}

export function classifyPermitCategories(input: {
  rawType?: string;
  rawSubtype?: string;
  workDescription?: string;
  occupancyType?: string;
  status?: string;
  inspectionStatus?: string;
  appliedDate?: string | null;
  issuedDate?: string | null;
  finalInspectionDate?: string | null;
  coDate?: string | null;
  hasStatusChange?: boolean;
}): PermitCategory[] {
  const cats = new Set<PermitCategory>();
  const text = [
    input.rawType,
    input.rawSubtype,
    input.workDescription,
    input.occupancyType,
    input.status,
    input.inspectionStatus,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const statusText = `${input.status || ''} ${input.inspectionStatus || ''}`.toLowerCase();

  const isResidential =
    /\b(res|residential|single[\s-]*family|sfd|sfr|1[\s-]*family|one[\s-]*family|detached|townhouse|dwelling|new home|house)\b/.test(
      text
    ) && !/\b(multi[\s-]*family|commercial only|non[\s-]*residential)\b/.test(text);

  // 1. New residential single-family construction
  if (
    (isResidential &&
      /\b(new\s*(construction|home|res|residential|build|building|house|dwelling|sfd|sfr)|single[\s-]*family|101|102)\b/.test(
        text
      ) &&
      !/\b(demo|demolition|alteration|remodel|addition|deck|porch|pool|fence|roof|electrical|plumbing|mechanical|hvac)\b/.test(
        text
      )) ||
    /\b(new\s*single[\s-]*family|new\s*home|sfd\s*new|101\s*-?\s*single)\b/.test(text)
  ) {
    cats.add('New residential single-family construction');
  }

  // 2. Residential demolition
  if (
    /\b(demo|demolition|raze|tear[\s-]*down)\b/.test(text) &&
    (isResidential || !/\bcommercial\b/.test(text))
  ) {
    cats.add('Residential demolition');
  }

  // 3. Residential land disturbance
  if (
    /\b(land[\s-]*disturbance|ldp|grading|site[\s-]*work|clearing|erosion|soil|excavation|stormwater|tree\s*removal)\b/.test(
      text
    ) &&
    (isResidential || !/\bcommercial\b/.test(text))
  ) {
    cats.add('Residential land disturbance');
  }

  // 4. Building permit applications
  if (
    input.appliedDate ||
    /\b(applied|application|submitted|pending|under\s*review|in\s*review|received|intake|plan\s*check)\b/.test(
      statusText
    ) ||
    /\bapplication\b/.test(text)
  ) {
    cats.add('Building permit applications');
  }

  // 5. Issued building permits
  if (
    input.issuedDate ||
    /\b(issued|active|approved|in\s*progress|open)\b/.test(statusText)
  ) {
    cats.add('Issued building permits');
  }

  // 6. Construction inspection records
  if (
    input.inspectionStatus ||
    /\b(inspect|inspection|framing|rough|footing|slab|foundation|passed|failed|scheduled)\b/.test(text)
  ) {
    cats.add('Construction inspection records');
  }

  // 7. Final building inspections
  if (
    input.finalInspectionDate ||
    /\b(final\s*(inspection|ed|building)|finaled|complete|closed)\b/.test(statusText) ||
    /\bfinal\s*inspection\b/.test(text)
  ) {
    cats.add('Final building inspections');
  }

  // 8. Certificates of occupancy
  if (
    input.coDate ||
    /\b(certificate\s*of\s*occupancy|c\/o|c\.o\.|coo\b|\bco\s*issued|\btemp\s*co\b)\b/.test(text)
  ) {
    cats.add('Certificates of occupancy');
  }

  // 9. Permit status changes
  if (input.hasStatusChange) {
    cats.add('Permit status changes');
  }

  if (cats.size === 0) {
    if (/\b(issued)\b/.test(statusText)) {
      cats.add('Issued building permits');
    } else {
      cats.add('Building permit applications');
    }
  }

  return Array.from(cats);
}
