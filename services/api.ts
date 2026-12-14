
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { GOOGLE_SCRIPT_URL } from '../constants';
import { sortLogsNewestFirst } from './utils';

const rawSupabaseUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
const supabaseUrl = rawSupabaseUrl.startsWith('http') ? rawSupabaseUrl : (rawSupabaseUrl ? `https://${rawSupabaseUrl}` : '');
const supabaseKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

const isValidUrl = (url: string) => {
    try {
        new URL(url);
        return true;
    } catch {
        return false;
    }
};

const isDummyClient = !supabaseUrl || !supabaseKey || !isValidUrl(supabaseUrl) || supabaseUrl.includes('your-project-id');

export const supabase: SupabaseClient = !isDummyClient
    ? createClient(supabaseUrl, supabaseKey) 
    : createClient('http://localhost:65535', 'placeholder_key_will_fail_fast');

// Cache the current user's organization ID to append to saves.
let currentOrgId: string | null = null;
export const setOrganizationId = (orgId: string | null) => {
    currentOrgId = orgId;
};
export const getCurrentOrgId = () => { console.log('Current Org ID:', currentOrgId); return currentOrgId; };

export interface Recipient {
    email: string;
    name: string;
    city?: string;
}

export const DEFAULT_DEALS: any[] = [];

// Helper to clean array fields
function cleanArrayField(field: any, isArray: boolean): any[] {
    if (!field) return [];
    if (Array.isArray(field)) return field;
    if (typeof field === 'string') {
        try {
            const parsed = JSON.parse(field);
            if (Array.isArray(parsed)) return parsed;
            return [field];
        } catch (e) {
            return field.split(',').map((s: string) => s.trim()).filter(Boolean);
        }
    }
    return [];
}

