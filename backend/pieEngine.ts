import { randomUUID } from 'node:crypto';
import * as cheerio from 'cheerio';
import * as XLSX from 'xlsx';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  JURISDICTION_DEFINITIONS,
  JurisdictionConfigOverride,
  JurisdictionDefinition,
  PermitCategory,
  PermitEvent,
  PermitRecord,
  PieOverviewResponse,
  ScrapeRunRecord,
  classifyPermitCategories,
  evaluateLuxuryInfillCandidate,
  extractDeveloperFields,
  normalizeAddressForMatch,
} from '../shared/pieTypes.ts';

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
  sqft?: number | null;
  applicantName?: string;
  ownerName?: string;
  developerCompany?: string;
  contractorName?: string;
  contractorPhone?: string;
  contractorEmail?: string;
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
  const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (slash) {
    const mm = slash[1].padStart(2, '0');
    const dd = slash[2].padStart(2, '0');
    const yyyy = slash[3].length === 2 ? `20${slash[3]}` : slash[3];
    return `${yyyy}-${mm}-${dd}`;
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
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
    const address = cleanStr(attr.locationLine1 || attr.location);
    if (!permitNumber || !address) return null;
    return {
      permitNumber,
      address,
      city: 'DeKalb County',
      state: 'GA',
      rawType: cleanStr(attr.applicationType_description || attr.WorkTypeDescription || 'Building Permit Application'),
      rawSubtype: cleanStr(attr.workType || attr.applicationType_code) || undefined,
      workDescription: cleanStr(attr.comments || attr.applicationName) || undefined,
      occupancyType: cleanStr(attr.OccupancyTypeDescription || attr.occupancyType) || undefined,
      status: cleanStr(attr.statusDescription || attr.status || attr.processState || 'Application'),
      appliedDate: toIsoDate(attr.applicationDateTime || attr.addedDateTime),
      issuedDate: toIsoDate(attr.issuedDateTime),
      finalInspectionDate: toIsoDate(attr.finalizedDateTime),
      coDate: toIsoDate(attr.cooIssuedDateTime || attr.temporaryCOOIssuedDateTime),
      statusDate: toIsoDate(attr.lastModifiedDateTime),
      valuation: toNum(attr.declaredValuation) ?? toNum(attr.calculatedValuation),
      sqft: toNum(attr.squareFootage) ? Math.round(Number(attr.squareFootage)) : null,
      applicantName: cleanStr(attr.primaryContactName) || undefined,
      contractorName: cleanStr(attr.primaryContactName) || undefined,
      contractorPhone: cleanStr(attr.primaryContactPhone) || undefined,
      contractorEmail: cleanStr(attr.primaryContactEMailAddress) || undefined,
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
      rawSubtype: cleanStr(attr.PermitClass || attr.PermitClassDescription) || undefined,
      workDescription: cleanStr(attr.PermitClassDescription) || undefined,
      status: cleanStr(attr.PermitStatus || 'Active'),
      appliedDate: toIsoDate(attr.ApplyDate),
      issuedDate: toIsoDate(attr.IssueDate),
      statusDate: toIsoDate(attr.IssueDate || attr.ApplyDate),
      sourceType: 'arcgis',
      sourceUrl: cleanStr(attr.Link) || sourceUrl,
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
  'peachtree-corners': 'USER_DateIssued DESC',
  cobb: 'DateIssued DESC',
  dekalb: 'lastModifiedDateTime DESC',
  forsyth: 'IssueDate DESC',
};

async function queryArcGisUrl(
  queryUrl: string,
  jurisdictionId: string,
  limit: number,
  orderBy?: string
): Promise<RawPermitInput[]> {
  validateExternalMunicipalUrl(queryUrl);
  const url = new URL(queryUrl);
  url.searchParams.set('where', '1=1');
  url.searchParams.set('outFields', '*');
  url.searchParams.set('outSR', '4326');
  url.searchParams.set('resultRecordCount', String(Math.min(Math.max(limit, 10), 500)));
  url.searchParams.set('f', 'json');
  if (orderBy) {
    url.searchParams.set('orderByFields', orderBy);
  }

  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': 'AZRE-PIE/1.0' },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`ArcGIS HTTP ${res.status}`);
  }
  const data = await res.json();
  if (data?.error) {
    throw new Error(data.error.message || 'ArcGIS query error');
  }
  const features = Array.isArray(data?.features) ? data.features : [];
  const mapped: RawPermitInput[] = [];
  for (const feat of features) {
    const item = mapArcGisFeature(jurisdictionId, feat?.attributes || {}, feat?.geometry, queryUrl);
    if (item) mapped.push(item);
  }
  return mapped;
}

