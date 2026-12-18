import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getPieDeeds,
  getPieOverview,
  getPieOwnershipChain,
  queryCobbInspectionsByAddressOrParcel,
  searchPieDevelopersForMcp,
  searchPieGeoForMcp,
  searchPiePermitsForMcp,
  submitPieDeveloperReview,
} from './pieEngine.js';

export interface PieMcpToolDef {
  name: string;
  description: string;
  write?: boolean;
  destructive?: boolean;
  schema: z.ZodTypeAny;
}

export const pieMcpTools: PieMcpToolDef[] = [
  {
    name: 'pie_search_permits',
    description:
      'Search AZRE Permit Intelligence Engine (PIE) permits by keyword, jurisdiction, ZIP, subdivision, parcel, or category. By default returns qualified records only (excludes flagged/multifamily/commercial/lot-combination records unless includeFlagged is true).',
    schema: z.object({
      search: z.string().trim().max(200).optional(),
      jurisdictionId: z.string().trim().max(60).optional(),
      zip: z.string().trim().max(15).optional(),
      subdivision: z.string().trim().max(120).optional(),
      parcelId: z.string().trim().max(80).optional(),
      category: z.string().trim().max(100).optional(),
      luxuryOnly: z.boolean().optional(),
      includeFlagged: z.boolean().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }),
  },
  {
    name: 'pie_search_developers',
    description:
      'Search PIE developer dossiers with separated roles (economic developer, owner, contractor, applicant, architect), associated LLCs, principals, project/permit counts, and buyer match evidence.',
    schema: z.object({
      search: z.string().trim().max(200).optional(),
      matchedOnly: z.boolean().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }),
  },
  {
    name: 'pie_get_project_history',
    description:
      'Retrieve full development project history, permit milestones, and historical ownership/deed chain for a parcel or street address. Optionally includes live Cobb ResCom_Inspections lookup when jurisdictionId is "cobb".',
    schema: z.object({
      parcelId: z.string().trim().max(80).optional(),
      address: z.string().trim().max(240).optional(),
      jurisdictionId: z.string().trim().max(60).optional(),
      includeCobbInspections: z.boolean().optional(),
    }),
  },
  {
    name: 'pie_search_geo',
    description:
      'Search PIE permits geographically by ZIP code, subdivision, jurisdiction, parcel ID, or lat/lng radius in miles (Haversine distance).',
    schema: z.object({
      zip: z.string().trim().max(15).optional(),
      subdivision: z.string().trim().max(120).optional(),
      jurisdictionId: z.string().trim().max(60).optional(),
      parcelId: z.string().trim().max(80).optional(),
      lat: z.number().min(-90).max(90).optional(),
      lng: z.number().min(-180).max(180).optional(),
      radiusMiles: z.number().positive().max(100).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }),
  },
  {
    name: 'pie_get_deeds_and_sales',
    description:
      'Retrieve historical deed transfers, arm\'s-length land acquisitions, and completed-home resales stored in PIE. Distinguishes arm\'s-length warranty deeds from quitclaim, corrective, tax, and related-party transfers.',
    schema: z.object({
      jurisdictionId: z.string().trim().max(60).optional(),
      parcelId: z.string().trim().max(80).optional(),
      address: z.string().trim().max(240).optional(),
      search: z.string().trim().max(200).optional(),
      limit: z.number().int().min(1).max(200).optional(),
    }),
  },
  {
    name: 'pie_get_buyer_matches',
    description:
      'Retrieve suggested DealDesk buyer matches for PIE developers, including confidence level (Exact, Strong, Review), matched party role, requiresReview flag, and supporting token/email/phone evidence. Read-only; never associates buyers automatically.',
    schema: z.object({
      search: z.string().trim().max(200).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }),
  },
  {
    name: 'pie_get_collection_health',
    description:
      'Retrieve PIE jurisdiction collection health and data-quality metrics: source-specific freshness status (live/lagging/stale), last collection date vs newest source record date, pagination exhaustion status, field completeness, and flagged record counts.',
    schema: z.object({
      jurisdictionId: z.string().trim().max(60).optional(),
    }),
  },
  {
    name: 'pie_submit_association_for_review',
    description:
      'Submit a proposed developer identity, LLC association, or DealDesk buyer/project link into the PIE Dispositions Manager Review Queue. Always saves as status "pending" — NEVER auto-creates buyers, modifies criteria, or edits Deals/Project Tracker records.',
    write: true,
    destructive: false,
    schema: z.object({
      developerKey: z.string().trim().min(1).max(200),
      developerName: z.string().trim().min(1).max(200),
      associatedLlcs: z.array(z.string().trim().max(200)).max(50).optional(),
      principals: z.array(z.string().trim().max(200)).max(50).optional(),
      matchedBuyerId: z.string().trim().max(120).nullable().optional(),
      matchedBuyerName: z.string().trim().max(200).nullable().optional(),
      suggestedProjects: z
        .array(
          z.object({
            projectKey: z.string().trim().max(300),
            address: z.string().trim().max(240),
            parcelId: z.string().trim().max(80).optional(),
            jurisdictionId: z.string().trim().max(60),
            permitNumber: z.string().trim().max(80).optional(),
            role: z.string().trim().max(60).optional(),
          })
        )
        .max(50)
        .optional(),
      missingContactFields: z.array(z.string().trim().max(80)).max(20).optional(),
      missingCriteriaFields: z.array(z.string().trim().max(80)).max(20).optional(),
      evidence: z.array(z.string().trim().max(400)).max(30).optional(),
      notes: z.string().trim().max(1000).optional(),
    }),
  },
];

