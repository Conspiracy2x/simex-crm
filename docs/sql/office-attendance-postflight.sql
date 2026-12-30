-- READ ONLY: compare aggregate counts with preflight; no secret or personal data.
BEGIN READ ONLY;
SELECT version FROM supabase_migrations.schema_migrations WHERE version='20261230162000';
SELECT count(*) AS total_sessions,
 count(*) FILTER (WHERE checked_out_at IS NULL) AS open_sessions,
 count(*) FILTER (WHERE checked_out_at IS NOT NULL) AS closed_sessions,
 count(*) FILTER (WHERE attendance_date IS NULL) AS missing_dates,
 count(*) FILTER (WHERE office_managed) AS new_managed_sessions FROM public.attendance_sessions;
SELECT count(*) AS profiles FROM public.profiles;
SELECT count(*) AS territories FROM public.territories;
SELECT count(*) AS tracking_settings FROM public.crm_tracking_settings;
SELECT count(*) AS duplicate_managed_days FROM (
 SELECT organization_id,user_id,attendance_date FROM public.attendance_sessions WHERE office_managed
 GROUP BY 1,2,3 HAVING count(*)>1
) d;
SELECT n.nspname,c.relname,c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE c.relname IN ('attendance_sessions','crm_office_attendance_settings','crm_office_presence','crm_attendance_requests');
SELECT n.nspname,p.proname,p.prosecdef,p.proconfig,
 has_function_privilege('anon',p.oid,'EXECUTE') AS anon_exec,
 has_function_privilege('authenticated',p.oid,'EXECUTE') AS browser_exec
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE p.proname LIKE 'crm_office_%' OR p.proname IN ('crm_manual_attendance','crm_correct_attendance','crm_attendance_overview','crm_attendance_corrections','crm_record_regular_location','crm_record_location','crm_set_preferred_display_name');
ROLLBACK;
