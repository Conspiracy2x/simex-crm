-- Keep original sales numbers, data, approvals, references and documents. New metadata
-- points to the existing private sales document bucket; no historical backfill.
ALTER TABLE public.crm_sales_orders
 ADD COLUMN sales_order_document jsonb,
 ADD COLUMN sales_order_pending jsonb;

-- A document may be added to a missing legacy order by its scoped approver without
-- changing its approval or financial history. Once recorded, confirmed/submitted
-- documents must follow the existing return-for-correction workflow.
CREATE FUNCTION private.crm_order_document_editable(_sale public.crm_sales_orders)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(_sale.organization_id=private.current_org() AND private.crm_sales_read(_sale.id)
 AND (
  (_sale.status IN ('draft','returned') AND private.can_contribute_lead(_sale.lead_id)
   AND (_sale.created_by=auth.uid() OR private.crm_sales_approver(_sale.employee_id,_sale.team_id))
   AND NOT EXISTS(SELECT 1 FROM public.crm_deliveries WHERE order_id=_sale.id))
  OR (_sale.status IN ('submitted','confirmed') AND _sale.sales_order_document IS NULL
      AND private.crm_sales_approver(_sale.employee_id,_sale.team_id))
 ),false)
$$;

-- Reserve a single immutable upload path on an existing sale. A failed or interrupted
-- upload is recoverable against the draft (or historical record), not an orphan.
CREATE FUNCTION public.crm_prepare_sales_order(_sale uuid,_reference text,_expected timestamptz,_file jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); s public.crm_sales_orders; pending jsonb;
 filename text; mime text; bytes bigint; ext text; path text; number text:=nullif(btrim(_reference),'');
BEGIN
 SELECT * INTO s FROM public.crm_sales_orders WHERE id=_sale AND organization_id=org FOR UPDATE;
 IF NOT FOUND OR NOT private.crm_order_document_editable(s) THEN RAISE EXCEPTION 'Sales order cannot be edited' USING ERRCODE='42501'; END IF;
 IF s.updated_at IS DISTINCT FROM _expected THEN RAISE EXCEPTION 'Sale changed. Reload before saving.' USING ERRCODE='40001'; END IF;
 IF length(number)>200 THEN RAISE EXCEPTION 'Sales order number must be 200 characters or fewer'; END IF;
 IF s.sales_order_pending IS NOT NULL THEN RAISE EXCEPTION 'Finish or discard the pending sales order upload first'; END IF;
 IF _file IS NULL THEN
   IF s.status NOT IN ('draft','returned') THEN RAISE EXCEPTION 'Attach the missing sales order document'; END IF;
   UPDATE public.crm_sales_orders SET reference=number,updated_at=clock_timestamp() WHERE id=_sale;
   IF s.reference IS DISTINCT FROM number THEN
     PERFORM private.write_audit(org,'sales.order_reference_changed','sales_order',_sale,jsonb_build_object('reference',s.reference),jsonb_build_object('reference',number));
   END IF;
   RETURN NULL;
 END IF;
 filename:=nullif(btrim(_file->>'name'),''); mime:=_file->>'mime'; bytes:=(_file->>'size')::bigint;
 ext:=lower(substring(filename FROM '\.([^.]*)$'));
 IF number IS NULL THEN RAISE EXCEPTION 'Enter a sales order number'; END IF;
 IF filename IS NULL OR length(filename)>255 OR filename ~ '[[:cntrl:]/\\]' OR bytes IS NULL OR bytes NOT BETWEEN 1 AND 20971520 OR
   NOT coalesce((mime='application/pdf' AND ext='pdf') OR (mime='image/jpeg' AND ext IN ('jpg','jpeg')) OR (mime='image/png' AND ext='png'),false)
 THEN RAISE EXCEPTION 'Choose a PDF, JPG, JPEG or PNG document up to 20 MB'; END IF;
 path:=org::text||'/'||_sale::text||'/sales-order/'||gen_random_uuid()::text||'.'||ext;
 pending:=jsonb_build_object('path',path,'name',filename,'mime',mime,'size',bytes,'reference',number,'uploaded_by',auth.uid());
 UPDATE public.crm_sales_orders SET sales_order_pending=pending,updated_at=clock_timestamp() WHERE id=_sale;
 RETURN pending;
END $$;

