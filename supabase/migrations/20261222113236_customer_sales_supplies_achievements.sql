-- Catalog options and immutable category identity for newly recorded order lines.
ALTER TABLE public.crm_product_categories
 ADD COLUMN description text CHECK(length(description)<=2000),
 ADD COLUMN units text[] NOT NULL DEFAULT '{}' CHECK(cardinality(units)<=30),
 ADD COLUMN icon text CHECK(icon IN ('pipe','construction','blocks','layers','factory','cog','briefcase')),
 ADD COLUMN display_order integer NOT NULL DEFAULT 0,
 ADD COLUMN active boolean NOT NULL DEFAULT true;
ALTER TABLE public.crm_sales_items ADD COLUMN category_id uuid REFERENCES public.crm_product_categories(id);
UPDATE public.crm_sales_items i SET category_id=p.category_id FROM public.crm_products p WHERE p.id=i.product_id;

CREATE FUNCTION public.crm_configure_category(_id uuid,_data jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); target uuid; keys text[]; selected_units text[];
BEGIN
 IF private.my_role()::text NOT IN ('developer','manager') OR private.my_role() IS NULL THEN
   RAISE EXCEPTION 'Catalog management access required' USING ERRCODE='42501';
 END IF;
 keys:=ARRAY(SELECT DISTINCT btrim(v) FROM jsonb_array_elements_text(coalesce(_data->'keys','[]')) x(v) WHERE btrim(v)<>'');
 selected_units:=ARRAY(SELECT DISTINCT btrim(v) FROM jsonb_array_elements_text(coalesce(_data->'units','[]')) x(v) WHERE btrim(v)<>'');
 IF cardinality(keys)>30 OR EXISTS(SELECT 1 FROM unnest(keys||selected_units) v WHERE length(v)>80) THEN
   RAISE EXCEPTION 'Category specifications or units exceed the allowed length';
 END IF;
 IF _id IS NULL THEN
  INSERT INTO public.crm_product_categories(organization_id,name,description,specification_keys,units,icon,display_order,active)
  VALUES(org,btrim(_data->>'name'),nullif(btrim(_data->>'description'),''),keys,selected_units,
    nullif(_data->>'icon',''),coalesce((_data->>'display_order')::integer,0),coalesce((_data->>'active')::boolean,true))
  RETURNING id INTO target;
 ELSE
  UPDATE public.crm_product_categories c SET name=btrim(_data->>'name'),description=nullif(btrim(_data->>'description'),''),
    specification_keys=keys,units=selected_units,icon=nullif(_data->>'icon',''),
    display_order=coalesce((_data->>'display_order')::integer,0),active=coalesce((_data->>'active')::boolean,true)
  WHERE c.id=_id AND c.organization_id=org RETURNING c.id INTO target;
 END IF;
 IF target IS NULL THEN RAISE EXCEPTION 'Category unavailable' USING ERRCODE='42501'; END IF;
 PERFORM private.write_audit(org,'sales.category_configured','product_category',target,NULL,_data);
 RETURN target;
END $$;

CREATE FUNCTION private.crm_catalog_selection() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE category public.crm_product_categories;
BEGIN
 IF TG_TABLE_NAME='crm_products' THEN
  SELECT * INTO category FROM public.crm_product_categories WHERE id=NEW.category_id FOR SHARE;
  IF NEW.active AND (NOT category.active OR (cardinality(category.units)>0 AND NOT NEW.units <@ category.units)) THEN
   RAISE EXCEPTION 'Choose an active category and its supported measurement units';
  END IF;
 ELSE
  SELECT c.* INTO category FROM public.crm_products p JOIN public.crm_product_categories c ON c.id=p.category_id
   WHERE p.id=NEW.product_id FOR SHARE OF c;
  IF NOT category.active OR (cardinality(category.units)>0 AND NOT NEW.unit=ANY(category.units)) THEN
   RAISE EXCEPTION 'Category or measurement unit unavailable';
  END IF;
  NEW.category_id:=category.id;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER crm_product_catalog_selection BEFORE INSERT OR UPDATE ON public.crm_products
 FOR EACH ROW EXECUTE FUNCTION private.crm_catalog_selection();
CREATE TRIGGER crm_sales_catalog_snapshot BEFORE INSERT ON public.crm_sales_items
 FOR EACH ROW EXECUTE FUNCTION private.crm_catalog_selection();