export async function executePieMcpTool(
  db: SupabaseClient,
  orgId: string,
  name: string,
  input: unknown,
  context: { writes: boolean; actorLabel?: string }
): Promise<any> {
  const def = pieMcpTools.find((t) => t.name === name);
  if (!def) {
    throw new Error(`Unknown PIE tool: ${name}`);
  }
  const args: any = def.schema.parse(input || {});

  if (name === 'pie_search_permits') {
    return searchPiePermitsForMcp(db, orgId, args);
  }
  if (name === 'pie_search_developers') {
    return searchPieDevelopersForMcp(db, orgId, args);
  }
  if (name === 'pie_get_project_history') {
    if (!args.parcelId && !args.address) {
      throw new Error('Provide parcelId or address.');
    }
    const chain = await getPieOwnershipChain(db, orgId, {
      jurisdictionId: args.jurisdictionId,
      parcelId: args.parcelId,
      address: args.address,
    });
    let cobbInspections: any = null;
    if (args.includeCobbInspections || args.jurisdictionId === 'cobb') {
      cobbInspections = await queryCobbInspectionsByAddressOrParcel({
        address: args.address || chain.address,
        parcelId: args.parcelId || chain.parcelId,
      });
    }
    return { ownershipChain: chain, ...(cobbInspections ? { cobbInspections } : {}) };
  }
  if (name === 'pie_search_geo') {
    return searchPieGeoForMcp(db, orgId, args);
  }
  if (name === 'pie_get_deeds_and_sales') {
    const res = await getPieDeeds(db, orgId, args);
    return {
      persistenceMode: res.persistenceMode,
      total: res.deeds.length,
      armsLengthCount: res.deeds.filter((d) => d.isArmsLength).length,
      nonArmsLengthCount: res.deeds.filter((d) => !d.isArmsLength).length,
      deeds: res.deeds,
    };
  }
  if (name === 'pie_get_buyer_matches') {
    const res = await searchPieDevelopersForMcp(db, orgId, {
      search: args.search,
      matchedOnly: true,
      limit: args.limit ?? 25,
    });
    return {
      totalMatchedDevelopers: res.total,
      matches: res.developers.map((d) => ({
        developerKey: d.developerKey,
        developerName: d.displayName,
        associatedLlcs: d.associatedLlcs,
        verifiedMatchCount: d.verifiedMatchCount,
        reviewMatchCount: d.reviewMatchCount,
        matchedBuyers: d.matchedBuyers,
      })),
    };
  }
  if (name === 'pie_get_collection_health') {
    const overview = await getPieOverview(db, orgId);
    const list = args.jurisdictionId
      ? overview.jurisdictions.filter((j) => j.id === args.jurisdictionId)
      : overview.jurisdictions;
    return {
      persistenceMode: overview.persistenceMode,
      totalPermits: overview.totalPermits,
      totalEvents: overview.totalEvents,
      jurisdictions: list.map((j) => ({
        id: j.id,
        name: j.name,
        supportMode: j.supportMode,
        refreshCadence: j.refreshCadence,
        permitCount: j.permitCount,
        health: j.health,
        lastRunStatus: j.lastRun?.status || null,
        lastRunMessage: j.lastRun?.message || null,
      })),
    };
  }
  if (name === 'pie_submit_association_for_review') {
    if (!context.writes) {
      throw new Error('Operational write permission is required to submit review queue associations.');
    }
    const res = await submitPieDeveloperReview(db, orgId, {
      ...args,
      lifecycleStatus: 'identified_developer',
      submittedBy: context.actorLabel || 'DealDesk MCP',
    });
    return {
      queuedForReview: true,
      autoApproved: false,
      note: 'Association saved to PIE Developer Review Queue with status "pending". A Dispositions Manager must approve before linking to DealDesk buyers or creating records.',
      persistenceMode: res.persistenceMode,
      review: res.review,
    };
  }
  throw new Error(`Unhandled PIE tool: ${name}`);
}
