BEGIN READ ONLY;
SELECT version FROM supabase_migrations.schema_migrations ORDER BY version DESC LIMIT 12;
SELECT conrelid::regclass AS source, conname, pg_get_constraintdef(oid) AS definition
 FROM pg_constraint WHERE contype='f' AND confrelid IN ('auth.users'::regclass,'public.profiles'::regclass) ORDER BY 1,2;
SELECT count(*) AS unmatched_profiles FROM public.profiles p LEFT JOIN auth.users u ON u.id=p.id WHERE u.id IS NULL;
SELECT count(*) AS organizations_without_active_developer FROM public.organizations o
 WHERE NOT EXISTS(SELECT FROM public.profiles p JOIN public.user_roles r ON r.user_id=p.id WHERE p.organization_id=o.id AND p.status='active' AND r.role='developer');
SELECT to_regprocedure('public.set_member_status(uuid,public.account_status)') AS original,
 to_regprocedure('private.set_member_status(uuid,public.account_status)') AS must_be_absent,
 to_regclass('private.member_retirements') AS must_be_absent,
 to_regprocedure('public.crm_map_members()') AS directory, to_regprocedure('private.crm_pipeline_remaining(uuid)') AS pipeline;
SELECT count(*) AS storage_owned_objects FROM storage.objects WHERE owner_id IS NOT NULL;
SELECT (SELECT count(*) FROM auth.users) AS logins,(SELECT count(*) FROM public.profiles) AS profiles,
 (SELECT count(*) FROM public.leads) AS leads,(SELECT count(*) FROM public.tasks) AS tasks,
 (SELECT count(*) FROM public.crm_sales_orders) AS orders,(SELECT count(*) FROM public.crm_opportunities) AS projects,
 (SELECT count(*) FROM public.crm_customer_visits) AS visits,(SELECT count(*) FROM public.team_memberships) AS memberships,
 (SELECT count(*) FROM public.crm_reporting_managers) AS reporting,(SELECT count(*) FROM storage.objects) AS objects;
ROLLBACK;
