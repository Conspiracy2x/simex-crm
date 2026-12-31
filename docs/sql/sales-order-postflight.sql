-- Read only. Compare counts/totals with preflight before allowing new sales writes.
BEGIN READ ONLY;
SELECT version,name FROM supabase_migrations.schema_migrations
 WHERE version='20261231120000';
SELECT status,count(*) AS sales,sum(total) AS bdt,
 count(*) FILTER(WHERE nullif(btrim(reference),'') IS NOT NULL) AS existing_references
 FROM public.crm_sales_orders GROUP BY status ORDER BY status;
SELECT (SELECT count(*) FROM public.crm_sales_items) AS items,
 (SELECT count(*) FROM public.crm_deliveries) AS deliveries,
 (SELECT count(*) FROM public.crm_historical_supplies) AS historical_supplies,
 (SELECT count(*) FROM storage.objects WHERE bucket_id='crm-sales-documents') AS existing_documents;
SELECT count(*) FILTER(WHERE sales_order_document IS NOT NULL) AS recorded,
 count(*) FILTER(WHERE sales_order_pending IS NOT NULL) AS pending,
 count(*) FILTER(WHERE sales_order_document IS NOT NULL AND NOT EXISTS(
   SELECT 1 FROM storage.objects b WHERE b.bucket_id='crm-sales-documents'
   AND b.name=sales_order_document->>'path' AND b.metadata->>'size'=sales_order_document->>'size'
   AND b.metadata->>'mimetype'=sales_order_document->>'mime')) AS missing_or_invalid
 FROM public.crm_sales_orders;
SELECT tgname,tgenabled FROM pg_trigger WHERE tgrelid='public.crm_sales_orders'::regclass
 AND tgname='crm_require_sales_order';
SELECT policyname,cmd,roles FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
 AND policyname LIKE 'crm_order_documents_%' ORDER BY policyname;
SELECT has_function_privilege('anon','public.crm_prepare_sales_order(uuid,text,timestamptz,jsonb)','EXECUTE') AS anonymous_prepare,
 has_function_privilege('anon','public.crm_finish_sales_order(uuid,text)','EXECUTE') AS anonymous_finish,
 has_function_privilege('authenticated','public.crm_prepare_sales_order(uuid,text,timestamptz,jsonb)','EXECUTE') AS authorized_prepare,
 has_table_privilege('authenticated','public.crm_sales_orders','UPDATE') AS direct_sale_write;
COMMIT;