// Helper to process items coming FROM the database
const processIncomingItem = (item: any, tableName: string) => {
    const processed = { ...item };
    
    // Normalize timestamps: Ensure createdAt exists if created_at is present
    if (processed.created_at && !processed.createdAt) {
        processed.createdAt = processed.created_at;
    }
    
    if (tableName === 'Deals' || tableName === 'JVDeals') {
        // Map deprecated offerDecisions to remaining corresponding statuses
        if (processed.offerDecision === 'Monitoring Pending Status - Before Offer') {
            processed.offerDecision = 'Monitoring Pending Status Before Offer';
        } else if (processed.offerDecision === 'Monitoring Pending Status - After Offer') {
            processed.offerDecision = 'Monitoring Pending Status After Offer';
        } else if (processed.offerDecision === 'Agent Responded To Offer' || processed.offerDecision === 'Offer Submitted') {
            processed.offerDecision = 'Made Written Offer On Property';
        } else if (tableName === 'Deals' && processed.offerDecision === 'Available') {
            processed.offerDecision = 'No Offer Made Yet';
        } else if (processed.offerDecision === 'Listing Removed - Now Off-Market') {
            processed.offerDecision = 'Listing Removed - Now Off Market';
        } else if (processed.offerDecision === 'No Longer Interested In Property') {
            processed.offerDecision = 'No Longer Interested In Buying';
        } else if (processed.offerDecision === 'Closed - Sold') {
            processed.offerDecision = 'Deal Successfully Closed';
        }
        
        processed.queueStatus = processed.queueStatus || (processed as any).queueStatue || undefined;
        delete (processed as any).status;
        
        processed.photos = cleanArrayField(processed.photos, false).filter(Boolean);
        
        // Map Documents (from Supabase) back to documents for the frontend
        if (processed.Documents !== undefined) {
            processed.documents = processed.Documents;
            delete processed.Documents;
        }

        processed.motivationSignals = processed.motivationSignals || processed.MotivationSignals || processed['Motivation Signals'] || processed.motivation_signals || [];
        processed.motivationSignals = cleanArrayField(processed.motivationSignals, false).filter(Boolean);
        
        // Remove the variations so they don't pollute the generic object
        delete processed.MotivationSignals;
        delete processed['Motivation Signals'];
        delete processed.motivation_signals;
        processed.documents = cleanArrayField(processed.documents, false).filter(Boolean);
        processed.dealType = Array.from(new Set(cleanArrayField(processed.dealType, true))).filter(Boolean);
        processed.logs = sortLogsNewestFirst(cleanArrayField(processed.logs, false).filter(Boolean));
        if (typeof processed.offerDecisionTracking === 'string') {
            try { processed.offerDecisionTracking = JSON.parse(processed.offerDecisionTracking); } catch {}
        }
        if (!Array.isArray(processed.offerDecisionTracking)) {
            processed.offerDecisionTracking = cleanArrayField(processed.offerDecisionTracking, false);
        }
        
        // Extract dynamically stored documents from logs
        if (processed.logs && processed.logs.length > 0) {
            const extractedDocs: any[] = [];
            processed.logs = processed.logs.filter((log: string) => {
                if (log && typeof log === 'string' && log.startsWith('[SYS_DOC]')) {
                    try {
                        extractedDocs.push(JSON.parse(log.substring(9)));
                    } catch (e) {
                         console.warn("Failed to parse [SYS_DOC]", e);
                    }
                    return false;
                }
                return true;
            });
            if (extractedDocs.length > 0) {
                processed.documents = [...(processed.documents || []), ...extractedDocs];
            }
        }
        
        // Deduplicate documents by id or url to prevent duplicate items and React keys
        if (Array.isArray(processed.documents)) {
            const seenDocKeys = new Set<string>();
            processed.documents = processed.documents.filter((doc: any, idx: number) => {
                if (!doc) return false;
                const docKey = String(doc.id || doc.url || `${doc.name || 'doc'}-${idx}`);
                if (seenDocKeys.has(docKey)) return false;
                seenDocKeys.add(docKey);
                if (!doc.id) doc.id = docKey;
                return true;
            });
        }
        
        processed.interestedBuyers = cleanArrayField(processed.interestedBuyers, false);
        processed.buyersWhoPassed = cleanArrayField(processed.buyersWhoPassed, false);
        if (tableName === 'JVDeals' && (!processed.pipelineType || processed.pipelineType === 'jv')) processed.pipelineType = 'dfd';
        else if (tableName === 'Deals' && (!processed.pipelineType || processed.pipelineType === 'main')) processed.pipelineType = 'mls';

        if (processed['Renovation Size Adjusted ARV'] !== undefined) {
            const rawRenoSizeAdj = processed['Renovation Size Adjusted ARV'];
            processed.renovationSizeAdjustedARV =
                rawRenoSizeAdj !== null && rawRenoSizeAdj !== '' && !Number.isNaN(Number(rawRenoSizeAdj))
                    ? Number(rawRenoSizeAdj)
                    : null;
            delete processed['Renovation Size Adjusted ARV'];
        }
        if (processed['New Construction Size Adjusted ARV'] !== undefined) {
            const rawNewConstSizeAdj = processed['New Construction Size Adjusted ARV'];
            processed.newConstructionSizeAdjustedARV =
                rawNewConstSizeAdj !== null && rawNewConstSizeAdj !== '' && !Number.isNaN(Number(rawNewConstSizeAdj))
                    ? Number(rawNewConstSizeAdj)
                    : null;
            delete processed['New Construction Size Adjusted ARV'];
        }
    }

    if (tableName === 'Wholesalers') {
        processed.notes = cleanArrayField(processed.notes, false).filter(Boolean);
        if (typeof processed.properties === 'string') {
            try { processed.properties = JSON.parse(processed.properties); } catch { }
        }
        if (!Array.isArray(processed.properties)) processed.properties = [];
    }
    
    // Process Buyers
    if (tableName === 'Buyers') {
        processed.notes = cleanArrayField(processed.notes, false).filter(Boolean);
        if (processed.buyBox && typeof processed.buyBox === 'string') {
             try { processed.buyBox = JSON.parse(processed.buyBox); } catch {}
        }
        if (processed.socialMediaLinks && typeof processed.socialMediaLinks === 'string') {
            try { processed.socialMediaLinks = JSON.parse(processed.socialMediaLinks); } catch {}
        }
        if (Array.isArray(processed.socialMediaLinks)) {
            processed.socialMedia = processed.socialMediaLinks.join('\n');
        } else if (typeof processed.socialMediaLinks === 'string') {
            processed.socialMedia = processed.socialMediaLinks;
            processed.socialMediaLinks = processed.socialMediaLinks.split('\n').map((s: string) => s.trim()).filter(Boolean);
        } else if (processed.socialMedia) {
            processed.socialMediaLinks = String(processed.socialMedia).split('\n').map((s: string) => s.trim()).filter(Boolean);
        } else {
            processed.socialMedia = '';
            processed.socialMediaLinks = [];
        }
        processed.website = processed.website || '';
        const rawProjectTracker = processed['Project Tracker'] ?? processed.projectTracker;
        if (typeof rawProjectTracker === 'string') {
            try {
                const parsed = JSON.parse(rawProjectTracker);
                processed.projectTracker = Array.isArray(parsed) ? parsed : [];
            } catch {
                processed.projectTracker = [];
            }
        } else if (Array.isArray(rawProjectTracker)) {
            processed.projectTracker = rawProjectTracker;
        } else {
            processed.projectTracker = [];
        }
        delete processed['Project Tracker'];
        const normalizeBuyerTrackerField = (camelKey: string, dbKey: string) => {
            const raw = processed[dbKey] ?? processed[camelKey];
            if (typeof raw === 'string') {
                try {
                    const parsed = JSON.parse(raw);
                    processed[camelKey] = Array.isArray(parsed) ? parsed : [];
                } catch {
                    processed[camelKey] = [];
                }
            } else if (Array.isArray(raw)) {
                processed[camelKey] = raw;
            } else {
                processed[camelKey] = [];
            }
            delete processed[dbKey];
        };
        normalizeBuyerTrackerField('textMessageTracker', 'Text Message Tracker');
        normalizeBuyerTrackerField('phoneCallTracker', 'Phone Call Tracker');
        normalizeBuyerTrackerField('conversationTracker', 'Conversation Tracker');
    }

    // Process Agents
    if (tableName === 'Agents') { console.log('Agent keys:', Object.keys(processed));
        processed.notes = cleanArrayField(processed.notes, false).filter(Boolean);
        processed.closedDealIds = cleanArrayField(processed.closedDealIds, false).filter(Boolean);
        
        const first = processed.agentFirstName || processed.agentfirstname || '';
        const last = processed.agentLastName || processed.agentlastname || '';
        if (first || last) {
            processed.agentFirstName = first; processed.agentLastName = last;
            processed.name = `${processed.agentFirstName || ''} ${processed.agentLastName || ''}`.trim();
        } else if (!processed.name || String(processed.name).trim() === '' || String(processed.name) === 'null' || String(processed.name) === 'undefined') {
            processed.name = '';
        }
        const normalizeAgentTrackerField = (camelKey: string, dbKey: string) => {
            const raw = processed[dbKey] ?? processed[camelKey];
            if (typeof raw === 'string') {
                try {
                    const parsed = JSON.parse(raw);
                    processed[camelKey] = Array.isArray(parsed) ? parsed : [];
                } catch {
                    processed[camelKey] = [];
                }
            } else if (Array.isArray(raw)) {
                processed[camelKey] = raw;
            } else {
                processed[camelKey] = [];
            }
            delete processed[dbKey];
        };
        normalizeAgentTrackerField('textMessageTracker', 'Text Message Tracker');
        normalizeAgentTrackerField('phoneCallTracker', 'Phone Call Tracker');
        normalizeAgentTrackerField('conversationTracker', 'Conversation Tracker');
    }
    
    // Process CustomDashboards
    if (tableName === 'CustomDashboards') {
        if (processed.id !== undefined && processed.id !== null) {
            processed.id = String(processed.id);
        }
        if (typeof processed.widgets === 'string') {
            try { processed.widgets = JSON.parse(processed.widgets); } catch { processed.widgets = []; }
        }
        if (!Array.isArray(processed.widgets)) {
            processed.widgets = [];
        }
    }

    return processed;
};

