import { randomUUID } from 'node:crypto';
import * as cheerio from 'cheerio';
import * as XLSX from 'xlsx';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  BuyerMatchCandidate,
  DeedRecord,
  DeedRole,
  DeveloperLifecycleStatus,
  DeveloperProfile,
  DeveloperReviewItem,
  JURISDICTION_DEFINITIONS,
  JurisdictionConfigOverride,
  JurisdictionDefinition,
  JurisdictionHealthStats,
  OwnershipChainSummary,
  PermitCategory,
  PermitEvent,
  PermitRecord,
  PieOverviewResponse,
  ScrapeRunRecord,
  buildOwnershipChain,
  classifyDeedTransaction,
  classifyPermitCategories,
  computeDeveloperProfiles,
  evaluateLuxuryInfillCandidate,
  evaluateSourceFreshness,
  extractDeveloperFields,
  extractProjectPhase,
  extractUnitIdentifier,
  getJurisdictionFreshnessThresholds,
  getPermitDisplayDeveloper,
  getPermitProjectKey,
  isSentinelOrInvalidDate,
  normalizeAddressForMatch,
  validatePermitRecord,
} from '../shared/pieTypes.js';

const ALLOWED_EXTERNAL_HOST_SUFFIXES = [
  'arcgis.com',
  'atlantaga.gov',
  'brookhavenga.gov',
  'sandyspringsga.gov',
  'opengov.com',
  'miltonga.gov',
  'alpharetta.ga.us',
  'csqrcloud.com',
  'johnscreekga.gov',
  'sagesgov.com',
  'bsaonline.com',
  'cityofsouthfultonga.gov',
  'douglasvillega.gov',
  'cherokeecountyga.gov',
  'gwinnettcounty.gov',
  'accela.com',
  'cobbcounty.gov',
  'dekalbcountyga.gov',
  'forsythco.com',
];

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (
    h === 'localhost' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h.startsWith('127.') ||
    h.startsWith('10.') ||
    h.startsWith('192.168.') ||
    h.startsWith('169.254.') ||
    h.startsWith('fc') ||
    h.startsWith('fd') ||
    h.startsWith('fe80')
  ) {
    return true;
  }
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

