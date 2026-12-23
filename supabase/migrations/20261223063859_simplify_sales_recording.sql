-- Extend the existing sale and item records. Legacy values and fulfillment links stay intact.
ALTER TABLE public.crm_sales_orders ALTER COLUMN total DROP NOT NULL,
 ADD COLUMN historical boolean NOT NULL DEFAULT false,
 ADD COLUMN approved_by uuid REFERENCES public.profiles,
 ADD COLUMN approved_at timestamptz;
ALTER TABLE public.crm_sales_items
 ALTER COLUMN product_id DROP NOT NULL, ALTER COLUMN product_code DROP NOT NULL,
 ALTER COLUMN unit_price DROP NOT NULL, ALTER COLUMN discount DROP NOT NULL,
 ADD COLUMN manual_value boolean NOT NULL DEFAULT false,
 ADD COLUMN recorded_value numeric(24,2) CHECK(recorded_value>=0),
 ADD COLUMN item_description text CHECK(length(item_description)<=2000),
 ADD CONSTRAINT crm_sales_item_entry_mode CHECK (manual_value OR (product_id IS NOT NULL
  AND product_code IS NOT NULL AND unit_price IS NOT NULL AND discount IS NOT NULL));
ALTER TABLE public.crm_historical_supply_items
 ALTER COLUMN product_id DROP NOT NULL, ALTER COLUMN product_code DROP NOT NULL,
 ADD COLUMN item_description text CHECK(length(item_description)<=2000);
ALTER TABLE public.crm_historical_supplies ADD COLUMN approved_by uuid REFERENCES public.profiles,
 ADD COLUMN approved_at timestamptz;

CREATE INDEX crm_sale_item_category ON public.crm_sales_items(category_id,order_id);
CREATE INDEX crm_historical_item_category ON public.crm_historical_supply_items(category_id,supply_id);
CREATE INDEX crm_sales_status_date ON public.crm_sales_orders(organization_id,status,ordered_on DESC,id);
CREATE INDEX crm_historical_status_date ON public.crm_historical_supplies(organization_id,status,supplied_on DESC,id);

CREATE OR REPLACE FUNCTION private.crm_sales_read(_order uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.crm_sales_orders s WHERE s.id=_order
   AND s.organization_id=private.current_org()
   AND (private.my_role()::text='developer' OR
     (private.can_view_lead(s.lead_id) AND (private.my_role()::text<>'manager'
       OR s.created_by=auth.uid() OR private.crm_sales_approver(s.employee_id,s.team_id)))))
$$;

ALTER POLICY crm_historical_supply_read ON public.crm_historical_supplies USING (
 organization_id=(SELECT private.current_org()) AND
 ((SELECT private.my_role()::text)='developer' OR (private.can_view_lead(lead_id) AND
  ((SELECT private.my_role()::text)<>'manager' OR recorded_by=(SELECT auth.uid())
   OR private.crm_sales_approver(recorded_by,team_id))))
);

-- Keep delivery records and storage readable through sale access. Retire their old mutations
-- and catalog-dependent sale/import mutations so wider read access cannot affect old write paths.
REVOKE EXECUTE ON FUNCTION public.crm_save_sale(uuid,jsonb,jsonb), public.crm_import_sales(jsonb,boolean),
 public.crm_save_delivery(uuid,uuid,jsonb,jsonb), public.crm_transition_delivery(uuid,uuid,text,text),
 public.crm_import_deliveries(jsonb,boolean), public.crm_save_historical_supply(uuid,uuid,jsonb,jsonb),
 public.crm_import_historical_supplies(jsonb), public.crm_import_products(jsonb),
 public.crm_save_product(uuid,jsonb) FROM authenticated;

CREATE FUNCTION public.crm_sales_unit_defaults() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT ARRAY['Piece','Meter','Metric Ton','Kilogram','Set','Cubic Meter','Square Meter','Unit','Lot']::text[]
$$;

