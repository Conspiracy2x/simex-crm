-- Read-only. Run after both release migrations, before deploying the application.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '2s';

SELECT version FROM supabase_migrations.schema_migrations
WHERE version IN ('20261228054438','20261228061014') ORDER BY version;
SELECT c.relname,c.relrowsecurity AS rls_enabled,pg_get_userbyid(c.relowner) AS owner_role
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN (
  'crm_reporting_managers','crm_opportunities','crm_dropdown_options','profiles','user_roles','team_memberships',
  'leads','tasks','employee_locations','crm_latest_locations','crm_customer_visits','crm_sales_orders','crm_sales_items'
) ORDER BY c.relname;

WITH functions(signature) AS (
  VALUES ('public.crm_map_members()'),('public.crm_pipeline(uuid,text,text,integer,integer)'),
    ('public.crm_set_reporting_manager(uuid,uuid)'),('public.crm_schedule_customer_visit(uuid,jsonb)'),
    ('public.crm_save_visit(uuid,uuid,uuid,jsonb)'),('public.crm_visit_choices(uuid)'),
    ('public.crm_save_dropdown_option(uuid,text,text,integer,boolean)'),
    ('public.crm_sale_product_suggestions(text,uuid)'),('public.crm_collaboration_candidates(uuid)'),
    ('private.crm_save_visit(uuid,uuid,uuid,jsonb)'),('private.crm_save_customer_location(uuid,uuid,jsonb)')
)
SELECT signature,p.oid IS NOT NULL AS installed,p.prosecdef AS security_definer,
  has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
  has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute,p.proconfig AS local_settings
FROM functions LEFT JOIN pg_proc p ON p.oid=to_regprocedure(signature) ORDER BY signature;

SELECT c.relname,has_table_privilege('authenticated',c.oid,'SELECT') AS authenticated_read,
  has_table_privilege('authenticated',c.oid,'INSERT') OR has_table_privilege('authenticated',c.oid,'UPDATE')
    OR has_table_privilege('authenticated',c.oid,'DELETE') AS direct_authenticated_write
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN ('crm_reporting_managers','crm_opportunities','crm_dropdown_options')
ORDER BY c.relname;

SELECT 'reporting_assignment_cross_org' AS check_name,count(*) AS violations
FROM public.crm_reporting_managers r
JOIN public.profiles e ON e.id=r.employee_id LEFT JOIN public.profiles m ON m.id=r.manager_id
WHERE e.organization_id<>r.organization_id OR (m.id IS NOT NULL AND m.organization_id<>r.organization_id)
UNION ALL
SELECT 'visit_task_mismatch',count(*) FROM public.crm_customer_visits v JOIN public.tasks t ON t.id=v.task_id
WHERE t.organization_id<>v.organization_id OR t.lead_id IS DISTINCT FROM v.lead_id
UNION ALL
SELECT 'linked_sale_customer_mismatch',count(*) FROM public.crm_sales_orders s
JOIN public.crm_opportunities o ON o.id=s.opportunity_id WHERE s.organization_id<>o.organization_id OR s.lead_id<>o.lead_id;
SELECT kind,count(*) FILTER (WHERE active) AS active_options,count(*) FILTER (WHERE NOT active) AS archived_options
FROM public.crm_dropdown_options GROUP BY kind ORDER BY kind;
ROLLBACK;

-- Run the preflight script again and compare counts taken in the same quiet window.
-- Expected differences are new schema and seeded workflow options. Investigate other differences.
