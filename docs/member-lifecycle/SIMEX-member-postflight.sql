BEGIN READ ONLY;
SELECT version FROM supabase_migrations.schema_migrations WHERE version='20261229130000';
SELECT conname,convalidated,pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='profiles_login_fk';
SELECT count(*) AS unexpected_identity_changes FROM public.profiles WHERE retired_at IS NOT NULL OR login_id IS DISTINCT FROM id;
SELECT relrowsecurity,has_table_privilege('authenticated',oid,'SELECT') AS browser_read FROM pg_class WHERE oid='private.member_retirements'::regclass;
SELECT proname,prosecdef,proconfig,has_function_privilege('anon',oid,'EXECUTE') AS anon_exec,
 has_function_privilege('authenticated',oid,'EXECUTE') AS browser_exec,has_function_privilege('service_role',oid,'EXECUTE') AS server_exec
 FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN('crm_member_retire','crm_member_preview','crm_member_status','set_member_status');
SELECT tgname,tgenabled FROM pg_trigger WHERE tgname IN('member_identity_guard','member_role_guard','zz_active_task','zz_active_lead','zz_active_location','zz_active_latest','crm_confirmed_email_sync');
SELECT (SELECT count(*) FROM auth.users) AS logins,(SELECT count(*) FROM public.profiles) AS profiles,
 (SELECT count(*) FROM public.leads) AS leads,(SELECT count(*) FROM public.tasks) AS tasks,
 (SELECT count(*) FROM public.crm_sales_orders) AS orders,(SELECT count(*) FROM public.crm_opportunities) AS projects,
 (SELECT count(*) FROM public.crm_customer_visits) AS visits,(SELECT count(*) FROM public.team_memberships) AS memberships,
 (SELECT count(*) FROM public.crm_reporting_managers) AS reporting,(SELECT count(*) FROM storage.objects) AS objects;
ROLLBACK;