CREATE OR REPLACE FUNCTION private.crm_catalog_selection() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE category public.crm_product_categories;
BEGIN
 IF TG_TABLE_NAME='crm_products' THEN
  SELECT * INTO category FROM public.crm_product_categories WHERE id=NEW.category_id FOR SHARE;
  IF NEW.active AND (NOT category.active OR (cardinality(category.units)>0 AND NOT NEW.units <@ category.units)) THEN
   RAISE EXCEPTION 'Choose an active category and its supported measurement units';
  END IF;
 ELSIF NOT NEW.manual_value THEN
  SELECT c.* INTO category FROM public.crm_products p JOIN public.crm_product_categories c ON c.id=p.category_id
   WHERE p.id=NEW.product_id FOR SHARE OF c;
  IF NOT category.active OR (cardinality(category.units)>0 AND NOT NEW.unit=ANY(category.units)) THEN
   RAISE EXCEPTION 'Category or measurement unit unavailable';
  END IF;
  NEW.category_id:=category.id;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.crm_transition_sale(_id uuid,_action text,_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); sale public.crm_sales_orders; next_state text; approver boolean;
BEGIN
 SELECT * INTO sale FROM public.crm_sales_orders WHERE id=_id AND organization_id=org FOR UPDATE;
 IF NOT FOUND OR NOT private.crm_sales_read(_id) THEN RAISE EXCEPTION 'Sale unavailable' USING ERRCODE='42501'; END IF;
 approver:=private.crm_sales_approver(sale.employee_id,sale.team_id);
 next_state:=CASE
   WHEN _action='submit' AND sale.status IN ('draft','returned') AND
     ((sale.created_by=auth.uid() AND private.can_contribute_lead(sale.lead_id)) OR approver) THEN 'submitted'
   WHEN _action='confirm' AND approver AND (sale.status='submitted' OR
     (sale.created_by=auth.uid() AND sale.status IN ('draft','returned'))) THEN 'confirmed'
   WHEN _action='return' AND sale.status IN ('submitted','confirmed') AND approver THEN 'returned'
   WHEN _action='cancel' AND sale.status<>'cancelled' AND approver THEN 'cancelled'
 END;
 IF next_state IS NULL THEN RAISE EXCEPTION 'Sale transition is unavailable' USING ERRCODE='42501'; END IF;
 IF _action IN ('return','cancel') AND (nullif(btrim(_reason),'') IS NULL OR length(_reason)>2000) THEN
   RAISE EXCEPTION 'Provide a decision reason';
 END IF;
 IF _action='return' AND EXISTS(SELECT 1 FROM public.crm_deliveries WHERE order_id=_id) THEN
   RAISE EXCEPTION 'Sales with delivery history can be cancelled, but their items cannot be rewritten';
 END IF;
 UPDATE public.crm_sales_orders SET status=next_state,decision_reason=nullif(btrim(_reason),''),
   updated_at=clock_timestamp(),
   approved_by=CASE WHEN next_state='confirmed' THEN auth.uid() ELSE approved_by END,
   approved_at=CASE WHEN next_state='confirmed' THEN clock_timestamp() ELSE approved_at END
 WHERE id=_id;
 PERFORM private.write_audit(org,'sales.order_'||next_state,'sales_order',_id,
   jsonb_build_object('status',sale.status,'total',sale.total),
   jsonb_build_object('status',next_state,'reason',_reason,'total',sale.total));
END $$;