-- Historical stock supplied to customers is independent of sales and fulfillment.
CREATE TABLE public.crm_historical_supplies (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations,
 lead_id uuid NOT NULL REFERENCES public.leads, project_id uuid REFERENCES public.leads,
 recorded_by uuid NOT NULL REFERENCES public.profiles, team_id uuid REFERENCES public.teams,
 supplied_on date NOT NULL CHECK(isfinite(supplied_on)), reference text, remarks text,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','submitted','returned','confirmed','cancelled')),
 decision_reason text, request_id uuid NOT NULL, import_key text, fingerprint text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(organization_id,recorded_by,request_id), UNIQUE(organization_id,import_key)
);
CREATE INDEX crm_historical_supply_customer ON public.crm_historical_supplies(organization_id,lead_id,supplied_on DESC,id);
CREATE UNIQUE INDEX crm_historical_supply_reference ON public.crm_historical_supplies(organization_id,lead_id,lower(reference))
 WHERE reference IS NOT NULL AND status<>'cancelled';
CREATE UNIQUE INDEX crm_historical_supply_fingerprint ON public.crm_historical_supplies(organization_id,lead_id,supplied_on,fingerprint)
 WHERE reference IS NULL AND status<>'cancelled';
CREATE TABLE public.crm_historical_supply_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), supply_id uuid NOT NULL REFERENCES public.crm_historical_supplies(id) ON DELETE CASCADE,
 category_id uuid NOT NULL REFERENCES public.crm_product_categories, product_id uuid NOT NULL REFERENCES public.crm_products,
 category_name text NOT NULL, product_name text NOT NULL, product_code text NOT NULL,
 specifications jsonb NOT NULL CHECK(jsonb_typeof(specifications)='object'), unit text NOT NULL,
 quantity numeric(20,6) NOT NULL CHECK(quantity>0 AND quantity<1e12)
);
CREATE INDEX crm_historical_supply_lines ON public.crm_historical_supply_items(supply_id);
ALTER TABLE public.crm_historical_supplies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_historical_supply_items ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.crm_historical_supplies,public.crm_historical_supply_items TO authenticated;
CREATE POLICY crm_historical_supply_read ON public.crm_historical_supplies FOR SELECT TO authenticated
 USING (organization_id=(SELECT private.current_org()) AND private.can_view_lead(lead_id)
  AND (recorded_by=(SELECT auth.uid()) OR private.crm_sales_approver(recorded_by,team_id)));
CREATE POLICY crm_historical_supply_lines_read ON public.crm_historical_supply_items FOR SELECT TO authenticated
 USING (EXISTS(SELECT 1 FROM public.crm_historical_supplies s WHERE s.id=supply_id));

CREATE FUNCTION public.crm_save_historical_supply(_id uuid,_lead uuid,_data jsonb,_items jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); actor uuid:=auth.uid(); customer public.leads;
 previous public.crm_historical_supplies; product public.crm_products; category public.crm_product_categories;
 request uuid:=nullif(_data->>'request_id','')::uuid; target uuid; item jsonb; spec jsonb; normalized jsonb:='[]';
 project uuid:=nullif(_data->>'project_id','')::uuid; supplied date:=(_data->>'supplied_on')::date;
 ref text:=nullif(btrim(_data->>'reference'),''); supply_notes text:=nullif(btrim(_data->>'remarks'),'');
 import_ref text:=nullif(btrim(_data->>'import_key'),''); signature text; amount numeric;