export const sendEmail = async (email: string, subject: string, body: string) => {
    return sendBulkEmailGAS([{ email, name: "Recipient" }], subject, body);
};

export const sendBulkEmailGAS = async (recipients: any[], subject: string, body: string, fromAddress?: string) => {
    try {
        const response = await fetch('/api/send-email', {
            method: 'POST',
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                action: 'send_bulk_email',
                data: {
                    recipients: recipients,
                    subject: subject,
                    body: body,
                    fromAddress: fromAddress
                }
            })
        });
        
        let data;
        try {
            data = await response.json();
        } catch (e) {
            // Ignore JSON parse errors for non-JSON responses
        }
        
        if (!response.ok) {
            throw new Error(data?.message || `HTTP error! status: ${response.status}`);
        }
        
        if (data && data.status === 'error') {
            throw new Error(data.message || 'Server Error');
        }
        
        return data;
    } catch (e: any) {
        console.error("sendBulkEmailGAS error:", e);
        throw e;
    }
};

export const executeAdminSql = async (query: string) => {
    // Assuming this proxies through the Google Script or a Supabase Edge Function
    // Since direct SQL execution isn't standard in supabase-js client without RPC
    if (GOOGLE_SCRIPT_URL) {
        const response = await fetch(GOOGLE_SCRIPT_URL, {
            method: 'POST',
            body: JSON.stringify({
                action: 'execute_sql',
                query: query
            })
        });
        return await response.json();
    }
    
    if (isDummyClient) {
        return { status: 'error', message: 'Supabase is not configured' };
    }

    // Fallback: Try Supabase RPC if exists
    const { data, error } = await supabase.rpc('execute_sql', { query });
    if (error) return { status: 'error', message: error.message };
    return { status: 'success', data };
};

