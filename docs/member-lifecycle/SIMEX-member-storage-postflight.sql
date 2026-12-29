BEGIN READ ONLY;
SELECT to_regclass('private.member_storage_copies') AS preservation_table;
SELECT proname,has_function_privilege('authenticated',oid,'EXECUTE') AS authenticated_execute,
 has_function_privilege('anon',oid,'EXECUTE') AS anonymous_execute,
 has_function_privilege('service_role',oid,'EXECUTE') AS service_execute
FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='crm_member_storage_step';
SELECT bucket,state,count(*) FROM private.member_storage_copies GROUP BY bucket,state;
SELECT count(*) AS missing_ready_lead_objects FROM public.lead_assets a WHERE a.ready AND NOT EXISTS(
 SELECT FROM storage.objects b WHERE b.bucket_id='lead-assets' AND b.name=a.storage_path);
ROLLBACK;