BEGIN
 SELECT * INTO customer FROM public.leads WHERE id=_lead AND organization_id=org AND deleted_at IS NULL;
 IF NOT FOUND OR NOT private.can_contribute_lead(_lead) OR (project IS NOT NULL AND NOT private.can_view_lead(project)) THEN
   RAISE EXCEPTION 'Customer or project access denied' USING ERRCODE='42501';
 END IF;
 IF supplied IS NULL OR NOT isfinite(supplied) OR supplied>(now() AT TIME ZONE 'Asia/Dhaka')::date
    OR length(ref)>200 OR length(supply_notes)>5000 OR length(import_ref)>200 THEN
   RAISE EXCEPTION 'Enter a valid historical supply date and reference';
 END IF;
 IF _id IS NOT NULL THEN
   SELECT * INTO previous FROM public.crm_historical_supplies WHERE id=_id AND lead_id=_lead AND organization_id=org FOR UPDATE;
   IF NOT FOUND OR previous.status NOT IN ('draft','returned')
      OR NOT (previous.recorded_by=actor OR private.crm_sales_approver(previous.recorded_by,previous.team_id)) THEN
     RAISE EXCEPTION 'Supply cannot be edited' USING ERRCODE='42501';
   END IF;
   IF previous.updated_at IS DISTINCT FROM (_data->>'expected_updated_at')::timestamptz THEN
     RAISE EXCEPTION 'Supply changed. Reload before saving.' USING ERRCODE='40001';
   END IF;
 ELSE
   IF request IS NULL THEN RAISE EXCEPTION 'Supply request identity is required'; END IF;
   SELECT id INTO target FROM public.crm_historical_supplies WHERE organization_id=org AND recorded_by=actor
     AND request_id=request AND lead_id=_lead;
   IF FOUND THEN RETURN target; END IF;
 END IF;
 IF jsonb_typeof(_items) IS DISTINCT FROM 'array' OR jsonb_array_length(_items) NOT BETWEEN 1 AND 200 THEN
   RAISE EXCEPTION 'Enter 1 to 200 supply items';
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(_items) LOOP
   SELECT * INTO product FROM public.crm_products WHERE id=(item->>'product_id')::uuid AND organization_id=org AND active FOR SHARE;
   IF NOT FOUND OR NOT coalesce(item->>'unit'=ANY(product.units),false) THEN RAISE EXCEPTION 'Product or unit unavailable'; END IF;
   SELECT * INTO category FROM public.crm_product_categories WHERE id=product.category_id AND active FOR SHARE;
   IF NOT FOUND OR (cardinality(category.units)>0 AND NOT item->>'unit'=ANY(category.units)) THEN
     RAISE EXCEPTION 'Category or measurement unit unavailable';
   END IF;
   spec:=coalesce(item->'specifications','{}'::jsonb);
   IF jsonb_typeof(spec)<>'object' OR length(spec::text)>5000
       OR EXISTS(SELECT 1 FROM jsonb_object_keys(spec) k WHERE NOT(k=ANY(category.specification_keys))) THEN
     RAISE EXCEPTION 'Invalid product specifications';
   END IF;
   amount:=(item->>'quantity')::numeric;
   IF amount IS NULL OR NOT (amount>0 AND amount<1e12) OR scale(amount)>6 THEN RAISE EXCEPTION 'Invalid supplied quantity'; END IF;
   normalized:=normalized||jsonb_build_object('category_id',category.id,'category_name',category.name,'product_id',product.id,
     'product_name',product.name,'product_code',product.code,'unit',item->>'unit','quantity',amount::numeric(20,6),
     'specifications',product.specifications||spec);
 END LOOP;
 SELECT md5(jsonb_agg(to_jsonb(v) ORDER BY product_id,unit,specifications)::text) INTO signature FROM (
   SELECT x->>'product_id' AS product_id,x->>'unit' AS unit,x->'specifications' AS specifications,sum((x->>'quantity')::numeric) AS quantity
   FROM jsonb_array_elements(normalized) x GROUP BY 1,2,3
 ) v;
 IF _id IS NULL THEN
   INSERT INTO public.crm_historical_supplies(organization_id,lead_id,project_id,recorded_by,team_id,supplied_on,reference,remarks,request_id,import_key,fingerprint)
   VALUES(org,_lead,project,actor,coalesce((SELECT primary_team_id FROM public.profiles WHERE id=actor),customer.team_id),
     supplied,ref,supply_notes,request,import_ref,signature)
   ON CONFLICT (organization_id,recorded_by,request_id) DO NOTHING RETURNING id INTO target;
   IF target IS NULL THEN
     SELECT id INTO target FROM public.crm_historical_supplies WHERE organization_id=org AND recorded_by=actor
       AND request_id=request AND lead_id=_lead;
     IF target IS NULL THEN RAISE EXCEPTION 'Supply request already used for another customer' USING ERRCODE='23505'; END IF;
     RETURN target;
   END IF;
 ELSE
   target:=_id;
   UPDATE public.crm_historical_supplies SET project_id=project,supplied_on=supplied,reference=ref,remarks=supply_notes,
      fingerprint=signature,updated_at=clock_timestamp() WHERE id=target;
   DELETE FROM public.crm_historical_supply_items WHERE supply_id=target;
 END IF;
 INSERT INTO public.crm_historical_supply_items(supply_id,category_id,product_id,category_name,product_name,product_code,specifications,unit,quantity)
 SELECT target,x.category_id,x.product_id,x.category_name,x.product_name,x.product_code,x.specifications,x.unit,x.quantity
 FROM jsonb_to_recordset(normalized) x(category_id uuid,product_id uuid,category_name text,product_name text,product_code text,
  specifications jsonb,unit text,quantity numeric);
 PERFORM private.write_audit(org,'sales.historical_supply_saved','historical_supply',target,to_jsonb(previous),jsonb_build_object('lead_id',_lead));
 RETURN target;
END $$;