export const api = {
    load: async (table: string) => {
        if (isDummyClient) {
             console.warn("Supabase not configured. Return empty dataset.");
             return [];
        }
        
        if (!currentOrgId && table !== 'Integrations' && table !== 'Users' && table !== 'CustomDashboards') {
            console.warn(`Refusing to load all ${table} for unauthenticated/unassigned organization.`);
            return []; // Prevents leaking AZRE data when org ID is missing
        }

        let allData = [];
        let from = 0;
        const step = 1000;
        let fetchMore = true;
        let error = null;

        while (fetchMore) {
            let query = supabase.from(table).select('*').range(from, from + step - 1);
            if (currentOrgId && table !== 'Integrations' && table !== 'CustomDashboards') {
                if (currentOrgId === 'org_azre_00001') {
                    query = query.or(`organization_id.eq.${currentOrgId},organization_id.is.null`);
                } else {
                    query = query.eq('organization_id', currentOrgId);
                }
            }
            let { data: pageData, error: pageError } = await query;
            if (pageError) {
                error = pageError;
                fetchMore = false;
                break;
            }
            if (pageData && pageData.length > 0) {
                allData.push(...pageData);
                if (pageData.length < step) {
                    fetchMore = false;
                } else {
                    from += step;
                }
            } else {
                fetchMore = false;
            }
        }
        let data = allData;

        // If the schema cache is stale after running the SQL script, we must strictly enforce data isolation 
        // by throwing the error. We cannot fallback to loading all data, otherwise new organizations see old data.
        if (error && error.message && error.message.includes('organization_id') && (error.message.includes('not exist') || error.message.includes('Could not find'))) {
            console.error(`PostgREST Schema Cache is stale. Table ${table} reports missing organization_id but it was added.`);
             if (currentOrgId && currentOrgId !== 'org_azre_00001') {
                 console.warn(`Refusing to load all ${table} for new organization to maintain data isolation.`);
                 return []; // Returns empty array to prevent leaking AZRE data to the new org
             }
             // For the master org let it slide so they aren't totally broken, but still warn.
                         console.warn(`Falling back to unprotected load for Master AZRE Org. You MUST run "NOTIFY pgrst, 'reload schema';" in Supabase.`);
             let fallbackData = [];
             let fbFrom = 0;
             let fbFetchMore = true;
             while(fbFetchMore) {
                 const fbPage = await supabase.from(table).select('*').range(fbFrom, fbFrom + step - 1);
                 if (fbPage.error) {
                     error = fbPage.error;
                     break;
                 }
                 if (fbPage.data && fbPage.data.length > 0) {
                     fallbackData.push(...fbPage.data);
                     if (fbPage.data.length < step) fbFetchMore = false;
                     else fbFrom += step;
                 } else {
                     fbFetchMore = false;
                 }
             }
             data = fallbackData;
        }

        if (table === 'CustomDashboards' && (error || data.length === 0)) {
            try {
                const { data: sessionData } = await supabase.auth.getSession();
                const token = sessionData?.session?.access_token;
                if (token) {
                    const resp = await fetch('/api/custom-dashboards/load', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${token}`
                        }
                    });
                    if (resp.ok) {
                        const result = await resp.json();
                        if (Array.isArray(result?.data) && (result.data.length > 0 || error)) {
                            return result.data.map((item: any) => processIncomingItem(item, table));
                        }
                    }
                }
            } catch {
                // Fall back to direct Supabase result or local cache
            }
        }

        if (error) {
            console.warn(`Error loading ${table} (suppressed):`, error);
            return [];
        }
        return data.map(item => processIncomingItem(item, table));
    },

    save: async (item: any, table: string) => {
        if (isDummyClient) {
             return item;
        }
        // Strip ID if it looks like a temp ID or let Supabase handle it if UUID
        const payload = { ...item };
        
        // Auto-inject organization_id
        if (currentOrgId && !payload.organization_id && table !== 'Users') {
            payload.organization_id = currentOrgId;
        }
        
        // Ensure JSON fields are stringified if needed for text columns
        if (table === 'Wholesalers' && payload.properties && typeof payload.properties === 'object') {
            payload.properties = JSON.stringify(payload.properties);
        }
        
        if (table === 'Agents') {
            if (payload.name) {
                const parts = payload.name.split(' ');
                payload.agentFirstName = parts[0];
                payload.agentLastName = parts.slice(1).join(' ');
            }
            for (const [camelKey, dbKey] of [
                ['textMessageTracker', 'Text Message Tracker'],
                ['phoneCallTracker', 'Phone Call Tracker'],
                ['conversationTracker', 'Conversation Tracker'],
            ] as const) {
                const rawVal = payload[camelKey] ?? payload[dbKey];
                if (rawVal !== undefined) {
                    let normalizedArr: any[] = [];
                    if (Array.isArray(rawVal)) {
                        normalizedArr = rawVal;
                    } else if (typeof rawVal === 'string') {
                        try {
                            const parsed = JSON.parse(rawVal);
                            if (Array.isArray(parsed)) normalizedArr = parsed;
                        } catch {
                            normalizedArr = [];
                        }
                    }
                    payload[dbKey] = normalizedArr;
                }
                delete payload[camelKey];
            }
            // Remove name if the db doesn't have it, but wait, if it does, it's fine
        }

        if (table === 'Buyers') {
            if (payload.website !== undefined) {
                payload.website = payload.website ? String(payload.website).trim() : null;
            }
            if (payload.socialMediaLinks !== undefined || payload.socialMedia !== undefined) {
                let links: string[] = [];
                if (Array.isArray(payload.socialMediaLinks)) {
                    links = payload.socialMediaLinks.map((s: any) => String(s).trim()).filter(Boolean);
                } else if (typeof payload.socialMediaLinks === 'string') {
                    links = payload.socialMediaLinks.split('\n').map((s: string) => s.trim()).filter(Boolean);
                } else if (typeof payload.socialMedia === 'string') {
                    links = payload.socialMedia.split('\n').map((s: string) => s.trim()).filter(Boolean);
                }
                payload.socialMediaLinks = links;
            }
            delete payload.socialMedia;
            const rawProjectTracker = payload.projectTracker ?? payload['Project Tracker'];
            if (rawProjectTracker !== undefined) {
                let normalizedProjects: any[] = [];
                if (Array.isArray(rawProjectTracker)) {
                    normalizedProjects = rawProjectTracker;
                } else if (typeof rawProjectTracker === 'string') {
                    try {
                        const parsed = JSON.parse(rawProjectTracker);
                        if (Array.isArray(parsed)) normalizedProjects = parsed;
                    } catch {
                        normalizedProjects = [];
                    }
                }
                payload['Project Tracker'] = normalizedProjects;
            }
            delete payload.projectTracker;
            for (const [camelKey, dbKey] of [
                ['textMessageTracker', 'Text Message Tracker'],
                ['phoneCallTracker', 'Phone Call Tracker'],
                ['conversationTracker', 'Conversation Tracker'],
            ] as const) {
                const rawVal = payload[camelKey] ?? payload[dbKey];
                if (rawVal !== undefined) {
                    let normalizedArr: any[] = [];
                    if (Array.isArray(rawVal)) {
                        normalizedArr = rawVal;
                    } else if (typeof rawVal === 'string') {
                        try {
                            const parsed = JSON.parse(rawVal);
                            if (Array.isArray(parsed)) normalizedArr = parsed;
                        } catch {
                            normalizedArr = [];
                        }
                    }
                    payload[dbKey] = normalizedArr;
                }
                delete payload[camelKey];
            }
        }
        
        if (table === 'Deals' || table === 'JVDeals') {
            if (payload.interestedBuyers && typeof payload.interestedBuyers === 'object') {
                payload.interestedBuyers = JSON.stringify(payload.interestedBuyers);
            }
            if (payload.buyersWhoPassed && typeof payload.buyersWhoPassed === 'object') {
                payload.buyersWhoPassed = JSON.stringify(payload.buyersWhoPassed);
            }
            if (payload.queueStatus === undefined && (payload as any).queueStatue !== undefined) {
                payload.queueStatus = (payload as any).queueStatue;
            }
            delete (payload as any).queueStatue;
            delete payload.status;

            if (Object.prototype.hasOwnProperty.call(payload, 'renovationSizeAdjustedARV') || Object.prototype.hasOwnProperty.call(payload, 'Renovation Size Adjusted ARV')) {
                const rawRenoSizeAdj = payload.renovationSizeAdjustedARV ?? payload['Renovation Size Adjusted ARV'];
                payload['Renovation Size Adjusted ARV'] =
                    rawRenoSizeAdj !== undefined && rawRenoSizeAdj !== null && rawRenoSizeAdj !== '' && !Number.isNaN(Number(rawRenoSizeAdj))
                        ? Number(rawRenoSizeAdj)
                        : null;
            }
            delete payload.renovationSizeAdjustedARV;

            if (Object.prototype.hasOwnProperty.call(payload, 'newConstructionSizeAdjustedARV') || Object.prototype.hasOwnProperty.call(payload, 'New Construction Size Adjusted ARV')) {
                const rawNewConstSizeAdj = payload.newConstructionSizeAdjustedARV ?? payload['New Construction Size Adjusted ARV'];
                payload['New Construction Size Adjusted ARV'] =
                    rawNewConstSizeAdj !== undefined && rawNewConstSizeAdj !== null && rawNewConstSizeAdj !== '' && !Number.isNaN(Number(rawNewConstSizeAdj))
                        ? Number(rawNewConstSizeAdj)
                        : null;
            }
            delete payload.newConstructionSizeAdjustedARV;
            
            
            
            // motivationSignals and documents are now native JSONB columns in Supabase
            // Do not stringify them. PostgREST handles JS arrays seamlessly.
        }
        
        
        let authSessionUserId: string | null = null;
        let authSessionToken: string | null = null;
        if (table === 'CustomDashboards') {
            const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
            try {
                const { data: sessionData } = await supabase.auth.getSession();
                authSessionUserId = sessionData?.session?.user?.id || null;
                authSessionToken = sessionData?.session?.access_token || null;
            } catch {
                // Ignore auth session read failures
            }
            if (!payload.user_id || !uuidRegex.test(String(payload.user_id))) {
                payload.user_id = authSessionUserId;
            }
            if (payload.id !== undefined && payload.id !== null && /^\d+$/.test(String(payload.id))) {
                payload.id = Number(payload.id);
            }
            if (!Array.isArray(payload.widgets)) {
                payload.widgets = [];
            }
        }
        
        
        try {
            const originalPayloadValues = { ...payload };
            let { data, error } = await supabase.from(table).upsert(payload).select().single();
            if (table === 'Deals') {
                console.log("Upsert response data:", data);
            }
            
            let missingColumns: string[] = [];
            let retryCount = 0;

            // CustomDashboards compatibility retries (int8 id, strict uuid user_id / auth.uid() RLS, or missing columns)
            if (table === 'CustomDashboards' && error) {
                const msg = `${error.message || ''} ${error.details || ''}`.toLowerCase();
                if (msg.includes('bigint') || msg.includes('integer')) {
                    if (typeof payload.id === 'string' && !/^\d+$/.test(payload.id)) {
                        delete payload.id;
                    }
                    const retryInt = await supabase.from(table).insert(payload).select().single();
                    data = retryInt.data;
                    error = retryInt.error;
                    if (!error && data) {
                        Object.assign(payload, data);
                    }
                }
                if (error && error.code === '42501') {
                    if (authSessionUserId && payload.user_id !== authSessionUserId) {
                        payload.user_id = authSessionUserId;
                        const retryAuthUid = typeof payload.id === 'undefined'
                            ? await supabase.from(table).insert(payload).select().single()
                            : await supabase.from(table).upsert(payload).select().single();
                        data = retryAuthUid.data;
                        error = retryAuthUid.error;
                        if (error && `${error.message || ''} ${error.details || ''}`.toLowerCase().match(/bigint|integer/) && typeof payload.id === 'string' && !/^\d+$/.test(payload.id)) {
                            delete payload.id;
                            const retryAuthInsert = await supabase.from(table).insert(payload).select().single();
                            data = retryAuthInsert.data;
                            error = retryAuthInsert.error;
                        }
                    }
                    if (error && error.code === '42501' && typeof payload.id === 'string' && !/^\d+$/.test(payload.id)) {
                        delete payload.id;
                        const retryInsert = await supabase.from(table).insert(payload).select().single();
                        data = retryInsert.data;
                        error = retryInsert.error;
                    }
                    if (error && error.code === '42501' && authSessionToken) {
                        try {
                            const resp = await fetch('/api/custom-dashboards/save', {
                                method: 'POST',
                                headers: {
                                    'Content-Type': 'application/json',
                                    'Authorization': `Bearer ${authSessionToken}`
                                },
                                body: JSON.stringify({ record: payload })
                            });
                            if (resp.ok) {
                                const result = await resp.json();
                                if (result?.data) {
                                    data = result.data;
                                    error = null;
                                }
                            }
                        } catch {
                            // Keep RLS error to handle cleanly below
                        }
                    }
                }
                if (error && (error.code === '22P02' || error.code === '23503') && (`${error.message || ''} ${error.details || ''}`.toLowerCase().includes('uuid') || `${error.message || ''} ${error.details || ''}`.toLowerCase().includes('user_id'))) {
                    payload.user_id = null;
                    const retryUser = typeof payload.id === 'undefined'
                        ? await supabase.from(table).insert(payload).select().single()
                        : await supabase.from(table).upsert(payload).select().single();
                    data = retryUser.data;
                    error = retryUser.error;
                }
            }
            
            while (error && error.message && error.message.includes('Could not find the') && error.message.includes('column') && retryCount < 10) {
                 const match = error.message.match(/Could not find the '([^']+)' column/);
                 if (match && match[1]) {
                     const missingColumn = match[1];
                     console.warn(`Table ${table} does not have column ${missingColumn}. Stripping it and retrying.`);
                     
                     if (missingColumn === 'documents') {
                         console.error("FATAL: Supabase is complaining about missing 'documents' column. Schema cache needs reload.");
                         break; // Do not strip documents, let it fail so user knows
                     }
                     missingColumns.push(missingColumn);
                     delete payload[missingColumn];
                     
                     const retry = (table === 'CustomDashboards' && payload.id === undefined)
                         ? await supabase.from(table).insert(payload).select().single()
                         : await supabase.from(table).upsert(payload).select().single();
                     data = retry.data;
                     error = retry.error;
                     retryCount++;
                 } else {
                     break;
                 }
            }
            
            // Fallback for tables that don't have organization_id yet (Schema cache stale)
            if (error && error.message && error.message.includes('organization_id') && (error.message.includes('not exist') || error.message.includes('Could not find')) && payload.organization_id) {
                console.warn(`Table ${table} does not have organization_id. Saving without it but keeping it in local state.`);
                const fallbackPayload = { ...payload };
                delete fallbackPayload.organization_id;
                const fallback = (table === 'CustomDashboards' && fallbackPayload.id === undefined)
                    ? await supabase.from(table).insert(fallbackPayload).select().single()
                    : await supabase.from(table).upsert(fallbackPayload).select().single();
                data = fallback.data;
                error = fallback.error;
                if (data) {
                    // Re-inject so the frontend retains knowledge of the org id and doesn't wipe it
                    data.organization_id = payload.organization_id;
                }
            }

            if (error) {
                if (error.code === '42P01' || (error.message && error.message.includes('relation') && error.message.includes('does not exist'))) {
                     console.warn(`Table ${table} does not exist yet. Faking save success.`);
                     return processIncomingItem(item, table);
                }
                if (table === 'CustomDashboards' && error.code === '42501') {
                     const rlsErr = new Error('Supabase Row-Level Security (RLS) blocked saving to CustomDashboards. Disable RLS or add INSERT/UPDATE/SELECT policies on CustomDashboards in Supabase.');
                     (rlsErr as any).code = '42501';
                     console.warn(`CustomDashboards RLS blocked save (falling back to local storage):`, error.message);
                     throw rlsErr;
                }
                console.error(`Error saving to ${table}:`, JSON.stringify(error, null, 2));
                throw error;
            }
            
            if (data && missingColumns.length > 0) {
                // Re-inject so frontend state isn't missing the property
                for (const col of missingColumns) {
                     data[col] = originalPayloadValues[col] !== undefined ? originalPayloadValues[col] : item[col];
                }
            }
            
            return processIncomingItem(data, table);
        } catch (err: any) {
            if (table === 'CustomDashboards' && err?.code === '42501') {
                throw err;
            }
            console.error(`Caught exception saving to ${table}:`, err);
            if (err.message && err.message.includes('Failed to fetch')) {
                console.warn("Network error or Supabase is paused. Returning payload to simulate successful save locally.");
                return processIncomingItem(payload, table);
            }
            throw err;
        }
    },

    saveBatch: async (items: any[], table: string) => {
        if (isDummyClient) {
             return items;
        }
        const payloads = items.map(item => {
            const payload = { ...item };
            
            // Auto-inject organization_id
            if (currentOrgId && !payload.organization_id && table !== 'Users') {
                payload.organization_id = currentOrgId;
            }
            if (table === 'Wholesalers' && payload.properties && typeof payload.properties === 'object') {
                payload.properties = JSON.stringify(payload.properties);
            }
            if (table === 'Agents') {
                if (payload.name) {
                    const parts = payload.name.split(' ');
                    payload.agentFirstName = parts[0];
                    payload.agentLastName = parts.slice(1).join(' ');
                }
                for (const [camelKey, dbKey] of [
                    ['textMessageTracker', 'Text Message Tracker'],
                    ['phoneCallTracker', 'Phone Call Tracker'],
                    ['conversationTracker', 'Conversation Tracker'],
                ] as const) {
                    const rawVal = payload[camelKey] ?? payload[dbKey];
                    if (rawVal !== undefined) {
                        let normalizedArr: any[] = [];
                        if (Array.isArray(rawVal)) {
                            normalizedArr = rawVal;
                        } else if (typeof rawVal === 'string') {
                            try {
                                const parsed = JSON.parse(rawVal);
                                if (Array.isArray(parsed)) normalizedArr = parsed;
                            } catch {
                                normalizedArr = [];
                            }
                        }
                        payload[dbKey] = normalizedArr;
                    }
                    delete payload[camelKey];
                }
            }
            if (table === 'Buyers') {
                if (payload.website !== undefined) {
                    payload.website = payload.website ? String(payload.website).trim() : null;
                }
                if (payload.socialMediaLinks !== undefined || payload.socialMedia !== undefined) {
                    let links: string[] = [];
                    if (Array.isArray(payload.socialMediaLinks)) {
                        links = payload.socialMediaLinks.map((s: any) => String(s).trim()).filter(Boolean);
                    } else if (typeof payload.socialMediaLinks === 'string') {
                        links = payload.socialMediaLinks.split('\n').map((s: string) => s.trim()).filter(Boolean);
                    } else if (typeof payload.socialMedia === 'string') {
                        links = payload.socialMedia.split('\n').map((s: string) => s.trim()).filter(Boolean);
                    }
                    payload.socialMediaLinks = links;
                }
                delete payload.socialMedia;
                const rawProjectTracker = payload.projectTracker ?? payload['Project Tracker'];
                if (rawProjectTracker !== undefined) {
                    let normalizedProjects: any[] = [];
                    if (Array.isArray(rawProjectTracker)) {
                        normalizedProjects = rawProjectTracker;
                    } else if (typeof rawProjectTracker === 'string') {
                        try {
                            const parsed = JSON.parse(rawProjectTracker);
                            if (Array.isArray(parsed)) normalizedProjects = parsed;
                        } catch {
                            normalizedProjects = [];
                        }
                    }
                    payload['Project Tracker'] = normalizedProjects;
                }
                delete payload.projectTracker;
                for (const [camelKey, dbKey] of [
                    ['textMessageTracker', 'Text Message Tracker'],
                    ['phoneCallTracker', 'Phone Call Tracker'],
                    ['conversationTracker', 'Conversation Tracker'],
                ] as const) {
                    const rawVal = payload[camelKey] ?? payload[dbKey];
                    if (rawVal !== undefined) {
                        let normalizedArr: any[] = [];
                        if (Array.isArray(rawVal)) {
                            normalizedArr = rawVal;
                        } else if (typeof rawVal === 'string') {
                            try {
                                const parsed = JSON.parse(rawVal);
                                if (Array.isArray(parsed)) normalizedArr = parsed;
                            } catch {
                                normalizedArr = [];
                            }
                        }
                        payload[dbKey] = normalizedArr;
                    }
                    delete payload[camelKey];
                }
            }
            if (table === 'Deals' || table === 'JVDeals') {
                if (payload.interestedBuyers && typeof payload.interestedBuyers === 'object') {
                    payload.interestedBuyers = JSON.stringify(payload.interestedBuyers);
                }
                if (payload.buyersWhoPassed && typeof payload.buyersWhoPassed === 'object') {
                    payload.buyersWhoPassed = JSON.stringify(payload.buyersWhoPassed);
                }
                if (payload.queueStatus === undefined && (payload as any).queueStatue !== undefined) {
                    payload.queueStatus = (payload as any).queueStatue;
                }
                delete (payload as any).queueStatue;
                delete payload.status;

                if (Object.prototype.hasOwnProperty.call(payload, 'renovationSizeAdjustedARV') || Object.prototype.hasOwnProperty.call(payload, 'Renovation Size Adjusted ARV')) {
                    const rawRenoSizeAdj = payload.renovationSizeAdjustedARV ?? payload['Renovation Size Adjusted ARV'];
                    payload['Renovation Size Adjusted ARV'] =
                        rawRenoSizeAdj !== undefined && rawRenoSizeAdj !== null && rawRenoSizeAdj !== '' && !Number.isNaN(Number(rawRenoSizeAdj))
                            ? Number(rawRenoSizeAdj)
                            : null;
                }
                delete payload.renovationSizeAdjustedARV;

                if (Object.prototype.hasOwnProperty.call(payload, 'newConstructionSizeAdjustedARV') || Object.prototype.hasOwnProperty.call(payload, 'New Construction Size Adjusted ARV')) {
                    const rawNewConstSizeAdj = payload.newConstructionSizeAdjustedARV ?? payload['New Construction Size Adjusted ARV'];
                    payload['New Construction Size Adjusted ARV'] =
                        rawNewConstSizeAdj !== undefined && rawNewConstSizeAdj !== null && rawNewConstSizeAdj !== '' && !Number.isNaN(Number(rawNewConstSizeAdj))
                            ? Number(rawNewConstSizeAdj)
                            : null;
                }
                delete payload.newConstructionSizeAdjustedARV;
                
                
                
                // motivationSignals and documents are natively JSONB, do not map to strings
            }
            return payload;
        });

        const originalPayloads = payloads.map(p => ({ ...p }));
        let { data, error } = await supabase.from(table).upsert(payloads).select();
        
        let missingColumns: string[] = [];
        let retryCount = 0;
        
        while (error && error.message && error.message.includes('Could not find the') && error.message.includes('column') && retryCount < 10) {
             const match = error.message.match(/Could not find the '([^']+)' column/);
             if (match && match[1]) {
                 const missingColumn = match[1];
                 console.warn(`Table ${table} does not have column ${missingColumn}. Stripping it from batch and retrying.`);
                 missingColumns.push(missingColumn);
                 for (const p of payloads) {
                     delete p[missingColumn];
                 }
                 const retry = await supabase.from(table).upsert(payloads).select();
                 data = retry.data;
                 error = retry.error;
                 retryCount++;
             } else {
                 break;
             }
        }
        
        // Fallback for tables that don't have organization_id yet (Schema cache stale)
        if (error && error.message && error.message.includes('organization_id') && (error.message.includes('not exist') || error.message.includes('Could not find'))) {
            console.warn(`Table ${table} does not have organization_id. Saving batch without it but keeping it locally.`);
            const fallbackPayloads = payloads.map(p => {
                const copy = { ...p };
                delete copy.organization_id;
                return copy;
            });
            const fallback = await supabase.from(table).upsert(fallbackPayloads).select();
            data = fallback.data;
            error = fallback.error;
            if (data && Array.isArray(data)) {
                 data = data.map((d, index) => {
                     if (payloads[index]?.organization_id) {
                         d.organization_id = payloads[index].organization_id;
                     }
                     return d;
                 });
            }
        }

        if (error) {
            if (error.code === '42P01' || (error.message && error.message.includes('relation') && error.message.includes('does not exist'))) {
                 console.warn(`Table ${table} does not exist yet. Faking batch save success.`);
                 return items.map(item => processIncomingItem(item, table));
            }
            console.error(`Error batch saving to ${table}:`, error);
            throw error;
        }
        
        if (data && missingColumns.length > 0 && Array.isArray(data)) {
            data = data.map((d, index) => {
                for (const col of missingColumns) {
                    d[col] = originalPayloads[index]?.[col] !== undefined ? originalPayloads[index][col] : items[index][col];
                }
                return d;
            });
        }
        
        return data.map(item => processIncomingItem(item, table));
    },

    delete: async (id: string, table: string) => {
        if (isDummyClient) {
             return true;
        }
        const matchId: string | number = table === 'CustomDashboards' && /^\d+$/.test(String(id)) ? Number(id) : id;
        const { error } = await supabase.from(table).delete().eq('id', matchId);
        if (error) {
            if (error.code === '42P01' || (error.message && error.message.includes('relation') && error.message.includes('does not exist'))) {
                 console.warn(`Table ${table} does not exist yet. Faking delete success.`);
                 return true;
            }
            if (table === 'CustomDashboards' && error.code === '42501') {
                try {
                    const { data: sessionData } = await supabase.auth.getSession();
                    const token = sessionData?.session?.access_token;
                    if (token) {
                        const resp = await fetch('/api/custom-dashboards/delete', {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json',
                                'Authorization': `Bearer ${token}`
                            },
                            body: JSON.stringify({ id: matchId })
                        });
                        if (resp.ok) return true;
                    }
                } catch {
                    // Fall through to warning
                }
                console.warn(`CustomDashboards RLS blocked delete:`, error.message);
                return false;
            }
            console.error(`Error deleting from ${table}:`, error);
            return false;
        }
        return true;
    },

    saveCampaign: async (campaign: any) => {
        // Ensure deliveryLogs is JSON
        const payload = { ...campaign };
        // Clean up or format specific fields if necessary
        return api.save(payload, 'Campaigns');
    }
};