export function validateExternalMunicipalUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid external URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS municipal or GIS URLs are permitted.');
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error('Private or loopback hosts are blocked.');
  }
  const host = parsed.hostname.toLowerCase();
  const allowed = ALLOWED_EXTERNAL_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`)
  );
  if (!allowed) {
    throw new Error(
      `Host "${host}" is not in the approved Metro Atlanta municipal / GIS domain allowlist.`
    );
  }
  return parsed;
}

function validateWorkerUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid PIE_PLAYWRIGHT_WORKER_URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Worker URL must use http or https.');
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error('Worker URL cannot target loopback or private network addresses.');
  }
  return parsed;
}

interface RawPermitInput {
  permitNumber: string;
  address: string;
  city?: string;
  state?: string;
  zip?: string;
  neighborhood?: string;
  parcelId?: string;
  subdivision?: string;
  lot?: string;
  rawType: string;
  rawSubtype?: string;
  workDescription?: string;
  occupancyType?: string;
  status: string;
  inspectionStatus?: string;
  appliedDate?: string | null;
  issuedDate?: string | null;
  finalInspectionDate?: string | null;
  coDate?: string | null;
  statusDate?: string | null;
  valuation?: number | null;
  assessedLandValue?: number | null;
  assessedBuildingValue?: number | null;
  assessedTotalValue?: number | null;
  landSqft?: number | null;
  landAcquisitionPrice?: number | null;
  landAcquisitionDate?: string | null;
  salePrice?: number | null;
  saleDate?: string | null;
  sqft?: number | null;
  applicantName?: string;
  ownerName?: string;
  developerCompany?: string;
  contractorName?: string;
  architectName?: string;
  contractorPhone?: string;
  contractorEmail?: string;
  correctionNotes?: string[];
  sourceType: PermitRecord['sourceType'];
  sourceUrl?: string;
  latitude?: number | null;
  longitude?: number | null;
  rawAttributes?: Record<string, any>;
}

function toIsoDate(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value <= 0) return null;
    const d = new Date(value > 1e11 ? value : value * 1000);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  const s = String(value).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const slash = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/);
  if (slash) {
    const mm = slash[1].padStart(2, '0');
    const dd = slash[2].padStart(2, '0');
    const yyyy = slash[3].length === 2 ? `20${slash[3]}` : slash[3];
    return `${yyyy}-${mm}-${dd}`;
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function cleanIsoDate(value: unknown): string | null {
  const iso = toIsoDate(value);
  if (!iso || isSentinelOrInvalidDate(iso)) return null;
  return iso;
}

function toNum(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const cleaned = String(value).replace(/[$,\s]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function cleanStr(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

function mapArcGisFeature(
  jurisdictionId: string,
  attr: Record<string, any>,
  geometry: any,
  sourceUrl: string
): RawPermitInput | null {
  const lat =
    toNum(geometry?.y) ?? toNum(attr.DisplayY) ?? toNum(attr.Y) ?? null;
  const lng =
    toNum(geometry?.x) ?? toNum(attr.DisplayX) ?? toNum(attr.X) ?? null;

  if (jurisdictionId === 'atlanta') {
    const permitNumber = cleanStr(attr.RecordID || attr.FID);
    const address = cleanStr(attr.Address);
    if (!permitNumber || !address) return null;
    return {
      permitNumber,
      address,
      city: 'Atlanta',
      state: 'GA',
      parcelId: cleanStr(attr.PARCEL) || undefined,
      rawType: cleanStr(attr.TypeCombo || attr.Group_ || 'Building Permit'),
      rawSubtype: cleanStr(attr.Subtype || attr.Use_) || undefined,
      workDescription: cleanStr(attr.Name) || undefined,
      occupancyType: cleanStr(attr.GroupedUse || attr.Use_) || undefined,
      status: cleanStr(attr.Status_1 || attr.GrpdStatus || 'Unknown'),
      appliedDate: toIsoDate(attr.OrigOpened || attr.Opend),
      issuedDate: toIsoDate(attr.Opend),
      statusDate: toIsoDate(attr.StatusDate || attr.R_StatDate),
      valuation: toNum(attr.JobValue ?? attr.JOB_VALUE),
      sourceType: 'arcgis',
      sourceUrl: cleanStr(attr.ACA_Link) || sourceUrl,
      latitude: lat,
      longitude: lng,
      rawAttributes: attr,
    };
  }

  if (jurisdictionId === 'alpharetta') {
    const permitNumber = cleanStr(attr.CASE_NUMBER || attr.CA_OBJECT_ID);
    const address = cleanStr(attr.Location);
    if (!permitNumber || !address) return null;
    const taskDesc = cleanStr(attr.TASK_DESC);
    const resultDisplay = cleanStr(attr.RESULT_DISPLAY || attr.RESULT_CODE);
    const isCo = /\b(certificate\s*of\s*occupancy|\bco\b|c\.o\.)\b/i.test(
      `${taskDesc} ${attr.CASE_TYPE_DESC || ''}`
    );
    const isFinal = /\bfinal\b/i.test(taskDesc);
    const isIssued = /issue\s*permit/i.test(taskDesc) || cleanStr(attr.TASK_CODE) === 'B-ISSUEPER';
    return {
      permitNumber,
      address,
      city: 'Alpharetta',
      state: 'GA',
      rawType: cleanStr(attr.CASE_TYPE_DESC || 'Permit Case'),
      rawSubtype: cleanStr(attr.DISCIPLINE_DESC) || undefined,
      workDescription: cleanStr(attr.CASE_NAME) || undefined,
      status: cleanStr(attr.STATUS_CODE || resultDisplay || 'Open'),
      inspectionStatus: taskDesc ? `${taskDesc}${resultDisplay ? ` (${resultDisplay})` : ''}` : undefined,
      appliedDate: toIsoDate(attr.DATE_ENTERED || attr.created_date),
      issuedDate: isIssued ? toIsoDate(attr.ACTUAL_END_DATE || attr.TARGET_END_DATE) : null,
      finalInspectionDate: isFinal ? toIsoDate(attr.ACTUAL_END_DATE) : null,
      coDate: isCo ? toIsoDate(attr.ACTUAL_END_DATE) : null,
      statusDate: toIsoDate(attr.last_edited_date || attr.ACTUAL_END_DATE),
      sourceType: 'arcgis',
      sourceUrl,
      latitude: lat,
      longitude: lng,
      rawAttributes: attr,
    };
  }

  if (jurisdictionId === 'johns-creek') {
    const permitNumber = cleanStr(attr.JobID || attr.OBJECTID);
    const address = cleanStr(attr.JobAddress);
    if (!permitNumber || !address) return null;
    return {
      permitNumber,
      address,
      city: 'Johns Creek',
      state: 'GA',
      parcelId: cleanStr(attr.AddrLocationID) || undefined,
      rawType: cleanStr(attr.JobTypeDescription || attr.JobTypeDescription_Original || 'Building Permit'),
      rawSubtype: cleanStr(attr.LocationType) || undefined,
      status: cleanStr(attr.JobStatus || attr.JobStatus_original || 'Issued'),
      issuedDate: toIsoDate(attr.ISSUE_DATE),
      sqft: toNum(attr.JobSquareFootage) ? Math.round(Number(attr.JobSquareFootage)) : null,
      sourceType: 'arcgis',
      sourceUrl,
      latitude: lat,
      longitude: lng,
      rawAttributes: attr,
    };
  }

  if (jurisdictionId === 'peachtree-corners') {
    const permitNumber = cleanStr(attr.USER_PermitNumber || attr.ObjectID);
    const address = cleanStr(attr.USER_AddressDisplayString || attr.StAddr || attr.Match_addr);
    if (!permitNumber || !address) return null;
    return {
      permitNumber,
      address,
      city: cleanStr(attr.USER_City || attr.City || 'Peachtree Corners'),
      state: cleanStr(attr.USER_State || 'GA'),
      zip: cleanStr(attr.USER_Zip || attr.Postal) || undefined,
      parcelId: cleanStr(attr.USER_ParcelNumber) || undefined,
      rawType: cleanStr(attr.USER_Category || 'Building Permit'),
      status: cleanStr(attr.USER_Status || 'Unknown'),
      applicantName: cleanStr(attr.USER_NameApplicant) || undefined,
      issuedDate: toIsoDate(attr.USER_DateIssued),
      finalInspectionDate: toIsoDate(attr.USER_DateFinaled),
      sourceType: 'arcgis',
      sourceUrl,
      latitude: lat,
      longitude: lng,
      rawAttributes: attr,
    };
  }

  if (jurisdictionId === 'cobb') {
    const permitNumber = cleanStr(attr.PermitNo || attr.ID || attr.OBJECTID);
    const street = [attr.StreetNo, attr.StreetName, attr.StreetType].filter(Boolean).join(' ');
    const address = cleanStr(street);
    if (!permitNumber || !address) return null;
    return {
      permitNumber,
      address,
      city: 'Cobb County',
      state: 'GA',
      parcelId: cleanStr(attr.ParcelNo) || undefined,
      rawType: cleanStr(attr.PermitType || 'Residential Permit'),
      rawSubtype: cleanStr(attr.ConstructionType || attr.CLASS) || undefined,
      status: cleanStr(attr.PermitStatus || 'Issued'),
      issuedDate: toIsoDate(attr.DateIssued),
      valuation: toNum(attr.JobValueCalc),
      sourceType: 'arcgis',
      sourceUrl,
      latitude: lat,
      longitude: lng,
      rawAttributes: attr,
    };
  }

  if (jurisdictionId === 'dekalb') {
    const permitNumber = cleanStr(attr.applicationNumber || attr.commonId || attr.id || attr.OBJECTID);
    const line1 = cleanStr(attr.locationLine1);
    const fullLoc = cleanStr(attr.location);
    const address = line1 || fullLoc;
    if (!permitNumber || !address) return null;

    const correctionNotes: string[] = [];
    const addedDate = cleanIsoDate(attr.addedDateTime);
    const rawAppDate = cleanIsoDate(attr.applicationDateTime);
    const issuedDate = cleanIsoDate(attr.issuedDateTime);
    const modifiedDate = cleanIsoDate(attr.lastModifiedDateTime);

    let appliedDate = rawAppDate || addedDate;
    if (
      rawAppDate &&
      addedDate &&
      ((issuedDate && rawAppDate > issuedDate) ||
        (modifiedDate && attr.applicationDateTime === attr.lastModifiedDateTime))
    ) {
      appliedDate = addedDate;
      correctionNotes.push(
        `DeKalb applicationDateTime (${rawAppDate}) appeared overwritten by revision/modification timestamp; substituted intake addedDateTime (${addedDate}).`
      );
    }

    const realCo = cleanIsoDate(attr.cooIssuedDateTime);
    const tempCoRaw = toIsoDate(attr.temporaryCOOIssuedDateTime);
    const tempCo = tempCoRaw && !isSentinelOrInvalidDate(tempCoRaw) ? tempCoRaw : null;
    if (tempCoRaw && isSentinelOrInvalidDate(tempCoRaw)) {
      correctionNotes.push(`Ignored DeKalb placeholder temporaryCOOIssuedDateTime (${tempCoRaw}).`);
    }

    const descParts = [cleanStr(attr.comments), cleanStr(attr.applicationName)];
    if (fullLoc && fullLoc.toLowerCase() !== line1.toLowerCase()) {
      descParts.push(fullLoc);
    }
    const workDescription = descParts.filter(Boolean).join(' · ') || undefined;

    return {
      permitNumber,
      address,
      city: 'DeKalb County',
      state: 'GA',
      rawType: cleanStr(attr.applicationType_description || attr.WorkTypeDescription || 'Building Permit Application'),
      rawSubtype: cleanStr(attr.workType || attr.applicationType_code) || undefined,
      workDescription,
      occupancyType: cleanStr(attr.OccupancyTypeDescription || attr.occupancyType) || undefined,
      status: cleanStr(attr.statusDescription || attr.status || attr.processState || 'Application'),
      appliedDate,
      issuedDate,
      finalInspectionDate: cleanIsoDate(attr.finalizedDateTime),
      coDate: realCo || tempCo,
      statusDate: modifiedDate,
      valuation: toNum(attr.declaredValuation) ?? toNum(attr.calculatedValuation),
      sqft: toNum(attr.squareFootage) ? Math.round(Number(attr.squareFootage)) : null,
      // Do NOT blindly copy primaryContactName to both applicant and contractor; extractDeveloperFields checks primaryContactType safely.
      contractorPhone: cleanStr(attr.primaryContactPhone) || undefined,
      contractorEmail: cleanStr(attr.primaryContactEMailAddress) || undefined,
      correctionNotes: correctionNotes.length > 0 ? correctionNotes : undefined,
      sourceType: 'arcgis',
      sourceUrl,
      latitude: lat,
      longitude: lng,
      rawAttributes: attr,
    };
  }

  if (jurisdictionId === 'forsyth') {
    const permitNumber = cleanStr(attr.PermitNumber || attr.PermitID || attr.OBJECTID);
    const parcel = cleanStr(attr.ParcelNumber);
    const address = cleanStr(attr.Address || attr.SiteAddress) || (parcel ? `Parcel ${parcel}` : '');
    if (!permitNumber || !address) return null;
    return {
      permitNumber,
      address,
      city: 'Forsyth County',
      state: 'GA',
      parcelId: parcel || undefined,
      rawType: cleanStr(attr.PermitType || 'Building Permit'),
      // Keep PermitClass (e.g. "Electrical - Trade Permit") cleanly separated; NEVER copy generic PermitClassDescription ("Residential") into workDescription!
      rawSubtype: cleanStr(attr.PermitClass) || undefined,
      status: cleanStr(attr.PermitStatus || 'Active'),
      appliedDate: cleanIsoDate(attr.ApplyDate),
      issuedDate: cleanIsoDate(attr.IssueDate),
      statusDate: cleanIsoDate(attr.IssueDate || attr.ApplyDate),
      sourceType: 'arcgis',
      sourceUrl: cleanStr(attr.Link) || sourceUrl,
      latitude: lat,
      longitude: lng,
      rawAttributes: attr,
    };
  }

  if (jurisdictionId === 'milton') {
    const permitNumber = cleanStr(attr.PermitNumber || attr.OBJECTID);
    const address = cleanStr(attr.Address);
    if (!permitNumber || !address) return null;
    return {
      permitNumber,
      address,
      city: 'Milton',
      state: 'GA',
      parcelId: cleanStr(attr.ParcelNumber || attr.PIN) || undefined,
      subdivision: cleanStr(attr.Subdivision) || undefined,
      rawType: cleanStr(attr.PermitType || 'Building Permit'),
      workDescription: cleanStr(attr.Comments) || undefined,
      status: cleanStr(attr.Status || 'Unknown'),
      issuedDate: cleanIsoDate(attr.IssuedDate),
      coDate: cleanIsoDate(attr.COSignedDate),
      statusDate: cleanIsoDate(attr.COSignedDate || attr.IssuedDate),
      valuation: toNum(attr.Valuation),
      ownerName: cleanStr(attr.OwnerName) || undefined,
      contractorName: cleanStr(attr.PrimaryContractor) || undefined,
      sourceType: 'arcgis',
      sourceUrl,
      latitude: lat,
      longitude: lng,
      rawAttributes: attr,
    };
  }

  // Generic ArcGIS fallback (Milton, Brookhaven, custom FeatureServer)
  const permitNumber = cleanStr(
    attr.PermitNumber ||
      attr.PERMIT_NO ||
      attr.PERMIT_NUMBER ||
      attr.CASE_NUMBER ||
      attr.RecordID ||
      attr.JobID ||
      attr.PermitNo ||
      attr.applicationNumber ||
      attr.OBJECTID ||
      attr.FID
  );
  const address = cleanStr(
    attr.Address ||
      attr.ADDRESS ||
      attr.SiteAddress ||
      attr.SITE_ADDRESS ||
      attr.Location ||
      attr.LOCATION ||
      attr.locationLine1 ||
      attr.JobAddress ||
      attr.ParcelNumber ||
      attr.PARCEL
  );
  if (!permitNumber || !address) return null;
  return {
    permitNumber,
    address,
    parcelId: cleanStr(attr.ParcelNumber || attr.PARCEL || attr.ParcelNo || attr.PIN) || undefined,
    rawType: cleanStr(
      attr.PermitType || attr.PERMIT_TYPE || attr.TypeCombo || attr.CASE_TYPE_DESC || attr.Type || 'Permit'
    ),
    rawSubtype: cleanStr(attr.Subtype || attr.PermitClass || attr.WorkType) || undefined,
    workDescription: cleanStr(attr.Description || attr.WorkDescription || attr.Comments || attr.ProjectName) || undefined,
    status: cleanStr(attr.Status || attr.STATUS || attr.PermitStatus || attr.STATUS_CODE || 'Unknown'),
    appliedDate: toIsoDate(attr.ApplyDate || attr.ApplicationDate || attr.DATE_ENTERED),
    issuedDate: toIsoDate(attr.IssueDate || attr.IssuedDate || attr.DateIssued || attr.ISSUE_DATE),
    finalInspectionDate: toIsoDate(attr.FinalDate || attr.FinaledDate || attr.USER_DateFinaled),
    coDate: toIsoDate(attr.CODate || attr.COODate || attr.cooIssuedDateTime),
    valuation: toNum(attr.Valuation || attr.JobValue || attr.EstValue || attr.EST_VALUE),
    sqft: toNum(attr.SqFt || attr.SQFT || attr.SquareFootage),
    applicantName: cleanStr(attr.Applicant || attr.ApplicantName) || undefined,
    ownerName: cleanStr(attr.Owner || attr.OwnerName || attr.PROPERTY_OWNER) || undefined,
    developerCompany: cleanStr(attr.Company || attr.CompanyName || attr.Developer) || undefined,
    contractorName: cleanStr(attr.Contractor || attr.ContractorName || attr.Builder) || undefined,
    contractorPhone: cleanStr(attr.Phone || attr.ContractorPhone) || undefined,
    contractorEmail: cleanStr(attr.Email || attr.ContractorEmail) || undefined,
    sourceType: 'arcgis',
    sourceUrl: cleanStr(attr.Link || attr.ACA_Link) || sourceUrl,
    latitude: lat,
    longitude: lng,
    rawAttributes: attr,
  };
}

const ARCGIS_ORDER_FIELDS: Record<string, string> = {
  atlanta: 'StatusDate DESC',
  alpharetta: 'DATE_ENTERED DESC',
  'johns-creek': 'ISSUE_DATE DESC',
  milton: 'IssuedDate DESC',
  'peachtree-corners': 'USER_DateIssued DESC',
  cobb: 'DateIssued DESC',
  dekalb: 'lastModifiedDateTime DESC',
  forsyth: 'IssueDate DESC',
};

const COBB_TAX_ASSESSOR_URL =
  'https://gis.cobbcounty.gov/gisserver/rest/services/tax/taxassessorsdaily/MapServer/0/query';
const COBB_RESCOM_INSPECTIONS_URL =
  'https://gis.cobbcounty.gov/gisserver/rest/services/comdev/Accela_PermitsDashboard/MapServer/5/query';

function sanitizeArcGisLiteral(input: string): string {
  return String(input || '').replace(/[^A-Za-z0-9\s-]/g, '').trim().slice(0, 60);
}

export async function queryCobbInspectionsByAddressOrParcel(query: {
  address?: string;
  parcelId?: string;
}): Promise<{
  parcel: Record<string, any> | null;
  inspections: Array<{
    permitNo: string;
    subType: string;
    inspectionType: string;
    status: string;
    resultDate: string | null;
    address: string;
    raw: Record<string, any>;
  }>;
  permitsSummary: Array<{
    permitNo: string;
    subType: string;
    inspectionCount: number;
    firstDate: string | null;
    lastDate: string | null;
    passedFinal: boolean;
    statuses: string[];
  }>;
  note: string;
}> {
  let parcel: Record<string, any> | null = null;
  const cleanParcel = sanitizeArcGisLiteral(query.parcelId || '').replace(/[^A-Za-z0-9]/g, '');
  const cleanAddr = sanitizeArcGisLiteral(query.address || '');

  // 1. Query Cobb Tax Assessor parcel (handles spacing variations like "CREEKSTONE" vs "CREEK STONE")
  try {
    let where = '';
    if (cleanParcel.length >= 6) {
      where = `PARID='${cleanParcel}'`;
    } else if (cleanAddr) {
      const m = cleanAddr.match(/^(\d+)\s+([A-Za-z]+)/);
      if (m) {
        const streetNum = m[1];
        const streetPrefix = m[2].slice(0, 5).toUpperCase();
        where = `SITUS_ADDR LIKE '%${streetNum}%${streetPrefix}%'`;
      }
    }
    if (where) {
      const pUrl = new URL(COBB_TAX_ASSESSOR_URL);
      pUrl.searchParams.set('where', where);
      pUrl.searchParams.set(
        'outFields',
        'PARID,PIN,SITUS_ADDR,OWNER_NAM1,OWNER_NAM2,OWNER_ADDR,LOTNUM,BLOCK,SUBDIVNUM,NBHDSUBD_ID,FMV_LAND,FMV_BLDG,FMV_TOTAL,ASV_TOTAL,LAND_SQFT,ACRE_DEEDED,CLASS'
      );
      pUrl.searchParams.set('returnGeometry', 'false');
      pUrl.searchParams.set('f', 'json');
      const res = await fetch(pUrl.toString(), {
        headers: { 'User-Agent': 'AZRE-PIE/1.0' },
        signal: AbortSignal.timeout(12000),
      });
      if (res.ok) {
        const json = await res.json();
        const feats = Array.isArray(json?.features) ? json.features : [];
        if (cleanAddr && feats.length > 1) {
          const normTarget = normalizeAddressForMatch(cleanAddr).replace(/\s+/g, '');
          const best = feats.find((f: any) =>
            normalizeAddressForMatch(f?.attributes?.SITUS_ADDR || '').replace(/\s+/g, '').includes(normTarget.slice(0, 10))
          );
          parcel = best?.attributes || feats[0]?.attributes || null;
        } else {
          parcel = feats[0]?.attributes || null;
        }
      }
    }
  } catch {
    // non-fatal
  }

  // 2. Query Cobb ResCom_Inspections (MapServer/5) using exact schema fields (ParcelNo, StreetNo, StreetName, STATUS, InspDate, InspType, SubType)
  const targetAddr = cleanStr(parcel?.SITUS_ADDR || cleanAddr);
  const resolvedParcel = cleanStr(parcel?.PARID || cleanParcel).replace(/[^A-Za-z0-9]/g, '');
  const inspections: Array<{
    permitNo: string;
    subType: string;
    inspectionType: string;
    status: string;
    resultDate: string | null;
    address: string;
    raw: Record<string, any>;
  }> = [];

  const addrMatch = targetAddr.match(/^(\d+)\s+([A-Za-z]+)/);
  let inspWhere = '';
  if (resolvedParcel.length >= 6) {
    inspWhere = `ParcelNo='${sanitizeArcGisLiteral(resolvedParcel)}'`;
  } else if (addrMatch) {
    const streetNum = sanitizeArcGisLiteral(addrMatch[1]).replace(/\D/g, '');
    const stem = sanitizeArcGisLiteral(addrMatch[2].slice(0, 5)).toUpperCase();
    inspWhere = `StreetNo=${streetNum} AND UPPER(StreetName) LIKE '%${stem}%'`;
  }
  if (inspWhere) {
    try {
      const iUrl = new URL(COBB_RESCOM_INSPECTIONS_URL);
      iUrl.searchParams.set('where', inspWhere);
      iUrl.searchParams.set('outFields', '*');
      iUrl.searchParams.set('returnGeometry', 'false');
      iUrl.searchParams.set('resultRecordCount', '200');
      iUrl.searchParams.set('f', 'json');
      const res = await fetch(iUrl.toString(), {
        headers: { 'User-Agent': 'AZRE-PIE/1.0' },
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) {
        const json = await res.json();
        for (const feat of Array.isArray(json?.features) ? json.features : []) {
          const a = feat?.attributes || {};
          const builtAddr = [a.StreetNo, a.StreetName, a.StreetType].filter(Boolean).join(' ').trim();
          inspections.push({
            permitNo: cleanStr(a.PermitNo || a.RecordID || a.ID || 'Unknown'),
            subType: cleanStr(a.SubType || a.Type || a.GroupF || ''),
            inspectionType: cleanStr(a.InspType || a.InspectionType || ''),
            status: cleanStr(a.STATUS || a.Status || a.Result || ''),
            resultDate: cleanIsoDate(a.InspDate || a.StatusDate || a.ResultDate || a.InspectionDate),
            address: builtAddr || targetAddr,
            raw: a,
          });
        }
      }
    } catch {
      // non-fatal
    }
  }

  // Group inspections by permit number
  const byPermit = new Map<string, typeof inspections>();
  for (const ins of inspections) {
    const arr = byPermit.get(ins.permitNo) || [];
    arr.push(ins);
    byPermit.set(ins.permitNo, arr);
  }
  const permitsSummary = Array.from(byPermit.entries()).map(([permitNo, list]) => {
    const dates = list.map((x) => x.resultDate).filter((d): d is string => Boolean(d)).sort();
    const statuses = Array.from(new Set(list.map((x) => `${x.inspectionType}: ${x.status}`).filter(Boolean)));
    const passedFinal = list.some(
      (x) => /\bfinal\b/i.test(x.inspectionType) && /\b(pass|approved|complete)\b/i.test(x.status)
    );
    return {
      permitNo,
      subType: list[0]?.subType || '',
      inspectionCount: list.length,
      firstDate: dates[0] || null,
      lastDate: dates[dates.length - 1] || null,
      passedFinal,
      statuses,
    };
  });

  inspections.sort((a, b) => (a.resultDate || '').localeCompare(b.resultDate || ''));

  return {
    parcel,
    inspections,
    permitsSummary,
    note:
      'Cobb public GIS (MapServer/4, MapServer/5, taxassessorsdaily) does not publish contractor, developer, or deed instrument numbers. Proving economic developer ownership for completed homes requires Cobb Superior Court / GSCCCA deed records or imported deed CSVs.',
  };
}

async function enrichCobbTaxAssessor(records: RawPermitInput[]): Promise<string | undefined> {
  const parcelIds = Array.from(
    new Set(
      records
        .map((r) => cleanStr(r.parcelId).replace(/[^A-Za-z0-9]/g, ''))
        .filter((p) => p.length >= 6)
    )
  );
  if (parcelIds.length === 0) return undefined;

  const lookup = new Map<string, Record<string, any>>();
  const chunkSize = 40;
  for (let i = 0; i < parcelIds.length; i += chunkSize) {
    const chunk = parcelIds.slice(i, i + chunkSize);
    const inClause = chunk.map((id) => `'${id}'`).join(',');
    try {
      const url = new URL(COBB_TAX_ASSESSOR_URL);
      url.searchParams.set('where', `PARID IN (${inClause})`);
      url.searchParams.set(
        'outFields',
        'PARID,PIN,SITUS_ADDR,OWNER_NAM1,OWNER_NAM2,FMV_LAND,FMV_BLDG,FMV_TOTAL,LAND_SQFT,CLASS'
      );
      url.searchParams.set('returnGeometry', 'false');
      url.searchParams.set('f', 'json');
      const res = await fetch(url.toString(), {
        headers: { 'User-Agent': 'AZRE-PIE/1.0' },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) continue;
      const json = await res.json();
      for (const feat of Array.isArray(json?.features) ? json.features : []) {
        const a = feat?.attributes;
        if (a?.PARID) {
          lookup.set(cleanStr(a.PARID).replace(/[^A-Za-z0-9]/g, ''), a);
        }
      }
    } catch {
      // Best-effort tax assessor enrichment; never block permit ingestion
    }
  }

  let enriched = 0;
  for (const r of records) {
    const key = cleanStr(r.parcelId).replace(/[^A-Za-z0-9]/g, '');
    const parcel = lookup.get(key);
    if (!parcel) continue;
    enriched++;
    if (!r.ownerName && parcel.OWNER_NAM1) {
      r.ownerName = cleanStr(parcel.OWNER_NAM1);
    }
    r.assessedLandValue = toNum(parcel.FMV_LAND);
    r.assessedBuildingValue = toNum(parcel.FMV_BLDG);
    r.assessedTotalValue = toNum(parcel.FMV_TOTAL);
    r.landSqft = toNum(parcel.LAND_SQFT);
    r.rawAttributes = {
      ...(r.rawAttributes || {}),
      OWNER_NAM1: parcel.OWNER_NAM1,
      OWNER_NAM2: parcel.OWNER_NAM2,
      FMV_LAND: parcel.FMV_LAND,
      FMV_BLDG: parcel.FMV_BLDG,
      FMV_TOTAL: parcel.FMV_TOTAL,
      LAND_SQFT: parcel.LAND_SQFT,
      TAX_CLASS: parcel.CLASS,
    };
  }
  return enriched > 0 ? `Enriched ${enriched}/${records.length} parcels from Cobb Tax Assessor.` : undefined;
}

interface ArcGisPageResult {
  records: RawPermitInput[];
  pagesFetched: number;
  exhaustedDateRange: boolean;
  usedDatePartitioning: boolean;
  note?: string;
}

async function fetchArcGisWindow(
  queryUrl: string,
  jurisdictionId: string,
  whereClause: string,
  maxRecords: number,
  orderBy?: string
): Promise<{ records: RawPermitInput[]; pagesFetched: number; hitServerCap: boolean; exhausted: boolean }> {
  const pageSize = Math.min(Math.max(maxRecords, 100), 1000);
  const mapped: RawPermitInput[] = [];
  const seenKeys = new Set<string>();
  let offset = 0;
  let pagesFetched = 0;
  let hitServerCap = false;
  let exhausted = false;

  while (mapped.length < maxRecords && pagesFetched < 20) {
    const remaining = maxRecords - mapped.length;
    const url = new URL(queryUrl);
    url.searchParams.set('where', whereClause);
    url.searchParams.set('outFields', '*');
    url.searchParams.set('outSR', '4326');
    url.searchParams.set('resultRecordCount', String(Math.min(pageSize, remaining)));
    url.searchParams.set('resultOffset', String(offset));
    url.searchParams.set('f', 'json');
    if (orderBy) {
      url.searchParams.set('orderByFields', orderBy);
    }

    const res = await fetch(url.toString(), {
      headers: { 'User-Agent': 'AZRE-PIE/1.0' },
      signal: AbortSignal.timeout(18000),
    });
    if (!res.ok) {
      if (offset > 0) break;
      throw new Error(`ArcGIS HTTP ${res.status}`);
    }
    const data = await res.json();
    if (data?.error) {
      if (offset > 0) break;
      throw new Error(data.error.message || 'ArcGIS query error');
    }
    pagesFetched++;
    const features = Array.isArray(data?.features) ? data.features : [];
    if (features.length === 0) {
      exhausted = true;
      break;
    }

    let addedThisPage = 0;
    for (const feat of features) {
      const item = mapArcGisFeature(jurisdictionId, feat?.attributes || {}, feat?.geometry, queryUrl);
      if (!item) continue;
      if (!seenKeys.has(item.permitNumber)) {
        seenKeys.add(item.permitNumber);
        mapped.push(item);
        addedThisPage++;
      }
    }
    offset += features.length;
    // Detect ArcGIS servers that ignore resultOffset and return duplicate pages
    if (addedThisPage === 0) {
      hitServerCap = true;
      break;
    }
    if (!data?.exceededTransferLimit && features.length < Math.min(pageSize, remaining)) {
      exhausted = true;
      break;
    }
    if (mapped.length >= maxRecords && data?.exceededTransferLimit) {
      hitServerCap = true;
      break;
    }
  }

  return { records: mapped, pagesFetched, hitServerCap, exhausted };
}

async function queryArcGisUrl(
  queryUrl: string,
  jurisdictionId: string,
  limit: number,
  orderBy?: string,
  options: { daysBack?: number; exhaustDateRange?: boolean } = {}
): Promise<ArcGisPageResult> {
  validateExternalMunicipalUrl(queryUrl);
  const exhaustDateRange = Boolean(options.exhaustDateRange);
  const daysBack = Math.min(Math.max(options.daysBack ?? 183, 1), 730);
  const maxTotal = exhaustDateRange ? Math.min(Math.max(limit, 1000), 5000) : Math.min(Math.max(limit, 10), 2500);
  const thresholdMeta = getJurisdictionFreshnessThresholds(jurisdictionId);
  const dateField = thresholdMeta.dateFilterField;

  // Attempt date-window partitioning when exhausting full date ranges on sources with a known date field
  if (exhaustDateRange && dateField) {
    const now = new Date();
    const start = new Date(now.getTime() - daysBack * 86400000);
    const windowDays = daysBack > 90 ? 30 : Math.max(7, Math.ceil(daysBack / 4));
    const dedup = new Map<string, RawPermitInput>();
    let totalPages = 0;
    let allExhausted = true;
    let datePartitionWorked = false;

    try {
      for (let cursorMs = now.getTime(); cursorMs > start.getTime() && dedup.size < maxTotal; cursorMs -= windowDays * 86400000) {
        const winEnd = new Date(cursorMs).toISOString().slice(0, 10);
        const winStart = new Date(Math.max(start.getTime(), cursorMs - windowDays * 86400000)).toISOString().slice(0, 10);
        // ArcGIS SQL standard DATE literal works on FeatureServer/MapServer date fields
        const where = `${dateField} >= DATE '${winStart}' AND ${dateField} <= DATE '${winEnd}'`;
        const winRes = await fetchArcGisWindow(queryUrl, jurisdictionId, where, Math.min(1000, maxTotal - dedup.size), orderBy);
        datePartitionWorked = true;
        totalPages += winRes.pagesFetched;
        if (!winRes.exhausted) allExhausted = false;
        for (const rec of winRes.records) {
          dedup.set(rec.permitNumber, rec);
        }
      }
      if (datePartitionWorked) {
        const exhausted = allExhausted && dedup.size < maxTotal;
        return {
          records: Array.from(dedup.values()),
          pagesFetched: totalPages,
          exhaustedDateRange: exhausted,
          usedDatePartitioning: true,
          note: exhausted
            ? `Date-window partitioned across ${daysBack}d (${totalPages} page(s), range exhausted).`
            : `Date-window partitioned across ${daysBack}d (${totalPages} page(s), reached safety cap ${maxTotal}).`,
        };
      }
    } catch {
      // Fall back to standard resultOffset pagination if server rejects DATE literal filtering
    }
  }

  const res = await fetchArcGisWindow(queryUrl, jurisdictionId, '1=1', maxTotal, orderBy);
  // Check if fetched oldest record already covers daysBack
  const cutoffIso = new Date(Date.now() - daysBack * 86400000).toISOString().slice(0, 10);
  const oldestFetched = res.records
    .map((r) => cleanIsoDate(r.issuedDate || r.appliedDate || r.statusDate))
    .filter((d): d is string => Boolean(d))
    .sort()[0];
  const coveredDaysBack = Boolean(oldestFetched && oldestFetched <= cutoffIso);
  const exhausted = res.exhausted || coveredDaysBack;

  return {
    records: res.records,
    pagesFetched: res.pagesFetched,
    exhaustedDateRange: exhausted,
    usedDatePartitioning: false,
    note: `Fetched ${res.records.length} record(s) across ${res.pagesFetched} page(s)${
      exhausted ? ' (date range exhausted).' : res.hitServerCap ? ' (hit server/limit cap — use date-window partitioning or import).' : '.'
    }`,
  };
}

async function collectArcGis(
  def: JurisdictionDefinition,
  customArcgisUrl: string | undefined,
  limit: number,
  options: { daysBack?: number; exhaustDateRange?: boolean } = {}
): Promise<{ records: RawPermitInput[]; pagesFetched: number; exhaustedDateRange: boolean; note?: string }> {
  const targetUrl = (customArcgisUrl || def.arcgisQueryUrl || '').trim();
  if (!targetUrl) {
    throw new Error(
      def.id === 'brookhaven'
        ? 'Brookhaven FeatureServer query URL is not configured yet. Paste the discovered ArcGIS FeatureServer .../query URL in Collectors settings.'
        : `No ArcGIS endpoint configured for ${def.name}.`
    );
  }

  const normalizedQueryUrl = /\/query\/?$/i.test(targetUrl)
    ? targetUrl
    : `${targetUrl.replace(/\/+$/, '')}/query`;

  const preferredOrder = ARCGIS_ORDER_FIELDS[def.id];
  try {
    const res = await queryArcGisUrl(normalizedQueryUrl, def.id, limit, preferredOrder, options);
    const notes: string[] = [];
    if (res.note) notes.push(res.note);
    if (def.id === 'cobb' && res.records.length > 0) {
      const enrichNote = await enrichCobbTaxAssessor(res.records);
      if (enrichNote) notes.push(enrichNote);
    }
    return {
      records: res.records,
      pagesFetched: res.pagesFetched,
      exhaustedDateRange: res.exhaustedDateRange,
      ...(notes.length > 0 ? { note: notes.join(' ') } : {}),
    };
  } catch (firstErr: any) {
    if (preferredOrder) {
      // Retry without orderByFields in case the layer disables SQL ordering
      const res = await queryArcGisUrl(normalizedQueryUrl, def.id, limit, undefined, options);
      const notes = [`Fetched without server ordering (${firstErr?.message || 'fallback'}).`];
      if (res.note) notes.push(res.note);
      if (def.id === 'cobb' && res.records.length > 0) {
        const enrichNote = await enrichCobbTaxAssessor(res.records);
        if (enrichNote) notes.push(enrichNote);
      }
      return {
        records: res.records,
        pagesFetched: res.pagesFetched,
        exhaustedDateRange: res.exhaustedDateRange,
        note: notes.join(' '),
      };
    }
    throw firstErr;
  }
}

interface PdfTextItem {
  x: number;
  y: number;
  str: string;
}

async function extractPdfPageItems(buffer: Uint8Array, maxPages = 8): Promise<PdfTextItem[][]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: buffer, verbosity: 0 }).promise;
  const pageCount = Math.min(doc.numPages, maxPages);
  const pages: PdfTextItem[][] = [];
  for (let p = 1; p <= pageCount; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const items: PdfTextItem[] = [];
    for (const rawItem of tc.items as any[]) {
      const str = cleanStr(rawItem?.str);
      if (!str) continue;
      items.push({
        x: Math.round(rawItem.transform?.[4] ?? 0),
        y: Math.round(rawItem.transform?.[5] ?? 0),
        str,
      });
    }
    pages.push(items);
  }
  return pages;
}

function parseDouglasvillePdf(pages: PdfTextItem[][], sourceUrl: string): RawPermitInput[] {
  const results: RawPermitInput[] = [];
  for (const items of pages) {
    // Identify anchors by Project # at left margin (x <= 50, pattern J25-0687 or similar)
    const anchors = items
      .filter((it) => it.x <= 55 && /^[A-Z]\d{2}-\d{3,5}$/i.test(it.str))
      .sort((a, b) => b.y - a.y);

    for (let i = 0; i < anchors.length; i++) {
      const topY = anchors[i].y + 8;
      const bottomY = i + 1 < anchors.length ? anchors[i + 1].y + 8 : 0;
      const block = items.filter((it) => it.y <= topY && it.y > bottomY);

      const permitNumber = anchors[i].str;
      const dateCol = block.filter((it) => it.x < 75 && /\d{1,2}\/\d{1,2}\/\d{2,4}/.test(it.str));
      const issuedDate = dateCol.length ? toIsoDate(dateCol[0].str) : null;

      const addrCol = block
        .filter((it) => it.x >= 75 && it.x < 188)
        .sort((a, b) => b.y - a.y);
      const address = addrCol[0]?.str || '';
      if (!address) continue;
      const subdivision = addrCol[1]?.str || undefined;
      const lot = addrCol[2]?.str || undefined;

      const statCol = block
        .filter((it) => it.x >= 188 && it.x < 305)
        .sort((a, b) => b.y - a.y)
        .map((it) => it.str)
        .join(' ');

      const typeCol = block
        .filter((it) => it.x >= 305 && it.x < 390)
        .sort((a, b) => b.y - a.y)
        .map((it) => it.str)
        .join(' ');

      const valCol = block.find((it) => it.x >= 390 && it.x < 455 && /\$?\d/.test(it.str));
      const sqftCol = block.find((it) => it.x >= 515 && it.x < 575 && /\d/.test(it.str));

      const applicantCol = block
        .filter((it) => it.x >= 615)
        .sort((a, b) => b.y - a.y)
        .map((it) => it.str);
      const applicantName = applicantCol[0] || undefined;
      const phoneLine = applicantCol.find((l) => /\(\d{3}\)\s*\d{3}-\d{4}/.test(l));

      results.push({
        permitNumber,
        address,
        city: 'Douglasville',
        state: 'GA',
        subdivision,
        lot,
        rawType: typeCol || statCol || 'Building Permit',
        rawSubtype: statCol || undefined,
        status: issuedDate ? 'Issued' : 'Active',
        issuedDate,
        valuation: toNum(valCol?.str),
        sqft: toNum(sqftCol?.str) ? Math.round(Number(toNum(sqftCol?.str))) : null,
        applicantName,
        contractorPhone: phoneLine,
        sourceType: 'pdf',
        sourceUrl,
      });
    }
  }
  return results;
}

function parseGwinnettPdf(pages: PdfTextItem[][], sourceUrl: string): RawPermitInput[] {
  const results: RawPermitInput[] = [];
  for (const items of pages) {
    // Each permit block starts with CASE NUMBER value around x 110..220 on same y as "CASE NUMBER"
    const caseLabels = items
      .filter((it) => /^CASE\s*NUMBER$/i.test(it.str))
      .sort((a, b) => b.y - a.y);

    for (let i = 0; i < caseLabels.length; i++) {
      const headerY = caseLabels[i].y;
      const nextHeaderY = i + 1 < caseLabels.length ? caseLabels[i + 1].y + 10 : 0;
      const block = items.filter((it) => it.y <= headerY + 8 && it.y > nextHeaderY);

      const headerLine = block
        .filter((it) => Math.abs(it.y - headerY) <= 4)
        .sort((a, b) => a.x - b.x);
      const permitNumber =
        headerLine.find((it) => it.x > caseLabels[i].x + 20 && /^[A-Z]{2,5}\d{4}-\d+/i.test(it.str))?.str ||
        headerLine.find((it) => /^[A-Z0-9-]{6,}$/i.test(it.str) && !/CASE|PARCEL|ISSUED/i.test(it.str))?.str ||
        '';
      if (!permitNumber) continue;

      const issuedStr = headerLine.find((it) => /\d{1,2}\/\d{1,2}\/\d{2,4}/.test(it.str))?.str;
      const parcelItem = headerLine.find((it) => it.x > 250 && it.x < 350 && /\d/.test(it.str));

      const findFieldAfterLabel = (labelRegex: RegExp): string => {
        const lbl = block.find((it) => labelRegex.test(it.str));
        if (!lbl) return '';
        const sameRow = block
          .filter((it) => Math.abs(it.y - lbl.y) <= 4 && it.x > lbl.x + 8)
          .sort((a, b) => a.x - b.x);
        // Stop before another label far to the right
        if (lbl.x < 250) {
          return sameRow.filter((it) => it.x < 350).map((it) => it.str).join(' ');
        }
        return sameRow.map((it) => it.str).join(' ');
      };

      const address = findFieldAfterLabel(/^ST ADDRESS/i) || findFieldAfterLabel(/^ADDRESS/i);
      if (!address) continue;
      const commRes = findFieldAfterLabel(/^COMM\/RES/i);
      const useOfConst = findFieldAfterLabel(/^USE OF CONST/i) || findFieldAfterLabel(/^TYPE OF WORK/i);
      const estCost = findFieldAfterLabel(/^ESTIMATED COST/i);
      const heatedArea = findFieldAfterLabel(/^HEATED AREA/i);
      const contractor = findFieldAfterLabel(/^CONTRACTOR/i);
      const contractorLbl = block.find((it) => /^CONTRACTOR/i.test(it.str));
      let contractorPhone = '';
      if (contractorLbl) {
        const phoneItem = block.find(
          (it) =>
            it.x > contractorLbl.x + 8 &&
            it.x < 570 &&
            it.y <= contractorLbl.y &&
            /^(\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}|\d{10})$/.test(it.str)
        );
        if (phoneItem) contractorPhone = phoneItem.str;
      }
      const subdivision = findFieldAfterLabel(/^SUBDIVISION/i);

      results.push({
        permitNumber,
        address,
        city: 'Gwinnett County',
        state: 'GA',
        parcelId: parcelItem?.str || undefined,
        subdivision: subdivision || undefined,
        rawType: useOfConst || commRes || 'Building Permit',
        rawSubtype: commRes || undefined,
        occupancyType: commRes || undefined,
        status: 'Issued',
        issuedDate: toIsoDate(issuedStr),
        valuation: toNum(estCost),
        sqft: toNum(heatedArea) ? Math.round(Number(toNum(heatedArea))) : null,
        contractorName: contractor || undefined,
        contractorPhone: contractorPhone || undefined,
        sourceType: 'pdf',
        sourceUrl,
      });
    }

    // Fallback line-based match for Development Permit Reports if no CASE NUMBER headers matched
    if (caseLabels.length === 0) {
      const rowMap = new Map<number, PdfTextItem[]>();
      for (const it of items) {
        const bucket = Math.round(it.y / 4) * 4;
        const arr = rowMap.get(bucket) || [];
        arr.push(it);
        rowMap.set(bucket, arr);
      }
      const rows = Array.from(rowMap.entries())
        .sort((a, b) => b[0] - a[0])
        .map(([, arr]) => arr.sort((a, b) => a.x - b.x).map((x) => x.str).join(' '));

      for (const line of rows) {
        const m = line.match(/\b((?:DEV|LDP|BLD|RES|COM)\d{2,4}-\d{3,6})\b/i);
        if (!m) continue;
        const dateM = line.match(/\b(\d{1,2}\/\d{1,2}\/\d{2,4})\b/);
        results.push({
          permitNumber: m[1],
          address: line.replace(m[1], '').replace(dateM?.[0] || '', '').trim().slice(0, 120) || 'Gwinnett County Development Permit',
          city: 'Gwinnett County',
          state: 'GA',
          rawType: /dev|ldp/i.test(m[1]) ? 'Residential Land Disturbance / Development Permit' : 'Building Permit',
          status: 'Issued',
          issuedDate: dateM ? toIsoDate(dateM[1]) : null,
          sourceType: 'pdf',
          sourceUrl,
        });
      }
    }
  }
  return results;
}

function parseGenericTabularPdf(
  pages: PdfTextItem[][],
  city: string,
  sourceUrl: string
): RawPermitInput[] {
  const results: RawPermitInput[] = [];
  for (const items of pages) {
    const rowMap = new Map<number, PdfTextItem[]>();
    for (const it of items) {
      const bucket = Math.round(it.y / 5) * 5;
      const arr = rowMap.get(bucket) || [];
      arr.push(it);
      rowMap.set(bucket, arr);
    }
    const rows = Array.from(rowMap.entries())
      .sort((a, b) => b[0] - a[0])
      .map(([, arr]) => arr.sort((a, b) => a.x - b.x).map((x) => x.str).join(' '));

    for (const line of rows) {
      const pMatch = line.match(/\b([A-Z]{1,6}-?\d{2,4}-?\d{2,6})\b/);
      if (!pMatch) continue;
      if (/^(GA|USA|PDF|PAGE)$/i.test(pMatch[1])) continue;
      const dateMatch = line.match(/\b(\d{1,2}\/\d{1,2}\/\d{2,4})\b/);
      const valMatch = line.match(/\$[\d,]+(?:\.\d{2})?/);
      const addrMatch = line.match(
        /\b(\d{1,6}\s+[A-Z0-9\s.'-]{3,45}\b(?:ST|RD|AVE|DR|LN|CT|CIR|BLVD|PKWY|PL|WAY|TRL|TER)\b[^,$]*)/i
      );
      if (!addrMatch && !dateMatch) continue;
      results.push({
        permitNumber: pMatch[1],
        address: addrMatch ? cleanStr(addrMatch[1]) : `${city} Permit ${pMatch[1]}`,
        city,
        state: 'GA',
        rawType: line.slice(0, 120),
        status: 'Reported',
        issuedDate: dateMatch ? toIsoDate(dateMatch[1]) : null,
        valuation: valMatch ? toNum(valMatch[0]) : null,
        sourceType: 'pdf',
        sourceUrl,
      });
    }
  }
  return results;
}

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function scorePdfReportRecency(text: string, href: string): number {
  const combined = `${text} ${href}`.replace(/\u00a0/g, ' ');
  // 1. Month name + 4-digit year (use the latest match if it's a date range like "Nov 23, 2026 - Nov 27, 2026")
  let best = 0;
  const namedMatches = combined.matchAll(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s*[-_,./\s]?\s*(?:(\d{1,2})(?:st|nd|rd|th)?[-_,./\s]+)?(20\d{2})\b/gi
  );
  for (const m of namedMatches) {
    const month = MONTH_NAME_MAP[m[1].toLowerCase()] || 0;
    const day = m[2] ? Math.min(31, Number(m[2])) : 1;
    const year = Number(m[3]);
    if (year >= 2015 && year <= 2035 && month >= 1 && month <= 12) {
      best = Math.max(best, year * 10000 + month * 100 + day);
    }
  }
  if (best > 0) return best;

  // 2. Numeric MM.YYYY or MM-YYYY (e.g. douglasville-monthly-permit-report-10.2026.pdf)
  const mmYyyy = combined.matchAll(/\b(0?[1-9]|1[0-2])[.\-_](20\d{2})\b/g);
  for (const m of mmYyyy) {
    const year = Number(m[2]);
    const month = Number(m[1]);
    if (year >= 2015 && year <= 2035) {
      best = Math.max(best, year * 10000 + month * 100 + 1);
    }
  }
  if (best > 0) return best;

  // 3. Compact MMDDYYYY (e.g. 06152026)
  const compact = combined.matchAll(/\b(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(20\d{2})\b/g);
  for (const m of compact) {
    const year = Number(m[3]);
    const month = Number(m[1]);
    const day = Number(m[2]);
    if (year >= 2015 && year <= 2035) {
      best = Math.max(best, year * 10000 + month * 100 + day);
    }
  }
  if (best > 0) return best;

  // 4. Short MM-DD-YY (e.g. 11-23-26-11-27-26)
  const shortY = combined.matchAll(/\b(0?[1-9]|1[0-2])-(0?[1-9]|[12]\d|3[01])-(2\d)\b/g);
  for (const m of shortY) {
    const year = 2000 + Number(m[3]);
    const month = Number(m[1]);
    const day = Number(m[2]);
    best = Math.max(best, year * 10000 + month * 100 + day);
  }
  return best;
}

async function collectPdfJurisdiction(
  def: JurisdictionDefinition,
  maxReports = 2
): Promise<{ records: RawPermitInput[]; note?: string }> {
  const indexUrls = def.reportIndexUrls || [];
  if (!indexUrls.length) {
    throw new Error(`No PDF report index configured for ${def.name}.`);
  }

  const discovered = new Map<string, { url: string; score: number; order: number; label: string }>();
  let order = 0;
  for (const idxUrl of indexUrls) {
    validateExternalMunicipalUrl(idxUrl);
    const res = await fetch(idxUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AZRE-PIE/1.0)' },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) continue;
    const html = await res.text();
    const $ = cheerio.load(html);
    const base = new URL(idxUrl);

    $('a[href]').each((_, el) => {
      const rawHref = ($(el).attr('href') || '').trim().replace(/\?amp;/g, '?');
      if (!rawHref) return;
      const lower = rawHref.toLowerCase();
      const isMatch =
        lower.includes('.pdf') ||
        lower.includes('/documentcenter/view/') ||
        (lower.includes('/documents/d/') && lower.includes('permit'));
      if (!isMatch) return;
      try {
        const abs = new URL(rawHref, base).toString();
        validateExternalMunicipalUrl(abs);
        const label = cleanStr($(el).text());
        const score = scorePdfReportRecency(label, abs);
        const existing = discovered.get(abs);
        if (!existing || score > existing.score) {
          discovered.set(abs, { url: abs, score, order: existing?.order ?? order++, label });
        }
      } catch {
        // Ignore invalid/disallowed hrefs
      }
    });
  }

  if (discovered.size === 0) {
    return {
      records: [],
      note: 'No downloadable PDF report links found on index page.',
    };
  }

  // Always prioritize newest parsed report date descending (handles chronological & reverse-chronological municipal pages)
  const prioritized = Array.from(discovered.values())
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.order - b.order))
    .slice(0, maxReports);

  const allRecords: RawPermitInput[] = [];
  for (const item of prioritized) {
    const pdfUrl = item.url;
    try {
      const downloadUrl =
        def.id === 'gwinnett' && !pdfUrl.includes('download=true')
          ? `${pdfUrl}${pdfUrl.includes('?') ? '&' : '?'}download=true`
          : pdfUrl;
      validateExternalMunicipalUrl(downloadUrl);
      const pdfRes = await fetch(downloadUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AZRE-PIE/1.0)' },
        signal: AbortSignal.timeout(15000),
      });
      if (!pdfRes.ok) continue;
      const ct = (pdfRes.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('pdf') && !ct.includes('octet-stream')) continue;
      const arrBuf = await pdfRes.arrayBuffer();
      if (arrBuf.byteLength > 20 * 1024 * 1024) continue;
      const pages = await extractPdfPageItems(new Uint8Array(arrBuf), 8);

      let parsed: RawPermitInput[] = [];
      if (def.id === 'douglasville') {
        parsed = parseDouglasvillePdf(pages, downloadUrl);
      } else if (def.id === 'gwinnett') {
        parsed = parseGwinnettPdf(pages, downloadUrl);
      } else {
        parsed = parseGenericTabularPdf(pages, def.name, downloadUrl);
      }
      allRecords.push(...parsed);
    } catch {
      // Skip unreadable PDF and proceed to next report
    }
  }

  const pickedLabels = prioritized.map((p) => p.label || p.url.split('/').pop()).filter(Boolean).join('; ');
  return {
    records: allRecords,
    note: `Scanned ${prioritized.length} newest report PDF(s) from ${discovered.size} discovered links${pickedLabels ? ` (${pickedLabels})` : ''}.`,
  };
}

function parseCherokeeCards(html: string, sourceUrl: string): RawPermitInput[] {
  const $ = cheerio.load(html);
  const records: RawPermitInput[] = [];

  $('.cs-wrapper').each((_, wrap) => {
    const $wrap = $(wrap);
    const permitNumber = cleanStr($wrap.find('#app a').first().text());
    if (!permitNumber) return;

    let workDescription = '';
    let rawType = '';
    let appliedDate: string | null = null;
    let status = 'Pending';
    let contractorName: string | undefined;
    let applicantName: string | undefined;
    let ownerName: string | undefined;
    let address = '';
    let city = 'Cherokee County';
    let zip: string | undefined;
    let parcelId: string | undefined;

    $wrap.find('.cs-section').each((__, sec) => {
      const $sec = $(sec);
      const label = cleanStr($sec.find('.label').first().text()).toLowerCase();
      if (!label) return;

      const clone = $sec.clone();
      clone.find('.label').remove();
      const bodyText = cleanStr(clone.text());

      if (label === 'description') {
        workDescription = bodyText;
      } else if (label === 'type') {
        rawType = bodyText;
      } else if (label === 'date entered') {
        appliedDate = cleanIsoDate(bodyText);
      } else if (label === 'status') {
        status = bodyText || 'Pending';
      } else if (label === 'contacts') {
        $sec.find('span.link .clickable').each((___, nameEl) => {
          const contactName = cleanStr($(nameEl).text());
          const roleText = cleanStr($(nameEl).parent().next('div').text()).toLowerCase();
          if (!contactName) return;
          if (/contractor/.test(roleText) && !contractorName) contractorName = contactName;
          else if (/owner/.test(roleText) && !ownerName) ownerName = contactName;
          else if (/applicant/.test(roleText) && !applicantName) applicantName = contactName;
        });
      } else if (label === 'locations') {
        const rawLoc = cleanStr($sec.find('span.clickable').first().text());
        parcelId = cleanStr($sec.find('p').first().text()) || undefined;
        // e.g. "812 High Brooke Tr Canton, GA30115"
        const locMatch = rawLoc.match(/^(.+?)\s+([A-Za-z][A-Za-z\s.'-]{2,25}),\s*GA\s*(\d{5})?$/i);
        if (locMatch) {
          address = cleanStr(locMatch[1]);
          city = cleanStr(locMatch[2]);
          zip = locMatch[3] || undefined;
        } else {
          address = rawLoc;
        }
      }
    });

    if (!address) return;
    records.push({
      permitNumber,
      address,
      city,
      state: 'GA',
      zip,
      parcelId,
      rawType: rawType || 'Building Permit',
      workDescription: workDescription || undefined,
      status,
      appliedDate,
      contractorName,
      applicantName,
      ownerName,
      sourceType: 'html',
      sourceUrl,
    });
  });

  return records;
}

async function collectCherokeeHtml(
  _def: JurisdictionDefinition,
  daysBack = 30
): Promise<{ records: RawPermitInput[]; note?: string; workerFallback?: boolean }> {
  const reportUrl = 'https://www.cherokeecountyga.gov/cherokeestatus/permit-applications-report.php';
  validateExternalMunicipalUrl(reportUrl);

  const dParam = daysBack <= 7 ? '7' : daysBack <= 14 ? '14' : daysBack <= 21 ? '21' : '30';
  const types = [
    { code: 'BD', maxPages: 2 },
    { code: 'DE', maxPages: 1 },
    { code: 'ER', maxPages: 1 },
  ];

  const dedup = new Map<string, RawPermitInput>();
  const summaryParts: string[] = [];

  for (const t of types) {
    let typeCount = 0;
    for (let page = 0; page < t.maxPages; page++) {
      const body = new URLSearchParams({
        d: dParam,
        recordstart: String(page * 50),
        application_number: '',
        descript: '',
        contact_name: '',
        street_address: '',
        pin: '',
        map: '',
        filter: 'dateentered',
        sortorder: 'desc',
        bythis: t.code,
      });
      try {
        const res = await fetch(reportUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'Mozilla/5.0 (compatible; AZRE-PIE/1.0)',
          },
          body: body.toString(),
          signal: AbortSignal.timeout(12000),
        });
        if (!res.ok) break;
        const html = await res.text();
        const parsed = parseCherokeeCards(html, reportUrl);
        if (parsed.length === 0) break;
        for (const rec of parsed) {
          if (!dedup.has(rec.permitNumber)) {
            dedup.set(rec.permitNumber, rec);
            typeCount++;
          }
        }
        if (parsed.length < 45) break;
      } catch {
        break;
      }
    }
    if (typeCount > 0) summaryParts.push(`${t.code}:${typeCount}`);
  }

  const records = Array.from(dedup.values());
  if (records.length === 0) {
    return {
      records: [],
      workerFallback: true,
      note: 'Cherokee Status returned no parseable permit cards; requires interactive browser session or CSV/Excel export.',
    };
  }
  return {
    records,
    note: `Collected ${records.length} live Cherokee Status applications (${summaryParts.join(', ')}).`,
  };
}

async function dispatchPlaywrightWorker(
  def: JurisdictionDefinition,
  daysBack: number
): Promise<{ configured: boolean; records: RawPermitInput[]; note?: string }> {
  const workerUrlRaw = (process.env.PIE_PLAYWRIGHT_WORKER_URL || '').trim();
  if (!workerUrlRaw) {
    return {
      configured: false,
      records: [],
      note: `Browser automation portal (${def.collectionMethod}). Configure PIE_PLAYWRIGHT_WORKER_URL or import a CSV/XLSX/PDF export from the portal.`,
    };
  }
  const workerUrl = validateWorkerUrl(workerUrlRaw);
  const token = (process.env.PIE_PLAYWRIGHT_WORKER_TOKEN || '').trim();

  const res = await fetch(workerUrl.toString(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      jurisdictionId: def.id,
      jurisdictionName: def.name,
      portalUrl: def.portalUrl,
      daysBack,
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) {
    throw new Error(`Playwright worker HTTP ${res.status}`);
  }
  const json = await res.json();
  const rows: any[] = Array.isArray(json?.records) ? json.records : [];
  const records: RawPermitInput[] = rows
    .filter((r) => r && r.permitNumber && r.address)
    .map((r) => ({
      permitNumber: cleanStr(r.permitNumber),
      address: cleanStr(r.address),
      city: cleanStr(r.city) || def.name,
      state: cleanStr(r.state) || 'GA',
      zip: cleanStr(r.zip) || undefined,
      parcelId: cleanStr(r.parcelId) || undefined,
      rawType: cleanStr(r.rawType || 'Building Permit'),
      rawSubtype: cleanStr(r.rawSubtype) || undefined,
      workDescription: cleanStr(r.workDescription) || undefined,
      status: cleanStr(r.status || 'Active'),
      inspectionStatus: cleanStr(r.inspectionStatus) || undefined,
      appliedDate: toIsoDate(r.appliedDate),
      issuedDate: toIsoDate(r.issuedDate),
      finalInspectionDate: toIsoDate(r.finalInspectionDate),
      coDate: toIsoDate(r.coDate),
      valuation: toNum(r.valuation),
      sqft: toNum(r.sqft),
      applicantName: cleanStr(r.applicantName) || undefined,
      ownerName: cleanStr(r.ownerName) || undefined,
      developerCompany: cleanStr(r.developerCompany) || undefined,
      contractorName: cleanStr(r.contractorName) || undefined,
      contractorPhone: cleanStr(r.contractorPhone) || undefined,
      contractorEmail: cleanStr(r.contractorEmail) || undefined,
      sourceType: 'browser_worker',
      sourceUrl: def.portalUrl,
      rawAttributes: r,
    }));

  return { configured: true, records, note: json?.note };
}

export async function parseImportedReportFile(
  jurisdictionId: string,
  fileName: string,
  base64Content: string
): Promise<RawPermitInput[]> {
  const def = JURISDICTION_DEFINITIONS.find((j) => j.id === jurisdictionId);
  if (!def) throw new Error('Unknown jurisdiction.');
  const buffer = Buffer.from(base64Content, 'base64');
  if (buffer.byteLength === 0) throw new Error('Uploaded file is empty.');
  if (buffer.byteLength > 25 * 1024 * 1024) throw new Error('Uploaded file exceeds 25MB limit.');

  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf')) {
    const pages = await extractPdfPageItems(new Uint8Array(buffer), 25);
    if (jurisdictionId === 'douglasville') return parseDouglasvillePdf(pages, def.portalUrl || '');
    if (jurisdictionId === 'gwinnett') return parseGwinnettPdf(pages, def.portalUrl || '');
    return parseGenericTabularPdf(pages, def.name, def.portalUrl || '');
  }

  // Spreadsheet / CSV parsing via SheetJS
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) return [];
  const rows = XLSX.utils.sheet_to_json<Record<string, any>>(wb.Sheets[firstSheet], { defval: '' });

  const pick = (row: Record<string, any>, patterns: RegExp[]): any => {
    for (const key of Object.keys(row)) {
      if (patterns.some((p) => p.test(key.trim()))) {
        if (row[key] !== '' && row[key] !== null && row[key] !== undefined) return row[key];
      }
    }
    return '';
  };

  const parsed: RawPermitInput[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const permitNumber = cleanStr(
      pick(row, [
        /permit\s*(#|no|num|number|id)/i,
        /case\s*(#|no|num|number)/i,
        /record\s*(#|id|no|number)/i,
        /project\s*(#|no|number)/i,
        /application\s*(#|no|number)/i,
        /job\s*id/i,
      ])
    );
    const address = cleanStr(
      pick(row, [/address/i, /location/i, /site/i, /street/i])
    );
    if (!permitNumber || !address) continue;

    parsed.push({
      permitNumber,
      address,
      city: cleanStr(pick(row, [/^city$/i])) || def.name,
      state: cleanStr(pick(row, [/^state$/i])) || 'GA',
      zip: cleanStr(pick(row, [/zip|postal/i])) || undefined,
      parcelId: cleanStr(pick(row, [/parcel|pin|apn/i])) || undefined,
      subdivision: cleanStr(pick(row, [/subdivision/i])) || undefined,
      lot: cleanStr(pick(row, [/^lot$/i])) || undefined,
      rawType: cleanStr(
        pick(row, [/permit\s*type/i, /case\s*type/i, /work\s*type/i, /category/i, /^type$/i]) ||
          'Imported Permit'
      ),
      rawSubtype: cleanStr(pick(row, [/sub\s*type/i, /construction\s*type/i, /class/i])) || undefined,
      workDescription: cleanStr(pick(row, [/description/i, /scope/i, /comments/i, /project\s*name/i])) || undefined,
      status: cleanStr(pick(row, [/status/i, /stage/i]) || 'Imported'),
      inspectionStatus: cleanStr(pick(row, [/inspection/i])) || undefined,
      appliedDate: toIsoDate(pick(row, [/appl(ied|ication).*date/i, /date\s*entered/i, /submitted/i])),
      issuedDate: toIsoDate(pick(row, [/issue.*date/i, /date\s*issued/i])),
      finalInspectionDate: toIsoDate(pick(row, [/final.*date/i, /complete/i])),
      coDate: toIsoDate(pick(row, [/\bco\b.*date/i, /occupancy/i])),
      valuation: toNum(pick(row, [/valu(e|ation)/i, /cost/i, /job\s*value/i])),
      sqft: toNum(pick(row, [/sq\s*ft|square\s*foot|heated\s*area|area/i])),
      applicantName: cleanStr(pick(row, [/applicant/i])) || undefined,
      ownerName: cleanStr(pick(row, [/owner/i])) || undefined,
      developerCompany: cleanStr(pick(row, [/developer|company|firm/i])) || undefined,
      contractorName: cleanStr(pick(row, [/contractor|builder/i])) || undefined,
      contractorPhone: cleanStr(pick(row, [/phone/i])) || undefined,
      contractorEmail: cleanStr(pick(row, [/email/i])) || undefined,
      sourceType: 'spreadsheet',
      sourceUrl: def.portalUrl,
      rawAttributes: row,
    });
  }
  return parsed;
}

// --- Persistence Layer (Supabase when pie_* tables exist, with Session Cache fallback) ---

interface SessionStore {
  permits: Map<string, PermitRecord>;
  events: PermitEvent[];
  runs: ScrapeRunRecord[];
  configs: Map<string, JurisdictionConfigOverride>;
  deeds: Map<string, DeedRecord>;
  reviews: Map<string, DeveloperReviewItem>;
}

const sessionStores = new Map<string, SessionStore>();

function getSessionStore(orgId: string): SessionStore {
  let store = sessionStores.get(orgId);
  if (!store) {
    store = {
      permits: new Map(),
      events: [],
      runs: [],
      configs: new Map(),
      deeds: new Map(),
      reviews: new Map(),
    };
    sessionStores.set(orgId, store);
  }
  return store;
}

function isMissingTableError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  const code = String(err?.code || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist')
  );
}

function dbRowToPermit(row: any): PermitRecord {
  const raw = row.raw_attributes || {};
  const correctionNotes: string[] = Array.isArray(row.correction_notes) ? [...row.correction_notes] : [];

  // Sanitize sentinel dates & DeKalb revision timestamp overwrite on every read
  let appliedDate = cleanIsoDate(row.applied_date);
  const issuedDate = cleanIsoDate(row.issued_date);
  const finalInspectionDate = cleanIsoDate(row.final_inspection_date);
  let coDate = cleanIsoDate(row.co_date);
  const statusDate = cleanIsoDate(row.status_date);

  if (row.jurisdiction_id === 'dekalb') {
    const addedIso = cleanIsoDate(raw.addedDateTime);
    const appIso = cleanIsoDate(raw.applicationDateTime);
    const modIso = cleanIsoDate(raw.lastModifiedDateTime);
    if (
      addedIso &&
      ((appliedDate && issuedDate && appliedDate > issuedDate) ||
        (appIso && modIso && raw.applicationDateTime === raw.lastModifiedDateTime))
    ) {
      if (appliedDate !== addedIso) {
        correctionNotes.push(
          `DeKalb applicationDateTime (${appliedDate || appIso}) replaced with intake addedDateTime (${addedIso}).`
        );
      }
      appliedDate = addedIso;
    }
    const realCo = cleanIsoDate(raw.cooIssuedDateTime);
    const tempRaw = toIsoDate(raw.temporaryCOOIssuedDateTime);
    if (tempRaw && isSentinelOrInvalidDate(tempRaw) && !realCo && coDate === tempRaw) {
      coDate = null;
      correctionNotes.push(`Ignored DeKalb placeholder temporaryCOOIssuedDateTime (${tempRaw}).`);
    }
  }

  // Re-extract parties with hardened generic-word & role separation rules (never blindly trust stale DB strings)
  // For DeKalb, ALWAYS discard stale developer_company/contractor_name/applicant_name from old rows (comments leaked previously!)
  const dev = extractDeveloperFields({
    contractorName: row.jurisdiction_id === 'dekalb' ? undefined : row.contractor_name,
    applicantName: row.jurisdiction_id === 'dekalb' ? undefined : row.applicant_name,
    ownerName: row.owner_name,
    developerCompany: row.jurisdiction_id === 'dekalb' ? undefined : row.developer_company,
    architectName: row.architect_name,
    contractorPhone: row.contractor_phone,
    contractorEmail: row.contractor_email,
    rawAttributes: raw,
  });

  // Clean Forsyth stale generic PermitClassDescription leaked into workDescription/rawSubtype
  const rawSubtype =
    row.jurisdiction_id === 'forsyth'
      ? cleanStr(raw.PermitClass) || undefined
      : row.raw_subtype || undefined;
  let workDescription: string | undefined =
    row.jurisdiction_id === 'forsyth' ? undefined : row.work_description || undefined;
  if (row.jurisdiction_id === 'dekalb' && raw.location) {
    const loc = cleanStr(raw.location);
    if (loc && (!workDescription || !workDescription.includes(loc))) {
      workDescription = [workDescription, loc].filter(Boolean).join(' · ');
    }
  }

  const prevHasStatusChange =
    Array.isArray(row.categories) && row.categories.includes('Permit status changes');
  const categories = classifyPermitCategories({
    rawType: row.raw_type || '',
    rawSubtype,
    workDescription,
    occupancyType: row.occupancy_type || undefined,
    address: row.address || '',
    status: row.status || 'Unknown',
    inspectionStatus: row.inspection_status || undefined,
    appliedDate,
    issuedDate,
    finalInspectionDate,
    coDate,
    hasStatusChange: prevHasStatusChange,
  });

  const valuation = row.valuation !== null && row.valuation !== undefined ? Number(row.valuation) : null;
  const sqft = row.sqft !== null && row.sqft !== undefined ? Number(row.sqft) : null;

  const validation = validatePermitRecord({
    address: row.address,
    parcelId: row.parcel_id,
    rawType: row.raw_type,
    rawSubtype,
    workDescription,
    occupancyType: row.occupancy_type,
    categories,
    appliedDate,
    issuedDate,
    finalInspectionDate,
    coDate,
    valuation,
    sqft,
    developerCompany: dev.developerCompany,
    ownerName: dev.ownerName,
    contractorName: dev.contractorName,
    applicantName: dev.applicantName,
    rawAttributes: raw,
  });

  // Always recompute luxury eligibility — never trust stale DB flags that allowed multifamily/$18M/flagged records
  const lux = evaluateLuxuryInfillCandidate({
    jurisdictionId: row.jurisdiction_id,
    categories,
    valuation,
    sqft,
    rawType: row.raw_type,
    rawSubtype,
    workDescription,
    occupancyType: row.occupancy_type,
    developerCompany: dev.developerCompany,
    contractorName: dev.contractorName,
    reviewStatus: validation.reviewStatus,
    validationFlags: validation.validationFlags,
  });

  const record: PermitRecord = {
    id: row.id,
    jurisdictionId: row.jurisdiction_id,
    jurisdictionName: row.jurisdiction_name,
    permitNumber: row.permit_number,
    address: row.address,
    normalizedAddress: row.normalized_address || normalizeAddressForMatch(row.address),
    city: row.city || undefined,
    state: row.state || 'GA',
    zip: row.zip || undefined,
    neighborhood: row.neighborhood || undefined,
    parcelId: row.parcel_id || undefined,
    subdivision: row.subdivision || undefined,
    lot: row.lot || undefined,
    rawType: row.raw_type || '',
    rawSubtype,
    workDescription,
    occupancyType: row.occupancy_type || undefined,
    categories,
    status: row.status || 'Unknown',
    inspectionStatus: row.inspection_status || undefined,
    appliedDate,
    issuedDate,
    finalInspectionDate,
    coDate,
    statusDate,
    valuation,
    assessedLandValue: toNum(row.assessed_land_value ?? raw.FMV_LAND),
    assessedBuildingValue: toNum(row.assessed_building_value ?? raw.FMV_BLDG),
    assessedTotalValue: toNum(row.assessed_total_value ?? raw.FMV_TOTAL),
    landSqft: toNum(row.land_sqft ?? raw.LAND_SQFT),
    landAcquisitionPrice: toNum(row.land_acquisition_price),
    landAcquisitionDate: cleanIsoDate(row.land_acquisition_date),
    salePrice: toNum(row.sale_price),
    saleDate: cleanIsoDate(row.sale_date),
    sqft,
    applicantName: dev.applicantName,
    ownerName: dev.ownerName,
    developerCompany: dev.developerCompany,
    contractorName: dev.contractorName,
    architectName: dev.architectName,
    contractorPhone: dev.contractorPhone,
    contractorEmail: dev.contractorEmail,
    isLuxuryCandidate: lux.isLuxuryCandidate,
    luxuryReason: lux.luxuryReason,
    reviewStatus: validation.reviewStatus,
    validationFlags: validation.validationFlags,
    correctionNotes: correctionNotes.length > 0 ? correctionNotes : undefined,
    sourceType: row.source_type || 'arcgis',
    sourceUrl: row.source_url || undefined,
    latitude: row.latitude ?? null,
    longitude: row.longitude ?? null,
    lastSeenAt: row.last_seen_at || row.updated_at || new Date().toISOString(),
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || new Date().toISOString(),
    rawAttributes: raw,
  };
  record.unitIdentifier = extractUnitIdentifier(record.address) || undefined;
  record.projectPhase =
    extractProjectPhase({
      rawType: record.rawType,
      rawSubtype: record.rawSubtype,
      workDescription: record.workDescription,
      address: record.address,
    }) || undefined;
  record.projectKey = getPermitProjectKey(record);
  return record;
}

function dbRowToEvent(row: any): PermitEvent {
  return {
    id: row.id,
    permitId: row.permit_id,
    jurisdictionId: row.jurisdiction_id,
    jurisdictionName: row.jurisdiction_name,
    permitNumber: row.permit_number,
    address: row.address,
    eventType: row.event_type,
    previousValue: row.previous_value,
    newValue: row.new_value,
    details: row.details || undefined,
    occurredAt: row.occurred_at,
  };
}

function dbRowToRun(row: any): ScrapeRunRecord {
  return {
    id: row.id,
    jurisdictionId: row.jurisdiction_id,
    jurisdictionName: row.jurisdiction_name,
    sourceType: row.source_type,
    status: row.status,
    recordsFetched: row.records_fetched ?? 0,
    recordsUpserted: row.records_upserted ?? 0,
    eventsDetected: row.events_detected ?? 0,
    durationMs: row.duration_ms ?? 0,
    message: row.message || undefined,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

async function checkSupabasePieAvailable(admin: SupabaseClient | null): Promise<boolean> {
  if (!admin) return false;
  const { error } = await admin.from('pie_permits').select('id').limit(1);
  if (error && isMissingTableError(error)) return false;
  return !error;
}

export async function getPieConfigs(
  admin: SupabaseClient | null,
  orgId: string
): Promise<Map<string, JurisdictionConfigOverride>> {
  const store = getSessionStore(orgId);
  if (await checkSupabasePieAvailable(admin)) {
    const { data, error } = await admin!
      .from('pie_jurisdiction_configs')
      .select('*')
      .eq('organization_id', orgId);
    if (!error && Array.isArray(data)) {
      const map = new Map<string, JurisdictionConfigOverride>();
      for (const row of data) {
        map.set(row.jurisdiction_id, {
          jurisdictionId: row.jurisdiction_id,
          customArcgisUrl: row.custom_arcgis_url || undefined,
          enabled: row.enabled !== false,
          updatedAt: row.updated_at,
        });
      }
      return map;
    }
  }
  return store.configs;
}

export async function savePieConfig(
  admin: SupabaseClient | null,
  orgId: string,
  config: JurisdictionConfigOverride
): Promise<{ persistenceMode: 'supabase' | 'session_cache'; config: JurisdictionConfigOverride }> {
  if (config.customArcgisUrl) {
    validateExternalMunicipalUrl(config.customArcgisUrl);
  }
  const now = new Date().toISOString();
  const saved: JurisdictionConfigOverride = {
    jurisdictionId: config.jurisdictionId,
    customArcgisUrl: config.customArcgisUrl?.trim() || undefined,
    enabled: config.enabled !== false,
    updatedAt: now,
  };
  getSessionStore(orgId).configs.set(config.jurisdictionId, saved);

  if (await checkSupabasePieAvailable(admin)) {
    const { error } = await admin!.from('pie_jurisdiction_configs').upsert(
      {
        organization_id: orgId,
        jurisdiction_id: saved.jurisdictionId,
        custom_arcgis_url: saved.customArcgisUrl || null,
        enabled: saved.enabled,
        updated_at: now,
      },
      { onConflict: 'organization_id,jurisdiction_id' }
    );
    if (!error) {
      return { persistenceMode: 'supabase', config: saved };
    }
  }
  return { persistenceMode: 'session_cache', config: saved };
}

async function upsertPermitsWithDiff(
  admin: SupabaseClient | null,
  orgId: string,
  def: JurisdictionDefinition,
  rawList: RawPermitInput[]
): Promise<{
  persistenceMode: 'supabase' | 'session_cache';
  upsertedCount: number;
  eventsDetected: number;
}> {
  const now = new Date().toISOString();
  const useSupabase = await checkSupabasePieAvailable(admin);
  const store = getSessionStore(orgId);

  // Deduplicate incoming batch by permitNumber
  const deduped = new Map<string, RawPermitInput>();
  for (const item of rawList) {
    if (!item.permitNumber) continue;
    deduped.set(item.permitNumber, item);
  }
  const items = Array.from(deduped.values());
  if (items.length === 0) {
    return {
      persistenceMode: useSupabase ? 'supabase' : 'session_cache',
      upsertedCount: 0,
      eventsDetected: 0,
    };
  }

  // Fetch existing permits for diffing
  const existingMap = new Map<string, PermitRecord>();
  if (useSupabase) {
    const nums = items.map((i) => i.permitNumber);
    const { data } = await admin!
      .from('pie_permits')
      .select('*')
      .eq('organization_id', orgId)
      .eq('jurisdiction_id', def.id)
      .in('permit_number', nums);
    for (const row of data || []) {
      existingMap.set(row.permit_number, dbRowToPermit(row));
    }
  } else {
    for (const item of items) {
      const key = `${def.id}::${item.permitNumber}`;
      const existing = store.permits.get(key);
      if (existing) existingMap.set(item.permitNumber, existing);
    }
  }

  const recordsToSave: PermitRecord[] = [];
  const eventsToSave: PermitEvent[] = [];

  for (const item of items) {
    const prev = existingMap.get(item.permitNumber);
    const statusChanged = Boolean(prev && prev.status !== item.status);
    const prevHasStatusChange = prev?.categories.includes('Permit status changes') ?? false;

    const appliedDate = cleanIsoDate(item.appliedDate ?? prev?.appliedDate ?? null);
    const issuedDate = cleanIsoDate(item.issuedDate ?? prev?.issuedDate ?? null);
    const finalInspectionDate = cleanIsoDate(item.finalInspectionDate ?? prev?.finalInspectionDate ?? null);
    const coDate = cleanIsoDate(item.coDate ?? prev?.coDate ?? null);
    const statusDate = cleanIsoDate(item.statusDate ?? prev?.statusDate ?? null);

    const categories = classifyPermitCategories({
      rawType: item.rawType,
      rawSubtype: item.rawSubtype,
      workDescription: item.workDescription,
      occupancyType: item.occupancyType,
      address: item.address,
      status: item.status,
      inspectionStatus: item.inspectionStatus,
      appliedDate,
      issuedDate,
      finalInspectionDate,
      coDate,
      hasStatusChange: statusChanged || prevHasStatusChange,
    });

    const dev = extractDeveloperFields({
      contractorName: item.contractorName || prev?.contractorName,
      applicantName: item.applicantName || prev?.applicantName,
      ownerName: item.ownerName || prev?.ownerName,
      developerCompany: item.developerCompany || prev?.developerCompany,
      architectName: item.architectName || prev?.architectName,
      contractorPhone: item.contractorPhone || prev?.contractorPhone,
      contractorEmail: item.contractorEmail || prev?.contractorEmail,
      rawAttributes: item.rawAttributes || prev?.rawAttributes,
    });
    const valuation = item.valuation ?? prev?.valuation ?? null;
    const sqft = item.sqft ?? prev?.sqft ?? null;

    const validation = validatePermitRecord({
      address: item.address,
      parcelId: item.parcelId || prev?.parcelId,
      rawType: item.rawType,
      rawSubtype: item.rawSubtype,
      workDescription: item.workDescription,
      occupancyType: item.occupancyType,
      categories,
      appliedDate,
      issuedDate,
      finalInspectionDate,
      coDate,
      valuation,
      sqft,
      developerCompany: dev.developerCompany,
      ownerName: dev.ownerName,
      contractorName: dev.contractorName,
      applicantName: dev.applicantName,
      rawAttributes: item.rawAttributes || prev?.rawAttributes,
    });

    const lux = evaluateLuxuryInfillCandidate({
      jurisdictionId: def.id,
      categories,
      valuation,
      sqft,
      rawType: item.rawType,
      rawSubtype: item.rawSubtype,
      workDescription: item.workDescription,
      occupancyType: item.occupancyType,
      developerCompany: dev.developerCompany,
      contractorName: dev.contractorName,
      reviewStatus: validation.reviewStatus,
      validationFlags: validation.validationFlags,
    });

    const permitId = prev?.id || randomUUID();
    const record: PermitRecord = {
      id: permitId,
      jurisdictionId: def.id,
      jurisdictionName: def.name,
      permitNumber: item.permitNumber,
      address: item.address,
      normalizedAddress: normalizeAddressForMatch(item.address),
      city: item.city || def.name,
      state: item.state || 'GA',
      zip: item.zip,
      neighborhood: item.neighborhood || prev?.neighborhood,
      parcelId: item.parcelId || prev?.parcelId,
      subdivision: item.subdivision || prev?.subdivision,
      lot: item.lot || prev?.lot,
      rawType: item.rawType,
      rawSubtype: item.rawSubtype,
      workDescription: item.workDescription,
      occupancyType: item.occupancyType,
      categories,
      status: item.status,
      inspectionStatus: item.inspectionStatus || prev?.inspectionStatus,
      appliedDate,
      issuedDate,
      finalInspectionDate,
      coDate,
      statusDate,
      valuation,
      assessedLandValue: item.assessedLandValue ?? prev?.assessedLandValue ?? null,
      assessedBuildingValue: item.assessedBuildingValue ?? prev?.assessedBuildingValue ?? null,
      assessedTotalValue: item.assessedTotalValue ?? prev?.assessedTotalValue ?? null,
      landSqft: item.landSqft ?? prev?.landSqft ?? null,
      landAcquisitionPrice: item.landAcquisitionPrice ?? prev?.landAcquisitionPrice ?? null,
      landAcquisitionDate: cleanIsoDate(item.landAcquisitionDate ?? prev?.landAcquisitionDate ?? null),
      salePrice: item.salePrice ?? prev?.salePrice ?? null,
      saleDate: cleanIsoDate(item.saleDate ?? prev?.saleDate ?? null),
      sqft,
      applicantName: dev.applicantName,
      ownerName: dev.ownerName,
      developerCompany: dev.developerCompany,
      contractorName: dev.contractorName,
      architectName: dev.architectName,
      contractorPhone: dev.contractorPhone,
      contractorEmail: dev.contractorEmail,
      isLuxuryCandidate: lux.isLuxuryCandidate,
      luxuryReason: lux.luxuryReason,
      reviewStatus: validation.reviewStatus,
      validationFlags: validation.validationFlags,
      correctionNotes: item.correctionNotes || prev?.correctionNotes,
      sourceType: item.sourceType,
      sourceUrl: item.sourceUrl || prev?.sourceUrl,
      latitude: item.latitude ?? prev?.latitude ?? null,
      longitude: item.longitude ?? prev?.longitude ?? null,
      lastSeenAt: now,
      createdAt: prev?.createdAt || now,
      updatedAt: now,
      rawAttributes: item.rawAttributes,
    };
    record.unitIdentifier = extractUnitIdentifier(record.address) || undefined;
    record.projectPhase =
      extractProjectPhase({
        rawType: record.rawType,
        rawSubtype: record.rawSubtype,
        workDescription: record.workDescription,
        address: record.address,
      }) || undefined;
    record.projectKey = getPermitProjectKey(record);
    recordsToSave.push(record);

    if (statusChanged && prev) {
      eventsToSave.push({
        id: randomUUID(),
        permitId,
        jurisdictionId: def.id,
        jurisdictionName: def.name,
        permitNumber: item.permitNumber,
        address: item.address,
        eventType: 'Permit status changes',
        previousValue: prev.status,
        newValue: item.status,
        details: `${def.name} permit ${item.permitNumber} changed from "${prev.status}" to "${item.status}".`,
        occurredAt: now,
      });
    }
    if (item.coDate && !prev?.coDate) {
      eventsToSave.push({
        id: randomUUID(),
        permitId,
        jurisdictionId: def.id,
        jurisdictionName: def.name,
        permitNumber: item.permitNumber,
        address: item.address,
        eventType: 'Certificates of occupancy',
        previousValue: null,
        newValue: `CO issued ${item.coDate}`,
        details: `Certificate of Occupancy recorded on ${item.coDate}.`,
        occurredAt: now,
      });
    }
    if (item.finalInspectionDate && !prev?.finalInspectionDate) {
      eventsToSave.push({
        id: randomUUID(),
        permitId,
        jurisdictionId: def.id,
        jurisdictionName: def.name,
        permitNumber: item.permitNumber,
        address: item.address,
        eventType: 'Final building inspections',
        previousValue: null,
        newValue: `Finaled ${item.finalInspectionDate}`,
        details: `Final building inspection completed on ${item.finalInspectionDate}.`,
        occurredAt: now,
      });
    }
    if (item.inspectionStatus && item.inspectionStatus !== prev?.inspectionStatus) {
      eventsToSave.push({
        id: randomUUID(),
        permitId,
        jurisdictionId: def.id,
        jurisdictionName: def.name,
        permitNumber: item.permitNumber,
        address: item.address,
        eventType: 'Construction inspection records',
        previousValue: prev?.inspectionStatus || null,
        newValue: item.inspectionStatus,
        details: `Inspection update: ${item.inspectionStatus}.`,
        occurredAt: now,
      });
    }
  }

  if (useSupabase) {
    const dbRows = recordsToSave.map((r) => ({
      id: r.id,
      organization_id: orgId,
      jurisdiction_id: r.jurisdictionId,
      jurisdiction_name: r.jurisdictionName,
      permit_number: r.permitNumber,
      address: r.address,
      normalized_address: r.normalizedAddress,
      city: r.city || null,
      state: r.state || 'GA',
      zip: r.zip || null,
      parcel_id: r.parcelId || null,
      subdivision: r.subdivision || null,
      lot: r.lot || null,
      raw_type: r.rawType,
      raw_subtype: r.rawSubtype || null,
      work_description: r.workDescription || null,
      occupancy_type: r.occupancyType || null,
      categories: r.categories,
      status: r.status,
      inspection_status: r.inspectionStatus || null,
      applied_date: r.appliedDate || null,
      issued_date: r.issuedDate || null,
      final_inspection_date: r.finalInspectionDate || null,
      co_date: r.coDate || null,
      status_date: r.statusDate || null,
      valuation: r.valuation ?? null,
      sqft: r.sqft ?? null,
      applicant_name: r.applicantName || null,
      owner_name: r.ownerName || null,
      developer_company: r.developerCompany || null,
      contractor_name: r.contractorName || null,
      contractor_phone: r.contractorPhone || null,
      contractor_email: r.contractorEmail || null,
      is_luxury_candidate: Boolean(r.isLuxuryCandidate),
      luxury_reason: r.luxuryReason || null,
      source_type: r.sourceType,
      source_url: r.sourceUrl || null,
      latitude: r.latitude ?? null,
      longitude: r.longitude ?? null,
      raw_attributes: r.rawAttributes || {},
      last_seen_at: r.lastSeenAt,
      updated_at: r.updatedAt,
    }));

    let upsertErr: any = null;
    let payloadRows: Array<Record<string, any>> = dbRows;
    for (let attempt = 0; attempt < 6; attempt++) {
      const res = await admin!
        .from('pie_permits')
        .upsert(payloadRows, { onConflict: 'organization_id,jurisdiction_id,permit_number' });
      upsertErr = res.error;
      if (!upsertErr) break;
      const missingColMatch = String(upsertErr.message || '').match(
        /Could not find the '([^']+)' column/
      );
      if (!missingColMatch?.[1]) break;
      const col = missingColMatch[1];
      payloadRows = payloadRows.map((row) => {
        const next = { ...row };
        delete next[col];
        return next;
      });
    }
    if (upsertErr) {
      throw new Error(`Supabase permit upsert failed: ${upsertErr.message}`);
    }

    if (eventsToSave.length > 0) {
      await admin!.from('pie_permit_events').insert(
        eventsToSave.map((e) => ({
          id: e.id,
          organization_id: orgId,
          permit_id: e.permitId,
          jurisdiction_id: e.jurisdictionId,
          jurisdiction_name: e.jurisdictionName,
          permit_number: e.permitNumber,
          address: e.address,
          event_type: e.eventType,
          previous_value: e.previousValue || null,
          new_value: e.newValue,
          details: e.details || null,
          occurred_at: e.occurredAt,
        }))
      );
    }

    return {
      persistenceMode: 'supabase',
      upsertedCount: recordsToSave.length,
      eventsDetected: eventsToSave.length,
    };
  }

  for (const r of recordsToSave) {
    store.permits.set(`${r.jurisdictionId}::${r.permitNumber}`, r);
  }
  if (eventsToSave.length > 0) {
    store.events = [...eventsToSave, ...store.events].slice(0, 1000);
  }
  return {
    persistenceMode: 'session_cache',
    upsertedCount: recordsToSave.length,
    eventsDetected: eventsToSave.length,
  };
}

async function recordScrapeRun(
  admin: SupabaseClient | null,
  orgId: string,
  run: ScrapeRunRecord
): Promise<void> {
  const store = getSessionStore(orgId);
  store.runs = [run, ...store.runs].slice(0, 200);

  if (await checkSupabasePieAvailable(admin)) {
    await admin!.from('pie_scrape_runs').insert({
      id: run.id,
      organization_id: orgId,
      jurisdiction_id: run.jurisdictionId,
      jurisdiction_name: run.jurisdictionName,
      source_type: run.sourceType,
      status: run.status,
      records_fetched: run.recordsFetched,
      records_upserted: run.recordsUpserted,
      events_detected: run.eventsDetected,
      duration_ms: run.durationMs,
      message: run.message || null,
      started_at: run.startedAt,
      finished_at: run.finishedAt,
    });
  }
}

export async function runJurisdictionCollection(
  admin: SupabaseClient | null,
  orgId: string,
  jurisdictionId: string,
  options: { limitPerSource?: number; daysBack?: number; customArcgisUrl?: string; exhaustDateRange?: boolean } = {}
): Promise<{
  run: ScrapeRunRecord;
  persistenceMode: 'supabase' | 'session_cache';
}> {
  const def = JURISDICTION_DEFINITIONS.find((j) => j.id === jurisdictionId);
  if (!def) {
    throw new Error(`Unknown jurisdiction ID: ${jurisdictionId}`);
  }

  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const limit = options.limitPerSource ?? 250;
  const daysBack = options.daysBack ?? 183;
  const exhaustDateRange = Boolean(options.exhaustDateRange);
  const configs = await getPieConfigs(admin, orgId);
  const override = configs.get(def.id);
  const customArcgisUrl = options.customArcgisUrl || override?.customArcgisUrl;

  let rawRecords: RawPermitInput[] = [];
  let sourceType: string = def.tier;
  let status: ScrapeRunRecord['status'] = 'success';
  let pagesFetched: number | undefined;
  let exhaustedDateRangeFlag: boolean | undefined;
  const notes: string[] = [];

  try {
    if (def.supportMode === 'live_arcgis') {
      sourceType = 'arcgis';
      const res = await collectArcGis(def, customArcgisUrl, limit, { daysBack, exhaustDateRange });
      rawRecords = res.records;
      pagesFetched = res.pagesFetched;
      exhaustedDateRangeFlag = res.exhaustedDateRange;
      if (res.note) notes.push(res.note);
    } else if (def.supportMode === 'arcgis_plus_worker') {
      sourceType = 'arcgis';
      try {
        const res = await collectArcGis(def, customArcgisUrl, limit, { daysBack, exhaustDateRange });
        rawRecords = res.records;
        pagesFetched = res.pagesFetched;
        exhaustedDateRangeFlag = res.exhaustedDateRange;
        if (res.note) notes.push(res.note);
      } catch (arcErr: any) {
        notes.push(`ArcGIS error: ${arcErr?.message || 'timeout'}`);
      }
      const workerRes = await dispatchPlaywrightWorker(def, daysBack);
      if (workerRes.configured) {
        rawRecords.push(...workerRes.records);
      } else if (rawRecords.length === 0) {
        status = 'worker_required';
        if (workerRes.note) notes.push(workerRes.note);
      } else if (workerRes.note) {
        status = 'partial';
        notes.push(workerRes.note);
      }
    } else if (def.supportMode === 'live_pdf') {
      sourceType = 'pdf';
      const res = await collectPdfJurisdiction(def, 2);
      rawRecords = res.records;
      if (res.note) notes.push(res.note);
    } else if (def.supportMode === 'pdf_plus_worker') {
      sourceType = 'pdf';
      const res = await collectPdfJurisdiction(def, 2);
      rawRecords = res.records;
      if (res.note) notes.push(res.note);
      const workerRes = await dispatchPlaywrightWorker(def, daysBack);
      if (workerRes.configured) {
        rawRecords.push(...workerRes.records);
      } else if (rawRecords.length === 0) {
        status = 'worker_required';
        if (workerRes.note) notes.push(workerRes.note);
      }
    } else if (def.supportMode === 'live_html') {
      sourceType = 'html';
      const res = await collectCherokeeHtml(def);
      rawRecords = res.records;
      if (res.note) notes.push(res.note);
      if (res.workerFallback && rawRecords.length === 0) {
        const workerRes = await dispatchPlaywrightWorker(def, daysBack);
        if (workerRes.configured) {
          rawRecords.push(...workerRes.records);
        } else {
          status = 'worker_required';
          if (workerRes.note) notes.push(workerRes.note);
        }
      }
    } else {
      sourceType = 'browser_worker';
      const workerRes = await dispatchPlaywrightWorker(def, daysBack);
      if (workerRes.configured) {
        rawRecords = workerRes.records;
        if (workerRes.note) notes.push(workerRes.note);
      } else {
        status = 'worker_required';
        if (workerRes.note) notes.push(workerRes.note);
      }
    }

    const diffRes = await upsertPermitsWithDiff(admin, orgId, def, rawRecords);
    const finishedAt = new Date().toISOString();
    const run: ScrapeRunRecord = {
      id: randomUUID(),
      jurisdictionId: def.id,
      jurisdictionName: def.name,
      sourceType,
      status,
      recordsFetched: rawRecords.length,
      recordsUpserted: diffRes.upsertedCount,
      eventsDetected: diffRes.eventsDetected,
      durationMs: Date.now() - t0,
      pagesFetched,
      exhaustedDateRange: exhaustedDateRangeFlag,
      dateRangeDays: daysBack,
      message: notes.join(' ') || `Collected ${diffRes.upsertedCount} records.`,
      startedAt,
      finishedAt,
    };
    await recordScrapeRun(admin, orgId, run);
    return { run, persistenceMode: diffRes.persistenceMode };
  } catch (err: any) {
    const finishedAt = new Date().toISOString();
    const run: ScrapeRunRecord = {
      id: randomUUID(),
      jurisdictionId: def.id,
      jurisdictionName: def.name,
      sourceType,
      status: 'error',
      recordsFetched: 0,
      recordsUpserted: 0,
      eventsDetected: 0,
      durationMs: Date.now() - t0,
      message: err?.message || 'Collection failed.',
      startedAt,
      finishedAt,
    };
    await recordScrapeRun(admin, orgId, run);
    return {
      run,
      persistenceMode: (await checkSupabasePieAvailable(admin)) ? 'supabase' : 'session_cache',
    };
  }
}

export async function importPermitFileIntoPie(
  admin: SupabaseClient | null,
  orgId: string,
  jurisdictionId: string,
  fileName: string,
  base64Content: string
): Promise<{ run: ScrapeRunRecord; persistenceMode: 'supabase' | 'session_cache' }> {
  const def = JURISDICTION_DEFINITIONS.find((j) => j.id === jurisdictionId);
  if (!def) throw new Error('Unknown jurisdiction ID.');
  const startedAt = new Date().toISOString();
  const t0 = Date.now();

  const rawRecords = await parseImportedReportFile(jurisdictionId, fileName, base64Content);
  const diffRes = await upsertPermitsWithDiff(admin, orgId, def, rawRecords);
  const finishedAt = new Date().toISOString();

  const run: ScrapeRunRecord = {
    id: randomUUID(),
    jurisdictionId: def.id,
    jurisdictionName: def.name,
    sourceType: fileName.toLowerCase().endsWith('.pdf') ? 'pdf' : 'spreadsheet',
    status: rawRecords.length > 0 ? 'success' : 'partial',
    recordsFetched: rawRecords.length,
    recordsUpserted: diffRes.upsertedCount,
    eventsDetected: diffRes.eventsDetected,
    durationMs: Date.now() - t0,
    message: `Imported ${diffRes.upsertedCount} records from ${fileName}.`,
    startedAt,
    finishedAt,
  };
  await recordScrapeRun(admin, orgId, run);
  return { run, persistenceMode: diffRes.persistenceMode };
}

export async function getPieOverview(
  admin: SupabaseClient | null,
  orgId: string
): Promise<PieOverviewResponse> {
  const useSupabase = await checkSupabasePieAvailable(admin);
  const configs = await getPieConfigs(admin, orgId);
  const store = getSessionStore(orgId);
  const workerConfigured = Boolean((process.env.PIE_PLAYWRIGHT_WORKER_URL || '').trim());

  const countsByJur = new Map<string, number>();
  const lastRunByJur = new Map<string, ScrapeRunRecord>();
  const lastSuccessByJur = new Map<string, string>();
  const failedRunsByJur = new Map<string, number>();
  const jurHealthAcc = new Map<
    string,
    {
      total: number;
      withAddr: number;
      withParcel: number;
      withParty: number;
      withVal: number;
      withCoords: number;
      flagged: number;
      earliest: string | null;
      latest: string | null;
    }
  >();

  const recordPermitForHealth = (p: {
    jurisdictionId: string;
    address?: string;
    parcelId?: string;
    hasParty: boolean;
    valuation?: number | null;
    latitude?: number | null;
    longitude?: number | null;
    flagged: boolean;
    dateStr?: string | null;
  }) => {
    let acc = jurHealthAcc.get(p.jurisdictionId);
    if (!acc) {
      acc = {
        total: 0,
        withAddr: 0,
        withParcel: 0,
        withParty: 0,
        withVal: 0,
        withCoords: 0,
        flagged: 0,
        earliest: null,
        latest: null,
      };
      jurHealthAcc.set(p.jurisdictionId, acc);
    }
    acc.total++;
    const addr = cleanStr(p.address);
    if (addr && !/^parcel\s+/i.test(addr)) acc.withAddr++;
    if (cleanStr(p.parcelId)) acc.withParcel++;
    if (p.hasParty) acc.withParty++;
    if (typeof p.valuation === 'number' && p.valuation > 0) acc.withVal++;
    if (
      typeof p.latitude === 'number' &&
      typeof p.longitude === 'number' &&
      Math.abs(p.latitude) > 1 &&
      Math.abs(p.longitude) > 1
    ) {
      acc.withCoords++;
    }
    if (p.flagged) acc.flagged++;
    const d = cleanIsoDate(p.dateStr);
    if (d) {
      if (!acc.earliest || d < acc.earliest) acc.earliest = d;
      if (!acc.latest || d > acc.latest) acc.latest = d;
    }
  };

  let totalPermits = 0;
  let totalEvents = 0;
  let statusChangeCount = 0;

  if (useSupabase) {
    const [permitsRes, eventsRes, runsRes] = await Promise.all([
      admin!
        .from('pie_permits')
        .select('*')
        .eq('organization_id', orgId)
        .limit(3000),
      admin!.from('pie_permit_events').select('event_type').eq('organization_id', orgId),
      admin!
        .from('pie_scrape_runs')
        .select('*')
        .eq('organization_id', orgId)
        .order('finished_at', { ascending: false })
        .limit(200),
    ]);
    for (const r of permitsRes.data || []) {
      const p = dbRowToPermit(r);
      totalPermits++;
      countsByJur.set(p.jurisdictionId, (countsByJur.get(p.jurisdictionId) || 0) + 1);
      recordPermitForHealth({
        jurisdictionId: p.jurisdictionId,
        address: p.address,
        parcelId: p.parcelId,
        hasParty: Boolean(getPermitDisplayDeveloper(p)),
        valuation: p.valuation,
        latitude: p.latitude,
        longitude: p.longitude,
        flagged: p.reviewStatus !== 'qualified',
        dateStr: p.issuedDate || p.appliedDate || p.coDate || p.statusDate,
      });
    }
    for (const e of eventsRes.data || []) {
      totalEvents++;
      if (e.event_type === 'Permit status changes') statusChangeCount++;
    }
    for (const runRow of runsRes.data || []) {
      const run = dbRowToRun(runRow);
      if (!lastRunByJur.has(run.jurisdictionId)) {
        lastRunByJur.set(run.jurisdictionId, run);
      }
      if ((run.status === 'success' || run.status === 'partial') && !lastSuccessByJur.has(run.jurisdictionId)) {
        lastSuccessByJur.set(run.jurisdictionId, run.finishedAt);
      }
      if (run.status === 'error') {
        failedRunsByJur.set(run.jurisdictionId, (failedRunsByJur.get(run.jurisdictionId) || 0) + 1);
      }
    }
  } else {
    for (const p of store.permits.values()) {
      totalPermits++;
      countsByJur.set(p.jurisdictionId, (countsByJur.get(p.jurisdictionId) || 0) + 1);
      recordPermitForHealth({
        jurisdictionId: p.jurisdictionId,
        address: p.address,
        parcelId: p.parcelId,
        hasParty: Boolean(getPermitDisplayDeveloper(p)),
        valuation: p.valuation,
        latitude: p.latitude,
        longitude: p.longitude,
        flagged: p.reviewStatus !== 'qualified',
        dateStr: p.issuedDate || p.appliedDate || p.coDate || p.statusDate,
      });
    }
    totalEvents = store.events.length;
    statusChangeCount = store.events.filter((e) => e.eventType === 'Permit status changes').length;
    for (const run of store.runs) {
      if (!lastRunByJur.has(run.jurisdictionId)) {
        lastRunByJur.set(run.jurisdictionId, run);
      }
      if ((run.status === 'success' || run.status === 'partial') && !lastSuccessByJur.has(run.jurisdictionId)) {
        lastSuccessByJur.set(run.jurisdictionId, run.finishedAt);
      }
      if (run.status === 'error') {
        failedRunsByJur.set(run.jurisdictionId, (failedRunsByJur.get(run.jurisdictionId) || 0) + 1);
      }
    }
  }

  const pct = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 100) : 0);

  return {
    persistenceMode: useSupabase ? 'supabase' : 'session_cache',
    workerConfigured,
    totalPermits,
    totalEvents,
    statusChangeCount,
    jurisdictions: JURISDICTION_DEFINITIONS.map((def) => {
      const cfg = configs.get(def.id);
      const acc = jurHealthAcc.get(def.id);
      const lastRun = lastRunByJur.get(def.id) || null;
      const lastSuccessAt = lastSuccessByJur.get(def.id) || null;
      const lastCollectionAt = lastRun?.finishedAt || lastSuccessAt || null;
      const latestSourceRecordDate = acc?.latest || null;
      const freshness = evaluateSourceFreshness(def.id, latestSourceRecordDate, lastCollectionAt);
      const total = acc?.total || 0;
      const health: JurisdictionHealthStats = {
        lastCollectionAt,
        lastSuccessAt,
        latestSourceRecordDate,
        sourceAgeDays: freshness.sourceAgeDays,
        collectionAgeDays: freshness.collectionAgeDays,
        freshnessStatus: freshness.freshnessStatus,
        warnLagDays: freshness.warnLagDays,
        staleLagDays: freshness.staleLagDays,
        exhaustedDateRange: lastRun?.exhaustedDateRange ?? null,
        pagesFetched: lastRun?.pagesFetched ?? null,
        recordsRetrieved: total,
        earliestPermitDate: acc?.earliest || null,
        latestPermitDate: latestSourceRecordDate,
        failedRunCount: failedRunsByJur.get(def.id) || 0,
        completenessAddressPct: pct(acc?.withAddr || 0, total),
        completenessParcelPct: pct(acc?.withParcel || 0, total),
        completenessPartyPct: pct(acc?.withParty || 0, total),
        completenessValuationPct: pct(acc?.withVal || 0, total),
        completenessCoordsPct: pct(acc?.withCoords || 0, total),
        flaggedCount: acc?.flagged || 0,
        isDatasetStale: freshness.freshnessStatus === 'stale',
      };
      return {
        ...def,
        permitCount: countsByJur.get(def.id) || 0,
        lastRun,
        customArcgisUrl: cfg?.customArcgisUrl,
        enabled: cfg?.enabled !== false,
        health,
      };
    }),
  };
}

export async function queryPiePermitsAndEvents(
  admin: SupabaseClient | null,
  orgId: string,
  filters: {
    jurisdictionId?: string;
    category?: string;
    search?: string;
    limit?: number;
  } = {}
): Promise<{
  persistenceMode: 'supabase' | 'session_cache';
  permits: PermitRecord[];
  events: PermitEvent[];
  runs: ScrapeRunRecord[];
}> {
  const useSupabase = await checkSupabasePieAvailable(admin);
  const store = getSessionStore(orgId);
  const limit = Math.min(Math.max(filters.limit ?? 2000, 10), 3000);

  let permits: PermitRecord[] = [];
  let events: PermitEvent[] = [];
  let runs: ScrapeRunRecord[] = [];

  if (useSupabase) {
    let pQuery = admin!
      .from('pie_permits')
      .select('*')
      .eq('organization_id', orgId)
      .order('updated_at', { ascending: false })
      .limit(limit);
    if (filters.jurisdictionId && filters.jurisdictionId !== 'all') {
      pQuery = pQuery.eq('jurisdiction_id', filters.jurisdictionId);
    }

    const [pRes, eRes, rRes] = await Promise.all([
      pQuery,
      admin!
        .from('pie_permit_events')
        .select('*')
        .eq('organization_id', orgId)
        .order('occurred_at', { ascending: false })
        .limit(200),
      admin!
        .from('pie_scrape_runs')
        .select('*')
        .eq('organization_id', orgId)
        .order('finished_at', { ascending: false })
        .limit(100),
    ]);

    permits = (pRes.data || []).map(dbRowToPermit);
    events = (eRes.data || []).map(dbRowToEvent);
    runs = (rRes.data || []).map(dbRowToRun);
  } else {
    permits = Array.from(store.permits.values()).sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
    events = store.events;
    runs = store.runs;
  }

  if (filters.jurisdictionId && filters.jurisdictionId !== 'all') {
    permits = permits.filter((p) => p.jurisdictionId === filters.jurisdictionId);
    events = events.filter((e) => e.jurisdictionId === filters.jurisdictionId);
  }
  if (filters.category && filters.category !== 'all') {
    permits = permits.filter((p) => p.categories.includes(filters.category as PermitCategory));
  }
  if (filters.search && filters.search.trim()) {
    const q = filters.search.trim().toLowerCase();
    permits = permits.filter((p) =>
      [
        p.permitNumber,
        p.address,
        p.jurisdictionName,
        p.rawType,
        p.status,
        p.parcelId,
        p.contractorName,
        p.applicantName,
        p.workDescription,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }

  return {
    persistenceMode: useSupabase ? 'supabase' : 'session_cache',
    permits: permits.slice(0, limit),
    events,
    runs,
  };
}

// =============================================================================
// HISTORICAL DEED & OWNERSHIP INTELLIGENCE (Isolated pie_deed_records table)
// =============================================================================

async function checkDeedsTableAvailable(admin: SupabaseClient | null): Promise<boolean> {
  if (!admin) return false;
  const { error } = await admin.from('pie_deed_records').select('id').limit(1);
  if (error && isMissingTableError(error)) return false;
  return !error;
}

function dbRowToDeed(row: any): DeedRecord {
  const classified = classifyDeedTransaction(
    row.deed_type,
    row.grantor,
    row.grantee,
    toNum(row.sale_price)
  );
  return {
    id: row.id,
    jurisdictionId: row.jurisdiction_id,
    jurisdictionName: row.jurisdiction_name || undefined,
    parcelId: row.parcel_id || '',
    address: row.address || '',
    normalizedAddress: row.normalized_address || normalizeAddressForMatch(row.address),
    instrumentNumber: row.instrument_number || '',
    deedType: row.deed_type || 'Unknown',
    transactionType: row.transaction_type || classified.transactionType,
    isArmsLength: typeof row.is_arms_length === 'boolean' ? row.is_arms_length : classified.isArmsLength,
    grantor: row.grantor || '',
    grantee: row.grantee || '',
    recordingDate: cleanIsoDate(row.recording_date),
    saleDate: cleanIsoDate(row.sale_date),
    salePrice: toNum(row.sale_price),
    role: (row.role || 'unknown') as DeedRole,
    sourceName: row.source_name || undefined,
    sourceUrl: row.source_url || undefined,
    verificationStatus: row.verification_status || 'imported',
    notes: row.notes || undefined,
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || undefined,
  };
}

export async function getPieDeeds(
  admin: SupabaseClient | null,
  orgId: string,
  filters: { jurisdictionId?: string; parcelId?: string; address?: string; search?: string; limit?: number } = {}
): Promise<{ persistenceMode: 'supabase' | 'session_cache'; deeds: DeedRecord[] }> {
  const useDb = await checkDeedsTableAvailable(admin);
  const store = getSessionStore(orgId);
  let deeds: DeedRecord[] = [];

  if (useDb) {
    let q = admin!
      .from('pie_deed_records')
      .select('*')
      .eq('organization_id', orgId)
      .order('recording_date', { ascending: false })
      .limit(Math.min(Math.max(filters.limit ?? 500, 10), 2000));
    if (filters.jurisdictionId && filters.jurisdictionId !== 'all') {
      q = q.eq('jurisdiction_id', filters.jurisdictionId);
    }
    const { data, error } = await q;
    if (!error && Array.isArray(data)) {
      deeds = data.map(dbRowToDeed);
    }
  } else {
    deeds = Array.from(store.deeds.values()).sort((a, b) =>
      (b.saleDate || b.recordingDate || b.createdAt).localeCompare(a.saleDate || a.recordingDate || a.createdAt)
    );
  }

  if (filters.jurisdictionId && filters.jurisdictionId !== 'all') {
    deeds = deeds.filter((d) => d.jurisdictionId === filters.jurisdictionId);
  }
  if (filters.parcelId && filters.parcelId.trim()) {
    const cleanP = filters.parcelId.toUpperCase().replace(/[^A-Z0-9]/g, '');
    deeds = deeds.filter((d) => d.parcelId.toUpperCase().replace(/[^A-Z0-9]/g, '') === cleanP);
  }
  if (filters.address && filters.address.trim()) {
    const normA = normalizeAddressForMatch(filters.address);
    deeds = deeds.filter((d) => d.normalizedAddress.includes(normA) || normA.includes(d.normalizedAddress));
  }
  if (filters.search && filters.search.trim()) {
    const s = filters.search.trim().toLowerCase();
    deeds = deeds.filter((d) =>
      [d.parcelId, d.address, d.instrumentNumber, d.grantor, d.grantee, d.deedType, d.notes]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(s)
    );
  }

  return {
    persistenceMode: useDb ? 'supabase' : 'session_cache',
    deeds: deeds.slice(0, filters.limit ?? 500),
  };
}

export async function upsertPieDeedRecord(
  admin: SupabaseClient | null,
  orgId: string,
  input: {
    jurisdictionId: string;
    parcelId: string;
    address: string;
    instrumentNumber: string;
    deedType: string;
    grantor: string;
    grantee: string;
    recordingDate?: string | null;
    saleDate?: string | null;
    salePrice?: number | null;
    role?: DeedRole;
    sourceName?: string;
    sourceUrl?: string;
    verificationStatus?: 'verified' | 'imported' | 'unverified';
    notes?: string;
  }
): Promise<{ persistenceMode: 'supabase' | 'session_cache'; deed: DeedRecord }> {
  const def = JURISDICTION_DEFINITIONS.find((j) => j.id === input.jurisdictionId);
  const now = new Date().toISOString();
  const classified = classifyDeedTransaction(
    input.deedType,
    input.grantor,
    input.grantee,
    input.salePrice ?? null
  );
  if (input.sourceUrl) {
    validateExternalMunicipalUrl(input.sourceUrl);
  }
  const deed: DeedRecord = {
    id: randomUUID(),
    jurisdictionId: input.jurisdictionId,
    jurisdictionName: def?.name || input.jurisdictionId,
    parcelId: cleanStr(input.parcelId),
    address: cleanStr(input.address),
    normalizedAddress: normalizeAddressForMatch(input.address),
    instrumentNumber: cleanStr(input.instrumentNumber),
    deedType: cleanStr(input.deedType || 'Unknown'),
    transactionType: classified.transactionType,
    isArmsLength: classified.isArmsLength,
    grantor: cleanStr(input.grantor),
    grantee: cleanStr(input.grantee),
    recordingDate: cleanIsoDate(input.recordingDate),
    saleDate: cleanIsoDate(input.saleDate),
    salePrice: toNum(input.salePrice),
    role: input.role || 'unknown',
    sourceName: cleanStr(input.sourceName) || undefined,
    sourceUrl: cleanStr(input.sourceUrl) || undefined,
    verificationStatus: input.verificationStatus || 'imported',
    notes: cleanStr(input.notes) || undefined,
    createdAt: now,
    updatedAt: now,
  };

  const store = getSessionStore(orgId);
  const cacheKey = `${deed.jurisdictionId}::${deed.instrumentNumber}`;
  store.deeds.set(cacheKey, deed);

  if (await checkDeedsTableAvailable(admin)) {
    const { data, error } = await admin!
      .from('pie_deed_records')
      .upsert(
        {
          id: deed.id,
          organization_id: orgId,
          jurisdiction_id: deed.jurisdictionId,
          jurisdiction_name: deed.jurisdictionName,
          parcel_id: deed.parcelId,
          address: deed.address,
          normalized_address: deed.normalizedAddress,
          instrument_number: deed.instrumentNumber,
          deed_type: deed.deedType,
          transaction_type: deed.transactionType,
          is_arms_length: deed.isArmsLength,
          grantor: deed.grantor,
          grantee: deed.grantee,
          recording_date: deed.recordingDate || null,
          sale_date: deed.saleDate || null,
          sale_price: deed.salePrice ?? null,
          role: deed.role,
          source_name: deed.sourceName || null,
          source_url: deed.sourceUrl || null,
          verification_status: deed.verificationStatus,
          notes: deed.notes || null,
          created_at: now,
          updated_at: now,
        },
        { onConflict: 'organization_id,jurisdiction_id,instrument_number' }
      )
      .select()
      .maybeSingle();
    if (!error) {
      return {
        persistenceMode: 'supabase',
        deed: data ? dbRowToDeed(data) : deed,
      };
    }
  }
  return { persistenceMode: 'session_cache', deed };
}

export async function importDeedFileIntoPie(
  admin: SupabaseClient | null,
  orgId: string,
  jurisdictionId: string,
  fileName: string,
  base64Content: string
): Promise<{ persistenceMode: 'supabase' | 'session_cache'; importedCount: number; deeds: DeedRecord[] }> {
  const buffer = Buffer.from(base64Content, 'base64');
  if (buffer.byteLength === 0) throw new Error('Uploaded deed file is empty.');
  if (buffer.byteLength > 20 * 1024 * 1024) throw new Error('Uploaded deed file exceeds 20MB limit.');

  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) return { persistenceMode: 'session_cache', importedCount: 0, deeds: [] };
  const rows = XLSX.utils.sheet_to_json<Record<string, any>>(wb.Sheets[sheetName], { defval: '' });

  const pick = (row: Record<string, any>, patterns: RegExp[]): any => {
    for (const key of Object.keys(row)) {
      if (patterns.some((p) => p.test(key.trim()))) {
        if (row[key] !== '' && row[key] !== null && row[key] !== undefined) return row[key];
      }
    }
    return '';
  };

  let persistenceMode: 'supabase' | 'session_cache' = 'session_cache';
  const imported: DeedRecord[] = [];
  for (const row of rows) {
    const instrumentNumber = cleanStr(pick(row, [/instrument/i, /deed\s*(#|no|num|number)/i, /doc(ument)?\s*(#|no|id)/i, /book.*page/i]));
    const parcelId = cleanStr(pick(row, [/parcel|parid|pin|apn/i]));
    const address = cleanStr(pick(row, [/address|location|situs/i]));
    if (!instrumentNumber || (!parcelId && !address)) continue;

    const rawRole = cleanStr(pick(row, [/role/i])).toLowerCase();
    const role: DeedRole =
      rawRole === 'acquisition' || rawRole === 'resale' || rawRole === 'transfer'
        ? rawRole
        : 'unknown';

    const res = await upsertPieDeedRecord(admin, orgId, {
      jurisdictionId,
      parcelId,
      address,
      instrumentNumber,
      deedType: cleanStr(pick(row, [/deed\s*type/i, /^type$/i, /class/i])) || 'Warranty Deed',
      grantor: cleanStr(pick(row, [/grantor|seller|from/i])),
      grantee: cleanStr(pick(row, [/grantee|buyer|to/i])),
      recordingDate: toIsoDate(pick(row, [/record(ed|ing)?\s*date/i, /filed/i])),
      saleDate: toIsoDate(pick(row, [/sale\s*date/i, /closing\s*date/i, /deed\s*date/i])),
      salePrice: toNum(pick(row, [/price|amount|consideration|sale\s*val/i])),
      role,
      sourceName: `Imported: ${fileName}`,
      verificationStatus: 'imported',
      notes: cleanStr(pick(row, [/note|comment/i])) || undefined,
    });
    persistenceMode = res.persistenceMode;
    imported.push(res.deed);
  }

  return { persistenceMode, importedCount: imported.length, deeds: imported };
}

export async function getPieOwnershipChain(
  admin: SupabaseClient | null,
  orgId: string,
  query: { parcelId?: string; address?: string; jurisdictionId?: string }
): Promise<OwnershipChainSummary> {
  const [deedsRes, permitsRes] = await Promise.all([
    getPieDeeds(admin, orgId, {
      jurisdictionId: query.jurisdictionId,
      parcelId: query.parcelId,
      address: query.address,
    }),
    queryPiePermitsAndEvents(admin, orgId, {
      jurisdictionId: query.jurisdictionId,
      search: query.parcelId || query.address || '',
      limit: 200,
    }),
  ]);

  const cleanP = (query.parcelId || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const normA = normalizeAddressForMatch(query.address || '');
  const matchingPermits = permitsRes.permits.filter((p) => {
    if (cleanP && (p.parcelId || '').toUpperCase().replace(/[^A-Z0-9]/g, '') === cleanP) return true;
    if (normA && p.normalizedAddress.includes(normA)) return true;
    return false;
  });

  return buildOwnershipChain(
    deedsRes.deeds,
    matchingPermits,
    query.parcelId || matchingPermits[0]?.parcelId || deedsRes.deeds[0]?.parcelId || '',
    query.address || matchingPermits[0]?.address || deedsRes.deeds[0]?.address || ''
  );
}

// =============================================================================
// DEVELOPER REVIEW QUEUE (Isolated pie_developer_reviews table)
// =============================================================================

async function checkReviewsTableAvailable(admin: SupabaseClient | null): Promise<boolean> {
  if (!admin) return false;
  const { error } = await admin.from('pie_developer_reviews').select('id').limit(1);
  if (error && isMissingTableError(error)) return false;
  return !error;
}

function dbRowToReview(row: any): DeveloperReviewItem {
  return {
    id: row.id,
    developerKey: row.developer_key,
    developerName: row.developer_name,
    lifecycleStatus: (row.lifecycle_status || 'identified_developer') as DeveloperLifecycleStatus,
    status: (row.status || 'pending') as DeveloperReviewItem['status'],
    associatedLlcs: Array.isArray(row.associated_llcs) ? row.associated_llcs : [],
    principals: Array.isArray(row.principals) ? row.principals : [],
    matchedBuyerId: row.matched_buyer_id || null,
    matchedBuyerName: row.matched_buyer_name || null,
    suggestedProjects: Array.isArray(row.suggested_projects) ? row.suggested_projects : [],
    missingContactFields: Array.isArray(row.missing_contact_fields) ? row.missing_contact_fields : [],
    missingCriteriaFields: Array.isArray(row.missing_criteria_fields) ? row.missing_criteria_fields : [],
    evidence: Array.isArray(row.evidence) ? row.evidence : [],
    notes: row.notes || undefined,
    submittedBy: row.submitted_by || undefined,
    reviewedBy: row.reviewed_by || null,
    reviewedAt: row.reviewed_at || null,
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || new Date().toISOString(),
  };
}

export async function getPieDeveloperReviews(
  admin: SupabaseClient | null,
  orgId: string,
  status?: 'pending' | 'approved' | 'rejected' | 'all'
): Promise<{ persistenceMode: 'supabase' | 'session_cache'; reviews: DeveloperReviewItem[] }> {
  const useDb = await checkReviewsTableAvailable(admin);
  const store = getSessionStore(orgId);
  let reviews: DeveloperReviewItem[] = [];

  if (useDb) {
    let q = admin!
      .from('pie_developer_reviews')
      .select('*')
      .eq('organization_id', orgId)
      .order('updated_at', { ascending: false })
      .limit(500);
    if (status && status !== 'all') q = q.eq('status', status);
    const { data, error } = await q;
    if (!error && Array.isArray(data)) reviews = data.map(dbRowToReview);
  } else {
    reviews = Array.from(store.reviews.values()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
    if (status && status !== 'all') {
      reviews = reviews.filter((r) => r.status === status);
    }
  }

  return {
    persistenceMode: useDb ? 'supabase' : 'session_cache',
    reviews,
  };
}

export async function submitPieDeveloperReview(
  admin: SupabaseClient | null,
  orgId: string,
  input: {
    developerKey: string;
    developerName: string;
    lifecycleStatus?: DeveloperLifecycleStatus;
    associatedLlcs?: string[];
    principals?: string[];
    matchedBuyerId?: string | null;
    matchedBuyerName?: string | null;
    suggestedProjects?: DeveloperReviewItem['suggestedProjects'];
    missingContactFields?: string[];
    missingCriteriaFields?: string[];
    evidence?: string[];
    notes?: string;
    submittedBy?: string;
  }
): Promise<{ persistenceMode: 'supabase' | 'session_cache'; review: DeveloperReviewItem }> {
  const now = new Date().toISOString();
  // Always enter as pending review — never auto-approve or auto-associate!
  const item: DeveloperReviewItem = {
    id: randomUUID(),
    developerKey: cleanStr(input.developerKey),
    developerName: cleanStr(input.developerName),
    lifecycleStatus: input.lifecycleStatus || 'identified_developer',
    status: 'pending',
    associatedLlcs: input.associatedLlcs || [],
    principals: input.principals || [],
    matchedBuyerId: input.matchedBuyerId || null,
    matchedBuyerName: input.matchedBuyerName || null,
    suggestedProjects: input.suggestedProjects || [],
    missingContactFields: input.missingContactFields || [],
    missingCriteriaFields: input.missingCriteriaFields || [],
    evidence: input.evidence || [],
    notes: cleanStr(input.notes) || undefined,
    submittedBy: cleanStr(input.submittedBy) || 'PIE User',
    reviewedBy: null,
    reviewedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  const store = getSessionStore(orgId);
  store.reviews.set(item.id, item);

  if (await checkReviewsTableAvailable(admin)) {
    const { data, error } = await admin!
      .from('pie_developer_reviews')
      .insert({
        id: item.id,
        organization_id: orgId,
        developer_key: item.developerKey,
        developer_name: item.developerName,
        lifecycle_status: item.lifecycleStatus,
        status: 'pending',
        associated_llcs: item.associatedLlcs,
        principals: item.principals,
        matched_buyer_id: item.matchedBuyerId,
        matched_buyer_name: item.matchedBuyerName,
        suggested_projects: item.suggestedProjects,
        missing_contact_fields: item.missingContactFields,
        missing_criteria_fields: item.missingCriteriaFields,
        evidence: item.evidence,
        notes: item.notes || null,
        submitted_by: item.submittedBy || null,
        created_at: now,
        updated_at: now,
      })
      .select()
      .maybeSingle();
    if (!error) {
      return { persistenceMode: 'supabase', review: data ? dbRowToReview(data) : item };
    }
  }
  return { persistenceMode: 'session_cache', review: item };
}

export async function decidePieDeveloperReview(
  admin: SupabaseClient | null,
  orgId: string,
  input: {
    id: string;
    decision: 'approved' | 'rejected' | 'pending';
    lifecycleStatus?: DeveloperLifecycleStatus;
    associatedLlcs?: string[];
    principals?: string[];
    matchedBuyerId?: string | null;
    matchedBuyerName?: string | null;
    notes?: string;
    reviewedBy?: string;
  }
): Promise<{ persistenceMode: 'supabase' | 'session_cache'; review: DeveloperReviewItem | null }> {
  const now = new Date().toISOString();
  const useDb = await checkReviewsTableAvailable(admin);
  const store = getSessionStore(orgId);

  if (useDb) {
    const patch: Record<string, any> = {
      status: input.decision,
      reviewed_by: cleanStr(input.reviewedBy) || 'Dispositions Manager',
      reviewed_at: now,
      updated_at: now,
    };
    if (input.lifecycleStatus) patch.lifecycle_status = input.lifecycleStatus;
    if (input.associatedLlcs) patch.associated_llcs = input.associatedLlcs;
    if (input.principals) patch.principals = input.principals;
    if (input.matchedBuyerId !== undefined) patch.matched_buyer_id = input.matchedBuyerId;
    if (input.matchedBuyerName !== undefined) patch.matched_buyer_name = input.matchedBuyerName;
    if (input.notes !== undefined) patch.notes = cleanStr(input.notes) || null;

    const { data, error } = await admin!
      .from('pie_developer_reviews')
      .update(patch)
      .eq('organization_id', orgId)
      .eq('id', input.id)
      .select()
      .maybeSingle();
    if (!error) {
      return { persistenceMode: 'supabase', review: data ? dbRowToReview(data) : null };
    }
  }

  const existing = store.reviews.get(input.id);
  if (!existing) return { persistenceMode: 'session_cache', review: null };
  const updated: DeveloperReviewItem = {
    ...existing,
    status: input.decision,
    lifecycleStatus: input.lifecycleStatus || existing.lifecycleStatus,
    associatedLlcs: input.associatedLlcs || existing.associatedLlcs,
    principals: input.principals || existing.principals,
    matchedBuyerId: input.matchedBuyerId !== undefined ? input.matchedBuyerId : existing.matchedBuyerId,
    matchedBuyerName: input.matchedBuyerName !== undefined ? input.matchedBuyerName : existing.matchedBuyerName,
    notes: input.notes !== undefined ? cleanStr(input.notes) || undefined : existing.notes,
    reviewedBy: cleanStr(input.reviewedBy) || 'Dispositions Manager',
    reviewedAt: now,
    updatedAt: now,
  };
  store.reviews.set(input.id, updated);
  return { persistenceMode: 'session_cache', review: updated };
}

// =============================================================================
// DEALDESK MCP OPERATIONAL HELPERS (Read-only + Pending Review Queue Submission)
// =============================================================================

function haversineMiles(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 3958.8;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function loadReadOnlyBuyersForMatching(admin: SupabaseClient | null, orgId: string): Promise<BuyerMatchCandidate[]> {
  if (!admin) return [];
  try {
    const { data, error } = await admin
      .from('Buyers')
      .select('id, name, companyName, phone, email')
      .eq('organization_id', orgId)
      .limit(1000);
    if (error || !Array.isArray(data)) return [];
    return data.map((b: any) => ({
      id: String(b.id),
      name: cleanStr(b.name),
      companyName: cleanStr(b.companyName) || undefined,
      phone: cleanStr(b.phone) || undefined,
      email: cleanStr(b.email) || undefined,
    }));
  } catch {
    return [];
  }
}

export async function searchPiePermitsForMcp(
  admin: SupabaseClient | null,
  orgId: string,
  args: {
    search?: string;
    jurisdictionId?: string;
    zip?: string;
    subdivision?: string;
    parcelId?: string;
    category?: string;
    luxuryOnly?: boolean;
    includeFlagged?: boolean;
    limit?: number;
  }
) {
  const res = await queryPiePermitsAndEvents(admin, orgId, {
    jurisdictionId: args.jurisdictionId,
    category: args.category,
    search: args.search,
    limit: 2000,
  });
  let list = res.permits;
  if (!args.includeFlagged) {
    list = list.filter((p) => p.reviewStatus === 'qualified');
  }
  if (args.luxuryOnly) {
    list = list.filter((p) => p.isLuxuryCandidate);
  }
  if (args.zip) {
    const z = args.zip.trim();
    list = list.filter((p) => (p.zip || '').startsWith(z) || p.address.includes(z));
  }
  if (args.subdivision) {
    const s = args.subdivision.trim().toLowerCase();
    list = list.filter((p) => `${p.subdivision || ''} ${p.neighborhood || ''}`.toLowerCase().includes(s));
  }
  if (args.parcelId) {
    const cp = args.parcelId.toUpperCase().replace(/[^A-Z0-9]/g, '');
    list = list.filter((p) => (p.parcelId || '').toUpperCase().replace(/[^A-Z0-9]/g, '') === cp);
  }
  const lim = Math.min(Math.max(args.limit ?? 25, 1), 100);
  return {
    persistenceMode: res.persistenceMode,
    totalMatches: list.length,
    permits: list.slice(0, lim).map((p) => ({
      id: p.id,
      jurisdictionId: p.jurisdictionId,
      jurisdictionName: p.jurisdictionName,
      permitNumber: p.permitNumber,
      address: p.address,
      parcelId: p.parcelId,
      subdivision: p.subdivision,
      zip: p.zip,
      categories: p.categories,
      status: p.status,
      appliedDate: p.appliedDate,
      issuedDate: p.issuedDate,
      coDate: p.coDate,
      valuation: p.valuation,
      assessedTotalValue: p.assessedTotalValue,
      sqft: p.sqft,
      developerCompany: p.developerCompany,
      ownerName: p.ownerName,
      contractorName: p.contractorName,
      applicantName: p.applicantName,
      isLuxuryCandidate: p.isLuxuryCandidate,
      reviewStatus: p.reviewStatus,
      validationFlags: p.validationFlags,
      projectKey: p.projectKey,
      sourceUrl: p.sourceUrl,
    })),
  };
}

export async function searchPieGeoForMcp(
  admin: SupabaseClient | null,
  orgId: string,
  args: {
    zip?: string;
    subdivision?: string;
    jurisdictionId?: string;
    parcelId?: string;
    lat?: number;
    lng?: number;
    radiusMiles?: number;
    limit?: number;
  }
) {
  const res = await queryPiePermitsAndEvents(admin, orgId, {
    jurisdictionId: args.jurisdictionId,
    limit: 2000,
  });
  let list = res.permits;
  if (args.zip) {
    const z = args.zip.trim();
    list = list.filter((p) => (p.zip || '').startsWith(z) || p.address.includes(z));
  }
  if (args.subdivision) {
    const s = args.subdivision.trim().toLowerCase();
    list = list.filter((p) => `${p.subdivision || ''} ${p.neighborhood || ''}`.toLowerCase().includes(s));
  }
  if (args.parcelId) {
    const cp = args.parcelId.toUpperCase().replace(/[^A-Z0-9]/g, '');
    list = list.filter((p) => (p.parcelId || '').toUpperCase().replace(/[^A-Z0-9]/g, '') === cp);
  }
  const hasRadius =
    typeof args.lat === 'number' &&
    typeof args.lng === 'number' &&
    typeof args.radiusMiles === 'number' &&
    args.radiusMiles > 0;

  const withDist = list
    .map((p) => {
      const dist =
        hasRadius && typeof p.latitude === 'number' && typeof p.longitude === 'number'
          ? Number(haversineMiles(args.lat!, args.lng!, p.latitude, p.longitude).toFixed(2))
          : null;
      return { p, dist };
    })
    .filter(({ dist }) => (!hasRadius ? true : dist !== null && dist <= args.radiusMiles!));

  if (hasRadius) {
    withDist.sort((a, b) => (a.dist ?? 9999) - (b.dist ?? 9999));
  }
  const lim = Math.min(Math.max(args.limit ?? 25, 1), 100);
  return {
    totalMatches: withDist.length,
    results: withDist.slice(0, lim).map(({ p, dist }) => ({
      permitNumber: p.permitNumber,
      address: p.address,
      parcelId: p.parcelId,
      jurisdictionName: p.jurisdictionName,
      distanceMiles: dist,
      valuation: p.valuation,
      isLuxuryCandidate: p.isLuxuryCandidate,
      reviewStatus: p.reviewStatus,
      developerCompany: p.developerCompany,
      contractorName: p.contractorName,
      applicantName: p.applicantName,
      latitude: p.latitude,
      longitude: p.longitude,
    })),
  };
}

export async function searchPieDevelopersForMcp(
  admin: SupabaseClient | null,
  orgId: string,
  args: { search?: string; matchedOnly?: boolean; limit?: number }
): Promise<{ total: number; developers: Array<Partial<DeveloperProfile>> }> {
  const [res, buyers] = await Promise.all([
    queryPiePermitsAndEvents(admin, orgId, { limit: 2000 }),
    loadReadOnlyBuyersForMatching(admin, orgId),
  ]);
  let profiles = computeDeveloperProfiles(res.permits, buyers);
  if (args.search && args.search.trim()) {
    const q = args.search.trim().toLowerCase();
    profiles = profiles.filter((d) =>
      [d.displayName, ...d.associatedLlcs, ...d.principals, ...d.contractors, ...d.jurisdictions]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }
  if (args.matchedOnly) {
    profiles = profiles.filter((d) => d.matchedBuyers.length > 0);
  }
  const lim = Math.min(Math.max(args.limit ?? 25, 1), 100);
  return {
    total: profiles.length,
    developers: profiles.slice(0, lim).map((d) => ({
      developerKey: d.developerKey,
      displayName: d.displayName,
      companyName: d.companyName,
      associatedLlcs: d.associatedLlcs,
      principals: d.principals,
      contractors: d.contractors,
      applicants: d.applicants,
      phones: d.phones,
      emails: d.emails,
      totalProjects: d.totalProjects,
      totalPermits: d.totalPermits,
      activeProjectsCount: d.activeProjectsCount,
      completedProjectsCount: d.completedProjectsCount,
      luxuryCount: d.luxuryCount,
      totalValuation: d.totalValuation,
      jurisdictions: d.jurisdictions,
      matchedBuyers: d.matchedBuyers,
      verifiedMatchCount: d.verifiedMatchCount,
      reviewMatchCount: d.reviewMatchCount,
    })),
  };
}