CREATE FUNCTION public.crm_transition_historical_supply(_id uuid,_action text,_reason text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); s public.crm_historical_supplies; approver boolean; next_status text;
BEGIN
 SELECT * INTO s FROM public.crm_historical_supplies WHERE id=_id AND organization_id=org FOR UPDATE;
 IF NOT FOUND OR NOT private.can_view_lead(s.lead_id) THEN RAISE EXCEPTION 'Supply access denied' USING ERRCODE='42501'; END IF;
 approver:=private.crm_sales_approver(s.recorded_by,s.team_id);
 next_status:=CASE
  WHEN _action='submit' AND s.status IN ('draft','returned') AND
    ((s.recorded_by=auth.uid() AND private.can_contribute_lead(s.lead_id)) OR approver) THEN 'submitted'
  WHEN _action='confirm' AND s.status='submitted' AND approver THEN 'confirmed'
  WHEN _action='return' AND s.status='submitted' AND approver THEN 'returned'
  WHEN _action='cancel' AND s.status<>'cancelled' AND approver THEN 'cancelled'
 END;
 IF next_status IS NULL THEN RAISE EXCEPTION 'Supply transition not allowed' USING ERRCODE='42501'; END IF;
 IF _action IN ('return','cancel') AND (nullif(btrim(_reason),'') IS NULL OR length(_reason)>2000) THEN
   RAISE EXCEPTION 'Enter a decision reason';
 END IF;
 UPDATE public.crm_historical_supplies SET status=next_status,decision_reason=nullif(btrim(_reason),''),
   updated_at=clock_timestamp() WHERE id=_id;
 PERFORM private.write_audit(org,'sales.historical_supply_'||next_status,'historical_supply',_id,
   jsonb_build_object('status',s.status),jsonb_build_object('status',next_status,'reason',_reason));
 RETURN next_status;
END $$;

CREATE FUNCTION public.crm_import_historical_supplies(_rows jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); entry jsonb; target uuid; imported integer:=0;
BEGIN
 IF jsonb_typeof(_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(_rows) NOT BETWEEN 1 AND 200 THEN
   RAISE EXCEPTION 'Select 1 to 200 supply records';
 END IF;
 FOR entry IN SELECT value FROM jsonb_array_elements(_rows) LOOP
  IF nullif(btrim(entry->'data'->>'import_key'),'') IS NULL THEN RAISE EXCEPTION 'Historical supply import key required'; END IF;
  target:=public.crm_save_historical_supply(NULL,(entry->>'lead_id')::uuid,entry->'data',entry->'items');
  PERFORM public.crm_transition_historical_supply(target,'submit');
  imported:=imported+1;
 END LOOP;
 PERFORM private.write_audit(org,'sales.import_historical_supplies','sales_import',org,NULL,jsonb_build_object('rows',imported,'confirmed',false));
 RETURN imported;
END $$;

CREATE TABLE public.crm_customer_meetings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations,
 lead_id uuid NOT NULL REFERENCES public.leads, recorded_by uuid NOT NULL REFERENCES public.profiles,
 visit_id uuid REFERENCES public.crm_customer_visits ON DELETE SET NULL,
 starts_at timestamptz NOT NULL CHECK(isfinite(starts_at)), ends_at timestamptz CHECK(isfinite(ends_at) AND ends_at>=starts_at),
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 200), location text NOT NULL CHECK(length(location) BETWEEN 1 AND 500),
 participants uuid[] NOT NULL DEFAULT '{}', client_representatives text, purpose text, notes text, outcome text,
 request_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(organization_id,recorded_by,request_id)
);
CREATE INDEX crm_customer_meetings_latest ON public.crm_customer_meetings(organization_id,lead_id,starts_at DESC,id);
ALTER TABLE public.crm_customer_meetings ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.crm_customer_meetings TO authenticated;
CREATE POLICY crm_customer_meeting_read ON public.crm_customer_meetings FOR SELECT TO authenticated
 USING (organization_id=(SELECT private.current_org()) AND private.can_view_lead(lead_id));

CREATE FUNCTION public.crm_save_customer_meeting(_id uuid,_lead uuid,_data jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); prior public.crm_customer_meetings; target uuid;
 starts timestamptz:=(_data->>'starts_at')::timestamptz; ends timestamptz:=nullif(_data->>'ends_at','')::timestamptz;
 request uuid:=nullif(_data->>'request_id','')::uuid; visit uuid:=nullif(_data->>'visit_id','')::uuid;
 attendees uuid[];
