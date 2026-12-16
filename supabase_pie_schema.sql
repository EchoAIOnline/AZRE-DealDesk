-- AZRE PIE (Permit Intelligence Engine) Supabase Schema
-- Run this SQL in your Supabase SQL Editor to persist collected Metro Atlanta permits,
-- status-change history events, and jurisdiction collector logs across sessions.
-- NOTE: This schema is completely isolated from "Deals", "OffMarketProperties", and Google Sheets.

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Collected Permits (Unified Canonical Table)
CREATE TABLE IF NOT EXISTS public.pie_permits (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    organization_id TEXT NOT NULL DEFAULT 'org_azre_00001',
    jurisdiction_id TEXT NOT NULL,
    jurisdiction_name TEXT NOT NULL,
    permit_number TEXT NOT NULL,
    address TEXT NOT NULL,
    normalized_address TEXT NOT NULL DEFAULT '',
    city TEXT,
    state TEXT DEFAULT 'GA',
    zip TEXT,
    parcel_id TEXT,
    subdivision TEXT,
    lot TEXT,
    raw_type TEXT NOT NULL DEFAULT '',
    raw_subtype TEXT,
    work_description TEXT,
    occupancy_type TEXT,
    categories JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL DEFAULT 'Unknown',
    inspection_status TEXT,
    applied_date DATE,
    issued_date DATE,
    final_inspection_date DATE,
    co_date DATE,
    status_date DATE,
    valuation NUMERIC,
    sqft INTEGER,
    applicant_name TEXT,
    owner_name TEXT,
    developer_company TEXT,
    contractor_name TEXT,
    contractor_phone TEXT,
    contractor_email TEXT,
    is_luxury_candidate BOOLEAN NOT NULL DEFAULT false,
    luxury_reason TEXT,
    source_type TEXT NOT NULL DEFAULT 'arcgis',
    source_url TEXT,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    raw_attributes JSONB DEFAULT '{}'::jsonb,
    last_seen_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT pie_permits_org_jur_num_unique UNIQUE (organization_id, jurisdiction_id, permit_number)
);

ALTER TABLE public.pie_permits ADD COLUMN IF NOT EXISTS owner_name TEXT;
ALTER TABLE public.pie_permits ADD COLUMN IF NOT EXISTS developer_company TEXT;
ALTER TABLE public.pie_permits ADD COLUMN IF NOT EXISTS contractor_email TEXT;
ALTER TABLE public.pie_permits ADD COLUMN IF NOT EXISTS is_luxury_candidate BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.pie_permits ADD COLUMN IF NOT EXISTS luxury_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_pie_permits_org_jur ON public.pie_permits (organization_id, jurisdiction_id);
CREATE INDEX IF NOT EXISTS idx_pie_permits_norm_addr ON public.pie_permits (normalized_address);
CREATE INDEX IF NOT EXISTS idx_pie_permits_issued_date ON public.pie_permits (issued_date DESC);
CREATE INDEX IF NOT EXISTS idx_pie_permits_updated_at ON public.pie_permits (updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_pie_permits_categories ON public.pie_permits USING GIN (categories);

-- 2. Permit Events (Status Changes, Inspections, Finals, Certificates of Occupancy)
CREATE TABLE IF NOT EXISTS public.pie_permit_events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    organization_id TEXT NOT NULL DEFAULT 'org_azre_00001',
    permit_id UUID REFERENCES public.pie_permits(id) ON DELETE CASCADE,
    jurisdiction_id TEXT NOT NULL,
    jurisdiction_name TEXT NOT NULL,
    permit_number TEXT NOT NULL,
    address TEXT NOT NULL,
    event_type TEXT NOT NULL,
    previous_value TEXT,
    new_value TEXT NOT NULL,
    details TEXT,
    occurred_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pie_events_org_time ON public.pie_permit_events (organization_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_pie_events_permit ON public.pie_permit_events (permit_id);

-- 3. Collector Run Audit Logs
CREATE TABLE IF NOT EXISTS public.pie_scrape_runs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    organization_id TEXT NOT NULL DEFAULT 'org_azre_00001',
    jurisdiction_id TEXT NOT NULL,
    jurisdiction_name TEXT NOT NULL,
    source_type TEXT NOT NULL,
    status TEXT NOT NULL,
    records_fetched INTEGER NOT NULL DEFAULT 0,
    records_upserted INTEGER NOT NULL DEFAULT 0,
    events_detected INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    message TEXT,
    started_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    finished_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pie_runs_org_time ON public.pie_scrape_runs (organization_id, finished_at DESC);

-- 4. Per-Jurisdiction Configuration Overrides (e.g., Brookhaven FeatureServer URL)
CREATE TABLE IF NOT EXISTS public.pie_jurisdiction_configs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    organization_id TEXT NOT NULL DEFAULT 'org_azre_00001',
    jurisdiction_id TEXT NOT NULL,
    custom_arcgis_url TEXT,
    enabled BOOLEAN NOT NULL DEFAULT true,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT pie_configs_org_jur_unique UNIQUE (organization_id, jurisdiction_id)
);

-- Enable Row Level Security (Backend uses service role / authenticated caller context)
ALTER TABLE public.pie_permits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pie_permit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pie_scrape_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pie_jurisdiction_configs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'pie_permits' AND policyname = 'Authenticated users manage pie_permits') THEN
    CREATE POLICY "Authenticated users manage pie_permits" ON public.pie_permits FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'pie_permit_events' AND policyname = 'Authenticated users manage pie_permit_events') THEN
    CREATE POLICY "Authenticated users manage pie_permit_events" ON public.pie_permit_events FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'pie_scrape_runs' AND policyname = 'Authenticated users manage pie_scrape_runs') THEN
    CREATE POLICY "Authenticated users manage pie_scrape_runs" ON public.pie_scrape_runs FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'pie_jurisdiction_configs' AND policyname = 'Authenticated users manage pie_jurisdiction_configs') THEN
    CREATE POLICY "Authenticated users manage pie_jurisdiction_configs" ON public.pie_jurisdiction_configs FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
END $$;