CREATE OR REPLACE FUNCTION public.crm_transition_historical_supply(_id uuid,_action text,_reason text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); s public.crm_historical_supplies; approver boolean; next_status text;
BEGIN
 SELECT * INTO s FROM public.crm_historical_supplies WHERE id=_id AND organization_id=org FOR UPDATE;
 IF NOT FOUND OR NOT (private.can_view_lead(s.lead_id) OR private.my_role()::text='developer') THEN
   RAISE EXCEPTION 'Supply access denied' USING ERRCODE='42501';
 END IF;
 approver:=private.crm_sales_approver(s.recorded_by,s.team_id);
 next_status:=CASE
  WHEN _action='submit' AND s.status IN ('draft','returned') AND
    ((s.recorded_by=auth.uid() AND private.can_contribute_lead(s.lead_id)) OR approver) THEN 'submitted'
  WHEN _action='confirm' AND approver AND (s.status='submitted' OR (s.recorded_by=auth.uid() AND s.status IN ('draft','returned'))) THEN 'confirmed'
  WHEN _action='return' AND s.status IN ('submitted','confirmed') AND approver THEN 'returned'
  WHEN _action='cancel' AND s.status<>'cancelled' AND approver THEN 'cancelled'
 END;
 IF next_status IS NULL THEN RAISE EXCEPTION 'Supply transition not allowed' USING ERRCODE='42501'; END IF;
 IF _action IN ('return','cancel') AND (nullif(btrim(_reason),'') IS NULL OR length(_reason)>2000) THEN
   RAISE EXCEPTION 'Enter a decision reason';
 END IF;
 UPDATE public.crm_historical_supplies SET status=next_status,decision_reason=nullif(btrim(_reason),''),
   updated_at=clock_timestamp(),approved_by=CASE WHEN next_status='confirmed' THEN auth.uid() ELSE approved_by END,
   approved_at=CASE WHEN next_status='confirmed' THEN clock_timestamp() ELSE approved_at END WHERE id=_id;
 PERFORM private.write_audit(org,'sales.historical_supply_'||next_status,'historical_supply',_id,
   jsonb_build_object('status',s.status),jsonb_build_object('status',next_status,'reason',_reason));
 RETURN next_status;
END $$;

CREATE FUNCTION public.crm_save_simple_sale(_id uuid,_data jsonb,_items jsonb,_action text DEFAULT 'draft')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); actor uuid:=auth.uid(); lead uuid:=(_data->>'lead_id')::uuid;
 sale_date date:=(_data->>'sales_date')::date; request uuid:=nullif(_data->>'request_id','')::uuid;
 legacy_supply boolean:=coalesce(_data->>'source'='historical',false);
 history_record boolean:=coalesce((_data->>'historical')::boolean,false) OR legacy_supply;
 notes text:=nullif(btrim(_data->>'remarks'),''); customer public.leads; sale public.crm_sales_orders;
 supply public.crm_historical_supplies; category public.crm_product_categories; target uuid;
 item jsonb; normalized jsonb:='[]'; existing_id uuid; kept uuid[]:='{}';
 product_name text; details text; measurement text; quantity numeric; amount numeric; sale_total numeric;
 prior_snapshot jsonb; prior_items jsonb;
