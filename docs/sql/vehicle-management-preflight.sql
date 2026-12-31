-- READ ONLY. Run on the existing production project, never a new hosted project.
BEGIN READ ONLY;
SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;
SELECT to_regclass('public.crm_vehicles') AS vehicles,
       to_regclass('public.crm_vehicle_bookings') AS bookings,
       to_regprocedure('private.crm_task_assignee_access(uuid)') AS scoped_assignment_helper,
       to_regprocedure('public.crm_schedule_customer_visit(uuid,jsonb)') AS visit_scheduler,
       to_regclass('public.crm_dropdown_options') AS workflow_options;
SELECT 'organizations' AS relation,count(*) FROM public.organizations
UNION ALL SELECT 'profiles',count(*) FROM public.profiles
UNION ALL SELECT 'leads',count(*) FROM public.leads
UNION ALL SELECT 'tasks',count(*) FROM public.tasks
UNION ALL SELECT 'customer locations',count(*) FROM public.crm_customer_locations
UNION ALL SELECT 'customer visits',count(*) FROM public.crm_customer_visits;
SELECT conname,pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.crm_dropdown_options'::regclass AND contype='c';
COMMIT;
