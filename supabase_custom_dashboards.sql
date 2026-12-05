-- Supabase table schema for saved Free-Form Custom Dashboards
CREATE TABLE IF NOT EXISTS public."CustomDashboards" (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name TEXT NOT NULL,
    user_id UUID,
    user_name TEXT,
    organization_id TEXT DEFAULT 'org_azre_00001',
    widgets JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_default BOOLEAN DEFAULT false,
    "createdAt" TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    "updatedAt" TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

ALTER TABLE public."CustomDashboards" DISABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