BEGIN
 IF _action NOT IN ('draft','submit','confirm') OR _action IS NULL THEN RAISE EXCEPTION 'Invalid sale action'; END IF;
 IF legacy_supply AND _id IS NULL THEN RAISE EXCEPTION 'Use the unified sale form for new historical records'; END IF;
 SELECT * INTO customer FROM public.leads WHERE id=lead AND organization_id=org AND deleted_at IS NULL;
 IF NOT FOUND OR NOT private.can_contribute_lead(lead) THEN RAISE EXCEPTION 'Customer access denied' USING ERRCODE='42501'; END IF;
 IF sale_date IS NULL OR NOT isfinite(sale_date) OR sale_date>(now() AT TIME ZONE 'Asia/Dhaka')::date OR length(notes)>5000 THEN
   RAISE EXCEPTION 'Enter a valid sales date and remarks';
 END IF;
 IF _id IS NULL THEN
   IF request IS NULL THEN RAISE EXCEPTION 'Sale request identity is required'; END IF;
   PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(org::text||actor::text||request::text,0));
   SELECT id INTO target FROM public.crm_sales_orders WHERE organization_id=org AND created_by=actor AND request_id=request;
   IF FOUND THEN
     IF NOT EXISTS(SELECT 1 FROM public.crm_sales_orders WHERE id=target AND lead_id=lead) THEN RAISE EXCEPTION 'Sale request already used'; END IF;
     RETURN target;
   END IF;
 ELSE
   IF legacy_supply THEN
     SELECT * INTO supply FROM public.crm_historical_supplies WHERE id=_id AND lead_id=lead AND organization_id=org FOR UPDATE;
     IF NOT FOUND OR supply.status NOT IN ('draft','returned') OR
       NOT (supply.recorded_by=actor OR private.crm_sales_approver(supply.recorded_by,supply.team_id)) THEN
       RAISE EXCEPTION 'Historical record cannot be edited' USING ERRCODE='42501';
     END IF;
     IF supply.updated_at IS DISTINCT FROM (_data->>'expected_updated_at')::timestamptz THEN
       RAISE EXCEPTION 'Record changed. Reload before saving.' USING ERRCODE='40001';
     END IF;
     prior_snapshot:=to_jsonb(supply);
     SELECT jsonb_agg(i ORDER BY i.id) INTO prior_items FROM public.crm_historical_supply_items i WHERE i.supply_id=_id;
   ELSE
     SELECT * INTO sale FROM public.crm_sales_orders WHERE id=_id AND lead_id=lead AND organization_id=org FOR UPDATE;
     IF NOT FOUND OR NOT private.crm_sales_read(_id) OR sale.status NOT IN ('draft','returned') OR
       NOT (sale.created_by=actor OR private.crm_sales_approver(sale.employee_id,sale.team_id)) OR
       EXISTS(SELECT 1 FROM public.crm_deliveries WHERE order_id=_id) THEN
       RAISE EXCEPTION 'Sale cannot be edited' USING ERRCODE='42501';
     END IF;
     IF sale.updated_at IS DISTINCT FROM (_data->>'expected_updated_at')::timestamptz THEN
       RAISE EXCEPTION 'Sale changed. Reload before saving.' USING ERRCODE='40001';
     END IF;
     prior_snapshot:=to_jsonb(sale);
     SELECT jsonb_agg(i ORDER BY i.id) INTO prior_items FROM public.crm_sales_items i WHERE i.order_id=_id;
   END IF;
 END IF;
 IF jsonb_typeof(_items) IS DISTINCT FROM 'array' OR jsonb_array_length(_items) NOT BETWEEN 1 AND 200 THEN
   RAISE EXCEPTION 'Enter 1 to 200 sales items';
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(_items) LOOP
   existing_id:=nullif(item->>'id','')::uuid;
   SELECT * INTO category FROM public.crm_product_categories
    WHERE id=(item->>'category_id')::uuid AND organization_id=org FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Choose a valid product category'; END IF;
   product_name:=nullif(btrim(item->>'product_name'),'');
   measurement:=nullif(btrim(item->>'unit'),'');
   details:=nullif(btrim(item->>'description'),'');
   quantity:=(item->>'quantity')::numeric;
   amount:=nullif(item->>'value','')::numeric;
   IF product_name IS NULL OR length(product_name)>160 OR length(details)>2000 THEN RAISE EXCEPTION 'Enter a valid product description'; END IF;
   IF quantity IS NULL OR NOT (quantity>0 AND quantity<1e12) OR scale(quantity)>6 THEN RAISE EXCEPTION 'Enter a valid quantity'; END IF;
   IF measurement IS NULL OR length(measurement)>80 OR
    ((NOT category.active OR NOT measurement=ANY(CASE WHEN cardinality(category.units)>0 THEN category.units ELSE public.crm_sales_unit_defaults() END))
     AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(prior_items,'[]')) p
       WHERE p->>'id'=existing_id::text AND p->>'category_id'=category.id::text AND p->>'unit'=measurement)) THEN
     RAISE EXCEPTION 'Choose an available category and measurement unit';
   END IF;
   IF amount IS NULL AND NOT history_record THEN RAISE EXCEPTION 'Enter a sales value or mark the item as historical';
   ELSIF amount IS NOT NULL AND (legacy_supply OR NOT (amount>=0 AND amount<1e22) OR scale(amount)>2) THEN
     RAISE EXCEPTION 'Enter a valid BDT value';
   END IF;
   IF existing_id IS NOT NULL AND (existing_id=ANY(kept) OR NOT EXISTS(
     SELECT 1 FROM jsonb_array_elements(coalesce(prior_items,'[]')) p WHERE p->>'id'=existing_id::text
   )) THEN RAISE EXCEPTION 'Sale item unavailable'; END IF;
   IF existing_id IS NOT NULL THEN kept:=array_append(kept,existing_id); END IF;
   normalized:=normalized||jsonb_build_object('id',existing_id,'category_id',category.id,'category_name',category.name,
     'product_name',product_name,'unit',measurement,'quantity',quantity,'value',amount,'description',details);
 END LOOP;
 SELECT sum((x->>'value')::numeric) INTO sale_total FROM jsonb_array_elements(normalized) x;
 IF sale_total>=1e22 THEN RAISE EXCEPTION 'Total sales value exceeds the supported limit'; END IF;
 IF _id IS NULL THEN
   INSERT INTO public.crm_sales_orders(organization_id,lead_id,created_by,employee_id,team_id,ordered_on,remarks,request_id,total,historical)
   VALUES(org,lead,actor,actor,coalesce((SELECT primary_team_id FROM public.profiles WHERE id=actor),customer.team_id),
     sale_date,notes,request,sale_total,history_record) RETURNING id INTO target;
 ELSE
   target:=_id;
   IF legacy_supply THEN
     UPDATE public.crm_historical_supplies SET supplied_on=sale_date,remarks=notes,updated_at=clock_timestamp() WHERE id=target;
     DELETE FROM public.crm_historical_supply_items WHERE supply_id=target AND NOT id=ANY(kept);
   ELSE
     UPDATE public.crm_sales_orders SET ordered_on=sale_date,remarks=notes,total=sale_total,
       historical=history_record,updated_at=clock_timestamp() WHERE id=target;
     DELETE FROM public.crm_sales_items WHERE order_id=target AND NOT id=ANY(kept);
   END IF;
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(normalized) LOOP
   existing_id:=(item->>'id')::uuid;
   IF legacy_supply THEN
     IF existing_id IS NULL THEN
       INSERT INTO public.crm_historical_supply_items(supply_id,category_id,category_name,product_name,unit,quantity,specifications,item_description)
       VALUES(target,(item->>'category_id')::uuid,item->>'category_name',item->>'product_name',item->>'unit',
         (item->>'quantity')::numeric,'{}',item->>'description');
     ELSE
       UPDATE public.crm_historical_supply_items SET category_id=(item->>'category_id')::uuid,
         category_name=CASE WHEN category_id=(item->>'category_id')::uuid THEN category_name ELSE item->>'category_name' END,
         product_name=item->>'product_name',unit=item->>'unit',quantity=(item->>'quantity')::numeric,item_description=item->>'description'
       WHERE id=existing_id;
     END IF;
   ELSIF existing_id IS NULL THEN
     INSERT INTO public.crm_sales_items(order_id,category_id,category_name,product_name,unit,quantity,specifications,manual_value,recorded_value,item_description,discount)
     VALUES(target,(item->>'category_id')::uuid,item->>'category_name',item->>'product_name',item->>'unit',
       (item->>'quantity')::numeric,'{}',true,(item->>'value')::numeric,item->>'description',NULL);
   ELSE
     -- Keep the legacy price, discount and catalog snapshot. Manual values now take precedence.
     UPDATE public.crm_sales_items SET category_id=(item->>'category_id')::uuid,
       category_name=CASE WHEN category_id=(item->>'category_id')::uuid THEN category_name ELSE item->>'category_name' END,
       product_name=item->>'product_name',unit=item->>'unit',quantity=(item->>'quantity')::numeric,
       manual_value=true,recorded_value=(item->>'value')::numeric,item_description=item->>'description',
       unit_price=CASE WHEN round((item->>'quantity')::numeric*unit_price,2)<1e22 THEN unit_price ELSE NULL END,
       discount=CASE WHEN round((item->>'quantity')::numeric*unit_price,2)<1e22
         AND discount<=round((item->>'quantity')::numeric*unit_price,2) THEN discount ELSE NULL END
     WHERE id=existing_id;
   END IF;
 END LOOP;
 PERFORM private.write_audit(org,'sales.record_saved',CASE WHEN legacy_supply THEN 'historical_supply' ELSE 'sales_order' END,target,
   prior_snapshot||jsonb_build_object('items',prior_items),
   jsonb_build_object('lead_id',lead,'sales_date',sale_date,'total',sale_total,'historical',history_record,'items',normalized));
 IF _action<>'draft' THEN
   IF legacy_supply THEN PERFORM public.crm_transition_historical_supply(target,_action);
   ELSE PERFORM public.crm_transition_sale(target,_action); END IF;
 END IF;
 RETURN target;
