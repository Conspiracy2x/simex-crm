-- READ ONLY. Compare counts against preflight; no production test records are created.
BEGIN READ ONLY;
SELECT version FROM supabase_migrations.schema_migrations WHERE version='20261231140000';
SELECT c.relname,c.relrowsecurity,has_table_privilege('authenticated',c.oid,'SELECT') AS browser_read,has_table_privilege('authenticated',c.oid,'INSERT') AS browser_insert,has_table_privilege('anon',c.oid,'SELECT') AS anonymous_read
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND (c.relname LIKE 'crm_vehicle_%' OR c.relname='crm_vehicles') AND c.relkind='r' ORDER BY c.relname;
SELECT n.nspname,p.proname,p.prosecdef,p.proconfig,has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,has_function_privilege('authenticated',p.oid,'EXECUTE') AS browser_execute
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE (n.nspname='private' AND p.proname LIKE 'fleet_%') OR (n.nspname='public' AND (p.proname LIKE 'crm_vehicle_%' OR p.proname='crm_schedule_visit_with_vehicle')) ORDER BY 1,2;
SELECT 'organizations' AS relation,count(*) FROM public.organizations
UNION ALL SELECT 'profiles',count(*) FROM public.profiles
UNION ALL SELECT 'leads',count(*) FROM public.leads
UNION ALL SELECT 'tasks',count(*) FROM public.tasks
UNION ALL SELECT 'customer locations',count(*) FROM public.crm_customer_locations
UNION ALL SELECT 'customer visits',count(*) FROM public.crm_customer_visits
UNION ALL SELECT 'vehicles',count(*) FROM public.crm_vehicles
UNION ALL SELECT 'bookings',count(*) FROM public.crm_vehicle_bookings;
COMMIT;
