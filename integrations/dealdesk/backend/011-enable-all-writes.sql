-- Enable operational_writes by default for Hosted MCP (/api/mcp) OAuth grants
-- and backfill existing active org_azre_00001 grants.
-- Non-destructive and repeatable: does not add or remove any properties or deals.
BEGIN;

ALTER TABLE public."PluginOAuthGrants"
  ALTER COLUMN operational_writes SET DEFAULT true;

UPDATE public."PluginOAuthGrants"
SET operational_writes = true
WHERE organization_id = 'org_azre_00001'
  AND resource = 'https://dealdesk.asharizakargroup.com/api/mcp'
  AND enabled = true;

NOTIFY pgrst, 'reload schema';
COMMIT;