END $$;

CREATE VIEW public.crm_sale_records WITH (security_invoker=true) AS
 SELECT o.id,'sale'::text AS source,o.organization_id,o.lead_id,o.ordered_on AS sales_date,
  o.created_by AS recorded_by,o.employee_id,o.team_id,o.status,o.total,(o.historical OR o.import_key IS NOT NULL) AS historical,o.remarks,o.decision_reason,
  o.updated_at,o.created_at,o.approved_by,o.approved_at,
  EXISTS(SELECT 1 FROM public.crm_deliveries d WHERE d.order_id=o.id) AS has_delivery_history
 FROM public.crm_sales_orders o
 UNION ALL
 SELECT s.id,'historical',s.organization_id,s.lead_id,s.supplied_on,s.recorded_by,s.recorded_by,s.team_id,s.status,
  NULL::numeric,true,s.remarks,s.decision_reason,s.updated_at,s.created_at,s.approved_by,s.approved_at,false
 FROM public.crm_historical_supplies s;

CREATE VIEW public.crm_sale_record_items WITH (security_invoker=true) AS
 SELECT i.id,i.order_id AS record_id,'sale'::text AS source,i.category_id,i.category_name,i.product_name,i.quantity,i.unit,
  CASE WHEN i.manual_value THEN i.recorded_value ELSE i.line_total END AS value,i.specifications,i.item_description AS description
 FROM public.crm_sales_items i
 UNION ALL
 SELECT i.id,i.supply_id,'historical',i.category_id,i.category_name,i.product_name,i.quantity,i.unit,NULL::numeric,
  i.specifications,i.item_description FROM public.crm_historical_supply_items i;