BEGIN
 IF NOT private.can_contribute_lead(_lead) THEN RAISE EXCEPTION 'Customer meeting access denied' USING ERRCODE='42501'; END IF;
 IF starts IS NULL OR NOT isfinite(starts) OR starts>now() OR ends>now() OR ends<starts OR length(_data::text)>18000 THEN
  RAISE EXCEPTION 'Enter valid past meeting times';
 END IF;
 IF visit IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.crm_customer_visits v WHERE v.id=visit AND v.lead_id=_lead
   AND v.organization_id=org AND v.status='confirmed') THEN RAISE EXCEPTION 'Choose a confirmed visit for this customer'; END IF;
 attendees:=ARRAY(SELECT DISTINCT v::uuid FROM jsonb_array_elements_text(coalesce(_data->'participants','[]')) x(v));
 IF cardinality(attendees)>30 OR EXISTS(SELECT 1 FROM unnest(attendees) a WHERE NOT EXISTS(
   SELECT 1 FROM public.profiles p WHERE p.id=a AND p.organization_id=org AND (p.status='active' OR EXISTS(
     SELECT 1 FROM public.crm_customer_meetings m WHERE m.id=_id AND m.lead_id=_lead AND m.organization_id=org AND a=ANY(m.participants)
   )))) THEN RAISE EXCEPTION 'Meeting participant unavailable'; END IF;
 IF _id IS NULL THEN
  INSERT INTO public.crm_customer_meetings(organization_id,lead_id,recorded_by,visit_id,starts_at,ends_at,title,location,
    participants,client_representatives,purpose,notes,outcome,request_id)
  VALUES(org,_lead,auth.uid(),visit,starts,ends,btrim(_data->>'title'),btrim(_data->>'location'),attendees,
    _data->>'client_representatives',_data->>'purpose',_data->>'notes',_data->>'outcome',request)
  ON CONFLICT (organization_id,recorded_by,request_id) DO NOTHING RETURNING id INTO target;
  IF target IS NULL THEN
   SELECT id INTO target FROM public.crm_customer_meetings WHERE organization_id=org AND lead_id=_lead
     AND recorded_by=auth.uid() AND request_id=request;
   IF target IS NULL THEN RAISE EXCEPTION 'Meeting request already used' USING ERRCODE='23505'; END IF;
   RETURN target;
  END IF;
 ELSE
  SELECT * INTO prior FROM public.crm_customer_meetings WHERE id=_id AND lead_id=_lead AND organization_id=org FOR UPDATE;
  IF NOT FOUND OR NOT (prior.recorded_by=auth.uid() OR private.can_edit_lead(_lead)) THEN
   RAISE EXCEPTION 'Meeting edit access denied' USING ERRCODE='42501'; END IF;
  IF prior.updated_at IS DISTINCT FROM (_data->>'expected_updated_at')::timestamptz THEN
   RAISE EXCEPTION 'Meeting changed. Reload before saving.' USING ERRCODE='40001';
  END IF;
  UPDATE public.crm_customer_meetings SET visit_id=visit,starts_at=starts,ends_at=ends,title=btrim(_data->>'title'),
    location=btrim(_data->>'location'),participants=attendees,client_representatives=_data->>'client_representatives',
    purpose=_data->>'purpose',notes=_data->>'notes',outcome=_data->>'outcome',updated_at=clock_timestamp()
  WHERE id=_id RETURNING id INTO target;
 END IF;
 PERFORM private.write_audit(org,'lead.meeting_saved','lead',_lead,NULL,jsonb_build_object('meeting_id',target,'starts_at',starts));
 RETURN target;
END $$;

CREATE FUNCTION private.crm_customer_document_access(_path text,_write boolean)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE target uuid; org uuid:=private.current_org(); kind text:=split_part(_path,'/',2); candidate text:=split_part(_path,'/',3);
BEGIN
 IF org IS NULL OR split_part(_path,'/',1)<>org::text
  OR candidate !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  OR split_part(_path,'/',4)='' OR split_part(_path,'/',5)<>'' THEN RETURN false; END IF;
 target:=candidate::uuid;
 IF kind='historical' THEN
  RETURN EXISTS(SELECT 1 FROM public.crm_historical_supplies s WHERE id=target AND
   (NOT _write OR (s.status IN ('draft','returned') AND private.can_contribute_lead(s.lead_id)
    AND (s.recorded_by=auth.uid() OR private.crm_sales_approver(s.recorded_by,s.team_id)))));
 ELSIF kind='meeting' THEN
  RETURN EXISTS(SELECT 1 FROM public.crm_customer_meetings m WHERE id=target AND
    (NOT _write OR (private.can_contribute_lead(m.lead_id)
     AND (m.recorded_by=auth.uid() OR private.can_edit_lead(m.lead_id)))));
 END IF;
 RETURN false;
