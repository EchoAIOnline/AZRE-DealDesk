import { createClient } from "@supabase/supabase-js";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { zillow, sendEmail, geminiComps, geminiChat } from "../mcp.js";
import { validateZillowUrl, mapZillow, safeZillowData } from "../../integrations/dealdesk/src/zillow.mjs";
import { DomainError, isPostgrestSafeFilterKey, normalizeBuyerCommunicationTracker, normalizeBuyerProjectTracker, runFilteredQuery } from "../../integrations/dealdesk/src/domain.mjs";
import { executeGetDashboard, executeGetCustomDashboards, executeGetDashboardWidgets, executeGetActivityFeed, executeLogActivity } from "../../integrations/dealdesk/src/dashboard.mjs";
import { dedupeCustomDashboards } from "../../shared/dashboardWidgetCatalog.mjs";
import {
  findBuyersMatchingAddress,
  findCompBuyerMatchesForDeal,
  doesBuyerProjectTrackerMatchQuery,
  doesBuyerNameOrCompanyMatchQuery,
  buildLinkedBuyerProjectEntry,
  getBuyerProjectTrackerList,
} from "../../shared/compProjectMatching.mjs";
import { createUserDirect } from "../../integrations/dealdesk/src/users.mjs";
import { executePieMcpTool } from "../../backend/pieMcpTools.js";

const PIE_READ_ACTIONS = new Set([
  "pie_search_permits",
  "pie_search_developers",
  "pie_get_project_history",
  "pie_search_geo",
  "pie_get_deeds_and_sales",
  "pie_get_buyer_matches",
  "pie_get_collection_health",
]);
const PIE_WRITE_ACTIONS = new Set(["pie_submit_association_for_review"]);

const BLOCKED_TABLES = new Set(["Users", "PluginOAuthGrants"]);
const SECRET_COLUMNS = ["supabaseKey", "twilioAuthToken", "mlsApiKey"];

function sanitizeRow(table: string, row: any) {
  if (!row || typeof row !== "object") return row;
  if (table === "Buyers") {
    const rawTracker = row["Project Tracker"] !== undefined ? row["Project Tracker"] : row.projectTracker;
    const parsedTracker = normalizeBuyerProjectTracker(rawTracker);
    const smsTracker = normalizeBuyerCommunicationTracker(row["Text Message Tracker"] ?? row.textMessageTracker);
    const callTracker = normalizeBuyerCommunicationTracker(row["Phone Call Tracker"] ?? row.phoneCallTracker);
    const convTracker = normalizeBuyerCommunicationTracker(row["Conversation Tracker"] ?? row.conversationTracker);
    return {
      ...row,
      "Project Tracker": parsedTracker,
      projectTracker: parsedTracker,
      "Text Message Tracker": smsTracker,
      textMessageTracker: smsTracker,
      "Phone Call Tracker": callTracker,
      phoneCallTracker: callTracker,
      "Conversation Tracker": convTracker,
      conversationTracker: convTracker,
    };
  }
  if (table === "Agents") {
    const smsTracker = normalizeBuyerCommunicationTracker(row["Text Message Tracker"] ?? row.textMessageTracker);
    const callTracker = normalizeBuyerCommunicationTracker(row["Phone Call Tracker"] ?? row.phoneCallTracker);
    const convTracker = normalizeBuyerCommunicationTracker(row["Conversation Tracker"] ?? row.conversationTracker);
    return {
      ...row,
      "Text Message Tracker": smsTracker,
      textMessageTracker: smsTracker,
      "Phone Call Tracker": callTracker,
      phoneCallTracker: callTracker,
      "Conversation Tracker": convTracker,
      conversationTracker: convTracker,
    };
  }
  if (table !== "Integrations") return row;
  const copy = { ...row };
  for (const key of SECRET_COLUMNS) delete copy[key];
  return copy;
}