async function collectArcGis(
  def: JurisdictionDefinition,
  customArcgisUrl: string | undefined,
  limit: number
): Promise<{ records: RawPermitInput[]; note?: string }> {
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
    const records = await queryArcGisUrl(normalizedQueryUrl, def.id, limit, preferredOrder);
    return { records };
  } catch (firstErr: any) {
    if (preferredOrder) {
      // Retry without orderByFields in case the layer disables SQL ordering
      const records = await queryArcGisUrl(normalizedQueryUrl, def.id, limit);
      return {
        records,
        note: `Fetched without server ordering (${firstErr?.message || 'fallback'}).`,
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

async function collectPdfJurisdiction(
  def: JurisdictionDefinition,
  maxReports = 2
): Promise<{ records: RawPermitInput[]; note?: string }> {
  const indexUrls = def.reportIndexUrls || [];
  if (!indexUrls.length) {
    throw new Error(`No PDF report index configured for ${def.name}.`);
  }

  const discoveredPdfUrls: string[] = [];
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
      const href = ($(el).attr('href') || '').trim();
      if (!href) return;
      const lower = href.toLowerCase();
      const isMatch =
        lower.includes('.pdf') ||
        lower.includes('/documentcenter/view/') ||
        (lower.includes('/documents/d/') && lower.includes('permit'));
      if (!isMatch) return;
      try {
        const abs = new URL(href, base).toString();
        validateExternalMunicipalUrl(abs);
        if (!discoveredPdfUrls.includes(abs)) {
          discoveredPdfUrls.push(abs);
        }
      } catch {
        // Ignore invalid/disallowed hrefs
      }
    });
  }

  if (discoveredPdfUrls.length === 0) {
    return {
      records: [],
      note: 'No downloadable PDF report links found on index page.',
    };
  }

  // Prefer newest year/month links (Douglasville/Gwinnett put newest at top or highest year)
  const prioritized =
    def.id === 'douglasville'
      ? [...discoveredPdfUrls].reverse().slice(0, maxReports)
      : discoveredPdfUrls.slice(0, maxReports);

  const allRecords: RawPermitInput[] = [];
  for (const pdfUrl of prioritized) {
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

  return {
    records: allRecords,
    note: `Scanned ${prioritized.length} report PDF(s) from ${discoveredPdfUrls.length} discovered links.`,
  };
}

async function collectCherokeeHtml(def: JurisdictionDefinition): Promise<{ records: RawPermitInput[]; note?: string; workerFallback?: boolean }> {
  const reportUrl = 'https://www.cherokeecountyga.gov/cherokeestatus/permit-applications-report.php';
  validateExternalMunicipalUrl(reportUrl);
  const res = await fetch(reportUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'Mozilla/5.0 (compatible; AZRE-PIE/1.0)',
    },
    body: 'd=30',
    signal: AbortSignal.timeout(12000),
  });
  const html = await res.text();
  const $ = cheerio.load(html);
  const records: RawPermitInput[] = [];

  $('table tr').each((idx, tr) => {
    if (idx === 0) return;
    const cells = $(tr)
      .find('td')
      .map((_, td) => cleanStr($(td).text()))
      .get();
    if (cells.length < 3) return;
    const permitNumber = cells[0];
    const address = cells.find((c) => /\d+\s+[A-Za-z]/.test(c)) || cells[1];
    if (!permitNumber || !address) return;
    records.push({
      permitNumber,
      address,
      city: 'Cherokee County',
      state: 'GA',
      rawType: cells[2] || 'Permit Application',
      status: cells[3] || 'Submitted',
      appliedDate: toIsoDate(cells.find((c) => /\d{1,2}\/\d{1,2}\/\d{2,4}/.test(c))),
      sourceType: 'html',
      sourceUrl: reportUrl,
    });
  });

  if (records.length === 0) {
    return {
      records: [],
      workerFallback: true,
      note: 'Cherokee Status requires interactive browser session or CSV/Excel export.',
    };
  }
  return { records };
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
  const categories = Array.isArray(row.categories) ? row.categories : [];
  const dev = extractDeveloperFields({
    contractorName: row.contractor_name,
    applicantName: row.applicant_name,
    ownerName: row.owner_name,
    developerCompany: row.developer_company,
    contractorPhone: row.contractor_phone,
    contractorEmail: row.contractor_email,
    workDescription: row.work_description,
    rawAttributes: row.raw_attributes,
  });
  const valuation = row.valuation !== null && row.valuation !== undefined ? Number(row.valuation) : null;
  const sqft = row.sqft !== null && row.sqft !== undefined ? Number(row.sqft) : null;
  const lux =
    typeof row.is_luxury_candidate === 'boolean'
      ? { isLuxuryCandidate: row.is_luxury_candidate, luxuryReason: row.luxury_reason || undefined }
      : evaluateLuxuryInfillCandidate({
          jurisdictionId: row.jurisdiction_id,
          categories,
          valuation,
          sqft,
          rawType: row.raw_type,
          rawSubtype: row.raw_subtype,
          workDescription: row.work_description,
          developerCompany: dev.developerCompany,
          contractorName: dev.contractorName,
        });

  return {
    id: row.id,
    jurisdictionId: row.jurisdiction_id,
    jurisdictionName: row.jurisdiction_name,
    permitNumber: row.permit_number,
    address: row.address,
    normalizedAddress: row.normalized_address || normalizeAddressForMatch(row.address),
    city: row.city || undefined,
    state: row.state || 'GA',
    zip: row.zip || undefined,
    parcelId: row.parcel_id || undefined,
    subdivision: row.subdivision || undefined,
    lot: row.lot || undefined,
    rawType: row.raw_type || '',
    rawSubtype: row.raw_subtype || undefined,
    workDescription: row.work_description || undefined,
    occupancyType: row.occupancy_type || undefined,
    categories,
    status: row.status || 'Unknown',
    inspectionStatus: row.inspection_status || undefined,
    appliedDate: row.applied_date || null,
    issuedDate: row.issued_date || null,
    finalInspectionDate: row.final_inspection_date || null,
    coDate: row.co_date || null,
    statusDate: row.status_date || null,
    valuation,
    sqft,
    applicantName: dev.applicantName,
    ownerName: dev.ownerName,
    developerCompany: dev.developerCompany,
    contractorName: dev.contractorName,
    contractorPhone: dev.contractorPhone,
    contractorEmail: dev.contractorEmail,
    isLuxuryCandidate: lux.isLuxuryCandidate,
    luxuryReason: lux.luxuryReason,
    sourceType: row.source_type || 'arcgis',
    sourceUrl: row.source_url || undefined,
    latitude: row.latitude ?? null,
    longitude: row.longitude ?? null,
    lastSeenAt: row.last_seen_at || row.updated_at || new Date().toISOString(),
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || new Date().toISOString(),
    rawAttributes: row.raw_attributes || undefined,
  };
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
    const categories = classifyPermitCategories({
      rawType: item.rawType,
      rawSubtype: item.rawSubtype,
      workDescription: item.workDescription,
      occupancyType: item.occupancyType,
      status: item.status,
      inspectionStatus: item.inspectionStatus,
      appliedDate: item.appliedDate,
      issuedDate: item.issuedDate,
      finalInspectionDate: item.finalInspectionDate,
      coDate: item.coDate,
      hasStatusChange: statusChanged || prevHasStatusChange,
    });

    const dev = extractDeveloperFields({
      contractorName: item.contractorName || prev?.contractorName,
      applicantName: item.applicantName || prev?.applicantName,
      ownerName: item.ownerName || prev?.ownerName,
      developerCompany: item.developerCompany || prev?.developerCompany,
      contractorPhone: item.contractorPhone || prev?.contractorPhone,
      contractorEmail: item.contractorEmail || prev?.contractorEmail,
      workDescription: item.workDescription || prev?.workDescription,
      rawAttributes: item.rawAttributes || prev?.rawAttributes,
    });
    const valuation = item.valuation ?? prev?.valuation ?? null;
    const sqft = item.sqft ?? prev?.sqft ?? null;
    const lux = evaluateLuxuryInfillCandidate({
      jurisdictionId: def.id,
      categories,
      valuation,
      sqft,
      rawType: item.rawType,
      rawSubtype: item.rawSubtype,
      workDescription: item.workDescription,
      developerCompany: dev.developerCompany,
      contractorName: dev.contractorName,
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
      appliedDate: item.appliedDate ?? prev?.appliedDate ?? null,
      issuedDate: item.issuedDate ?? prev?.issuedDate ?? null,
      finalInspectionDate: item.finalInspectionDate ?? prev?.finalInspectionDate ?? null,
      coDate: item.coDate ?? prev?.coDate ?? null,
      statusDate: item.statusDate ?? prev?.statusDate ?? null,
      valuation,
      sqft,
      applicantName: dev.applicantName,
      ownerName: dev.ownerName,
      developerCompany: dev.developerCompany,
      contractorName: dev.contractorName,
      contractorPhone: dev.contractorPhone,
      contractorEmail: dev.contractorEmail,
      isLuxuryCandidate: lux.isLuxuryCandidate,
      luxuryReason: lux.luxuryReason,
      sourceType: item.sourceType,
      sourceUrl: item.sourceUrl || prev?.sourceUrl,
      latitude: item.latitude ?? prev?.latitude ?? null,
      longitude: item.longitude ?? prev?.longitude ?? null,
      lastSeenAt: now,
      createdAt: prev?.createdAt || now,
      updatedAt: now,
      rawAttributes: item.rawAttributes,
    };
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
  options: { limitPerSource?: number; daysBack?: number; customArcgisUrl?: string } = {}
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
  const limit = options.limitPerSource ?? 100;
  const daysBack = options.daysBack ?? 30;
  const configs = await getPieConfigs(admin, orgId);
  const override = configs.get(def.id);
  const customArcgisUrl = options.customArcgisUrl || override?.customArcgisUrl;

  let rawRecords: RawPermitInput[] = [];
  let sourceType: string = def.tier;
  let status: ScrapeRunRecord['status'] = 'success';
  const notes: string[] = [];

  try {
    if (def.supportMode === 'live_arcgis') {
      sourceType = 'arcgis';
      const res = await collectArcGis(def, customArcgisUrl, limit);
      rawRecords = res.records;
      if (res.note) notes.push(res.note);
    } else if (def.supportMode === 'arcgis_plus_worker') {
      sourceType = 'arcgis';
      try {
        const res = await collectArcGis(def, customArcgisUrl, limit);
        rawRecords = res.records;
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
  let totalPermits = 0;
  let totalEvents = 0;
  let statusChangeCount = 0;

  if (useSupabase) {
    const [permitsRes, eventsRes, runsRes] = await Promise.all([
      admin!.from('pie_permits').select('jurisdiction_id').eq('organization_id', orgId),
      admin!.from('pie_permit_events').select('event_type').eq('organization_id', orgId),
      admin!
        .from('pie_scrape_runs')
        .select('*')
        .eq('organization_id', orgId)
        .order('finished_at', { ascending: false })
        .limit(100),
    ]);
    for (const r of permitsRes.data || []) {
      totalPermits++;
      countsByJur.set(r.jurisdiction_id, (countsByJur.get(r.jurisdiction_id) || 0) + 1);
    }
    for (const e of eventsRes.data || []) {
      totalEvents++;
      if (e.event_type === 'Permit status changes') statusChangeCount++;
    }
    for (const runRow of runsRes.data || []) {
      if (!lastRunByJur.has(runRow.jurisdiction_id)) {
        lastRunByJur.set(runRow.jurisdiction_id, dbRowToRun(runRow));
      }
    }
  } else {
    for (const p of store.permits.values()) {
      totalPermits++;
      countsByJur.set(p.jurisdictionId, (countsByJur.get(p.jurisdictionId) || 0) + 1);
    }
    totalEvents = store.events.length;
    statusChangeCount = store.events.filter((e) => e.eventType === 'Permit status changes').length;
    for (const run of store.runs) {
      if (!lastRunByJur.has(run.jurisdictionId)) {
        lastRunByJur.set(run.jurisdictionId, run);
      }
    }
  }

  return {
    persistenceMode: useSupabase ? 'supabase' : 'session_cache',
    workerConfigured,
    totalPermits,
    totalEvents,
    statusChangeCount,
    jurisdictions: JURISDICTION_DEFINITIONS.map((def) => {
      const cfg = configs.get(def.id);
      return {
        ...def,
        permitCount: countsByJur.get(def.id) || 0,
        lastRun: lastRunByJur.get(def.id) || null,
        customArcgisUrl: cfg?.customArcgisUrl,
        enabled: cfg?.enabled !== false,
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
  const limit = Math.min(Math.max(filters.limit ?? 500, 10), 2000);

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