END $$;
CREATE POLICY crm_customer_documents_read ON storage.objects FOR SELECT TO authenticated
 USING (bucket_id='crm-sales-documents' AND private.crm_customer_document_access(name,false));
CREATE POLICY crm_customer_documents_insert ON storage.objects FOR INSERT TO authenticated
 WITH CHECK (bucket_id='crm-sales-documents' AND private.crm_customer_document_access(name,true));

CREATE TABLE public.crm_customer_logos (
 lead_id uuid PRIMARY KEY REFERENCES public.leads ON DELETE CASCADE,
 organization_id uuid NOT NULL REFERENCES public.organizations,
 storage_path text NOT NULL UNIQUE,
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.crm_customer_logos ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.crm_customer_logos TO authenticated;
CREATE POLICY crm_customer_logo_read ON public.crm_customer_logos FOR SELECT TO authenticated
 USING (organization_id=(SELECT private.current_org()) AND private.can_view_lead(lead_id));

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 VALUES('crm-customer-logos','crm-customer-logos',false,1048576,ARRAY['image/png','image/jpeg','image/webp']);
CREATE FUNCTION private.crm_customer_logo_access(_path text,_action text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.current_org(); customer uuid; attached boolean;
BEGIN
 IF org IS NULL OR split_part(_path,'/',1)<>org::text
  OR _path !~ '^[0-9a-f-]{36}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f-]{36}[.](png|jpg|webp)$' THEN RETURN false; END IF;
 customer:=split_part(_path,'/',2)::uuid;
 SELECT EXISTS(SELECT 1 FROM public.crm_customer_logos WHERE lead_id=customer AND organization_id=org AND storage_path=_path) INTO attached;
 RETURN CASE
  WHEN _action='read' THEN (attached AND private.can_view_lead(customer)) OR private.can_edit_lead(customer)
  WHEN _action IN ('insert','delete') THEN NOT attached AND private.can_edit_lead(customer)
  ELSE false END;
END $$;
CREATE POLICY crm_customer_logo_objects_read ON storage.objects FOR SELECT TO authenticated
 USING (bucket_id='crm-customer-logos' AND private.crm_customer_logo_access(name,'read'));
CREATE POLICY crm_customer_logo_objects_add ON storage.objects FOR INSERT TO authenticated
 WITH CHECK (bucket_id='crm-customer-logos' AND private.crm_customer_logo_access(name,'insert'));
CREATE POLICY crm_customer_logo_objects_remove ON storage.objects FOR DELETE TO authenticated
 USING (bucket_id='crm-customer-logos' AND private.crm_customer_logo_access(name,'delete'));

CREATE FUNCTION public.crm_set_customer_logo(_lead uuid,_path text,_expected text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); prior text;
BEGIN
 PERFORM 1 FROM public.leads WHERE id=_lead AND organization_id=org AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND OR NOT private.can_edit_lead(_lead) THEN RAISE EXCEPTION 'Logo edit access denied' USING ERRCODE='42501'; END IF;
 SELECT storage_path INTO prior FROM public.crm_customer_logos WHERE lead_id=_lead;
 IF prior IS NOT DISTINCT FROM _path THEN RETURN NULL; END IF;
 IF prior IS DISTINCT FROM _expected THEN RAISE EXCEPTION 'Logo changed. Reload before saving.' USING ERRCODE='40001'; END IF;
 IF _path IS NULL THEN
  DELETE FROM public.crm_customer_logos WHERE lead_id=_lead;
 ELSE
  IF split_part(_path,'/',2)<>_lead::text OR NOT private.crm_customer_logo_access(_path,'insert') THEN
   RAISE EXCEPTION 'Logo path denied' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM storage.objects WHERE bucket_id='crm-customer-logos' AND name=_path FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Upload a valid logo before saving'; END IF;
  INSERT INTO public.crm_customer_logos(lead_id,organization_id,storage_path) VALUES(_lead,org,_path)
   ON CONFLICT(lead_id) DO UPDATE SET storage_path=excluded.storage_path,updated_at=clock_timestamp();
 END IF;
 PERFORM private.write_audit(org,'lead.logo_changed','lead',_lead,NULL,jsonb_build_object('has_logo',_path IS NOT NULL));
 RETURN prior;
END $$;

CREATE FUNCTION public.crm_company_sales_periods()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); current_month date:=date_trunc('month',now() AT TIME ZONE 'Asia/Dhaka')::date;
DECLARE previous_month date:=(current_month-interval '1 month')::date; result jsonb;
BEGIN
 IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Company financial access required' USING ERRCODE='42501'; END IF;
 WITH periods(key,start_on,end_before,position) AS (
  VALUES ('total',null::date,null::date,0),('current',current_month,(current_month+interval '1 month')::date,1),
    ('previous',previous_month,current_month,2)
 ), totals AS (
  SELECT p.key,p.start_on,p.end_before,p.position,coalesce(sum(o.total),0)::text AS total,count(o.id) AS orders,
    count(DISTINCT o.lead_id) AS customers
  FROM periods p LEFT JOIN public.crm_sales_orders o ON o.organization_id=org AND o.status='confirmed'
    AND (p.start_on IS NULL OR o.ordered_on>=p.start_on AND o.ordered_on<p.end_before)
  GROUP BY p.key,p.start_on,p.end_before,p.position
 ) SELECT jsonb_agg(to_jsonb(t)-'position' ORDER BY position) INTO result FROM totals t;
 RETURN result;
END $$;

CREATE FUNCTION public.crm_company_sales_breakdown(_from date,_before date,_search text DEFAULT '',_category uuid DEFAULT NULL,
 _sort text DEFAULT 'recent',_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); result jsonb; term text:=lower(left(coalesce(_search,''),100));
BEGIN
 IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Company financial access required' USING ERRCODE='42501'; END IF;
 IF _from IS NOT NULL AND (_before IS NULL OR _before<=_from) THEN RAISE EXCEPTION 'Invalid report period'; END IF;
 WITH orders AS MATERIALIZED (
  SELECT o.id,o.sales_number,o.reference,o.ordered_on,o.lead_id,o.total,o.employee_id,
    coalesce(nullif(l.company_name,''),l.name) AS customer,cl.storage_path AS logo,p.full_name AS employee,
    coalesce(f.delivery_status,'pending') AS delivery_status
  FROM public.crm_sales_orders o JOIN public.leads l ON l.id=o.lead_id
    JOIN public.profiles p ON p.id=o.employee_id
    LEFT JOIN public.crm_customer_logos cl ON cl.lead_id=l.id
    LEFT JOIN public.crm_order_fulfillment f ON f.order_id=o.id
  WHERE o.organization_id=org AND o.status='confirmed' AND (_from IS NULL OR o.ordered_on>=_from)
   AND (_before IS NULL OR o.ordered_on<_before)
   AND (_category IS NULL OR EXISTS(SELECT 1 FROM public.crm_sales_items i WHERE i.order_id=o.id AND i.category_id=_category))
   AND (term='' OR strpos(lower(concat_ws(' ',l.company_name,l.name,o.reference,o.sales_number,p.full_name)),term)>0
     OR EXISTS(SELECT 1 FROM public.crm_sales_items i WHERE i.order_id=o.id AND strpos(lower(i.product_name),term)>0))
 ), page AS (
  SELECT * FROM orders ORDER BY CASE WHEN _sort='value' THEN total END DESC,
    CASE WHEN _sort='oldest' THEN ordered_on END ASC,ordered_on DESC,sales_number DESC
  LIMIT 25 OFFSET greatest(coalesce(_offset,0),0)
 ), categories AS (
  SELECT i.category_id,i.category_name,coalesce(sum(i.line_total),0)::text AS total
  FROM public.crm_sales_items i JOIN orders o ON o.id=i.order_id GROUP BY i.category_id,i.category_name
 ), customers AS (
  SELECT lead_id,customer,sum(total)::text AS total FROM orders GROUP BY lead_id,customer
 )
 SELECT jsonb_build_object(
  'total',coalesce((SELECT sum(total) FROM orders),0)::text,'orders',(SELECT count(*) FROM orders),
  'customers',(SELECT count(*) FROM customers),
  'categories',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY category_name,category_id) FROM categories c),'[]'),
  'customer_rows',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY customer,lead_id) FROM customers c),'[]'),
  'rows',coalesce((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object('total',p.total::text,'items',
    (SELECT jsonb_agg(to_jsonb(i)||jsonb_build_object('line_total',i.line_total::text,'unit_price',i.unit_price::text,
      'discount',i.discount::text,'quantity',i.quantity::text) ORDER BY i.id) FROM public.crm_sales_items i WHERE i.order_id=p.id))
    ORDER BY CASE WHEN _sort='value' THEN p.total END DESC,
      CASE WHEN _sort='oldest' THEN p.ordered_on END ASC,p.ordered_on DESC,p.sales_number DESC) FROM page p),'[]')
 ) INTO result;
 RETURN result;
