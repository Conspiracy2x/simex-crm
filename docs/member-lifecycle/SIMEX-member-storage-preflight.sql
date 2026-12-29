BEGIN READ ONLY;
SELECT version FROM supabase_migrations.schema_migrations WHERE version IN ('20261229130000','20261229133000');
SELECT to_regclass('private.member_retirements') AS existing_retirement_table,
       to_regclass('private.member_storage_copies') AS preservation_table;
SELECT bucket_id, count(*) AS user_owned_objects
FROM storage.objects WHERE owner_id IS NOT NULL GROUP BY bucket_id ORDER BY bucket_id;
SELECT count(*) AS referenced_owned_customer_files FROM storage.objects b
JOIN public.lead_assets a ON b.bucket_id='lead-assets' AND b.name=a.storage_path
WHERE b.owner_id IS NOT NULL AND a.ready;
SELECT count(*) AS active_retirements FROM private.member_retirements WHERE completed_at IS NULL;
ROLLBACK;