-- Read existing and archived versions through existing sale scope. Upload/delete
-- are restricted to the exact reserved path and active edit scope. Lock the sale
-- on mutating checks so finalize/discard cannot race the object metadata write.
CREATE FUNCTION private.crm_order_document_access(_path text,_mode text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.crm_sales_orders; target text:=split_part(_path,'/',2);
BEGIN
 IF split_part(_path,'/',1) IS DISTINCT FROM private.current_org()::text
   OR target !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   OR split_part(_path,'/',3)<>'sales-order' OR split_part(_path,'/',4) !~ '^[0-9a-f-]{36}\.(pdf|jpg|jpeg|png)$'
   OR split_part(_path,'/',5)<>'' THEN RETURN false; END IF;
 IF _mode='read' THEN RETURN private.crm_sales_read(target::uuid); END IF;
 SELECT * INTO s FROM public.crm_sales_orders WHERE id=target::uuid AND organization_id=private.current_org() FOR UPDATE;
 IF NOT FOUND OR NOT private.crm_order_document_editable(s) OR s.sales_order_pending->>'path' IS DISTINCT FROM _path THEN RETURN false; END IF;
 RETURN _mode='delete' OR (_mode='insert' AND s.sales_order_pending->>'uploaded_by'=auth.uid()::text);
END $$;
CREATE POLICY crm_order_documents_read ON storage.objects FOR SELECT TO authenticated
 USING (bucket_id='crm-sales-documents' AND private.crm_order_document_access(name,'read'));
CREATE POLICY crm_order_documents_upload ON storage.objects FOR INSERT TO authenticated
 WITH CHECK (bucket_id='crm-sales-documents' AND private.crm_order_document_access(name,'insert'));
CREATE POLICY crm_order_documents_discard ON storage.objects FOR DELETE TO authenticated
 USING (bucket_id='crm-sales-documents' AND private.crm_order_document_access(name,'delete'));

CREATE FUNCTION private.crm_order_object_valid(_doc jsonb)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='crm-sales-documents'
    AND o.name=_doc->>'path' AND o.metadata->>'mimetype'=_doc->>'mime'
    AND o.metadata->>'size'=_doc->>'size'
    AND _doc->>'mime' IN ('application/pdf','image/jpeg','image/png'))
$$;

CREATE FUNCTION public.crm_finish_sales_order(_sale uuid,_path text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); s public.crm_sales_orders; doc jsonb; uploaded_at timestamptz;
BEGIN
 SELECT * INTO s FROM public.crm_sales_orders WHERE id=_sale AND organization_id=org FOR UPDATE;
 IF NOT FOUND OR NOT private.crm_sales_read(_sale) THEN RAISE EXCEPTION 'Sale unavailable' USING ERRCODE='42501'; END IF;
 -- Idempotent network retry after commit.
 IF s.sales_order_document->>'path'=_path THEN RETURN s.sales_order_document; END IF;
 IF NOT private.crm_order_document_editable(s) OR s.sales_order_pending->>'path' IS DISTINCT FROM _path THEN
   RAISE EXCEPTION 'Sales order upload unavailable' USING ERRCODE='42501'; END IF;
 IF NOT private.crm_order_object_valid(s.sales_order_pending) THEN RAISE EXCEPTION 'Sales order document not uploaded or file metadata does not match'; END IF;
 SELECT o.created_at INTO uploaded_at FROM storage.objects o WHERE o.bucket_id='crm-sales-documents' AND o.name=_path;
 doc:=(s.sales_order_pending-'reference')||jsonb_build_object('uploaded_at',uploaded_at);
 UPDATE public.crm_sales_orders SET reference=s.sales_order_pending->>'reference',sales_order_document=doc,
   sales_order_pending=NULL,updated_at=clock_timestamp() WHERE id=_sale;
 PERFORM private.write_audit(org,CASE WHEN s.sales_order_document IS NULL THEN 'sales.order_document_added' ELSE 'sales.order_document_replaced' END,
  'sales_order',_sale,jsonb_build_object('reference',s.reference,'document',s.sales_order_document),
  jsonb_build_object('reference',s.sales_order_pending->>'reference','document',doc));
 RETURN doc;
END $$;

CREATE FUNCTION public.crm_discard_sales_order_upload(_sale uuid,_path text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); s public.crm_sales_orders;
BEGIN
 SELECT * INTO s FROM public.crm_sales_orders WHERE id=_sale AND organization_id=org FOR UPDATE;
 IF NOT FOUND OR NOT private.crm_order_document_editable(s) OR s.sales_order_pending->>'path' IS DISTINCT FROM _path THEN
   RAISE EXCEPTION 'Sales order upload unavailable' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='crm-sales-documents' AND name=_path) THEN
   RAISE EXCEPTION 'Remove the pending object through Storage first'; END IF;
 UPDATE public.crm_sales_orders SET sales_order_pending=NULL,updated_at=clock_timestamp() WHERE id=_sale;
END $$;

-- Covers all write paths, including direct calls to older public sale RPCs. No
-- validation is applied to already-confirmed unchanged historical records.
CREATE FUNCTION private.crm_require_sales_order() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF NEW.status=OLD.status THEN RETURN NEW; END IF;
   IF NEW.sales_order_pending IS NOT NULL THEN RAISE EXCEPTION 'Finish or discard the pending sales order upload first'; END IF;
 END IF;
 IF NEW.status IN ('submitted','confirmed') THEN
   IF nullif(btrim(NEW.reference),'') IS NULL OR NEW.sales_order_pending IS NOT NULL
      OR NOT private.crm_order_object_valid(NEW.sales_order_document) THEN
     RAISE EXCEPTION 'A sales order number and uploaded sales order document are required before submission or approval';
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER crm_require_sales_order BEFORE INSERT OR UPDATE OF status ON public.crm_sales_orders
 FOR EACH ROW EXECUTE FUNCTION private.crm_require_sales_order();