function normalizeBuyerWritePayload(payload: any, seed = "") {
  if (Array.isArray(payload)) return payload.map((item, idx) => normalizeBuyerWritePayload(item, `${seed}_${idx}`));
  if (!payload || typeof payload !== "object") return payload;
  const next = { ...payload };
  if (next["Project Tracker"] !== undefined || next.projectTracker !== undefined) {
    const rawTracker = next["Project Tracker"] !== undefined ? next["Project Tracker"] : next.projectTracker;
    next["Project Tracker"] = normalizeBuyerProjectTracker(rawTracker, seed);
    delete next.projectTracker;
  }
  for (const [dbKey, camelKey] of [
    ["Text Message Tracker", "textMessageTracker"],
    ["Phone Call Tracker", "phoneCallTracker"],
    ["Conversation Tracker", "conversationTracker"],
  ] as const) {
    if (next[dbKey] !== undefined || next[camelKey] !== undefined) {
      const rawVal = next[dbKey] !== undefined ? next[dbKey] : next[camelKey];
      next[dbKey] = rawVal === null ? [] : normalizeBuyerCommunicationTracker(rawVal);
      delete next[camelKey];
    }
  }
  return next;
}

function normalizeAgentWritePayload(payload: any) {
  if (Array.isArray(payload)) return payload.map((item) => normalizeAgentWritePayload(item));
  if (!payload || typeof payload !== "object") return payload;
  const next = { ...payload };
  for (const [dbKey, camelKey] of [
    ["Text Message Tracker", "textMessageTracker"],
    ["Phone Call Tracker", "phoneCallTracker"],
    ["Conversation Tracker", "conversationTracker"],
  ] as const) {
    if (next[dbKey] !== undefined || next[camelKey] !== undefined) {
      const rawVal = next[dbKey] !== undefined ? next[dbKey] : next[camelKey];
      next[dbKey] = rawVal === null ? [] : normalizeBuyerCommunicationTracker(rawVal);
      delete next[camelKey];
    }
  }
  return next;
}

function sanitizeData(table: string, data: any) {
  if (Array.isArray(data)) return data.map(row => sanitizeRow(table, row));
  return sanitizeRow(table, data);
}

