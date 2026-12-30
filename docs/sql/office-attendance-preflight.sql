-- READ ONLY: run on existing production database before approval/application.
BEGIN READ ONLY;
SELECT version FROM supabase_migrations.schema_migrations ORDER BY version DESC LIMIT 20;
SELECT count(*) AS total_sessions,
 count(*) FILTER (WHERE checked_out_at IS NULL) AS open_sessions,
 count(*) FILTER (WHERE checked_out_at IS NOT NULL) AS closed_sessions FROM public.attendance_sessions;
SELECT count(*) AS profiles FROM public.profiles;
SELECT count(*) AS territories FROM public.territories;
SELECT count(*) AS tracking_settings FROM public.crm_tracking_settings;
SELECT to_regclass('public.one_active_attendance') AS legacy_unique_index,
 to_regclass('public.crm_office_attendance_settings') AS already_installed,
 to_regprocedure('public.crm_record_location(double precision,double precision,double precision,timestamptz)') AS existing_location_rpc,
 to_regprocedure('public.record_attendance(text,double precision,double precision)') AS legacy_attendance_rpc;
SELECT schemaname,tablename,policyname,roles,cmd FROM pg_policies
WHERE tablename IN ('attendance_sessions','territories','profiles','crm_tracking_settings');
SELECT extname,extversion FROM pg_extension WHERE extname='postgis';
ROLLBACK;