REVOKE ALL ON FUNCTION private.crm_order_document_editable(public.crm_sales_orders),
 private.crm_order_document_access(text,text), private.crm_order_object_valid(jsonb),
 private.crm_require_sales_order(),public.crm_prepare_sales_order(uuid,text,timestamptz,jsonb),
 public.crm_finish_sales_order(uuid,text),public.crm_discard_sales_order_upload(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.crm_order_document_access(text,text),
 public.crm_prepare_sales_order(uuid,text,timestamptz,jsonb),public.crm_finish_sales_order(uuid,text),
 public.crm_discard_sales_order_upload(uuid,text) TO authenticated;

CREATE OR REPLACE VIEW public.crm_sale_records WITH (security_invoker=true) AS
 SELECT o.id,'sale'::text AS source,o.organization_id,o.lead_id,o.ordered_on AS sales_date,
  o.created_by AS recorded_by,o.employee_id,o.team_id,o.status,o.total,(o.historical OR o.import_key IS NOT NULL) AS historical,o.remarks,o.decision_reason,
  o.updated_at,o.created_at,o.approved_by,o.approved_at,
  EXISTS(SELECT 1 FROM public.crm_deliveries d WHERE d.order_id=o.id) AS has_delivery_history, o.reference AS sales_order_number, o.sales_order_document, o.sales_order_pending
 FROM public.crm_sales_orders o
 UNION ALL
 SELECT s.id,'historical',s.organization_id,s.lead_id,s.supplied_on,s.recorded_by,s.recorded_by,s.team_id,s.status,
  NULL::numeric,true,s.remarks,s.decision_reason,s.updated_at,s.created_at,s.approved_by,s.approved_at,false,NULL::text,NULL::jsonb,NULL::jsonb
 FROM public.crm_historical_supplies s;

CREATE OR REPLACE FUNCTION public.crm_sales_feed(_filters jsonb DEFAULT '{}',_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 WITH matches AS MATERIALIZED (
   SELECT r.*,coalesce(nullif(l.company_name,''),l.name) AS customer,logo.storage_path AS logo,
     p.full_name AS employee,private.crm_sales_approver(r.employee_id,r.team_id) AS can_approve,
     private.can_contribute_lead(r.lead_id) AS can_contribute
   FROM public.crm_sale_records r
   LEFT JOIN public.leads l ON l.id=r.lead_id
   LEFT JOIN public.profiles p ON p.id=r.recorded_by
   LEFT JOIN public.crm_customer_logos logo ON logo.lead_id=r.lead_id
   WHERE (nullif(_filters->>'customer','') IS NULL OR r.lead_id=(_filters->>'customer')::uuid)
     AND (nullif(_filters->>'from','') IS NULL OR r.sales_date>=(_filters->>'from')::date)
     AND (nullif(_filters->>'to','') IS NULL OR r.sales_date<=(_filters->>'to')::date)
     AND (nullif(_filters->>'status','') IS NULL OR r.status=_filters->>'status')
     AND (nullif(_filters->>'id','') IS NULL OR r.id=(_filters->>'id')::uuid)
     AND (nullif(_filters->>'employee','') IS NULL OR r.recorded_by=(_filters->>'employee')::uuid)
     AND (NOT coalesce((_filters->>'review')::boolean,false) OR
       (r.status='submitted' AND private.crm_sales_approver(r.employee_id,r.team_id)))
     AND (nullif(_filters->>'category','') IS NULL OR EXISTS(
       SELECT 1 FROM public.crm_sale_record_items i WHERE i.record_id=r.id AND i.source=r.source
       AND (i.category_id::text=_filters->>'category' OR (i.category_id IS NULL AND 'legacy:'||i.category_name=_filters->>'category'))))
     AND (nullif(btrim(_filters->>'search'),'') IS NULL OR
       strpos(lower(concat_ws(' ',l.company_name,l.name,p.full_name,r.remarks,r.sales_order_number)),lower(left(btrim(_filters->>'search'),100)))>0 OR EXISTS(
       SELECT 1 FROM public.crm_sale_record_items i WHERE i.record_id=r.id AND i.source=r.source
         AND strpos(lower(concat_ws(' ',i.product_name,i.category_name,i.description)),lower(left(btrim(_filters->>'search'),100)))>0))
 ), page AS (
   SELECT * FROM matches ORDER BY sales_date DESC,id,source LIMIT 25 OFFSET greatest(coalesce(_offset,0),0)
 )
 SELECT jsonb_build_object('count',(SELECT count(*) FROM matches),'rows',
   coalesce((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object('total',p.total::text,'items',
    (SELECT coalesce(jsonb_agg(to_jsonb(i)||jsonb_build_object('value',i.value::text,'quantity',i.quantity::text) ORDER BY i.id),'[]')
     FROM public.crm_sale_record_items i WHERE i.record_id=p.id AND i.source=p.source))
     ORDER BY p.sales_date DESC,p.id,p.source) FROM page p),'[]'))
$$;