END $$;

CREATE FUNCTION public.crm_customer_supply_totals(_lead uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
WITH delivery_totals AS (
 SELECT di.order_item_id,sum(di.quantity) AS supplied
 FROM public.crm_deliveries d JOIN public.crm_delivery_items di ON di.delivery_id=d.id
 JOIN public.crm_sales_orders o ON o.id=d.order_id
 WHERE d.status='confirmed' AND o.status='confirmed' AND o.lead_id=_lead AND private.can_view_lead(_lead) GROUP BY di.order_item_id
), all_lines AS (
 SELECT i.category_id,i.category_name,i.product_id,i.product_name,i.product_code,i.specifications,i.unit,
  CASE WHEN o.status='confirmed' THEN i.quantity ELSE 0 END AS ordered,coalesce(d.supplied,0) AS delivered,0::numeric AS historical
 FROM public.crm_sales_items i JOIN public.crm_sales_orders o ON o.id=i.order_id
 LEFT JOIN delivery_totals d ON d.order_item_id=i.id WHERE o.lead_id=_lead AND o.status<>'cancelled' AND private.can_view_lead(_lead)
 UNION ALL
 SELECT i.category_id,i.category_name,i.product_id,i.product_name,i.product_code,i.specifications,i.unit,0,0,CASE WHEN s.status='confirmed' THEN i.quantity ELSE 0 END
 FROM public.crm_historical_supply_items i JOIN public.crm_historical_supplies s ON s.id=i.supply_id
 WHERE s.lead_id=_lead AND s.status<>'cancelled'
), products AS (
 SELECT i.category_id,coalesce(c.name,i.category_name) AS category_name,c.icon,coalesce(c.display_order,0) AS display_order,
   i.product_id,i.product_name,i.product_code,i.specifications,i.unit,
   sum(i.ordered)::text AS ordered,sum(i.delivered)::text AS delivered,sum(i.historical)::text AS historical,
   sum(i.delivered+i.historical)::text AS supplied,sum(i.ordered-i.delivered)::text AS remaining
 FROM all_lines i LEFT JOIN public.crm_product_categories c ON c.id=i.category_id
 GROUP BY 1,2,3,4,5,6,7,8,9
), events AS (
 SELECT DISTINCT i.category_id,coalesce(c.name,i.category_name) AS category_name,d.id,d.order_id,d.delivered_on,
  d.delivery_number,d.reference,d.remarks
 FROM public.crm_deliveries d JOIN public.crm_sales_orders o ON o.id=d.order_id
 JOIN public.crm_delivery_items di ON di.delivery_id=d.id JOIN public.crm_sales_items i ON i.id=di.order_item_id
 LEFT JOIN public.crm_product_categories c ON c.id=i.category_id
 WHERE d.status='confirmed' AND o.status='confirmed' AND o.lead_id=_lead
), totals AS (
 SELECT category_id,category_name,unit,sum(ordered::numeric)::text AS ordered,sum(delivered::numeric)::text AS delivered,
  sum(historical::numeric)::text AS historical,sum(supplied::numeric)::text AS supplied,sum(remaining::numeric)::text AS remaining
 FROM products GROUP BY 1,2,3
), categories AS (
 SELECT p.category_id,p.category_name,p.icon,p.display_order,count(DISTINCT p.product_id) AS product_count,
  (SELECT count(*) FROM events e WHERE e.category_id IS NOT DISTINCT FROM p.category_id AND e.category_name=p.category_name) AS delivery_count,
  (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.unit) FROM totals t WHERE t.category_id IS NOT DISTINCT FROM p.category_id AND t.category_name=p.category_name) AS totals,
  jsonb_agg(to_jsonb(p) ORDER BY product_name,unit) AS products
 FROM products p GROUP BY 1,2,3,4
)
SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY display_order,category_name),'[]') FROM categories c
$$;

DO $grants$
DECLARE fn regprocedure;
BEGIN
 FOR fn IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='public'::regnamespace
  AND proname IN ('crm_configure_category','crm_save_historical_supply','crm_transition_historical_supply',
    'crm_import_historical_supplies','crm_save_customer_meeting','crm_set_customer_logo','crm_company_sales_periods',
    'crm_company_sales_breakdown','crm_customer_supply_totals')
 LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated',fn);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',fn);
 END LOOP;
END $grants$;
REVOKE ALL ON FUNCTION private.crm_catalog_selection(),private.crm_customer_document_access(text,boolean),
 private.crm_customer_logo_access(text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.crm_customer_document_access(text,boolean),private.crm_customer_logo_access(text,text) TO authenticated;
