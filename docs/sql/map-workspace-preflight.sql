-- Read-only. Run as the production migration operator, using only the established CRM project.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '2s';

SELECT current_database() AS database_name, current_setting('server_version_num') AS server_version,
  current_setting('transaction_read_only') = 'on' AS read_only;
SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;

WITH targets(name) AS (
  VALUES ('organizations'),('profiles'),('user_roles'),('leads'),('lead_collaborators'),
    ('tasks'),('employee_locations'),('crm_latest_locations'),('crm_customer_locations'),
    ('crm_customer_visits'),('crm_sales_orders'),('crm_sales_items'),('crm_historical_supplies'),
    ('crm_reporting_managers'),('crm_opportunities'),('crm_dropdown_options'),
    ('comm_conversations'),('comm_messages'),('comm_attachments')
)
SELECT name,to_regclass(format('public.%I',name)) IS NOT NULL AS installed,
  CASE WHEN to_regclass(format('public.%I',name)) IS NOT NULL THEN
    ((xpath('/row/total/text()',query_to_xml(format('SELECT count(*) AS total FROM public.%I',name),false,true,'')))[1])::text::bigint
  END AS exact_count
FROM targets ORDER BY name;

SELECT count(*) FILTER (WHERE l.owner_id IS NOT NULL AND p.id IS NULL) AS missing_owners,
  count(*) FILTER (WHERE p.id IS NOT NULL AND p.organization_id<>l.organization_id) AS cross_organization_owners
FROM public.leads l LEFT JOIN public.profiles p ON p.id=l.owner_id;

SELECT n.nspname AS schema_name,p.proname,pg_get_function_identity_arguments(p.oid) AS arguments,
  p.prosecdef AS security_definer, pg_get_userbyid(p.proowner) AS owner_role, p.proconfig AS local_settings
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname IN ('public','private') AND p.proname IN (
  'lead_access','manages_user','crm_location_ring','crm_save_visit','crm_save_customer_location',
  'crm_sales_read','crm_sales_approver','crm_recent_confirmed_sales','crm_daily_task_progress',
  'crm_pipeline','crm_map_members','crm_save_dropdown_option','crm_sale_product_suggestions'
) ORDER BY 1,2,3;
SELECT schemaname,tablename,policyname,roles,cmd FROM pg_policies
WHERE (schemaname='public' AND tablename IN (
  'profiles','user_roles','team_memberships','leads','lead_transfer_requests','tasks',
  'employee_locations','crm_latest_locations','crm_customer_visits','crm_sales_orders','crm_sales_items',
  'crm_reporting_managers','crm_opportunities','crm_dropdown_options'
)) OR (schemaname='realtime' AND tablename='messages') ORDER BY 1,2,3;
ROLLBACK;