GRANT SELECT ON public.crm_sale_records,public.crm_sale_record_items TO authenticated;

CREATE FUNCTION public.crm_sale_periods(_lead uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 WITH month AS (SELECT date_trunc('month',now() AT TIME ZONE 'Asia/Dhaka')::date AS start_on)
 SELECT jsonb_build_object('total',coalesce(sum(r.total),0)::text,
  'current',coalesce(sum(r.total) FILTER (WHERE r.ordered_on>=m.start_on AND r.ordered_on<m.start_on+interval '1 month'),0)::text,
  'previous',coalesce(sum(r.total) FILTER (WHERE r.ordered_on>=m.start_on-interval '1 month' AND r.ordered_on<m.start_on),0)::text)
 FROM month m LEFT JOIN public.crm_sales_orders r ON r.status='confirmed' AND r.total IS NOT NULL
   AND (_lead IS NULL OR r.lead_id=_lead)
$$;

CREATE FUNCTION public.crm_sales_feed(_filters jsonb DEFAULT '{}',_offset integer DEFAULT 0)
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
       strpos(lower(concat_ws(' ',l.company_name,l.name,p.full_name,r.remarks)),lower(left(btrim(_filters->>'search'),100)))>0 OR EXISTS(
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

CREATE FUNCTION public.crm_customer_products_sold(_lead uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 WITH visible AS MATERIALIZED (
  SELECT r.id,r.source,r.status,r.total FROM public.crm_sale_records r WHERE r.lead_id=_lead
 ), lines AS MATERIALIZED (
  SELECT i.*,v.status,coalesce(c.name,i.category_name) AS category,
    coalesce(i.category_id::text,'legacy:'||i.category_name) AS category_key
  FROM visible v JOIN public.crm_sale_record_items i ON i.record_id=v.id AND i.source=v.source
  LEFT JOIN public.crm_product_categories c ON c.id=i.category_id
 ), units AS (
  SELECT category_key,unit,sum(quantity)::text AS quantity FROM lines WHERE status='confirmed' GROUP BY 1,2
 ), overall AS (
  SELECT unit,sum(quantity)::text AS quantity FROM lines WHERE status='confirmed' GROUP BY 1
 ), categories AS (
  SELECT l.category_key,l.category,count(DISTINCT (record_id,source)) AS records,
    sum(value) FILTER (WHERE status='confirmed')::text AS total,
    coalesce((SELECT jsonb_agg(to_jsonb(u)-'category_key' ORDER BY u.unit) FROM units u WHERE u.category_key=l.category_key),'[]') AS units
  FROM lines l GROUP BY 1,2
 )
 SELECT jsonb_build_object('total',coalesce((SELECT sum(total) FROM visible WHERE status='confirmed'),0)::text,
   'records',(SELECT count(*) FROM visible),
   'units',coalesce((SELECT jsonb_agg(to_jsonb(u) ORDER BY unit) FROM overall u),'[]'),
   'categories',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY category) FROM categories c),'[]'))
