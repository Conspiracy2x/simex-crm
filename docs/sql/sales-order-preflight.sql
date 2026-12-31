-- Read only. Run against the confirmed production project, during a quiet window.
BEGIN READ ONLY;
SELECT version,name FROM supabase_migrations.schema_migrations
 WHERE version >= '20261222101350' ORDER BY version;
SELECT status,count(*) AS sales,sum(total) AS bdt,
 count(*) FILTER(WHERE nullif(btrim(reference),'') IS NOT NULL) AS existing_references
 FROM public.crm_sales_orders GROUP BY status ORDER BY status;
SELECT (SELECT count(*) FROM public.crm_sales_items) AS items,
 (SELECT count(*) FROM public.crm_deliveries) AS deliveries,
 (SELECT count(*) FROM public.crm_historical_supplies) AS historical_supplies,
 (SELECT count(*) FROM storage.objects WHERE bucket_id='crm-sales-documents') AS existing_documents;
SELECT id,public,file_size_limit,allowed_mime_types FROM storage.buckets WHERE id='crm-sales-documents';
SELECT has_table_privilege('authenticated','public.crm_sales_orders','UPDATE') AS direct_sale_write,
 has_function_privilege('authenticated','public.crm_save_sale(uuid,jsonb,jsonb)','EXECUTE') AS legacy_sale_write;
COMMIT;