function keysEqual(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function stripActionEnvelope(body: Record<string, any>) {
  const { action: _action, payload, table: _table, match: _match, ...rest } = body;
  return payload && typeof payload === "object" ? payload : rest;
}

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || typeof authHeader !== "string") {
      return res.status(401).json({ error: "Missing Authorization header" });
    }

    const token = authHeader.replace(/^Bearer\s+/i, "");
    if (!keysEqual(token, process.env.DEALDESK_API_KEY)) {
      return res.status(403).json({ error: "Invalid API key" });
    }

    const supabaseUrl = process.env.VITE_SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY;
    const org = process.env.DEALDESK_PLUGIN_ORGANIZATION_ID || "org_azre_00001";

    if (!supabaseUrl || !supabaseKey) {
      return res.status(500).json({ error: "Database configuration missing on server" });
    }

    const supabase = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const body = req.body || {};
    const { action, table, payload, match, id } = body;

    if (!action) {
      return res.status(400).json({ error: "Missing required field: action" });
    }

    // --- Service Actions ---
    if (action === "send_email") {
      const emailPayload = payload || {
        recipients: body.recipients,
        subject: body.subject,
        body: body.body,
        fromAddress: body.fromAddress,
      };
      if (!emailPayload?.recipients?.length || !emailPayload?.subject || !emailPayload?.body) {
        return res.status(400).json({ error: "Missing recipients, subject, or body for send_email" });
      }
      const data = await sendEmail(emailPayload);
      return res.status(200).json({ success: true, data });
    }

    if (action === "zillow_scrape") {
      const rawUrl = body.url || payload?.url;
      if (!rawUrl || typeof rawUrl !== "string") {
        return res.status(400).json({ error: "Missing url for zillow_scrape" });
      }
      const cleanUrl = validateZillowUrl(rawUrl);
      const items = await zillow(cleanUrl);
      const data = safeZillowData(Array.isArray(items) ? items : [items]);
      if (body.create_deal && Array.isArray(items) && items.length === 1) {
        const mapped: Record<string, any> = mapZillow(items[0]);
        const requestedQueueStatus = body.queueStatus || payload?.queueStatus;
        const queueStatus = requestedQueueStatus === "In Pipeline" ? "In Pipeline" : "In Queue";
        const newDeal = {
          id: randomUUID(),
          createdAt: new Date().toISOString(),
          status: "Analyzing",
          offerDecision: "No Offer Made Yet",
          logs: [],
          dealType: [],
          dispo: { photos: false, blast: false },
          ...mapped,
          queueStatus,
          pipelineType: queueStatus === "In Queue" ? "azre-queue" : (mapped.listingType === "Off-Market" ? "off-market" : "mls"),
          organization_id: org,
        };
        const { data: created, error } = await supabase.from("Deals").insert(newDeal).select();
        if (error) return res.status(400).json({ error: error.message });
        return res.status(200).json({ success: true, data: { url: cleanUrl, zillow: data, saved: true, record: created?.[0] } });
      }
      return res.status(200).json({ success: true, data: { url: cleanUrl, zillow: data, saved: false } });
    }

    if (action === "gemini_comps") {
      const params = payload || body;
      if (!params.address) return res.status(400).json({ error: "Missing address for gemini_comps" });
      const data = await geminiComps({ address: params.address, sqft: params.sqft, beds: params.beds, baths: params.baths });
      return res.status(200).json({ success: true, data });
    }

    if (action === "gemini_chat") {
      const message = body.message || payload?.message;
      if (!message) return res.status(400).json({ error: "Missing message for gemini_chat" });
      const reply = await geminiChat({ message });
      return res.status(200).json({ success: true, data: { reply } });
    }

    if (action === "get_dashboard") {
      const data = await executeGetDashboard(supabase, stripActionEnvelope(body), org);
      return res.status(200).json({ success: true, data });
    }

    if (action === "get_custom_dashboards") {
      const data = await executeGetCustomDashboards(supabase, stripActionEnvelope(body), org);
      return res.status(200).json({ success: true, data });
    }

    if (action === "get_dashboard_widgets") {
      const data = await executeGetDashboardWidgets(supabase, stripActionEnvelope(body), org);
      return res.status(200).json({ success: true, data });
    }

    if (action === "get_activity_feed") {
      const data = await executeGetActivityFeed(supabase, stripActionEnvelope(body), org);
      return res.status(200).json({ success: true, data });
    }

    if (action === "log_activity") {
      const data = await executeLogActivity(supabase, stripActionEnvelope(body), org, { userId: "api-operate", userName: "DealDesk API" });
      return res.status(200).json({ success: true, data });
    }

    if (action === "create_user") {
      if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
        return res.status(503).json({ error: "User creation requires SUPABASE_SERVICE_ROLE_KEY on server" });
      }
      const data = await createUserDirect(supabase, stripActionEnvelope(body), org);
      return res.status(200).json({ success: true, data });
    }

    if (PIE_READ_ACTIONS.has(action) || PIE_WRITE_ACTIONS.has(action)) {
      const writesEnabled = process.env.DEALDESK_PLUGIN_WRITES !== "false";
      if (PIE_WRITE_ACTIONS.has(action) && !writesEnabled) {
        return res.status(403).json({ error: "Writes are disabled on the DealDesk backend.", code: "WRITES_DISABLED" });
      }
      const pieInput = payload && typeof payload === "object" ? payload : stripActionEnvelope(body);
      const data = await executePieMcpTool(supabase, org, action, pieInput, {
        writes: writesEnabled,
        actorLabel: "DealDesk API",
      });
      return res.status(200).json({ success: true, data });
    }

    if (action === "match_comp_investors") {
      const params = payload && typeof payload === "object" ? payload : body;
      const targetDealId = body.deal_id ?? params.deal_id ?? id;
      const rawAddr = params.address ?? body.address;
      const targetAddress = typeof rawAddr === "string" ? rawAddr.trim() : "";
      if (!targetDealId && !targetAddress) {
        return res.status(400).json({ error: "Missing deal_id or address for match_comp_investors" });
      }

      const buyers: any[] = [];
      const pageSize = 1000;
      for (let offset = 0; buyers.length < 10000; offset += pageSize) {
        const { data: batch, error: bErr } = await supabase
          .from("Buyers")
          .select("*")
          .eq("organization_id", org)
          .is("pluginArchivedAt", null)
          .order("name", { ascending: true })
          .range(offset, offset + pageSize - 1);
        if (bErr) return res.status(400).json({ error: bErr.message });
        const rows = Array.isArray(batch) ? batch : [];
        buyers.push(...rows.map(r => sanitizeRow("Buyers", r)));
        if (rows.length < pageSize) break;
      }

      if (targetDealId) {
        const { data: dealRows, error: dErr } = await supabase
          .from("Deals")
          .select("*")
          .eq("organization_id", org)
          .eq("id", targetDealId)
          .is("pluginArchivedAt", null);
        if (dErr) return res.status(400).json({ error: dErr.message });
        if (!dealRows?.length) return res.status(404).json({ error: "Deal not found" });
        const dealRecord = dealRows[0];
        const comps = findCompBuyerMatchesForDeal(dealRecord, buyers);
        const matchedCount = comps.filter(c => c.status === "Buyer Match").length;
        const unmatchedCount = comps.filter(c => c.address && c.status === "Add Investor").length;
        return res.status(200).json({
          success: true,
          data: {
            deal_id: dealRecord.id,
            address: dealRecord.address || "",
            matchedCount,
            unmatchedCount,
            comps,
          },
        });
      }

      const matches = findBuyersMatchingAddress(targetAddress, buyers);
      return res.status(200).json({
        success: true,
        data: {
          address: targetAddress,
          status: matches.length > 0 ? "Buyer Match" : "Add Investor",
          matchedBuyers: matches.map(({ buyer, matchedProjects }) => ({
            buyerId: buyer.id,
            name: buyer.name || "",
            companyName: buyer.companyName || "",
            status: buyer.status || "",
            matchedProjects,
          })),
        },
      });
    }

    if (action === "link_comp_to_buyer") {
      const params = payload && typeof payload === "object" ? payload : body;
      const targetBuyerId = body.buyer_id ?? params.buyer_id ?? id;
      if (!targetBuyerId) {
        return res.status(400).json({ error: "Missing buyer_id for link_comp_to_buyer" });
      }
      const { data: buyerRows, error: buyerErr } = await supabase
        .from("Buyers")
        .select("*")
        .eq("organization_id", org)
        .eq("id", targetBuyerId)
        .is("pluginArchivedAt", null);
      if (buyerErr) return res.status(400).json({ error: buyerErr.message });
      if (!buyerRows?.length) return res.status(404).json({ error: "Buyer not found" });
      const buyerRow = buyerRows[0];

      const targetDealId = body.deal_id ?? params.deal_id;
      const compKey = body.comp_key ?? params.comp_key;
      let compSource: any = null;
      if (targetDealId && compKey) {
        const { data: dealRows, error: dealErr } = await supabase
          .from("Deals")
          .select("*")
          .eq("organization_id", org)
          .eq("id", targetDealId)
          .is("pluginArchivedAt", null);
        if (dealErr) return res.status(400).json({ error: dealErr.message });
        if (!dealRows?.length) return res.status(404).json({ error: "Deal not found" });
        const rawComp = dealRows[0][compKey];
        compSource = typeof rawComp === "string"
          ? (() => { try { return JSON.parse(rawComp); } catch { return null; } })()
          : rawComp;
      }

      const projectInput = params.project && typeof params.project === "object" ? params.project : params;
      const newEntry = buildLinkedBuyerProjectEntry({
        comp: compSource,
        address: projectInput.address ?? body.address,
        status: projectInput.status ?? body.status,
        boughtFor: projectInput.boughtFor ?? body.boughtFor,
        soldFor: projectInput.soldFor ?? body.soldFor,
        yearBuild: projectInput.yearBuild ?? body.yearBuild,
        soldDate: projectInput.soldDate ?? body.soldDate,
        seed: String(targetBuyerId),
      });
      if (!newEntry) {
        return res.status(400).json({ error: "A valid property address (or deal_id + comp_key) is required for link_comp_to_buyer" });
      }

      const existingProjects = getBuyerProjectTrackerList(buyerRow);
      const updatedTracker = normalizeBuyerProjectTracker([newEntry, ...existingProjects], String(targetBuyerId));
      const { data: updatedRows, error: updErr } = await supabase
        .from("Buyers")
        .update({ "Project Tracker": updatedTracker })
        .eq("organization_id", org)
        .eq("id", targetBuyerId)
        .select();
      if (updErr) return res.status(400).json({ error: updErr.message });
      return res.status(200).json({
        success: true,
        data: {
          record: sanitizeRow("Buyers", updatedRows?.[0]),
          project: newEntry,
        },
      });
    }

    if (action === "move_deal") {
      const targetPipeline = body.target_pipeline || payload?.target_pipeline;
      if (!id || !["mls", "off-market", "azre-queue", "dfd"].includes(targetPipeline)) {
        return res.status(400).json({ error: "Missing id or valid target_pipeline (mls, off-market, azre-queue, dfd)" });
      }
      let srcTable = "Deals";
      let { data: rows, error: findErr } = await supabase.from("Deals").select("*").eq("id", id);
      if (findErr) return res.status(400).json({ error: findErr.message });
      if (!rows?.length) {
        const jvRes = await supabase.from("JVDeals").select("*").eq("id", id);
        if (jvRes.error) return res.status(400).json({ error: jvRes.error.message });
        rows = jvRes.data;
        srcTable = "JVDeals";
      }
      if (!rows?.length) return res.status(404).json({ error: "Deal not found" });
      const dstTable = targetPipeline === "dfd" ? "JVDeals" : "Deals";
      const patch =
        targetPipeline === "dfd"
          ? { pipelineType: "dfd" }
          : targetPipeline === "azre-queue"
            ? { queueStatus: "In Queue", pipelineType: "azre-queue" }
            : targetPipeline === "off-market"
              ? { queueStatus: "In Pipeline", listingType: "Off-Market", pipelineType: "off-market" }
              : { queueStatus: "In Pipeline", listingType: "Listed On MLS", pipelineType: "mls" };
      if (srcTable === dstTable) {
        const { data: updated, error: updErr } = await supabase.from(dstTable).update(patch).eq("id", id).select();
        if (updErr) return res.status(400).json({ error: updErr.message });
        return res.status(200).json({ success: true, data: updated?.[0], moved_from: srcTable, moved_to: dstTable });
      }
      const { data: inserted, error: insErr } = await supabase.from(dstTable).insert({ ...rows[0], ...patch }).select();
      if (insErr) return res.status(400).json({ error: insErr.message });
      await supabase.from(srcTable).delete().eq("id", id);
      return res.status(200).json({ success: true, data: inserted?.[0], moved_from: srcTable, moved_to: dstTable });
    }

    if (action === "move_contact") {
      const sourceTable = body.source_table || table;
      const targetTable = body.target_table;
      const valid = ["Buyers", "Agents", "Wholesalers"];
      if (!id || !valid.includes(sourceTable) || !valid.includes(targetTable) || sourceTable === targetTable) {
        return res.status(400).json({ error: "Provide id and distinct source_table/target_table among Buyers, Agents, Wholesalers" });
      }
      const { data: rows, error: findErr } = await supabase.from(sourceTable).select("*").eq("id", id);
      if (findErr) return res.status(400).json({ error: findErr.message });
      if (!rows?.length) return res.status(404).json({ error: "Contact not found" });
      const row = rows[0];
      const prevNotes = Array.isArray(row.notes) ? row.notes : [];
      const movedNote = `${new Date().toISOString()} | DealDesk API | Moved from ${sourceTable}.`;
      const parts = String(row.name || "").trim().split(/\s+/).filter(Boolean);
      const common = {
        id: randomUUID(),
        organization_id: row.organization_id || process.env.DEALDESK_PLUGIN_ORGANIZATION_ID || null,
        name: row.name || "Unknown",
        phone: row.phone || null,
        email: row.email || null,
        photo: row.photo || null,
        notes: [movedNote, ...prevNotes],
        subscriptionStatus: row.subscriptionStatus || "Subscribed",
      };
      const newRow: Record<string, any> =
        targetTable === "Buyers"
          ? { ...common, companyName: row.companyName || row.brokerage || "", status: "New Lead", propertiesBought: 0, buyBox: { locations: "", minPrice: 0, maxPrice: 0, propertyTypes: [], minBedrooms: 0, minBathrooms: 0, notes: "" }, "Project Tracker": [], "Text Message Tracker": [], "Phone Call Tracker": [], "Conversation Tracker": [] }
          : targetTable === "Agents"
            ? { ...common, agentFirstName: parts[0] || "", agentLastName: parts.slice(1).join(" "), brokerage: row.companyName || row.brokerage || "", "Text Message Tracker": [], "Phone Call Tracker": [], "Conversation Tracker": [] }
            : { ...common, companyName: row.companyName || row.brokerage || "", status: "New", properties: [], closedDealIds: [] };
      const { data: inserted, error: insErr } = await supabase.from(targetTable).insert(newRow).select();
      if (insErr) return res.status(400).json({ error: insErr.message });
      await supabase.from(sourceTable).delete().eq("id", id);
      return res.status(200).json({ success: true, data: inserted?.[0], moved_from: sourceTable, moved_to: targetTable });
    }

    // --- Table Operations ---
    if (!table) {
      return res.status(400).json({ error: "Missing required field: table" });
    }
    if (BLOCKED_TABLES.has(table)) {
      return res.status(403).json({ error: `Direct access to ${table} is restricted` });
    }

    let result;
    let error;

    switch (action) {
      case "read": {
        const rawFilters = body.filters && typeof body.filters === "object" ? { ...body.filters } : {};
        const filterTrackerQuery = rawFilters.project_tracker_query ?? rawFilters.projectTracker;
        if (rawFilters.project_tracker_query !== undefined) delete rawFilters.project_tracker_query;
        if (rawFilters.projectTracker !== undefined) delete rawFilters.projectTracker;
        const rawQuery = typeof body.query === "string" ? body.query.trim() : "";
        const rawProjectTrackerQuery =
          body.project_tracker_query ?? body.projectTrackerQuery ?? payload?.project_tracker_query ?? filterTrackerQuery;
        const projectTrackerQuery = typeof rawProjectTrackerQuery === "string" ? rawProjectTrackerQuery.trim() : "";
        const combinedFilters: Record<string, any> = {
          ...(match && typeof match === "object" ? match : {}),
          ...rawFilters,
        };
        const hasUnsafeKey = Object.keys(combinedFilters).some(k => combinedFilters[k] !== undefined && !isPostgrestSafeFilterKey(k));
        if (hasUnsafeKey || (table === "Buyers" && (projectTrackerQuery || rawQuery))) {
          const offset = typeof body.offset === "number" && body.offset >= 0 ? body.offset : 0;
          const limit = typeof body.limit === "number" && body.limit > 0 ? Math.min(body.limit, 500) : 1000;
          let queryErr: any = null;
          const buyerPredicate = table === "Buyers"
            ? (row: any) =>
                (!rawQuery || doesBuyerNameOrCompanyMatchQuery(row, rawQuery)) &&
                (!projectTrackerQuery || doesBuyerProjectTrackerMatchQuery(row, projectTrackerQuery))
            : null;
          const { rows } = await runFilteredQuery({
            buildQuery: () => {
              let q = supabase.from(table).select("*");
              if (id !== undefined) q = q.eq("id", id);
              return q.order(table === "Buyers" ? "name" : "id", { ascending: true });
            },
            filters: combinedFilters,
            predicate: buyerPredicate,
            offset: table === "CustomDashboards" && id === undefined ? 0 : offset,
            limit: table === "CustomDashboards" && id === undefined ? 1000 : limit,
            onError: err => {
              queryErr = err;
              throw new DomainError("DATABASE_ERROR", err?.message || "Database query failed.");
            },
          });
          const rawFiltered = table === "CustomDashboards" && id === undefined
            ? dedupeCustomDashboards(rows).slice(offset, offset + limit)
            : rows;
          result = sanitizeData(table, rawFiltered);
          error = queryErr;
          break;
        }
        let query = supabase.from(table).select("*");
        if (id !== undefined) query = query.eq("id", id);
        if (match) query = query.match(match);
        if (body.filters && typeof body.filters === "object") {
          for (const [k, v] of Object.entries(body.filters)) {
            if (v !== undefined) query = query.eq(k, v);
          }
        }
        if (table === "Buyers") {
          query = query.order("name", { ascending: true });
        }
        if (typeof body.limit === "number" && body.limit > 0 && !(table === "CustomDashboards" && id === undefined)) {
          const offset = typeof body.offset === "number" && body.offset >= 0 ? body.offset : 0;
          query = query.range(offset, offset + Math.min(body.limit, 500) - 1);
        }
        const readResponse = await query;
        let rawReadData = readResponse.data;
        if (table === "CustomDashboards" && id === undefined && Array.isArray(rawReadData)) {
          rawReadData = dedupeCustomDashboards(rawReadData);
          if (typeof body.limit === "number" && body.limit > 0) {
            const offset = typeof body.offset === "number" && body.offset >= 0 ? body.offset : 0;
            rawReadData = rawReadData.slice(offset, offset + Math.min(body.limit, 500));
          }
        }
        result = sanitizeData(table, rawReadData);
        error = readResponse.error;
        break;
      }
      case "create": {
        if (!payload) return res.status(400).json({ error: "Missing payload for create" });
        let insertPayload = payload;
        if (table === "Deals" && !Array.isArray(payload) && typeof payload === "object") {
          const isDfd = payload.pipelineType === "dfd" || payload.pipelineType === "jv";
          const createdAt = payload.createdAt || new Date().toISOString();
          if (!isDfd) {
            const queueStatus = payload.queueStatus ?? (payload.pipelineType === "mls" || payload.pipelineType === "off-market" ? "In Pipeline" : "In Queue");
            const pipelineType = payload.pipelineType ?? (queueStatus === "In Queue" ? "azre-queue" : (payload.listingType === "Off-Market" ? "off-market" : "mls"));
            insertPayload = {
              listingType: "Listed On MLS",
              createdAt,
              ...payload,
              queueStatus,
              pipelineType,
            };
          } else {
            insertPayload = {
              createdAt,
              ...payload,
            };
          }
        } else if (table === "JVDeals" && !Array.isArray(payload) && typeof payload === "object") {
          insertPayload = {
            createdAt: payload.createdAt || new Date().toISOString(),
            ...payload,
          };
        }
        if (table === "CustomDashboards" && !Array.isArray(payload) && typeof payload === "object") {
          const now = new Date().toISOString();
          insertPayload = {
            widgets: [],
            is_default: false,
            createdAt: now,
            updatedAt: now,
            ...payload,
          };
          if (insertPayload.is_default === true) {
            await supabase.from("CustomDashboards").update({ is_default: false }).eq("is_default", true);
          }
        }
        if (table === "Buyers") {
          insertPayload = normalizeBuyerWritePayload(insertPayload);
          if (!Array.isArray(insertPayload) && typeof insertPayload === "object") {
            insertPayload = {
              "Project Tracker": [],
              "Text Message Tracker": [],
              "Phone Call Tracker": [],
              "Conversation Tracker": [],
              ...insertPayload,
            };
          }
        } else if (table === "Agents") {
          insertPayload = normalizeAgentWritePayload(insertPayload);
          if (!Array.isArray(insertPayload) && typeof insertPayload === "object") {
            insertPayload = {
              "Text Message Tracker": [],
              "Phone Call Tracker": [],
              "Conversation Tracker": [],
              ...insertPayload,
            };
          }
        }
        let createResponse = await supabase.from(table).insert(insertPayload).select();
        if (
          table === "CustomDashboards" &&
          createResponse.error &&
          `${createResponse.error.message || ""} ${createResponse.error.details || ""}`.toLowerCase().match(/bigint|integer/) &&
          insertPayload?.id &&
          typeof insertPayload.id === "string" &&
          !/^\d+$/.test(insertPayload.id)
        ) {
          const { id: _stripId, ...withoutId } = insertPayload;
          createResponse = await supabase.from(table).insert(withoutId).select();
        }
        result = sanitizeData(table, createResponse.data);
        error = createResponse.error;
        break;
      }
      case "update": {
        if (!payload) return res.status(400).json({ error: "Missing payload for update" });
        const updatePayload =
          table === "Buyers"
            ? normalizeBuyerWritePayload(payload, id ? String(id) : "")
            : table === "Agents"
              ? normalizeAgentWritePayload(payload)
              : payload;
        if (table === "CustomDashboards" && !Array.isArray(updatePayload) && typeof updatePayload === "object" && updatePayload.is_default === true) {
          let clearDefaultQuery = supabase.from("CustomDashboards").update({ is_default: false }).eq("is_default", true);
          if (id !== undefined) {
            clearDefaultQuery = clearDefaultQuery.neq("id", id);
          }
          await clearDefaultQuery;
        }
        let updateQuery = supabase.from(table).update(updatePayload);
        if (id !== undefined) {
          updateQuery = updateQuery.eq("id", id);
        } else if (match) {
          updateQuery = updateQuery.match(match);
        } else {
          return res.status(400).json({ error: "Missing id or match for update" });
        }
        const updateResponse = await updateQuery.select();
        result = sanitizeData(table, updateResponse.data);
        error = updateResponse.error;
        break;
      }
      case "append_note": {
        const rawNote = body.note ?? payload?.note ?? body.text;
        const noteText = typeof rawNote === "string" ? rawNote.trim() : "";
        if (id === undefined || !noteText || noteText.length > 5000) {
          return res.status(400).json({ error: "Missing id or valid note text (1-5000 chars) for append_note" });
        }
        const noteField = table === "Deals" || table === "JVDeals" ? "logs" : table === "OffMarketProperties" ? "Notes" : "notes";
        const { data: existingRows, error: fetchErr } = await supabase.from(table).select("*").eq("id", id);
        if (fetchErr) return res.status(400).json({ error: fetchErr.message });
        if (!existingRows?.length) return res.status(404).json({ error: "Record not found" });
        const rawPrev = existingRows[0][noteField];
        let prev: unknown[] = [];
        if (Array.isArray(rawPrev)) {
          prev = rawPrev;
        } else if (typeof rawPrev === "string") {
          try {
            const parsed = JSON.parse(rawPrev);
            if (Array.isArray(parsed)) prev = parsed;
            else if (typeof parsed === "string" && parsed.trim()) prev = [parsed];
          } catch {
            if (rawPrev.trim()) prev = [rawPrev];
          }
        } else if (rawPrev != null) {
          return res.status(400).json({ error: "Existing notes are not in a supported array or text format" });
        }
        const entry = `${new Date().toISOString()} | DealDesk API | ${noteText}`;
        const noteRes = await supabase.from(table).update({ [noteField]: [entry, ...prev] }).eq("id", id).select();
        result = sanitizeData(table, noteRes.data);
        error = noteRes.error;
        break;
      }
      case "delete": {
        let deleteQuery = supabase.from(table).delete();
        if (id !== undefined) {
          deleteQuery = deleteQuery.eq("id", id);
        } else if (match) {
          deleteQuery = deleteQuery.match(match);
        } else {
          return res.status(400).json({ error: "Missing id or match for delete" });
        }
        const deleteResponse = await deleteQuery;
        result = deleteResponse.data;
        error = deleteResponse.error;
        break;
      }
      default:
        return res.status(400).json({ error: `Unsupported action: ${action}` });
    }

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    return res.status(200).json({ success: true, data: result });
  } catch (err: any) {
    console.error("AI Operate Error:", err?.message || "Unknown error");
    if (err instanceof DomainError) {
      const status =
        err.code === "DUPLICATE" || err.code === "CONFLICT" ? 409
          : err.code === "NOT_FOUND" ? 404
            : err.code === "WRITES_DISABLED" ? 403
              : err.code === "SERVICE_UNAVAILABLE" ? 503
                : 400;
      const details = (err as DomainError & { details?: unknown }).details;
      return res.status(status).json({ error: err.message, code: err.code, ...(details ? { details } : {}) });
    }
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: "Invalid request fields", code: "INVALID_REQUEST" });
    }
    const status = err?.code === "INVALID_URL" ? 400 : 500;
    return res.status(status).json({ error: err?.message || "Internal server error" });
  }
}