$$;

CREATE OR REPLACE FUNCTION public.crm_company_sales_periods()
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
  FROM periods p LEFT JOIN public.crm_sales_orders o ON o.organization_id=org AND o.status='confirmed' AND o.total IS NOT NULL
    AND (p.start_on IS NULL OR o.ordered_on>=p.start_on AND o.ordered_on<p.end_before)
  GROUP BY p.key,p.start_on,p.end_before,p.position
 ) SELECT jsonb_agg(to_jsonb(t)-'position' ORDER BY position) INTO result FROM totals t;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.crm_company_sales_breakdown(_from date,_before date,_search text DEFAULT '',_category uuid DEFAULT NULL,
 _sort text DEFAULT 'recent',_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); result jsonb; term text:=lower(left(coalesce(_search,''),100));
BEGIN
 IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Company financial access required' USING ERRCODE='42501'; END IF;
 IF _from IS NOT NULL AND (_before IS NULL OR _before<=_from) THEN RAISE EXCEPTION 'Invalid report period'; END IF;
 WITH orders AS MATERIALIZED (
  SELECT o.id,o.ordered_on,o.lead_id,o.total,o.remarks,coalesce(nullif(l.company_name,''),l.name) AS customer,
    cl.storage_path AS logo,p.full_name AS employee
  FROM public.crm_sales_orders o JOIN public.leads l ON l.id=o.lead_id JOIN public.profiles p ON p.id=o.created_by
   LEFT JOIN public.crm_customer_logos cl ON cl.lead_id=l.id
  WHERE o.organization_id=org AND o.status='confirmed' AND o.total IS NOT NULL
   AND (_from IS NULL OR o.ordered_on>=_from) AND (_before IS NULL OR o.ordered_on<_before)
   AND (_category IS NULL OR EXISTS(SELECT 1 FROM public.crm_sales_items i WHERE i.order_id=o.id AND i.category_id=_category))
   AND (term='' OR strpos(lower(concat_ws(' ',l.company_name,l.name,p.full_name)),term)>0 OR EXISTS(
    SELECT 1 FROM public.crm_sales_items i WHERE i.order_id=o.id AND strpos(lower(concat_ws(' ',i.product_name,i.item_description)),term)>0))
 ), page AS (
  SELECT * FROM orders ORDER BY CASE WHEN _sort='value' THEN total END DESC,
    CASE WHEN _sort='oldest' THEN ordered_on END ASC,ordered_on DESC,id
  LIMIT 25 OFFSET greatest(coalesce(_offset,0),0)
 ), categories AS (
  SELECT i.category_id,i.category_name,sum(i.value)::text AS total
  FROM public.crm_sale_record_items i JOIN orders o ON o.id=i.record_id AND i.source='sale'
  WHERE i.value IS NOT NULL GROUP BY i.category_id,i.category_name
 ), customers AS (
  SELECT lead_id,customer,sum(total)::text AS total FROM orders GROUP BY lead_id,customer
 )
 SELECT jsonb_build_object(
  'total',coalesce((SELECT sum(total) FROM orders),0)::text,'orders',(SELECT count(*) FROM orders),
  'customers',(SELECT count(*) FROM customers),
  'categories',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY category_name,category_id) FROM categories c),'[]'),
  'customer_rows',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY customer,lead_id) FROM customers c),'[]'),
  'rows',coalesce((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object('total',p.total::text,'items',
    (SELECT jsonb_agg(to_jsonb(i)||jsonb_build_object('value',i.value::text,'quantity',i.quantity::text) ORDER BY i.id)
     FROM public.crm_sale_record_items i WHERE i.record_id=p.id AND i.source='sale'))
     ORDER BY CASE WHEN _sort='value' THEN p.total END DESC,
       CASE WHEN _sort='oldest' THEN p.ordered_on END ASC,p.ordered_on DESC,p.id) FROM page p),'[]')
 ) INTO result;
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.crm_save_simple_sale(uuid,jsonb,jsonb,text),
 public.crm_sales_unit_defaults(),public.crm_sale_periods(uuid),public.crm_sales_feed(jsonb,integer),
 public.crm_customer_products_sold(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_save_simple_sale(uuid,jsonb,jsonb,text),
 public.crm_sales_unit_defaults(),public.crm_sale_periods(uuid),public.crm_sales_feed(jsonb,integer),
 public.crm_customer_products_sold(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.crm_sales_report(jsonb),public.crm_customer_supply_totals(uuid) FROM authenticated;

CREATE OR REPLACE FUNCTION public.crm_sales_history(_order uuid)
RETURNS TABLE(action text,actor_id uuid,created_at timestamptz,details jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); is_sale boolean:=private.crm_sales_read(_order); is_supply boolean;
BEGIN
 SELECT EXISTS(SELECT 1 FROM public.crm_historical_supplies s
   WHERE s.id=_order AND s.organization_id=org AND (private.my_role()::text='developer' OR
     (private.can_view_lead(s.lead_id) AND (private.my_role()::text<>'manager' OR s.recorded_by=auth.uid()
       OR private.crm_sales_approver(s.recorded_by,s.team_id))))) INTO is_supply;
 IF NOT (is_sale OR is_supply) THEN RAISE EXCEPTION 'Sale unavailable' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT a.action,a.actor_id,a.created_at,
   jsonb_build_object('status',a.new_values->'status','reason',a.new_values->'reason')
 FROM public.audit_logs a WHERE a.organization_id=org AND
   ((is_sale AND a.entity_type='sales_order' AND a.entity_id=_order)
    OR (is_supply AND a.entity_type='historical_supply' AND a.entity_id=_order))
 ORDER BY a.created_at DESC LIMIT 100;
END $$;
