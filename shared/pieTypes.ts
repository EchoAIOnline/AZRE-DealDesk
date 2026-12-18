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
  /** Source-specific freshness threshold: days behind before marked lagging */
  warnLagDays?: number;
  /** Source-specific freshness threshold: days behind before marked stale */
  staleLagDays?: number;
  /** ArcGIS date field used for date-window partitioning */
  dateFilterField?: string;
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
    collectionMethod: 'ArcGIS REST API (live building_permit_featureLayer/0, rolling 2024–2026 permits) + optional Accela worker.',
    refreshCadence: 'Daily / Live API',
    arcgisQueryUrl:
      'https://services5.arcgis.com/5RxyIIJ9boPdptdo/ArcGIS/rest/services/building_permit_featureLayer/FeatureServer/0/query',
    portalUrl: 'https://aca-prod.accela.com/ATLANTA_GA/customization/common/home.aspx',
    notes: 'Updated to building_permit_featureLayer/0 (39k+ records, live through Nov 2026). Legacy Building_Permit_Tracker/2 stopped Nov 2024.',
    sourceLinks: [
      {
        label: 'Building Permits Live Layer (ArcGIS)',
        url: 'https://services5.arcgis.com/5RxyIIJ9boPdptdo/ArcGIS/rest/services/building_permit_featureLayer/FeatureServer/0',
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
    notes: 'City GIS REST (gis.brookhavenga.gov) exposes Parcels, Address Points, and Code Enforcement only — no public building permit FeatureServer found. Use worker/CSV import or paste a discovered endpoint.',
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
    notes: 'Includes OwnerName, PrimaryContractor, Valuation, and COSignedDate. Public Permits_Portal/42 stopped updating Sep 2024; newer permits require CityView worker/import.',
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
    notes: 'Historical ArcGIS Building_Permits ends Oct 2020 (newest monthly layer Nov 2021). Current permits require BS&A worker or CSV/XLSX import.',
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
    notes: 'Official Monthly Reports PDF page ends at July 2023; newer permits require SagesGov worker or CSV/XLSX import.',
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
    collectionMethod: 'Live HTML extraction (Cherokee Status BD/DE/ER forms with separated Contractor, Applicant, and Owner).',
    refreshCadence: 'Daily',
    portalUrl: 'https://www.cherokeecountyga.gov/cherokeestatus/permit-applications.php',
    notes: 'Collects live Building (BD), Demolition (DE), and Erosion Control (ER) applications directly from Cherokee Status.',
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

export type PermitValidationFlagCode =
  | 'applied_after_issued'
  | 'sentinel_date_ignored'
  | 'multifamily_or_apt'
  | 'commercial_or_non_res'
  | 'trade_permit_not_new_build'
  | 'lot_action_not_new_build'
  | 'abnormal_valuation'
  | 'abnormal_sqft'
  | 'missing_parties'
  | 'missing_address_or_parcel'
  | 'stale_dataset';

export interface PermitValidationFlag {
  code: PermitValidationFlagCode;
  severity: 'error' | 'warning' | 'info';
  message: string;
}

export type PermitReviewStatus = 'qualified' | 'flagged' | 'excluded';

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
  neighborhood?: string;
  parcelId?: string;
  parentParcelId?: string;
  unitIdentifier?: string;
  projectPhase?: string;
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
  /** Construction cost / permit declared valuation ONLY (distinct from land & resale) */
  valuation?: number | null;
  /** Tax assessor / parcel land value (separate from construction valuation) */
  assessedLandValue?: number | null;
  /** Tax assessor / parcel building value (separate from construction valuation) */
  assessedBuildingValue?: number | null;
  /** Tax assessor / parcel total FMV (separate from finished home sale price) */
  assessedTotalValue?: number | null;
  /** Land area in sq ft if reported by parcel assessor */
  landSqft?: number | null;
  /** Recorded land acquisition price (only when verified from deed/sale record) */
  landAcquisitionPrice?: number | null;
  /** Recorded land acquisition date */
  landAcquisitionDate?: string | null;
  /** Finished home resale price (only when verified from sale record) */
  salePrice?: number | null;
  /** Finished home resale date */
  saleDate?: string | null;
  sqft?: number | null;
  /** Separated project parties — never automatically conflate contractor/applicant with developer */
  applicantName?: string;
  ownerName?: string;
  developerCompany?: string;
  contractorName?: string;
  architectName?: string;
  contractorPhone?: string;
  contractorEmail?: string;
  isLuxuryCandidate?: boolean;
  luxuryReason?: string;
  reviewStatus?: PermitReviewStatus;
  validationFlags?: PermitValidationFlag[];
  correctionNotes?: string[];
  projectKey?: string;
  sourceType: 'arcgis' | 'pdf' | 'html' | 'spreadsheet' | 'browser_worker';
  sourceUrl?: string;
  latitude?: number | null;
  longitude?: number | null;
  lastSeenAt: string;
  createdAt: string;
  updatedAt: string;
  rawAttributes?: Record<string, any>;
}

export type ProjectLifecycleStage =
  | 'land_acquisition'
  | 'demolition'
  | 'land_disturbance'
  | 'new_construction'
  | 'inspections'
  | 'co_issued'
  | 'resale'
  | 'other';

export interface DevelopmentProject {
  projectKey: string;
  jurisdictionId: string;
  jurisdictionName: string;
  baseAddress: string;
  parcelId?: string;
  parentParcelId?: string;
  unitIdentifier?: string;
  projectPhase?: string;
  city?: string;
  zip?: string;
  neighborhood?: string;
  subdivision?: string;
  stage: ProjectLifecycleStage;
  stagesCompleted: ProjectLifecycleStage[];
  permitCount: number;
  permits: PermitRecord[];
  ownerName?: string;
  developerCompany?: string;
  contractorName?: string;
  applicantName?: string;
  architectName?: string;
  landAcquisitionPrice: number | null;
  landAcquisitionDate: string | null;
  constructionValuation: number | null;
  assessedLandValue: number | null;
  assessedBuildingValue: number | null;
  assessedTotalValue: number | null;
  salePrice: number | null;
  saleDate: string | null;
  sqft: number | null;
  firstDate: string | null;
  latestDate: string | null;
  timelineDays: number | null;
  isActive: boolean;
  isCompleted: boolean;
  isLuxuryCandidate: boolean;
  reviewStatus: PermitReviewStatus;
  validationFlags: PermitValidationFlag[];
  sourceUrls: string[];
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
  pagesFetched?: number;
  exhaustedDateRange?: boolean;
  dateRangeDays?: number;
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

export type FreshnessStatus = 'live' | 'lagging' | 'stale' | 'no_data';

export interface JurisdictionHealthStats {
  lastCollectionAt: string | null;
  lastSuccessAt: string | null;
  latestSourceRecordDate: string | null;
  sourceAgeDays: number | null;
  collectionAgeDays: number | null;
  freshnessStatus: FreshnessStatus;
  warnLagDays: number;
  staleLagDays: number;
  exhaustedDateRange: boolean | null;
  pagesFetched: number | null;
  recordsRetrieved: number;
  earliestPermitDate: string | null;
  latestPermitDate: string | null;
  failedRunCount: number;
  completenessAddressPct: number;
  completenessParcelPct: number;
  completenessPartyPct: number;
  completenessValuationPct: number;
  completenessCoordsPct: number;
  flaggedCount: number;
  isDatasetStale: boolean;
}

export type DeedTransactionType =
  | 'arms_length'
  | 'quitclaim'
  | 'related_party'
  | 'corrective'
  | 'tax_deed'
  | 'foreclosure'
  | 'gift_estate'
  | 'unknown';

export type DeedRole = 'acquisition' | 'resale' | 'transfer' | 'unknown';

export interface DeedRecord {
  id: string;
  jurisdictionId: string;
  jurisdictionName?: string;
  parcelId: string;
  address: string;
  normalizedAddress: string;
  instrumentNumber: string;
  deedType: string;
  transactionType: DeedTransactionType;
  isArmsLength: boolean;
  grantor: string;
  grantee: string;
  recordingDate?: string | null;
  saleDate?: string | null;
  salePrice?: number | null;
  role: DeedRole;
  sourceName?: string;
  sourceUrl?: string;
  verificationStatus: 'verified' | 'imported' | 'unverified';
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface OwnershipChainSummary {
  parcelId: string;
  address: string;
  preDevelopmentOwner: string | null;
  acquiringDeveloper: string | null;
  acquisitionDate: string | null;
  acquisitionPrice: number | null;
  acquisitionIsArmsLength: boolean;
  incomingDeedInstrument: string | null;
  incomingDeedType: string | null;
  permitCount: number;
  firstPermitDate: string | null;
  coDate: string | null;
  outgoingDeedInstrument: string | null;
  outgoingDeedType: string | null;
  completedSaleDate: string | null;
  completedSalePrice: number | null;
  completedSaleBuyer: string | null;
  completedSaleIsArmsLength: boolean;
  verifiedTimelineDays: number | null;
  deeds: DeedRecord[];
  nonArmsLengthTransfers: DeedRecord[];
  timelineMilestones: Array<{
    date: string;
    label: string;
    detail: string;
    kind: 'deed' | 'permit' | 'inspection' | 'co' | 'sale' | 'transfer';
  }>;
}

export type DeveloperLifecycleStatus =
  | 'identified_developer'
  | 'verified_developer'
  | 'prospective_buyer'
  | 'eligible_buyer';

export interface DeveloperReviewItem {
  id: string;
  developerKey: string;
  developerName: string;
  lifecycleStatus: DeveloperLifecycleStatus;
  status: 'pending' | 'approved' | 'rejected';
  associatedLlcs: string[];
  principals: string[];
  matchedBuyerId?: string | null;
  matchedBuyerName?: string | null;
  suggestedProjects: Array<{
    projectKey: string;
    address: string;
    parcelId?: string;
    jurisdictionId: string;
    permitNumber?: string;
    role?: string;
  }>;
  missingContactFields: string[];
  missingCriteriaFields: string[];
  evidence: string[];
  notes?: string;
  submittedBy?: string;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface JurisdictionFreshnessThreshold {
  warnLagDays: number;
  staleLagDays: number;
  dateFilterField?: string;
}

export const JURISDICTION_FRESHNESS_THRESHOLDS: Record<string, JurisdictionFreshnessThreshold> = {
  atlanta: { warnLagDays: 5, staleLagDays: 14, dateFilterField: 'StatusDate' },
  brookhaven: { warnLagDays: 5, staleLagDays: 14 },
  'sandy-springs': { warnLagDays: 7, staleLagDays: 21 },
  milton: { warnLagDays: 10, staleLagDays: 30, dateFilterField: 'IssuedDate' },
  alpharetta: { warnLagDays: 5, staleLagDays: 14, dateFilterField: 'DATE_ENTERED' },
  dunwoody: { warnLagDays: 7, staleLagDays: 21 },
  'johns-creek': { warnLagDays: 7, staleLagDays: 21, dateFilterField: 'ISSUE_DATE' },
  marietta: { warnLagDays: 7, staleLagDays: 21 },
  'peachtree-corners': { warnLagDays: 14, staleLagDays: 45, dateFilterField: 'USER_DateIssued' },
  'south-fulton': { warnLagDays: 45, staleLagDays: 75 },
  douglasville: { warnLagDays: 45, staleLagDays: 75 },
  cherokee: { warnLagDays: 7, staleLagDays: 21 },
  gwinnett: { warnLagDays: 10, staleLagDays: 21 },
  cobb: { warnLagDays: 5, staleLagDays: 14, dateFilterField: 'DateIssued' },
  dekalb: { warnLagDays: 5, staleLagDays: 14, dateFilterField: 'lastModifiedDateTime' },
  forsyth: { warnLagDays: 7, staleLagDays: 14, dateFilterField: 'IssueDate' },
};

export function getJurisdictionFreshnessThresholds(jurisdictionId: string): JurisdictionFreshnessThreshold {
  return JURISDICTION_FRESHNESS_THRESHOLDS[jurisdictionId] || { warnLagDays: 14, staleLagDays: 30 };
}

export function evaluateSourceFreshness(
  jurisdictionId: string,
  latestSourceRecordDate: string | null,
  lastCollectionAt: string | null
): {
  sourceAgeDays: number | null;
  collectionAgeDays: number | null;
  freshnessStatus: FreshnessStatus;
  warnLagDays: number;
  staleLagDays: number;
} {
  const { warnLagDays, staleLagDays } = getJurisdictionFreshnessThresholds(jurisdictionId);
  const nowMs = Date.now();
  const daysSince = (iso: string | null): number | null => {
    if (!iso) return null;
    const ms = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).getTime();
    if (Number.isNaN(ms)) return null;
    // Clamp minor future clock skew to 0
    return Math.max(0, Math.floor((nowMs - ms) / 86400000));
  };
  const sourceAgeDays = daysSince(latestSourceRecordDate);
  const collectionAgeDays = daysSince(lastCollectionAt);

  if (sourceAgeDays === null) {
    return { sourceAgeDays: null, collectionAgeDays, freshnessStatus: 'no_data', warnLagDays, staleLagDays };
  }
  if (sourceAgeDays >= staleLagDays) {
    return { sourceAgeDays, collectionAgeDays, freshnessStatus: 'stale', warnLagDays, staleLagDays };
  }
  if (sourceAgeDays >= warnLagDays) {
    return { sourceAgeDays, collectionAgeDays, freshnessStatus: 'lagging', warnLagDays, staleLagDays };
  }
  return { sourceAgeDays, collectionAgeDays, freshnessStatus: 'live', warnLagDays, staleLagDays };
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
      health?: JurisdictionHealthStats;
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
  confidence: 'Exact' | 'Strong' | 'Review';
  requiresReview: boolean;
  evidence: string[];
  matchedPartyRole?: 'Developer' | 'Owner' | 'Contractor' | 'Applicant' | 'Architect' | 'Contact';
  matchedValue?: string;
}

export interface DeveloperProfile {
  developerKey: string;
  displayName: string;
  companyName?: string;
  associatedLlcs: string[];
  principals: string[];
  contractors: string[];
  applicants: string[];
  owners: string[];
  architects: string[];
  phones: string[];
  emails: string[];
  /** Deduplicated project count (multiple permits on same parcel/address grouped as 1 project) */
  totalProjects: number;
  /** Raw permit count underlying those projects */
  totalPermits: number;
  activeProjectsCount: number;
  completedProjectsCount: number;
  newConstructionCount: number;
  demolitionCount: number;
  landDisturbanceCount: number;
  coCount: number;
  luxuryCount: number;
  flaggedCount: number;
  /** Construction valuation sum across projects (distinct from land & resale) */
  totalValuation: number;
  avgValuation: number | null;
  maxValuation: number | null;
  avgSqft: number | null;
  landAcquisitions: Array<{ address: string; price: number; date: string | null }>;
  completedSalePrices: Array<{ address: string; price: number; date: string | null }>;
  avgDevelopmentTimelineDays: number | null;
  mostRecentAcquisitionDate: string | null;
  jurisdictions: string[];
  zipBreakdown: Array<{ key: string; count: number }>;
  cityBreakdown: Array<{ key: string; count: number }>;
  neighborhoodBreakdown: Array<{ key: string; count: number }>;
  latestDate: string | null;
  lastVerifiedAt: string;
  sourceLinks: string[];
  projects: DevelopmentProject[];
  permits: PermitRecord[];
  matchedBuyers: DeveloperBuyerMatch[];
  verifiedMatchCount: number;
  reviewMatchCount: number;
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

export function stripUnitDesignator(addr: string | null | undefined): string {
  if (!addr) return '';
  return String(addr)
    .replace(/\s+(?:APT|APARTMENT|UNIT|STE|SUITE|BLDG|BUILDING|FL|FLOOR|RM|ROOM)\s*[A-Z0-9-]+$/i, '')
    .replace(/\s+#\s*[A-Z0-9-]+$/i, '')
    .trim();
}

const ENTITY_SUFFIX_RE =
  /\b(LLC|L\.L\.C\.|INC|INCORPORATED|CORP|CORPORATION|CO|COMPANY|LTD|LIMITED|LP|LLP|PLLC|PC|TRUST|ESTATE|OF\s+GEORGIA|GEORGIA|GA)\b/gi;

// Generic industry, classification, and filler words that can NEVER establish a match on their own
const GENERIC_ENTITY_WORDS = new Set([
  'RESIDENTIAL',
  'COMMERCIAL',
  'CONSTRUCTION',
  'CONSTRUCT',
  'CONSTRUCTORS',
  'HOMES',
  'HOME',
  'HOMEBUILDER',
  'HOMEBUILDERS',
  'BUILDER',
  'BUILDERS',
  'BUILD',
  'BUILDING',
  'CONTRACTING',
  'CONTRACTOR',
  'CONTRACTORS',
  'DEVELOPMENT',
  'DEVELOPMENTS',
  'DEVELOPER',
  'DEVELOPERS',
  'DEV',
  'PROPERTIES',
  'PROPERTY',
  'REAL',
  'ESTATE',
  'ESTATES',
  'REALTY',
  'GROUP',
  'HOLDING',
  'HOLDINGS',
  'VENTURE',
  'VENTURES',
  'CUSTOM',
  'LUXURY',
  'MODERN',
  'DESIGN',
  'DESIGNS',
  'DESIGNER',
  'ARCHITECT',
  'ARCHITECTURE',
  'ARCHITECTURAL',
  'ENGINEERING',
  'ENGINEERS',
  'PARTNER',
  'PARTNERS',
  'CAPITAL',
  'ENTERPRISE',
  'ENTERPRISES',
  'INVESTMENT',
  'INVESTMENTS',
  'INVESTORS',
  'MANAGEMENT',
  'SERVICES',
  'SERVICE',
  'SOLUTIONS',
  'ASSOCIATES',
  'CONSULTING',
  'CONSULTANTS',
  'PROJECT',
  'PROJECTS',
  'LIVING',
  'HOUSING',
  'URBAN',
  'METRO',
  'NORTH',
  'SOUTH',
  'EAST',
  'WEST',
  'ATLANTA',
  'GEORGIA',
  'COUNTY',
  'CITY',
  'USA',
  'REMODEL',
  'REMODELING',
  'RENOVATION',
  'RENOVATIONS',
  'ADDITION',
  'ADDITIONS',
  'ALTERATION',
  'ALTERATIONS',
  'ELECTRICAL',
  'PLUMBING',
  'MECHANICAL',
  'HVAC',
  'ROOFING',
  'DECK',
  'POOL',
  'FENCE',
  'TRADE',
  'PERMIT',
  'PERMITS',
  'APPLICATION',
  'SINGLE',
  'FAMILY',
  'MULTI',
  'MULTIFAMILY',
  'TOWNHOUSE',
  'APARTMENT',
  'NEW',
  'GENERAL',
  'THE',
  'AND',
  'FOR',
  'OF',
  'IN',
  'AT',
  'TO',
  'BY',
  'LLC',
  'INC',
  'CORP',
  'CO',
  'COMPANY',
  'LTD',
  'LP',
  'LLP',
  'PLLC',
  'PC',
  'GA',
  'UNKNOWN',
  'NONE',
  'OWNER',
  'APPLICANT',
  'HOMEOWNER',
  'SELF',
  'TBD',
  'NA',
  'N/A',
]);

// Explicit legal suffix pattern (safe for company-name extraction)
const LEGAL_SUFFIX_RE = /\b(LLC|L\.L\.C\.|INC\.?|INCORPORATED|CORP\.?|CORPORATION|LTD\.?|LP|LLP|PLLC)\b/i;

// Permit classification / scope phrases that must NEVER be mistaken for a party/company name
const PERMIT_CLASSIFICATION_RE =
  /^(residential|commercial|single[\s-]*family|multi[\s-]*family|apartment|townhouse|mixed[\s-]*use|new\s*construction|new\s*home|new\s*build|remodel|renovation|addition|alteration|demolition|demo|land\s*disturbance|electrical|plumbing|mechanical|hvac|roof|roofing|deck|pool|fence|sign|trade(\s*permit)?|building(\s*permit)?(\s*\(residential\))?|other|unknown|n\/a|none|tbd|self|owner|homeowner)(\s*[/\-–—&]\s*(residential|commercial|remodel|renovation|addition|alteration|trade(\s*permit)?|new|repair|permit|misc|other|electrical|plumbing|mechanical|hvac))*$/i;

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

export function getDistinctiveTokens(name: string | null | undefined): string[] {
  const key = normalizeEntityKey(name);
  if (!key) return [];
  return Array.from(
    new Set(
      key
        .split(/\s+/)
        .filter((tok) => tok.length >= 2 && !GENERIC_ENTITY_WORDS.has(tok) && !/^\d+$/.test(tok))
    )
  );
}

// Scope/comment sentences accidentally saved into party fields (e.g. DeKalb comments leak)
const SCOPE_SENTENCE_RE =
  /\b(repair\s+on|service\s+line|customers?\s+property|under\s+(?:permit\s*)?#?\d{5,}|new\s+residential\s+(?:plumbing|electrical|mechanical|hvac)|replace\s+existing|install\s+new|water\s+heater|sewer\s+line|demo\s+existing|per\s+plans|lot\s+combination|lot\s+split|replat|boundary\s+line|subdivision\s+plat|change\s+out|panel\s+upgrade|scope\s+of\s+work)\b/i;

export function isScopeOrDescriptionText(name: string | null | undefined): boolean {
  if (!name) return false;
  const cleaned = cleanText(name);
  if (!cleaned) return false;
  if (SCOPE_SENTENCE_RE.test(cleaned)) return true;
  // Long lowercase sentence fragments without a legal suffix are almost always comments/notes
  const words = cleaned.split(/\s+/);
  if (words.length >= 6 && !LEGAL_SUFFIX_RE.test(cleaned) && /^[a-z]/.test(cleaned)) return true;
  if (words.length >= 9 && !LEGAL_SUFFIX_RE.test(cleaned)) return true;
  return false;
}

export function isGenericOrInvalidEntityName(name: string | null | undefined): boolean {
  if (!name) return true;
  const cleaned = cleanText(name);
  if (!cleaned || cleaned.length < 3) return true;
  if (PERMIT_CLASSIFICATION_RE.test(cleaned)) return true;
  if (isScopeOrDescriptionText(cleaned)) return true;
  // Reject strings made solely of generic words, legal suffixes, numbers, or punctuation
  const distinctive = getDistinctiveTokens(cleaned);
  return distinctive.length === 0;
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

function cleanPartyName(val: unknown): string {
  const s = cleanText(val);
  if (!s || isGenericOrInvalidEntityName(s)) return '';
  return s;
}

/** Reject sentinel / placeholder dates such as DeKalb's 2001-01-01 (978307200000) */
export function isSentinelOrInvalidDate(dateStr: string | null | undefined): boolean {
  if (!dateStr) return false;
  const iso = String(dateStr).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return true;
  if (iso <= '2002-01-01') return true;
  if (iso === '1970-01-01' || iso === '1900-01-01' || iso === '2099-12-31') return true;
  return false;
}

export function extractDeveloperFields(input: {
  contractorName?: string;
  applicantName?: string;
  ownerName?: string;
  developerCompany?: string;
  architectName?: string;
  contractorPhone?: string;
  contractorEmail?: string;
  workDescription?: string;
  rawAttributes?: Record<string, any>;
}): {
  contractorName?: string;
  applicantName?: string;
  ownerName?: string;
  developerCompany?: string;
  architectName?: string;
  contractorPhone?: string;
  contractorEmail?: string;
} {
  const raw = input.rawAttributes || {};
  // Strictly read actual party fields — NEVER scan workDescription or PermitClassDescription for company hints
  let contractorName = cleanPartyName(
    input.contractorName ||
      raw.contractorName ||
      raw.ContractorName ||
      raw.PrimaryContractor ||
      raw.CONTRACTOR ||
      raw.Contractor ||
      raw.builder
  );
  let applicantName = cleanPartyName(
    input.applicantName ||
      raw.applicantName ||
      raw.ApplicantName ||
      raw.USER_NameApplicant ||
      raw.Applicant ||
      raw.APPLICANT
  );
  let ownerName = cleanPartyName(
    input.ownerName ||
      raw.ownerName ||
      raw.OwnerName ||
      raw.OWNER ||
      raw.Owner ||
      raw.PROPERTY_OWNER ||
      raw.Owner_Name ||
      raw.OWNER_NAM1
  );
  let developerCompany = cleanPartyName(
    input.developerCompany ||
      raw.developerCompany ||
      raw.CompanyName ||
      raw.COMPANY ||
      raw.Firm
  );
  const architectName = cleanPartyName(
    input.architectName ||
      raw.architectName ||
      raw.ArchitectName ||
      raw.ARCHITECT ||
      raw.Architect ||
      raw.Designer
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

  // DeKalb primaryContactType: numeric "2" = Contractor/Tradesman, "4"/unknown = Applicant/Primary Contact.
  // NEVER auto-promote a contractor or permit applicant to developerCompany!
  const contactType = cleanText(raw.primaryContactType).toLowerCase();
  const primaryContact = cleanPartyName(raw.primaryContactName);
  if (primaryContact) {
    if (contactType.includes('owner') && !ownerName) {
      ownerName = primaryContact;
    } else if (contactType.includes('architect') || contactType.includes('design')) {
      // handled above if empty
    } else if (
      (contactType === '2' || contactType.includes('contractor') || contactType.includes('builder')) &&
      !contractorName
    ) {
      contractorName = primaryContact;
    } else if (!applicantName) {
      // Numeric/unknown contact types (e.g., DeKalb type "4") are recorded as Applicant only
      applicantName = primaryContact;
    }
  }

  // Alpharetta CASE_NAME ONLY: allow legal-entity extraction when explicitly delimited by " - " (e.g. "Wexler Demo - Cole Construction LLC")
  const caseNameRaw = cleanText(raw.CASE_NAME);
  if (caseNameRaw && /\s+[-–—]\s+/.test(caseNameRaw)) {
    const parts = caseNameRaw.split(/\s+[-–—]\s+/);
    const tail = parts[parts.length - 1]?.trim();
    if (tail && LEGAL_SUFFIX_RE.test(tail) && !isGenericOrInvalidEntityName(tail) && tail.length <= 70) {
      if (!contractorName) contractorName = tail;
    }
  }

  // Only promote an explicit legal entity (LLC/INC/CORP/LP/LLP/PLLC) from OWNER or DEVELOPER fields to developerCompany.
  // Never promote a contractor or permit applicant alone to economic developer!
  if (!developerCompany && ownerName && LEGAL_SUFFIX_RE.test(ownerName)) {
    const llcMatch = ownerName.match(/^(.+?\b(?:LLC|L\.L\.C\.|INC\.?|CORP\.?|LP|LLP|PLLC|LTD\.?))\b/i);
    const candidate = llcMatch ? llcMatch[1].replace(/,\s*$/, '').trim() : ownerName;
    if (!isGenericOrInvalidEntityName(candidate)) {
      developerCompany = candidate;
    }
  }

  // Final safety guard: strip any generic classification leaked from previously saved DB rows
  if (developerCompany && isGenericOrInvalidEntityName(developerCompany)) developerCompany = '';
  if (contractorName && isGenericOrInvalidEntityName(contractorName)) contractorName = '';
  if (applicantName && isGenericOrInvalidEntityName(applicantName)) applicantName = '';
  if (ownerName && isGenericOrInvalidEntityName(ownerName)) ownerName = '';

  return {
    ...(contractorName ? { contractorName } : {}),
    ...(applicantName ? { applicantName } : {}),
    ...(ownerName ? { ownerName } : {}),
    ...(developerCompany ? { developerCompany } : {}),
    ...(architectName ? { architectName } : {}),
    ...(contractorPhone ? { contractorPhone } : {}),
    ...(contractorEmail ? { contractorEmail } : {}),
  };
}

const MULTIFAMILY_APT_RE =
  /\b(apartment|apartments|apt\.?\s*\d|multi[\s-]*family|multifamily|condominium|condo|duplex|triplex|fourplex|quadplex|mixed[\s-]*use|dormitory|assisted\s*living|nursing\s*home|5\s+parcels|multiple\s+parcels|dedicated\s+row)\b/i;

const COMMERCIAL_NON_RES_RE =
  /\b(commercial|retail|warehouse|office|industrial|hotel|motel|hospital|school|restaurant|church|business|tenant\s*(?:finish|improvement|buildout)|strip\s*center|shopping|storefront|gas\s*station|daycare|clinic|medical\s*office|water\s*meter)\b/i;

const TRADE_PERMIT_RE =
  /\b(electrical|plumbing|mechanical|hvac|trade\s*permit|roof|roofing|re-?roof|deck|porch|pool|spa|fence|retaining\s*wall|sign|solar|generator|window|siding|water\s*heater|boiler|gas\s*line|sprinkler)\b/i;

const LOT_ACTION_RE =
  /\b(lot\s*combination|lot\s*split|lot\s*consolidation|replat|re-?plat|subdivision\s*plat|plat\s*approval|boundary\s*line|minor\s*plat|major\s*plat|exempt\s*plat)\b/i;

export function validatePermitRecord(input: {
  address?: string;
  parcelId?: string;
  rawType?: string;
  rawSubtype?: string;
  workDescription?: string;
  occupancyType?: string;
  categories: PermitCategory[];
  appliedDate?: string | null;
  issuedDate?: string | null;
  finalInspectionDate?: string | null;
  coDate?: string | null;
  valuation?: number | null;
  sqft?: number | null;
  developerCompany?: string;
  ownerName?: string;
  contractorName?: string;
  applicantName?: string;
  rawAttributes?: Record<string, any>;
}): {
  reviewStatus: PermitReviewStatus;
  validationFlags: PermitValidationFlag[];
} {
  const flags: PermitValidationFlag[] = [];
  const raw = input.rawAttributes || {};
  const text = [
    input.address,
    input.rawType,
    input.rawSubtype,
    input.workDescription,
    input.occupancyType,
    raw.location,
    raw.applicationName,
    raw.OccupancyTypeDescription,
    raw.WorkTypeDescription,
    raw.PermitClass,
  ]
    .filter(Boolean)
    .join(' ');

  // 1. Sentinel dates detected in raw attributes (e.g. DeKalb 2001-01-01 temp CO)
  if (
    raw.temporaryCOOIssuedDateTime &&
    String(raw.temporaryCOOIssuedDateTime) === '978307200000'
  ) {
    flags.push({
      code: 'sentinel_date_ignored',
      severity: 'info',
      message: 'Ignored source placeholder temporary CO date (2001-01-01).',
    });
  }

  // 2. Application date after issuance date (compare calendar days YYYY-MM-DD so same-day UTC offsets don't false-flag)
  const applied = input.appliedDate ? String(input.appliedDate).slice(0, 10) : null;
  const issued = input.issuedDate ? String(input.issuedDate).slice(0, 10) : null;
  if (applied && issued && applied > issued) {
    flags.push({
      code: 'applied_after_issued',
      severity: 'error',
      message: `Application date (${applied}) is after issuance date (${issued}). Verify source revision history.`,
    });
  }

  // 3. Multifamily / apartment / mixed-use / unit-level address check
  const isSingleFamilyClaimed = input.categories.includes('New residential single-family construction');
  const hasUnitOrMulti = MULTIFAMILY_APT_RE.test(text);
  const hasTownhouseComplex =
    /\btownhouse\b/i.test(input.occupancyType || '') &&
    ((input.valuation ?? 0) >= 5_000_000 || /\b(revision|phase|ph\s*\d|parcels|row|park)\b/i.test(text));
  if (hasUnitOrMulti || hasTownhouseComplex) {
    flags.push({
      code: 'multifamily_or_apt',
      severity: 'error',
      message: hasTownhouseComplex
        ? 'Master/multi-unit townhouse development record — excluded from single-family luxury infill.'
        : 'Apartment, unit, mixed-use, or multifamily indicator detected — excluded from single-family luxury infill.',
    });
  }

  // 4. Commercial / non-residential check
  const hasCommercial = COMMERCIAL_NON_RES_RE.test(text);
  const hasExplicitRes = /\b(single[\s-]*family|sfd|sfr)\b/i.test(
    `${input.rawType || ''} ${input.occupancyType || ''}`
  );
  if (hasCommercial && !hasExplicitRes) {
    flags.push({
      code: 'commercial_or_non_res',
      severity: 'error',
      message: 'Commercial or non-residential occupancy/scope detected in residential feed.',
    });
  }

  // 5. Trade permit / minor work mis-tagged as new build
  if (
    TRADE_PERMIT_RE.test(`${input.rawSubtype || ''} ${input.rawType || ''}`) &&
    !(/\bnew\s*(single[\s-]*family|home|sfd|sfr|dwelling)\b/i.test(input.rawSubtype || ''))
  ) {
    if (isSingleFamilyClaimed) {
      flags.push({
        code: 'trade_permit_not_new_build',
        severity: 'error',
        message: 'Trade or accessory permit subtype detected — not new single-family construction.',
      });
    }
  }

  // 5b. Lot combination / split / replat mis-tagged as new build (e.g. DeKalb #3188095: 70,881 sq ft lot area + $5,000 fee)
  const isLotAction = LOT_ACTION_RE.test(text);
  if (isLotAction) {
    flags.push({
      code: 'lot_action_not_new_build',
      severity: 'error',
      message: 'Lot combination, split, or plat action detected — excluded from new single-family construction.',
    });
  }

  // 6. Abnormal construction valuation & square footage for single-family residential
  const val = input.valuation ?? null;
  const sqft = input.sqft ?? null;
  if (val !== null && val > 0) {
    if (val > 10_000_000 && (isSingleFamilyClaimed || !hasCommercial)) {
      flags.push({
        code: 'abnormal_valuation',
        severity: 'error',
        message: `Abnormal valuation ($${val.toLocaleString()}) exceeds single-family threshold ($10M) — likely master/multi-unit project or typo.`,
      });
    } else if (isSingleFamilyClaimed && val < 50_000) {
      flags.push({
        code: 'abnormal_valuation',
        severity: sqft !== null && sqft >= 3500 ? 'error' : 'warning',
        message:
          sqft !== null && sqft >= 3500
            ? `Abnormal valuation ($${val.toLocaleString()}) for ${sqft.toLocaleString()} sq ft single-family claim — likely fee/lot area, not construction cost.`
            : `Low valuation ($${val.toLocaleString()}) for new single-family construction — may be partial/trade fee or placeholder.`,
      });
    }
  }
  if (sqft !== null && sqft > 0 && isSingleFamilyClaimed) {
    if (sqft > 20_000) {
      flags.push({
        code: 'abnormal_sqft',
        severity: 'error',
        message: `Abnormal square footage (${sqft.toLocaleString()} sq ft) exceeds typical single-family home (20,000 sq ft) — likely parcel/lot area.`,
      });
    } else if (val !== null && val > 0 && val / sqft < 25) {
      flags.push({
        code: 'abnormal_sqft',
        severity: 'error',
        message: `Implausible cost per sq ft ($${Math.round(val / sqft)}/sq ft on $${val.toLocaleString()} / ${sqft.toLocaleString()} sq ft) — verify source mapping.`,
      });
    }
  }

  // 7. Missing address or parcel ID
  const addr = cleanText(input.address);
  if (!addr || /^parcel\s+/i.test(addr) || !cleanText(input.parcelId)) {
    flags.push({
      code: 'missing_address_or_parcel',
      severity: 'warning',
      message:
        !addr || /^parcel\s+/i.test(addr)
          ? 'Street address missing (parcel placeholder only).'
          : 'Parcel ID missing from source feed.',
    });
  }

  // 8. Missing real parties
  if (
    !input.developerCompany &&
    !input.ownerName &&
    !input.contractorName &&
    !input.applicantName
  ) {
    flags.push({
      code: 'missing_parties',
      severity: 'warning',
      message: 'No verified owner, developer, contractor, or applicant supplied by source.',
    });
  }

  // Determine overall review status
  const hasExclusionFlag = flags.some(
    (f) =>
      f.code === 'multifamily_or_apt' ||
      f.code === 'commercial_or_non_res' ||
      f.code === 'lot_action_not_new_build'
  );
  const hasErrorFlag = flags.some((f) => f.severity === 'error');
  const reviewStatus: PermitReviewStatus = hasExclusionFlag
    ? 'excluded'
    : hasErrorFlag
    ? 'flagged'
    : 'qualified';

  return { reviewStatus, validationFlags: flags };
}

export function evaluateLuxuryInfillCandidate(input: {
  jurisdictionId: string;
  categories: PermitCategory[];
  valuation?: number | null;
  sqft?: number | null;
  rawType?: string;
  rawSubtype?: string;
  workDescription?: string;
  occupancyType?: string;
  developerCompany?: string;
  contractorName?: string;
  reviewStatus?: PermitReviewStatus;
  validationFlags?: PermitValidationFlag[];
}): { isLuxuryCandidate: boolean; luxuryReason?: string } {
  // Never promote excluded or error-flagged records to qualified luxury residential intelligence
  if (input.reviewStatus === 'excluded' || input.reviewStatus === 'flagged') {
    return { isLuxuryCandidate: false };
  }

  const isNewRes = input.categories.includes('New residential single-family construction');
  const isDemo = input.categories.includes('Residential demolition');
  const isLand = input.categories.includes('Residential land disturbance');
  const val = input.valuation ?? 0;
  const sqft = input.sqft ?? 0;
  const text = [
    input.rawType,
    input.rawSubtype,
    input.workDescription,
    input.occupancyType,
    input.developerCompany,
    input.contractorName,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  // Unconditional block for commercial, multifamily, apartment, mixed-use, lot actions, or trade permits
  if (MULTIFAMILY_APT_RE.test(text) || COMMERCIAL_NON_RES_RE.test(text) || LOT_ACTION_RE.test(text)) {
    return { isLuxuryCandidate: false };
  }
  if (TRADE_PERMIT_RE.test(`${input.rawSubtype || ''} ${input.rawType || ''}`) && !isNewRes) {
    return { isLuxuryCandidate: false };
  }
  if (val > 10_000_000) {
    return { isLuxuryCandidate: false };
  }
  if (isNewRes && sqft > 20_000) {
    return { isLuxuryCandidate: false };
  }
  if (isNewRes && val > 0 && val < 50_000 && sqft >= 3500) {
    return { isLuxuryCandidate: false };
  }

  const reasons: string[] = [];
  if (val >= 500_000 && (isNewRes || isDemo || isLand)) {
    reasons.push(`Est. valuation >= $500k`);
  }
  if (sqft >= 3500 && isNewRes) {
    reasons.push(`3,500+ sq ft`);
  }
  if (PRIME_INFILL_JURISDICTIONS.has(input.jurisdictionId) && (isNewRes || isDemo)) {
    reasons.push(isDemo ? 'Prime infill teardown' : 'Prime infill corridor');
  }
  if (/\b(custom\s*home|luxury|estate|infill|spec\s*home)\b/.test(text) && (isNewRes || isDemo || isLand)) {
    reasons.push('Custom / luxury infill profile');
  }

  return {
    isLuxuryCandidate: reasons.length > 0,
    ...(reasons.length > 0 ? { luxuryReason: reasons.join(' · ') } : {}),
  };
}

/** Primary display label for a permit's economic developer / responsible party (never generic words). */
export function getPermitDisplayDeveloper(permit: Partial<PermitRecord>): string {
  const candidates = [
    permit.developerCompany,
    permit.ownerName,
    permit.contractorName,
    permit.applicantName,
  ];
  for (const c of candidates) {
    if (c && !isGenericOrInvalidEntityName(c)) return c;
  }
  return '';
}

export function extractUnitIdentifier(addr: string | null | undefined): string {
  if (!addr) return '';
  const m = String(addr).match(
    /\b(?:APT|APARTMENT|UNIT|STE|SUITE|BLDG|BUILDING|FL|FLOOR|RM|ROOM)\s*([A-Z0-9-]+)\b|#\s*([A-Z0-9-]+)\b/i
  );
  if (!m) return '';
  return (m[1] || m[2] || '').toUpperCase().trim();
}

export function extractProjectPhase(input: {
  rawType?: string;
  rawSubtype?: string;
  workDescription?: string;
  address?: string;
}): string {
  const combined = [input.workDescription, input.rawSubtype, input.rawType, input.address]
    .filter(Boolean)
    .join(' ');
  const m = combined.match(/\b(?:PHASE|PH\.?)\s*([0-9]+|[IVX]+)\b/i);
  return m ? `PH${m[1].toUpperCase()}` : '';
}

export function getPermitProjectKey(permit: Partial<PermitRecord>): string {
  const jur = permit.jurisdictionId || 'unknown';
  const parcel = cleanText(permit.parentParcelId || permit.parcelId)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const unit = cleanText(permit.unitIdentifier || extractUnitIdentifier(permit.address)).toUpperCase();
  const phase = cleanText(
    permit.projectPhase ||
      extractProjectPhase({
        rawType: permit.rawType,
        rawSubtype: permit.rawSubtype,
        workDescription: permit.workDescription,
        address: permit.address,
      })
  ).toUpperCase();
  const baseAddr = normalizeAddressForMatch(stripUnitDesignator(permit.address));
  const hasRealStreetAddr = Boolean(baseAddr && !/^PARCEL\s+/.test(baseAddr));

  const suffixParts: string[] = [];
  if (unit) suffixParts.push(`u::${unit}`);
  if (phase) suffixParts.push(`ph::${phase}`);
  const suffix = suffixParts.length > 0 ? `::${suffixParts.join('::')}` : '';

  // Keep parcel AND normalized street address together so multiple independent homes on a parent parcel
  // (or subdivided lots sharing a parent parcel ID) are NEVER collapsed into one project.
  if (parcel && parcel.length >= 4 && hasRealStreetAddr) {
    return `${jur}::parcel::${parcel}::addr::${baseAddr}${suffix}`;
  }
  if (parcel && parcel.length >= 4) {
    return `${jur}::parcel::${parcel}${suffix}`;
  }
  if (hasRealStreetAddr) {
    return `${jur}::addr::${baseAddr}${suffix}`;
  }
  return `${jur}::permit::${permit.permitNumber || permit.id || 'unknown'}`;
}

function getEffectivePermitDate(p: PermitRecord): string | null {
  return p.coDate || p.finalInspectionDate || p.issuedDate || p.appliedDate || p.statusDate || null;
}

function getEarliestPermitDate(p: PermitRecord): string | null {
  const dates = [p.appliedDate, p.issuedDate, p.statusDate, p.finalInspectionDate, p.coDate].filter(
    (d): d is string => Boolean(d && !isSentinelOrInvalidDate(d))
  );
  if (dates.length === 0) return null;
  dates.sort();
  return dates[0];
}

function daysBetweenIso(a: string, b: string): number {
  const ma = new Date(a.slice(0, 10) + 'T00:00:00Z').getTime();
  const mb = new Date(b.slice(0, 10) + 'T00:00:00Z').getTime();
  if (Number.isNaN(ma) || Number.isNaN(mb)) return 0;
  return Math.round(Math.abs(mb - ma) / 86400000);
}

/**
 * Split a base parcel/address bucket into separate project episodes when permits occur >540 days apart
 * (unless the earlier permit is a demolition/land disturbance followed by a replacement build within 540 days).
 */
function splitIntoTemporalEpisodes(baseKey: string, group: PermitRecord[]): Array<[string, PermitRecord[]]> {
  if (group.length <= 1) return [[baseKey, group]];
  const sortedAsc = [...group].sort((a, b) => {
    const da = getEarliestPermitDate(a) || getEffectivePermitDate(a) || '9999-12-31';
    const db = getEarliestPermitDate(b) || getEffectivePermitDate(b) || '9999-12-31';
    return da.localeCompare(db);
  });

  const episodes: PermitRecord[][] = [];
  let current: PermitRecord[] = [];
  let currentMaxDate: string | null = null;
  let currentHasDemoOrLdp = false;
  let currentHasCompletedBuild = false;

  for (const p of sortedAsc) {
    const pStart = getEarliestPermitDate(p) || getEffectivePermitDate(p);
    const pEnd = getEffectivePermitDate(p) || pStart;
    const isBuild = p.categories.includes('New residential single-family construction');
    const isDemoOrLdp =
      p.categories.includes('Residential demolition') ||
      p.categories.includes('Residential land disturbance');
    const isCompleted = Boolean(p.coDate || p.categories.includes('Certificates of occupancy'));

    if (current.length === 0) {
      current.push(p);
      currentMaxDate = pEnd;
      currentHasDemoOrLdp = isDemoOrLdp;
      currentHasCompletedBuild = isCompleted;
      continue;
    }

    const gapDays = pStart && currentMaxDate ? daysBetweenIso(currentMaxDate, pStart) : 0;
    const isDemoToBuild = currentHasDemoOrLdp && isBuild && gapDays <= 540;
    const shouldSplit =
      !isDemoToBuild &&
      gapDays > 540 &&
      (currentHasCompletedBuild || isBuild || currentMaxDate?.slice(0, 4) !== pStart?.slice(0, 4));

    if (shouldSplit) {
      episodes.push(current);
      current = [p];
      currentMaxDate = pEnd;
      currentHasDemoOrLdp = isDemoOrLdp;
      currentHasCompletedBuild = isCompleted;
    } else {
      current.push(p);
      if (pEnd && (!currentMaxDate || pEnd > currentMaxDate)) currentMaxDate = pEnd;
      if (isDemoOrLdp) currentHasDemoOrLdp = true;
      if (isCompleted) currentHasCompletedBuild = true;
    }
  }
  if (current.length > 0) episodes.push(current);

  if (episodes.length === 1) return [[baseKey, episodes[0]]];
  return episodes.map((ep, idx) => {
    const startYear = (getEarliestPermitDate(ep[0]) || '').slice(0, 4) || String(idx + 1);
    return [`${baseKey}::ep::${startYear}-${idx + 1}`, ep];
  });
}

export function groupPermitsIntoProjects(permits: PermitRecord[]): DevelopmentProject[] {
  const baseBuckets = new Map<string, PermitRecord[]>();
  for (const p of permits) {
    const key = p.projectKey || getPermitProjectKey(p);
    const list = baseBuckets.get(key) || [];
    list.push(p);
    baseBuckets.set(key, list);
  }

  const buckets = new Map<string, PermitRecord[]>();
  for (const [baseKey, list] of baseBuckets.entries()) {
    for (const [epKey, epList] of splitIntoTemporalEpisodes(baseKey, list)) {
      buckets.set(epKey, epList);
    }
  }

  const projects: DevelopmentProject[] = [];
  for (const [projectKey, group] of buckets.entries()) {
    const sorted = [...group].sort((a, b) => {
      const da = getEffectivePermitDate(a) || '';
      const db = getEffectivePermitDate(b) || '';
      return db.localeCompare(da);
    });
    const lead = sorted[0];

    const stagesSet = new Set<ProjectLifecycleStage>();
    let constructionValuation: number | null = null;
    let assessedLandValue: number | null = null;
    let assessedBuildingValue: number | null = null;
    let assessedTotalValue: number | null = null;
    let landAcquisitionPrice: number | null = null;
    let landAcquisitionDate: string | null = null;
    let salePrice: number | null = null;
    let saleDate: string | null = null;
    let sqft: number | null = null;
    let firstDate: string | null = null;
    let latestDate: string | null = null;
    let hasExcluded = false;
    let hasFlagged = false;
    let isLuxury = false;
    const allFlags = new Map<string, PermitValidationFlag>();
    const sourceUrls = new Set<string>();

    let ownerName: string | undefined;
    let developerCompany: string | undefined;
    let contractorName: string | undefined;
    let applicantName: string | undefined;
    let architectName: string | undefined;

    for (const p of sorted) {
      if (p.sourceUrl) sourceUrls.add(p.sourceUrl);
      if (p.developerCompany && !developerCompany) developerCompany = p.developerCompany;
      if (p.ownerName && !ownerName) ownerName = p.ownerName;
      if (p.contractorName && !contractorName) contractorName = p.contractorName;
      if (p.applicantName && !applicantName) applicantName = p.applicantName;
      if (p.architectName && !architectName) architectName = p.architectName;

      if (p.landAcquisitionPrice && !landAcquisitionPrice) {
        landAcquisitionPrice = p.landAcquisitionPrice;
        landAcquisitionDate = p.landAcquisitionDate || null;
        stagesSet.add('land_acquisition');
      }
      if (p.categories.includes('Residential demolition')) stagesSet.add('demolition');
      if (p.categories.includes('Residential land disturbance')) stagesSet.add('land_disturbance');
      if (p.categories.includes('New residential single-family construction')) stagesSet.add('new_construction');
      if (
        p.categories.includes('Construction inspection records') ||
        p.categories.includes('Final building inspections') ||
        p.finalInspectionDate
      ) {
        stagesSet.add('inspections');
      }
      if (p.coDate || p.categories.includes('Certificates of occupancy')) stagesSet.add('co_issued');
      if (p.salePrice && !salePrice) {
        salePrice = p.salePrice;
        saleDate = p.saleDate || null;
        stagesSet.add('resale');
      }

      if (typeof p.valuation === 'number' && p.valuation > 0) {
        // Use max single-permit construction valuation (avoids summing revisions/trades of same house)
        if (constructionValuation === null || p.valuation > constructionValuation) {
          constructionValuation = p.valuation;
        }
      }
      if (typeof p.assessedLandValue === 'number' && p.assessedLandValue > 0 && assessedLandValue === null) {
        assessedLandValue = p.assessedLandValue;
      }
      if (typeof p.assessedBuildingValue === 'number' && p.assessedBuildingValue > 0 && assessedBuildingValue === null) {
        assessedBuildingValue = p.assessedBuildingValue;
      }
      if (typeof p.assessedTotalValue === 'number' && p.assessedTotalValue > 0 && assessedTotalValue === null) {
        assessedTotalValue = p.assessedTotalValue;
      }
      if (typeof p.sqft === 'number' && p.sqft > 0 && (sqft === null || p.sqft > sqft)) {
        sqft = p.sqft;
      }

      for (const d of [p.appliedDate, p.issuedDate, p.finalInspectionDate, p.coDate, p.statusDate]) {
        if (d && !isSentinelOrInvalidDate(d)) {
          if (!firstDate || d < firstDate) firstDate = d;
          if (!latestDate || d > latestDate) latestDate = d;
        }
      }
      if (p.reviewStatus === 'excluded') hasExcluded = true;
      else if (p.reviewStatus === 'flagged') hasFlagged = true;
      if (p.isLuxuryCandidate) isLuxury = true;
      for (const f of p.validationFlags || []) {
        if (!allFlags.has(f.code)) allFlags.set(f.code, f);
      }
    }

    const stageOrder: ProjectLifecycleStage[] = [
      'resale',
      'co_issued',
      'inspections',
      'new_construction',
      'land_disturbance',
      'demolition',
      'land_acquisition',
    ];
    const stage: ProjectLifecycleStage = stageOrder.find((s) => stagesSet.has(s)) || 'other';
    const isCompleted = stagesSet.has('co_issued') || stagesSet.has('resale');
    const isActive = !isCompleted;

    let timelineDays: number | null = null;
    if (firstDate && latestDate && latestDate > firstDate) {
      const ms = new Date(latestDate).getTime() - new Date(firstDate).getTime();
      if (ms > 0) timelineDays = Math.round(ms / 86400000);
    }

    const unitId = sorted.find((p) => p.unitIdentifier)?.unitIdentifier || extractUnitIdentifier(lead.address) || undefined;
    const phaseId =
      sorted.find((p) => p.projectPhase)?.projectPhase ||
      extractProjectPhase({
        rawType: lead.rawType,
        rawSubtype: lead.rawSubtype,
        workDescription: lead.workDescription,
        address: lead.address,
      }) ||
      undefined;

    projects.push({
      projectKey,
      jurisdictionId: lead.jurisdictionId,
      jurisdictionName: lead.jurisdictionName,
      baseAddress: unitId ? lead.address : stripUnitDesignator(lead.address),
      parcelId: sorted.find((p) => p.parcelId)?.parcelId,
      parentParcelId: sorted.find((p) => p.parentParcelId)?.parentParcelId,
      unitIdentifier: unitId,
      projectPhase: phaseId,
      city: lead.city,
      zip: sorted.find((p) => p.zip)?.zip,
      neighborhood: sorted.find((p) => p.neighborhood)?.neighborhood,
      subdivision: sorted.find((p) => p.subdivision)?.subdivision,
      stage,
      stagesCompleted: Array.from(stagesSet),
      permitCount: sorted.length,
      permits: sorted,
      ownerName,
      developerCompany,
      contractorName,
      applicantName,
      architectName,
      landAcquisitionPrice,
      landAcquisitionDate,
      constructionValuation,
      assessedLandValue,
      assessedBuildingValue,
      assessedTotalValue,
      salePrice,
      saleDate,
      sqft,
      firstDate,
      latestDate,
      timelineDays,
      isActive,
      isCompleted,
      isLuxuryCandidate: isLuxury && !hasExcluded && !hasFlagged,
      reviewStatus: hasExcluded ? 'excluded' : hasFlagged ? 'flagged' : 'qualified',
      validationFlags: Array.from(allFlags.values()),
      sourceUrls: Array.from(sourceUrls),
    });
  }

  return projects.sort((a, b) => (b.latestDate || '').localeCompare(a.latestDate || ''));
}

function matchPartyToBuyer(
  parties: Array<{ role: DeveloperBuyerMatch['matchedPartyRole']; value: string }>,
  phoneSet: Set<string>,
  emailSet: Set<string>,
  buyer: {
    raw: BuyerMatchCandidate;
    companyKey: string;
    companyDistinctive: string[];
    nameKey: string;
    nameDistinctive: string[];
    phoneDigits: string;
    emailLower: string;
  }
): DeveloperBuyerMatch | null {
  // 1. Exact email match (highest confidence)
  if (buyer.emailLower && emailSet.has(buyer.emailLower)) {
    return {
      buyerId: buyer.raw.id,
      buyerName: buyer.raw.name,
      companyName: buyer.raw.companyName || '',
      matchType: 'Email',
      confidence: 'Exact',
      requiresReview: false,
      matchedPartyRole: 'Contact',
      matchedValue: buyer.raw.email,
      evidence: [`Exact email match: ${buyer.emailLower}`],
    };
  }

  // 2. Exact 10-digit phone match
  if (buyer.phoneDigits && phoneSet.has(buyer.phoneDigits)) {
    return {
      buyerId: buyer.raw.id,
      buyerName: buyer.raw.name,
      companyName: buyer.raw.companyName || '',
      matchType: 'Phone',
      confidence: 'Exact',
      requiresReview: false,
      matchedPartyRole: 'Contact',
      matchedValue: buyer.raw.phone,
      evidence: [`Exact 10-digit phone match: ${buyer.phoneDigits}`],
    };
  }

  // 3. Company name matching — requires distinctive non-generic tokens!
  if (buyer.companyKey && buyer.companyDistinctive.length > 0) {
    for (const party of parties) {
      if (isGenericOrInvalidEntityName(party.value)) continue;
      const pk = normalizeEntityKey(party.value);
      const pDistinctive = getDistinctiveTokens(party.value);
      if (!pk || pDistinctive.length === 0) continue;

      // Exact normalized company match (with distinctive identity)
      if (pk === buyer.companyKey) {
        return {
          buyerId: buyer.raw.id,
          buyerName: buyer.raw.name,
          companyName: buyer.raw.companyName || '',
          matchType: 'Company',
          confidence: 'Exact',
          requiresReview: false,
          matchedPartyRole: party.role,
          matchedValue: party.value,
          evidence: [
            `Exact normalized company identity on ${party.role}: "${party.value}"`,
            `Distinctive token(s): ${pDistinctive.join(', ')}`,
          ],
        };
      }

      // Compute shared distinctive tokens only (generic words like RESIDENTIAL, HOMES, LLC are ignored!)
      const buyerSet = new Set(buyer.companyDistinctive);
      const shared = pDistinctive.filter((t) => buyerSet.has(t));
      if (shared.length === 0) continue;

      const allBuyerMatched = shared.length === buyer.companyDistinctive.length;
      const allPartyMatched = shared.length === pDistinctive.length;

      // Strong: >= 2 distinctive tokens match AND cover full identity of one side
      if (shared.length >= 2 && (allBuyerMatched || allPartyMatched)) {
        return {
          buyerId: buyer.raw.id,
          buyerName: buyer.raw.name,
          companyName: buyer.raw.companyName || '',
          matchType: 'Company',
          confidence: 'Strong',
          requiresReview: false,
          matchedPartyRole: party.role,
          matchedValue: party.value,
          evidence: [
            `All ${shared.length} distinctive tokens match on ${party.role}: "${party.value}"`,
            `Shared distinctive token(s): ${shared.join(', ')}`,
          ],
        };
      }

      // Ambiguous / Review: single distinctive word overlap (e.g. shared surname or brand stem)
      if (shared.length === 1 && shared[0].length >= 5) {
        return {
          buyerId: buyer.raw.id,
          buyerName: buyer.raw.name,
          companyName: buyer.raw.companyName || '',
          matchType: 'Company',
          confidence: 'Review',
          requiresReview: true,
          matchedPartyRole: party.role,
          matchedValue: party.value,
          evidence: [
            `Partial single-token overlap on ${party.role}: "${party.value}"`,
            `Shared distinctive word: "${shared[0]}" — manual verification required`,
          ],
        };
      }
    }
  }

  // 4. Exact personal contact name (only when multi-word full name; flagged for review without phone/email)
  if (buyer.nameKey && buyer.nameDistinctive.length >= 2) {
    for (const party of parties) {
      if (isGenericOrInvalidEntityName(party.value)) continue;
      const pk = normalizeEntityKey(party.value);
      if (pk === buyer.nameKey) {
        return {
          buyerId: buyer.raw.id,
          buyerName: buyer.raw.name,
          companyName: buyer.raw.companyName || '',
          matchType: 'Contact Name',
          confidence: 'Review',
          requiresReview: true,
          matchedPartyRole: party.role,
          matchedValue: party.value,
          evidence: [
            `Exact personal name match on ${party.role}: "${party.value}" without phone/email corroboration`,
            `Manual review required before linking to Project Tracker`,
          ],
        };
      }
    }
  }

  return null;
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
      associatedLlcs: Set<string>;
      principals: Set<string>;
      contractors: Set<string>;
      applicants: Set<string>;
      owners: Set<string>;
      architects: Set<string>;
      phones: Set<string>;
      emails: Set<string>;
      permits: PermitRecord[];
      jurisdictions: Set<string>;
      sourceLinks: Set<string>;
    }
  >();

  for (const permit of permits) {
    const primaryLabel = getPermitDisplayDeveloper(permit);
    if (!primaryLabel || isGenericOrInvalidEntityName(primaryLabel)) continue;
    const key = normalizeEntityKey(primaryLabel);
    if (!key) continue;

    let entry = groups.get(key);
    if (!entry) {
      entry = {
        displayName: primaryLabel,
        companyName:
          permit.developerCompany && !isGenericOrInvalidEntityName(permit.developerCompany)
            ? permit.developerCompany
            : undefined,
        associatedLlcs: new Set(),
        principals: new Set(),
        contractors: new Set(),
        applicants: new Set(),
        owners: new Set(),
        architects: new Set(),
        phones: new Set(),
        emails: new Set(),
        permits: [],
        jurisdictions: new Set(),
        sourceLinks: new Set(),
      };
      groups.set(key, entry);
    }
    if (
      !entry.companyName &&
      permit.developerCompany &&
      !isGenericOrInvalidEntityName(permit.developerCompany)
    ) {
      entry.companyName = permit.developerCompany;
      entry.displayName = permit.developerCompany;
    }
    if (permit.developerCompany && LEGAL_SUFFIX_RE.test(permit.developerCompany)) {
      entry.associatedLlcs.add(permit.developerCompany);
    }
    if (permit.ownerName && !isGenericOrInvalidEntityName(permit.ownerName)) {
      entry.owners.add(permit.ownerName);
      if (LEGAL_SUFFIX_RE.test(permit.ownerName)) {
        entry.associatedLlcs.add(permit.ownerName);
      } else {
        entry.principals.add(permit.ownerName);
      }
    }
    if (permit.contractorName && !isGenericOrInvalidEntityName(permit.contractorName)) {
      entry.contractors.add(permit.contractorName);
    }
    if (permit.applicantName && !isGenericOrInvalidEntityName(permit.applicantName)) {
      entry.applicants.add(permit.applicantName);
    }
    if (permit.architectName && !isGenericOrInvalidEntityName(permit.architectName)) {
      entry.architects.add(permit.architectName);
    }
    if (permit.contractorPhone) entry.phones.add(permit.contractorPhone);
    if (permit.contractorEmail) entry.emails.add(permit.contractorEmail.toLowerCase());
    if (permit.sourceUrl) entry.sourceLinks.add(permit.sourceUrl);
    entry.permits.push(permit);
    entry.jurisdictions.add(permit.jurisdictionName);
  }

  // Pre-index Buyers with distinctive tokens only
  const indexedBuyers = buyers.map((b) => ({
    raw: b,
    companyKey: normalizeEntityKey(b.companyName),
    companyDistinctive: getDistinctiveTokens(b.companyName),
    nameKey: normalizeEntityKey(b.name),
    nameDistinctive: getDistinctiveTokens(b.name),
    phoneDigits: normalizePhoneDigits(b.phone),
    emailLower: cleanText(b.email).toLowerCase(),
  }));

  const profiles: DeveloperProfile[] = [];
  const verifiedAt = new Date().toISOString();

  for (const [developerKey, g] of groups.entries()) {
    const parties: Array<{ role: DeveloperBuyerMatch['matchedPartyRole']; value: string }> = [];
    if (g.companyName) parties.push({ role: 'Developer', value: g.companyName });
    for (const o of g.owners) parties.push({ role: 'Owner', value: o });
    for (const c of g.contractors) parties.push({ role: 'Contractor', value: c });
    for (const a of g.applicants) parties.push({ role: 'Applicant', value: a });
    for (const ar of g.architects) parties.push({ role: 'Architect', value: ar });

    const phoneSet = new Set(Array.from(g.phones).map(normalizePhoneDigits).filter(Boolean));
    const emailSet = new Set(Array.from(g.emails).filter(Boolean));

    const matchedBuyers: DeveloperBuyerMatch[] = [];
    for (const b of indexedBuyers) {
      const match = matchPartyToBuyer(parties, phoneSet, emailSet, b);
      if (match) matchedBuyers.push(match);
    }
    matchedBuyers.sort((a, b) => {
      const rank = { Exact: 0, Strong: 1, Review: 2 };
      return rank[a.confidence] - rank[b.confidence];
    });

    const projects = groupPermitsIntoProjects(g.permits);
    const sortedPermits = [...g.permits].sort((a, b) => {
      const da = getEffectivePermitDate(a) || a.updatedAt;
      const db = getEffectivePermitDate(b) || b.updatedAt;
      return db.localeCompare(da);
    });

    let newConstructionCount = 0;
    let demolitionCount = 0;
    let landDisturbanceCount = 0;
    let coCount = 0;
    let luxuryCount = 0;
    let flaggedCount = 0;
    let totalValuation = 0;
    let maxValuation: number | null = null;
    let valCount = 0;
    let sqftSum = 0;
    let sqftCount = 0;
    let latestDate: string | null = null;
    let mostRecentAcquisitionDate: string | null = null;
    let activeProjectsCount = 0;
    let completedProjectsCount = 0;
    const timelineSamples: number[] = [];
    const landAcquisitions: Array<{ address: string; price: number; date: string | null }> = [];
    const completedSalePrices: Array<{ address: string; price: number; date: string | null }> = [];
    const zipCounts = new Map<string, number>();
    const cityCounts = new Map<string, number>();
    const nbhdCounts = new Map<string, number>();

    for (const proj of projects) {
      if (proj.isCompleted) completedProjectsCount++;
      else activeProjectsCount++;
      if (proj.stagesCompleted.includes('new_construction')) newConstructionCount++;
      if (proj.stagesCompleted.includes('demolition')) demolitionCount++;
      if (proj.stagesCompleted.includes('land_disturbance')) landDisturbanceCount++;
      if (proj.stagesCompleted.includes('co_issued')) coCount++;
      if (proj.isLuxuryCandidate) luxuryCount++;
      if (proj.reviewStatus !== 'qualified') flaggedCount++;
      if (typeof proj.constructionValuation === 'number' && proj.constructionValuation > 0) {
        totalValuation += proj.constructionValuation;
        valCount++;
        if (maxValuation === null || proj.constructionValuation > maxValuation) {
          maxValuation = proj.constructionValuation;
        }
      }
      if (typeof proj.sqft === 'number' && proj.sqft > 0) {
        sqftSum += proj.sqft;
        sqftCount++;
      }
      if (proj.timelineDays !== null && proj.timelineDays >= 14) {
        timelineSamples.push(proj.timelineDays);
      }
      if (proj.landAcquisitionPrice && proj.landAcquisitionPrice > 0) {
        landAcquisitions.push({
          address: proj.baseAddress,
          price: proj.landAcquisitionPrice,
          date: proj.landAcquisitionDate,
        });
        if (
          proj.landAcquisitionDate &&
          (!mostRecentAcquisitionDate || proj.landAcquisitionDate > mostRecentAcquisitionDate)
        ) {
          mostRecentAcquisitionDate = proj.landAcquisitionDate;
        }
      }
      if (proj.salePrice && proj.salePrice > 0) {
        completedSalePrices.push({
          address: proj.baseAddress,
          price: proj.salePrice,
          date: proj.saleDate,
        });
      }
      if (proj.latestDate && (!latestDate || proj.latestDate > latestDate)) {
        latestDate = proj.latestDate;
      }
      if (proj.zip) zipCounts.set(proj.zip, (zipCounts.get(proj.zip) || 0) + 1);
      if (proj.city) cityCounts.set(proj.city, (cityCounts.get(proj.city) || 0) + 1);
      const nb = proj.neighborhood || proj.subdivision;
      if (nb) nbhdCounts.set(nb, (nbhdCounts.get(nb) || 0) + 1);
    }

    const toSortedList = (m: Map<string, number>) =>
      Array.from(m.entries())
        .map(([key, count]) => ({ key, count }))
        .sort((a, b) => b.count - a.count);

    const avgDevelopmentTimelineDays =
      timelineSamples.length > 0
        ? Math.round(timelineSamples.reduce((s, d) => s + d, 0) / timelineSamples.length)
        : null;

    profiles.push({
      developerKey,
      displayName: g.displayName,
      companyName: g.companyName,
      associatedLlcs: Array.from(g.associatedLlcs),
      principals: Array.from(g.principals),
      contractors: Array.from(g.contractors),
      applicants: Array.from(g.applicants),
      owners: Array.from(g.owners),
      architects: Array.from(g.architects),
      phones: Array.from(g.phones),
      emails: Array.from(g.emails),
      totalProjects: projects.length,
      totalPermits: sortedPermits.length,
      activeProjectsCount,
      completedProjectsCount,
      newConstructionCount,
      demolitionCount,
      landDisturbanceCount,
      coCount,
      luxuryCount,
      flaggedCount,
      totalValuation,
      avgValuation: valCount > 0 ? Math.round(totalValuation / valCount) : null,
      maxValuation,
      avgSqft: sqftCount > 0 ? Math.round(sqftSum / sqftCount) : null,
      landAcquisitions,
      completedSalePrices,
      avgDevelopmentTimelineDays,
      mostRecentAcquisitionDate,
      jurisdictions: Array.from(g.jurisdictions),
      zipBreakdown: toSortedList(zipCounts),
      cityBreakdown: toSortedList(cityCounts),
      neighborhoodBreakdown: toSortedList(nbhdCounts),
      latestDate,
      lastVerifiedAt: verifiedAt,
      sourceLinks: Array.from(g.sourceLinks),
      projects,
      permits: sortedPermits,
      matchedBuyers,
      verifiedMatchCount: matchedBuyers.filter((m) => !m.requiresReview).length,
      reviewMatchCount: matchedBuyers.filter((m) => m.requiresReview).length,
    });
  }

  return profiles.sort((a, b) => {
    if (b.verifiedMatchCount !== a.verifiedMatchCount) return b.verifiedMatchCount - a.verifiedMatchCount;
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
  address?: string;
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
    input.address,
    input.status,
    input.inspectionStatus,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const statusText = `${input.status || ''} ${input.inspectionStatus || ''}`.toLowerCase();
  const typeSubtype = `${input.rawType || ''} ${input.rawSubtype || ''}`.toLowerCase();

  const isMultiOrApt = MULTIFAMILY_APT_RE.test(text);
  const isCommercial =
    COMMERCIAL_NON_RES_RE.test(`${input.rawType || ''} ${input.rawSubtype || ''} ${input.occupancyType || ''}`);
  const isTrade = TRADE_PERMIT_RE.test(typeSubtype);

  const isResidential =
    !isMultiOrApt &&
    !isCommercial &&
    /\b(res|residential|single[\s-]*family|sfd|sfr|1[\s-]*family|one[\s-]*family|detached|dwelling|new home|house)\b/.test(
      text
    );

  // 1. New residential single-family construction (strictly exclude multifamily, commercial, trades, lot actions, remodels)
  const isLotAction = LOT_ACTION_RE.test(text);
  if (
    isResidential &&
    !isTrade &&
    !isLotAction &&
    /\b(new\s*(construction|home|res|residential|build|building|house|dwelling|sfd|sfr)|single[\s-]*family|101|102)\b/.test(
      text
    ) &&
    !/\b(demo|demolition|alteration|remodel|renovation|addition|deck|porch|pool|fence|roof|electrical|plumbing|mechanical|hvac|trade|water\s*meter|accessory)\b/.test(
      text
    )
  ) {
    cats.add('New residential single-family construction');
  }

  // 2. Residential demolition
  if (
    /\b(demo|demolition|raze|tear[\s-]*down)\b/.test(text) &&
    !isCommercial &&
    !isMultiOrApt
  ) {
    cats.add('Residential demolition');
  }

  // 3. Residential land disturbance
  if (
    /\b(land[\s-]*disturbance|ldp|grading|site[\s-]*work|clearing|erosion|soil|excavation|stormwater|tree\s*removal)\b/.test(
      text
    ) &&
    !isCommercial &&
    !isMultiOrApt
  ) {
    cats.add('Residential land disturbance');
  }

  // 4. Building permit applications
  if (
    (input.appliedDate && !isSentinelOrInvalidDate(input.appliedDate)) ||
    /\b(applied|application|submitted|pending|under\s*review|in\s*review|received|intake|plan\s*check)\b/.test(
      statusText
    ) ||
    /\bapplication\b/.test(text)
  ) {
    cats.add('Building permit applications');
  }

  // 5. Issued building permits
  if (
    (input.issuedDate && !isSentinelOrInvalidDate(input.issuedDate)) ||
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
    (input.finalInspectionDate && !isSentinelOrInvalidDate(input.finalInspectionDate)) ||
    /\b(final\s*(inspection|ed|building)|finaled|complete|closed)\b/.test(statusText) ||
    /\bfinal\s*inspection\b/.test(text)
  ) {
    cats.add('Final building inspections');
  }

  // 8. Certificates of occupancy (strictly ignore sentinel dates <= 2002-01-01)
  if (
    (input.coDate && !isSentinelOrInvalidDate(input.coDate)) ||
    /\b(certificate\s*of\s*occupancy|c\/o|c\.o\.|coo\b|\bco\s*issued|\btemp\s*co\b)\b/.test(
      `${input.rawType || ''} ${input.rawSubtype || ''} ${input.status || ''} ${input.inspectionStatus || ''}`.toLowerCase()
    )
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

// --- Historical Deed & Ownership Intelligence Helpers ---

export function classifyDeedTransaction(
  deedType: string | null | undefined,
  grantor: string | null | undefined,
  grantee: string | null | undefined,
  salePrice: number | null | undefined
): { transactionType: DeedTransactionType; isArmsLength: boolean } {
  const dt = cleanText(deedType).toLowerCase();
  const price = typeof salePrice === 'number' && Number.isFinite(salePrice) ? salePrice : null;

  if (/\b(quit\s*claim|quitclaim|q\.?c\.?\s*deed|release\s*deed)\b/.test(dt)) {
    return { transactionType: 'quitclaim', isArmsLength: false };
  }
  if (/\b(corrective|scivener|scrivener|confirmatory|reformation|re-?record)\b/.test(dt)) {
    return { transactionType: 'corrective', isArmsLength: false };
  }
  if (/\b(tax\s*deed|tax\s*sale|sheriff)\b/.test(dt)) {
    return { transactionType: 'tax_deed', isArmsLength: false };
  }
  if (/\b(foreclos|deed\s*under\s*power|trustee'?s?\s*deed|deed\s*in\s*lieu)\b/.test(dt)) {
    return { transactionType: 'foreclosure', isArmsLength: false };
  }
  if (/\b(gift|executor|administrat|estate|probate|year'?s?\s*support|assent|partition|love\s*and\s*affection)\b/.test(dt)) {
    return { transactionType: 'gift_estate', isArmsLength: false };
  }

  // Related-party check: shared distinctive tokens between grantor & grantee (e.g. LLC <-> principal or sister LLCs)
  const g1 = getDistinctiveTokens(grantor);
  const g2 = getDistinctiveTokens(grantee);
  if (g1.length > 0 && g2.length > 0) {
    const g1Set = new Set(g1);
    const shared = g2.filter((t) => g1Set.has(t));
    if (shared.length >= 2 || (shared.length === 1 && shared[0].length >= 5 && (g1.length === 1 || g2.length === 1))) {
      return { transactionType: 'related_party', isArmsLength: false };
    }
  }

  // Nominal consideration ($0 / $1 / $10) does not establish an arm's-length acquisition price
  if (price !== null && price > 0 && price <= 100) {
    return { transactionType: 'related_party', isArmsLength: false };
  }

  if (/\b(warranty|general\s*warranty|limited\s*warranty|special\s*warranty|grant\s*deed|fee\s*simple)\b/.test(dt)) {
    return {
      transactionType: 'arms_length',
      isArmsLength: price === null ? true : price > 1000,
    };
  }

  if (price !== null && price > 1000) {
    return { transactionType: 'arms_length', isArmsLength: true };
  }
  return { transactionType: 'unknown', isArmsLength: false };
}

export function buildOwnershipChain(
  deeds: DeedRecord[],
  permits: PermitRecord[],
  parcelId: string,
  address: string
): OwnershipChainSummary {
  const sortedDeeds = [...deeds].sort((a, b) => {
    const da = a.saleDate || a.recordingDate || '';
    const db = b.saleDate || b.recordingDate || '';
    return da.localeCompare(db);
  });

  const armsLength = sortedDeeds.filter((d) => d.isArmsLength);
  const nonArmsLengthTransfers = sortedDeeds.filter((d) => !d.isArmsLength);

  // Incoming acquisition: explicit 'acquisition' role first, else earliest arm's-length deed into an LLC/builder
  const incoming =
    sortedDeeds.find((d) => d.role === 'acquisition') ||
    armsLength.find((d) => LEGAL_SUFFIX_RE.test(d.grantee)) ||
    armsLength[0] ||
    null;

  // Outgoing resale: explicit 'resale' role first, else latest arm's-length deed occurring AFTER incoming deed
  const outgoing =
    [...sortedDeeds].reverse().find((d) => d.role === 'resale') ||
    [...armsLength]
      .reverse()
      .find((d) => incoming && d.id !== incoming.id && (d.saleDate || d.recordingDate || '') >= (incoming.saleDate || incoming.recordingDate || '')) ||
    null;

  const sortedPermits = [...permits].sort((a, b) => {
    const da = getEarliestPermitDate(a) || '';
    const db = getEarliestPermitDate(b) || '';
    return da.localeCompare(db);
  });
  const firstPermitDate =
    sortedPermits.map((p) => getEarliestPermitDate(p)).find((d): d is string => Boolean(d)) || null;
  const coDate =
    sortedPermits.map((p) => p.coDate).filter((d): d is string => Boolean(d && !isSentinelOrInvalidDate(d))).sort().pop() || null;

  const startDate = incoming?.saleDate || incoming?.recordingDate || firstPermitDate;
  const endDate = outgoing?.saleDate || outgoing?.recordingDate || coDate;
  const verifiedTimelineDays =
    startDate && endDate && endDate > startDate ? daysBetweenIso(startDate, endDate) : null;

  const timelineMilestones: OwnershipChainSummary['timelineMilestones'] = [];
  for (const d of sortedDeeds) {
    const dt = d.saleDate || d.recordingDate;
    if (!dt) continue;
    const isResale = outgoing && d.id === outgoing.id;
    const priceLabel = d.salePrice && d.isArmsLength ? ` · $${d.salePrice.toLocaleString()}` : d.isArmsLength ? '' : ' (non-arm\'s-length — price excluded)';
    timelineMilestones.push({
      date: dt,
      label: isResale
        ? `Completed Sale (${d.deedType})`
        : d.id === incoming?.id
        ? `Acquisition (${d.deedType})`
        : `${d.deedType || 'Transfer'} (${d.transactionType.replace(/_/g, ' ')})`,
      detail: `${d.grantor || 'Unknown'} → ${d.grantee || 'Unknown'} · Inst #${d.instrumentNumber}${priceLabel}`,
      kind: isResale ? 'sale' : d.isArmsLength ? 'deed' : 'transfer',
    });
  }
  for (const p of sortedPermits) {
    const applied = p.appliedDate && !isSentinelOrInvalidDate(p.appliedDate) ? p.appliedDate : null;
    const issued = p.issuedDate && !isSentinelOrInvalidDate(p.issuedDate) ? p.issuedDate : null;
    const co = p.coDate && !isSentinelOrInvalidDate(p.coDate) ? p.coDate : null;
    if (applied) {
      timelineMilestones.push({
        date: applied,
        label: `Permit Applied (${p.permitNumber})`,
        detail: p.rawType,
        kind: 'permit',
      });
    }
    if (issued && issued !== applied) {
      timelineMilestones.push({
        date: issued,
        label: `Permit Issued (${p.permitNumber})`,
        detail: p.rawSubtype || p.rawType,
        kind: 'permit',
      });
    }
    if (co) {
      timelineMilestones.push({
        date: co,
        label: `Certificate of Occupancy (${p.permitNumber})`,
        detail: 'Construction completed',
        kind: 'co',
      });
    }
  }
  timelineMilestones.sort((a, b) => a.date.localeCompare(b.date));

  return {
    parcelId,
    address,
    preDevelopmentOwner: incoming?.grantor || null,
    acquiringDeveloper: incoming?.grantee || null,
    acquisitionDate: incoming ? incoming.saleDate || incoming.recordingDate || null : null,
    acquisitionPrice: incoming?.isArmsLength ? incoming.salePrice ?? null : null,
    acquisitionIsArmsLength: Boolean(incoming?.isArmsLength),
    incomingDeedInstrument: incoming?.instrumentNumber || null,
    incomingDeedType: incoming?.deedType || null,
    permitCount: sortedPermits.length,
    firstPermitDate,
    coDate,
    outgoingDeedInstrument: outgoing?.instrumentNumber || null,
    outgoingDeedType: outgoing?.deedType || null,
    completedSaleDate: outgoing ? outgoing.saleDate || outgoing.recordingDate || null : null,
    completedSalePrice: outgoing?.isArmsLength ? outgoing.salePrice ?? null : null,
    completedSaleBuyer: outgoing?.grantee || null,
    completedSaleIsArmsLength: Boolean(outgoing?.isArmsLength),
    verifiedTimelineDays,
    deeds: sortedDeeds,
    nonArmsLengthTransfers,
    timelineMilestones,
  };
}

